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

export function parseGrant(text:string,expected?:Target){
  let value:any
  try{value=JSON.parse(text)}catch(_){throw new Error('请扫描物联随控设备授权码')}
  if(value?.type!=='wx-iot-control/v1'||typeof value.origin!=='string'||typeof value.uuid!=='string'||
     typeof value.key!=='string'||!value.key||value.key.length>1024||/[^!-~]/.test(value.key))
    throw new Error('授权码格式不正确')
  const target=targetFor(value.origin,value.uuid)
  if(value.origin!==target.origin)throw new Error('授权码 Web 地址格式不正确')
  if(expected&&!sameTarget(expected,target))throw new Error('授权码的服务器或 UUID 与设备不匹配')
  return {...target,secret:value.key as string}
}

export function scanGrant(expected?:Target){
  return new Promise<ReturnType<typeof parseGrant>|undefined>((resolve,reject)=>{
    wx.scanCode({
      onlyFromCamera:true,scanType:['qrCode'],
      success:r=>{
        try{resolve(parseGrant(r.result,expected))}catch(error){reject(error)}
      },
      fail:r=>/cancel/i.test(r.errMsg)?resolve(undefined):reject(new Error('扫码失败，请检查相机权限'))
    })
  })
}
