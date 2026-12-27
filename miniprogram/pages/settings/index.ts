import {controller as c} from '../../core/controller'
import {isDevelopment} from '../../core/testEndpoint'
import {bindingStatus} from '../../core/cloudHint'
import {find} from '../../core/devices'
import {servers} from '../../core/servers'
import {confirm,explain,home} from '../../core/ui'
import {NeedNearby} from '../../core/channel'
import {routeRows,routePatch,uartForm,uartIssue,bluetoothForm,mqttForm,ipForm,parity} from '../../core/settings'
import type {Domain,Patch} from '../../core/settings'

const wait=(ms:number)=>new Promise<void>(done=>setTimeout(done,ms))
const menus:{domain:Domain,title:string,desc:string}[]=[
  {domain:'network',title:'Wi-Fi 与网络',desc:'扫描配网、IP 地址、联网状态'},
  {domain:'mqtt',title:'MQTT 与自动授权',desc:'平台地址、设备 Token、云端绑定'},
  {domain:'uart',title:'UART1 串口',desc:'UART1 参数、驱动与收发序号'},
  {domain:'datapipe',title:'数据路由',desc:'六个方向、回环与 MQTT 独占'},
  {domain:'bluetooth',title:'蓝牙 BLE',desc:'设备名称、连接状态、管理员密码'}
]
const choices:Record<string,(string|number)[]>={
  uart_data_bits:[5,6,7,8],uart_stop_bits:[1,2],uart_parity_mode:parity,
  mqtt_backend:['tb_selfhost','tb_cloud','custom']
}
type Input={detail:{value:string|boolean};currentTarget:{dataset:Record<string,string>}}
const near=(d:Domain)=>d==='network'||d==='mqtt'||d==='bluetooth'
Page({
  data:{
    menus,key:'',dev:false,authorized:false,keep:false,grantMessage:'',build:'',binding:'',bindingTarget:'',hasHandle:false,clearToken:false,tokenIndex:0,name:'',deviceId:'',section:'' as Domain|'',title:'',busy:false,
    loaded:false,local:false,message:'',route:'',network:null as any,hosts:[] as ReturnType<typeof servers>,
    base:{} as any,form:{} as Patch,choices,rows:[] as ReturnType<typeof routeRows>,
    runtime:null as any,issue:'',token:'',ssid:'',password:'',aps:[] as string[],advanced:false,
    operation:'',stopping:false
  },
  epoch:0,
  off:undefined as undefined|(()=>void),
  expected:null as {domain:Domain,patch:Patch}|null,
  onLoad(q:Record<string,string>){this.setData({key:q.key})},
  onShow(){
    const d=find(this.data.key)
    if(!d){home();return}
    this.setData({dev:isDevelopment(),keep:c.keepAuto(d.key),name:d.name,deviceId:d.deviceId,build:d.build||'未知',hasHandle:!!d.handle,hosts:servers().filter(s=>s.mqttPort>0)})
    this.sync()
    this.off=c.watch(event=>{
      this.sync()
      if(event?.key===this.data.key)this.setData({grantMessage:event.message})
    })
    if(this.data.section)this.load(this.data.section)
  },
  sync(){
    const key=this.data.key,d=find(key)
    if(!d)return
    const target=!d.brokerStale&&d.broker?.cloud
    this.setData({authorized:c.authorized(key),build:d.build||'未知',local:c.current?.key===key,route:c.label(key),
      binding:bindingStatus(d),bindingTarget:target?target.origin+' · '+target.uuid:''})
  },
  passwordSettings(){
    const key=this.data.key
    if(!this.data.busy&&c.current?.key===key)
      wx.navigateTo({url:'/pages/connect/index?back='+encodeURIComponent(key)+'&change=1&keep='+(this.data.keep?'1':'0')})
  },
  rememberGrant(e:Input){this.setData({keep:e.detail.value===true})},
  async fetchGrant(){
    const {key,keep,busy}=this.data
    if(busy||!this.data.dev||c.current?.key!==key)return
    const epoch=this.epoch
    this.setData({busy:true,grantMessage:'正在读取已生效的设备配置…'})
    let change=false
    try{
      await c.readBroker(key)
      if(epoch!==this.epoch)return
      const result=await c.autoBind(key,keep)
      if(epoch!==this.epoch)return
      this.setData({grantMessage:result.message})
      change=result.state==='change_password'
    }catch(err){if(epoch===this.epoch)this.setData({grantMessage:explain(err)})}
    finally{if(epoch===this.epoch){this.sync();this.setData({busy:false})}}
    if(change&&epoch===this.epoch)this.passwordSettings()
  },
  bindingSettings(){
    if(!this.data.busy)wx.navigateTo({url:'/pages/control/index?key='+encodeURIComponent(this.data.key)})
  },
  clearCredential(e:Input){
    this.setData({clearToken:!!e.detail.value,token:''})
  },
  leave(){
    this.epoch++
    this.off?.()
    this.setData({token:'',password:'',busy:false,loaded:false,operation:'',stopping:false})
  },
  onHide(){this.leave()},
  onUnload(){this.leave()},
  async login(){
    const key=this.data.key,d=find(key)
    if(!d)return
    if(!d.handle){
      wx.navigateTo({url:'/pages/connect/index?pair='+encodeURIComponent(key)})
      return
    }
    const e=this.epoch
    this.setData({busy:true,message:'正在寻找这台设备…'})
    try{
      await c.nearby(key)
      if(e===this.epoch)wx.navigateTo({url:'/pages/connect/index?back='+encodeURIComponent(key)})
    }catch(err){if(e===this.epoch)this.setData({message:explain(err)})}
    finally{if(e===this.epoch)this.setData({busy:false})}
  },
  back(){this.setData({section:'',loaded:false,message:'',token:'',password:'',aps:[],ssid:'',advanced:false})},
  open(e:WechatMiniprogram.TouchEvent){this.load(menus[e.currentTarget.dataset.index].domain)},
  reload(){if(this.data.section)this.load(this.data.section)},
  async load(domain:Domain){
    if(this.data.busy)return
    this.setData({grantMessage:'',section:domain,title:menus.find(x=>x.domain===domain)!.title,busy:true,loaded:false,
      message:'正在读取…',clearToken:false,token:'',password:'',aps:[],ssid:''})
    const epoch=++this.epoch
    try{
      await this.fetch(domain,epoch)
      if(epoch===this.epoch)this.setData({message:''})
    }catch(err){
      if(epoch===this.epoch)this.setData({message:err instanceof NeedNearby?'云端暂不可达，请连接同一台设备的蓝牙':explain(err)})
    }finally{if(epoch===this.epoch){this.setData({busy:false});this.sync()}}
  },
  async fetch(domain:Domain,epoch:number,forceLocal=false){
    const key=this.data.key
    const local=forceLocal||(this.data.local&&(near(domain)||!c.ready(key)))
    const base=await c.config(key,domain,local)
    if(epoch!==this.epoch)return
    const network=domain==='network'?await (local?c.local(key,'network.status'):c.network(key)):null
    const rt=domain==='uart'?await c.runtime(key,local):null
    if(epoch!==this.epoch)return
    const issue=rt?uartIssue(base,rt):''
    const rows=domain==='datapipe'?routeRows(base):[]
    this.sync()
    this.setData({base,network,form:{...base},runtime:rt,issue,rows,loaded:true,route:local?'蓝牙现场读取':c.label(key)})
    if(this.expected?.domain===domain){
      const expected=this.expected.patch
      if(Object.keys(expected).some(k=>base[k]!==expected[k])||issue)
        throw new Error('新参数尚未核实，请等待重启后刷新')
      if(domain==='network'&&expected.sta_use_static&&network?.sta_ip!==expected.sta_static_ip)
        throw new Error('静态地址已保存，当前 IP 待核对')
      this.expected=null
    }
    return base
  },
  edit(e:Input){
    const field=e.currentTarget.dataset.field
    if(field==='ssid')this.setData({ssid:String(e.detail.value)})
    else this.setData({['form.'+field]:e.detail.value})
  },
  pick(e:Input){
    const field=e.currentTarget.dataset.field
    this.setData({['form.'+field]:choices[field][Number(e.detail.value)]})
  },
  useServer(e:Input){
    const host=this.data.hosts[Number(e.detail.value)]
    this.setData({'form.mqtt_backend':'tb_selfhost','form.mqtt_host':host.mqttHost,'form.mqtt_port':host.mqttPort,clearToken:false,tokenIndex:this.data.tokenIndex+1})
  },
  toggle(e:Input){this.setData({['rows['+e.currentTarget.dataset.index+'].saved']:e.detail.value})},
  advanced(){this.setData({advanced:!this.data.advanced})},
  async save(event?:{detail?:{value?:{token?:string}}}){
    const {key,section:d,busy,base,form,rows,clearToken}=this.data
    const token=clearToken?'':event?.detail?.value?.token||''
    if(!d||busy||!this.data.loaded)return
    const epoch=this.epoch
    this.setData({busy:true,message:'',grantMessage:''})
    let submitted=false
    try{
      if(near(d)&&c.current?.key!==key)throw new Error('请先登录此设备的蓝牙')
      const prompt=d==='datapipe'?'修改的来源会清除旧积压，回环时延至退出后生效。':
        d==='mqtt'?(clearToken?'将清除设备 MQTT Token，可能导致设备离线。':'设备的云端连接可能中断，平台授权不会自动迁移。'):'参数改变可能触发整机重启。重启后需重新读取确认。'
      if(!await confirm('保存到「'+this.data.name+'」',prompt)||epoch!==this.epoch)return
      let patch:Patch,verify:((dp:any)=>void)|undefined
      if(d==='datapipe'){
        const current=await c.config(key,d,this.data.local&&!c.ready(key))
        const plan=routePatch(base.saved,rows.map(x=>x.saved),current.saved)
        patch=plan.patch;verify=plan.check
      }else if(d==='bluetooth')patch=bluetoothForm(base,form)
      else if(d==='mqtt')patch=mqttForm(base,form,token,clearToken)
      else patch=d==='uart'?uartForm(base,form):ipForm(base,form)
      if(epoch!==this.epoch)return
      if(!Object.keys(patch).length){
        await this.fetch(d,epoch)
        if(epoch===this.epoch)this.setData({message:'无变更，已重新读取'})
        return
      }
      this.setData({message:'正在保存…',token:''})
      submitted=true
      const result=await c.configure(key,d,patch)
      submitted=false
      if(epoch!==this.epoch)return
      if(result.restart_required||result.effect==='reboot'){
        const {mqtt_token,token_clear,...safe}=patch
        this.expected={domain:d,patch:mqtt_token||token_clear?{...safe,mqtt_token_set:!!mqtt_token}:safe}
        this.setData({message:'已保存，等待设备重启。蓝牙断开后请重新登录并刷新。',loaded:false})
        if(!c.authorized(key))return
        for(let i=0;i<5;i++){
          await wait(4000)
          if(epoch!==this.epoch)return
          try{
            await this.fetch(d,epoch)
            if(epoch===this.epoch)this.setData({message:'已重新读取，请核对当前运行参数'})
            return
          }catch(err){if(!c.authorized(key))break}
        }
        if(epoch===this.epoch)this.setData({message:'已保存，重启后的运行状态待核对，请重新连接并刷新'})
        return
      }
      this.setData({message:'已保存，正在核对…',loaded:false})
      const check=await this.fetch(d,epoch,near(d))
      if(epoch!==this.epoch)return
      if(verify)verify(check)
      else for(const k of Object.keys(patch)){
        if(k==='mqtt_token'?check.mqtt_token_set!==true:k==='token_clear'?check.mqtt_token_set!==false:patch[k]!==check[k])throw new Error('保存值回读不一致，请刷新')
      }
      if(d==='uart'&&this.data.issue)throw new Error(this.data.issue)
      this.setData({clearToken:false,message:d==='datapipe'&&check.loopback?'已保存，退出回环后生效':
        d==='mqtt'?'已核对保存值，连接状态请稍后刷新':'保存值已核对'})
    }catch(err){
      if(epoch===this.epoch)this.setData({message:(submitted?'未核实保存结果，请刷新，未自动重发。':'')+explain(err),loaded:false})
    }finally{if(epoch===this.epoch)this.setData({busy:false,token:''})}
  },
  async scan(){
    if(this.data.busy)return
    const epoch=this.epoch
    this.setData({busy:true,message:'正在扫描周边 Wi-Fi…',aps:[]})
    try{
      const {aps}=await c.local(this.data.key,'network.scan')
      const names:string[]=Array.from(new Set<string>(aps.map((a:any)=>a.ssid).filter(Boolean)))
      if(epoch===this.epoch)this.setData({aps:names,message:names.length?'请选择网络':'未找到网络，可手动输入名称'})
    }catch(err){if(epoch===this.epoch)this.setData({message:explain(err)})}
    finally{if(epoch===this.epoch)this.setData({busy:false})}
  },
  chooseWifi(e:Input){this.setData({ssid:this.data.aps[Number(e.detail.value)],password:''})},
  cancel(){this.setData({stopping:true})},
  async wifi(event?:{detail?:{value?:{password?:string}}}){
    const {key,ssid}=this.data,epoch=this.epoch
    const password=event?.detail?.value?.password??this.data.password
    if(!ssid||this.data.busy)return
    this.setData({busy:true,message:'',stopping:false})
    try{
      if(!await confirm('切换 Wi-Fi','试连 '+ssid+'，获取 IP 后自动保存。')||epoch!==this.epoch)return
      this.setData({password:'',message:'试连中…'})
      const resp=await c.local(key,'network.tryconnect',{ssid,password,idempotency_key:'mp-'+Date.now()})
      const id=resp.operation_id
      if(!id||resp.state!=='accepted')throw new Error('设备未确认受理')
      if(epoch!==this.epoch)return
      this.setData({operation:id})
      const end=Date.now()+60000
      while(Date.now()<end){
        await wait(650)
        if(epoch!==this.epoch)return
        const args={operation_id:id}
        if(this.data.stopping){
          const reply=await c.local(key,'network.cancel',args)
          if(reply.state!=='cancelled')throw new Error('未确认取消')
          if(epoch===this.epoch)this.setData({message:'已取消，请等待网络恢复'})
          return
        }
        const op=await c.local(key,'operation.get',args)
        if(epoch!==this.epoch)return
        if(!op||op.operation_id!==id)throw new Error('试连任务不匹配')
        if(this.data.stopping)continue
        if(op.state==='accepted'||op.state==='connecting')continue
        if(op.ssid&&op.ssid!==ssid)throw new Error('试连目标发生变化，请重新核对')
        if(op.state!=='got_ip')throw new Error('试连未完成 · '+op.state)
        this.setData({operation:'',message:'已获取 IP，正在保存并核实网络…'})
        const applied=await c.local(key,'network.apply',args)
        if(applied.state!=='success'||!applied.saved||!applied.applied)throw new Error('未确认保存，请刷新')
        for(let i=0;i<12;i++){
          await wait(1000)
          if(epoch!==this.epoch)return
          const n=await c.local(key,'network.status')
          if(epoch!==this.epoch)return
          if(n.sta_has_ip&&n.connected_ssid===ssid){
            await this.fetch('network',epoch,true)
            if(epoch===this.epoch)this.setData({message:'已连接 '+ssid+' · '+(n.mqtt_connected?'MQTT 已连接':'MQTT 尚未连接')})
            return
          }
        }
        throw new Error('配置已保存，实际连接待确认，请刷新')
      }
      throw new Error('试连等待超时，尚未执行保存')
    }catch(err){if(epoch===this.epoch)this.setData({message:explain(err)})}
    finally{if(epoch===this.epoch)this.setData({busy:false,password:'',operation:'',stopping:false})}
  }
})
