import {encode} from './codec'
export const defaultUser='admin'
export const defaultPassword='123456'
const policySlot='iot.login.requireChange'
export function requireChange(){return wx.getStorageSync(policySlot)===true}
export function setRequireChange(on:boolean){wx.setStorageSync(policySlot,on)}
export type Domain='network'|'mqtt'|'bluetooth'|'datapipe'|'uart'
export type Patch=Record<string,string|number|boolean>
const ports=['uart1','ble','mqtt']
export const directions=([] as {field:string,mask:number,label:string,self:boolean}[]).concat(...ports.map((src,i)=>ports.map((dest,j)=>({
  field:'data_route_'+src,mask:1<<j,label:src.toUpperCase()+' → '+dest.toUpperCase(),self:i===j
})))).filter(d=>!d.self)
function mask(row:Patch,field:string){
  const n=row?.[field]
  if(typeof n!=='number'||!Number.isInteger(n)||n<0||n>7)throw new Error('设备路由位图不完整')
  return n
}
export function routeRows(dp:any){
  return directions.map(({field,mask:bit,label})=>({label,
    saved:!!(mask(dp.saved,field)&bit),active:!!(mask(dp.effective,field)&bit)}))
}
export function routePatch(base:Patch,flags:boolean[],latest:Patch){
  const patch:Patch={},edited:Record<string,number>={}
  directions.forEach(({field,mask:bit},index)=>{
    if(typeof flags[index]!=='boolean')throw new Error('请重新读取路由')
    if(!!(mask(base,field)&bit)===flags[index])return
    edited[field]=(edited[field]||0)|bit
    const n=Number(patch[field]??mask(latest,field))
    patch[field]=flags[index]?n|bit:n&~bit
  })
  for(const k in patch)if(patch[k]===latest[k])delete patch[k]
  return {patch,check(dp:any){
    const rows=routeRows(dp)
    directions.forEach(({field,mask:bit},i)=>{
      if((edited[field]&bit)&&(rows[i].saved!==flags[i]||(!dp.loopback&&rows[i].active!==flags[i])))
        throw new Error('路由回读不一致，请刷新')
    })
  }}
}
export const parity=['none','even','odd']
export function uartIssue(saved:Patch,r:any){
  const a=r?.active, baud=Number(saved.uart_baudrate)
  if(!r?.runtime_available||!r.driver_installed||!a)return '驱动尚未就绪'
  if(r.last_apply_error)return '应用失败 · '+r.last_apply_error
  const mode=[0,2,3][parity.indexOf(String(saved.uart_parity_mode))]
  const frame=(v:any)=>mode!==undefined&&v.parity===mode&&v.data_bits===saved.uart_data_bits&&v.stop_bits===saved.uart_stop_bits
  if(!frame(r)||!frame(a)||r.baudrate!==baud||!Number.isInteger(a.baudrate)||a.baudrate<=0||
    Math.abs(a.baudrate-baud)>Math.max(2,Math.floor(baud*.02)))return '保存值与驱动实际参数不一致'
  return ''
}
export function difference(saved:Patch,desired:Patch){
  const out:Patch={}
  for(const k of Object.keys(desired))if(saved[k]!==desired[k])out[k]=desired[k]
  return out
}
export function uartForm(saved:Patch,form:Patch){
  const baud=Number(form.uart_baudrate)
  if(!/^\d+$/.test(String(form.uart_baudrate))||baud<1||baud>4000000||
    ![5,6,7,8].includes(Number(form.uart_data_bits))||![1,2].includes(Number(form.uart_stop_bits))||
    !parity.includes(String(form.uart_parity_mode)))throw new Error('请检查串口参数，波特率范围为 1 至 4000000')
  return difference(saved,{uart_baudrate:baud,uart_data_bits:Number(form.uart_data_bits),
    uart_stop_bits:Number(form.uart_stop_bits),uart_parity_mode:form.uart_parity_mode})
}
export function bluetoothForm(saved:Patch,form:Patch){
  const name=String(form.bt_device_name||'').trim()
  if(name===saved.bt_device_name)return {}
  if(!name||encode(name).length>32)throw new Error('请填写 1 至 32 字节的蓝牙名称')
  if(name.startsWith('IotHubBLE-')||name==='iothub-bt')throw new Error('该名称由固件保留，请换一个名称')
  return difference(saved,{bt_device_name:name})
}
export function mqttForm(saved:Patch,form:Patch,token:string,clear=false){
  const port=Number(form.mqtt_port),host=String(form.mqtt_host||'').trim()||String(saved.mqtt_host||'')
  if(!host||/[\s/]/.test(host)||!Number.isInteger(port)||port<1||port>65535)throw new Error('请检查 MQTT 主机与端口')
  const patch=difference(saved,{mqtt_backend:form.mqtt_backend,mqtt_host:host,mqtt_port:port,mqtt_use_tls:form.mqtt_use_tls})
  if(encode(host).length>63||encode(token.trim()).length>127)throw new Error('主机最多 63 字节，Token 最多 127 字节')
  if(clear&&token.trim())throw new Error('更换和清除 Token 只能选择一项')
  if(clear&&saved.mqtt_token_set)patch.token_clear=true
  if(token.trim())patch.mqtt_token=token.trim()
  return patch
}
export function ipForm(saved:Patch,form:Patch){
  const values:Patch={sta_use_static:!!form.sta_use_static}
  if(form.sta_use_static){
    for(const k of ['sta_static_ip','sta_static_gateway','sta_static_netmask','sta_static_dns1','sta_static_dns2']){
      const ip=String(form[k]||'').trim()
      if(!ip&&k.startsWith('sta_static_dns'))continue
      if(ip.split('.').length!==4||ip.split('.').some(n=>!/^\d+$/.test(n)||Number(n)>255))
        throw new Error('请检查静态 IP、网关、掩码及 DNS')
      values[k]=ip
    }
  }
  return Object.keys(difference(saved,values)).length?values:{}
}
export function allowedPatch(domain:Domain,patch:Patch){
  const keys:Record<Domain,string[]>={
    uart:['uart_baudrate','uart_data_bits','uart_stop_bits','uart_parity_mode'],
    datapipe:ports.map(p=>'data_route_'+p),
    network:['sta_use_static','sta_static_ip','sta_static_gateway','sta_static_netmask','sta_static_dns1','sta_static_dns2'],
    mqtt:['mqtt_backend','mqtt_host','mqtt_port','mqtt_use_tls','mqtt_token','token_clear'],bluetooth:['bt_device_name']
  }
  return Object.keys(patch).length>0&&Object.keys(patch).every(k=>keys[domain].includes(k))
}
