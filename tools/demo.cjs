// 只监听本机回环地址。模拟固件 v1 双向 RPC 的响应，不访问 ThingsBoard 或硬件。
const http=require('node:http')
const route='/api/rpc/twoway/00000000-0000-4000-8000-000000000001'
function createDemo(){
  const started=Date.now()
  const info={device_id:'SIM-LOCAL-01',firmware:'1.3-sim',protocol_versions:['1.0']}
  const io={io_seq:0,io_source:'sim',relay_on:false,led_on:false,input_active:false}
  let writes=0, fault=false
  const server=http.createServer((req,res)=>{
    function send(status,body){
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
      res.end(JSON.stringify(body))
    }
    if(req.method!=='POST'||req.url!==route)return send(404,{})
    if(req.headers['x-authorization']!=='ApiKey local-demo-only')return send(401,{})
    let body=''
    req.setEncoding('utf8')
    req.on('data',s=>{if(body.length<8192)body+=s})
    req.on('end',()=>{
      if(body.length>4096)return send(413,{})
      let packet
      try{packet=JSON.parse(body)}catch{return send(400,{})}
      const p=packet?.params
      if(!p||p.cmd!==packet.method||p.version!=='1.0'||!p.id||packet.persistent!==false)return send(400,{})
      const reply=data=>send(200,{id:p.id,ok:true,data})
      const reject=()=>send(200,{id:p.id,ok:false,error:{code:'invalid_argument'}})
      switch(p.cmd){
        case 'device.info':return reply(info)
        case 'device.status':return reply({...info,uptime_ms:Date.now()-started})
        case 'io.get':return reply(io)
        case 'io.set':{
          const key=Object.keys(p.args||{})
          if(key.length!==1||!['led_on','relay_on'].includes(key[0])||typeof p.args[key[0]]!=='boolean')return reject()
          writes++
          const changed=io[key[0]]!==p.args[key[0]]
          if(changed){io[key[0]]=p.args[key[0]];io.io_seq++}
          if(fault){fault=false;return send(504,{})}
          return reply({...io,success:true,effect:'none',changed:changed?key:[]})
        }
        default:return reject()
      }
    })
  })
  return {server,loseReply(){fault=true},writeCount(){return writes}}
}
module.exports={createDemo}
if(require.main===module){
  const demo=createDemo()
  const port=18080
  demo.server.on('error',err=>{console.error('启动失败',err.code);process.exitCode=1})
  demo.server.listen(port,'127.0.0.1',()=>{
    console.log('物联随控 · 本机模拟已启动 127.0.0.1:18080。请在开发者工具的连接页打开本机演示。')
    console.log('输入 lost 并回车，可模拟下一次输出已执行但平台返回 504。按 Ctrl+C 停止。')
    if(process.stdin.isTTY)require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      if(line.trim()==='lost'){demo.loseReply();console.log('下一次写入将模拟响应丢失。')}
    })
  })
}
