import {controller as c} from '../../core/controller'
import type {Outputs} from '../../core/controller'
import {find,rename} from '../../core/devices'
import {confirm,connect,explain,home} from '../../core/ui'
type Field='relay_on'|'led_on'
Page({
  data:{key:'',name:'',draft:'',deviceId:'',firmware:'',active:false,busy:false,
    io:null as Outputs|null,message:'',updated:''},
  off:undefined as undefined|(()=>void),
  epoch:0,
  onLoad(query:Record<string,string|undefined>){this.setData({key:query.key||''})},
  onShow(){
    const item=find(this.data.key)
    if(!item){home();return}
    this.setData({name:item.name,draft:item.name,deviceId:item.deviceId,firmware:item.firmware})
    this.off=c.watch(()=>this.sync())
    this.sync()
    if(this.data.active) this.refresh()
  },
  leave(){this.off?.();this.epoch++},
  onHide(){this.leave()},
  onUnload(){this.leave()},
  sync(){
    this.epoch++
    this.setData({active:c.current?.key===this.data.key,io:null,message:'',busy:false,updated:''})
  },
  connect,
  refresh(){return this.run()},
  change(e:WechatMiniprogram.TouchEvent){
    const {field,value}=e.currentTarget.dataset
    if(!this.data.io || (field!=='relay_on' && field!=='led_on') || typeof value!=='boolean') return
    return this.run(field,value)
  },
  async run(field?:Field,value=false){
    if(!this.data.active||this.data.busy) return
    const epoch=this.epoch, key=this.data.key
    this.setData({busy:true,message:field?'正在等待设备确认…':'正在读取状态…'})
    try{
      const io=field ? await c.set(key,field,value) : await c.read(key)
      if(epoch!==this.epoch) return
      const updated=new Date().toTimeString().slice(0,8)
      const message=field ? (io[field]===value?'设备已确认':'返回状态与设置不一致，请刷新') : ''
      this.setData({io,updated,message})
    }catch(err){
      if(epoch===this.epoch) this.setData({io:null,updated:'',message:explain(err)+(field?'。请刷新核实结果。':'')})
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
