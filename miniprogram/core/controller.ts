import {snapshot} from './cloudHint'
import {allowedPatch} from './settings'
import type {Domain,Patch} from './settings'
import {demo,isDevelopment} from './testEndpoint'
import {Channels,NeedNearby} from './channel'
import {metadata,overview} from './overview'
import {credential,persist} from './servers'
import {AccessDenied,Unreachable,rpc,targetFor} from './thingsboard'
import type {Target,Command} from './thingsboard'
import {sameTarget} from './binding'
import {Ble,UnsupportedDomain} from './ble'
import type {Nearby} from './ble'
import {devices,find,remember,remove} from './devices'
import type {Device} from './devices'

export interface Outputs { relay_on:boolean; led_on:boolean; input_active:boolean; io_seq:number; io_source:string }
function outputs(raw:any):Outputs{
  if(!raw || ['relay_on','led_on','input_active'].some(k=>typeof raw[k]!=='boolean')) throw new Error('设备状态不完整')
  return {relay_on:raw.relay_on,led_on:raw.led_on,input_active:raw.input_active,io_seq:raw.io_seq,io_source:raw.io_source}
}

export class Controller {
  constructor(private readonly origin=''){
    this.ble.onExpired=()=>{this.active='';this.emit()}
    this.ble.onLoss=()=>{
      this.active=''; this.candidate=undefined
      if(this.timer) clearTimeout(this.timer)
      this.emit()
    }
  }
  private ble=new Ble()
  private channels=new Channels()
  private grants=new Map<string,{target:Target,auth:string}>()
  private grant(key:string){
    if(!isDevelopment())return
    const found=this.grants.get(key)
    if(found)return found
    const target=find(key)?.remote
    if(!target)return
    const auth=credential(key,target)
    if(!auth)return
    const restored={auth,target}
    this.grants.set(key,restored)
    return restored
  }
  remembered(key:string){
    const target=find(key)?.remote
    return !!target && !!credential(key,target)
  }
  private revoke(key:string){
    this.grants.delete(key)
    this.channels.recheck(key)
    const target=find(key)?.remote
    if(target&&credential(key,target))persist(key,target,'')
  }
  clearKey(key:string){
    if(this.busy)throw new Error('请等待当前操作完成')
    this.revoke(key)
    this.emit()
  }
  async summary(key:string){
    const grant=this.grant(key)
    if(!grant||this.isDemo(key))return
    try{
      const result=await overview(grant.target,grant.auth)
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
    if(item.remote)return isDevelopment()&&(!!this.grant(key)||this.isDemo(key))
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
      const info=await this.cloud(target,grant.auth,'device.info',{})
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
  async addCloud(endpoint:string,uuid:string,secret:string,expectedId:string,save=false){
    return this.task(async()=>{
      const target=targetFor(endpoint,uuid)
      if(target.origin===demo.origin)throw new Error('该端口仅供本机模拟')
      const raw=secret.trim(),expected=expectedId.trim()
      if(!raw||/\s/.test(raw))throw new Error('请提供单设备 API Key')
      if(devices().some(d=>d.remote?.origin===target.origin&&d.remote.uuid===target.uuid))
        throw new Error('目标已在本机，请到设备详情更新授权')
      const auth='ApiKey '+raw
      const name=await metadata(target,auth)
      let info
      try{
        info=await this.cloud(target,auth,'device.info',{})
        this.checkInfo(info,expected)
      }catch(err){
        if(!(err instanceof Unreachable))throw err
        // 平台元数据有效但 RPC 暂不可达，先保留只读记录。
      }
      const key='cloud-'+Date.now()
      remember({key,handle:'',name,deviceId:info?.device_id||expected,firmware:info?.firmware||'',
        build:info?.build_sha||'',uid:info?.device_uid||'',remote:target,pendingIdentity:!info})
      if(save)persist(key,target,auth)
      this.grants.set(key,{target,auth})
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
    const item=find(key)
    if(this.isDemo(key))return '本机模拟'
    if(item?.remote){
      if(!isDevelopment())return 'HTTP 测试已关闭'
      if(!this.grant(key))return '待远程授权'
      const route=this.channels.source(key)
      if(route==='ble'&&this.current?.key===key) return '蓝牙备用'
      return route==='remote'?'上次使用远程':'优先远程'
    }
    return this.current?.key===key?'蓝牙已连接':'待连接蓝牙'
  }
  authorized(key:string){return !!this.grant(key)}
  private async cloud(target:Target,auth:string,cmd:Command,args:Record<string,unknown>){
    const wait=220-(Date.now()-this.lastReply)
    if(wait>0)await new Promise<void>(done=>setTimeout(done,wait))
    try{return await rpc(target,auth,cmd,args)}
    finally{this.lastReply=Date.now()}
  }
  async authorize(key:string,uuid:string,apiKey:string,endpoint=this.origin,save=false){
    return this.task(async()=>{
      const item=find(key)
      if(!item)throw new Error('设备已被移除')
      if(this.isDemo(key))throw new Error('模拟设备不接受真实授权')
      const target=targetFor(endpoint,uuid)
      if(target.origin===demo.origin)throw new Error('该端口仅供本机模拟，请从连接页打开演示')
      if(item.remote && (item.remote.origin!==target.origin||item.remote.uuid!==target.uuid))
        throw new Error('请先解除原远程绑定')
      if(!item.remote && this.current?.key!==key)throw new Error('首次绑定需先登录该设备的蓝牙')
      if(devices().some(d=>d.key!==key && d.remote?.origin===target.origin && d.remote.uuid===target.uuid))
        throw new Error('该远程设备已绑定到本机其他记录')
      const raw=apiKey.trim()
      if(!raw||/\s/.test(raw))throw new Error('请提供单设备 API Key')
      const auth='ApiKey '+raw
      // 更换授权前清除旧会话。拒绝、撤销或身份不符时不能再用旧 Key。
      this.revoke(key)
      const info=await this.cloud(target,auth,'device.info',{})
      this.checkInfo(info,item.deviceId,item.uid)
      if(!item.remote && this.current?.key!==key)throw new Error('绑定期间蓝牙已断开')
      const saved=find(key)
      if(!saved) throw new Error('设备记录已移除')
      // 仅初次显式绑定且用户核对成功后，记住当时的 MQTT → Web 配对。
      const b=saved.broker
      const confirmedBroker=saved.remote?saved.confirmedBroker:
        b&&!saved.brokerStale&&b.backend!=='custom'?{host:b.host,port:b.port}:undefined
      remember({...saved,remote:target,confirmedBroker,deviceId:info.device_id,pendingIdentity:false,
        firmware:info.firmware||saved.firmware,build:info.build_sha||saved.build,uid:info.device_uid||saved.uid})
      if(save)persist(key,target,auth)
      this.grants.set(key,{target,auth})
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
  private active=''
  private candidate?:Device
  private busy=false
  private listeners=new Set<()=>void>()
  private timer?:ReturnType<typeof setTimeout>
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
      this.active=key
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
        broker:broker||current?.broker,brokerStale:!broker,confirmedBroker:current?.confirmedBroker}
      if(current?.remote)this.candidate.remote=current.remote
      else delete this.candidate.remote
      remember(this.candidate,pairKey?item.key:undefined)
      if(pairKey)this.channels.reset(item.key)
      this.active=this.candidate.key
      this.focus=this.active
      if(this.timer) clearTimeout(this.timer)
      this.timer=setTimeout(()=>{this.active='';this.emit()},this.ble.expiresInMs)
      this.emit()
      return this.active
    })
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
      if(item.remote && !isDevelopment())throw new Error('HTTP 测试只在开发版开放')
      if(item.remote && !grant)throw new Error('请先更新远程授权')
      if(grant && (item.remote?.uuid!==grant.target.uuid||item.remote.origin!==grant.target.origin))
        throw new Error('设备绑定已变更，请重新授权')
      if(grant&&item.pendingIdentity){
        if(cmd==='io.set'||cmd==='config.set')throw new Error('请先刷新核对设备身份')
        try{
          const info=await this.cloud(grant.target,grant.auth,'device.info',{})
          this.checkInfo(info,item.deviceId,item.uid)
          remember({...item,pendingIdentity:false,deviceId:info.device_id,firmware:info.firmware||'',
            uid:info.device_uid||'',build:info.build_sha||''})
        }catch(err){
          if(err instanceof AccessDenied)this.revoke(key)
          if(err instanceof Unreachable)throw new Error('设备暂未响应，已保留云端记录。上线后请刷新')
          throw err
        }
      }
      const remote=grant ? async()=>parse(await this.cloud(grant.target,grant.auth,cmd,args)):undefined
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
  local(key:string,cmd:'config.get'|'config.set'|'network.scan'|'network.tryconnect'|'network.apply'|'operation.get'|'network.cancel'|'network.status',args:Record<string,unknown>={}){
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
  runtime(key:string){return this.dispatch(key,'uart.runtime',{},x=>x)}
  async configure(key:string,domain:Domain,patch:Patch){
    if(!allowedPatch(domain,patch))throw new Error('没有有效配置变更')
    // 设备改参可能导致断链。回读确认前停用旧地址建议。
    if(domain==='mqtt'&&this.current?.key===key)this.updateBroker(key)
    const response=domain==='network'||domain==='mqtt'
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
  async disconnect(){await this.ble.close()}
  async forget(key:string){
    return this.task(async()=>{
      if(this.candidate?.key===key||this.active===key) await this.disconnect()
      this.revoke(key)
      this.channels.reset(key)
      remove(key);this.emit()
    })
  }
}
export const controller=new Controller()
