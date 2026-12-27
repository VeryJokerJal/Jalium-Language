// In-process platform adapters. A JAL frame may reserve a surface, but
// permission requests and file pickers originate only in a trusted click.
export function createServices(report){
  const CAMERA=16, MEDIA=17, NOTIFY=18, DOCUMENT=19, PLAY=21, STOP=22
  const PLAYING=1, PAUSED=2, ENDED=3, STOPPED=4, OPENED=5, ACTIVATED=6,
    CANCELLED=7, DENIED=8, FAILED=9, UNSUPPORTED=10, WAITING=11
  const caps=1024|(navigator.mediaDevices?.getUserMedia?128:0)|
    (typeof HTMLVideoElement==="function"?256:0)|
    (typeof Notification==="function"&&window.isSecureContext?512:0)
  const sessions=new Map()
  let controls=new Map()
  const present=({id,role})=>controls.get(id)?.role===role
  const current=s=>sessions.get(s.id)===s&&present(s)
  const status=(s,state)=>{if(current(s))report(s.id,state)}
  function release(s){
    if(!s)return
    sessions.delete(s.id)
    if(s.video){
      s.video.pause()
      s.video.srcObject=null
      s.video.removeAttribute("src")
      s.video.load()
    }
    s.stream?.getTracks().forEach(t=>t.stop())
    if(s.url)URL.revokeObjectURL(s.url)
    s.notification?.close()
    if(s.role===DOCUMENT)s.content?.parentElement?.setAttribute("role","img")
    s.content?.remove()
    s.cancel?.()
  }
  function finish(s,state){
    if(!current(s))return
    release(s)
    report(s.id,state)
  }
  function update(nodes){
    if(!sessions.size&&!nodes.some(c=>c.role>=CAMERA)){
      if(controls.size)controls.clear()
      return
    }
    controls=new Map(nodes.map(n=>[n.id,n]))
    for(const s of sessions.values()){
      const target=controls.get(s.id+1)
      if(!present(s)||s.role===DOCUMENT&&controls.get(s.id).value!==s.source||s.role!==NOTIFY&&(target?.role!==8||target.parent!==s.parent)){
        release(s)
        continue
      }
      if(!s.content)continue
      // Obscured targets must not paint through a menu or a modal overlay.
      const element=document.getElementById("jal-"+target.id)
      if(element&&s.content.parentNode!==element)element.append(s.content)
      s.content.hidden=!!((target.flags|controls.get(s.id).flags)&65)
    }
  }
  function attach(s,element,interactive=false){
    const box=controls.get(s.id+1)
    if(!current(s)||box?.role!==8||box.parent!==s.parent)throw Error("missing surface")
    Object.assign(element.style,{inset:"2px",width:"calc(100% - 4px)",height:"calc(100% - 4px)",
      objectFit:"contain",borderRadius:"8px",pointerEvents:interactive?"auto":"none"})
    const target=document.getElementById("jal-"+box.id)
    if(interactive)target.setAttribute("role","group")
    target.append(element)
    s.content=element
  }
  // Reconstruct a local document using a small, attribute-free tag set.
  // No original tag, URL, style or handler is assigned to a DOM sink.
  function localDocument(s,node){
    const allowed=new Set("p div strong em b i u s code pre br h1 h2 h3 h4 ul ol li hr blockquote table thead tbody tr td th".split(" "))
    const parts=node.value.split(/(<\/?[a-zA-Z][^<>]*>)/g)
    const body=parts.map((part,i)=>{
      if(!(i%2))return part.replaceAll("<","&lt;").replaceAll(">","&gt;")
      const tag=part.match(/^<(\/?)([a-zA-Z0-9]+)\b/)
      const name=tag?.[2].toLowerCase()
      return allowed.has(name)?"<"+tag[1]+name+">":""
    }).join("")
    const frame=document.createElement("iframe")
    frame.title=node.name
    frame.setAttribute("sandbox","")
    frame.referrerPolicy="no-referrer"
    frame.srcdoc='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">'+
      '<style>:root{color-scheme:light dark}body{font:15px/1.6 system-ui;margin:14px;overflow-wrap:anywhere}h1,h2,h3,p{margin:0 0 .6em}h1{font-size:1.55em}pre{white-space:pre-wrap}blockquote{border-left:3px solid #26876f;margin:.5em 0;padding-left:12px}td,th{padding:4px}</style>'+body
    frame.addEventListener("load",()=>status(s,OPENED),{once:true})
    attach(s,frame,true)
  }
  async function mediaSource(s){
    const v=document.createElement("video")
    s.video=v
    v.playsInline=true
    v.disablePictureInPicture=true
    v.muted=s.role===CAMERA
    v.addEventListener("playing",()=>status(s,PLAYING))
    v.addEventListener("pause",()=>{if(!v.ended)status(s,PAUSED)})
    v.addEventListener("ended",()=>status(s,ENDED))
    v.addEventListener("error",()=>finish(s,FAILED))
    if(s.role===CAMERA){
      const stream=await navigator.mediaDevices.getUserMedia({video:true,audio:false})
      if(!current(s)){stream.getTracks().forEach(t=>t.stop());return}
      s.stream=stream
      for(const track of stream.getVideoTracks())track.addEventListener("ended",()=>finish(s,STOPPED))
      v.srcObject=stream
    }else{
      const picker=document.createElement("input")
      picker.type="file";picker.accept="audio/*,video/*"
      const file=await new Promise(resolve=>{
        picker.onchange=()=>resolve(picker.files[0])
        picker.oncancel=s.cancel=()=>resolve(null)
        picker.click()
      })
      if(!current(s))return
      if(!file)return finish(s,CANCELLED)
      if(!/^(audio|video)\//.test(file.type))return finish(s,UNSUPPORTED)
      s.url=URL.createObjectURL(file)
      v.src=s.url
    }
    attach(s,v)
    try{await v.play()}
    catch(error){
      if(error.name==="NotAllowedError"&&s.role===MEDIA)status(s,PAUSED)
      else throw error
    }
  }
  async function activate(node){
    const {role,id,parent,flags}=node
    if(flags&65||!present(node))return
    if(role===PLAY||role===STOP){
      const s=sessions.get(id-(role===PLAY?2:3))
      if(!s?.video||s.role!==MEDIA||parent!==s.parent)return
      if(role===STOP)return finish(s,STOPPED)
      if(!s.video.paused)return s.video.pause()
      try{await s.video.play()}catch{finish(s,FAILED)}
      return
    }
    const old=sessions.get(id)
    if(old&&role===CAMERA)return finish(old,STOPPED)
    release(old)
    const s={role,id,parent,source:role===DOCUMENT?node.value:null}
    sessions.set(id,s)
    try{
      if(role===DOCUMENT)return localDocument(s,node)
      if(role===NOTIFY){
        if(!(caps&512))return finish(s,UNSUPPORTED)
        const permission=Notification.permission==="default"?await Notification.requestPermission():Notification.permission
        if(!current(s))return
        if(permission!=="granted")return finish(s,permission==="denied"?DENIED:CANCELLED)
        s.notification=new Notification(node.name,{body:node.value})
        s.notification.onclick=()=>status(s,ACTIVATED)
        s.notification.onerror=()=>finish(s,FAILED)
        s.notification.onclose=()=>finish(s,STOPPED)
        status(s,OPENED)
        return
      }
      if(role!==CAMERA&&role!==MEDIA)return finish(s,UNSUPPORTED)
      status(s,WAITING)
      if(current(s))await mediaSource(s)
    }catch(error){
      const state=error.name==="NotAllowedError"?DENIED:error.name==="AbortError"?CANCELLED:
        error.name==="NotSupportedError"?UNSUPPORTED:FAILED
      finish(s,state)
    }
  }
  function suspend(){
    for(const s of sessions.values()){
      if(s.role===CAMERA||s.role===MEDIA&&!s.content)finish(s,STOPPED)
      else if(s.video)s.video.pause()
    }
  }
  function close(){
    for(const s of sessions.values())release(s)
    controls.clear()
  }
  return {caps,update,activate,suspend,close}
}
