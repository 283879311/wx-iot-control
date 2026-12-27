// Simulated phone callbacks and ThingsBoard only. No physical BLE or network.
const assert=require('node:assert/strict')
module.exports=async({item,writes,setFault})=>{
  const original=global.wx,oldPage=global.Page
  const mod=require('../miniprogram/core/controller.ts')
  const c=new mod.Controller(),prior=mod.controller
  mod.controller=c
  const store=new Map(),requests=[],events=[]
  let disconnected,adapter,mode='',page,seq=100
  const lost=()=>disconnected({deviceId:item.handle,connected:false})
  global.wx={...original,
    getStorageSync:k=>store.get(k),setStorageSync:(k,v)=>store.set(k,structuredClone(v)),removeStorageSync:k=>store.delete(k),
    getAccountInfoSync:()=>({miniProgram:{envVersion:'develop'}}),
    onBLEConnectionStateChange:f=>{disconnected=f;original.onBLEConnectionStateChange(f)},onBluetoothAdapterStateChange:f=>adapter=f,
    showModal:o=>o.success({confirm:true}),
    request(o){
      const cmd=o.data.params.cmd
      assert.equal(o.data.method,'wx.iot.v1')
      assert(!o.header['X-Authorization'])
      requests.push(cmd)
      assert(o.url.endsWith('/api/v1/fixture-device/rpc'))
      if(mode==='timeout'||mode==='denied')return o.success({statusCode:mode==='timeout'?504:403})
      if(mode==='lost-during-verification'&&cmd==='device.info')lost()
      const data=cmd==='device.info'?{device_id:'IotHub-ABCD',protocol_versions:['1.0']}:
        cmd==='device.status'?{device_id:'IotHub-ABCD',mqtt:{connected:true}}:
          {success:true,relay_on:true,led_on:false,input_active:false,io_seq:++seq,io_source:'mqtt'}
      o.success({statusCode:200,data:{deviceUuid:o.data.params.deviceUuid,reply:{id:o.data.params.id,ok:true,data}}})
    }}
  const watch=c.watch(event=>{if(event)events.push(event)})
  const until=async check=>{
    const limit=Date.now()+4500
    while(!check()){
      assert(Date.now()<limit,'timeout waiting for handoff')
      await new Promise(resolve=>setTimeout(resolve,10))
    }
  }
  const login=async(fault='binding')=>{
    setFault(fault)
    await c.identify(item)
    return c.authenticate('tester','fixture-only')
  }
  function show(name,key){
    page?.onHide()
    global.Page=def=>page=def
    const file=require.resolve('../miniprogram/pages/'+name+'/index.ts')
    delete require.cache[file]
    require(file)
    page.setData=patch=>Object.assign(page.data,patch)
    page.onLoad?.({key})
    page.onShow()
  }
  try{
    const key=await login('no-key')
    assert.equal((await c.autoBind(key)).state,'local')
    await c.disconnect()
    assert.match(events.at(-1).message,/Access Token/)
    assert.equal(requests.length,0)
    assert(!c.ready(key))
    assert.equal(await login('waiting'),key)
    setFault('binding')
    mode='lost-during-verification'
    assert.equal((await c.autoBind(key,false)).state,'bound')
    await until(()=>!c.checking(key))
    assert(c.ready(key)&&!c.current&&!c.remembered(key))
    assert.equal(events.at(-1).phase,'remote')
    assert.deepEqual(requests,['device.info','io.get'])
    assert(!JSON.stringify([...store]).includes('fixture-device'))
    mode=''
    await login()
    mode='timeout'
    show('control',key)
    await until(()=>!page.data.busy)
    assert.equal(page.data.route,'蓝牙备用')
    // Adapter-off may precede or replace the normal disconnect event.
    requests.length=0
    mode=''
    adapter({available:false});lost()
    assert.equal(page.data.io,null)
    assert(page.data.busy)
    await until(()=>!page.data.busy)
    assert.deepEqual(requests,['io.get'])
    assert.equal(page.data.io.io_source,'mqtt')
    assert(!page.data.local&&page.data.active)
    assert.match(page.data.route,/远程/)
    await page.change({currentTarget:{dataset:{field:'relay_on',value:true}}})
    assert.deepEqual(requests,['io.get','io.set'])
    // Cut a local write in the 15s fallback window. Only a read may follow.
    await login()
    mode='timeout'
    await page.refresh()
    assert.equal(page.data.route,'蓝牙备用')
    mode=''
    requests.length=0
    const mark=writes.length
    setFault('lost')
    await page.change({currentTarget:{dataset:{field:'led_on',value:true}}})
    await until(()=>!page.data.busy)
    assert.deepEqual(writes.slice(mark).map(w=>w.cmd),['io.set'])
    assert.deepEqual(requests,['io.get'],JSON.stringify({events:events.slice(-3),checking:c.checking(key),ready:c.ready(key),message:page.data.message}))
    assert.match(page.data.message,/未重发/)
    assert.equal(page.data.io.io_source,'mqtt')
    await login()
    mode='timeout'
    requests.length=0
    lost()
    await until(()=>!c.checking(key))
    assert.deepEqual(requests,['io.get'])
    assert.match(page.data.message,/暂未响应/)
    assert(!c.linked&&c.authorized(key)&&!page.data.io)
    mode=''
    await page.refresh()
    assert.equal(page.data.io.io_source,'mqtt')
    await login()
    show('data',key)
    await until(()=>!page.data.busy)
    requests.length=0
    lost()
    await until(()=>!page.data.busy)
    assert.deepEqual(requests,['io.get','device.status'])
    assert(page.data.rows.some(row=>row.label==='设备 MQTT'&&row.value==='已连接'))
    await login()
    show('connect',key)
    requests.length=0
    await page.close()
    assert.deepEqual(requests,['io.get'])
    assert.equal(page.data.remoteKey,key)
    assert.match(page.data.message,/ThingsBoard/)
    await login()
    mode='denied'
    requests.length=0
    await c.disconnect()
    assert.deepEqual(requests,['io.get'])
    assert(!c.authorized(key)&&!c.ready(key)&&!page.data.remoteKey)
    assert.match(page.data.message,/Token.*拒绝/)
    mode=''
    await login()
    await c.autoBind(key,true)
    requests.length=0
    await c.forget(key)
    assert.deepEqual(requests,[])
    console.log('PASS BLE loss to ThingsBoard: adapter, active/passive disconnect, fallback, grant, no replay and page state')
  }finally{
    page?.onHide()
    watch()
    await c.disconnect()
    setFault('')
    mod.controller=prior
    global.wx=original;global.Page=oldPage
  }
}
