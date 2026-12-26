import {controller} from '../../core/controller'
import {devices} from '../../core/devices'
import {connect,detail} from '../../core/ui'
Page({
  data:{items:[] as ReturnType<typeof devices>,active:''},
  off:undefined as undefined|(()=>void),
  onShow(){this.sync();this.off=controller.watch(()=>this.sync())},
  onHide(){this.off?.()},
  onUnload(){this.off?.()},
  sync(){this.setData({items:devices(),active:controller.current?.key||''})},
  add:connect,
  open(e:WechatMiniprogram.TouchEvent){detail(e.currentTarget.dataset.key)}
})
