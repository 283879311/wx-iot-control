import {devices} from './devices'
import {demo,httpOrigin} from './testEndpoint'
import type {Target} from './thingsboard'

export interface Server { name:string; origin:string; mqttHost:string; mqttPort:number }
const STORE='iot.servers.v1'
export function servers():Server[]{
  const stored=wx.getStorageSync(STORE)
  const rows:Server[]=Array.isArray(stored)?stored.slice():[]
  // 兼容 M1-02D。设备绑定固定到原地址，修改默认项不重定向授权。
  for(const d of devices()){
    const origin=d.remote?.origin
    if(!origin||origin===demo.origin||rows.some(row=>row.origin===origin))continue
    rows.push({origin,name:origin.slice(7),mqttHost:'',mqttPort:0})
  }
  return rows
}
export const bindingCount=(origin:string)=>devices().filter(d=>d.remote?.origin===origin).length
export function saveServer(previous:string,form:Server){
  const origin=httpOrigin(form.origin), name=form.name.trim(), mqttHost=form.mqttHost.trim()
  const mqttPort=form.mqttPort
  if(!name||origin===demo.origin)throw new Error('请填写名称，并避开本机演示地址')
  if(mqttHost||mqttPort){
    if(!/^[\w.-]+$/.test(mqttHost)||!Number.isInteger(mqttPort)||mqttPort<1||mqttPort>65535)
      throw new Error('请同时填写 MQTT 主机和有效端口')
  }
  const list=servers(),idx=list.findIndex(row=>row.origin===previous)
  if(previous&&idx<0)throw new Error('服务器已变化，请重新选择')
  if(previous!==origin&&bindingCount(previous))throw new Error('已有绑定，若需切换地址请新增服务器并逐台重新绑定')
  if(list.some((row,i)=>idx!==i&&(row.origin===origin||row.name===name)))throw new Error('名称或 Web 地址已存在')
  const entry={name,origin,mqttHost,mqttPort}
  if(idx>=0)list[idx]=entry
  else list.push(entry)
  wx.setStorageSync(STORE,list)
}
export function modifyServer(origin:string,action:'default'|'remove'){
  const rows=servers(),index=rows.findIndex(s=>s.origin===origin)
  if(index<0)throw new Error('服务器已移除')
  if(action==='remove'&&bindingCount(origin))throw new Error('请先处理该服务器关联的设备')
  const [item]=rows.splice(index,1)
  if(action==='default')rows.unshift(item)
  wx.setStorageSync(STORE,rows)
}
const slot=(key:string)=>'iot.apiKey.v1.'+key
export function credential(key:string,target:Target){
  const saved=wx.getStorageSync(slot(key))
  if(saved?.origin!==target.origin||saved?.uuid!==target.uuid||typeof saved.auth!=='string')return
  if(!saved.auth.startsWith(target.identity==='device'?'DeviceToken ':'ApiKey ')){wx.removeStorageSync(slot(key));return}
  if(saved.until&&saved.until<=Date.now()){wx.removeStorageSync(slot(key));return}
  return {auth:saved.auth as string,until:saved.until as number|undefined}
}
export function persist(key:string,target:Target,auth:string,until?:number){
  if(auth)wx.setStorageSync(slot(key),{origin:target.origin,uuid:target.uuid,auth,...(until?{until}:{})})
  else wx.removeStorageSync(slot(key))
}
