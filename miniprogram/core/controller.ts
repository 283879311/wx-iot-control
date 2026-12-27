import {snapshot,bindingStatus} from './cloudHint'
import {allowedPatch,requireChange,defaultPassword} from './settings'
import type {Domain,Patch} from './settings'
import {demo,isDevelopment,httpOrigin} from './testEndpoint'
import {Channels,NeedNearby} from './channel'
import {metadata,overview} from './overview'
import {credential,persist} from './servers'
import {AccessDenied,Unreachable,rpc,targetFor,deviceAuth,identifyByToken,apiKey} from './thingsboard'
import type {Target,Command,Grant} from './thingsboard'
import {sameTarget,bindingToken} from './binding'
import {Ble,UnsupportedDomain} from './ble'
import type {Nearby} from './ble'
import {devices,find,remember,remove} from './devices'
import type {Device} from './devices'

export interface Outputs { relay_on:boolean; led_on:boolean; input_active:boolean; io_seq:number; io_source:string }
function outputs(raw:any):Outputs{
  if(!raw || ['relay_on','led_on','input_active'].some(k=>typeof raw[k]!=='boolean')) throw new Error('设备状态不完整')
  return {relay_on:raw.relay_on,led_on:raw.led_on,input_active:raw.input_active,io_seq:raw.io_seq,io_source:raw.io_source}
}

export interface Handoff {
  key:string
  phase:'checking'|'remote'|'failed'
  message:string
  io?:Outputs
}

class GrantStorageError extends Error {}

