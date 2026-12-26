import {manageServers} from "../../core/ui"
import {isDevelopment} from "../../core/testEndpoint"
import {servers} from "../../core/servers"
import {devices} from '../../core/devices'
import {home} from '../../core/ui'
Page({
  manageServers,data:{count:0,dev:false,primary:""},
  onShow(){this.setData({count:devices().length,dev:isDevelopment(),primary:servers()[0]?.name||"添加服务器"})},
  home
})
