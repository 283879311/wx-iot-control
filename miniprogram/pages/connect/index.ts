import {servers} from '../../core/servers'
import {find} from '../../core/devices'
import {manageServers} from '../../core/ui'
import {isDevelopment} from '../../core/testEndpoint'
import {controller as c} from '../../core/controller'
import type {Nearby} from '../../core/ble'
import type {Device} from '../../core/devices'
import {confirm,detail,explain} from '../../core/ui'
import {defaultUser,defaultPassword,requireChange} from '../../core/settings'
type Credentials={detail:{value:Record<string,string>}}
Page({
  data:{remoteKey:'',changeKey:'',forced:false,forcePolicy:false,visible:false,seedUser:defaultUser,seedPass:'',keepAuto:false,hosts:[] as ReturnType<typeof servers>,tokenMode:true,keep:true,pair:'',pairName:'',dev:false,remote:false,endpoint:'',uuid:'',expected:'',secret:'',list:[] as Nearby[],candidate:null as Device|null,busy:false,scanning:false,linked:false,active:'',message:'',passwordError:''},
  off:undefined as undefined|(()=>void),
  timer:undefined as undefined|ReturnType<typeof setTimeout>,
  epoch:0,
  sync(){
    const candidate=c.pending||null
    const next=candidate?.key||''
    const active=c.current?.name||''
    const locked=c.mustChange
    const changeKey=locked||(c.current?.key===this.data.changeKey?this.data.changeKey:'')
    const changed=next!==(this.data.candidate?.key||'')
    // Native inputs own the draft. Connection updates must not reset it.
    const seed=changed?{candidate,seedUser:defaultUser,
      seedPass:next&&!active&&!locked&&!find(next)?defaultPassword:'',
      keepAuto:next&&next===this.returning&&changeKey?this.data.keepAuto:!!next&&c.keepAuto(next)}:{}
    if(changed||this.data.linked!==c.linked||this.data.active!==active||changeKey!==this.data.changeKey||!!locked!==this.data.forced)
      this.setData({...seed,linked:c.linked,active,changeKey,forced:!!locked})
  },
  returning:'',
  manageServers,
  onLoad(query:Record<string,string|undefined>){
    this.returning=query.back||''
    if(query.change==='1'&&this.returning&&c.current?.key===this.returning)this.setData({changeKey:this.returning,keepAuto:query.keep==='1'})
    const pair=find(query.pair||'')
    if(pair)this.setData({pair:pair.key,pairName:pair.name})
  },
  choose(e:{detail:{value:string}}){
    this.setData({endpoint:this.data.hosts[Number(e.detail.value)].origin.slice(7),secret:'',uuid:'',expected:''})
  },
  keepKey(e:{detail:{value:boolean}}){this.setData({keep:e.detail.value})},
  onShow(){
    const hosts=servers()
    const endpoint=this.data.endpoint
    const wasKnown=this.data.hosts.some(s=>s.origin.slice(7)===endpoint)
    const replaced=wasKnown&&!hosts.some(s=>s.origin.slice(7)===endpoint)
    const useNewDefault=this.data.hosts[0]?.origin.slice(7)===endpoint&&this.data.hosts[0]?.origin!==hosts[0]?.origin
    if(!endpoint||replaced||useNewDefault){
      this.setData({endpoint:hosts[0]?.origin.slice(7)||'',uuid:'',secret:'',expected:''})
    }
    this.setData({hosts,visible:true,forcePolicy:requireChange()})
    this.sync()
    this.setData({dev:isDevelopment(),message:'',passwordError:'',remoteKey:''})
    this.off=c.watch(event=>{
      this.sync()
      if(event)this.setData({message:event.message,remoteKey:event.phase==='remote'?event.key:''})
    })
  },
  remoteControl(){
    const key=this.data.remoteKey
    if(key&&c.authorized(key))detail(key)
  },
  onHide(){this.epoch++;this.off?.();this.stop();this.setData({visible:false,seedPass:'',secret:'',busy:false})},
  onUnload(){this.epoch++;this.off?.();this.stop()},
  stop(){if(this.timer) clearTimeout(this.timer);this.setData({scanning:false});return c.stopScan()},
  toggleRemote(){this.setData({remote:!this.data.remote,secret:'',message:''})},
  hostInput(e:{detail:{value:string}}){this.setData({endpoint:e.detail.value})},
  uuidInput(e:{detail:{value:string}}){this.setData({uuid:e.detail.value})},
  expectedInput(e:{detail:{value:string}}){this.setData({expected:e.detail.value})},
  changeMode(){this.setData({tokenMode:!this.data.tokenMode,keep:!this.data.tokenMode,secret:'',message:''})},
  secretInput(e:{detail:{value:string}}){this.setData({secret:e.detail.value})},
  async testRemote(e:Credentials){
    if(!this.data.dev||this.data.busy||this.data.scanning)return
    const epoch=this.epoch,{endpoint,uuid,secret,expected}=this.data
    this.setData({busy:true,secret:'',message:'正在读取设备标识…'})
    try{
      const key=this.data.tokenMode
        ?await c.bindDeviceToken(endpoint,e.detail.value.deviceToken||'',this.data.keep,'',uuid,expected)
        :await c.addCloud(endpoint,uuid,secret,expected,this.data.keep)
      if(epoch===this.epoch){
        this.setData({message:'',uuid:'',expected:'',remote:false,tokenMode:true,keep:true})
        detail(key)
      }
    }catch(err){if(epoch===this.epoch)this.setData({message:explain(err)})}
    finally{if(epoch===this.epoch)this.setData({busy:false})}
  },
  async demo(){
    if(this.data.busy||this.data.scanning)return
    const epoch=this.epoch
    this.setData({busy:true,message:'正在连接本机模拟服务…'})
    try{
      const key=await c.openDemo()
      if(epoch===this.epoch){this.setData({message:''});detail(key)}
    }catch(err){
      if(epoch===this.epoch)this.setData({message:explain(err)+'。请在电脑端执行 npm run demo 后重试。'})
    }finally{if(epoch===this.epoch)this.setData({busy:false})}
  },
  async scan(){
    if(this.data.scanning||this.data.busy||this.data.linked) return
    const epoch=++this.epoch
    this.setData({list:[],scanning:true,message:'',remoteKey:''})
    try{
      await c.scan(item=>{
        if(epoch!==this.epoch || !this.data.scanning) return
        const list=this.data.list.filter(d=>d.handle!==item.handle)
        this.setData({list:[...list,item].sort((a,b)=>b.rssi-a.rssi)})
      })
      if(epoch!==this.epoch) return
      this.timer=setTimeout(()=>{
        this.stop()
        if(!this.data.list.length) this.setData({message:'未发现设备。请确认设备已通电且未被其他手机连接。'})
      },8000)
    }catch(err){if(epoch===this.epoch){this.stop();this.setData({message:explain(err)})}}
  },
  async select(e:WechatMiniprogram.TouchEvent){
    if(this.data.busy) return
    const item=this.data.list.find(d=>d.handle===e.currentTarget.dataset.id)
    if(!item) return
    const epoch=++this.epoch
    this.setData({busy:true,message:'正在读取设备身份…'})
    try{
      await this.stop()
      if(epoch!==this.epoch) return
      const selected=await c.identify(item)
      if(this.returning&&selected.key!==this.returning){
        await c.disconnect()
        throw new Error('不是所选设备，请重新选择')
      }
      if(epoch!==this.epoch) return
      this.setData({message:'',list:[]})
    }catch(err){if(epoch===this.epoch) this.setData({message:explain(err)})}
    finally{if(epoch===this.epoch){this.sync();this.setData({busy:false})}}
  },
  async merge(){
    const key=this.data.pair,local=c.current
    if(!local||!key||!await confirm('合并本机设备记录','请核对实物。将「'+local.name+'」的蓝牙连接关联到「'+this.data.pairName+'」，只保留云端记录及名称。'))return
    if(c.current?.key!==local.key)return
    try{await c.pairCurrent(key);wx.navigateBack()}
    catch(err){this.setData({message:explain(err)})}
  },
  keepAutoKey(e:{detail:{value:boolean}}){this.setData({keepAuto:e.detail.value})},
  async finishLogin(key:string,epoch:number,back:boolean){
    if(this.epoch!==epoch)return
    if(c.mustChange){
      this.setData({message:'本机要求更换出厂密码后继续',changeKey:key,forced:true})
      return
    }
    this.setData({message:'已登录，正在核对云端设备…',pair:'',pairName:''})
    const result=await c.autoBind(key,this.data.keepAuto)
    if(this.epoch!==epoch||!c.linked)return
    if(result.state==='change_password'){
      this.setData({message:result.message,changeKey:key})
      return
    }
    this.setData({changeKey:'',message:result.message})
    if(result.state==='local'&&this.data.dev)return
    if(back)wx.navigateBack()
    else detail(key)
  },
  async changePassword(e:Credentials){
    const {changeKey,busy,pair}=this.data
    const {username,oldPass,nextPass,repeatPass}=e.detail.value
    const epoch=this.epoch
    if(busy||!changeKey||changeKey!==(c.mustChange||c.current?.key))return
    const error=!username.trim()||!oldPass?'请输入设备管理员账号和当前密码':
      nextPass.length<8?'新密码至少需要 8 位':
      nextPass!==repeatPass?'两次新密码不一致':
      nextPass===oldPass?'新密码不能与当前密码相同':''
    if(error){this.setData({passwordError:error});return}
    if(!await confirm('修改设备管理员密码','此操作会使设备原有登录会话失效。请保存好新密码。'))return
    if(epoch!==this.epoch||(c.mustChange||c.current?.key)!==changeKey)return
    this.setData({busy:true,message:'正在改密并重新登录…',passwordError:''})
    try{
      const key=await c.changeAdmin(changeKey,username,oldPass,nextPass,pair)
      await this.finishLogin(key,epoch,this.returning===key||pair===key)
    }catch(err){if(epoch===this.epoch)this.setData({message:explain(err),passwordError:explain(err)})}
    finally{if(epoch===this.epoch){this.sync();this.setData({busy:false})}}
  },
  async login(e:Credentials){
    const {username,password}=e.detail.value
    if(this.data.busy) return
    const epoch=this.epoch
    if(this.returning&&c.pending?.key!==this.returning){
      this.setData({message:'当前连接与所选设备不符，请断开并重新选择'});return
    }
    if(this.data.pair&&!await confirm('关联附近设备','请核对实物，确认关联「'+this.data.pairName+'」。已有的本机蓝牙记录将合并，保留云端名称。'))return
    if(epoch!==this.epoch)return
    this.setData({busy:true,message:''})
    try{
      const key=await c.authenticate(username,password,this.data.pair)
      if(epoch!==this.epoch)return
      this.setData({seedUser:username,seedPass:''})
      const back=this.data.pair===key||this.returning===key
      await this.finishLogin(key,epoch,back)
    }catch(err){if(epoch===this.epoch)this.setData({message:explain(err)})}
    finally{if(epoch===this.epoch)this.setData({busy:false})}
  },
  async close(){
    const key=c.current?.key
    const tip=key&&c.authorized(key)?'断开后将通过 ThingsBoard 读取设备状态。':'本机还没有可用的远程授权。断开后需重新登录蓝牙或更新授权。'
    if(this.data.busy||!await confirm('断开蓝牙',tip)||!c.linked)return
    this.setData({busy:true,message:'',keepAuto:false,remoteKey:''})
    try{await c.disconnect()}
    finally{this.setData({busy:false});this.sync()}
  },
  settings(){
    const key=c.current?.key
    if(key&&!this.data.busy)wx.navigateTo({url:'/pages/settings/index?key='+encodeURIComponent(key)})
  },
  open(){
    const item=c.current
    if(!item||this.data.busy)return
    if(item.remote&&!c.authorized(item.key)){
      try{c.useLocal(item.key)}catch(err){this.setData({message:explain(err)});return}
    }
    if(item.key===this.returning)wx.navigateBack()
    else detail(item.key)
  }
})
