import {createDeveloperTools} from "./devtools.mjs"
import {createControls} from "./controls.mjs"
import {createTransfers} from "./transfers.mjs"
import {createServices} from "./services.mjs"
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
// The measuring canvas uses the same face, weight and line height as the
// positioned text providers. Only new or changed fitted lines reach it.
const lineContext=document.createElement("canvas").getContext("2d")
function measureLine(role,flags,pt,text){
  const family=role===2&&(flags&128)?'"Cascadia Mono",Consolas,ui-monospace,monospace':getComputedStyle(document.body).fontFamily
  lineContext.font=(role===2&&(flags&32)?"italic ":"")+(flags&16?650:400)+" "+pt+"px "+family
  const m=lineContext.measureText(text)
  const width=Math.max(0,m.actualBoundingBoxLeft)+Math.max(m.width,m.actualBoundingBoxRight)
  const height=Math.max(pt*1.3,m.actualBoundingBoxAscent+m.actualBoundingBoxDescent)
  return [Math.ceil(width),Math.ceil(height)]
}
try{
  const render=createRenderer(...await Promise.all(["./scene.wasm","./software.wasm"].map(load)),systemGlyphs(),{measureLine,reuseControls:true,presenters:true})
  let config,frame=0,keyboard=false,asleep=false,closed=false,busy=false,notification
  const notice=document.querySelector(".notice")
  const pending=[]
  function deliver(kind,x,y=0,text="",transfer=false){
    if(closed)return
    if(asleep||document.hidden){pending.push([kind,x,y,text]);return}
    draw(kind,null,{x,y,text})
    if(kind===22||transfer)return
    const message=kind===20?"已导入文本":({0:"已保存",1:"已取消",2:"文件不可用",3:"已交给浏览器下载",65:"需要 UTF-8 纯文本",75:"文件超过 4096 字节"})[y]
    clearTimeout(notification)
    notice.textContent=message
    notification=setTimeout(()=>notice.textContent="",2400)
  }
  const transfers=createTransfers((kind,x,y,text)=>draw(kind,null,{x,y,text}),
    (id,status)=>{if(!closed){
      if(asleep||document.hidden)pending.push([21,id,status,"",true])
      else draw(21,null,{x:id,y:status})
    }})
  for(const name of ["copy","cut","paste"])document.addEventListener(name,transfers.clipboard)
  async function documentAction({role,id,value,flags}){
    if(busy||closed)return
    busy=true
    try{
      if(flags&128)return await transfers.action({role,id,value})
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
  function schedule(active,inputClock){
    if(!active||media[3].matches&&!inputClock||document.hidden){stop();return}
    if(tick)return
    last??=performance.now()
    tick=requestAnimationFrame(now=>{
      tick=0
      // RAF timestamps are fractional and may predate an input event in
      // the same refresh cycle. Keep the remainder for the next frame.
      const delta=now-last
      if(delta<1){schedule(active,inputClock);return}
      const elapsed=Math.min(3600000,Math.floor(delta))
      last=delta>3600000?now:last+elapsed
      draw(17,null,{x:elapsed})
    })
  }
  const services=createServices((id,status)=>deliver(22,id,status))
  const update=createControls(document.getElementById("controls"),(kind,x,y,text)=>{
    if(!painting)draw(kind,null,{x,y,text})
  },node=>node.role>=16?services.activate(node):documentAction(node))
  let developerTools
  // Pixel units alone do not identify a trackpad. Mouse detents can also
  // be reported in pixels. Preserve fractional input before truncation.
  const wheelFlags=e=>e?.deltaMode===0&&(!Number.isInteger(e.deltaX)||!Number.isInteger(e.deltaY))?64:0
  function draw(kind=1,event,fields={}){
    if(painting)return
    if(document.hidden||asleep||closed||canvas.hidden)return
    if(kind!==17||!view)view=canvas.getBoundingClientRect()
    const rect=view
    if(!rect.width||!rect.height)return
    const width=Math.min(4096,Math.max(280,Math.round(rect.width)))
    // CSS enforces the legacy 480px narrow minimum until the scene opts in.
    const height=Math.min(4096,Math.max(306,Math.round(rect.height)))
    const scale=Math.min(devicePixelRatio,8,8192/width,8192/height,Math.sqrt(16769024/(width*height)))
    const target=document.activeElement
    const flags=(kind===1?(fields.contact||0)<<16:0)|Number(keyboard&&(target===canvas||target?.getAttribute("role")==="scrollbar"))|
      Number(media[0].matches)*2|Number(media[1].matches||media[2].matches)*4|
      Number(media[3].matches)*8|Number(media[4].matches)*16|32|(kind===14?0:8192)|services.caps|(kind===14?wheelFlags(event):event?.pointerType==="touch"?64:0)|
      ((kind===11||kind===12||kind===16)&&event?((+event.shiftKey|event.ctrlKey<<1|event.altKey<<2|event.metaKey<<3|(+!!fields.secondary)<<4)<<16):0)|
      (kind===11&&event?nextPress(event)<<21:0)|
      (kind===14&&event?((+event.shiftKey|event.ctrlKey<<1|event.altKey<<2)<<13):0)|
      (kind===14&&event?(1+Math.max(0,Math.floor((event.clientX-rect.left)*width/rect.width)))<<16:0)
    canvas.toggleAttribute("data-keyboard",(flags&1)!==0)
    config={width,height,scale,flags}
    try {
      painting=true
      const f=render({...config,debugSample:developerTools?.sample(),kind,x:event?Math.max(0,(event.clientX-rect.left)*width/rect.width):0,
        y:event?Math.max(0,(event.clientY-rect.top)*height/rect.height):0,...fields})
      if(kind===1&&f.compact&&!canvas.parentElement.hasAttribute("data-compact")){
        canvas.parentElement.setAttribute("data-compact","")
        if(Math.round(canvas.getBoundingClientRect().height)!==Math.round(rect.height)){
          // Layout the smaller surface before displaying the first frame.
          painting=false
          return draw(15)
        }
      }
      canvas.style.cursor=["","col-resize","row-resize","move","crosshair","pointer","text"][f.cursor]||""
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
        canvas.toggleAttribute("data-drag",f.controls.some(c=>c.role===3&&(c.flags&40)===32&&c.name===" ")||
          f.controls.some(c=>c.role===8)&&!f.controls.some(c=>c.role===5))
        for(const key of ["tabindex","role","aria-label","aria-pressed","aria-keyshortcuts"])canvas.removeAttribute(key)
        canvas.setAttribute("aria-hidden","true")
        // The following compatibility mousedown would immediately blur a
        // transparent keyboard handle which requested focus on this press.
        if(kind===11&&event?.cancelable&&f.controls.some(c=>c.role===3&&(c.flags&109)===36&&c.name===" "))
          event.preventDefault()
        update(f.controls)
        services.update(f.controls)
      }else{
        canvas.setAttribute("aria-pressed",String(f.state===1))
        canvas.setAttribute("aria-label","晨光模式，当前为"+(f.state?"晨光":"暮色")+"海湾")
      }
      if(f.developerTools){
        developerTools??=createDeveloperTools(canvas,(kind,x,y)=>draw(kind,null,{x,y}),
          ({wheel,...fields})=>render({...config,...fields,flags:(config.flags&~64)|wheelFlags(wheel),
            debugSample:developerTools.sample()}),createControls)
        developerTools?.frame(f,width,height,finish-submit,kind)
      }
      schedule(f.animated,f.inputClock)
      canvas.dispatchEvent(new CustomEvent("jalium-frame",{detail:{state:f.state,bytes:f.bytes,damage,
        animated:f.animated,kind,flags,scale,elapsed:kind===17?fields.x:0,sourceTime:event?.timeStamp,surfaceBytes:f.surfaceBytes,
        layout:f.layout,raster:f.raster,transfer:submit-copy,submit:finish-submit}}))
      return kind===10?f.exitTab:f.block
    }catch(e){stop();services.close();fail(e)}finally{painting=false}
  }
  let resized=false
  function redraw(layout=false){
    if(asleep||closed||document.hidden)return
    if(layout===true)resized=true
    if(!frame)frame=requestAnimationFrame(()=>{
      const resize=semantic&&resized
      frame=0;resized=false
      draw(resize?15:1)
    })
  }
  // PointerEvent.detail is normally zero on pointerdown. Use the same
  // fallback distance and interval as the grid when the platform supplies
  // no count. Do not delay a drag while waiting for a possible second tap.
  let lastPress
  function nextPress(e){
    const previous=lastPress
    const {timeStamp:time,clientX:x,clientY:y,pointerType:type}=e
    const near=previous&&previous.type===type&&time>=previous.time&&time-previous.time<=440&&
      Math.abs(x-previous.x)<=5&&Math.abs(y-previous.y)<=5
    const count=e.detail>0?(e.detail-1)%3:near?(previous.count+1)%3:0
    lastPress={type,x,y,time,count}
    return count
  }
  canvas.addEventListener("contextmenu",e=>{
    lastPress=null
    for(const el of document.querySelectorAll("#controls button:is([data-sheet],[data-swipe]):enabled")){
      const b=el.getBoundingClientRect()
      if(e.clientX<b.left||e.clientX>=b.right||e.clientY<b.top||e.clientY>=b.bottom)continue
      e.preventDefault()
      el.focus({preventScroll:true})
      draw(12,e,{secondary:true})
      return
    }
  })
  canvas.addEventListener("pointerdown",e=>{
    if(!e.isPrimary||e.button!==0||pointer!==null)return
    if(semantic){pointer=e.pointerId;canvas.setPointerCapture(pointer);draw(11,e);return}
    canvas.focus({preventScroll:true});keyboard=false;redraw()
  })
  // Coalesce passive motion without capturing a native button or dispatching
  // a second action. Only the scene consumes these redraw samples.
  let pointer=null,buttonPointer=null,hoverFrame=0,hoverEvent
  function contact(phase,e){
    if(hoverFrame)cancelAnimationFrame(hoverFrame)
    hoverFrame=0
    if(semantic)draw(1,e,{contact:phase})
  }
  const surface=canvas.parentElement
  surface.addEventListener("pointermove",e=>{
    if(!semantic||!e.isPrimary||pointer!==null||e.pointerType==="touch"&&buttonPointer===null)return
    hoverEvent=e
    if(!hoverFrame)hoverFrame=requestAnimationFrame(()=>contact(1,hoverEvent))
  })
  surface.addEventListener("pointerleave",e=>{
    if(e.isPrimary&&pointer===null)contact(4)
  })
  surface.addEventListener("pointerdown",e=>{
    if(e.target!==canvas||!e.isPrimary||e.button!==0)lastPress=null
    if(!e.isPrimary||e.button!==0)return
    // A drag handle is focused programmatically after a canvas press.
    // Browsers can keep :focus-visible true for that whole pointer drag.
    if(semantic)keyboard=false
    if(hoverFrame){cancelAnimationFrame(hoverFrame);hoverFrame=0}
    if(e.target.closest("#controls button:enabled")){
      buttonPointer=e.pointerId
      contact(2,e)
    }
  },true)
  window.addEventListener("pointerup",e=>{
    if(buttonPointer===e.pointerId){
      buttonPointer=null
      contact(3,e)
      if(e.pointerType==="touch")contact(4)
    }else if(e.pointerType==="touch"&&pointer===null)contact(4)
  })
  function leave(){
    lastPress=null
    buttonPointer=null
    contact(5)
  }
  window.addEventListener("pointercancel",e=>{if(buttonPointer===e.pointerId)leave()})
  window.addEventListener("blur",leave)
  const cancel=()=>{if(pointer!==null){const id=pointer;pointer=null;if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);draw(13)}}
  window.addEventListener("blur",cancel)
  canvas.addEventListener("lostpointercapture",e=>{
    if(pointer===e.pointerId){pointer=null;lastPress=null;draw(13,e)}
  })
  canvas.addEventListener("pointermove",e=>{
    if(pointer!==e.pointerId||!canvas.hasPointerCapture(pointer))return
    if(lastPress&&(Math.abs(e.clientX-lastPress.x)>5||Math.abs(e.clientY-lastPress.y)>5))lastPress=null
    draw(16,e)
  })
  canvas.addEventListener("pointerup",e=>{if(pointer===e.pointerId){pointer=null;draw(12,e)}})
  canvas.addEventListener("pointercancel",e=>{if(pointer===e.pointerId){pointer=null;lastPress=null;draw(13,e)}})
  // Include the semantic overlay. Buttons and inputs sit above the canvas.
  let wheelX=0,wheelY=0
  canvas.parentElement.addEventListener("wheel",e=>{
    if(!semantic||!config||e.metaKey)return
    if(e.ctrlKey){
      const focused=document.activeElement
      if(focused?.getAttribute('role')!=='spinbutton'||e.target!==focused||focused.readOnly)return
      if(e.cancelable)e.preventDefault()
    }
    const unit=e.deltaMode===1?16:e.deltaMode===2?config.height:1
    const horizontal=e.shiftKey&&!e.deltaX
    wheelX+=(horizontal?e.deltaY:e.deltaX)*unit
    wheelY+=(horizontal?0:e.deltaY)*unit
    const x=Math.trunc(wheelX),y=Math.trunc(wheelY)
    wheelX-=x;wheelY-=y
    if(x||y)draw(14,e,{x,y})
  },{passive:false})
  document.addEventListener("keydown",e=>{
    if(!semantic||e.isComposing)return
    keyboard=true
    const sheet=e.target.matches("button[data-sheet]")
    const cell=e.target.matches('input')&&e.target.parentElement?.getAttribute("role")==="grid"
    const mods=+e.shiftKey|e.ctrlKey<<1|e.altKey<<2|e.metaKey<<3
    if(e.target.matches("button[data-swipe]")&&(e.key==="ContextMenu"||e.shiftKey&&e.key==="F10")){
      e.preventDefault()
      draw(10,null,{x:e.key==="ContextMenu"?93:121,y:mods})
      return
    }
    if(sheet||cell&&e.key==="Tab"){
      if((e.ctrlKey||e.metaKey)&&["x","c","v"].includes(e.key.toLowerCase()))return
      if(e.key==="Tab"&&!e.altKey&&!e.ctrlKey&&!e.metaKey){
        if(!draw(10,null,{x:9,y:mods}))e.preventDefault()
        return
      }
      if(sheet&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&Array.from(e.key).length===1&&e.key!==" "){
        e.preventDefault()
        draw(7,null,{x:Number(e.target.dataset.sheet),text:e.key})
        return
      }
      if(sheet&&(["Enter"," ","F2","Home","End","PageUp","PageDown","Delete","Escape","ContextMenu"].includes(e.key)||
          e.key.startsWith("Arrow")||e.shiftKey&&e.key==="F10"||
          (e.ctrlKey||e.metaKey)&&"afhzy".includes(e.key.toLowerCase()))){
        e.preventDefault()
        draw(10,null,{x:e.key==="ContextMenu"?93:e.keyCode,y:mods})
        return
      }
    }
    if(e.key==="Tab"){
      const dialog=document.querySelector('#controls [role="dialog"][aria-modal="true"]:not([hidden])')
      if(!dialog)return
      const items=Array.from(dialog.querySelectorAll("button:enabled,input:enabled")).filter(el=>el.getClientRects().length)
      e.preventDefault()
      const i=items.indexOf(document.activeElement)
      if(items.length)items[(i<0?(e.shiftKey?items.length-1:0):(i+(e.shiftKey?-1:1)+items.length)%items.length)].focus({preventScroll:true})
      return
    }
    const numeric=e.target.inputMode==="decimal"||e.target.inputMode==="numeric"
    const picker=cell&&e.target.getAttribute("aria-haspopup")==="dialog"
    const navigate=picker&&["Home","End","ArrowLeft","ArrowRight"].includes(e.key)&&!mods||
      (e.target.getAttribute("role")==="combobox"||numeric)&&
      ["ArrowUp","ArrowDown","PageUp","PageDown"].includes(e.key)||
      numeric&&(e.ctrlKey||e.metaKey)&&["Home","End"].includes(e.key)
    if(e.target.tagName==="INPUT"&&!navigate&&!["Escape","Enter"].includes(e.key))return
    // A focused plot uses these keys for zoom and reset. Leave text,
    // spreadsheet edits, IME and browser zoom shortcuts on their own paths.
    if(e.target.matches("button[data-handle]")&&!(mods&14)){
      // Enter activates the same native button as Space. Forwarding
      // keydown as well would select and immediately deselect the point.
      if(e.key==="Enter")return
      const key=e.key==="+"||e.key==="="?187:e.key==="-"?189:e.key==="0"?48:0
      if(key){
        e.preventDefault()
        draw(10,null,{x:key,y:mods})
        return
      }
    }
    if(e.key.length===1&&!(e.metaKey||e.ctrlKey))return
    // An input can move focus to a button during dispatch. The same Enter
    // must not activate that newly focused button a second time.
    const list=e.target.closest('[role="listbox"][aria-multiselectable="true"]')
    if(navigate||e.key==="Enter"&&e.target.tagName==="INPUT"||
       (e.key.startsWith("Arrow")||["Home","End","PageUp","PageDown"].includes(e.key))&&e.target.tagName==="BUTTON"||
       list&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="a")e.preventDefault()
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
  // A monitor change can alter the device pixel ratio without changing
  // the CSS viewport. Watch the current density and replace its query once.
  let density
  function watchDensity(){
    density?.removeEventListener("change",densityChanged)
    density=matchMedia("(resolution: "+devicePixelRatio+"dppx)")
    density.addEventListener("change",densityChanged)
  }
  function densityChanged(){
    watchDensity()
    refresh=true
    redraw()
  }
  const resize=()=>{lastPress=null;redraw(true)}
  // The initial ResizeObserver notification can arrive after pointerdown.
  // An unchanged canvas must not cancel a grab as if it had been resized.
  let observed
  const observer=new ResizeObserver(([{contentRect}])=>{
    const previous=observed||view
    observed=contentRect
    if(!previous||previous.width!==contentRect.width||previous.height!==contentRect.height)resize()
  })
  for(const m of media)m.addEventListener("change",redraw)
  watchDensity()
  observer.observe(canvas)
  window.addEventListener("resize",resize)
  function suspend(){
    if(asleep||closed)return
    if(hoverFrame)cancelAnimationFrame(hoverFrame)
    lastPress=null;buttonPointer=null;hoverFrame=0
    stop()
    if(frame)cancelAnimationFrame(frame)
    frame=0;resized=false;asleep=true
    services.suspend()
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
      pending.length=0
      clearTimeout(notification)
      observer.disconnect()
      density.removeEventListener("change",densityChanged)
      for(const m of media)m.removeEventListener("change",redraw)
      window.removeEventListener("resize",resize)
      developerTools?.close()
      services.close()
      if(config&&!canvas.hidden)render({...config,kind:4})
    }
  })
  draw()
}catch(error){fail(error)}
