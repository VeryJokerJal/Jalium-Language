// A popup and a click-through surface share the application's JAL instance.
// Only Std.UI.View produces the widget tree and JUI1 drawing commands.
export function createDeveloperTools(canvas,dispatch,render,bindControls){
  const layer=canvas.parentElement
  const listeners=new AbortController()
  let mode=0,width,height,timer,last=0,layout=0,renderUs=0,submit=0
  let times=[],panel,hud,closed=false,painting=false
  const us=ms=>Math.min(65535,Math.round(1000*ms))
  const listen=(name,fn)=>window.addEventListener(name,fn,{capture:true,signal:listeners.signal})
  function surface(root,view){
    const doc=root.ownerDocument
    const target=doc.createElement("canvas"),nodes=doc.createElement("div")
    target.setAttribute("aria-hidden","true")
    nodes.id="controls"
    root.append(target,nodes)
    // The HUD's rounded edge, including coverage, comes from the JAL frame.
    const ctx=target.getContext("2d",{alpha:view===32})
    const update=bindControls(nodes,(kind,x,y,text)=>{if(!painting&&(kind===6||kind===7))interact(kind,x,y,text)})
    return (w,h,kind=1,x=0,y=0,text="",wheel)=>{
      const scale=Math.min(doc.defaultView.devicePixelRatio,8,8192/w,8192/h,Math.sqrt(16769024/(w*h)))
      const frame=render({debugView:view,width:w,height:h,scale,kind,x,y,text,wheel})
      if(target.width!==frame.width)target.width=frame.width
      if(target.height!==frame.height)target.height=frame.height
      ctx.putImageData(new ImageData(frame.pixels,frame.width,frame.height),0,0)
      update(frame.controls)
      if(view===16){
        // The visible tree provides one Tab stop. The arrow keys traverse
        // nodes, including those beyond the current virtualized region.
        const current=frame.controls.find(c=>c.parent===62008&&(c.flags&2))?.id??
          frame.controls.find(c=>c.parent===62008)?.id
        for(const c of frame.controls){
          if(c.parent===62008||c.role===3&&c.id>=62200&&c.id<62300){
            const el=doc.getElementById("jal-"+c.id)
            const tab=c.id===current?0:-1
            if(el.tabIndex!==tab)el.tabIndex=tab
          }
        }
        const handle=frame.controls.find(c=>c.id===62020)
        target.style.cursor=handle&&x>=handle.x&&x<handle.x+handle.w&&y>=handle.y?"col-resize":""
      }
      return frame
    }
  }
  function makeHud(){
    const host=document.createElement("div")
    host.id="jalium-hud"
    Object.assign(host.style,{position:"absolute",pointerEvents:"none",top:"4px",left:"4px",
      height:"118px",overflow:"hidden",zIndex:10,userSelect:"none"})
    const root=host.attachShadow({mode:"open"})
    root.append(document.querySelector("style").cloneNode(true))
    layer.append(host)
    const draw=surface(root,32)
    return {host,paint(){
      const w=Math.min(width-8,404)
      host.style.width=w+"px"
      draw(w,118)
    }}
  }
  function dismiss(){
    const old=panel
    panel=null
    if(old&&!old.win.closed){
      if(old.tick)old.win.cancelAnimationFrame(old.tick)
      old.win.close()
    }
  }
  function openPanel(){
    if(panel&&!panel.win.closed)return true
    const win=window.open("","_blank","popup,width=1080,height=760,resizable=yes,scrollbars=yes")
    const notice=layer.querySelector(".notice")
    if(!win){
      notice.textContent="请允许此页面打开调试窗口，再按 F12。"
      return false
    }
    notice.textContent=""
    const doc=win.document
    doc.documentElement.lang="zh-CN"
    doc.head.append(document.querySelector("style").cloneNode(true))
    const root=doc.createElement("main")
    root.setAttribute("data-compact","")
    root.style.minWidth="420px"
    doc.body.replaceChildren(root)
    const draw=surface(root,16)
    root.append(notice.cloneNode(false))
    const point=e=>{
      const b=root.getBoundingClientRect()
      return [Math.max(0,Math.round(e.clientX-b.left)),Math.max(0,Math.round(e.clientY-b.top))]
    }
    panel={win,tick:0,last:0,paint:(...input)=>draw(Math.min(4096,Math.max(420,root.clientWidth)),
      Math.min(4096,Math.max(306,root.clientHeight)),...input)}
    win.addEventListener("keydown",e=>{
      if(shortcut(e)||e.isComposing)return
      if(e.target.tagName==="INPUT"&&e.key!=="ArrowDown"&&e.key!=="ArrowUp")return
      if(["PageUp","PageDown","Home","End","ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)){
        e.preventDefault()
        interact(10,e.keyCode,e.target.id==="jal-62020"?62020:0)
      }
    })
    let wheelY=0
    win.addEventListener("wheel",e=>{
      if(e.ctrlKey||e.metaKey||!e.deltaY)return
      e.preventDefault()
      wheelY+=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?win.innerHeight:1)
      const delta=Math.trunc(wheelY)
      wheelY-=delta
      if(delta)interact(14,point(e)[0],delta,"",e)
    },{passive:false})
    win.addEventListener("resize",()=>interact(1))
    root.addEventListener("pointermove",e=>interact(16,...point(e)))
    root.addEventListener("pointerdown",e=>{
      if(e.button!==0)return
      if(!e.target.closest("button,input"))root.setPointerCapture(e.pointerId)
      interact(11,...point(e))
    })
    root.addEventListener("pointerup",e=>{if(e.button===0)interact(12,...point(e))})
    root.addEventListener("pointerleave",e=>{if(!root.hasPointerCapture(e.pointerId))interact(13)})
    root.addEventListener("pointercancel",()=>interact(13))
    win.addEventListener("blur",()=>interact(13))
    win.addEventListener("pagehide",()=>{
      if(panel?.win!==win)return
      panel=null
      if(!closed&&(mode&2))dispatch(10,123,0)
    })
    return true
  }
  function interact(kind,x=0,y=0,text="",wheel){
    if(closed||painting||!panel||panel.win.closed||!(mode&2))return
    painting=true
    const before=mode
    let frame
    try{frame=panel.paint(kind,x,y,text,wheel)}finally{painting=false}
    mode=frame.debugMode
    if(!(mode&2))dismiss()
    else if(frame.animated&&!panel.tick){
      // The popup has its own clock. Advancing the inspected app would
      // change its layout and its input history during a tree scroll.
      const view=panel
      if(kind!==17)view.last=view.win.performance.now()
      view.tick=view.win.requestAnimationFrame(now=>{
        view.tick=0
        if(panel!==view||closed||view.win.closed)return
        const elapsed=Math.max(0,Math.floor(now-view.last))
        view.last+=elapsed
        interact(17,elapsed)
      })
    }else if(!frame.animated&&panel.tick){
      panel.win.cancelAnimationFrame(panel.tick)
      panel.tick=0
    }
    if((mode&8)&&!(before&8))window.focus()
    if(before!==mode||kind===6||kind===7||kind===10||kind===12)dispatch(1,0,0)
    else if(frame.redrawTarget){
      // A new application frame can change the row under a stationary
      // pointer. Finish submitting it before requesting the new overlay.
      if(kind===1)queueMicrotask(()=>{if(!closed&&panel&&(mode&2))dispatch(1,0,0)})
      else dispatch(1,0,0)
    }
  }
  function shortcut(e){
    if(e.isComposing||e.altKey||e.metaKey)return false
    const pick=e.ctrlKey&&e.shiftKey&&e.key.toLowerCase()==="c"
    if(!pick&&(e.ctrlKey||e.shiftKey||!(e.key==="F12"||e.key==="F3"||((mode&10)&&e.key==="Escape"))))return false
    e.preventDefault()
    e.stopImmediatePropagation()
    if(!e.repeat){
      if((pick||e.key==="F12")&&!(mode&2)&&!openPanel())return true
      dispatch(10,pick?67:e.key==="F3"?114:e.key==="F12"?123:27,pick?3:0)
    }
    return true
  }
  listen("keydown",shortcut)
  for(const name of ["pointerdown","pointerup","pointermove","click"]){
    listen(name,e=>{
      if(!(mode&8)||!layer.contains(e.target))return
      e.preventDefault()
      e.stopImmediatePropagation()
      if(name==="click"||name==="pointermove"){
        const b=canvas.getBoundingClientRect()
        dispatch(name==="click"?12:16,Math.max(0,(e.clientX-b.left)*width/b.width),Math.max(0,(e.clientY-b.top)*height/b.height))
      }
    })
  }
  return {
    sample(){
      const now=performance.now()
      times=times.filter(t=>now-t<1000)
      return [(times.length<<16)|layout,(submit<<16)|renderUs,Math.round(now)]
    },
    frame(f,w,h,present,kind){
      width=w;height=h
      const prev=mode
      mode=f.debugMode
      layer.toggleAttribute("data-inspecting",!!(mode&8))
      if((prev^mode)&4){
        clearInterval(timer)
        times=[]
        if(mode&4)timer=setInterval(()=>{
          if(!document.hidden&&performance.now()-last>=1000)hud?.paint()
        },500)
      }
      last=performance.now()
      if((mode&4)&&kind!==1)times.push(last)
      layout=us(f.layout);renderUs=us(f.raster);submit=us(present)
      if(mode&4){hud??=makeHud();hud.paint()}
      else if(hud){hud.host.remove();hud=null}
      if(!(mode&2)){dismiss();return}
      if(!panel||panel.win.closed){
        queueMicrotask(()=>{if(!closed&&mode&2)dispatch(10,123,0)})
        return
      }
      if(!(mode&8)||!(prev&8))interact(1)
      if((mode&8)&&!(prev&8))window.focus()
      if(!(mode&8)&&(prev&8))panel.win.focus()
    },
    close(){
      closed=true
      clearInterval(timer)
      listeners.abort()
      dismiss()
      hud?.host.remove()
      layer.removeAttribute("data-inspecting")
    }
  }
}
