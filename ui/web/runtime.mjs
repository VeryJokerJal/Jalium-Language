import {createSystem} from "../../web/system.mjs"
// A program without system imports normally exports only main. Expose
// its existing linear memory without changing any code or indices.
export function sceneMemory(bytes) {
  const module=new WebAssembly.Module(bytes)
  if(WebAssembly.Module.exports(module).some(e=>e.kind==="memory"))return bytes
  const data=new Uint8Array(bytes)
  let p=8
  function size(){
    let n=0,k=0
    for(;;){
      const b=data[p++]
      n|=(b&127)<<k
      if(!(b&128))return n
      k+=7
    }
  }
  while(p<data.length){
    const start=p,id=data[p++],n=size()
    if(id===7){
      if(data[p]!==1||n>117)break
      const memory=[6,109,101,109,111,114,121,2,0]
      const out=new Uint8Array(start+2+memory.length+data.length-p)
      out.set(data.subarray(0,start))
      out.set([7,n+memory.length,2],start)
      out.set(data.subarray(p+1,p+n),start+3)
      out.set(memory,start+2+n)
      out.set(data.subarray(p+n),start+2+n+memory.length)
      return out
    }
    p+=n
  }
  throw Error("无效的 JAL 窗口入口")
}
// Masks are ordered JUI1 commands. Work in the element's local DIP space.
// Subtract the union of covers by splitting visible rectangles, so two
// overlapping popups never re-expose ink in the intersection.
function applyCovers(nodes,offsets,positions,data){
  for(let i=0;i<nodes.length;i++){
    const c=nodes[i]
    if(c.role===1||c.role===13||c.flags&64)continue
    const clip=c.field
    const left=clip?.clipX&65535,top=clip?.clipY&65535
    const boundX=c.w-(clip?.clipX>>>16),boundY=c.h-(clip?.clipY>>>16)
    let pieces,blocked=false
    for(const at of positions){
      if(at<=offsets[i])continue
      const x=data.getUint32(at+4,true)-c.x,y=data.getUint32(at+8,true)-c.y
      const right=x+data.getUint32(at+12,true),bottom=y+data.getUint32(at+16,true)
      if(x>=boundX||y>=boundY||right<=left||bottom<=top)continue
      if(data.getUint32(at+20,true))blocked=true
      const next=[]
      for(const [l,t,r,b] of pieces??[[left,top,boundX,boundY]]){
        if(l>=right||r<=x||t>=bottom||b<=y){next.push([l,t,r,b]);continue}
        if(t<y)next.push([l,t,r,y])
        if(b>bottom)next.push([l,bottom,r,b])
        if(l<x)next.push([l,Math.max(t,y),x,Math.min(b,bottom)])
        if(r>right)next.push([right,Math.max(t,y),r,Math.min(b,bottom)])
      }
      pieces=next
    }
    if(!pieces)continue
    const path=pieces.map(([l,t,r,b])=>"M"+l+" "+t+"H"+r+"V"+b+"H"+l+"Z").join("")
    // Do not attach a popup's visibility to the cached control record.
    nodes[i]={...c,clipPath:path?'path("'+path+'")':"inset(100%)",blocked}
  }
}
// The application updates state and describes the scene. Only the second
// module rasterizes. Neither module can access the DOM or retain JS views.
export function createRenderer(program,software,font,options) {
  if(font.byteLength!==264192)throw Error("Jalium UI 字形图集长度错误")
  const module=new WebAssembly.Module(software)
  // Each surface owns its damage history, atlas and pixel storage.
  const surfaces=new Map()
  // Packaged hosts treat control records as immutable. Keep one generation
  // per live surface, keyed by ordinal, and compare the complete JUI1 command
  // before reusing it. A changed label, clip or transform must never alias a
  // previous frame. Standalone renderers retain independent snapshots.
  const snapshots=options?.reuseControls?new WeakMap():null
  function decodeControls(raster,data,sx,sy){
    const offsets=new Uint32Array(data.buffer,raster.controls(),raster.controlCount())
    let previous=snapshots?.get(raster)
    if(snapshots&&!previous){previous=[];snapshots.set(raster,previous)}
    const result=new Array(offsets.length)
    const bytes=new Uint8Array(data.buffer,data.byteOffset,data.byteLength)
    for(let i=0;i<offsets.length;i++){
      const p=offsets[i],n=data.getUint32(p+28,true),v=data.getUint32(p+36,true)
      const op=data.getUint32(p,true),tail=p+40+n+v
      const kind=op===21?data.getUint32(tail+20,true):0
      const fieldSize=kind&1024?32:24
      const size=40+n+v+(op===18?8:op===21?fieldSize+(kind>>>16):0)
      const saved=previous?.[i]
      if(saved&&saved.bytes.length===size){
        let j=0
        while(j<size&&saved.bytes[j]===bytes[p+j])j++
        if(j===size){result[i]=saved.node;continue}
      }
      const links=data.getUint32(p+20,true),style=data.getUint32(p+24,true)
      const node={id:links&65535,parent:links>>>16,role:style&255,flags:style>>>8&255,size:style>>>16,
        x:data.getUint32(p+4,true),y:data.getUint32(p+8,true),w:data.getUint32(p+12,true),
        h:data.getUint32(p+16,true),ink:data.getUint32(p+32,true),
        name:decoder.decode(bytes.subarray(p+40,p+40+n)),value:v?decoder.decode(bytes.subarray(p+40+n,p+40+n+v)):""}
      if(op===21){
        const value=at=>data.getUint32(tail+at,true)
        node.field={horizontal:value(0),vertical:value(4),caret:value(8),selection:value(12),hintInk:value(16),
          options:kind&65535,hint:decoder.decode(bytes.subarray(tail+fieldSize,p+size))}
        if(kind&1024){
          // Crop the presenter without changing its scroll extent or moving
          // the caret. Later occluders intersect this same visible rectangle.
          const x=node.field.clipX=value(24),y=node.field.clipY=value(28)
          node.clipPath="inset(" + [y&65535,x>>>16,y>>>16,x&65535].join("px ") + "px)"
        }
        if(previous)Object.freeze(node.field)
      }
      if(op===18){
        node.captionOffset=data.getUint32(p+40+n+v,true)
        node.captionScale=data.getUint32(p+44+n+v,true)
      }
      result[i]=node
      if(previous){
        if(saved&&saved.bytes.length===size){
          saved.bytes.set(bytes.subarray(p,p+size));saved.node=Object.freeze(node)
        }else previous[i]={bytes:bytes.slice(p,p+size),node:Object.freeze(node)}
      }
    }
    if(previous)previous.length=offsets.length
    // The caption node can be byte-identical while the wave moves. Decorate
    // the live result only, never the reusable semantic snapshot.
    const words=raster.inkWaveWords?.()||0
    if(words){
      const a=new Uint32Array(data.buffer,raster.inkWaves(),words)
      const f=new Float32Array(data.buffer,a.byteOffset,words)
      const ids=new Map(result.map((c,i)=>[c.id,i]))
      for(let p=0;p<words;p+=10){
        const i=ids.get(a[p]),c=result[i]
        if(!c||c.flags&65||c.role!==2&&c.role!==3||c.name===" ")continue
        result[i]={...c,wave:{x:f[p+1]/sx,y:f[p+2]/sy,front:f[p+3],
          ux:f[p+4]/sx,uy:f[p+4]/sy,colors:Array.from(a.subarray(p+5,p+9)),band:a[p+9]}}
      }
    }
    const count=raster.coverCount?.()||0
    if(count)applyCovers(result,offsets,new Uint32Array(data.buffer,raster.covers(),count),data)
    return result
  }
  function surface(id){
    if(!surfaces.has(id)){
      const raster=new WebAssembly.Instance(module).exports
      new Uint8Array(raster.memory.buffer,raster.atlas(),font.byteLength).set(new Uint8Array(font))
      surfaces.set(id,raster)
    }
    return surfaces.get(id)
  }
  let closed=false
  const encoder=new TextEncoder(),decoder=new TextDecoder("utf-8",{fatal:true})
  const system=createSystem(()=>app.memory.buffer,options)
  const app=new WebAssembly.Instance(new WebAssembly.Module(sceneMemory(program)),{env:{sys:system.call}}).exports
  const port=1048576,body=port+64+4096
  if(app.memory.buffer.byteLength<body+262144)throw Error("场景缺少 JAL 事件区")
  // Optional fitted-label records after Memory's frame and motion cache.
  // Preserve the slot on hosts without platform font metrics.
  function fitLines(length){
    const at=345168*4,buffer=app.memory.buffer
    if(!options?.measureLine||buffer.byteLength<at+4*(1+512*4))return
    const lines=new Uint32Array(buffer,at,1+512*4)
    const frame=new DataView(buffer,body,length)
    for(let i=0;i<Math.min(lines[0],512);i++){
      const row=1+i*4,p=lines[row+2]
      if(p<16||p+40>length)continue
      const get=k=>frame.getUint32(p+k,true),set=(k,v)=>frame.setUint32(p+k,v,true)
      const style=get(24),role=style&255,flags=style>>8&255,pt=style>>>16,n=get(28)
      if(get(0)!==6||(get(20)&65535)!==lines[row]||role!==2&&role!==6||
        !pt||pt>512||!n||n>4096||p+40+n>length)continue
      const name=decoder.decode(new Uint8Array(buffer,body+p+40,n))
      const [w,h]=options.measureLine(role,flags,pt,name).map(n=>Math.min(65535,Math.max(1,n)))
      lines[row+3]=w|(h<<16)
      const width=Math.min(get(12),w),height=Math.min(get(16),h)
      if(flags&8)set(4,get(4)+((get(12)-width)>>1))
      set(8,get(8)+((get(16)-height)>>1))
      set(12,width)
      set(16,height)
    }
  }
  return function render({width,height,scale=1,kind=1,x=0,y=0,flags=0,text="",debugSample,debugView=0}) {
    if(closed)throw Error("窗口已关闭")
    const pw=Math.round(width*scale),ph=Math.round(height*scale)
    if(!(width>0&&height>0&&scale>0&&scale<=8&&pw>0&&ph>0&&pw<=8192&&ph<=8192&&pw*ph<=16777216))
      throw RangeError("窗口超过软件帧缓冲区预算")
    if(!Number.isInteger(kind)||kind<=0||kind===5||kind>22)throw RangeError("无效窗口事件")
    const start=performance.now()
    let fields=new Uint32Array(app.memory.buffer,port,16)
    if(debugView){
      if((debugView!==16&&debugView!==32)||!(fields[12]&(debugView>>3))||kind===4||kind===20||
        (kind===7&&(debugView!==16||x!==62011)))
        throw Error("调试视图未启用")
      fields[12]|=debugView
    }
    const raster=surface(debugView)
    const dest=(at,n)=>new Uint8Array(raster.memory.buffer,at,n)
    let count=0
    if(kind===7||kind===20){
      const binary=kind===20&&(x&0x80000000)!==0&&text instanceof Uint8Array
      const bytes=binary?text:encoder.encode(text)
      if(bytes.length>4096||!binary&&text.includes("\0"))throw RangeError("无效文本输入")
      new Uint8Array(app.memory.buffer,port+64,bytes.length).set(bytes)
      count=bytes.length
    }
    // Keep standalone renderers and previously built Wasm modules compatible.
    if(options?.presenters&&raster.coverCount){
      fields[11]|=0x01000000
      if(kind!==14)flags|=32768
    }
    fields.set([kind,width,height,x,y,Math.round(scale*1000),flags,count])
    fields[9]=0
    if(debugSample)fields.set(debugSample,13)
    let length
    try{
      const status=app.main()
      if(status)throw Error("Jalium UI 程序返回 "+status)
      if(kind===4){closed=true;system.dispose();return}
      // Growing a Jal list or a memory stream can detach every view of
      // the old Wasm memory during main, including the event header.
      if(fields.buffer!==app.memory.buffer)fields=new Uint32Array(app.memory.buffer,port,16)
      length=fields[9]
      if(fields[0]||length<16||length>262144)throw Error("场景没有提交有效帧")
      if(!debugView&&(fields[11]&0x40000))fitLines(length)
      dest(raster.batch(),length).set(new Uint8Array(app.memory.buffer,body,length))
    }catch(error){
      closed=true
      system.dispose()
      throw error
    }
    if(!debugView&&surfaces.size>1){
      if(!(fields[12]&2))surfaces.delete(16)
      if(!(fields[12]&4))surfaces.delete(32)
    }
    let block
    if(!debugView&&(kind===20||kind===21)&&(x&0x80000000)){
      const data=new Uint8Array(app.memory.buffer,port+64,4096)
      if((fields[11]&8)&&fields[7]<=4096)
        block={last:!!(fields[11]&16),bytes:kind===21?data.slice(0,fields[7]):null}
      data.fill(0)
      fields[7]=0
    }
    const layout=performance.now()
    const address=raster.render(length,width,height,pw,ph)
    if(!address){closed=true;system.dispose();throw Error("绘制命令或裁剪栈无效")}
    const data=new DataView(raster.memory.buffer,raster.batch(),length)
    const state=fields[8]
    const controls=decodeControls(raster,data,pw/width,ph/height)
    const damage=Array.from(new Uint32Array(raster.memory.buffer,raster.damage(),4))
    return {state,block,cursor:fields[11]>>6&15,exitTab:!!(fields[11]&32),compact:!!(fields[11]&1),inputClock:!!(fields[11]&2),redrawTarget:!!(fields[11]&4),
      developerTools:!!(fields[12]&1),debugMode:fields[12],controls,damage,animated:Boolean(raster.requested()),surfaceBytes:raster.memory.buffer.byteLength,width:pw,height:ph,bytes:length,layout:layout-start,raster:performance.now()-layout,
      pixels:new Uint8ClampedArray(raster.memory.buffer,address,pw*ph*4)}
  }
}
