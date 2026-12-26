import {controller as c} from '../../core/controller'
import {explain,connect,detail} from '../../core/ui'
function label(v:unknown,yes:string,no:string){return v===true?yes:v===false?no:'未知'}
function duration(v:unknown){
  if(typeof v!=='number'||v<0)return '未知'
  return Math.floor(v/3600000)+' 小时 '+Math.floor(v/60000)%60+' 分 '+Math.floor(v/1000)%60+' 秒'
}
Page({
  data:{key:'',name:'',updated:'',message:'',rows:[] as {label:string,value:string}[],busy:false},
  off:undefined as undefined|(()=>void),
  epoch:0,
  onShow(){this.off=c.watch(()=>this.sync());this.sync()},
  leave(){this.off?.();this.epoch++},
  onHide(){this.leave()},
  onUnload(){this.leave()},
  sync(){
    this.epoch++
    const item=c.current
    this.setData({key:item?.key||'',name:item?.name||'',message:'',rows:[],updated:'',busy:false})
    if(item) this.refresh()
  },
  connect,
  open(){if(this.data.key) detail(this.data.key)},
  async refresh(){
    if(this.data.busy||!this.data.key)return
    const epoch=this.epoch
    this.setData({busy:true,message:''})
    try{
      const d=await c.status(this.data.key)
      if(epoch!==this.epoch)return
      const rows=[
        {label:'运行时间',value:duration(d.uptime_ms)},
        {label:'Wi-Fi',value:label(d.network?.sta_connected,'已连接','未连接')},
        {label:'IP 地址',value:label(d.network?.sta_has_ip,'已获取','未获取')},
        {label:'互联网',value:label(d.network?.internet_verified,'已验证','未验证')},
        {label:'设备 MQTT',value:label(d.mqtt?.connected,'已连接','未连接')},
        {label:'固件版本',value:d.firmware||'未知'}
      ]
      this.setData({rows,updated:new Date().toTimeString().slice(0,8)})
    }catch(err){if(epoch===this.epoch)this.setData({message:explain(err),rows:[],updated:''})}
    finally{if(epoch===this.epoch)this.setData({busy:false})}
  }
})
