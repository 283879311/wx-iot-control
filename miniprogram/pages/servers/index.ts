import {servers,bindingCount,modifyServer,saveServer} from '../../core/servers'
import {probe} from '../../core/overview'
import {confirm,explain} from '../../core/ui'
function rows(){return servers().map(row=>({...row,count:bindingCount(row.origin)}))}
const empty={name:'',address:'',host:'',port:'',previous:'',locked:false}
Page({
  data:{items:[] as ReturnType<typeof rows>,editing:false,busy:false,message:'',...empty},
  onShow(){this.sync()},
  sync(){this.setData({items:rows(),editing:false,message:'',...empty})},
  add(){this.setData({editing:true,message:'',...empty})},
  cancel(){this.sync()},
  edit(e:WechatMiniprogram.TouchEvent){
    const s=this.data.items[e.currentTarget.dataset.index]
    this.setData({editing:true,message:'',name:s.name,address:s.origin.slice(7),previous:s.origin,
      host:s.mqttHost,port:s.mqttPort?String(s.mqttPort):'',locked:!!s.count})
  },
  type(e:WechatMiniprogram.Input){
    this.setData({[e.currentTarget.dataset.field]:e.detail.value,message:''})
  },
  async test(){
    if(this.data.busy)return
    this.setData({busy:true,message:'正在连接…'})
    try{this.setData({message:await probe(this.data.address)})}
    catch(err){this.setData({message:explain(err)})}
    finally{this.setData({busy:false})}
  },
  save(){
    const {previous,name,address,host,port}=this.data
    try{
      saveServer(previous,{name,origin:address,mqttHost:host,mqttPort:Number(port)})
      this.sync()
      wx.showToast({title:'已保存'})
    }catch(err){this.setData({message:explain(err)})}
  },
  async action(e:WechatMiniprogram.TouchEvent){
    const {index,action}=e.currentTarget.dataset
    const item=this.data.items[index]
    if(action==='remove'&&!await confirm('移除服务器','仅从本机删除「'+item.name+'」，不会更改设备。'))return
    try{modifyServer(item.origin,action);this.sync()}
    catch(err){this.setData({message:explain(err)})}
  }
})
