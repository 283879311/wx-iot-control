import {requireChange,setRequireChange} from '../../core/settings'
import {manageServers} from "../../core/ui"
import {isDevelopment} from "../../core/testEndpoint"
import {servers} from "../../core/servers"
import {devices} from '../../core/devices'
import {home} from '../../core/ui'
Page({
  manageServers,data:{force:false,count:0,dev:false,primary:""},
  policy(e:{detail:{value:boolean}}){
    try{setRequireChange(e.detail.value);this.setData({force:e.detail.value})}
    catch(_){this.setData({force:requireChange()});wx.showToast({title:'无法保存设置',icon:'none'})}
  },
  onShow(){this.setData({force:requireChange(),count:devices().length,dev:isDevelopment(),primary:servers()[0]?.name||"添加服务器"})},
  home
})
