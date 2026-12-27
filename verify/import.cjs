const assert=require('node:assert/strict')
module.exports=async({item,writes,setFault})=>{
  const {Controller}=require('../miniprogram/core/controller.ts')
  const {bindingHint,snapshot,existingCloud}=require('../miniprogram/core/cloudHint.ts')
  const {find,devices}=require('../miniprogram/core/devices.ts')
  const {servers}=require('../miniprogram/core/servers.ts')
  const old=global.wx,storage=new Map(),c=new Controller()
  const id='11111111-1111-4111-8111-111111111111', calls=[]
  let failure=''
  global.wx={...old,getAccountInfoSync:()=>({miniProgram:{envVersion:'develop'}}),
    getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,structuredClone(v)),removeStorageSync:k=>storage.delete(k),
    request(o){
      calls.push(o.url)
      if(o.method==='GET')return o.success({statusCode:200,data:{id:{id:o.url.split('/').pop()},name:'lab'}})
      if(failure==='denied')return o.success({statusCode:403})
      if(failure==='timeout')return o.success({statusCode:504})
      const {cmd,id:requestId,deviceUuid}=o.data.params
      const fixed=o.data.method==='wx.iot.v1'
      if(fixed){
        assert(o.url.endsWith('/api/v1/fixture-device/rpc'))
        assert.equal(deviceUuid,id)
        assert(!o.header['X-Authorization'])
      }
      const data=cmd==='io.get'?{relay_on:false,led_on:false,input_active:true,io_seq:1,io_source:'boot'}:
        {device_id:failure==='mismatch'?'Other':'IotHub-ABCD',protocol_versions:['1.0']}
      const reply={id:requestId,ok:true,data}
      o.success({statusCode:200,data:fixed?{deviceUuid,reply}:reply})
    }}
  try{
    const login=()=>c.authenticate('tester','fixture-only')
    const start=writes.length
    await c.identify(item)
    const key=await login()
    const d=find(key)
    assert.deepEqual(writes.slice(start).map(x=>x.cmd),['device.info','auth.login','config.get'])
    assert(!JSON.stringify([...storage]).includes('never-store-fixture'))
    assert.equal(d.broker.connected,false)
    assert.equal(d.broker.host,'192.0.2.14')
    const host='192.0.2.14', web='192.0.2.27:8100'
    const known={name:'lab',origin:'http://'+web,mqttHost:host,mqttPort:21883}
    const hint=(list=[],broker=d.broker)=>bindingHint({...d,broker},list).endpoint
    assert.equal(hint(),host+':28080')
    assert.equal(hint([known]),web)
    assert.equal(hint([known,{...known,origin:'http://192.0.2.22:80'}]),'')
    assert.equal(hint([],{...d.broker,backend:'custom'}),'')
    assert.equal(hint([],{...d.broker,host:'broker.invalid'}),'')
    assert.equal(hint([],{...d.broker,port:1883}),host+':')
    assert(!snapshot({mqtt_backend:'tb_selfhost',mqtt_host:'invalid/path'}))
    assert.equal(calls.length,0)
    assert.equal((await c.autoBind(key)).state,'local')
    setFault('old-domain')
    await c.readBroker(key)
    assert.deepEqual(writes.slice(-2).map(x=>x.args.domains),[['mqtt','cloud'],['mqtt']])
    assert(!find(key).broker.cloud)
    setFault('legacy')
    await c.readBroker(key)
    const before=writes.length
    assert.match((await c.autoBind(key)).message,/升级固件/)
    assert.equal(writes.length,before)
    setFault('binding')
    await c.readBroker(key)
    const target=find(key).broker.cloud
    assert.equal(target.uuid,id)
    assert.equal(bindingHint(find(key),[]).endpoint,web)
    assert(!JSON.stringify([...storage]).includes('never-store-fixture'))
    setFault('factory')
    assert.equal((await c.autoBind(key)).state,'change_password')
    assert.equal(await c.changeAdmin(key,'tester','fixture-only','new-fixture'),key)
    assert.deepEqual(writes.slice(-3).map(x=>x.cmd),['auth.admin.set','auth.login','config.get'])
    for(const reason of ['wrong-port','wrong-uuid','wrong-version','stale-key','no-key','bad-token']){
      setFault(reason)
      assert.equal((await c.autoBind(key)).state,'local')
      assert(!c.authorized(key))
    }
    assert.equal(calls.length,0)
    setFault('invalid-grant')
    await c.readBroker(key)
    for(failure of ['denied','timeout','mismatch']){
      assert.equal((await c.autoBind(key)).state,'local')
      assert(c.current&&!c.authorized(key)&&!find(key).remote)
    }
    failure=''
    assert.equal(calls.length,3)
    calls.length=0
    assert.equal((await c.autoBind(key,false)).state,'bound')
    assert(!JSON.stringify([...storage]).includes('fixture-device'))
    assert.equal(calls.length,2)
    c.clearKey(key)
    assert.equal((await c.autoBind(key,true)).state,'bound')
    assert(!JSON.stringify(devices()).includes('fixture-device'))
    assert.equal(calls.length,4)
    assert.equal((await c.autoBind(key)).state,'bound')
    setFault('')
    await c.config(key,'mqtt',true)
    assert.equal(find(key).broker.host,host)
    assert.equal(hint(servers()),web)
    await c.disconnect()
    await c.identify(item)
    setFault('no-config')
    assert.equal(await login(),key)
    assert(c.current&&find(key).brokerStale)
    assert.equal(bindingHint(find(key),servers()).endpoint,web)
    assert.equal(bindingHint({...find(key),remote:undefined},servers()).endpoint,'')
    assert(c.remembered(key))
    setFault('')
    await c.readBroker(key)
    assert(!find(key).brokerStale)
    assert.equal(find(key).remote.uuid,id)
    assert.equal(calls.length,5) // 断开蓝牙时另有一次自动 io.get
    const now=Date.now
    try{
      Date.now=()=>now()+3600000
      assert(c.authorized(key)&&c.remembered(key))
      assert.equal(find(key).remote.identity,'device')
      assert.equal(c.temporaryUntil(key),undefined)
    }finally{Date.now=now}
    await c.forget(key)
    assert.equal(devices().length,0)
    assert.equal(servers().length,0)
    await c.identify(item)
    const local=await c.authenticate('tester','fixture-only')
    const first=await c.addCloud(web,id,'test-only','IotHub-ABCD')
    assert.equal(existingCloud(find(local),web).key,first)
    assert.equal(existingCloud(find(local),'192.0.2.42:8100'),undefined)
    assert.equal(existingCloud({...find(local),brokerStale:true},web),undefined)
    const second=await c.addCloud(web,id.replace(/^1/,'2'),'test-only','IotHub-ABCD')
    assert.equal(existingCloud(find(local),web),undefined)
    setFault('binding')
    await c.readBroker(local)
    assert.equal(existingCloud(find(local),web).key,first)
    assert.equal((await c.autoBind(local)).state,'local')
    assert(!c.authorized(local))
    await assert.rejects(c.pairCurrent(second),/不一致/)
    await c.forget(second)
    await c.pairCurrent(first)
    assert.equal(devices().length,1)
    assert.equal(c.current.key,first)
    assert(c.authorized(first))
    // The default for BLE grants must not persist a manually entered session key.
    await c.autoBind(first,true)
    assert(!c.remembered(first))
    assert.equal(c.current.broker.host,host)
    await c.forget(first)
    console.log('PASS M1-11 BLE token, admin change, legacy firmware, identity, failed cloud checks and pinned binding')
  }finally{setFault('');await c.disconnect();global.wx=old}
}
