const assert=require('node:assert/strict')
module.exports=async()=>{
  const {routeRows,routePatch,uartForm,uartIssue,mqttForm,ipForm}=require('../miniprogram/core/settings.ts')
  const {Controller,controller:c}=require('../miniprogram/core/controller.ts')
  const {Unreachable}=require('../miniprogram/core/thingsboard.ts')
  const masks={data_route_uart1:2,data_route_ble:5,data_route_mqtt:1}
  const current={...masks,data_route_uart1:7,data_route_mqtt:2}
  const rows=routeRows({saved:masks,effective:current})
  assert.equal(rows.length,6)
  const flags=rows.map(r=>r.saved)
  flags[0]=false
  const edits=routePatch(masks,flags,current)
  assert.deepEqual(edits.patch,{data_route_uart1:5})
  const saved={...current,...edits.patch}
  edits.check({saved,effective:saved})
  edits.check({saved,effective:current,loopback:true})
  assert.throws(()=>edits.check({saved,effective:current}),/回读/)
  assert.throws(()=>routeRows({saved:{},effective:current}),/位图/)
  const uart={uart_baudrate:115200,uart_parity_mode:'even',uart_data_bits:8,uart_stop_bits:1}
  assert.deepEqual(uartForm(uart,{...uart,uart_baudrate:'19200'}),{uart_baudrate:19200})
  assert.throws(()=>uartForm(uart,{...uart,uart_baudrate:1.5}))
  const rt={baudrate:115200,data_bits:8,stop_bits:1,parity:2,runtime_available:true,driver_installed:true}
  rt.active={...rt,baudrate:115201}
  assert.equal( uartIssue(uart,rt),'')
  assert.match(uartIssue(uart,{...rt,active:{...rt.active,parity:0}}),/不一致/)
  const mqtt={mqtt_backend:'tb_selfhost',mqtt_port:1883,mqtt_host:'127.0.0.1',mqtt_use_tls:false}
  assert.deepEqual(mqttForm(mqtt,{...mqtt,mqtt_port:'1883'},''),{})
  assert.deepEqual(mqttForm(mqtt,{...mqtt,mqtt_port:'21883'},''),{mqtt_port:21883})
  assert.throws(()=>ipForm({},{sta_use_static:true,sta_static_ip:'999.1.1.2'}))
  assert.deepEqual(ipForm({sta_use_static:true},{sta_use_static:false}),{sta_use_static:false})
  const t=new Controller()
  await assert.rejects(t.configure('fake','uart',{mqtt_token:'no'}),/有效配置/)
  await assert.rejects(t.configure('fake','mqtt',{mqtt_port:1883}),/登录/)
  const {Channels}=require('../miniprogram/core/channel.ts')
  let writes=0
  await assert.rejects(new Channels().run('a','config.set',async()=>{writes++;throw new Unreachable()},async()=>{writes++}),/未自动重发/)
  assert.equal(writes,1)
  // 页面调用模拟控制器，核对 Wi-Fi 试连、终态和保存顺序。
  const beforePage=global.Page,oldWx=global.wx
  let view
  global.Page=o=>{view=o}
  const name=require.resolve('../miniprogram/pages/settings/index.ts')
  delete require.cache[name];require(name)
  global.wx={...oldWx,showModal:o=>o.success({confirm:true})}
  const original=c.local
  try{
    const calls=[]
    let state='expired'
    c.local=async(key,cmd,args)=>{
      assert.equal(key,'one')
      calls.push(cmd)
      if(cmd!=='network.tryconnect'&&cmd!=='network.status')assert.equal(args.operation_id,'job-1')
      if(cmd==='network.tryconnect')return {state:'accepted',operation_id:'job-1'}
      if(cmd==='operation.get')return {state,operation_id:'job-1',ssid:'lab'}
      if(cmd==='network.apply')return {state:'success',applied:true,saved:true}
      if(cmd==='network.status')return {sta_has_ip:true,connected_ssid:'lab',mqtt_connected:true}
      assert.fail(cmd)
    }
    view.setData=patch=>Object.assign(view.data,patch)
    view.fetch=async(domain,epoch,local)=>{assert.equal(domain,'network');assert(local)}
    view.setData({key:'one',ssid:'lab',password:'simulated'})
    await view.wifi()
    assert.deepEqual(calls,['network.tryconnect','operation.get'])
    assert.equal(view.data.password,'')
    assert.match(view.data.message,/expired/)
    state='got_ip';calls.length=0
    await view.wifi()
    assert.deepEqual(calls,['network.tryconnect','operation.get','network.apply','network.status'])
    assert.match(view.data.message,/已连接 lab/)
  }finally{global.Page=beforePage;global.wx=oldWx;c.local=original}
  console.log('PASS M1-03 settings, Wi-Fi lifecycle, route merge, UART runtime, MQTT patch and no config replay')
}
