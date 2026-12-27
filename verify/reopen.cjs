// Recreate the controller and pages with only wx storage surviving the restart.
const assert=require('node:assert/strict')
module.exports=async({item,writes,setFault})=>{
  const mod=require('../miniprogram/core/controller.ts')
  const {devices}=require('../miniprogram/core/devices.ts')
  const old=mod.controller,original=global.wx,oldPage=global.Page,now=Date.now
  const storage=new Map(),rpc=[]
  let page,c,opens=0,failSave=false,status=200
  const restart=()=>{page?.onHide();page=null;c=mod.controller=new mod.Controller()}
  const show=(name,key)=>{
    page?.onHide()
    global.Page=def=>page=def
    const file=require.resolve('../miniprogram/pages/'+name+'/index.ts')
    delete require.cache[file]
    require(file)
    page.setData=patch=>Object.assign(page.data,patch)
    page.onLoad?.({key})
    page.onShow()
  }
  global.wx={...original,
    getStorageSync:k=>structuredClone(storage.get(k)),
    setStorageSync:(k,v)=>{
      if(failSave&&k.startsWith('iot.apiKey.'))throw new Error('full')
      storage.set(k,structuredClone(v))
    },
    removeStorageSync:k=>storage.delete(k),
    openBluetoothAdapter:o=>{opens++;original.openBluetoothAdapter(o)},
    getAccountInfoSync:()=>({miniProgram:{envVersion:'develop'}}),navigateTo:()=>{},showModal:o=>o.success({confirm:true}),
    request(o){
      assert(!o.header['X-Authorization'])
      assert(o.url.startsWith('http://192.0.2.27:8100/api/v1/fixture-device/'))
      if(o.method==='GET')return o.success({statusCode:200,data:{client:{led_state:false}}})
      assert.equal(o.data.method,'wx.iot.v1')
      const {params}=o.data,method=params.cmd
      rpc.push(method)
      const data=method==='device.info'?{device_id:'IotHub-ABCD',protocol_versions:['1.0']}:
        {success:true,relay_on:false,led_on:method==='io.set',input_active:false,io_seq:3,io_source:'mqtt'}
      o.success({statusCode:status,data:{deviceUuid:params.deviceUuid,reply:{id:params.id,ok:true,data}}})
    }}
  try{
    restart()
    setFault('factory-login')
    const {key}=await c.identify(item)
    show('connect')
    assert.equal(page.data.keepAuto,true)
    const {defaultUser:username,defaultPassword:password}=require('../miniprogram/core/settings.ts')
    await page.login({detail:{value:{username,password}}})
    assert.equal(page.data.changeKey,key)
    assert(!c.authorized(key)&&rpc.length===0)
    const start=writes.length
    await page.changePassword({detail:{value:{username,oldPass:password,nextPass:'new-fixture',repeatPass:'new-fixture'}}})
    assert.deepEqual(writes.slice(start).map(w=>w.cmd),['auth.admin.set','auth.login','config.get','cloud.bind_device'])
    assert.equal(c.temporaryUntil(key),undefined)
    assert(c.remembered(key),page.data.message)
    assert(!JSON.stringify(page.data).includes('fixture-device'))
    assert(!JSON.stringify([...storage]).includes('new-fixture'))
    assert.deepEqual(rpc,['device.info','io.get'])
    assert(!JSON.stringify(devices()).includes('fixture-device'))
    assert(!/fixture-only|mock-session|never-store-fixture/.test(JSON.stringify([...storage])))
    const count=writes.length
    await c.autoBind(key,false)
    assert(c.ready(key)&&!new mod.Controller().ready(key))
    await c.autoBind(key,true)
    assert(new mod.Controller().ready(key))
    assert.equal(writes.length,count)
    assert.equal(rpc.length,2)
    await c.disconnect()
    restart()
    Date.now=()=>now()+365*86400000
    const before=opens
    rpc.length=0
    show('devices')
    assert.equal(page.data.items.length,1)
    assert(page.data.items[0].cloud)
    await new Promise(resolve=>setImmediate(resolve))
    assert(!page.data.loading)
    show('control',key)
    await new Promise(resolve=>setImmediate(resolve))
    assert(page.data.saved&&page.data.usingToken&&!page.data.expires&&page.data.active&&!page.data.local)
    assert.equal(page.data.io.io_source,'mqtt')
    assert(!JSON.stringify(page.data).includes('fixture-device'))
    await page.change({currentTarget:{dataset:{field:'led_on',value:true}}})
    assert(page.data.io.led_on)
    assert.deepEqual(rpc,['io.get','io.set'])
    assert.equal(opens,before)
    assert.equal(writes.length,count)
    page.keepAutoKey({detail:{value:false}})
    assert(!page.data.saved&&c.ready(key)&&!new mod.Controller().ready(key))
    assert(!new mod.Controller().keepAuto(key))
    show('settings',key)
    assert.equal(page.data.keep,false)
    show('control',key)
    for(let n=0;page.data.busy&&n<100;n++)await new Promise(resolve=>setTimeout(resolve,10))
    assert(!page.data.busy)
    page.keepAutoKey({detail:{value:true}})
    assert(page.data.saved&&new mod.Controller().ready(key))
    restart()
    assert(c.ready(key)&&c.remembered(key))
    c.clearKey(key)
    assert(!c.ready(key)&&!c.remembered(key))
    assert(!JSON.stringify([...storage]).includes('fixture-device'))
    Date.now=now
    setFault('binding')
    await c.identify(item)
    await c.authenticate('tester','fixture-only')
    failSave=true
    assert.match((await c.autoBind(key)).message,/保存失败/)
    assert(c.ready(key)&&!new mod.Controller().ready(key))
    failSave=false
    c.setKeepAuto(key,true)
    await c.disconnect()
    restart()
    status=504
    await assert.rejects(c.read(key),/不可达/)
    restart()
    assert(c.ready(key))
    status=403
    await assert.rejects(c.read(key),/Token/)
    assert(!new mod.Controller().ready(key))
    assert(!JSON.stringify([...storage]).includes('fixture-device'))
    // Upgrade a saved M1-08 credential, preserving it on failed device checks.
    const slot='iot.apiKey.v1.'+key
    const [prior]=devices()
    delete prior.remote.identity
    storage.set('iot.local.devices.v1',[prior])
    const oldGrant={origin:prior.remote.origin,uuid:prior.remote.uuid,auth:'ApiKey fixture-legacy',until:now()+60000}
    storage.set(slot,oldGrant)
    restart()
    await c.identify(item)
    await c.authenticate('tester','fixture-only')
    assert.equal((await c.autoBind(key)).state,'local')
    assert.deepEqual(storage.get(slot),oldGrant)
    status=200
    assert.equal((await c.autoBind(key)).state,'bound')
    assert.equal(devices().length,1)
    assert.equal(devices()[0].remote.identity,'device')
    assert.equal(storage.get(slot).until,undefined)
    assert.equal(storage.get(slot).auth,'DeviceToken fixture-device')
    await c.disconnect()
    const [record]=devices()
    delete record.remote.identity
    storage.set('iot.local.devices.v1',[record])
    storage.set(slot,{...oldGrant,until:now()-1})
    restart()
    assert(!c.ready(key)&&!storage.has(slot))
    await c.identify(item)
    await c.authenticate('tester','fixture-only')
    assert.equal((await c.autoBind(key)).state,'bound')
    assert.equal(devices()[0].remote.identity,'device')
    assert.equal(storage.get(slot).until,undefined)
    console.log('PASS BLE password change, fixed Token, one-year restart, opt-out, storage failure, revocation and migration')
  }finally{
    Date.now=now
    page?.onHide()
    await c.disconnect()
    mod.controller=old
    global.wx=original;global.Page=oldPage;setFault('')
  }
}
