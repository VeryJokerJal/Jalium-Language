import {createControls} from "./controls.mjs"
import {load} from "./assets.mjs"
import {createRenderer} from "./runtime.mjs"
const canvas=document.querySelector("canvas")
const context=canvas.getContext("2d",{alpha:false})
const warning=document.querySelector("p")
const media=["(prefers-reduced-transparency: reduce)","(forced-colors: active)","(prefers-contrast: more)","(prefers-reduced-motion: reduce)","(prefers-color-scheme: dark)"].map(q=>matchMedia(q))
function fail(error){
  warning.textContent="Jalium UI 无法显示。"+error.message
  canvas.hidden=true
  warning.hidden=false
}
function systemGlyphs(){
  const sheet=document.createElement("canvas")
  sheet.width=sheet.height=512
  const ctx=sheet.getContext("2d")
  ctx.font="500 26px system-ui, sans-serif"
  ctx.fillRect(0,0,4,4)
  const buffer=new ArrayBuffer(2048+512*512), metrics=new DataView(buffer)
  const chars="□"+Array.from({length:95},(_,i)=>String.fromCharCode(i+32)).join("")+"光景晨暮色海湾山月湖岛夜天空日落朝阳星河大地你好世界绘制文字矩形窗口启动点击关闭大小缩放显示按钮切换选择确认取消返回完成测试语言系统基础界面渲染苹果设备平台自研软件主题中文亮暗浅深编辑器文件打开保存新建复制粘贴撤销重做帮助关于，。！？：·—（）"
  let slot=0
  for(const c of chars){
    ++slot
    const x=slot%16*32,y=Math.floor(slot/16)*32
    ctx.save();ctx.beginPath();ctx.rect(x,y,32,32);ctx.clip()
    ctx.fillText(c,x+3,y+25)
    ctx.restore()
    metrics.setUint32(slot*8,c.codePointAt(0),true)
    metrics.setUint32(slot*8+4,Math.round(ctx.measureText(c).width*64),true)
  }
  const rgba=ctx.getImageData(0,0,512,512).data,coverage=new Uint8Array(buffer,2048)
  for(let i=0;i<coverage.length;i++)coverage[i]=rgba[i*4+3]
  return buffer
}
try{
  const render=createRenderer(...await Promise.all(["./scene.wasm","./software.wasm"].map(load)),systemGlyphs())
  let config,frame=0,keyboard=false,asleep=false,closed=false,busy=false,notification
  const notice=document.querySelector(".notice")
  const pending=[]
  function deliver(kind,x,y=0,text=""){
    if(closed)return
    if(asleep||document.hidden){pending.push([kind,x,y,text]);return}
    draw(kind,null,{x,y,text})
    const message=kind===20?"已导入文本":({0:"已保存",1:"已取消",2:"文件不可用",3:"已交给浏览器下载",65:"需要 UTF-8 纯文本",75:"文件超过 4096 字节"})[y]
    clearTimeout(notification)
    notice.textContent=message
    notification=setTimeout(()=>notice.textContent="",2400)
  }
  async function documentAction({role,id,value}){
    if(busy||closed)return
    busy=true
    try{
      if(role===14){
        const input=document.createElement("input")
        input.type="file";input.accept=".txt,text/plain"
        const file=await new Promise(resolve=>{
          input.onchange=()=>resolve(input.files[0])
          input.oncancel=()=>resolve(null)
          input.click()
        })
        if(!file)return deliver(21,id,1)
        if(file.size>4096)return deliver(21,id,75)
        const bytes=await file.slice(0,4097).arrayBuffer()
        if(bytes.byteLength>4096)return deliver(21,id,75)
        let text
        try{text=new TextDecoder("utf-8",{fatal:true}).decode(bytes)}
        catch{return deliver(21,id,65)}
        if(text.includes("\0"))return deliver(21,id,65)
        deliver(20,id,0,text)
      }else if(window.showSaveFilePicker){
        const handle=await window.showSaveFilePicker({suggestedName:"Jalium.txt",types:[{description:"文本",accept:{"text/plain":[".txt"]}}]})
        const stream=await handle.createWritable()
        try{await stream.write(value);await stream.close()}
        catch(error){await stream.abort().catch(()=>{});throw error}
        deliver(21,id,0)
      }else{
        const link=document.createElement("a")
        link.href=URL.createObjectURL(new Blob([value],{type:"text/plain;charset=utf-8"}))
        link.download="Jalium.txt";link.click()
        setTimeout(()=>URL.revokeObjectURL(link.href),30000)
        deliver(21,id,3)
      }
    }catch(error){deliver(21,id,error.name==="AbortError"?1:2)}
    finally{busy=false}
  }
  let semantic=false,painting=false,tick=0,last=null,view,refresh=true
  function stop(){
    if(tick)cancelAnimationFrame(tick)
    tick=0;last=null
  }
  function schedule(active){
    if(!active||media[3].matches||document.hidden){stop();return}
    if(tick)return
    last??=performance.now()
    tick=requestAnimationFrame(now=>{
      tick=0
      const elapsed=Math.max(1,Math.min(3600000,Math.round(now-last)))
      last=now
      draw(17,null,{x:elapsed})
    })
  }
  const update=createControls(document.getElementById("controls"),(kind,x,y,text)=>{
    if(!painting)draw(kind,null,{x,y,text})
  },documentAction)
  function draw(kind=1,event,fields={}){
    if(painting)return
    if(document.hidden||asleep||closed||canvas.hidden)return
    if(kind!==17||!view)view=canvas.getBoundingClientRect()
    const rect=view
    if(!rect.width||!rect.height)return
    const width=Math.min(4096,Math.max(280,Math.round(rect.width)))
    const height=Math.min(4096,Math.max(width>=520?306:480,Math.round(rect.height)))
    const scale=Math.min(devicePixelRatio,8,8192/width,8192/height,Math.sqrt(16769024/(width*height)))
    const flags=Number(keyboard&&document.activeElement===canvas)|
      Number(media[0].matches)*2|Number(media[1].matches||media[2].matches)*4|
      Number(media[3].matches)*8|Number(media[4].matches)*16|32|(event?.pointerType==="touch"?64:0)
    canvas.toggleAttribute("data-keyboard",(flags&1)!==0)
    config={width,height,scale,flags}
    try {
      painting=true
      const f=render({...config,kind,x:event?Math.max(0,(event.clientX-rect.left)*width/rect.width):0,
        y:event?Math.max(0,(event.clientY-rect.top)*height/rect.height):0,...fields})
      const copy=performance.now()
      if(canvas.width!==f.width){canvas.width=f.width;refresh=true}
      if(canvas.height!==f.height){canvas.height=f.height;refresh=true}
      const damage=refresh?[0,0,f.width,f.height]:f.damage
      const data=damage[2]&&damage[3]?new ImageData(f.pixels,f.width,f.height):null
      const submit=performance.now()
      if(data)context.putImageData(data,0,0,...damage)
      refresh=false
      const finish=performance.now()
      if(f.controls.length||semantic){
        semantic=true
        canvas.toggleAttribute("data-drag",f.controls.some(c=>c.role===8)&&!f.controls.some(c=>c.role===5))
        for(const key of ["tabindex","role","aria-label","aria-pressed","aria-keyshortcuts"])canvas.removeAttribute(key)
        canvas.setAttribute("aria-hidden","true")
        update(f.controls)
      }else{
        canvas.setAttribute("aria-pressed",String(f.state===1))
        canvas.setAttribute("aria-label","晨光模式，当前为"+(f.state?"晨光":"暮色")+"海湾")
      }
      schedule(f.animated)
      canvas.dispatchEvent(new CustomEvent("jalium-frame",{detail:{state:f.state,bytes:f.bytes,damage,
        animated:f.animated,kind,flags,sourceTime:event?.timeStamp,surfaceBytes:f.surfaceBytes,
        layout:f.layout,raster:f.raster,transfer:submit-copy,submit:finish-submit}}))
    }catch(e){stop();fail(e)}finally{painting=false}
  }
  function redraw(){
    if(!frame)frame=requestAnimationFrame(()=>{frame=0;draw(semantic?15:1)})
  }
  canvas.addEventListener("pointerdown",e=>{
    if(!e.isPrimary||e.button!==0||pointer!==null)return
    if(semantic){pointer=e.pointerId;canvas.setPointerCapture(pointer);draw(11,e);return}
    canvas.focus({preventScroll:true});keyboard=false;redraw()
  })
  let pointer=null
  const cancel=()=>{if(pointer!==null){const id=pointer;pointer=null;if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);draw(13)}}
  window.addEventListener("blur",cancel)
  canvas.addEventListener("lostpointercapture",e=>{
    if(pointer===e.pointerId){pointer=null;draw(13,e)}
  })
  canvas.addEventListener("pointermove",e=>{if(pointer===e.pointerId&&canvas.hasPointerCapture(pointer))draw(16,e)})
  canvas.addEventListener("pointerup",e=>{if(pointer===e.pointerId){pointer=null;draw(12,e)}})
  canvas.addEventListener("pointercancel",e=>{if(pointer===e.pointerId){pointer=null;draw(13,e)}})
  canvas.addEventListener("wheel",e=>{if(semantic)draw(14,null,{x:Math.round(e.deltaX),y:Math.round(e.deltaY)})},{passive:true})
  document.addEventListener("keydown",e=>{
    if(!semantic||e.isComposing||e.key==="Tab"||e.target.tagName==="INPUT"&&!["Escape","Enter"].includes(e.key))return
    if(e.key.length===1&&!(e.metaKey||e.ctrlKey))return
    if(e.key.startsWith("Arrow")&&e.target.tagName==="BUTTON")e.preventDefault()
    draw(10,null,{x:e.keyCode,y:+e.shiftKey|e.ctrlKey<<1|e.altKey<<2|e.metaKey<<3})
  })
  canvas.addEventListener("click",event=>{if(!semantic)draw(event.detail?2:3,event)})
  canvas.addEventListener("keydown",event=>{
    if(event.key==="Enter"||event.key===" "){
      event.preventDefault()
      if(!event.repeat){keyboard=true;draw(3)}
    }
  })
  canvas.addEventListener("focus",()=>{keyboard=canvas.matches(":focus-visible");redraw()})
  canvas.addEventListener("blur",redraw)
  for(const m of media)m.addEventListener("change",redraw)
  new ResizeObserver(redraw).observe(canvas)
  window.addEventListener("resize",redraw)
  function suspend(){
    if(asleep||closed)return
    stop()
    if(frame)cancelAnimationFrame(frame)
    frame=0;asleep=true
    if(config&&!canvas.hidden){
      if(pointer!==null)render({...config,kind:13})
      pointer=null
      render({...config,kind:18})
    }
  }
  function resume(){
    if(document.hidden||closed)return
    const was=asleep
    asleep=false;refresh=true
    draw(was&&config?19:1)
    while(pending.length)deliver(...pending.shift())
  }
  document.addEventListener("visibilitychange",()=>document.hidden?suspend():resume())
  document.addEventListener("freeze",suspend)
  document.addEventListener("resume",resume)
  canvas.addEventListener("contextrestored",()=>{refresh=true;redraw()})
  window.addEventListener("pageshow",event=>{if(event.persisted)resume()})
  window.addEventListener("pagehide",event=>{
    suspend()
    if(!event.persisted&&!closed){
      closed=true
      if(config&&!canvas.hidden)render({...config,kind:4})
    }
  })
  draw()
}catch(error){fail(error)}
