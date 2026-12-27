import type {BrokerSnapshot} from './cloudHint'
import type {Target} from './thingsboard'
// 只保存用户确认过的本地记录。短尾号与手机平台句柄都不充当全局 UID。
export interface Device {
  key:string
  handle:string
  name:string
  deviceId:string
  uid?:string
  remote?:Target
  // 仅记录设备 Token 或蓝牙临时授权的保存偏好，凭据存放在独立授权槽。
  keepAuto?:boolean
  broker?:BrokerSnapshot
  brokerStale?:boolean
  confirmedBroker?:{host:string,port:number}
  pendingIdentity?:boolean
  firmware:string
  build:string
}
const DB='iot.local.devices.v1'
export function devices():Device[] {
  const entries=wx.getStorageSync(DB)
  return Array.isArray(entries) ? entries : []
}
export function find(key:string) { return devices().find(item=>item.key===key) }
function save(updated:Device[]) {
  try { wx.setStorageSync(DB,updated) } catch (_) { throw new Error('本机存储失败，请检查可用空间') }
}
export function remember(item:Device,mergedKey='') {
  save([item,...devices().filter(d=>d.key!==item.key&&d.key!==mergedKey)])
}
export function rename(key:string,name:string) {
  const item=find(key)
  if(!item || !name.trim()) throw new Error('请输入设备名称')
  save(devices().map(d=>d.key===key ? {...d,name:name.trim().slice(0,28)} : d))
}
export function remove(key:string) { save(devices().filter(d=>d.key!==key)) }
