import {devices} from '../../core/devices'
import {home} from '../../core/ui'
Page({
  data:{count:0},
  onShow(){this.setData({count:devices().length})},
  home
})
