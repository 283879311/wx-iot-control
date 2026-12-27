import {controller as c} from '../../core/controller'
import {devices} from '../../core/devices'
import {servers} from '../../core/servers'
import {connect,detail,explain} from '../../core/ui'
import type {overview} from '../../core/overview'
type Summary=Awaited<ReturnType<typeof overview>>
function cards(){
  const hosts=servers()
  return devices().map(d=>({
    key:d.key,name:d.name,demo:c.isDemo(d.key),deviceId:d.deviceId||'待核对身份',channel:c.label(d.key),
    host:hosts.find(s=>s.origin===d.remote?.origin)?.name||'',
    snapshot:null as Summary|null,
    cloud:!!d.remote&&!c.isDemo(d.key)&&c.authorized(d.key),message:''
  }))
}
Page({
  data:{items:[] as ReturnType<typeof cards>,loading:false},
  off:undefined as undefined|(()=>void),
  epoch:0,
  onShow(){
    this.refresh()
    this.off=c.watch(event=>{
      this.syncLabels()
      if(!event)return
      const index=this.data.items.findIndex(item=>item.key===event.key)
      if(index<0)return
      const prefix='items['+index+'].'
      this.setData({[prefix+'message']:event.message,[prefix+'cloud']:c.authorized(event.key)})
      if(event.io)this.setData({[prefix+'snapshot']:null})
    })
  },
  onHide(){this.epoch++;this.off?.()},
  onUnload(){this.epoch++;this.off?.()},
  syncLabels(){
    this.data.items.forEach((d,i)=>{
      this.setData({['items['+i+'].channel']:c.label(d.key)})
    })
  },
  async refresh(){
    const epoch=++this.epoch,items=cards()
    this.setData({items,loading:true})
    let cursor=0
    const worker=async()=>{
      while(epoch===this.epoch&&cursor<items.length){
        const i=cursor++, item=items[i]
        if(!item.cloud)continue
        const prefix='items['+i+'].'
        try{
          const snapshot=await c.summary(item.key)
          if(snapshot&&epoch===this.epoch)this.setData({[prefix+'snapshot']:snapshot})
        }catch(err){
          if(epoch===this.epoch)this.setData({[prefix+'message']:explain(err)})
        }
      }
    }
    try{await Promise.all([worker(),worker()])}
    finally{if(epoch===this.epoch)this.setData({loading:false})}
  },
  settings(e:WechatMiniprogram.TouchEvent){
    const key=e.currentTarget.dataset.key
    if(key&&!c.isDemo(key))wx.navigateTo({url:'/pages/settings/index?key='+encodeURIComponent(key)})
  },
  add:connect,
  open(e:WechatMiniprogram.TouchEvent){detail(e.currentTarget.dataset.key)}
})
