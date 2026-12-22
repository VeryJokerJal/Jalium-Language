import {createSystem} from "../../web/system.mjs"
// The application updates state and describes the scene. Only the second
// module rasterizes. Neither module can access the DOM or retain JS views.
export function createRenderer(program,software,font,options) {
  if(font.byteLength!==264192)throw Error("Jalium UI 字形图集长度错误")
  const raster=new WebAssembly.Instance(new WebAssembly.Module(software)).exports
  const dest=(at,n)=>new Uint8Array(raster.memory.buffer,at,n)
  dest(raster.atlas(),font.byteLength).set(new Uint8Array(font))
  let cursor=0,length=0,state=0,closed=false
  let inputSize=32
  const encoder=new TextEncoder(),decoder=new TextDecoder("utf-8",{fatal:true})
  const event=new Uint8Array(4128), words=new DataView(event.buffer)
  let target
  const system=createSystem(()=>app.memory.buffer,options)
  const app=new WebAssembly.Instance(new WebAssembly.Module(program),{env:{
    sys:system.call,
    read(){return cursor<inputSize?event[cursor++]:256},
    write(v){
      if(length>=target.length)throw RangeError("绘制命令超过 256 KiB")
      target[length++]=v
    }
  }}).exports
  return function render({width,height,scale=1,kind=1,x=0,y=0,flags=0,text=""}) {
    if(closed)throw Error("窗口已关闭")
    const pw=Math.round(width*scale),ph=Math.round(height*scale)
    if(!(width>0&&height>0&&scale>0&&scale<=8&&pw>0&&ph>0&&pw<=8192&&ph<=8192&&pw*ph<=16777216))
      throw RangeError("窗口超过软件帧缓冲区预算")
    inputSize=32
    if(kind===7||kind===20){
      const bytes=encoder.encode(text)
      if(bytes.length>4096||text.includes("\0"))throw RangeError("无效文本输入")
      event.set(bytes,32);inputSize+=bytes.length;y=bytes.length
    }
    const start=performance.now()
    ;[0x31554a00+kind,width,height,x,y,Math.round(scale*1000),flags,state].forEach((v,i)=>words.setUint32(i*4,v,true))
    cursor=length=0
    target=dest(raster.batch(),262144)
    try{
      const status=app.main()
      if(status)throw Error("Jalium UI 程序返回 "+status)
      if(kind===4){closed=true;system.dispose();return}
    }catch(error){
      closed=true
      system.dispose()
      throw error
    }
    const layout=performance.now()
    const address=raster.render(length,width,height,pw,ph)
    if(!address){closed=true;system.dispose();throw Error("绘制命令或裁剪栈无效")}
    const data=new DataView(raster.memory.buffer,raster.batch(),length)
    state=data.getUint32(8,true)
    const controls=[]
    for(const p of new Uint32Array(raster.memory.buffer,raster.controls(),raster.controlCount())){
      const get=i=>data.getUint32(p+i,true)
      const links=get(20),style=get(24),at=raster.batch()+p+40
      controls.push({id:links&65535,parent:links>>>16,role:style&255,flags:style>>>8&255,size:style>>>16,
        x:get(4),y:get(8),w:get(12),h:get(16),ink:get(32),
        name:decoder.decode(dest(at,get(28))),value:decoder.decode(dest(at+get(28),get(36)))})
    }
    const damage=Array.from(new Uint32Array(raster.memory.buffer,raster.damage(),4))
    return {state,controls,damage,animated:Boolean(raster.requested()),surfaceBytes:raster.memory.buffer.byteLength,width:pw,height:ph,bytes:length,layout:layout-start,raster:performance.now()-layout,
      pixels:new Uint8ClampedArray(raster.memory.buffer,address,pw*ph*4)}
  }
}
