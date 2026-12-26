import {Ble} from './ble'
import type {Nearby} from './ble'
import {devices,find,remember,remove} from './devices'
import type {Device} from './devices'

export interface Outputs { relay_on:boolean; led_on:boolean; input_active:boolean; io_seq:number; io_source:string }
function outputs(raw:any):Outputs{
  if(!raw || ['relay_on','led_on','input_active'].some(k=>typeof raw[k]!=='boolean')) throw new Error('设备状态不完整')
  return {relay_on:raw.relay_on,led_on:raw.led_on,input_active:raw.input_active,io_seq:raw.io_seq,io_source:raw.io_source}
}

class Controller {
  private ble=new Ble()
  private active=''
  private candidate?:Device
  private busy=false
  private listeners=new Set<()=>void>()
  private timer?:ReturnType<typeof setTimeout>
  constructor(){
    this.ble.onExpired=()=>{this.active='';this.emit()}
    this.ble.onLoss=()=>{
      this.active=''; this.candidate=undefined
      if(this.timer) clearTimeout(this.timer)
      this.emit()
    }
  }
  private emit(){this.listeners.forEach(fn=>fn())}
  watch(fn:()=>void){this.listeners.add(fn);return ()=>{this.listeners.delete(fn)}}
  get linked(){return this.ble.connected}
  get current(){return this.active && this.ble.authenticated ? find(this.active):undefined}
  get pending(){
    const item=this.candidate
    return item ? {...item,name:find(item.key)?.name||item.name}:undefined
  }
  async stopScan(){await this.ble.stopScan()}
  async scan(report:(n:Nearby)=>void){await this.ble.scan(report)}
  private async task<T>(f:()=>Promise<T>){
    if(this.busy) throw new Error('请等待当前操作完成')
    this.busy=true
    try{return await f()}finally{this.busy=false}
  }
  async identify(found:Nearby){
    return this.task(async()=>{
      const info=await this.ble.connect(found.handle)
      try{
        if(!info?.device_id || !Array.isArray(info.protocol_versions) || !info.protocol_versions.includes('1.0')) throw new Error('请确认设备支持固件 v1 命令')
        const prior=devices().find(d=>d.handle===found.handle)
        if(prior && (prior.deviceId!==info.device_id || (prior.uid && prior.uid!==info.device_uid))) throw new Error('身份与本机记录不一致，请重新选择')
        const known=prior || (info.device_uid ? devices().find(d=>d.uid===info.device_uid):undefined)
        this.candidate={key:known?.key||'local-'+Date.now(),handle:found.handle,
          name:known?.name||info.device_id,deviceId:info.device_id,firmware:info.firmware||'',
          build:info.build_sha||'',uid:info.device_uid||''}
        return this.candidate
      }catch(err){await this.ble.close();throw err}
    })
  }
  async authenticate(user:string,password:string){
    return this.task(async()=>{
      const item=this.candidate
      if(!item||!this.ble.connected) throw new Error('请重新选择设备')
      if(!user.trim()||!password) throw new Error('请输入设备管理员账号和密码')
      await this.ble.login(user.trim(),password)
      if(item!==this.candidate || !this.ble.authenticated) throw new Error('会话已变化')
      this.candidate={...item,name:find(item.key)?.name||item.name}
      remember(this.candidate)
      this.active=item.key
      if(this.timer) clearTimeout(this.timer)
      this.timer=setTimeout(()=>{this.active='';this.emit()},this.ble.expiresInMs)
      this.emit()
      return item.key
    })
  }
  private check(key:string){
    if(!key || this.current?.key!==key) throw new Error('请先连接并登录这台设备')
  }
  async read(key:string){
    return this.task(async()=>{
      this.check(key)
      const value=outputs(await this.ble.request('io.get'))
      this.check(key)
      return value
    })
  }
  async set(key:string,field:'relay_on'|'led_on',value:boolean){
    return this.task(async()=>{
      this.check(key)
      const raw=await this.ble.request('io.set',{[field]:value})
      this.check(key)
      if(raw?.success!==true) throw new Error('设备未确认执行')
      return outputs(raw)
    })
  }
  async status(key:string){
    return this.task(async()=>{
      this.check(key)
      const data=await this.ble.request('device.status')
      this.check(key)
      if(!data || data.device_id!==this.current?.deviceId) throw new Error('设备身份不一致')
      return data
    })
  }
  async disconnect(){await this.ble.close()}
  async forget(key:string){
    if(this.candidate?.key===key||this.active===key) await this.disconnect()
    remove(key);this.emit()
  }
}
export const controller=new Controller()
