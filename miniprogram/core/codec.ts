// 字节流先按 JSON 对象边界重组，中文字符可以跨多条通知。
export function encode(text:string) {
  const part=encodeURIComponent(text)
  const bytes:number[]=[]
  for(let i=0;i<part.length;i++){
    if(part[i]==='%'){ bytes.push(parseInt(part.slice(i+1,i+3),16)); i+=2 }
    else bytes.push(part.charCodeAt(i))
  }
  return new Uint8Array(bytes)
}
export class Frames {
  private data:number[]=[]
  private depth=0
  private quoted=false
  private escaped=false
  reset(){ this.data=[]; this.depth=0; this.quoted=false; this.escaped=false }
  push(chunk:Uint8Array, consume:(message:any)=>void){
    for(const b of chunk){
      if(!this.depth && b!==123) continue
      this.data.push(b)
      if(this.data.length>65536){ this.reset(); throw new Error('响应过长，请重新查询') }
      if(this.quoted){
        if(this.escaped) this.escaped=false
        else if(b===92) this.escaped=true
        else if(b===34) this.quoted=false
      }else if(b===34) this.quoted=true
      else if(b===123) this.depth++
      else if(b===125 && --this.depth===0){
        const text=this.data.map(n=>'%'+('0'+n.toString(16)).slice(-2)).join('')
        this.reset()
        consume(JSON.parse(decodeURIComponent(text)))
      }
    }
  }
}