export class Controller {
  constructor(private readonly origin=''){
    this.ble.onExpired=()=>{this.active='';this.locked='';this.emit()}
    this.ble.onLoss=()=>{
      const key=this.sessionKey
      this.sessionKey=''
      this.localChoice=''
      this.active=''; this.locked=''; this.candidate=undefined
      if(this.timer) clearTimeout(this.timer)
      if(key)this.resumeRemote(key)
      else this.emit()
    }
  }
  private ble=new Ble()
  private channels=new Channels()
  private grants=new Map<string,Grant>()
  private grant(key:string){
    if(!isDevelopment())return
    const found=this.grants.get(key)
    if(found?.until&&found.until<=Date.now()){this.revoke(key);return}
    if(found)return found
    const target=find(key)?.remote
    if(!target)return
    const auth=credential(key,target)
    if(!auth)return
    const restored={...auth,target}
    this.grants.set(key,restored)
    return restored
  }
  remembered(key:string){
    const target=find(key)?.remote
    return !!target && !!credential(key,target)
  }
  keepAuto(key:string){return find(key)?.keepAuto!==false}
  temporaryUntil(key:string){return this.grant(key)?.until}
  setKeepAuto(key:string,save:boolean){
    if(this.busy)throw new Error('请等待当前操作完成')
    const item=find(key)
    const grant=this.grant(key)
    if(!item||(!item.handle&&!grant))throw new Error('请先绑定设备')
    // 手填的普通 API Key 保留独立的保存选择。
    if(grant&&(grant.until||grant.target.identity==='device')){
      if(!item.remote||!sameTarget(item.remote,grant.target))throw new Error('设备绑定已变更，请重新授权')
      if(save!==this.remembered(key))persist(key,grant.target,save?grant.auth:'',grant.until)
    }
    if((item.keepAuto!==false)!==save)remember({...item,keepAuto:save})
  }
  private revoke(key:string){
    if(this.localChoice===key)this.localChoice=''
    this.grants.delete(key)
    this.channels.recheck(key)
    const target=find(key)?.remote
    if(target&&credential(key,target))persist(key,target,'')
  }
  clearKey(key:string){
    if(this.busy)throw new Error('请等待当前操作完成')
    this.revoke(key)
    this.lastBinding={key,message:'本机授权已清除，请重新授权'}
    this.emit()
  }
  async summary(key:string){
    const grant=this.grant(key)
    if(!grant||this.isDemo(key))return
    try{
      const result=await overview(grant.target,grant.auth,find(key)?.name)
      if(this.grants.get(key)===grant)return result
    }catch(err){
      if(this.grants.get(key)!==grant)return
      if(err instanceof AccessDenied){this.revoke(key);this.emit()}
      throw err
    }
  }
  private focus=''
  private lastReply=0
  select(key:string){if(find(key)) this.focus=key}
  get selected(){return find(this.focus)||this.current||devices()[0]}
  ready(key:string){
    const item=find(key)
    if(!item)return false
    if(item.remote)return this.usingLocal(key)||isDevelopment()&&(!!this.grant(key)||this.isDemo(key))
    return this.current?.key===key
  }
  isDemo(key:string){return key===demo.key}
  private demoGrant(key:string,target?:Target){
    if(!isDevelopment()||key!==demo.key||target?.origin!==demo.origin||target.uuid!==demo.uuid)return
    return {target,auth:'ApiKey local-demo-only'}
  }
  async openDemo(){
    return this.task(async()=>{
      const target=targetFor(demo.origin,demo.uuid)
      const grant=this.demoGrant(demo.key,target)
      if(!grant)throw new Error('仅限本地演示')
      const info=await this.cloud(grant,'device.info',{})
      if(info?.device_id!==demo.deviceId||!Array.isArray(info.protocol_versions)||!info.protocol_versions.includes('1.0'))
        throw new Error('本机端口未返回模拟设备身份，请核对模拟服务')
      remember({key:demo.key,handle:'',deviceId:demo.deviceId,name:find(demo.key)?.name||'模拟控制器',
        firmware:info.firmware||'',build:'',remote:target})
      this.focus=demo.key
      this.channels.recheck(demo.key)
      this.emit()
      return demo.key
    })
  }
  // 新增和迁移共用只读核对流程。失败时不动旧绑定和原凭据。
  async bindDeviceToken(endpoint:string,token:string,save=true,key='',expectedUuid='',expectedId=''){
    return this.task(async()=>{
      const previous=key?find(key):undefined
      if(key&&!previous)throw new Error('设备已被移除')
      if(this.isDemo(key))throw new Error('模拟设备不接受真实授权')
      const pinned=previous?.remote||(!previous?.brokerStale?previous?.broker?.cloud:undefined)
      const origin=httpOrigin(endpoint)
      if(origin===demo.origin)throw new Error('该端口仅供本机模拟')
      if(pinned&&pinned.origin!==origin)throw new Error('Web 地址与设备记录不一致')
      if(pinned&&expectedUuid.trim()&&targetFor(origin,expectedUuid).uuid!==pinned.uuid)
        throw new Error('UUID 与设备记录不一致')
      const auth=deviceAuth(token)
      const {target,info}=await identifyByToken(origin,auth,pinned?.uuid||expectedUuid)
      this.lastReply=Date.now()
      this.checkInfo(info,previous?.deviceId||expectedId.trim(),previous?.uid)
      if(devices().some(d=>d.key!==key&&d.remote&&sameTarget(d.remote,target)))
        throw new Error('目标已在本机，请到原设备更新授权')
      const grant={target,auth}
      const io=outputs(await this.cloud(grant,'io.get',{}))
      const id=key||'cloud-'+Date.now()
      const current=key?find(key):undefined
      const b=current?.broker
      const confirmedBroker=current?.confirmedBroker||(!current?.brokerStale&&b&&b.backend!=='custom'
        ?{host:b.host,port:b.port}:undefined)
      remember({...current,confirmedBroker,key:id,handle:current?.handle||'',name:current?.name||info.device_id,
        deviceId:info.device_id,uid:info.device_uid||current?.uid||'',firmware:info.firmware||current?.firmware||'',
        build:info.build_sha||current?.build||'',remote:target,keepAuto:save,pendingIdentity:false})
      this.grants.set(id,grant)
      this.channels.confirmRemoteRead(id)
      if(this.switching?.key===id)this.switching.verified=io
      this.focus=id
      this.localChoice=''
      this.lastBinding=undefined
      this.unavailable=''
      try{persist(id,target,save?auth:'')}
      catch(_){
        persist(id,target,'')
        this.emit()
        throw new GrantStorageError('仅本次授权成功，本机保存失败，请检查可用空间')
      }
      this.emit()
      return id
    })
  }
  async addCloud(endpoint:string,uuid:string,secret:string,expectedId:string,save=false){
    return this.task(async()=>{
      const target=targetFor(endpoint,uuid)
      if(target.origin===demo.origin)throw new Error('该端口仅供本机模拟')
      const auth=apiKey(secret),expected=expectedId.trim()
      if(devices().some(d=>d.remote?.origin===target.origin&&d.remote.uuid===target.uuid))
        throw new Error('目标已在本机，请到设备详情更新授权')
      const grant={target,auth}
      const name=await metadata(target,auth)
      let info
      try{
        info=await this.cloud(grant,'device.info',{})
        this.checkInfo(info,expected)
      }catch(err){
        if(!(err instanceof Unreachable))throw err
        // 平台元数据有效但 RPC 暂不可达，先保留只读记录。
      }
      const key='cloud-'+Date.now()
      remember({key,handle:'',name,deviceId:info?.device_id||expected,firmware:info?.firmware||'',
        build:info?.build_sha||'',uid:info?.device_uid||'',remote:target,pendingIdentity:!info})
      if(save)persist(key,target,grant.auth)
      this.grants.set(key,grant)
      this.focus=key
      this.emit()
      return key
    })
  }
  private checkInfo(info:any,expected:string,uid?:string){
    if(!info||typeof info.device_id!=='string'||!info.device_id||
       (expected&&expected!==info.device_id)||(uid&&uid!==info.device_uid)||
       !Array.isArray(info.protocol_versions)||!info.protocol_versions.includes('1.0'))
      throw new Error('远程设备身份或协议不匹配')
  }
  label(key:string){
    if(this.checking(key))return '正在切换远程'
    const item=find(key)
    if(this.isDemo(key))return '本机模拟'
    if(item?.remote){
      if(this.usingLocal(key)&&!this.grant(key))return '蓝牙本地控制'
      if(!isDevelopment())return 'HTTP 测试已关闭'
      if(!this.grant(key))return '待远程授权'
      const route=this.channels.source(key)
      if(route==='ble'&&this.current?.key===key) return '蓝牙备用'
      if(route==='remote')return 'ThingsBoard 远程 · MQTT'
      return this.unavailable===key?'远程未确认':'优先远程'
    }
    if(this.current?.key!==key&&item?.broker?.cloud)return '已读取 UUID · 待授权'
    return this.current?.key===key?'蓝牙已连接':'待连接蓝牙'
  }
  authorized(key:string){return !!this.grant(key)}
  private async cloud(grant:Grant,cmd:Command,args:Record<string,unknown>){
    const wait=Math.min(220,220-(Date.now()-this.lastReply))
    if(wait>0)await new Promise<void>(done=>setTimeout(done,wait))
    try{return await rpc(grant.target,grant.auth,cmd,args)}
    finally{this.lastReply=Date.now()}
  }
  async authorize(key:string,uuid:string,secret:string,endpoint=this.origin,save=false){
    return this.task(async()=>{
      const item=find(key)
      if(!item)throw new Error('设备已被移除')
      if(this.isDemo(key))throw new Error('模拟设备不接受真实授权')
      const target=targetFor(endpoint,uuid)
      if(target.origin===demo.origin)throw new Error('该端口仅供本机模拟，请从连接页打开演示')
      if(item.remote && (item.remote.origin!==target.origin||item.remote.uuid!==target.uuid))
        throw new Error('请先解除原远程绑定')
      if(!item.remote&&this.current?.key!==key)throw new Error('首次绑定用户 Key 需先登录设备蓝牙')
      if(devices().some(d=>d.key!==key && d.remote?.origin===target.origin && d.remote.uuid===target.uuid))
        throw new Error('该远程设备已绑定到本机其他记录')
      const grant={target,auth:apiKey(secret)}
      if(item.remote?.identity!=='device')this.revoke(key)
      const info=await this.cloud(grant,'device.info',{})
      this.checkInfo(info,item.deviceId,item.uid)
      if(!item.remote && this.current?.key!==key)throw new Error('绑定期间蓝牙已断开')
      const saved=find(key)
      if(!saved) throw new Error('设备记录已移除')
      // 首次绑定通过远端身份核对后，记住当时的 MQTT → Web 配对。
      const b=saved.broker
      const confirmedBroker=saved.remote?saved.confirmedBroker:
        b&&!saved.brokerStale&&b.backend!=='custom'?{host:b.host,port:b.port}:undefined
      if(item.remote?.identity==='device')this.revoke(key)
      remember({...saved,remote:target,confirmedBroker,deviceId:info.device_id,pendingIdentity:false,
        firmware:info.firmware||saved.firmware,build:info.build_sha||saved.build,uid:info.device_uid||saved.uid})
      if(save)persist(key,target,grant.auth)
      this.grants.set(key,grant)
      this.lastBinding=undefined
      this.unavailable=''
      this.localChoice=''
      this.focus=key
      this.channels.recheck(key)
      this.emit()
    })
  }
  async unbind(key:string){
    return this.task(async()=>{
      const item=find(key)
      if(!item)return
      if(!item.handle)throw new Error('纯云端设备请从本机移除')
      this.revoke(key)
      const {remote,confirmedBroker,...record}=item
      remember(record)
      this.emit()
    })
  }
  async nearby(key:string){
    const item=find(key)
    if(!item || !item.handle)throw new Error('请在连接页重新选择目标设备')
    if(this.linked){
      if(this.pending?.key!==key)throw new Error('蓝牙已连接其他设备，请在连接页断开后重试')
      return
    }
    const seen=await this.identify({handle:item.handle,name:item.name,rssi:0,hint:item.handle.slice(-6)})
    if(seen.key!==key){
      await this.disconnect()
      throw new Error('附近设备与所选记录不一致')
    }
  }
  private localChoice=''
  useLocal(key:string){
    this.check(key)
    if(this.busy||this.authorized(key))throw new Error('请先确认当前授权状态')
    this.localChoice=key
    this.emit()
  }
  private usingLocal(key:string){
    return this.localChoice===key&&this.current?.key===key
  }
  private locked=''
  get mustChange(){return this.ble.authenticated?this.locked:''}
  // BLE token 过期后仍需识别随后断开的设备。仅在完成登录后设置。
  private sessionKey=''
  private active=''
  private candidate?:Device
  private get busy(){return !!this.idle}
  private listeners=new Set<(event?:Handoff)=>void>()
  private timer?:ReturnType<typeof setTimeout>
  private emit(event?:Handoff){this.listeners.forEach(fn=>fn(event))}
  watch(fn:(event?:Handoff)=>void){this.listeners.add(fn);return ()=>{this.listeners.delete(fn)}}
  get linked(){return this.ble.connected}
  get current(){return this.active && this.ble.authenticated ? find(this.active):undefined}
  get pending(){
    const item=this.candidate
    return item ? {...item,name:find(item.key)?.name||item.name}:undefined
  }
  async stopScan(){await this.ble.stopScan()}
  async scan(report:(n:Nearby)=>void){await this.ble.scan(report)}
  private idle?:Promise<void>
  private switching?:{key:string,done:Promise<void>,verified?:Outputs}
  checking(key:string){return this.switching?.key===key}
  private lastBinding?:{key:string,message:string}
  private unavailable=''
  private resumeRemote(key:string){
    // 只接管刚失去蓝牙的设备。保留未确认写入标志，先等在途操作结束。
    this.channels.recheck(key)
    const pending=this.idle
    const run=async():Promise<Handoff|undefined>=>{
      if(pending)await pending
      const item=find(key)
      if(this.linked||!item||this.switching?.key!==key)return
      if(!item.remote||!this.authorized(key)){
        const reason=this.lastBinding?.key===key?this.lastBinding.message:
          item.remote?'授权已过期或未保存，请重新授权':
          item.broker?.cloud?'已读取 UUID，尚未领取授权，请重新登录蓝牙并获取授权':'尚未绑定云端，请重新登录蓝牙'
        return {key,phase:'failed' as const,message:'蓝牙已断开。'+reason}
      }
      const uncertain=this.channels.needsRead(key)
      try{
        // 若刚刚在授权核对中完成了远程回读，沿用同一份结果。
        const verified=this.switching.verified
        if(verified)this.channels.confirmRemoteRead(key)
        const io=verified||await this.read(key)
        if(!this.authorized(key))throw new Error('授权已失效，请重新授权')
        return {key,phase:'remote' as const,io,message:uncertain?
          '已通过 ThingsBoard 回读当前状态，未重发上次控制指令':'蓝牙已断开，已通过 ThingsBoard 读取设备状态'}
      }catch(err){
        const reason=err instanceof NeedNearby?'ThingsBoard 暂未响应，请检查网络和设备 MQTT 后刷新':
          err instanceof Error?err.message:'请刷新重试'
        return {key,phase:'failed' as const,message:'未能切换到远程。'+reason}
      }
    }
    const done=Promise.resolve().then(run).catch(()=>({
      key,phase:'failed' as const,message:'无法核对本机授权，请重新打开设备确认'
    })).then(result=>{
      if(this.switching?.done!==done)return
      this.switching=undefined
      if(result){
        this.unavailable=result.phase==='failed'?key:''
        this.emit(result)
      }else this.emit({key,phase:'failed',message:'连接已变化，请重新读取设备状态'})
    })
    this.switching={key,done}
    this.emit({key,phase:'checking',message:'蓝牙已断开，正在核对远程连接…'})
  }
  private async task<T>(f:()=>Promise<T>){
    if(this.busy) throw new Error('请等待当前操作完成')
    let finish!:()=>void
    this.idle=new Promise<void>(resolve=>{finish=resolve})
    try{return await f()}finally{this.idle=undefined;finish()}
  }
  async identify(found:Nearby){
    return this.task(async()=>{
      const info=await this.ble.connect(found.handle)
      try{
        if(!info?.device_id || !Array.isArray(info.protocol_versions) || !info.protocol_versions.includes('1.0')) throw new Error('请确认设备支持固件 v1 命令')
        const prior=devices().find(d=>d.handle===found.handle)
        if(prior && (prior.deviceId!==info.device_id || (prior.uid && prior.uid!==info.device_uid))) throw new Error('身份与本机记录不一致，请重新选择')
        const known=prior || (info.device_uid ? devices().find(d=>d.handle&&d.uid===info.device_uid):undefined)
        this.candidate={...(known?.remote?{remote:known.remote}:{}),key:known?.key||'local-'+Date.now(),handle:found.handle,
          name:known?.name||info.device_id,deviceId:info.device_id,firmware:info.firmware||'',
          build:info.build_sha||'',uid:info.device_uid||''}
        return this.candidate
      }catch(err){await this.ble.close();throw err}
    })
  }
  private checkPair(pairKey:string,item:Device){
    const target=find(pairKey)
    if(!target?.remote||target.pendingIdentity||target.handle||target.deviceId!==item.deviceId||
       (target.uid&&target.uid!==item.uid)||find(item.key)?.remote||this.isDemo(pairKey))
      throw new Error('无法关联，请核对设备身份和已有蓝牙绑定')
    if(!item.brokerStale&&item.broker?.cloud&&!sameTarget(item.broker.cloud,target.remote))
      throw new Error('蓝牙设备上报的云端目标与待关联设备不一致')
    return target
  }
  async pairCurrent(key:string){
    return this.task(async()=>{
      const local=this.current
      if(!local)throw new Error('请先登录附近设备')
      const cloud=this.checkPair(key,local)
      if(this.channels.needsRead(local.key))throw new Error('请先刷新蓝牙设备的输出状态')
      const merged={...local,key,name:cloud.name,remote:cloud.remote,confirmedBroker:cloud.confirmedBroker}
      remember(merged,local.key)
      this.channels.reset(local.key)
      this.channels.recheck(key)
      this.active=this.sessionKey=key
      this.focus=key
      this.candidate=merged
      this.emit()
    })
  }
  private readLocal(cmd:string,args:Record<string,unknown>){
    const domains=args.domains
    if(cmd==='config.get'&&Array.isArray(domains)&&domains.length===1&&domains[0]==='mqtt'&&isDevelopment())
      return this.brokerConfig()
    return this.ble.request(cmd,args)
  }
  private async brokerConfig(){
    try{return await this.ble.request('config.get',{domains:['mqtt','cloud']},true,6500)}
    catch(error){
      if(!(error instanceof UnsupportedDomain))throw error
      return this.ble.request('config.get',{domains:['mqtt']},true,4500)
    }
  }
  async authenticate(user:string,password:string,pairKey=""){
    return this.task(async()=>{
      const item=this.candidate
      if(!item||!this.ble.connected) throw new Error('请重新选择设备')
      if(!user.trim()||!password) throw new Error('请输入设备管理员账号和密码')
      if(pairKey){
        this.checkPair(pairKey,item)
        if(this.channels.needsRead(item.key))throw new Error('请先刷新蓝牙设备的输出状态')
      }
      await this.ble.login(user.trim(),password)
      if(item!==this.candidate || !this.ble.authenticated) throw new Error('会话已变化')
      this.localChoice=''
      this.locked=''
      if(password===defaultPassword&&requireChange()){
        // No binding, merge, saved device or control session until re-login.
        this.active=''
        this.locked=item.key
        if(this.timer)clearTimeout(this.timer)
        this.timer=setTimeout(()=>{this.locked='';this.emit()},this.ble.expiresInMs)
        this.emit()
        return item.key
      }
      // 登录成功后只读一次。不探测 Web API，不中断仍然有效的 BLE 会话。
      let broker
      if(isDevelopment()){
        try{
          const data=await this.brokerConfig()
          broker=snapshot(data?.mqtt,data?.cloud)
        }catch(_){ /* 旧设备可能拒绝查询，仍允许本地操作 */ }
        if(item!==this.candidate||!this.ble.authenticated)throw new Error('蓝牙会话已结束，请重新登录')
      }
      if(pairKey&&broker)this.checkPair(pairKey,{...item,broker,brokerStale:false})
      const current=find(pairKey||item.key)
      this.candidate={...item,key:pairKey||item.key,name:current?.name||item.name,
        broker:broker||current?.broker,brokerStale:!broker,confirmedBroker:current?.confirmedBroker,keepAuto:current?.keepAuto}
      if(current?.remote)this.candidate.remote=current.remote
      else delete this.candidate.remote
      remember(this.candidate,pairKey?item.key:undefined)
      if(pairKey)this.channels.reset(item.key)
      this.active=this.sessionKey=this.candidate.key
      this.focus=this.active
      if(this.timer) clearTimeout(this.timer)
      this.timer=setTimeout(()=>{this.active='';this.emit()},this.ble.expiresInMs)
      this.emit()
      return this.active
    })
  }
  async autoBind(key:string,save=this.keepAuto(key),waitForSync=true):Promise<{state:string,message:string}>{
    const local=(message:string)=>{
      this.lastBinding={key,message}
      return {state:'local',message}
    }
    if(!isDevelopment())return local('此版本仅启用近场控制')
    this.check(key)
    const d=find(key)!
    const b=d.broker
    if(d.remote&&!d.brokerStale&&b?.cloud&&!sameTarget(d.remote,b.cloud))
      return local('已有绑定与设备上报不一致，未更换')
    this.setKeepAuto(key,save)
    // 已保存的固定 Token 和手填用户 Key 继续使用。旧临时授权仅在新凭据核对成功后替换。
    const existing=this.grant(key)
    if(existing&&!existing.until)return {state:'bound',message:this.remembered(key)?'授权已记住':'仅本次授权'}
    if(!b||d.brokerStale)return local('云端配置读取失败，可在控制页重试')
    if(b.backend==='custom')return local('当前使用自定义 MQTT，仅添加蓝牙')
    // 刚开机时 MQTT 可能还在连接。仅补读公开配置，不重复领取凭据或重发控制。
    if(waitForSync&&b.deviceBinding&&(b.syncState==='waiting'||b.syncState==='cached')){
      const session=this.candidate
      for(const delay of [1200,1800,2500]){
        await new Promise<void>(resolve=>setTimeout(resolve,delay))
        if(this.candidate!==session||this.current?.key!==key)return local('蓝牙会话已变化，请重新登录')
        try{await this.readBroker(key)}
        catch(_){return local('设备尚未同步平台信息，请在蓝牙登录后重新读取')}
        const state=find(key)?.broker?.syncState
        if(state!=='waiting'&&state!=='cached')break
      }
      return this.autoBind(key,save,false)
    }
    // invalid_grant 仅指旧的 app_api_key，公开字段已同步。
    if(!b.deviceBinding||!b.connected||!b.cloud||(b.syncState!=='synced'&&b.syncState!=='invalid_grant'))
      return local(bindingStatus(d))
    if(devices().some(other=>other.key!==key&&other.remote&&sameTarget(other.remote,b.cloud!)))
      return local('已有对应的云端记录，请在控制页核对后关联')
    try{
      const value=await this.task(async()=>{
        this.check(key)
        const response=await this.ble.request('cloud.bind_device',{},true,6500)
        this.check(key)
        return response
      })
      if(value?.state==='change_password'){
        const message='首次自动绑定需要修改设备管理员密码，改密后将自动继续'
        this.lastBinding={key,message}
        return {state:'change_password',message}
      }
      if(value?.state==='offline')return local('设备已离线，请联网后重试')
      if(value?.state==='no_binding')return local('设备尚未同步平台 UUID')
      if(value?.state==='no_token')return local('设备尚未配置 ThingsBoard Access Token')
      let token
      try{token=bindingToken(value,b.cloud)}
      catch(err){return local(err instanceof Error?err.message:'设备 Token 无效')}
      await this.bindDeviceToken(b.cloud.origin,token,save,key,b.cloud.uuid)
      return {state:'bound',message:save?'已核对设备和 IO，固定 Token 已记住':'固定 Token 仅本次使用'}
    }catch(err){
      if(err instanceof GrantStorageError)return {state:'bound',message:err.message}
      if(err instanceof Unreachable)return local('云端暂时不可达，请检查设备 MQTT 和规则链后重试')
      if(err instanceof AccessDenied)return local(err.message)
      return local('未能核对设备身份、授权或状态，请在控制页重试')
    }
  }
  async changeAdmin(key:string,user:string,oldPassword:string,next:string,pairKey=''){
    if(!user.trim()||!oldPassword||next.length<8||next===oldPassword)
      throw new Error('请输入当前账号、原密码及至少 8 位不同的新密码')
    await this.task(async()=>{
      if(!this.mustChange||this.mustChange!==key||this.candidate?.key!==key)this.check(key)
      const reply=await this.ble.request('auth.admin.set',{old_password:oldPassword,new_password:next})
      if(reply?.saved!==true||reply.sessions_invalidated!==true)throw new Error('未确认改密结果，请重新登录核对')
      this.active='';this.locked=''
      if(this.timer)clearTimeout(this.timer)
      this.emit()
    })
    try{return await this.authenticate(user,next,pairKey)}
    catch(_){throw new Error('密码已保存，请用新密码重新登录')}
  }
  private check(key:string){
    if(!key || this.current?.key!==key) throw new Error('请先连接并登录这台设备')
  }
  private async dispatch<T>(key:string,cmd:Command,
      args:Record<string,unknown>,parse:(raw:any)=>T){
    return this.task(async()=>{
      const item=find(key)
      if(!item)throw new Error('请先连接并登录这台设备')
      const grant=this.demoGrant(key,item.remote)||this.grant(key)
      if(item.remote && !this.usingLocal(key) && !isDevelopment())throw new Error('HTTP 测试只在开发版开放')
      if(item.remote && !grant && !this.usingLocal(key))throw new Error('请先更新远程授权')
      if(grant && (item.remote?.uuid!==grant.target.uuid||item.remote.origin!==grant.target.origin||item.remote.identity!==grant.target.identity))
        throw new Error('设备绑定已变更，请重新授权')
      if(grant&&item.pendingIdentity){
        if(cmd==='io.set'||cmd==='config.set')throw new Error('请先刷新核对设备身份')
        try{
          const info=await this.cloud(grant,'device.info',{})
          this.checkInfo(info,item.deviceId,item.uid)
          remember({...item,pendingIdentity:false,deviceId:info.device_id,firmware:info.firmware||'',
            uid:info.device_uid||'',build:info.build_sha||''})
        }catch(err){
          if(err instanceof AccessDenied)this.revoke(key)
          if(err instanceof Unreachable)throw new Error('设备暂未响应，已保留云端记录。上线后请刷新')
          throw err
        }
      }
      const remote=grant ? async()=>parse(await this.cloud(grant,cmd,args)):undefined
      const local=this.current?.key===key?async()=>{
        this.check(key)
        const raw=await this.readLocal(cmd,args)
        this.check(key)
        return parse(raw)
      }:undefined
      try{return await this.channels.run(key,cmd,remote,item.handle?local:undefined)}
      catch(err){
        if(!item.handle && err instanceof NeedNearby){
          throw new Error(this.isDemo(key)?'本机演示没有响应，请检查模拟服务后刷新':'远程暂不可达，这条测试记录没有配对蓝牙')
        }
        if(err instanceof AccessDenied){
          this.revoke(key)
        }
        throw err
      }
    })
  }
  local(key:string,cmd:'uart.runtime'|'config.get'|'config.set'|'network.scan'|'network.tryconnect'|'network.apply'|'operation.get'|'network.cancel'|'network.status',args:Record<string,unknown>={}){
    return this.task(async()=>{
      this.check(key)
      const data=await this.readLocal(cmd,args)
      this.check(key)
      return data
    })
  }
  private updateBroker(key:string,raw?:unknown,cloud?:unknown){
    const d=find(key)
    if(!d?.handle)return
    const broker=snapshot(raw,cloud)
    remember({...d,broker:broker||d.broker,brokerStale:!broker})
  }
  async readBroker(key:string){
    const data=await this.config(key,'mqtt',true)
    if(!snapshot(data))throw new Error('设备未返回完整的 MQTT 主机和端口')
  }
  async config(key:string,domain:Domain,near=false){
    const args={domains:[domain]}
    const capture=near&&domain==='mqtt'
    try{
      const value=near?await this.local(key,'config.get',args):await this.dispatch(key,'config.get',args,x=>x)
      if(!value?.[domain])throw new Error('设备没有返回此配置')
      if(capture||(domain==='mqtt'&&this.channels.source(key)==='ble'))this.updateBroker(key,value.mqtt,value.cloud)
      return value[domain]
    }catch(err){
      if(capture)this.updateBroker(key)
      throw err
    }
  }
  network(key:string){return this.dispatch(key,'network.status',{},x=>x)}
  runtime(key:string,near=false){return near?this.local(key,'uart.runtime'):this.dispatch(key,'uart.runtime',{},x=>x)}
  async configure(key:string,domain:Domain,patch:Patch){
    if(!allowedPatch(domain,patch))throw new Error('没有有效配置变更')
    // 设备改参可能导致断链。回读确认前停用旧地址建议。
    if(domain==='mqtt'&&this.current?.key===key)this.updateBroker(key)
    const response=domain==='network'||domain==='mqtt'||domain==='bluetooth'||(this.current?.key===key&&!this.ready(key))
      ?await this.local(key,'config.set',{patch})
      :await this.dispatch(key,'config.set',{patch},x=>x)
    if(response?.saved!==true)throw new Error('设备未确认保存，请回读')
    return response
  }
  read(key:string){return this.dispatch(key,'io.get',{},outputs)}
  set(key:string,field:'relay_on'|'led_on',value:boolean){
    return this.dispatch(key,'io.set',{[field]:value},raw=>{
      if(raw?.success!==true)throw new Error('设备未确认执行')
      return outputs(raw)
    })
  }
  status(key:string){
    return this.dispatch(key,'device.status',{},data=>{
      if(!data||data.device_id!==find(key)?.deviceId)throw new Error('设备身份不一致')
      return data
    })
  }
  async disconnect(){
    await this.ble.close()
    await this.switching?.done
  }
  async forget(key:string){
    return this.task(async()=>{
      if(this.candidate?.key===key||this.active===key){
        this.active=this.sessionKey=''
        await this.ble.close()
      }
      this.revoke(key)
      this.channels.reset(key)
      remove(key);this.emit()
    })
  }
}
export const controller=new Controller()
