import type {Command} from './thingsboard'
import {Unreachable,Rejected} from './thingsboard'
export type Channel='remote'|'ble'
export class NeedNearby extends Error {}

// 一次只发送一条写命令。只有只读请求可在同一次操作中切换通道。
export class Channels {
  private retryAt=new Map<string,number>()
  private last=new Map<string,Channel>()
  private uncertain=new Set<string>()
  constructor(private now:()=>number=()=>Date.now()){}
  recheck(key:string){this.retryAt.delete(key);this.last.delete(key)}
  reset(key:string){this.recheck(key);this.uncertain.delete(key)}
  source(key:string){return this.last.get(key)}
  needsRead(key:string){return this.uncertain.has(key)}
  confirmRemoteRead(key:string){
    this.last.set(key,'remote')
    this.retryAt.delete(key)
    this.uncertain.delete(key)
  }
  async run<T>(key:string,cmd:Command,
      remote:(()=>Promise<T>)|undefined,local:(()=>Promise<T>)|undefined){
    const config=cmd==='config.set'
    const write=cmd==='io.set'||config
    if(write&&this.uncertain.has(key))throw new Error('上次操作结果待确认，请先刷新输出状态')
    const retry=this.retryAt.get(key)||0
    // 用户主动刷新时，冷却结束便切回远程。没有本地会话时允许直接重试远程。
    const useRemote=!!remote && (!local||this.now()>=retry)
    this.last.delete(key)
    const send=async(source:Channel,call:()=>Promise<T>)=>{
      try{
        const result=await call()
        if(source==='remote'&&cmd==='io.get')this.confirmRemoteRead(key)
        else{
          this.last.set(key,source)
          if(cmd==='io.get')this.uncertain.delete(key)
          if(source==='remote')this.retryAt.delete(key)
        }
        return result
      }catch(err){
        if(write && !config && !(err instanceof Rejected))this.uncertain.add(key)
        throw err
      }
    }
    if(remote&&useRemote){
      try{return await send('remote',remote)}
      catch(err){
        if(!(err instanceof Unreachable)) throw err
        this.retryAt.set(key,this.now()+15000)
        if(config)throw new Error('保存结果待确认，请重新读取配置，未自动重发')
        if(write)throw new Error('远程响应中断，结果待确认。请刷新读取设备状态')
        if(!local)throw new NeedNearby('远程暂时不可达，请靠近设备尝试蓝牙')
      }
    }
    if(!local)throw new Error('请先连接并登录这台设备')
    return send('ble',local)
  }
}
