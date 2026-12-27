// Keep the same DOM focus target and IME session across frame changes.
// The application owns values and geometry. Native text controls own the
// marked range, glyph shaping, clipboard, undo stack and candidate window.
export function createControls(layer,dispatch,documentAction){
  const document=layer.ownerDocument
  const items=new Map(), encoder=new TextEncoder()
  const roles=["","group","","","switch","","","status","img","tab","option","treeitem","menuitem","dialog"]
  const hexByte=c=>c.role===10&&/^JAL:hex(?:[0-9A-F]{8})?$/.test(c.value)
  const tag=role=>role===5?"input":role===6?"h1":role===3||role===4||role>=14&&role<=23||role>=9&&role<=12?"button":"div"
  const set=(el,k,v)=>{
    const value=v==null?null:String(v)
    if(el.getAttribute(k)===value)return
    if(value===null)el.removeAttribute(k)
    else el.setAttribute(k,value)
  }
  function captionPaint(c,inset){
    // The brush lives in screen space. Undo the label's own translation,
    // padding and non-uniform scale before clipping it to the shaped text.
    const {x,y,ux,uy,front,colors,band}=c.wave
    const p=c.captionOffset,k=c.captionScale
    const sx=k?(k&65535)/1000:1,sy=k?(k>>>16)/1000:1
    const dx=k?((p&65535)-8000)/1000:0,dy=k?((p>>>16)-8000)/1000:0
    const l=c.x+inset+dx+(c.w-inset)*(1-sx)/2,t=c.y+dy+c.h*(1-sy)/2
    const stops=[0,band&255,band>>>8,104].map((d,i)=>
      "#"+(colors[i]&0xffffff).toString(16).padStart(6,"0")+" "+(front-64+d)*100/104+"%")
    return "radial-gradient(ellipse "+104*ux/sx+"px "+104*uy/sy+"px at "+
      (x-l)/sx+"px "+(y-t)/sy+"px,"+stops.join(",")+")"
  }
  // Keep a single selectable label. Colour metadata never becomes markup.
  function paintCode(el,c){
    const v=c.value
    if(c.role!==2||!(c.flags&128)||!/^JAL1[A-F0-9]{96}[A-P]+$/.test(v))return false
    const fragment=document.createDocumentFragment()
    let pos=100,last=-1,run=""
    function append(){
      const span=document.createElement("span")
      span.style.color="#"+v.slice(4+6*last,10+6*last)
      span.textContent=run
      fragment.append(span)
    }
    for(const ch of c.name){
      const cp=ch.codePointAt(0),n=cp<128?1:cp<2048?2:cp<65536?3:4
      if(pos+n>v.length)return false
      for(let i=1;i<n;i++)if(v[pos+i]!==v[pos])return false
      const style=v.charCodeAt(pos)-65
      if(last!==style){
        if(run)append()
        last=style
        run=""
      }
      run+=ch
      pos+=n
    }
    if(pos!==v.length)return false
    if(run)append()
    el.replaceChildren(fragment)
    return true
  }
  // Some text services report a caret inside a newly committed emoji.
  // Only the unmodified suffix of the previous bullet mask is a tail.
  function maskedTail(el,previous){
    const text=el.value
    const limit=Math.min(previous?.length??0,text.length-el.selectionEnd)
    let n=0
    while(n<limit&&text[text.length-1-n]==="•")n++
    return n
  }
  function create(c){
    const el=document.createElement(tag(c.role))
    const entry={el,role:c.role,composing:false,sent:null}
    if(roles[c.role])el.setAttribute("role",roles[c.role])
    el.id="jal-"+c.id
    if(el.tagName==="BUTTON"){
      el.type="button"
      // Browsers can suppress the compatibility click immediately after a
      // canvas drag. Commit a stationary single tap once, on release. Leave
      // document grants to the trusted click and never intercept scrolling.
      if(c.role<14){
        let tap=null
        el.addEventListener("touchstart",e=>{
          tap=e.touches.length===1?e.touches[0]:null
        },{passive:true})
        el.addEventListener("touchmove",e=>{
          const p=e.touches[0]
          if(tap&&(e.touches.length!==1||p.identifier!==tap.identifier||
            Math.hypot(p.clientX-tap.clientX,p.clientY-tap.clientY)>10))tap=null
        },{passive:true})
        el.addEventListener("touchcancel",()=>{tap=null})
        el.addEventListener("touchend",e=>{
          const start=tap,end=e.changedTouches[0]
          tap=null
          if(!start||!end||e.touches.length||!e.cancelable||el.disabled||
             start.identifier!==end.identifier||Math.hypot(start.clientX-end.clientX,start.clientY-end.clientY)>10||
             !el.contains(document.elementFromPoint(end.clientX,end.clientY)))return
          e.preventDefault()
          el.focus({preventScroll:true})
          el.click()
        },{passive:false})
      }
      el.addEventListener("click",e=>{
        if(c.role<14)dispatch(6,c.id,+e.shiftKey|e.ctrlKey<<1|e.altKey<<2|e.metaKey<<3)
        else if(e.isTrusted&&documentAction)documentAction(entry.node)
      })
    }
    if(c.role===5){
      el.type="text"
      el.name=el.id
      el.dir="auto"
      el.autocomplete="off"
      el.spellcheck=false
      function commit(){
        if(entry.composing||el.value===entry.sent)return
        if(el.value.includes("\0")||encoder.encode(el.value).length>4096){
          el.value=entry.sent
          layer.parentNode.querySelector("[role=status].notice").textContent="文本过长，已保留上次输入。"
          return
        }
        layer.parentNode.querySelector("[role=status].notice").textContent=""
        const secret=el.type==="password"
        if(!secret)entry.sent=el.value
        dispatch(7,c.id,secret?maskedTail(el,entry.sent)+1:0,el.value)
      }
      // A short first click may select a numeric draft. A drag, touch
      // selection or subsequent click keeps the platform's caret behavior.
      let first=null
      el.addEventListener("pointerdown",e=>{
        first=e.button===0&&(entry.node.flags&34)===34&&el.ownerDocument.activeElement!==el?
          {x:e.clientX,y:e.clientY}:null
      })
      el.addEventListener("pointermove",e=>{
        if(first&&Math.hypot(first.x-e.clientX,first.y-e.clientY)>4)first=null
      })
      el.addEventListener("pointercancel",()=>{first=null})
      el.addEventListener("pointerup",()=>{
        if(first&&!entry.composing&&el.ownerDocument.activeElement===el)el.select()
        first=null
      })
      el.addEventListener("dblclick",()=>{if(entry.node.flags&2&&!entry.composing)el.select()})
      el.addEventListener("compositionstart",()=>{entry.composing=true})
      el.addEventListener("compositionend",()=>{entry.composing=false;commit()})
      el.addEventListener("input",e=>{if(!e.isComposing)commit()})
    }
    if(el.matches("button,input")){
      el.addEventListener("focus",()=>{
        dispatch(8,c.id)
        if(c.role===5&&(entry.node.flags&34)===34&&!entry.composing)el.select()
        // Below the minimum scene size the document scrolls. The browser
        // may reveal only the caret, leaving the field or focus ring cut off.
        const win=el.ownerDocument.defaultView
        if(!win||win.innerHeight>=480&&win.innerWidth>=280)return
        win.requestAnimationFrame(()=>{
          if(el.ownerDocument.activeElement!==el)return
          const b=el.getBoundingClientRect()
          if(b.top<0||b.bottom>win.innerHeight||b.left<0||b.right>win.innerWidth)
            el.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"})
        })
      })
      el.addEventListener("blur",()=>dispatch(9,c.id))
    }
    items.set(c.id,entry)
    return entry
  }
  const order=new Map(),live=new Set()
  const lists=new Set(),trees=new Set(),dialogs=new Set(),active=new Map(),errors=new Map()
  return function update(nodes){
    order.clear();live.clear();lists.clear();trees.clear();dialogs.clear();active.clear();errors.clear()
    for(const c of nodes){
      live.add(c.id)
      if(c.role===1&&(c.flags&56)===32&&!(c.flags&64))lists.add(c.id)
      if(c.role===1&&(c.flags&56)===24&&!(c.flags&64))trees.add(c.id)
      if(c.role===13&&!(c.flags&64))dialogs.add(c.id)
      if(c.role===7&&(c.flags&192)===128&&/^\d{5}$/.test(c.value))errors.set(Number(c.value),c.id)
      if(c.role===10&&(c.flags&128)&&!(c.flags&65))active.set(c.parent,c.id)
    }
    for(const [key,{el}] of items)if(!live.has(key)){items.delete(key);el.remove()}
    let focus,titled=false
    for(const c of nodes){
      if(!titled&&!c.parent&&c.role===1&&layer.getRootNode()===document){
        if(document.title!==c.name)document.title=c.name
        titled=true
      }
      let entry=items.get(c.id)
      if(entry&&entry.role!==c.role){entry.el.remove();entry=null}
      entry??=create(c)
      const {el}=entry,parent=items.get(c.parent)
      const container=parent?.el??layer
      const index=order.get(container)??0
      if(container.children[index]!==el)container.insertBefore(el,container.children[index]??null)
      order.set(container,index+1)
      // Frame ticks often move only the glass. Keep stable native controls
      // untouched, including keyboard focus, selection and active composition.
      // These relationships can change while the control itself is stable.
      if(c.role===3||c.role===5){
        const error=errors.get(c.id)
        if(entry.error!==error){
          entry.error=error
          set(el,"aria-invalid",error?"true":null)
          set(el,"aria-errormessage",error?"jal-"+error:null)
        }
      }
      if(c.role===3){
        // A controlled viewport may be detached while its rail is unchanged.
        if(entry.scrollOwner!==undefined){
          const owner=live.has(entry.scrollOwner)?entry.scrollOwner:0
          if(entry.linkedOwner!==owner){
            entry.linkedOwner=owner
            set(el,"aria-controls",owner?"jal-"+owner:layer.id||null)
          }
        }
        const combo=(c.flags&170)===34,hierarchy=!!(c.flags&16)
        const popup=combo?(hierarchy?"tree":"listbox"):null
        const shown=combo&&(hierarchy?trees:lists).has(c.id+1)
        const expanded=combo?shown:undefined
        if(entry.expanded!==expanded||entry.popup!==popup){
          entry.expanded=expanded
          entry.popup=popup
          set(el,"aria-haspopup",popup)
          set(el,"aria-expanded",expanded)
          set(el,"aria-controls",shown?"jal-"+(c.id+1):null)
        }
      }
      const old=entry.node
      if(old&&c.role!==5&&entry.owner===container&&entry.ox===parent?.x&&entry.oy===parent?.y&&entry.parentFlags===parent?.node.flags&&
        (old===c||old.x===c.x&&old.y===c.y&&old.w===c.w&&old.h===c.h&&old.flags===c.flags&&
        old.clipPath===c.clipPath&&old.blocked===c.blocked&&old.captionOffset===c.captionOffset&&old.captionScale===c.captionScale&&
        old.wave===c.wave&&old.size===c.size&&old.ink===c.ink&&old.name===c.name&&old.value===c.value))continue
      entry.parentFlags=parent?.node.flags
      entry.node=c;entry.owner=container;entry.ox=parent?.x;entry.oy=parent?.y
      entry.x=c.x;entry.y=c.y
      const hex=hexByte(c)
      const hexText=hex||parent?.node.value==="JAL:hex"&&c.role===2
      if(c.role===10&&(hex||old&&hexByte(old))){
        el.tabIndex=hex&&active.has(c.parent)&&!(c.flags&128)?-1:0
        set(el,"aria-description",hex&&(c.flags&16)?"已添加书签":null)
      }
      const fg="#"+(c.ink&0xffffff).toString(16).padStart(6,"0")
      Object.assign(el.style,{left:(c.x-(parent?.x??0))+"px",top:(c.y-(parent?.y??0))+"px",
        width:c.w+"px",height:c.h+"px",paddingLeft:c.role===11&&(c.flags&128)?"22px":c.role===10&&(c.flags&32)?"12px":c.role===3&&(c.flags&32)&&((c.flags&8)||c.name!==" ")?(c.flags&8?"26px":"42px"):"",fontSize:c.size+"px",color:fg,
        fontFamily:hexText?'"Source Code Pro",Consolas,ui-monospace,monospace':
          c.role===2&&(c.flags&128)?'"Cascadia Mono",Consolas,ui-monospace,monospace':"inherit",
        letterSpacing:hexText?"calc(0.6em - 1ch)":"",
        textAlign:c.flags&8?"center":"start",fontWeight:c.flags&16?650:400,fontStyle:c.role===2&&(c.flags&32)?"italic":"normal"})
      if(old?.clipPath!==c.clipPath)el.style.clipPath=c.clipPath||""
      if(old?.blocked!==c.blocked)el.inert=!!c.blocked
      el.hidden=!!(c.flags&64)
      if("disabled" in el)el.disabled=!!(c.flags&1)||!!c.blocked
      if(c.role===1)set(el,"role",(c.flags&56)===40?"menu":c.flags&32?"listbox":(c.flags&24)===24?"tree":c.flags&16?"grid":c.flags&2?"row":c.flags&8?"tablist":"group")
      if(c.role===1)set(el,"aria-multiselectable",(c.flags&58)===34||(c.flags&58)===18?"true":null)
      if(c.role===2){
        const info=/^JAL:cell[A-M][A-P][A-P][A-D]$/.test(c.value)
        const type=info?c.value.charCodeAt(8)-65:3,align=info?c.value.charCodeAt(9)-65:0
        const state=info?c.value.charCodeAt(10)-65:0,sort=info?c.value.charCodeAt(11)-65:0
        const semantic=info&&(type&3)!==3
        if(info&&type>=8)el.style.color="transparent"
        set(el,"data-symbol",info&&type>=8?"":null)
        set(el,"role",semantic?["gridcell","columnheader","rowheader"][type&3]:null)
        set(el,"aria-sort",semantic&&(type&3)===1&&sort?(sort===1?"ascending":"descending"):null)
        set(el,"aria-selected",semantic&&(type&3)!==1?!!(state&1):null)
        set(el,"aria-current",semantic&&(state&2)?"true":null)
        set(el,"aria-invalid",semantic&&(state&4)?"true":null)
        set(el,"aria-readonly",semantic&&(state&8)?"true":null)
        el.style.whiteSpace=type&4?"pre-wrap":info?"pre":""
        el.style.overflowWrap=type&4?"anywhere":""
        el.style.alignContent=info?["start","center","end"][align>>2]||"center":""
        if((align&3)===2)el.style.textAlign="end"
        el.style.overflow=info?"hidden":""
      }
      const grid=parent?.el.getAttribute("role")==="row",heading=grid&&(parent.node.flags&8)
      if(c.role===3||c.role===10){
        set(el,"role",heading?"columnheader":grid?"gridcell":parent?.el.getAttribute("role")==="tree"?"treeitem":roles[c.role]||null)
        set(el,"aria-sort",heading&&(c.flags&2)?(c.flags&128?"descending":"ascending"):null)
      }
      if(c.role===5){
        const secret=!!(c.flags&128),numeric=!!(c.flags&2)
        const suggest=!numeric&&!!(c.flags&32),list=suggest&&lists.has(c.id+1)
        const picker=suggest&&parent?.el.getAttribute("role")==="grid"&&dialogs.has(c.id+1)
        if(!entry.composing&&el.type!==(secret?"password":"text"))el.type=secret?"password":"text"
        const field=c.field
        el.toggleAttribute("data-field",!!field)
        if(field){
          const color=ink=>"#"+(ink&0xffffff).toString(16).padStart(6,"0")
          const h=field.horizontal,v=field.vertical
          el.style.padding=[v&65535,h>>>16,v>>>16,h&65535].map(n=>n+"px").join(" ")
          if(field.options&512)el.style.fontFamily='"Cascadia Mono",Consolas,ui-monospace,monospace'
          el.style.caretColor=color(field.caret)
          el.style.setProperty("--jal-hint",color(field.hintInk))
          el.style.setProperty("--jal-selection",color(field.selection))
          if(el.placeholder!==field.hint)el.placeholder=field.hint
        }else if(old?.field){
          el.style.padding=""
          el.style.caretColor=""
          el.style.removeProperty("--jal-hint")
          el.style.removeProperty("--jal-selection")
          el.removeAttribute("placeholder")
        }
        if(!old||old.flags!==c.flags||old.field?.options!==field?.options){
          el.inputMode=numeric?"decimal":"text"
          el.readOnly=!!(field?.options&256)||numeric&&!!(c.flags&16)
          el.autocomplete=secret?"new-password":"off"
        }
        const meta=numeric&&parent?.node.value?.startsWith("JAL:number\t")?parent.node.value.split("\t"):null
        set(el,"role",suggest?"combobox":meta?"spinbutton":null)
        set(el,"aria-valuemin",meta?.[1]||null)
        set(el,"aria-valuemax",meta?.[2]||null)
        set(el,"aria-valuenow",meta?.[3]||null)
        set(el,"aria-valuetext",meta&&c.value?c.value:null)
        set(el,"aria-readonly",el.readOnly?"true":null)
        set(el,"aria-autocomplete",suggest&&!picker?"list":null)
        set(el,"aria-haspopup",picker?"dialog":null)
        set(el,"aria-expanded",suggest?list||picker:null)
        set(el,"aria-controls",list||picker?"jal-"+(c.id+1):null)
        set(el,"aria-activedescendant",list&&active.has(c.id+1)?"jal-"+active.get(c.id+1):null)
        if(!entry.composing&&el.value!==c.value){
          // The scene replaces an inserted run with a bullet per grapheme.
          // Preserve the distance to the unchanged, already masked suffix.
          const preserve=numeric&&el.ownerDocument.activeElement===el
          const tail=secret?maskedTail(el,entry.sent):preserve?el.value.length-el.selectionEnd:0
          const wasAll=preserve&&el.value.length!==0&&el.selectionStart===0&&tail===0
          el.value=c.value
          if(wasAll&&(c.flags&32))el.select()
          else if(secret||preserve){
            const caret=Math.max(0,c.value.length-tail)
            el.setSelectionRange(caret,caret)
          }
        }
        entry.sent=c.value
      }else if(c.role!==1&&c.role!==8&&c.role!==13&&
        (old?.name!==c.name||old?.flags!==c.flags||old?.value!==c.value)){
        entry.caption=null
        if(!paintCode(el,c))el.textContent=c.name
      }
      const cropped=(c.captionScale>>>31)!==0
      if(entry.caption&&entry.cropped!==cropped){
        if(!paintCode(el,c))el.textContent=c.name
        entry.caption=null
      }
      entry.cropped=cropped
      if(c.captionScale||c.wave){
        // Only the painted words follow their face. Leave event targeting,
        // focus bounds, scroll anchoring and the native caret unchanged.
        if(!entry.caption){
          entry.caption=document.createElement("span")
          entry.caption.className="jal-caption"
          if(!cropped||!paintCode(entry.caption,c))entry.caption.textContent=c.name
          if(!cropped&&el.tagName==="BUTTON"){
            // Clip transformed ink to the whole button, including padding.
            // Transforms must never create a scroll range on a focus target.
            const viewport=document.createElement("span")
            viewport.className="jal-caption-viewport"
            viewport.appendChild(entry.caption)
            el.replaceChildren(viewport)
          }else el.replaceChildren(entry.caption)
        }
        const p=c.captionOffset,k=c.captionScale
        if(cropped){
          el.style.overflow="hidden"
          Object.assign(entry.caption.style,{position:"absolute",display:"block",alignContent:"center",padding:"inherit",
            left:-(p&65535)+"px",top:-(p>>>16)+"px",width:(k&65535)+"px",height:((k>>>16)&32767)+"px"})
        }else entry.caption.style.transform=k?"translate("+(((p&65535)-8000)/1000)+"px,"+((p>>>16)-8000)/1000+"px) scale("+(k&65535)/1000+","+(k>>>16)/1000+")":""
      }else if(entry.caption)entry.caption.style.transform=""
      if(entry.caption&&(c.wave||old?.wave)){
        const paint=c.wave&&!cropped?captionPaint(c,parseFloat(el.style.paddingLeft)||0):""
        entry.caption.style.backgroundImage=paint
        entry.caption.toggleAttribute("data-wave",!!paint)
      }
      const mark=c.role===3&&(c.flags&136)===128&&["JAL:radio","JAL:check","JAL:mixed"].includes(c.value)
      // Monochrome labels and choice marks are painted as part of a
      // high-contrast canvas. The text must share the same foreground.
      const paired=mark||hexText||([2,6,7].includes(c.role)&&((c.ink&0xffffff)===0||(c.ink&0xffffff)===0xffffff))
      if(paired)el.style.setProperty("--jal-ink",fg)
      else el.style.removeProperty("--jal-ink")
      el.toggleAttribute("data-canvas-ink",paired)
      if(c.role===3){
        el.style.paddingRight=mark&&(c.flags&32)?"0px":""
        if(mark&&(c.flags&32))el.style.paddingLeft="32px"
      }
      const data=c.role===3&&c.name===" "&&(c.flags&40)===32?c.value.split("\t"):null
      const range=(data?.length===5||data?.length===6)&&data.slice(1,4).every(s=>/^-?\d+(?:\.\d+)?$/.test(s))
      const slider=range&&data.length===5&&/^[HV]$/.test(data[4])
      const scroll=range&&/^[XY]$/.test(data[4])&&(data.length===5||/^\d{1,5}$/.test(data[5]))
      const busy=c.role===3&&(c.flags&1)&&c.value==="JAL:busy"
      const label=hex&&c.value.length===15?"0x"+c.value.slice(7)+" · "+c.name:
        slider||scroll?data[0]:mark&&c.name===" "?"切换选中状态":c.role===3&&!mark&&!busy&&c.value?c.value:c.role===8&&c.value?c.name+"，"+c.value:c.name
      if(c.role!==2&&c.role!==6&&c.role!==7)set(el,"aria-label",label)
      if(c.role===13)set(el,"aria-modal",c.flags&128?"true":null)
      if(c.role===12){
        set(el,"role",c.flags&128?"menuitemcheckbox":"menuitem")
        set(el,"aria-checked",c.flags&128?!!(c.flags&2):null)
      }
      if(c.role===4)set(el,"aria-checked",!!(c.flags&2))
      if(c.role===3){
        // Keep a keyboard target over a self-drawn drag handle. Its pointer
        // stream belongs to the canvas even while the handle moves.
        el.style.pointerEvents=(c.flags&40)===32&&c.name===" "?"none":""
        const sheet=data&&(c.flags&128)&&!slider
        const swipe=data&&(c.flags&144)===16&&!slider
        set(el,"data-sheet",sheet?c.id:null)
        set(el,"data-swipe",swipe?c.id:null)
        set(el,"data-handle",data&&!sheet&&!swipe&&!range?c.id:null)
        set(el,"data-icon",c.name===" "&&(c.flags&8)?"":null)
        set(el,"aria-keyshortcuts",sheet?"F2 Enter Control+F Control+C Control+X Control+V Control+Z Control+Y":swipe?"Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Shift+F10 Escape":null)
        if(mark)set(el,"role",c.value==="JAL:radio"?"radio":"checkbox")
        if(slider)set(el,"role","slider")
        if(scroll){
          set(el,"role","scrollbar")
          entry.scrollOwner=Number(data[5])||0
          entry.linkedOwner=live.has(entry.scrollOwner)?entry.scrollOwner:0
          set(el,"aria-controls",entry.linkedOwner?"jal-"+entry.linkedOwner:layer.id||null)
        }else if(entry.scrollOwner!==undefined){
          entry.scrollOwner=entry.linkedOwner=undefined
          if(!entry.expanded)set(el,"aria-controls",null)
        }
        set(el,"aria-busy",busy?"true":null)
        set(el,"aria-valuemin",slider||scroll?data[1]:null)
        set(el,"aria-valuemax",slider||scroll?data[2]:null)
        set(el,"aria-valuenow",slider||scroll?data[3]:null)
        set(el,"aria-orientation",slider||scroll?(data[4]==="V"||data[4]==="Y"?"vertical":"horizontal"):null)
        set(el,"aria-checked",mark?(c.value==="JAL:mixed"?"mixed":!!(c.flags&2)):null)
        set(el,"aria-pressed",!sheet&&!mark&&!grid&&(c.flags&128)?!!(c.flags&2):null)
        set(el,"aria-selected",grid&&!heading&&(c.flags&128)?!!(c.flags&2):null)
      }
      if(c.role===9||c.role===10||c.role===11)set(el,"aria-selected",heading?null:!!(c.flags&2))
      if(c.role===10||c.role===11)set(el,"aria-level",parent?.el.getAttribute("role")==="tree"&&/^\d+$/.test(c.value)?c.value:null)
      if(c.role===11)set(el,"aria-expanded",!!(c.flags&32))
      if(!c.blocked&&c.flags&4&&!entry.requested)focus=el
      entry.requested=!c.blocked&&!!(c.flags&4)
    }
    if(focus)queueMicrotask(()=>focus.isConnected&&focus.focus())
  }
}
