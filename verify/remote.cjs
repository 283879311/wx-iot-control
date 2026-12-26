// Runs inside offline.cjs after the BLE fixture is installed. No real credentials or networking.
const assert=require('node:assert/strict')
module.exports=async function verify({item,writes,stored}){
  const {Controller}=require('../miniprogram/core/controller.ts')
  const {Channels,NeedNearby}=require('../miniprogram/core/channel.ts')
  const {Unreachable}=require('../miniprogram/core/thingsboard.ts')
  const {devices}=require('../miniprogram/core/devices.ts')
  const origin='http://127.0.0.1:18081'
  wx.getAccountInfoSync=()=>({miniProgram:{envVersion:'develop'}})
  const uuid='11111111-1111-4111-8111-111111111111'
  const other='22222222-2222-4222-8222-222222222222'
  const requests=[]
  let mode='ok'
  const snapshot={relay_on:true,led_on:false,input_active:false,io_seq:2,io_source:'mqtt'}
  const previous=wx.request
  wx.request=o=>{
    if(o.method==='GET'){
      assert.equal(o.url,origin+'/api/device/'+uuid)
      return o.success({statusCode:200,data:{name:'测试设备',id:{id:uuid}}})
    }
    const {method,params,persistent}=o.data
    assert.equal(o.method,'POST')
    assert.equal(o.header['X-Authorization'],'ApiKey simulated-scope')
    assert.equal(method,params.cmd)
    assert.equal(params.version,'1.0')
    assert.equal('token' in params,false)
    assert.equal(persistent,false)
    assert(!o.url.includes('simulated-scope'))
    requests.push(method)
    if(o.url===origin+'/api/rpc/twoway/'+other || mode==='denied')return o.success({statusCode:403})
    assert.equal(o.url,origin+'/api/rpc/twoway/'+uuid)
    if(mode==='expired')return o.success({statusCode:401})
    if(mode==='timeout')return o.success({statusCode:504})
    if(mode==='offline')return o.fail({errMsg:'request:fail network unavailable'})
    if(mode==='bare')return o.fail({errMsg:'request:fail'})
    if(mode==='abort')return o.fail({errMsg:'request:fail abort'})
    if(mode==='domain')return o.fail({errMsg:'request:fail url not in domain list'})
    const id=mode==='wrong'?'stale':params.id
    const reply=data=>o.success({statusCode:200,data:{id,ok:true,data}})
    if(mode==='refused')return o.success({statusCode:200,data:{id,ok:false,error:{code:'forbidden'}}})
    if(method==='device.info')return reply({device_id:mode==='mismatch'?'IotHub-0000':'IotHub-ABCD',protocol_versions:['1.0']})
    if(method==='device.status')return reply({device_id:'IotHub-ABCD',mqtt:{connected:true}})
    if(method==='io.get')return reply(snapshot)
    assert.equal(method,'io.set')
    assert.deepEqual(params.args,{led_on:true})
    return reply({...snapshot,led_on:true,success:true})
  }
  const c=new Controller(origin)
  try{
    await c.identify(item)
    const key=await c.authenticate('tester','fixture-only')
    const bind=()=>c.authorize(key,uuid,'simulated-scope')
    const before=writes.length
    await assert.rejects(c.authorize(key,other,'simulated-scope'),/权限/)
    mode='mismatch'
    await assert.rejects(bind(),/身份/)
    assert(!devices().find(d=>d.key===key).remote)
    mode='ok'
    await bind()
    assert(!stored().includes('simulated-scope'))
    assert.equal(devices().find(d=>d.key===key).remote.uuid,uuid)
    assert.equal((await c.read(key)).io_source,'mqtt')
    assert.equal((await c.set(key,'led_on',true)).led_on,true)
    assert.equal((await c.status(key)).mqtt.connected,true)
    mode='wrong'
    await assert.rejects(c.read(key),/不匹配/)
    mode='refused'
    await assert.rejects(c.read(key),/forbidden/)
    mode='denied'
    await assert.rejects(c.read(key),/权限/)
    assert.equal(c.authorized(key),false)
    await assert.rejects(c.read(key),/授权/)
    assert.equal(writes.length,before)
    mode='ok'
    await bind()
    mode='timeout'
    const num=requests.length
    await assert.rejects(c.set(key,'led_on',true),/待确认/)
    await assert.rejects(c.set(key,'led_on',true),/先刷新/)
    assert.equal(requests.length,num+1)
    assert.equal(writes.length,before)
    await c.status(key)
    await assert.rejects(c.set(key,'led_on',true),/先刷新/)
    await c.read(key)
    assert.deepEqual(writes.slice(before).map(x=>x.cmd),['device.status','io.get'])
    await c.disconnect()
    mode='ok'
    assert.equal((await c.read(key)).io_source,'mqtt')
    mode='offline'
    await assert.rejects(c.read(key),NeedNearby)
    assert.equal(c.linked,false)
    await c.nearby(key)
    assert.equal(c.pending.key,key)
    assert(!c.current)
    await c.authenticate('tester','fixture-only')
    await c.read(key)
    assert.equal(writes.at(-1).cmd,'io.get')
    // 上次断网已触发 15 秒 BLE 优先期。重新授权后必须观察到新远程请求。
    mode='ok'
    await bind()
    const localStart=writes.length, remoteStart=requests.length
    mode='domain'
    await assert.rejects(c.read(key),/调试权限/)
    mode='abort'
    await assert.rejects(c.read(key),/请求失败/)
    assert.equal(writes.length,localStart)
    mode='bare'
    await c.read(key)
    assert.deepEqual(requests.slice(remoteStart),['io.get','io.get','io.get'])
    assert.deepEqual(writes.slice(localStart).map(x=>x.cmd),['io.get'])
    assert.equal(c.label(key),'蓝牙备用')

    mode='ok'
    await bind()
    const lockedAt=writes.length, sentAt=requests.length
    mode='bare'
    await assert.rejects(c.set(key,'led_on',true),/待确认/)
    await assert.rejects(c.set(key,'led_on',true),/先刷新/)
    assert.deepEqual(requests.slice(sentAt),['io.set'])
    assert.equal(writes.length,lockedAt)
    await c.read(key)
    assert.deepEqual(writes.slice(lockedAt).map(x=>x.cmd),['io.get'])
    mode='ok'
    await bind()
    assert.equal((await c.read(key)).io_source,'mqtt')
    console.log('PASS M1-02D bare request:fail, BLE read fallback, no write replay, abort and domain errors')
    mode='expired'
    await assert.rejects(c.read(key),/授权/)
    assert(!c.authorized(key))
    await c.unbind(key)
    await c.forget(key)
    mode='ok'
    const add=id=>c.addCloud(origin,uuid,'simulated-scope',id)
    await assert.rejects(add('wrong-id'),/身份/)
    assert.equal(devices().length,0)
    const withoutBle=await add('IotHub-ABCD')
    assert.equal(c.linked,false)
    assert.equal((await c.read(withoutBle)).io_source,'mqtt')
    assert(!stored().includes('simulated-scope'))
    await assert.rejects(add('IotHub-ABCD'),/已在本机/)
    mode='offline'
    await assert.rejects(c.read(withoutBle),/没有配对蓝牙/)
    mode='bare'
    await assert.rejects(c.read(withoutBle),/没有配对蓝牙/)
    mode='expired'
    await assert.rejects(c.read(withoutBle),/授权/)
    assert(!c.ready(withoutBle))
    assert(!c.authorized(withoutBle))
    mode='ok'
    await c.authorize(withoutBle,uuid,'simulated-scope',origin)
    assert.equal((await c.read(withoutBle)).io_source,'mqtt')
    await c.forget(withoutBle)
    let now=0
    const routes=new Channels(()=>now)
    let attempts=0
    const remote=async()=>{if(!attempts++)throw new Unreachable();return 'remote'}
    const local=async()=>'local'
    assert.equal(await routes.run('A','io.get',remote,local),'local')
    assert.equal(await routes.run('B','io.get',remote,local),'remote')
    assert.equal(await routes.run('A','io.get',remote,local),'local')
    now=15001
    assert.equal(await routes.run('A','io.get',remote,local),'remote')
    console.log('PASS M1-02 simulated RPC, grants, fallback, no write replay and remote recovery')
  }finally{await c.disconnect();wx.request=previous}
}
