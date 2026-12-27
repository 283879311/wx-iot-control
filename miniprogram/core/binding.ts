import {targetFor} from './thingsboard'
import type {Target} from './thingsboard'

export type Binding=Target & {name:string; version:number}

// Never copy arbitrary shared attributes into device storage.
export function cloudBinding(raw:any):Binding|undefined{
  if(raw?.provider!=='thingsboard'||raw.configured!==true||raw.api_tls!==false||
    typeof raw.api_host!=='string'||!Number.isInteger(raw.api_port)||
    typeof raw.device_uuid!=='string'||!Number.isSafeInteger(raw.binding_version)||raw.binding_version<1)return
  try{
    const target=targetFor(raw.api_host+':'+raw.api_port,raw.device_uuid)
    const name=typeof raw.device_name==='string'?raw.device_name.trim().slice(0,28):''
    return {...target,name,version:raw.binding_version}
  }catch(_){return}
}

export function sameTarget(a:Target,b:Target){
  return a.origin===b.origin&&a.uuid===b.uuid
}

// 只接受独立 BLE 命令交付的设备凭据，不能把会话 token 或用户 Key 当作设备 Token。
export function bindingToken(value:any,expected:Binding){
  if(value?.state!=='ready'||typeof value.device_uuid!=='string'||typeof value.api_host!=='string'||
     !Number.isInteger(value.api_port)||value.binding_version!==expected.version||
     typeof value.device_token!=='string'||!value.device_token||value.device_token!==value.device_token.trim()||
     'api_key' in value||'expires_at' in value)
    throw new Error('设备 Token 或绑定版本无效，请重新读取')
  const target=targetFor(value.api_host+':'+value.api_port,value.device_uuid)
  if(!sameTarget(expected,target))throw new Error('授权目标与设备不匹配')
  return value.device_token as string
}
