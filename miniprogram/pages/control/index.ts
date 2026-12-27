import {bindingHint,bindingStatus,existingCloud} from '../../core/cloudHint'
import {servers} from '../../core/servers'
import {NeedNearby} from '../../core/channel'
import {isDevelopment} from '../../core/testEndpoint'
import {controller as c} from '../../core/controller'
import type {Outputs} from '../../core/controller'
import {find,rename} from '../../core/devices'
import {confirm,explain,home} from '../../core/ui'
type Field='relay_on'|'led_on'
function grantState(key:string){
  const until=c.temporaryUntil(key),saved=c.remembered(key),usingToken=find(key)?.remote?.identity==='device'&&c.authorized(key)
  const date=until?new Date(until):null
  const expires=date?(date.getMonth()+1)+'月'+date.getDate()+'日 '+date.toTimeString().slice(0,8):''
  return {authorized:c.authorized(key),saved,expires,usingToken,keepAuto:until||usingToken?saved:c.keepAuto(key),
    saveFailed:(!!until||usingToken)&&!saved&&c.keepAuto(key)}
}
Page({
  data:{build:'',capability:'',suggested:'',suggestedName:'',local:false,brokerInfo:'',hint:'',hosts:[] as ReturnType<typeof servers>,tokenMode:true,keep:true,keepAuto:true,usingToken:false,saved:false,expires:'',saveFailed:false,authorized:false,serverName:'',onlyRemote:false,route:'',bound:false,demo:false,endpoint:'',remoteEnabled:false,uuid:'',secret:'',showGrant:false,nearby:false,
    key:'',name:'',draft:'',deviceId:'',firmware:'',active:false,busy:false,
    io:null as Outputs|null,message:'',updated:''},
  off:undefined as undefined|(()=>void),
  epoch:0,
  onLoad(query:Record<string,string|undefined>){this.setData({key:query.key||''})},
  onShow(){
    const item=find(this.data.key)
    if(!item){home();return}
    this.setData({name:item.name,draft:item.name,deviceId:item.deviceId,firmware:item.firmware,onlyRemote:!item.handle})
    c.select(item.key)
    this.off=c.watch(event=>{
      if(event){
        if(event.key!==item.key)return
        // 旧请求的晚到回调不能覆盖切换后的读数。
        this.sync()
        this.setData({busy:event.phase==='checking',message:event.message,io:event.io||null,
          updated:event.io?new Date().toTimeString().slice(0,8):''})
      }else if(!this.data.busy){
        if(!c.authorized(item.key))this.sync()
        else this.setData({route:c.label(item.key),local:c.current?.key===item.key})
      }
    })
    this.sync()
    if(c.checking(item.key))this.setData({busy:true,message:'正在核对远程连接…'})
    else if(this.data.active)this.refresh()
  },
  leave(){this.off?.();this.epoch++},
  onHide(){this.leave();this.setData({secret:'',showGrant:false})},
  onUnload(){this.leave()},
  suggestion(endpoint:string){
    const d=find(this.data.key)
    const cloud=d&&existingCloud(d,endpoint)
    return cloud&&c.authorized(cloud.key)?{suggested:cloud.key,suggestedName:cloud.name}:{suggested:'',suggestedName:''}
  },
  async useExisting(){
    const {key,suggested,endpoint}=this.data,epoch=this.epoch
    const record=find(suggested)
    if(!record?.remote||this.data.busy||c.current?.key!==key)return
    if(!await confirm('关联已有云端设备','请核对实物与平台。将本机蓝牙记录合并到「'+record.name+'」'+
      '（'+endpoint+'，UUID 末六位 '+record.remote.uuid.slice(-6)+'），保留其名称与授权。'))return
    if(epoch!==this.epoch||c.current?.key!==key||this.suggestion(endpoint).suggested!==suggested)return
    this.setData({busy:true,secret:''})
    try{
      await c.pairCurrent(suggested)
      if(epoch===this.epoch)wx.redirectTo({url:'/pages/control/index?key='+encodeURIComponent(suggested),fail:()=>home()})
    }catch(err){if(epoch===this.epoch)this.setData({busy:false,message:explain(err)})}
  },
  sync(){
    this.epoch++
    const key=this.data.key,d=find(key)
    if(!d)return
    const target=d.remote,hosts=servers(),hint=bindingHint(d,hosts),auth=grantState(key)
    this.setData({build:d.build||'未知',capability:bindingStatus(d),...this.suggestion(hint.endpoint),hosts,tokenMode:true,keep:true,...auth,
      serverName:hosts.find(s=>s.origin===target?.origin)?.name||'',active:c.ready(key),route:c.label(key),bound:!!target,uuid:target?.uuid||(!d.brokerStale&&d.broker?.cloud?.uuid)||'',
      demo:c.isDemo(key),remoteEnabled:isDevelopment(),endpoint:hint.endpoint,
      local:c.current?.key===key,brokerInfo:hint.info,hint:hint.tip,
      io:null,message:'',busy:false,updated:'',nearby:false,showGrant:false,secret:''})
  },
  connect(){wx.navigateTo({url:'/pages/connect/index?back='+encodeURIComponent(this.data.key)})},
  settings(){wx.navigateTo({url:"/pages/settings/index?key="+encodeURIComponent(this.data.key)})},
  choose(e:{detail:{value:string}}){
    const endpoint=this.data.hosts[Number(e.detail.value)].origin.slice(7)
    this.setData({...this.suggestion(endpoint),endpoint,secret:'',uuid:'',hint:'已手动选择服务器。'})
  },
  keepKey(e:{detail:{value:boolean}}){this.setData({keep:e.detail.value})},
  keepAutoKey(e:{detail:{value:boolean}}){
    const {key,expires}=this.data
    if(!expires&&!this.data.usingToken){this.setData({keepAuto:e.detail.value});return}
    try{
      if(!c.temporaryUntil(key)&&!this.data.usingToken){this.sync();return}
      c.setKeepAuto(key,e.detail.value)
      this.setData({...grantState(key),message:e.detail.value?'已记住授权，重开后可直接控制':'已移除保存的授权，本次仍可使用'})
    }catch(err){this.setData({...grantState(key),message:explain(err)})}
  },
  pair(){
    wx.navigateTo({url:'/pages/connect/index?pair='+encodeURIComponent(this.data.key)})
  },
  useLocal(){
    try{c.useLocal(this.data.key);this.sync();this.refresh()}
    catch(err){this.setData({message:explain(err)})}
  },
  async clearKey(){
    if(!await confirm('清除本机授权','保留设备记录。可重新登录蓝牙自动绑定，或手动填写凭据。'))return
    try{c.clearKey(this.data.key);this.sync()}catch(err){this.setData({message:explain(err)})}
  },
  async importBroker(){
    if(this.data.busy)return
    const {key}=this.data,epoch=this.epoch
    this.setData({busy:true,secret:'',message:'正在通过蓝牙读取 MQTT 配置…'})
    let message='已更新本机记录，未修改设备'
    try{
      await c.readBroker(key)
      if(this.epoch!==epoch)return
      const result=await c.autoBind(key,this.data.keepAuto)
      if(this.epoch!==epoch)return
      if(result.state==='bound'){this.sync();await this.refresh();return}
      message=result.message
      if(result.state==='change_password'){
        this.setData({busy:false})
        wx.navigateTo({url:'/pages/connect/index?back='+encodeURIComponent(key)+'&change=1&keep='+(this.data.keepAuto?'1':'0')})
        return
      }
    }
    catch(err){message=explain(err)}
    if(this.epoch!==epoch)return
    const d=find(key)
    if(!d)return
    const hosts=servers(),hint=bindingHint(d,hosts)
    const local=c.current?.key===key
    this.setData({capability:bindingStatus(d),...this.suggestion(hint.endpoint),hosts,endpoint:hint.endpoint,brokerInfo:hint.info,hint:hint.tip,message,
      local,active:c.ready(key),route:c.label(key),busy:false,uuid:d.remote?.uuid||(!d.brokerStale&&d.broker?.cloud?.uuid)||''})
    if(!this.data.active)this.setData({io:null,updated:''})
  },
  toggleGrant(){this.setData({showGrant:!this.data.showGrant,secret:''})},
  enterEndpoint(e:{detail:{value:string}}){this.setData({suggested:'',suggestedName:'',endpoint:e.detail.value,uuid:'',secret:'',hint:'请核对手动输入的 Web 地址。'})},
  enterUuid(e:{detail:{value:string}}){this.setData({uuid:e.detail.value,secret:''})},
  changeMode(){this.setData({tokenMode:!this.data.tokenMode,keep:!this.data.tokenMode,secret:'',message:''})},
  enterKey(e:{detail:{value:string}}){this.setData({secret:e.detail.value})},
  async authorize(e:{detail:{value:{deviceToken?:string}}}){
    if(this.data.busy)return
    const {uuid,secret,endpoint,keep,tokenMode}=this.data
    await this.submitGrant(endpoint,uuid,tokenMode?e.detail.value.deviceToken||'':secret,keep)
  },
  async submitGrant(endpoint:string,uuid:string,secret:string,keep:boolean){
    const {key}=this.data,epoch=this.epoch
    if(!endpoint||(!this.data.tokenMode&&!uuid.trim())||!secret.trim()){
      this.setData({message:'请核对平台地址和所选身份的凭据'})
      return
    }
    this.setData({busy:true})
    if(!this.data.bound&&!await confirm('确认云端地址','请确认 '+endpoint+' 是该设备的 ThingsBoard Web API。确认后将核对远程身份。')){
      if(epoch===this.epoch)this.setData({busy:false})
      return
    }
    if(epoch!==this.epoch)return
    this.setData({secret:'',message:'正在核对远程身份…',io:null})
    try{
      if(this.data.tokenMode)await c.bindDeviceToken(endpoint,secret,keep,key,uuid)
      else await c.authorize(key,uuid,secret,endpoint,keep)
      if(epoch!==this.epoch)return
      this.sync()
      await this.refresh()
    }catch(err){
      if(epoch===this.epoch){
        const {tokenMode}=this.data
        this.sync()
        this.setData({...this.suggestion(endpoint),message:explain(err),showGrant:true,uuid,endpoint,tokenMode,keep,hint:'请核对 Web 地址与设备授权。'})
      }
    }
  },
  async unbind(){
    if(this.data.busy||!await confirm('解除本机远程绑定','本机将移除远程目标和本次授权。不会更改平台设备凭据。'))return
    this.setData({busy:true})
    try{await c.unbind(this.data.key);this.sync();if(this.data.active)await this.refresh()}
    catch(err){this.setData({busy:false,message:explain(err)})}
  },
  refresh(){return this.run()},
  change(e:WechatMiniprogram.TouchEvent){
    const {field,value}=e.currentTarget.dataset
    if(!this.data.io || (field!=='relay_on' && field!=='led_on') || typeof value!=='boolean') return
    return this.run(field,value)
  },
  async run(field?:Field,value=false){
    if(!this.data.active||this.data.busy) return
    const epoch=this.epoch, key=this.data.key
    this.setData({busy:true,nearby:false,message:field?'正在等待设备确认…':'正在读取状态…'})
    try{
      const io=field ? await c.set(key,field,value) : await c.read(key)
      if(epoch!==this.epoch) return
      const updated=new Date().toTimeString().slice(0,8)
      const message=field ? (io[field]===value?'设备已确认':'返回状态与设置不一致，请刷新') : ''
      this.setData({io,updated,message,route:c.label(key),deviceId:find(key)?.deviceId||'',firmware:find(key)?.firmware||''})
    }catch(err){
      if(epoch!==this.epoch)return
      this.setData({local:c.current?.key===key,...grantState(key),active:c.ready(key),route:c.label(key),io:null,updated:'',message:explain(err)})
      if(err instanceof NeedNearby)this.setData({message:'远程暂不可达，请检查网络后刷新。也可手动连接附近的蓝牙设备。',nearby:true})
    }finally{if(epoch===this.epoch)this.setData({busy:false})}
  },
  edit(e:{detail:{value:string}}){this.setData({draft:e.detail.value})},
  save(){
    try{
      rename(this.data.key,this.data.draft)
      const name=find(this.data.key)?.name||''
      this.setData({name,draft:name})
      wx.showToast({title:'已保存'})
    }catch(err){wx.showToast({title:explain(err),icon:'none'})}
  },
  async forget(){
    if(this.data.busy||!await confirm('从本机移除设备','将断开这台设备并移除本地记录。设备配置保持不变。'))return
    try{await c.forget(this.data.key);home()}catch(err){wx.showToast({title:explain(err),icon:'none'})}
  }
})
