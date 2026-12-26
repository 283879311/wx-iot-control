export function explain(err:unknown){return err instanceof Error ? err.message : '操作未完成，请重试'}
export function connect(){ wx.navigateTo({url:'/pages/connect/index'}) }
export function detail(key:string){wx.navigateTo({url:'/pages/control/index?key='+encodeURIComponent(key)})}
export function home(){wx.switchTab({url:'/pages/devices/index'})}
export function confirm(title:string,content:string){
  return new Promise<boolean>(resolve=>wx.showModal({title,content,success:r=>resolve(r.confirm),fail:()=>resolve(false)}))
}

export function manageServers(){wx.navigateTo({url:'/pages/servers/index'})}
