import {httpOrigin} from './testEndpoint'
// 旧记录没有 identity 时沿用用户 API。设备身份只访问 /api/v1/{token}/...。
export type Target={origin:string;uuid:string;identity?:'device'}
export interface Grant {target:Target;auth:string;until?:number}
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
export function apiKey(raw:string){
  const value=raw.trim()
  if(!value||/\s/.test(value)||value.startsWith('wx1.'))throw new Error('请填写单设备用户 API Key，旧版绑定码已停用')
  return 'ApiKey '+value
}
export function deviceAuth(raw:string){
  const token=raw.trim()
  if(!/^[A-Za-z0-9_.~-]{1,512}$/.test(token)||token==='.'||token==='..'||token.startsWith('wx1.'))
    throw new Error('请填写设备凭据中的 Access Token')
  return 'DeviceToken '+token
}
export function deviceBase(origin:string,auth:string){
  const token=auth.slice('DeviceToken '.length)
  if(deviceAuth(token)!==auth)throw new Error('设备凭据类型不匹配')
  return httpOrigin(origin)+'/api/v1/'+encodeURIComponent(token)
}
export function userHeader(auth:string){
  if(!auth.startsWith('ApiKey '))throw new Error('用户凭据类型不匹配')
  return {'X-Authorization':auth}
}
let sequence=0
function send(origin:string,uuid:string,auth:string,device:boolean,cmd:Command,args:Record<string,unknown>){
  const id='mp-'+Date.now().toString(36)+'-'+(++sequence)
  const params={id,version:'1.0',cmd,args}
  const url=device?deviceBase(origin,auth)+'/rpc':origin+'/api/rpc/twoway/'+uuid
  const packet=device?{method:'wx.iot.v1',params:{...params,deviceUuid:uuid}}:
    {method:cmd,params,timeout:5000,persistent:false}
  return new Promise<{uuid:string;data:any}>((resolve,reject)=>{
    wx.request({
      url,method:'POST',timeout:device?9000:7000,
      header:{'Content-Type':'application/json',...(device?{}:userHeader(auth))},
      data:packet,
      success:res=>{
        const status=res.statusCode,raw=res.data as any
        if([408,502,503,504].includes(status)||device&&(raw?.error==='timeout'||raw?.bridgeError==='device_timeout')){
          reject(new Unreachable('远程暂时不可达，请核对 MQTT 和规则链'));return
        }
        if(status===401||status===403){
          reject(new AccessDenied(device?'设备 Token 被拒绝，请核对设备凭据':'远程授权无效或权限不足，请核对授权'));return
        }
        if(status!==200){
          reject(new Rejected('平台返回 HTTP '+status+'，请检查设备绑定或稍后再试'));return
        }
        if(device&&raw?.bridgeError==='rejected'){
          reject(new Rejected('规则链拒绝请求，请核对目标设备和命令'));return
        }
        const body=device?raw?.reply:raw
        const actual=device?raw?.deviceUuid:uuid
        if(typeof actual!=='string'||!actual||(uuid&&actual!==uuid)||body?.id!==id||typeof body.ok!=='boolean'){
          reject(new Error(device?'未收到匹配的设备回包，请核对设备 UUID 和规则链':'远程回包与请求不匹配'));return
        }
        if(!body.ok){
          reject(new Rejected('设备拒绝请求 · '+(body.error?.code||'未知错误')));return
        }
        resolve({uuid:actual,data:body.data})
      },
      fail:err=>{
        // 微信错误可能带完整的请求 URL，不能将其显示或写入日志。
        const message=(err?.errMsg||'').trim()
        if(/domain list|not in domain|certificate|ssl|invalid url/i.test(message)){
          reject(new Rejected('请检查开发者工具的本地设置和 HTTP 调试权限'));return
        }
        if(/^request:fail$/i.test(message) ||
           /timeout|timed out|network|offline|dns|connect|socket|internet|refused|unreachable|err_address|unable to resolve/i.test(message)){
          reject(new Unreachable('无法连接远程平台，请检查网络和规则链'));return
        }
        reject(new Error('平台请求失败，请核对连接设置'))
      }
    })
  })
}
// 仅首次只读探测允许省略 UUID。规则链从消息发起设备取真实 UUID。
export async function identifyByToken(endpoint:string,auth:string,expectedUuid:string){
  const origin=httpOrigin(endpoint)
  const expected=expectedUuid.trim()?targetFor(origin,expectedUuid).uuid:''
  const result=await send(origin,expected,auth,true,'device.info',{})
  const target:Target={...targetFor(origin,result.uuid),identity:'device'}
  return {target,info:result.data}
}
export const rpc:Rpc=async(target,auth,cmd,args)=>{
  const {origin,uuid}=targetFor(target.origin,target.uuid)
  return (await send(origin,uuid,auth,target.identity==='device',cmd,args)).data
}
