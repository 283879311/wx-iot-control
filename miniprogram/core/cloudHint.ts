import type {Server} from './servers'
import {devices} from './devices'
import type {Device} from './devices'
import {httpOrigin} from './testEndpoint'
import {cloudBinding,sameTarget} from './binding'
import type {Binding} from './binding'

// 仅保存 MQTT 和 cloud 的公开字段。用户授权独立存储。
export interface BrokerSnapshot {
  backend:'tb_selfhost'|'tb_cloud'|'custom'
  host:string
  port:number
  tls:boolean
  connected:boolean
  at:number
  cloud?:Binding
}
export function snapshot(raw:any,cloud?:unknown):BrokerSnapshot|undefined{
  if(!raw||!['tb_selfhost','tb_cloud','custom'].includes(raw.mqtt_backend)||
     typeof raw.mqtt_host!=='string'||!Number.isInteger(raw.mqtt_port)||
     raw.mqtt_port<1||raw.mqtt_port>65535||
     typeof raw.mqtt_use_tls!=='boolean'||typeof raw.connected!=='boolean')return
  const host=raw.mqtt_host.trim().toLowerCase()
  if(!/^[a-z0-9_.-]+$/.test(host))return
  return {backend:raw.mqtt_backend,host,port:raw.mqtt_port,tls:raw.mqtt_use_tls,
    connected:raw.connected,at:Date.now(),
    cloud:raw.mqtt_backend==='custom'?undefined:cloudBinding(cloud)}
}
export function bindingHint(d:Device,servers:Server[]){
  const b=d.broker
  const endpoint=d.remote?.origin.slice(7)||''
  const report=b?[b.backend,b.host+':'+b.port,b.tls?'TLS 开':'TLS 关',
    b.connected?'已连接':'未连接'].join(' · '):''
  const info=report?'蓝牙上次读取 · '+report:''
  if(d.remote)return {endpoint,info,tip:'已绑定，蓝牙读取不会更换云端地址。'}
  if(!b||d.brokerStale)return {endpoint:'',info,tip:d.brokerStale?'最近读取未成功，请重读或手动选择服务器。':'可通过蓝牙读取设备的 MQTT 设置。'}
  if(b.backend==='custom')return {endpoint:'',info,tip:'当前是自定义 MQTT，未推断 ThingsBoard 服务器。'}
  if(b.cloud)return {endpoint:b.cloud.origin.slice(7),info,
    tip:'已从蓝牙读取平台地址和 UUID'+(b.cloud.name?' · '+b.cloud.name:'')+'。请核对后授权。'}
  const matches=servers.filter(s=>s.mqttHost.toLowerCase()===b.host&&s.mqttPort===b.port)
  // 原绑定按地址固定。历史映射只用于推荐，模板发生变化时以手动模板为准。
  for(const row of devices()){
    if(row.confirmedBroker?.host!==b.host||row.confirmedBroker.port!==b.port)continue
    const known=servers.find(s=>s.origin===row.remote?.origin)
    if(known&&!known.mqttHost&&!matches.includes(known))matches.push(known)
  }
  if(matches.length===1)return {endpoint:matches[0].origin.slice(7),info,tip:'已匹配服务器「'+matches[0].name+'」，请核对 Web 地址。'}
  if(matches.length>1)return {endpoint:'',info,tip:'该 MQTT 地址对应多个平台，请选择服务器。'}
  // 未设置 MQTT 模板的同主机记录只作为候选，不覆盖已明确配给其他端口的模板。
  const same=servers.filter(s=>s.origin.slice(7).split(':')[0]===b.host)
  if(same.length===1&&!same[0].mqttHost){
    return {endpoint:same[0].origin.slice(7),info,tip:'已找到同主机的 Web 地址，请核对后绑定。'}
  }
  if(same.length)return {endpoint:'',info,tip:'同主机已有其他配置，请手动选择对应平台。'}
  if(b.backend==='tb_selfhost'){
    try{
      httpOrigin(b.host+':1')
      if(b.port===21883&&!b.tls){
        return {endpoint:b.host+':28080',info,tip:'按测试环境建议 Web 端口 28080，请确认后使用。'}
      }
      return {endpoint:b.host+':',info,tip:'已带入主机，请补充 Web API 端口。'}
    }catch(_){ /* 当前测试版的 Web API 仅支持 IPv4 */ }
  }
  return {endpoint:'',info,tip:'请为此 MQTT 主机选择对应的 Web API 地址。'}
}

// 仅供用户核对的候选项。地址、身份及本机记录都必须明确，禁止仅凭尾号合并。
export function existingCloud(d:Device,endpoint:string){
  if(!endpoint||!d.handle||d.remote||!d.deviceId||!d.broker||d.brokerStale||d.broker.backend==='custom')return
  const binding=d.broker.cloud
  const candidates=devices().filter(other=>other.remote?.origin==='http://'+endpoint&&
    (!binding||sameTarget(other.remote,binding))&&!other.handle&&!other.pendingIdentity&&other.deviceId===d.deviceId&&(!other.uid||other.uid===d.uid))
  return candidates.length===1?candidates[0]:undefined
}
