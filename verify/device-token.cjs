// Exercise the shipped JS nodes and their connections. Simulate TB transports, native nodes and firmware.
const assert=require('node:assert/strict')
const {ruleChain,metadata:graph}=require('../thingsboard/wx-device-rpc.json')
const {nodes,connections}=graph
const uuid='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222'
const app='wx.iot.v1',type='TO_SERVER_RPC_REQUEST'
// ThingsBoard 的 JS 沙箱拒绝 for/while 后不写花括号的写法，节点会初始化失败。
for(const node of nodes){
  const script=node.configuration?.jsScript||''
  for(const match of script.matchAll(/\b(?:for|while)\s*\([^)]*\)/g))
    assert.equal(script.slice(match.index+match[0].length).trimStart()[0],'{',node.name)
}
function route(packet,origin,firmware,msgType=type){
  const meta={serviceId:'transport',sessionId:'http-'+Math.random(),requestId:'0'}
  let msg=structuredClone(packet),metadata={...meta},i=graph.firstNodeIndex
  for(let step=0;step<nodes.length;step++){
    const node=nodes[i],cfg=node.configuration
    let rel='Success'
    switch(node.type.split('.').pop()){
      case 'TbJsFilterNode':
      case 'TbTransformMsgNode':{
        assert.equal(cfg.scriptLang,'JS')
        const out=new Function('msg','metadata','msgType',cfg.jsScript)(msg,metadata,msgType)
        if(typeof out==='boolean')rel=out?'True':'False'
        else ({msg,metadata,msgType}=out)
        break
      }
      case 'TbGetOriginatorFieldsNode':
        assert.equal(cfg.fetchTo,'METADATA')
        metadata[cfg.dataMapping.id]=origin
        break
      case 'TbSendRPCRequestNode':
        assert.equal(cfg.timeoutInSeconds,5)
        assert.equal(metadata.persistent,'false')
        assert.equal(metadata.retries,'0')
        assert.equal(metadata.oneway,'false')
        assert.equal(msg.method,msg.params.cmd)
        assert.equal(msg.params.version,'1.0')
        assert(!('deviceUuid' in msg.params))
        msg=firmware(msg.params)
        if(!msg){msg={error:'TIMEOUT'};rel='Failure'}
        break
      case 'TbSendRPCReplyNode':
        for(const k of Object.keys(meta))assert.equal(metadata[cfg[k+'MetaDataAttribute']],meta[k])
        return msg
      default:assert.fail(node.type)
    }
    const edges=connections.filter(e=>e.fromIndex===i&&e.type===rel)
    if(!edges.length)return
    assert.equal(edges.length,1)
    i=edges[0].toIndex
  }
  assert.fail('cycle in RPC chain')
}
module.exports=async()=>{
  const mod=require('../miniprogram/core/controller.ts'),{Controller}=mod
  const {devices}=require('../miniprogram/core/devices.ts')
  const {rpc,targetFor}=require('../miniprogram/core/thingsboard.ts')
  const prev=mod.controller,wx0=global.wx,p0=global.Page,realNow=Date.now
  const storage=new Map(),sent=[]
  const endpoint='192.0.2.27:8100',origin='http://'+endpoint,token='fixture-device_123'
  let c,page,mode='',led=false,ble=0
  const restart=()=>{page?.onHide();page=null;c=mod.controller=new Controller()}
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
  const idle=async()=>{
    for(let i=0;page.data.busy&&i<150;i++)await new Promise(r=>setTimeout(r,10))
    assert(!page.data.busy,page.data.message)
  }
  const io=()=>({relay_on:false,led_on:led,input_active:true,io_source:'mqtt',io_seq:1})
  const firmware=({cmd,id,args})=>{
    sent.push(cmd)
    if(cmd==='io.set')led=args.led_on
    if(mode==='timeout')return null
    const info={device_id:'IotHub-ABCD',device_uid:'unit-one',protocol_versions:['1.0']}
    const data=cmd==='device.info'?info:cmd==='device.status'?{...info,mqtt:{connected:true}}:
      cmd==='config.get'?{[args.domains[0]]:{}}:cmd==='config.set'?{saved:true}:{...io(),success:true}
    return {id:mode==='wrong'?'late':id,ok:true,data}
  }
  global.wx={...wx0,getAccountInfoSync:()=>({miniProgram:{envVersion:'develop'}}),
    getStorageSync:k=>structuredClone(storage.get(k)),setStorageSync:(k,v)=>storage.set(k,structuredClone(v)),
    removeStorageSync:k=>storage.delete(k),navigateTo:()=>{},openBluetoothAdapter:()=>{ble++},
    request(o){
      assert(!o.header['X-Authorization'])
      assert(!JSON.stringify(o.data||{}).includes(token))
      assert(o.url.startsWith(origin+'/api/v1/'+token+'/'))
      if(mode==='offline')return o.fail({errMsg:'request:fail network '+o.url})
      if(mode==='denied')return o.success({statusCode:401})
      if(o.method==='GET'){
        assert(o.url.endsWith('/attributes?clientKeys=relay_state,led_state,io_seq'))
        return o.success({statusCode:200,data:{client:{led_state:led,relay_state:false,io_seq:0}}})
      }
      assert.equal(o.method,'POST')
      assert(o.url.endsWith('/rpc'))
      assert.equal(o.data.method,app)
      const result=route(o.data,mode==='other'?other:uuid,firmware)
      o.success({statusCode:200,data:mode==='no-rule'?{error:'timeout'}:result})
    }}
  try{
    assert(!ruleChain.root)
    const probe={method:app,params:{cmd:'io.set',id:'m',args:{led_on:true},deviceUuid:uuid,version:'1.0'}}
    const noSend=()=>assert.fail('unexpected MQTT command')
    assert.equal(route(probe,other,noSend).bridgeError,'rejected')
    assert.equal(route({...probe,method:'other'},uuid,noSend),undefined)
    assert.equal(route(probe,uuid,noSend,'RPC_CALL_FROM_SERVER_TO_DEVICE'),undefined)
    for(const patch of [{deviceUuid:''},{cmd:'cloud.bind'},{cmd:'cloud.bind_device'},{args:{led_on:true,relay_on:true}},
      {cmd:'config.set',args:{patch:{mqtt_token:'no'}}},{version:'2.0'}]){
      assert.equal(route({...probe,params:{...probe.params,...patch}},uuid,noSend).bridgeError,'rejected')
    }
    restart()
    show('connect')
    page.toggleRemote()
    page.hostInput({detail:{value:endpoint}})
    assert(page.data.tokenMode&&page.data.keep)
    const event={detail:{value:{deviceToken:token}}}
    await page.testRemote(event)
    assert.equal(devices().length,1,page.data.message)
    const [{key,remote}]=devices()
    assert.equal(remote.uuid,uuid)
    assert.equal(remote.identity,'device')
    assert.deepEqual(sent,['device.info','io.get'])
    assert(!JSON.stringify([devices(),page.data]).includes(token))
    assert(c.remembered(key))
    restart()
    Date.now=()=>realNow()+365*86400000
    assert(c.ready(key))
    const row=await c.summary(key)
    assert.equal(row.led,'关')
    assert.equal(row.seq,'0')
    show('control',key)
    await idle()
    assert(page.data.usingToken&&page.data.saved&&page.data.io)
    assert(!JSON.stringify(page.data).includes(token))
    await page.change({currentTarget:{dataset:{field:'led_on',value:true}}})
    assert(page.data.io.led_on)
    assert((await c.status(key)).mqtt.connected)
    for(const domain of ['uart','datapipe','bluetooth','mqtt','network'])await c.config(key,domain)
    await c.configure(key,'uart',{uart_baudrate:9600})
    mode='wrong'
    await assert.rejects(c.read(key),/回包/)
    mode='other'
    await assert.rejects(c.bindDeviceToken(endpoint,token,true,key),/拒绝/)
    assert(c.remembered(key))
    mode='offline'
    await page.refresh()
    assert(!page.data.io&&c.ready(key)&&!page.data.message.includes(token),page.data.message)
    mode='timeout'
    await assert.rejects(c.set(key,'led_on',false),/待确认/)
    await assert.rejects(c.set(key,'led_on',false),/先刷新/)
    assert.equal(sent.filter(x=>x==='io.set').length,2)
    mode='no-rule'
    await assert.rejects(c.read(key),/不可达/)
    mode=''
    await c.read(key)
    page.keepAutoKey({detail:{value:false}})
    assert(c.ready(key)&&!new Controller().ready(key))
    page.keepAutoKey({detail:{value:true}})
    assert(new Controller().ready(key))
    mode='denied'
    await page.refresh()
    assert(!new Controller().ready(key))
    assert(!JSON.stringify([...storage]).includes(token))
    mode=''
    page.toggleGrant()
    await page.authorize(event)
    assert(page.data.usingToken&&page.data.saved&&page.data.io)
    await assert.rejects(c.bindDeviceToken(endpoint,token,true),/已在本机/)
    await assert.rejects(c.bindDeviceToken(endpoint,'bad/token',true),/Access Token/)
    await assert.rejects(rpc(targetFor(endpoint,uuid),'DeviceToken '+token,'io.get',{}),/类型/)
    await assert.rejects(rpc(remote,'ApiKey fixture','io.get',{}),/类型|Token/)
    assert.equal(ble,0)
    await c.forget(key)
    assert(!JSON.stringify([...storage]).includes(token))
    // A previously saved user grant must survive failed migration, then be replaced only after both reads.
    const oldKey='local-m108',slot='iot.apiKey.v1.'+oldKey
    const original=targetFor(endpoint,uuid)
    storage.set('iot.local.devices.v1',[{key:oldKey,handle:'known',deviceId:'IotHub-ABCD',name:'本机别名',remote:original}])
    storage.set(slot,{...original,auth:'ApiKey old-user'})
    restart()
    mode='timeout'
    await assert.rejects(c.bindDeviceToken(endpoint,token,true,oldKey),/不可达/)
    assert.equal(storage.get(slot).auth,'ApiKey old-user')
    mode=''
    await c.bindDeviceToken(endpoint,token,true,oldKey)
    assert.equal(devices()[0].name,'本机别名')
    assert.equal(devices()[0].handle,'known')
    assert(!JSON.stringify([...storage]).includes('old-user'))
    restart()
    assert.equal((await c.read(oldKey)).io_source,'mqtt')
    assert.equal(ble,0)
    console.log('PASS M1-10 device HTTP, rule chain JS, MQTT framing, identity, cold start, no replay, revoke and rebind')
  }finally{
    page?.onHide();Date.now=realNow;mod.controller=prev;global.wx=wx0;global.Page=p0
  }
}
