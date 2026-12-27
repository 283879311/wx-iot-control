// Node only. No phone, serial port, BLE radio or network access.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require(process.env.TYPESCRIPT_PATH || 'typescript')
const root = path.resolve(__dirname, '../miniprogram')
require.extensions['.ts'] = (mod, name) => {
  const out = ts.transpileModule(fs.readFileSync(name,'utf8'), {
    compilerOptions:{target:ts.ScriptTarget.ES2018,module:ts.ModuleKind.CommonJS},
    reportDiagnostics:true, fileName:name
  })
  assert.equal(out.diagnostics.length,0,name)
  mod._compile(out.outputText,name)
}
let page
global.Page = config => {page=config}
global.App = config => {assert.equal(typeof config.onHide,'function')}
const manifest = require(root+'/app.json')
assert.equal(manifest.tabBar.list.length,3)
for(const item of manifest.tabBar.list){
  assert(manifest.pages.includes(item.pagePath))
  for(const f of [item.iconPath,item.selectedIconPath])assert(fs.existsSync(path.join(root,f)))
}
assert(fs.existsSync(root+'/assets/hub.png'))
for(const pagePath of manifest.pages){
  const base = path.join(root,pagePath)
  require(base+'.json')
  page=null
  require(base+'.ts')
  assert(page)
  const wxml=fs.readFileSync(base+'.wxml','utf8')
  for(const match of wxml.matchAll(/(?:bind|catch)(?:tap|input|change|submit)="([a-zA-Z]+)"/g)){
    assert.equal(typeof page[match[1]],'function',pagePath+' '+match[1])
  }
}
require(root+'/app.ts')
const {Frames,encode}=require(root+'/core/codec.ts')
const {devices,rename}=require(root+'/core/devices.ts')
const {controller:c}=require(root+'/core/controller.ts')
const frame={name:'物联 }" { 随控\\',nested:{count:1}}
const raw=encode(JSON.stringify(frame)+'\n'+JSON.stringify(frame))
assert.deepEqual(Buffer.from(raw),Buffer.from(JSON.stringify(frame)+'\n'+JSON.stringify(frame)))
const frames=new Frames(),received=[]
for(const b of raw)frames.push(Uint8Array.of(b),m=>received.push(m))
assert.deepEqual(received,[frame,frame])
const guid=n=>'6E40000'+n+'-B5A3-F393-E0A9-E50E24DCCA9E'
let discovered,connection,notify,store='',rx=[],writes=[],device='IotHub-ABCD',fault=''
let io={relay_on:false,led_on:false,input_active:true,io_seq:0,io_source:'boot'}
const ok=o=>o.success({})
function respond(req){
  writes.push(req)
  const {cmd,id,args,token}=req
  assert.equal(req.version,'1.0')
  const reply=data=>{
    const text=JSON.stringify({id:'stale',ok:true,data:null})+JSON.stringify({id,...data})
    for(const b of Buffer.from(text))notify({deviceId:'test',serviceId:guid(1),characteristicId:guid(5),value:Uint8Array.of(b).buffer})
  }
  if(cmd==='device.info') return reply({ok:true,data:{device_id:device,firmware:'1.3-test',protocol_versions:['1.0']}})
  if(cmd==='auth.login'){
    if(args.password!=='fixture-only'&&!(fault==='factory-login'&&args.password==='123456')&&!(fault==='changed'&&args.password==='new-fixture'))return reply({ok:false,error:{code:'unauthorized',message:'invalid_credentials'}})
    return reply({ok:true,data:{token:'mock-session',expires_in:600}})
  }
  assert.equal(token,'mock-session')
  if(fault==='lost')return connection({deviceId:'test',connected:false})
  if(fault==='expired')return reply({ok:false,error:{code:'unauthorized',message:'auth_required'}})
  if(cmd==='auth.admin.set'){
    assert.deepEqual(args,{old_password:fault==='factory-login'?'123456':'fixture-only',new_password:'new-fixture'})
    fault='changed'
    return reply({ok:true,data:{saved:true,sessions_invalidated:true}})
  }
  assert.notEqual(cmd,'cloud.bind','must not request a temporary user key')
  if(cmd==='cloud.bind_device'){
    assert.deepEqual(args,{})
    if(fault==='factory'||fault==='factory-login')return reply({ok:true,data:{state:'change_password'}})
    if(fault==='no-key')return reply({ok:true,data:{state:'no_token'}})
    return reply({ok:true,data:{state:'ready',device_uuid:fault==='wrong-uuid'?'22222222-2222-4222-8222-222222222222':'11111111-1111-4111-8111-111111111111',
      api_host:'192.0.2.27',api_port:fault==='wrong-port'?8101:8100,binding_version:fault==='wrong-version'?2:1,
      ...(fault==='stale-key'?{api_key:'fixture-old-key',expires_at:1}:
        {device_token:fault==='bad-token'?'invalid/token':'fixture-device'})}})
  }
  if(cmd==='config.get'){
    const combined=args.domains.length===2
    assert.deepEqual(args.domains,combined?['mqtt','cloud']:['mqtt'])
    if(combined&&fault==='old-domain')return reply({ok:false,error:{code:'invalid_argument',message:'domain_not_supported'}})
    if(fault==='no-config')return reply({ok:false,error:{code:'unsupported'}})
    const enabled=['binding','factory','changed','no-key','stale-key','wrong-port','waiting','legacy','bad-token','invalid-grant','factory-login','wrong-version','wrong-uuid'].includes(fault)
    const cloud=combined&&enabled?{...(fault==='legacy'?{test_binding:true}:{device_token_binding:true,test_binding:false}),
      sync_state:fault==='waiting'?'waiting':fault==='invalid-grant'?'invalid_grant':'synced',provider:'thingsboard',configured:true,api_tls:false,
      api_host:'192.0.2.27',api_port:8100,binding_version:1,device_uuid:'11111111-1111-4111-8111-111111111111',api_key:'never-store-fixture'}:undefined
    return reply({ok:true,data:{cloud,mqtt:{mqtt_backend:'tb_selfhost',mqtt_host:'192.0.2.14',
      mqtt_port:21883,mqtt_use_tls:false,connected:enabled,mqtt_token:'never-store-fixture',mqtt_token_set:true}}})
  }
  if(cmd==='device.status')return reply({ok:true,data:{device_id:device,network:{sta_connected:true},mqtt:{connected:false}}})
  if(cmd==='io.get')return reply({ok:true,data:io})
  assert.equal(cmd,'io.set')
  assert.equal(Object.keys(args).length,1)
  assert.equal(typeof Object.values(args)[0],'boolean')
  io={...io,...args,io_seq:io.io_seq+1,io_source:'ble'}
  reply({ok:true,data:{success:true,...io}})
}
global.wx={
  getStorageSync:()=>store?JSON.parse(store):'',
  setStorageSync:(_,data)=>{store=JSON.stringify(data)},
  openBluetoothAdapter:ok,onBluetoothDeviceFound:f=>discovered=f,
  onBLEConnectionStateChange:f=>connection=f,onBLECharacteristicValueChange:f=>notify=f,
  startBluetoothDevicesDiscovery:o=>{
    assert.deepEqual(o.services,[guid(1)])
    ok(o);discovered({devices:[{deviceId:'test',name:'unit',RSSI:-54}]})
  },
  stopBluetoothDevicesDiscovery:ok,createBLEConnection:ok,closeBLEConnection:ok,
  getBLEDeviceServices:o=>o.success({services:[{uuid:guid(1)}]}),
  getBLEDeviceCharacteristics:o=>o.success({characteristics:[
    {uuid:guid(4),properties:{write:true}},{uuid:guid(5),properties:{notify:true}}
  ]}),
  notifyBLECharacteristicValueChange:o=>{assert.equal(o.characteristicId,guid(5));ok(o)},
  writeBLECharacteristicValue:o=>{
    assert.equal(o.characteristicId,guid(4))
    assert(o.value.byteLength<=20)
    rx.push(...new Uint8Array(o.value))
    ok(o)
    if(rx.at(-1)===10){const req=JSON.parse(Buffer.from(rx).toString());rx=[];respond(req)}
  }
}
async function main(){
  let item
  await c.scan(n=>item=n)
  if(process.argv.includes('--device-token'))return require('./device-token.cjs')()
  if(process.argv.includes('--ble-token')){
    for(const name of ['import','handoff','reopen'])await require('./'+name+'.cjs')({item,writes,setFault:v=>{fault=v}})
    return
  }
  await c.identify(item)
  await assert.rejects(c.authenticate('tester','wrong'),/账号或密码错误/)
  assert.equal(devices().length,0)
  const login=()=>c.authenticate('tester','fixture-only')
  const key=await login()
  assert(!store.includes('mock-session')&&!store.includes('fixture-only'))
  rename(key,'试验台')
  assert.equal((await c.read(key)).input_active,true)
  assert.equal((await c.set(key,'relay_on',true)).relay_on,true)
  assert.equal((await c.set(key,'led_on',false)).led_on,false)
  assert.equal((await c.status(key)).mqtt.connected,false)
  await assert.rejects(c.set('wrong','led_on',true),/请先连接/)
  fault='expired'
  await assert.rejects(c.read(key),/登录已失效/)
  assert.equal(c.current,undefined)
  fault=''
  assert.equal(await login(),key)
  assert.equal(c.current.name,'试验台')
  fault='lost'
  await assert.rejects(c.set(key,'led_on',true),/断开/)
  assert.equal(c.current,undefined)
  assert.equal(writes.filter(x=>x.cmd==='io.set').length,3)
  fault=''
  device='IotHub-DCBA'
  await assert.rejects(c.identify(item),/身份/)
  device='IotHub-ABCD'
  await c.identify(item)
  assert.equal(await login(),key)
  assert.equal(devices().length,1)
  await c.forget(key)
  assert.equal(devices().length,0)
  assert.equal(c.linked,false)
  console.log('PASS project references, codec and simulated BLE session')
  // Exercise the app singleton before other simulated centrals take over the mock callbacks.
  await require('./onboarding.cjs')({item,writes,setFault:v=>{fault=v}})
  await require('./remote.cjs')({item,writes,stored:()=>store})
  await require('./cloud.cjs')({item,writes})
  await require('./settings.cjs')()
  await require('./import.cjs')({item,writes,setFault:v=>{fault=v}})
  await require('./handoff.cjs')({item,writes,setFault:v=>{fault=v}})
  await require('./reopen.cjs')({item,writes,setFault:v=>{fault=v}})
  await require('./device-token.cjs')()
}
main().catch(err=>{console.error(err);process.exitCode=1}).finally(()=>c.disconnect())
