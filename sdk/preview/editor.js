const byId=id=>document.getElementById(id)
const editor=byId("editor"), paint=byId("paint"), project=byId("project"), target=byId("target")
const dialog=byId("dialog"), folder=byId("folder")
const state=byId("state"), output=byId("output"), jump=byId("location")
for (const icon of document.querySelectorAll("svg")) icon.setAttribute("aria-hidden","true")
for (const label of ["wasm32","macos-arm64","macos-x64","linux-arm64","linux-x64","windows-arm64","windows-x64"])
  target.add(new Option(label,label))

for (const [platform,formats] of [
  ["android",["apk","aab"]],["ios",["jalios"]],
  ["wasm32",["html","site","pwa"]],["windows",["exe","msi","msix","zip"]],
  ["macos",["zip","dmg","pkg"]],["linux",["appimage","tar.gz","deb","rpm"]]
]) {
  const group=document.createElement("optgroup")
  group.label=({android:"Android 签名发布",ios:"iOS 交给 Mac",wasm32:"Web 发布"})[platform]||platform+" 应用"
  if (platform==="ios") {
    group.append(new Option("iOS · 离线工程","ios-arm64/jalios"))
    target.append(group)
    continue
  }
  for (const targetName of platform==="android"?["android-universal","android-arm64","android-x64"]:platform==="wasm32"?["wasm32"]:[platform+"-x64",platform+"-arm64"]) {
    for (const format of formats) {
      const label=({html:"离线 HTML",site:"静态网站",pwa:"PWA",appimage:"AppImage"})[format]||format.toUpperCase()
      group.append(new Option((platform==="wasm32"?"":platform==="android"?({ "android-universal":"通用","android-arm64":"ARM64","android-x64":"x64" })[targetName]+" · ":targetName+" · ")+label,targetName+"/"+format))
    }
  }
  target.append(group)
}
let downloadSuffix
let data, current, dirty, artifact, revision=0, taskId=0, running=false, saving=false
function report(title,detail="",bad=false) {
  state.textContent=title
  output.textContent=detail
  state.classList.toggle("bad",bad)
  output.classList.toggle("bad",bad)
  jump.hidden=true
  byId("panel").scrollTop=0
}
function failure(error) {
  const message={
    NotAllowedError:"无权读取目录，请重新选择并授权。",
    NotReadableError:"文件无法读取，请确认访问权限后重新打开。",
    NotFoundError:"选中的文件已移动，请重新打开目录。",
    QuotaExceededError:"本地存储空间不足。请释放空间后重试，当前修改仍在编辑器中。",
    SecurityError:"浏览器不允许本地存储。请检查站点权限。",
    VersionError:"请重新打开最新的 SDK。"
  }[error.name]
  report("操作失败",message||error.message||String(error),true)
}
function database(mode,operation) {
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open("jalium-preview",1)
    open.onupgradeneeded=()=>open.result.createObjectStore("projects")
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result
      try {
        const tx=db.transaction("projects",mode)
        const request=operation(tx.objectStore("projects"))
        tx.oncomplete=()=>resolve(request.result)
        tx.onabort=()=>reject(tx.error||new Error("保存中断，原副本仍在"))
      } catch(error) { reject(error) }
      finally { db.close() }
    }
  })
}
function updateSaved() {
  byId("saved").textContent=dirty?"工作副本未保存":data.key?"已保存到本机":"本机示例"
}
async function save() {
  if (saving) return
  saving=true
  const token=revision
  const snapshot={...data,key:data.key||Date.now(),active:current}
  try {
    await database("readwrite",store=>{
      store.put(snapshot,snapshot.key)
      return store.put(snapshot.key,"last")
    })
    if (data.files===snapshot.files) {
      data.key=snapshot.key
      if (revision===token) dirty=false
      updateSaved()
    }
  } catch(error) { failure(error) }
  finally { saving=false }
}
function confirmSwitch() {
  return !dirty || confirm("当前修改尚未保存。放弃修改并打开其他工程？")
}
function modal(title) {
  byId("dlgTitle").textContent=title
  const items=byId("items")
  items.replaceChildren()
  dialog.showModal()
  return items
}
byId("about").onclick=()=>{
  const items=modal("Jalium SDK "+distribution.version+" · 离线预览")
  items.textContent="保存写入本浏览器的工作副本。界面程序使用隔离窗口离线预览，控制台运行最长 10 秒。编译后可导出所选目标。"
  items.append(byId("license").querySelector("pre").cloneNode(true))
}
byId("recent").onclick=async()=>{
  try {
    const keys=await database("readonly",s=>s.getAllKeys())
    const items=modal("已保存的工程")
    const add=(label,action)=>{
      const b=document.createElement("button")
      b.textContent=label
      b.onclick=()=>{dialog.close();if (confirmSwitch()) action()}
      items.append(b)
    }
    for (const key of keys.reverse()) if (key!=="last") {
      const record=await database("readonly",s=>s.get(key))
      add(record.project+" · "+new Date(key).toLocaleString(),()=>loadProject(record,false))
    }
    add("打开 Geometry 示例",()=>loadProject(structuredClone(sample),false))
  } catch(error) {dialog.close();failure(error)}
}
function align() {
  paint.scrollTop=byId("numbers").scrollTop=editor.scrollTop
  paint.scrollLeft=editor.scrollLeft
}
function caret() {
  const prefix=editor.value.slice(0,editor.selectionStart)
  byId("caret").textContent="行 "+(prefix.split("\n").length)+"  列 "+(prefix.length-prefix.lastIndexOf("\n"))
}
function highlight() {
  const source=editor.value, lines=source.split("\n").length
  byId("numbers").textContent=Array.from({length:Math.min(lines,30000)},(_,i)=>i+1).join("\n")
  const fragment=document.createDocumentFragment()
  let end=0
  if (source.length<=250000) {
    const tokens=/\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|\b(?:use|main|print|module|when|else|write|record|project|type|package|reference|each|next|do|buffer|stop)\b|\b\d+\b|\b[A-Z]\w*\b/g
    for (const match of source.matchAll(tokens)) {
      const s=match[0]
      const el=document.createElement(s.startsWith("/")?"em":/^[0-9"]/.test(s)?"i":/^[A-Z]/.test(s)?"b":"u")
      el.textContent=s
      fragment.append(source.slice(end,match.index),el)
      end=match.index+s.length
    }
  }
  fragment.append(source.slice(end)+"\n")
  paint.replaceChildren(fragment)
  align()
  caret()
}
function choose(path) {
  current=path
  for (const button of byId("files").children) {
    button.setAttribute("aria-current",String(button.title===path))
    if (button.title===path) button.scrollIntoView({block:"nearest",inline:"nearest"})
  }
  editor.value=data.files[path]
  editor.setSelectionRange(0,0)
  editor.scrollTop=editor.scrollLeft=0
  editor.readOnly=path.endsWith(".lock")
  editor.setAttribute("aria-label","源码 "+path)
  highlight()
}
function invalidate() {
  revision++
  artifact=null
  byId("export").disabled=true
}
function changed() {
  if (running) session.stop()
  else if (artifact || !jump.hidden) report("已修改","重新检查或编译可查看最新结果。")
  invalidate()
  dirty=true
  updateSaved()
}
function loadProject(snapshot, imported) {
  const paths=Object.keys(snapshot.files)
  const manifests=paths.filter(p=>p.endsWith(".jalproj")).sort()
  if (!manifests.length) throw new Error("请选择包含 .jalproj 的工程目录")
  const names=paths.filter(p=>/\.(jal|jalproj|jal\.lock)$/.test(p)).sort()
  session.stop()
  invalidate()
  data=snapshot
  dirty=imported
  project.replaceChildren(...manifests.map(p=>new Option(p,p)))
  project.value=data.project=manifests.includes(data.project)?data.project:manifests[0]
  byId("count").textContent=names.length
  byId("files").replaceChildren(...names.map(path=>{
    const b=document.createElement("button")
    b.title=b.textContent=path
    b.onclick=()=>choose(path)
    if (!path.endsWith(".jal")) b.className="manifest"
    return b
  }))
  choose(names.includes(snapshot.active)?snapshot.active:names.find(n=>/(^|\/)main\.jal$/.test(n))||names[0])
  updateSaved()
  report("就绪",imported?"已导入工作副本。保存到本机后可离线重开。":"运行可在本机查看结果。")
}
async function importFolder(list) {
  const files=Object.create(null)
  let total=0, count=0
  for (const file of list) {
    const path=file.webkitRelativePath.split("/").slice(1).join("/")
    if (!/\.(jal|jalproj|jalpkg|jal\.lock|png|jpg|jpeg|svg|txt|json|bin)$/.test(path) || /(^|\/)(\.|bin\/|obj\/)/.test(path)) continue
    total+=file.size
    if (total>16*1024*1024 || ++count>1024) throw new Error("请选择不超过 16 MiB 和 1024 个文件的工程")
    if (path in files) throw new Error("重复文件 "+path)
    const bytes=new Uint8Array(await file.arrayBuffer())
    files[path]=/\.(jalpkg|png|jpg|jpeg|svg|txt|json|bin)$/.test(path)?encodeBytes(bytes):new TextDecoder("utf-8",{fatal:true}).decode(bytes)
  }
  if (confirmSwitch()) loadProject({files},true)
}
byId("open").onclick=()=>{folder.value="";folder.click()}
folder.onchange=()=>importFolder([...folder.files]).catch(failure)
byId("save").onclick=save
window.addEventListener("resize",()=>{
  byId("files").querySelector("[aria-current=true]")?.scrollIntoView({block:"nearest",inline:"nearest"})
  align()
})
editor.onscroll=align
editor.oninput=()=>{
  data.files[current]=editor.value
  changed()
  highlight()
}
document.addEventListener("selectionchange",caret)
editor.addEventListener("keyup",caret)
project.onchange=()=>{
  data.project=project.value
  changed()
  const base=data.project.slice(0,data.project.lastIndexOf("/")+1)
  choose(Object.keys(data.files).find(p=>p.startsWith(base) && /(^|\/)main\.jal$/.test(p))||data.project)
}
target.onchange=()=>{
  session.stop();invalidate()
  if(target.value.startsWith("android-")) report("Android 签名发布","编译时单独选择含 RSA 私钥和证书的 PEM。升级请沿用同一把密钥，并递增 build。")
  else if(target.value.endsWith("/jalios")) report("iOS 离线工程","导出后交给装有同版 SDK 的 Mac 验证和签名。工程不含签名密钥。")
  else report("已选择编译目标",target.selectedOptions[0].label)
}
function busy(active) {
  running=active
  byId("run").hidden=active
  byId("stop").hidden=!active
  byId("build").disabled=byId("check").disabled=active
}
const session=previewSession(event=>{
  if (event.id!==taskId) return
  if (event.type==="running") return report("正在运行…","按 Esc 停止")
  busy(false)
  if (event.type==="stopped") return report("已停止")
  if (event.type==="error") {
    report("诊断",event.message,true)
    if (event.path && Object.hasOwn(data.files,event.path)) {
      jump.hidden=false
      jump.textContent=event.path+" · 第 "+event.line+" 行"
      jump.onclick=()=>{
        choose(event.path)
        const lines=editor.value.split("\n")
        const first=lines.slice(0,event.line-1).reduce((n,line)=>n+line.length+1,0)
        editor.focus()
        editor.setSelectionRange(first,first+(lines[event.line-1]?.length||0))
        editor.scrollTop=Math.max(0,event.line-4)*parseFloat(getComputedStyle(editor).lineHeight)
      }
    }
  } else if (event.preview) {
    const panel=byId("preview"), frame=byId("stage")
    const url=URL.createObjectURL(new Blob([event.image],{type:"text/html"}))
    panel.onclose=()=>{ frame.removeAttribute("src"); URL.revokeObjectURL(url); byId("run").focus() }
    frame.src=url
    panel.showModal()
    report("离线预览","关闭预览即可返回编辑器")
  } else if (event.image) {
    artifact=event.image
    downloadSuffix=event.suffix
    byId("export").disabled=false
    report("编译成功",target.selectedOptions[0].label+" · "+event.size+" 字节，可导出"+(event.suffix?.endsWith(".zip")?"，解压后部署整个目录":""))
  } else if ("output" in event) report("进程退出码 "+event.status,event.output,event.status!==0)
  else report("检查通过","已检查 "+event.files+" 个源码单元")
})
const packs=byId("packs"), packFile=byId("packFile")
const androidPin=distribution.components.android
const offlineEdition=distribution.edition==="offline"
byId("edition").textContent=(offlineEdition?"完整离线版":"标准版")+" · "+distribution.version
function componentStore(mode,op) {
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open("jalium-components",1)
    open.onupgradeneeded=()=>open.result.createObjectStore("packs")
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result
      try {
        const tx=db.transaction("packs",mode)
        const req=op(tx.objectStore("packs"),androidPin.sha256)
        tx.oncomplete=()=>resolve(req.result)
        tx.onabort=()=>reject(tx.error||new Error("组件未写入，原版本保留"))
      } catch(e){reject(e)}
      finally {db.close()}
    }
  })
}
async function verifiedComponent(bytes) {
  if (!bytes || bytes.byteLength!==androidPin.bytes) return false
  const digest=await crypto.subtle.digest("SHA-256",bytes)
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("")===androidPin.sha256
}
async function androidComponent() {
  const bytes=await componentStore("readonly",(s,k)=>s.get(k))
  if (bytes===undefined) return null
  if (!await verifiedComponent(bytes)) throw new Error("缓存校验失败，请重新导入组件。")
  return bytes
}
function packStatus(label,description,bad=false) {
  byId("androidState").textContent=label
  byId("androidState").toggleAttribute("data-bad",bad)
  byId("packHint").textContent=description
}
async function showPacks(note="") {
  if (!packs.open) packs.showModal()
  byId("importPack").hidden=androidPin.included
  byId("removePack").hidden=true
  if (androidPin.included) {
    packStatus("已内置","Android 打包可离线使用。iOS 应用需交给 Mac 签名。")
    return
  }
  try {
    const present=!!await androidComponent()
    byId("removePack").hidden=!present
    packStatus(present?"已安装":"未安装",note || (present?"组件已通过校验，可离线生成 APK 和 AAB。":"请选择同版 android.jalpack（"+(androidPin.bytes/1e6).toFixed(2)+" MB）。清理浏览器数据后需重新导入。"))
  } catch(error) {packStatus("不可用",error.message,true)}
}
byId("components").onclick=()=>showPacks()
byId("importPack").onclick=()=>packFile.click()
byId("removePack").onclick=async()=>{
  try {
    await componentStore("readwrite",(s,k)=>s.delete(k))
    await showPacks("Android 组件已移除，工程和其他组件保留。")
    byId("importPack").focus()
  } catch(error){packStatus("移除失败",error.message,true)}
}
packFile.onchange=async()=>{
  const file=packFile.files[0]
  packFile.value=""
  if (!file) return
  try {
    const bytes=file.size===androidPin.bytes && await file.arrayBuffer()
    if (!await verifiedComponent(bytes)) throw new Error("文件不完整或版本不匹配，原组件未更改。")
    await componentStore("readwrite",(s,k)=>s.put(bytes,k))
    await showPacks("已校验并保存到此浏览器。关闭后可继续编译。")
  } catch(error){packStatus("导入失败",error.message,true)}
}
const keyPicker=byId("key"), signing=byId("signing")
keyPicker.onchange=async()=>{
  const file=keyPicker.files[0], token=revision
  keyPicker.value=""
  if (!file) return
  try {
    if (file.size>65536 || !file.size) throw new Error("签名 PEM 应在 1 至 65536 字节之间")
    const pem=await file.text()
    if (token!==revision || !signing.open) return
    signing.close()
    launch("build",pem)
  } catch(error) { signing.close(); failure(error) }
}
byId("pickKey").onclick=()=>keyPicker.click()
async function launch(action,pem="") {
  if (running || packs.open || signing.open || byId("preview").open) return
  let component=null
  if (action==="build" && target.value.startsWith("android-")) {
    if (!androidPin.included) {
      const token=revision
      try { component=await androidComponent() } catch {return showPacks()}
      if (!component) return showPacks()
      if (token!==revision || running || signing.open || packs.open) return
    }
    if (!pem) {signing.showModal(); return}
  }
  invalidate()
  busy(true)
  report(action==="check"?"正在检查…":"正在编译…")
  try { session.start({snapshot:data,target:target.value,action,pem,component,id:++taskId}) }
  catch(error) { busy(false);failure(error) }
}
for (const action of ["run","check","build"]) byId(action).onclick=()=>launch(action)
byId("stop").onclick=()=>{session.stop();byId("run").focus()}
byId("export").onclick=()=>{
  if (!artifact) return
  const a=document.createElement("a")
  const ext=downloadSuffix?"."+downloadSuffix:target.value==="wasm32"?".wasm":target.value.startsWith("windows")?".exe":""
  a.download=data.project.split("/").pop().replace(/\.jalproj$/,"")+"-"+target.value.split("/")[0]+ext
  a.href=URL.createObjectURL(new Blob([artifact],{type:"application/octet-stream"}))
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
document.addEventListener("keydown",e=>{
  if (e.isComposing || document.querySelector("dialog[open]")) return
  if ((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==="s") { e.preventDefault();save() }
  if ((e.ctrlKey||e.metaKey) && e.key==="Enter") { e.preventDefault();launch("run") }
  if (e.key==="Escape") session.stop()
})
window.addEventListener("beforeunload",e=>{if (dirty) { e.preventDefault();e.returnValue="" }})
window.addEventListener("pagehide",session.stop)
loadProject(structuredClone(sample),false)
async function reopen() {
  const token=revision
  const key=await database("readonly",s=>s.get("last"))
  if (!key) return
  const record=await database("readonly",s=>s.get(key))
  if (record && token===revision) loadProject(record,false)
}
reopen().catch(failure)
