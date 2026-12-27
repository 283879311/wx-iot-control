const assert=require('node:assert/strict')
module.exports=async({item,writes,setFault})=>{
  const original=global.wx,oldPage=global.Page
  const {controller:c}=require('../miniprogram/core/controller.ts')
  const {devices}=require('../miniprogram/core/devices.ts')
  const {setRequireChange,defaultPassword,defaultUser,bluetoothForm,mqttForm,allowedPatch}=require('../miniprogram/core/settings.ts')
  const {snapshot,bindingStatus}=require('../miniprogram/core/cloudHint.ts')
  const storage=new Map()
  global.wx={...original,getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,structuredClone(v)),
    removeStorageSync:k=>storage.delete(k),getAccountInfoSync:()=>({miniProgram:{envVersion:'develop'}}),
    showModal:o=>o.success({confirm:true}),navigateTo:()=>{}}
  let page
  global.Page=def=>page=def
  const entry=require.resolve('../miniprogram/pages/connect/index.ts')
  delete require.cache[entry]
  require(entry)
  let patches=[]
  page.setData=patch=>{patches.push(patch);Object.assign(page.data,patch)}
  try{
    const raw={mqtt_backend:'tb_selfhost',mqtt_host:'192.0.2.27',mqtt_port:1883,mqtt_use_tls:false,connected:true}
    const status=cloud=>bindingStatus({broker:snapshot(raw,cloud)})
    assert.match(status(undefined),/未读到/)
    assert.match(status({test_binding:false}),/升级固件/)
    assert.match(status({device_token_binding:true,sync_state:'missing'}),/共享属性/)
    assert.match(status({test_binding:true,sync_state:'synced'}),/升级固件/)
    assert.deepEqual(bluetoothForm({bt_device_name:'A'},{bt_device_name:'B'}),{bt_device_name:'B'})
    assert.throws(()=>bluetoothForm({},{bt_device_name:'机'.repeat(11)}))
    assert.throws(()=>bluetoothForm({},{bt_device_name:'IotHubBLE-1234'}))
    assert(!allowedPatch('bluetooth',{bt_role:0}))
    assert(allowedPatch('bluetooth',{bt_device_name:'B'}))
    assert.deepEqual(mqttForm({...raw,mqtt_token_set:true},raw,'',true),{token_clear:true})
    assert.throws(()=>mqttForm(raw,raw,'fixture',true))
    await c.identify(item)
    page.onShow()
    assert.equal(page.data.seedUser,defaultUser)
    assert.equal(page.data.seedPass,defaultPassword)
    patches=[]
    page.sync()
    assert.deepEqual(patches,[])
    setRequireChange(true)
    setFault('factory-login')
    const start=writes.length
    await page.login({detail:{value:{username:defaultUser,password:defaultPassword}}})
    assert.equal(page.data.forced,true)
    assert(c.mustChange&&!c.current)
    assert.equal(devices().length,0)
    assert.deepEqual(writes.slice(start).map(x=>x.cmd),['auth.login'])
    await assert.rejects(c.autoBind(c.mustChange),/登录/)
    await assert.rejects(c.read(c.mustChange),/登录/)
    const shortStart=writes.length
    await page.changePassword({detail:{value:{username:defaultUser,oldPass:defaultPassword,nextPass:'short',repeatPass:'short'}}})
    assert.match(page.data.passwordError,/8 位/)
    assert.equal(writes.length,shortStart)
    assert(c.mustChange&&!c.current)
    await page.changePassword({detail:{value:{username:defaultUser,oldPass:defaultPassword,nextPass:'new-fixture',repeatPass:'new-fixture'}}})
    assert.equal(page.data.passwordError,'')
    assert(!c.mustChange&&c.current)
    assert.equal(devices().length,1)
    assert(!JSON.stringify([...storage]).includes('new-fixture'))
    const old=c.current.key
    page.keepAutoKey({detail:{value:true}})
    await c.disconnect()
    assert.equal(page.data.keepAuto,false)
    await c.identify(item)
    page.sync()
    assert.equal(page.data.seedPass,'')
    setRequireChange(false)
    setFault('factory-login')
    await page.login({detail:{value:{username:defaultUser,password:defaultPassword}}})
    assert(!c.mustChange&&c.current.key===old)
    assert(!c.authorized(old))
    assert.equal((await c.read(old)).io_source,'ble')
    let settings
    global.Page=def=>settings=def
    const file=require.resolve('../miniprogram/pages/settings/index.ts')
    delete require.cache[file]
    require(file)
    settings.setData=patch=>Object.assign(settings.data,patch)
    settings.setData({key:old,dev:true,local:true})
    setFault('old-domain')
    const offset=writes.length
    await settings.fetchGrant()
    assert.match(settings.data.grantMessage,/未读到/)
    assert.deepEqual(writes.slice(offset).map(w=>w.cmd),['config.get','config.get'])
    assert.equal(settings.data.busy,false)
    assert(!JSON.stringify([...storage]).includes(defaultPassword))
    console.log('PASS M1-06 capability, BLE name, MQTT clear, initial login, stable drafts and both password policies')
  }finally{
    page.onHide();await c.disconnect();setFault('');global.wx=original;global.Page=oldPage
  }
}
