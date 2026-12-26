const assert=require('node:assert/strict')
module.exports=async({item,writes})=>{
  const {Controller}=require('../miniprogram/core/controller.ts')
  const {devices,find}=require('../miniprogram/core/devices.ts')
  const {saveServer,servers,modifyServer,probe}=Object.assign({},require('../miniprogram/core/servers.ts'),require('../miniprogram/core/overview.ts'))
  const old=global.wx,storage=new Map()
  const A='http://127.0.0.1:18801',B='http://127.0.0.1:18802'
  const uuid='11111111-1111-4111-8111-111111111111'
  let deny=false,offline=true,fail=false,bad=false
  const log=[]
  global.wx={...old,getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,structuredClone(v)),removeStorageSync:k=>storage.delete(k),
    request(o){
      const host=o.url.split('/api/')[0],a=host===A
      assert([A,B].includes(host))
      const result=(data,statusCode=200)=>o.success({data,statusCode})
      if(o.url.endsWith('/auth/user'))return result({},401)
      assert.equal(o.header['X-Authorization'],'ApiKey '+(a?'first':'second'))
      log.push([host,o.method,o.data?.method])
      if(a&&deny)return result({},401)
      if(o.method==='GET'){
        if(o.url.endsWith('/device/'+uuid))return result({name:a?'客厅':'办公室',id:{id:uuid}})
        if(o.url.includes('/timeseries?'))return result({relay_on:[{ts:1000,value:'false'}],io_seq:[{ts:1000,value:'0'}]})
        if(o.url.includes('CLIENT_SCOPE'))return result([{key:'relay_state',value:true,lastUpdateTs:1500},{key:'led_state',value:false,lastUpdateTs:1200}])
        if(o.url.includes('SERVER_SCOPE'))return result([{key:'active',value:false}])
        assert.fail('unexpected path')
      }
      if(fail)return o.fail({errMsg:'request:fail'})
      if(!a&&offline)return result({},504)
      const {id,cmd}=o.data.params
      const data=cmd==='device.info'?{device_id:a||bad?'IotHub-ABCD':'IotHub-BBBB',protocol_versions:['1.0']}:
        {input_active:false,led_on:false,relay_on:true,io_seq:1,io_source:'mqtt'}
      result({id,ok:true,data})
    }}
  let c=new Controller()
  try{
    for(const origin of [A,B])saveServer('',{name:origin,origin,mqttHost:'',mqttPort:0})
    assert.match(await probe(A),/可达/)
    const one=await c.addCloud(A,uuid,'first','',true)
    const two=await c.addCloud(B,uuid,'second','IotHub-BBBB',false)
    assert.equal(find(one).name,'客厅')
    assert.equal(log[0][1],'GET')
    assert.equal(devices().length,2)
    assert(!JSON.stringify(devices()).includes('first'))
    assert(find(two).pendingIdentity)
    await assert.rejects(c.set(two,'led_on',true),/身份/)
    offline=false;bad=true
    await assert.rejects(c.read(two),/不匹配/)
    bad=false
    await c.read(two)
    assert.equal(find(two).pendingIdentity,false)
    modifyServer(B,'default')
    assert.equal(servers()[0].origin,B)
    assert.equal(find(one).remote.origin,A)
    assert.throws(()=>modifyServer(A,'remove'),/关联/)
    assert.throws(()=>saveServer(A,{origin:B,name:'修改',mqttHost:'',mqttPort:0}),/绑定/)
    c=new Controller()
    assert(c.ready(one)&&!c.ready(two))
    const start=log.length
    const row=await c.summary(one)
    assert(log.slice(start).every(x=>x[1]==='GET'))
    assert.equal(row.relay,'开')
    assert.equal(row.led,'关')
    assert.equal(row.online,'平台离线')
    assert.equal(row.seq,'0')
    await c.authorize(two,uuid,'second',B,true)
    await c.identify(item)
    await assert.rejects(c.authenticate('tester','fixture-only',two),/关联/)
    assert.equal(await c.authenticate('tester','fixture-only',one),one)
    assert.equal(devices().length,2)
    const count=writes.length
    assert.equal((await c.read(one)).io_source,'mqtt')
    assert.equal(writes.length,count)
    fail=true
    await c.read(one)
    assert.equal(writes.length,count+1)
    assert.equal(writes.at(-1).cmd,'io.get')
    fail=false;deny=true
    await assert.rejects(c.summary(one),/授权/)
    assert(!c.remembered(one)&&c.remembered(two))
    await c.forget(one)
    await c.forget(two)
    deny=false
    await c.identify(item)
    const local=await c.authenticate('tester','fixture-only')
    const remote=await c.addCloud(A,uuid,'first','',true)
    assert.equal(devices().length,2)
    await c.pairCurrent(remote)
    assert.equal(devices().length,1)
    assert.equal(find(local),undefined)
    assert.equal(c.current.key,remote)
    assert.equal(c.current.name,'客厅')
    assert(c.remembered(remote))
    await c.forget(remote)
    modifyServer(A,'remove')
    assert(![...storage.keys()].some(k=>k.startsWith('iot.apiKey')))
    console.log('PASS M1-03 multiple servers, cloud-first, pending identity, key isolation, telemetry and paired fallback')
  }finally{await c.disconnect();global.wx=old}
}
