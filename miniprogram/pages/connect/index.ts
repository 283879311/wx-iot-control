import {servers} from '../../core/servers'
import {find} from '../../core/devices'
import {manageServers} from '../../core/ui'
import {isDevelopment} from '../../core/testEndpoint'
import {controller as c} from '../../core/controller'
import type {Nearby} from '../../core/ble'
import type {Device} from '../../core/devices'
import {confirm,detail,explain} from '../../core/ui'
Page({
  data:{hosts:[] as ReturnType<typeof servers>,keep:false,pair:'',pairName:'',dev:false,remote:false,endpoint:'',uuid:'',expected:'',secret:'',list:[] as Nearby[],candidate:null as Device|null,username:'',password:'',busy:false,scanning:false,linked:false,active:'',message:''},
  off:undefined as undefined|(()=>void),
  timer:undefined as undefined|ReturnType<typeof setTimeout>,
  epoch:0,
  sync(){this.setData({linked:c.linked,candidate:c.pending||null,active:c.current?.name||'',password:''})},
  returning:'',
  manageServers,
  onLoad(query:Record<string,string|undefined>){
    this.returning=query.back||''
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
    this.setData({hosts})
    this.sync();this.setData({dev:isDevelopment(),message:''});this.off=c.watch(()=>this.sync())},
  onHide(){this.epoch++;this.off?.();this.stop();this.setData({password:'',secret:'',busy:false})},
  onUnload(){this.epoch++;this.off?.();this.stop()},
  stop(){if(this.timer) clearTimeout(this.timer);this.setData({scanning:false});return c.stopScan()},
  toggleRemote(){this.setData({remote:!this.data.remote,secret:'',message:''})},
  hostInput(e:{detail:{value:string}}){this.setData({endpoint:e.detail.value})},
  uuidInput(e:{detail:{value:string}}){this.setData({uuid:e.detail.value})},
  expectedInput(e:{detail:{value:string}}){this.setData({expected:e.detail.value})},
  secretInput(e:{detail:{value:string}}){this.setData({secret:e.detail.value})},
  async testRemote(){
    if(!this.data.dev||this.data.busy||this.data.scanning)return
    const epoch=this.epoch,{endpoint,uuid,secret,expected}=this.data
    this.setData({busy:true,secret:'',message:'正在读取设备标识…'})
    try{
      const key=await c.addCloud(endpoint,uuid,secret,expected,this.data.keep)
      if(epoch===this.epoch){
        this.setData({message:'',uuid:'',expected:'',remote:false,keep:false})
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
    this.setData({list:[],scanning:true,message:''})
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
      await c.identify(item)
      if(epoch!==this.epoch) return
      this.setData({message:'',list:[]})
    }catch(err){if(epoch===this.epoch) this.setData({message:explain(err)})}
    finally{if(epoch===this.epoch){this.sync();this.setData({busy:false})}}
  },
  username(e:{detail:{value:string}}){this.setData({username:e.detail.value})},
  password(e:{detail:{value:string}}){this.setData({password:e.detail.value})},
  async merge(){
    const key=this.data.pair,local=c.current
    if(!local||!key||!await confirm('合并本机设备记录','请核对实物。将「'+local.name+'」的蓝牙连接关联到「'+this.data.pairName+'」，只保留云端记录及名称。'))return
    if(c.current?.key!==local.key)return
    try{await c.pairCurrent(key);wx.navigateBack()}
    catch(err){this.setData({message:explain(err)})}
  },
  async login(){
    if(this.data.busy) return
    const epoch=this.epoch
    if(this.data.pair&&!await confirm('关联附近设备','请核对实物，确认关联「'+this.data.pairName+'」。已有的本机蓝牙记录将合并，保留云端名称。'))return
    if(epoch!==this.epoch)return
    this.setData({busy:true,message:''})
    try{
      const key=await c.authenticate(this.data.username,this.data.password,this.data.pair)
      const back=this.data.pair===key||this.returning===key
      this.setData({pair:'',pairName:''})
      if(epoch===this.epoch){
        if(back)wx.navigateBack()
        else detail(key)
      }
    }catch(err){if(epoch===this.epoch)this.setData({message:explain(err)})}
    finally{this.setData({busy:false,password:''})}
  },
  async close(){
    if(this.data.busy || !(await confirm('断开当前设备','断开后需要重新登录设备。'))) return
    await c.disconnect()
    this.setData({message:''});this.sync()
  },
  open(){const item=c.current;if(item)detail(item.key)}
})
