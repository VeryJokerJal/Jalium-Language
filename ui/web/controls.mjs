// Keep the same DOM focus target and IME session across frame changes.
// The application owns values and geometry. Native text controls own the
// marked range, glyph shaping, clipboard, undo stack and candidate window.
export function createControls(layer,dispatch,documentAction){
  const items=new Map(), encoder=new TextEncoder()
  const roles=["","group","","","switch","","","status","img","tab","option","treeitem","menuitem","dialog"]
  const tag=role=>role===5?"input":role===6?"h1":role===3||role===4||role===14||role===15||role>=9&&role<=12?"button":"div"
  const set=(el,k,v)=>v==null?el.removeAttribute(k):el.setAttribute(k,String(v))
  function create(c){
    const el=document.createElement(tag(c.role))
    const entry={el,role:c.role,composing:false,sent:null}
    if(roles[c.role])el.setAttribute("role",roles[c.role])
    el.id="jal-"+c.id
    if(el.tagName==="BUTTON"){
      el.type="button"
      el.addEventListener("click",e=>{
        if(c.role<14)dispatch(6,c.id)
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
        entry.sent=el.value
        dispatch(7,c.id,0,el.value)
      }
      el.addEventListener("compositionstart",()=>{entry.composing=true})
      el.addEventListener("compositionend",()=>{entry.composing=false;commit()})
      el.addEventListener("input",e=>{if(!e.isComposing)commit()})
    }
    if(el.matches("button,input")){
      el.addEventListener("focus",()=>dispatch(8,c.id))
      el.addEventListener("blur",()=>dispatch(9,c.id))
    }
    items.set(c.id,entry)
    return entry
  }
  return function update(nodes){
    const order=new Map()
    const live=new Set(nodes.map(c=>c.id))
    for(const [key,{el}] of items)if(!live.has(key)){items.delete(key);el.remove()}
    let focus
    for(const c of nodes){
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
      const old=entry.node
      if(old&&c.role!==5&&entry.owner===container&&entry.ox===parent?.x&&entry.oy===parent?.y&&
        old.x===c.x&&old.y===c.y&&old.w===c.w&&old.h===c.h&&old.flags===c.flags&&
        old.size===c.size&&old.ink===c.ink&&old.name===c.name&&old.value===c.value)continue
      entry.node=c;entry.owner=container;entry.ox=parent?.x;entry.oy=parent?.y
      entry.x=c.x;entry.y=c.y
      if(!c.parent&&c.role===1)document.title=c.name
      const fg="#"+(c.ink&0xffffff).toString(16).padStart(6,"0")
      Object.assign(el.style,{left:(c.x-(parent?.x??0))+"px",top:(c.y-(parent?.y??0))+"px",
        width:c.w+"px",height:c.h+"px",fontSize:c.size+"px",color:fg,
        textAlign:c.flags&8?"center":"start",fontWeight:c.flags&16?650:400,fontStyle:c.role===2&&(c.flags&32)?"italic":"normal"})
      el.hidden=!!(c.flags&64)
      if("disabled" in el)el.disabled=!!(c.flags&1)
      if(c.role===5){
        if(!entry.composing&&el.value!==c.value)el.value=c.value
        entry.sent=c.value
      }else if(c.role!==1&&c.role!==8&&c.role!==13&&el.textContent!==c.name)el.textContent=c.name
      if(c.role!==2&&c.role!==6&&c.role!==7)set(el,"aria-label",c.role===3&&c.value?c.value:c.role===8&&c.value?c.name+"，"+c.value:c.name)
      if(c.role===4)set(el,"aria-checked",!!(c.flags&2))
      if(c.role===3)set(el,"aria-pressed",c.flags&128?!!(c.flags&2):null)
      if(c.role===9||c.role===10)set(el,"aria-selected",!!(c.flags&2))
      if(c.role===11)set(el,"aria-expanded",!!(c.flags&32))
      if(c.flags&4&&!entry.requested)focus=el
      entry.requested=!!(c.flags&4)
    }
    if(focus)queueMicrotask(()=>focus.isConnected&&focus.focus())
  }
}
