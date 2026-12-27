import {deviceBase,userHeader,AccessDenied,Rejected,Unreachable} from './thingsboard'
import {httpOrigin} from './testEndpoint'
import type {Target} from './thingsboard'

function get(origin:string,path:string,auth:string,device=false){
  return new Promise<any>((resolve,reject)=>wx.request({
    url:(device?deviceBase(origin,auth):httpOrigin(origin))+path,method:'GET',timeout:5000,
    header:auth&&!device?userHeader(auth):{},
    success:res=>{
      if(res.statusCode===401||res.statusCode===403)return reject(new AccessDenied(device?'设备 Token 已失效':'远程授权无效或权限不足，请核对授权'))
      if(res.statusCode!==200)return reject(new Rejected('平台读取失败 HTTP '+res.statusCode))
      resolve(res.data)
    },
    fail:()=>reject(new Unreachable('无法读取平台，请检查地址、网络和开发工具设置'))
  }))
}
export async function probe(origin:string){
  try{
    await get(origin,'/api/auth/user','')
    return 'HTTP 接口有响应，请添加设备验证授权'
  }catch(err){
    if(err instanceof AccessDenied)return 'Web 接口可达，尚未验证设备授权'
    throw err
  }
}
export async function metadata(target:Target,auth:string){
  const d=await get(target.origin,'/api/device/'+target.uuid,auth)
  if(d?.id?.id?.toLowerCase()!==target.uuid||typeof d.name!=='string'||!d.name)
    throw new Rejected('平台设备标识不匹配')
  return String(d.label||d.name)
}
function bool(v:unknown){
  if([true,'true',1,'1'].includes(v as any))return true
  if([false,'false',0,'0'].includes(v as any))return false
  return undefined
}
function state(value:unknown){
  const b=bool(value)
  return b===undefined?'未知':b?'开':'关'
}
function time(ts:number){
  if(!ts)return '无上报时间'
  const d=new Date(ts), pad=(n:number)=>String(n).padStart(2,'0')
  return (d.getMonth()+1)+'月'+d.getDate()+'日 '+pad(d.getHours())+':'+pad(d.getMinutes())+':'+pad(d.getSeconds())
}
export async function overview(target:Target,auth:string,localName=''){
  if(target.identity==='device'){
    const payload=await get(target.origin,'/attributes?clientKeys=relay_state,led_state,io_seq',auth,true)
    const attrs=payload?.client
    return {name:localName,online:'设备属性快照',relay:state(attrs?.relay_state),led:state(attrs?.led_state),
      seq:attrs?.io_seq==null?'—':String(attrs.io_seq),at:'时间未知',ts:0}
  }
  const name=await metadata(target,auth)
  const base='/api/plugins/telemetry/DEVICE/'+target.uuid+'/values/'
  // 角色可能只允许部分读操作。附加信息不可读时保留元数据和可用状态。
  const read=(suffix:string)=>get(target.origin,base+suffix,auth).catch(()=>null)
  const [series,attributes,server]=await Promise.all([
    read('timeseries?keys=relay_on,led_on,io_seq'),
    read('attributes/CLIENT_SCOPE?keys=relay_state,led_state,io_seq'),
    read('attributes/SERVER_SCOPE?keys=active')
  ])
  const attr=(rows:any,k:string)=>Array.isArray(rows)?rows.find(a=>a?.key===k):undefined
  function latest(k:string,other:string){
    const sample=series?.[k]?.[0],a=attr(attributes,other)
    const ts=Number(sample?.ts)||0,last=Number(a?.lastUpdateTs)||0
    return last>ts?{ts:last,value:a.value}:{ts,value:sample?.value}
  }
  const relay=latest('relay_on','relay_state'),led=latest('led_on','led_state'),seq=latest('io_seq','io_seq')
  const active=bool(attr(server,'active')?.value)
  const ts=Math.max(relay.ts,led.ts,seq.ts)
  return {name,online:active===undefined?'在线状态未知':active?'平台在线':'平台离线',
    relay:state(relay.value),led:state(led.value),seq:seq.value==null?'—':String(seq.value),
    at:time(ts),ts}
}
