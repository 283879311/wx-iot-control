// 真实回环 HTTP，微信 API 与固件为模拟。端口冲突时不访问占用端口的服务。
const assert=require('node:assert/strict')
const ts=require(process.env.TYPESCRIPT_PATH||'typescript')
const fs=require('node:fs')
const {once}=require('node:events')
const {createDemo}=require('../tools/demo.cjs')
require.extensions['.ts']=(mod,name)=>mod._compile(ts.transpileModule(fs.readFileSync(name,'utf8'),{
  compilerOptions:{target:ts.ScriptTarget.ES2018,module:ts.ModuleKind.CommonJS}
}).outputText,name)
const {Controller}=require('../miniprogram/core/controller.ts')
const {httpOrigin,demo}=require('../miniprogram/core/testEndpoint.ts')
let version='develop',db='',calls=0
global.wx={
  getAccountInfoSync:()=>({miniProgram:{envVersion:version}}),
  getStorageSync:()=>db?JSON.parse(db):[],
  setStorageSync:(_,data)=>{db=JSON.stringify(data)},
  request(o){
    calls++
    assert.equal(o.url,demo.origin+'/api/rpc/twoway/'+demo.uuid)
    fetch(o.url,{method:o.method,headers:o.header,body:JSON.stringify(o.data),redirect:'error'})
      .then(async res=>o.success({statusCode:res.status,data:await res.json()}))
      .catch(()=>o.fail({errMsg:'request:fail'}))
  }
}
async function run(){
  for(const addr of ['http://300.4.3.1:80','127.0.0.1:65536','a.invalid:80','127.0.0.1:0','127.0.0.1:80/path','https://iot.invalid','127.0.0.1:80@domain']){
    assert.throws(()=>httpOrigin(addr),/IPv4/)
  }
  assert.equal(httpOrigin('192.168.1.16:8080'),'http://192.168.1.16:8080')
  const api=createDemo()
  const c=new Controller()
  let key
  for(version of ['trial','release','unknown']){
    await assert.rejects(c.openDemo(),/开发版/)
    assert.equal(calls,0)
  }
  version='develop'
  api.server.listen(18080,'127.0.0.1')
  await once(api.server,'listening')
  let closed=false
  const closeServer=async()=>{
    if(closed)return
    closed=true
    await new Promise(resolve=>{api.server.close(resolve);api.server.closeAllConnections()})
  }
  try{
    key=await c.openDemo()
    assert(!db.includes('local-demo-only'))
    assert.equal((await c.read(key)).led_on,false)
    assert.equal((await c.set(key,'led_on',true)).led_on,true)
    assert.equal((await c.read(key)).led_on,true)
    assert.equal((await c.status(key)).device_id,demo.deviceId)
    api.loseReply()
    await assert.rejects(c.set(key,'relay_on',true),/待确认/)
    await assert.rejects(c.set(key,'relay_on',true),/先刷新/)
    assert.equal(api.writeCount(),2)
    assert.equal((await c.read(key)).relay_on,true)
    const next=new Controller()
    assert.equal(next.ready(key),true)
    assert.equal((await next.read(key)).relay_on,true)
    version='trial'
    const n=calls
    await assert.rejects(next.read(key),/开发版/)
    assert.equal(calls,n)
    version='develop'
    await next.forget(key)
    assert.deepEqual(JSON.parse(db),[])
    const offline=new Controller()
    const offlineKey=await offline.openDemo()
    await closeServer()
    await assert.rejects(offline.read(offlineKey),/本机演示没有响应/)
    await offline.forget(offlineKey)
    assert.deepEqual(JSON.parse(db),[])
  }finally{
    await closeServer()
  }
  await assert.rejects(c.openDemo(),/远程平台/)
  console.log('PASS development gate, local HTTP RPC roundtrip, 504 recovery, restart and removal')
}
run().catch(err=>{console.error(err);process.exitCode=1})
