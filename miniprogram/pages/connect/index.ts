import {controller as c} from '../../core/controller'
import type {Nearby} from '../../core/ble'
import type {Device} from '../../core/devices'
import {confirm,detail,explain} from '../../core/ui'
Page({
  data:{list:[] as Nearby[],candidate:null as Device|null,username:'',password:'',busy:false,scanning:false,linked:false,active:'',message:''},
  off:undefined as undefined|(()=>void),
  timer:undefined as undefined|ReturnType<typeof setTimeout>,
  epoch:0,
  sync(){this.setData({linked:c.linked,candidate:c.pending||null,active:c.current?.name||'',password:''})},
  onShow(){this.sync();this.setData({message:''});this.off=c.watch(()=>this.sync())},
  onHide(){this.epoch++;this.off?.();this.stop();this.setData({password:'',busy:false})},
  onUnload(){this.epoch++;this.off?.();this.stop()},
  stop(){if(this.timer) clearTimeout(this.timer);this.setData({scanning:false});return c.stopScan()},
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
  async login(){
    if(this.data.busy) return
    const epoch=this.epoch
    this.setData({busy:true,message:''})
    try{
      const key=await c.authenticate(this.data.username,this.data.password)
      if(epoch===this.epoch) detail(key)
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
