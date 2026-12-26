import {httpOrigin} from './testEndpoint'
// 设备通过 MQTT 接入 ThingsBoard，小程序通过自建实例的双向 RPC 访问设备。
export type Target={origin:string; uuid:string}
export type Command='device.info'|'device.status'|'io.get'|'io.set'|'config.get'|'config.set'|'uart.runtime'|'network.status'
export type Rpc=(target:Target,auth:string,cmd:Command,args:Record<string,unknown>)=>Promise<any>
export class Unreachable extends Error {}
export class Rejected extends Error {}
export class AccessDenied extends Rejected {}
export function targetFor(origin:string,uuid:string):Target{
  const host=httpOrigin(origin)
  const id=uuid.trim().toLowerCase()
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) throw new Error('请核对 ThingsBoard 设备 UUID')
  return {origin:host,uuid:id}
}
let sequence=0
export const rpc:Rpc=(target,auth,cmd,args)=>{
  const {origin,uuid}=targetFor(target.origin,target.uuid)
  const id='mp-'+Date.now().toString(36)+'-'+(++sequence)
  return new Promise((resolve,reject)=>{
    wx.request({
      url:origin+'/api/rpc/twoway/'+uuid,
      method:'POST',
      timeout:7000,
      header:{'Content-Type':'application/json','X-Authorization':auth},
      data:{method:cmd,params:{id,version:'1.0',cmd,args},timeout:5000,persistent:false},
      success:res=>{
        const status=res.statusCode, body=res.data as any
        if([408,502,503,504].includes(status)){
          reject(new Unreachable('远程暂时不可达'));return
        }
        if(status===401||status===403){
          reject(new AccessDenied('远程授权无效或权限不足，请核对授权'));return
        }
        if(status!==200){
          reject(new Rejected('平台返回 HTTP '+status+'，请检查设备绑定或稍后再试'));return
        }
        if(body?.id!==id || typeof body.ok!=='boolean'){
          reject(new Error('远程回包与请求不匹配'));return
        }
        if(!body.ok){
          reject(new Rejected('设备拒绝请求 · '+(body.error?.code||'未知错误')));return
        }
        resolve(body.data)
      },
      fail:err=>{
        const message=(err?.errMsg||'').trim()
        if(/domain list|not in domain|certificate|ssl|invalid url/i.test(message)){
          reject(new Rejected('请检查开发者工具的本地设置和 HTTP 调试权限'));return
        }
        // 开发者工具在连接被拒时可能只报告 request:fail。带原因的错误按原分类处理。
        if(/^request:fail$/i.test(message) ||
           /timeout|timed out|network|offline|dns|connect|socket|internet|refused|unreachable|err_address|unable to resolve/i.test(message)){
          reject(new Unreachable('无法连接远程平台'));return
        }
        reject(new Error('平台请求失败，请核对连接设置'))
      }
    })
  })
}
