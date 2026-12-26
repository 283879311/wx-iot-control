// 只供开发版联调。不开启体验版、正式版或未知环境的 HTTP 请求。
export function isDevelopment(){
  try{return wx.getAccountInfoSync().miniProgram.envVersion==='develop'}
  catch(_){return false}
}

export function httpOrigin(input:string){
  if(!isDevelopment())throw new Error('HTTP 测试只在开发版开放')
  const value=input.trim().replace(/^http:\/\//i,'').replace(/\/$/,'')
  const match=/^([0-9]{1,3}(?:\.[0-9]{1,3}){3}):([1-9][0-9]{0,4})$/.exec(value)
  if(!match||Number(match[2])>65535||
     match[1].split('.').some(n=>Number(n)>255||String(Number(n))!==n)){
    throw new Error('请填写 IPv4 地址和端口，例如 127.0.0.1:18080')
  }
  return 'http://'+value
}

// 本机演示不用真实 Key，模拟服务仅监听回环地址。
export const demo={
  origin:'http://127.0.0.1:18080',
  uuid:'00000000-0000-4000-8000-000000000001',
  deviceId:'SIM-LOCAL-01',
  key:'demo-loopback-v1'
}
