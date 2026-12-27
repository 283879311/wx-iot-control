import {encode, Frames} from './codec'

export type Nearby={handle:string,name:string,rssi:number,hint:string}
const uuid=(n:number)=>'6E40000'+n+'-B5A3-F393-E0A9-E50E24DCCA9E'
const SERVICE=uuid(1), RX=uuid(4), TX=uuid(5)
const delay=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))
const upper=(v:string)=>(v||'').toUpperCase()
function call(operation:string, args:Record<string,unknown>={}):Promise<any>{
  return new Promise((resolve,reject)=>{
    const failure=(e:any)=>reject(new Error('蓝牙操作失败 '+(e.errCode || '')+'，请检查蓝牙权限和设备连接'))
    ;(wx as any)[operation]({...args,success:resolve,fail:failure})
  })
}
export class UnsupportedDomain extends Error {}
export class Ble {
  private handle=''
  private epoch=0
  private seq=0
  private last=0
  private token=''
  private expiry=0
  private reader=new Frames()
  private pending?:{id:string,finish:(err?:Error,data?:any)=>void}
  private installed=false
  private scanning=false
  private scanSeq=0
  private found?: (item:Nearby)=>void
  private stopTask:Promise<void>=Promise.resolve()
  private noResponse=false
  get connected(){return !!this.handle}
  get authenticated(){return !!this.token && this.expiry>Date.now()}
  get expiresInMs(){return Math.max(0,this.expiry-Date.now())}
  onLoss=()=>{}
  onExpired=()=>{}
  private async open(){
    await call('openBluetoothAdapter')
    if(this.installed) return
    this.installed=true
    wx.onBluetoothDeviceFound(event=>{
      if(!this.scanning) return
      for(const dev of event.devices){
        if(dev.deviceId) this.found?.({handle:dev.deviceId,hint:dev.deviceId.slice(-6),name:dev.localName||dev.name||'附近的物联设备',rssi:dev.RSSI})
      }
    })
    // 手机关蓝牙时可能只上报适配器不可用。reset 清空 handle，后续断链事件不再重复处理。
    wx.onBluetoothAdapterStateChange?.(event=>{
      if(!event.available&&this.handle)this.reset()
    })
    wx.onBLEConnectionStateChange(event=>{
      if(event.deviceId===this.handle && !event.connected) this.reset()
    })
    wx.onBLECharacteristicValueChange(event=>{
      if(event.deviceId!==this.handle || upper(event.serviceId)!==SERVICE || upper(event.characteristicId)!==TX || !this.pending) return
      try{
        this.reader.push(new Uint8Array(event.value),message=>{
          const p=this.pending
          if(!p||p.id!==message.id) return
          if(message.ok===true) p.finish(undefined,message.data)
          else {
            const code=message.error?.code
            if(message.error?.message==='domain_not_supported'||code==='domain_not_supported'){
              p.finish(new UnsupportedDomain('设备不支持此配置域'))
            }else if(code==='unauthorized'){
              this.token='';this.expiry=0;this.onExpired()
              p.finish(new Error(message.error?.message==='invalid_credentials'?'账号或密码错误':'登录已失效，请重新认证'))
            }else p.finish(new Error(code==='rate_limited'?'操作过快，请稍后重试':'设备拒绝请求 · '+(code||'未知错误')))
          }
        })
      }catch(_){this.pending?.finish(new Error('响应不完整，请重新查询'))}
    })
  }
  async scan(found:(n:Nearby)=>void){
    const seq=++this.scanSeq
    await this.stopTask
    if(seq!==this.scanSeq) return
    await this.open()
    if(seq!==this.scanSeq) return
    this.found=found
    this.scanning=true
    try{
      await call('startBluetoothDevicesDiscovery',{services:[SERVICE],allowDuplicatesKey:false})
      if(seq!==this.scanSeq && !this.scanning) await this.stopScan()
    }catch(err){if(seq===this.scanSeq) this.scanning=false;throw err}
  }
  stopScan(){
    ++this.scanSeq
    this.found=undefined
    if(this.scanning){
      this.scanning=false
      this.stopTask=call('stopBluetoothDevicesDiscovery').then(()=>{},()=>{})
    }
    return this.stopTask
  }
  private reset(){
    ++this.epoch
    this.handle='';this.token='';this.expiry=0;this.last=0
    this.pending?.finish(new Error('蓝牙已断开，请重新连接'))
    this.reader.reset()
    this.onLoss()
  }
  async close(){
    const deviceId=this.handle
    this.reset()
    if(deviceId) await call('closeBLEConnection',{deviceId}).catch(()=>{})
  }
  private guard(epoch:number){
    if(epoch!==this.epoch || !this.handle) throw new Error('蓝牙会话已结束')
  }
  async connect(deviceId:string){
    await this.stopScan()
    if(this.handle) await this.close()
    await this.open()
    await delay(300)
    const e=++this.epoch
    this.handle=deviceId
    try{
      await call('createBLEConnection',{deviceId,timeout:12000})
      this.guard(e)
      const {services}=await call('getBLEDeviceServices',{deviceId})
      this.guard(e)
      if(!services.some((s:any)=>upper(s.uuid)===SERVICE)) throw new Error('未发现设备服务')
      const param={deviceId,serviceId:SERVICE}
      const {characteristics}=await call('getBLEDeviceCharacteristics',param)
      this.guard(e)
      const props=(key:string)=>characteristics.find((c:any)=>upper(c.uuid)===key)?.properties
      const rx=props(RX),tx=props(TX)
      if(!(rx?.write||rx?.writeNoResponse)||!(tx?.notify||tx?.indicate)) throw new Error('命令通道不可用')
      this.noResponse=!rx.write && !!rx.writeNoResponse
      await call('notifyBLECharacteristicValueChange',{...param,characteristicId:TX,state:true})
      this.guard(e)
      await delay(150)
      this.guard(e)
      return await this.request('device.info',{},false)
    }catch(err){ if(this.epoch===e) await this.close(); throw err }
  }
  async login(username:string,password:string){
    const e=this.epoch
    const data=await this.request('auth.login',{username,password},false)
    this.guard(e)
    if(!data?.token || !(data.expires_in>0)) throw new Error('登录响应无效')
    this.token=data.token
    this.expiry=Date.now()+data.expires_in*1000
  }
  async request(cmd:string,args:Record<string,unknown>={},auth=true,timeoutMs=cmd==='network.scan'?30000:20000):Promise<any>{
    const e=this.epoch
    await delay(Math.max(0,210-(Date.now()-this.last)))
    this.guard(e)
    if(this.pending) throw new Error('上一条操作尚未完成')
    if(auth && !this.authenticated) throw new Error('请重新登录设备')
    const id='wx-'+Date.now().toString(36)+'-'+(++this.seq)
    const data=encode(JSON.stringify({version:'1.0',id,cmd,args,token:auth?this.token:undefined})+'\n')
    if(data.length>512) throw new Error('命令内容过长')
    this.reader.reset()
    let done=false, sent=false
    const result=new Promise<any>((resolve,reject)=>{
      const timer=setTimeout(()=>{
        if(this.pending?.id!==id) return
        this.pending.finish(new Error('设备响应超时，请刷新确认'))
        if(!sent && this.epoch===e) void this.close()
      },timeoutMs)
      this.pending={id,finish:(err,value)=>{
        if(done) return
        done=true;clearTimeout(timer);this.pending=undefined
        if(err) reject(err);else resolve(value)
      }}
    })
    const write=async()=>{
      for(let i=0;i<data.length&&!done;i+=20){
        this.guard(e)
        this.last=Date.now()
        await call('writeBLECharacteristicValue',{deviceId:this.handle,serviceId:SERVICE,characteristicId:RX,
          ...(this.noResponse?{writeType:'writeNoResponse'}:{}),value:data.slice(i,i+20).buffer})
        if(i+20<data.length&&!done) await delay(20)
      }
      sent=true
    }
    write().catch(err=>{
      if(this.pending?.id!==id) return
      this.pending.finish(err)
      // 写入中断可能在固件端留下半行。重新连接后才允许继续发送命令。
      if(this.epoch===e) void this.close()
    })
    const value=await result
    this.guard(e)
    return value
  }
}
