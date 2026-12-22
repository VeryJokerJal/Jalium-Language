// Embedded by tools/phase2-web.mjs. Business operations replay the same
// command streams as the native executables, including undo and conflicts.
const $=id=>document.getElementById(id)
const encoder=new TextEncoder(),decode=new TextDecoder("utf8",{fatal:true})
const modules=Object.fromEntries(Object.entries(images).map(([k,v])=>[k,new WebAssembly.Module(Uint8Array.from(atob(v),c=>c.charCodeAt(0)))]))
function run(app,input){
  const bytes=typeof input==="string"?encoder.encode(input):input
  let cursor=0
  const result=[]
  const env={read:()=>cursor===bytes.length?256:bytes[cursor++],write:v=>result.push(v&255)}
  const status=new WebAssembly.Instance(modules[app],{env}).exports.main()
  if(status||cursor!==bytes.length)throw Error("输入格式无效")
  return decode.decode(Uint8Array.from(result)).split("\n").slice(0,-1)
}
let active="docs",pending=0
const ids=["A","B","C"]
const state={
  docs:{base:"A=北京北北京北\nB*北京北京北\nC=北京北\n",query:"?",app:"documents"},
  timeline:{base:"A 9 2 70 8 200\nA 0 0 10 50 100\n",query:"P",app:"timeline"}
}
for(const [panel,s] of Object.entries(state)){
  s.key="jalium.m17."+panel+"."+mode
  try{s.saved=localStorage.getItem(s.key)}catch{s.saved=null}
  s.operation=""
  s.undone=false
}
$("mode").textContent=mode==="system"?"系统控件":"自绘控件"
function notice(text,bad=false){
  $("feedback").toggleAttribute("data-error",bad)
  $("feedback").textContent=text
}
function evaluate(s,op=s.operation,undone=s.undone){
  const answer=run(s.app,s.base+op+(undone?(s===state.docs?"-\n":"U\n"):"")+s.query+"\n")
  if(answer[0]==="capacity")throw Error("容量不足，所有文档保持原样。")
  if(answer[0]==="conflict")throw Error("片段重叠或位置无效，未移动。")
  if(s===state.docs&&op)answer.shift()
  return answer
}
function commit(op){
  const s=state[active]
  const prev=s.base
  s.base=evaluate(s).join("\n")+"\n"
  try{evaluate(s,op,false)}catch(e){s.base=prev;notice(e.message,true);return false}
  s.operation=op;s.undone=false
  refresh()
  return true
}
function refresh(){
  const s=state[active]
  if(!s)return
  $("undo").disabled=!s.operation||s.undone
  $("redo").disabled=!s.undone
  if(active==="docs")documentsView()
  else draw()
}
for(const name of ["undo","redo"])$(name).onclick=()=>{
  state[active].undone=name==="undo";refresh();notice(name==="undo"?"已撤销":"已重做")
}
function save(){
  const s=state[active]
  const data=evaluate(s).map(line=>active==="docs"?line[0]+"="+line.slice(2):line).join("\n")+"\n"
  try{
    if(localStorage.getItem(s.key)!==s.saved)throw Error("本机版本已更改，请先重新打开。当前修改已保留。")
    localStorage.setItem(s.key,data)
  }catch(e){notice("保存失败。"+e.message,true);return}
  s.saved=s.base=data;s.operation="";s.undone=false;refresh()
  notice("已保存到当前浏览器。")
}
$("save").onclick=save
function reopen(){
  const s=state[active]
  try{
    const data=localStorage.getItem(s.key)
    if(!data)throw Error("还没有保存的版本。")
    const lines=data.split("\n").slice(0,-1)
    if(data.length>16000||!data.endsWith("\n")||!lines.length||
      (active==="docs"?lines.length!==3||lines.some((l,i)=>!l.startsWith(ids[i]+"=")||l.includes("\r")):
       lines.length>32||lines.some(l=>!/^A( \d{1,7}){5}$/.test(l))))throw Error("保存内容已损坏。")
    if(active==="timeline"&&lines.some(l=>Number(l.split(" ")[3])+Number(l.split(" ")[4])>112))throw Error("片段超出工作区。")
    const checked=evaluate({...s,base:data,operation:"",undone:false})
    if(checked.join("\n")+"\n"!==data)throw Error("保存内容校验失败。")
    if(data!==evaluate(s).join("\n")+"\n"&&!confirm("用上次保存的内容替换当前修改？"))return
    s.saved=s.base=data;s.operation="";s.undone=false
    if(active==="timeline")selected=new Set([Number(lines[0].split(" ")[1])])
    refresh();notice("已重新打开。")
  }catch(e){notice(e.message,true)}
}
$("reopen").onclick=$("reloadClips").onclick=reopen
let current=0,scope="AB",composing=false
if(mode==="system"){
  $("narrow").hidden=$("list").hidden=$("minus").hidden=$("plus").hidden=true
  $("zoom").hidden=false
  $("zoom").oninput=e=>zoom(Number(e.target.value)-scale)
  document.querySelector("aside h2").textContent="文档列表"
  for(const select of [$("nativeDocs"),$("compactDocs")]){
    select.hidden=false
    for(const id of ids)select.add(new Option("文档 "+id,id))
    select.onchange=()=>{current=select.selectedIndex;if($("scope").value==="one")scope=ids[current];documentsView()}
  }
}
for(const [i,id] of ids.entries()){
  const tab=document.createElement("div");tab.className="tab"
  const box=document.createElement("input");box.type="checkbox";box.setAttribute("aria-label","选入文档 "+id)
  const label=document.createElement("label");label.append(box)
  box.onchange=()=>{
    scope=ids.filter((c,j)=>i===j?box.checked:scope.includes(c)).join("")
    $("scope").value=["AB","ABC"].includes(scope)?scope:"custom"
    documentsView()
  }
  tab.append(label)
  for(const parent of [tab,$("narrow")]){
    const b=document.createElement("button")
    b.textContent=parent===tab?"文档 "+id:id
    b.onclick=()=>{current=i;if($("scope").value==="one")scope=id;documentsView()}
    parent.append(b)
  }
  $("list").append(tab)
}
$("scope").onchange=e=>{
  scope=e.target.value==="one"?ids[current]:e.target.value
  documentsView()
}
const textSize=str=>encoder.encode(str).length
function documentsView(){
  const lines=evaluate(state.docs)
  const line=lines[current],text=line.slice(2),id=ids[current]
  for(const [i,tab] of [...$("list").children].entries()){
    tab.classList.toggle("active",i===current)
    tab.querySelector("input").checked=scope.includes(ids[i])
    tab.querySelector("button").textContent="文档 "+ids[i]+(lines[i][1]==="*"?"  •":"")
    for(const b of [tab.querySelector("button"),$("narrow").children[i]])b.setAttribute("aria-pressed",i===current)
  }
  for(const el of [$("nativeDocs"),$("compactDocs")]){
    el.selectedIndex=current
    for(const [i,item] of [...el.options].entries())item.textContent="文档 "+ids[i]+(lines[i][1]==="*"?"  •":"")
  }
  $("docname").textContent="文档 "+id
  $("dirty").textContent=line[1]==="*"?"未保存":"已保存"
  if(!composing&&$("editor").value!==text)$("editor").value=text
  $("bytecount").textContent=textSize(text)+" / 4091 字节"
  const a=$("needle").value,b=$("replacement").value
  const valid=a&&textSize(a)<=4096&&textSize(b)<=4096&&scope
  const count=valid?Number(run("documents",lines.join("\n")+"\n?"+scope+"\n"+a+"\n")[0]):0
  $("hits").textContent=count+" 处匹配"
  $("apply").disabled=!count||a===b||composing
  $("summary").textContent="已选 "+scope.length+" 份文档　·　"+lines.filter(s=>s[1]==="*").length+" 份未保存"
  const preview=$("preview")
  preview.replaceChildren()
  const parts=valid&&scope.includes(id)?text.split(a):[text]
  if(textSize(text)+(parts.length-1)*(textSize(b)-textSize(a))>4091){
    preview.textContent="替换后超出文档容量";return
  }
  for(const [n,p] of parts.entries()){
    if(n){const mark=document.createElement("mark");mark.textContent=b||"删除";preview.append(mark)}
    preview.append(p)
  }
}
function edit(){
  const lines=evaluate(state.docs),text=$("editor").value
  if(composing||lines[current].slice(2)===text)return
  if(textSize(text)>4091){notice("文档超过 4091 字节，已保留原文。",true);documentsView();return}
  lines[current]=ids[current]+"*"+text
  Object.assign(state.docs,{base:lines.join("\n")+"\n",operation:"",undone:false})
  refresh()
}
for(const id of ["editor","needle","replacement"]){
  const el=$(id)
  el.addEventListener("compositionstart",()=>{composing=true;$("apply").disabled=true})
  el.addEventListener("compositionend",()=>{composing=false;if(id==="editor")edit();documentsView()})
  el.oninput=e=>{if(!composing&&!e.isComposing)id==="editor"?edit():documentsView()}
}
$("apply").onclick=()=>{
  if(composing)return
  if(commit("/"+scope+"\n"+$("needle").value+"\n"+$("replacement").value+"\n"))notice("已替换选中文档，可一次撤销。")
}
// The Jalium rasterizer owns the whole timeline background. Transparent
// controls above it expose the same clip geometry to focus and accessibility.
const cpu=new WebAssembly.Instance(modules.raster).exports
const canvas=document.querySelector("canvas"),lane=$("lane"),tracks=$("tracks")
let scale=7,selected=new Set([0]),gesture=null,scrollJob=0
function clips(){
  return evaluate(state.timeline).map(line=>{
    const [,id,track,x,w,offset]=line.split(" ").map(Number)
    return {id,track,x,w,offset}
  })
}
const row=44
function draw(){
  const data=clips(),width=Math.max(tracks.clientWidth,112*scale)
  lane.style.width=width+"px"
  const h=lane.clientHeight,dpr=Math.min(2,devicePixelRatio)
  canvas.width=Math.round(width*dpr);canvas.height=Math.round(h*dpr)
  canvas.style.width=width+"px";canvas.style.height=h+"px"
  const words=[0,0x3149554a,0,0xfff5f8fa]
  function box(x,y,w,h,c,r=0){words.push(1,x,y,w,h,c,c,r)}
  for(let i=0;i<8;i++)box(0,i*row+6,width,1,0xffd9e2e4)
  for(let x=0;x<width;x+=scale*10)box(x,6,1,352,0xffd9e2e4)
  const focused=document.activeElement?.dataset.clip
  $("clips").replaceChildren()
  selected=new Set([...selected].filter(id=>data.some(c=>c.id===id)))
  for(const c of data){
    const x=c.x*scale,y=9+c.track*row,w=c.w*scale
    box(x,y,w,38,c.track%2?0xff424b99:0xff096859,6)
    for(let px=47;px<w-5;px+=4){
      const amp=4+Math.round(11*Math.abs(Math.cos(px*.077+c.offset)*Math.sin(px*.041)))
      box(x+px,y+19-amp,2,2*amp,0xff92ded6)
    }
    const el=document.createElement("button")
    el.textContent="#"+c.id;el.dataset.clip=c.id
    el.setAttribute("aria-label","片段 "+c.id+"，轨道 "+c.track+"，起点 "+c.x)
    el.setAttribute("aria-pressed",selected.has(c.id))
    Object.assign(el.style,{left:x+"px",top:y+"px",width:w+"px",height:"38px"})
    el.onclick=e=>{if(e.detail===0){selected=new Set([c.id]);draw()}}
    el.onkeydown=e=>{
      const key=e.key
      if(!key.startsWith("Arrow"))return
      e.preventDefault();selected=new Set([c.id])
      move(c,c.track+(key==="ArrowDown")-(key==="ArrowUp"),c.x+(key==="ArrowRight")-(key==="ArrowLeft"),0)
    }
    $("clips").append(el)
    if(String(c.id)===focused)el.focus({preventScroll:true})
  }
  words[0]=words.length*4
  new Uint32Array(cpu.memory.buffer,cpu.batch(),words.length).set(words)
  const at=cpu.render(words[0],width,h,canvas.width,canvas.height)
  if(!at)throw Error("绘制失败")
  const pixels=new Uint8ClampedArray(cpu.memory.buffer,at,canvas.width*canvas.height*4)
  canvas.getContext("2d").putImageData(new ImageData(pixels,canvas.width),0,0)
  $("clock").textContent=scale+" px / 刻度"
  $("clipinfo").textContent=data.filter(c=>selected.has(c.id)).map(c=>"片段 "+c.id+"　轨道 "+c.track+"　起点 "+c.x+"　长度 "+c.w+"　偏移 "+c.offset).join(" ／ ")||"尚未选择片段"
  $("split").disabled=selected.size!==1
}
function move(c,t,x,snap=2){
  if(t<0||t>7||x<0||x+c.w>112){notice("移动超出工作区。",true);draw();return}
  if(commit("M "+[c.id,t,x,snap].join(" ")+"\n"))notice("片段已移动。")
  else draw()
}
$("split").onclick=()=>{
  const child=Array.from({length:32},(_,i)=>i).find(i=>!clips().some(c=>c.id===i))
  const tick=Number($("tick").value)
  if(child===undefined||!Number.isInteger(tick)||tick<1||tick>112){notice("请检查切分位置和可用片段。",true);return}
  if(commit("S "+[...selected,tick,child].join(" ")+"\n")){
    selected=new Set([child]);draw();notice("已拆分，右侧片段保留素材偏移。")
  }
}
function zoom(delta){
  scale=Math.max(4,Math.min(24,scale+delta));draw()
}
$("plus").onclick=()=>zoom(2)
$("minus").onclick=()=>zoom(-2)
const pos=e=>({x:e.clientX-lane.getBoundingClientRect().left,y:e.clientY-lane.getBoundingClientRect().top})
lane.onpointerdown=e=>{
  if(gesture||!e.isPrimary||e.button!==0)return
  const c=clips().find(c=>String(c.id)===e.target.dataset.clip)
  gesture={...pos(e),c,id:e.pointerId,element:e.target}
  lane.setPointerCapture(e.pointerId)
}
function drag(e){
  const g=gesture,p=pos(e)
  if(g.c){
    g.element.classList.add("dragging")
    g.element.style.transform="translate("+(p.x-g.x)+"px,"+(p.y-g.y)+"px)"
  }
  else{
    $("selection").hidden=false
    Object.assign($("selection").style,{left:Math.min(g.x,p.x)+"px",top:Math.min(g.y,p.y)+"px",width:Math.abs(g.x-p.x)+"px",height:Math.abs(g.y-p.y)+"px"})
  }
  const rect=tracks.getBoundingClientRect()
  const dx=e.clientX<rect.left+26?-8:e.clientX>rect.right-26?8:0
  if(dx){
    const old=tracks.scrollLeft;tracks.scrollLeft+=dx
    if(tracks.scrollLeft!==old)scrollJob=requestAnimationFrame(()=>{if(gesture===g)drag(e)})
  }
}
lane.onpointermove=e=>{if(gesture?.id===e.pointerId){cancelAnimationFrame(scrollJob);drag(e)}}
function cancel(){
  if(!gesture)return
  const id=gesture.id;gesture=null;cancelAnimationFrame(scrollJob)
  $("selection").hidden=true
  if(lane.hasPointerCapture(id))lane.releasePointerCapture(id)
  draw()
}
lane.onpointercancel=lane.onlostpointercapture=e=>{if(gesture?.id===e.pointerId)cancel()}
window.addEventListener("blur",cancel)
window.addEventListener("keydown",e=>{if(e.key==="Escape")cancel()})
lane.onpointerup=e=>{
  const g=gesture
  if(g?.id!==e.pointerId)return
  const p=pos(e);cancel()
  if(g.c){
    selected=new Set([g.c.id])
    if(Math.abs(p.x-g.x)+Math.abs(p.y-g.y)<4)draw()
    else move(g.c,g.c.track+Math.round((p.y-g.y)/row),g.c.x+Math.round((p.x-g.x)/scale))
  }else{
    selected=new Set(clips().filter(c=>c.x*scale<Math.max(g.x,p.x)&&(c.x+c.w)*scale>Math.min(g.x,p.x)&&
      c.track*row+9<Math.max(g.y,p.y)&&c.track*row+47>Math.min(g.y,p.y)).map(c=>c.id))
    draw()
  }
}
window.addEventListener("resize",()=>{if(active==="timeline"){cancel();draw()}})
function parse(bytes){
  if(bytes.length>65536){notice("文件超过示例上限 64 KiB。",true);return}
  const out=run("frames",bytes),lines=[]
  for(let i=0;i<out.length-5;i+=3)lines.push("序号 "+out[i+1]+"　载荷 "+out[i+2]+" 字节")
  const [n,count,size,skipped]=out.slice(-4)
  $("decoded").textContent="共 "+n+" 字节　有效 "+count+" 帧　载荷 "+size+" 字节　跳过 "+skipped+" 字节\n\n"+lines.join("\n")
  notice("")
}
$("hex").oninput=()=>{pending++}
$("parse").onclick=()=>{
  pending++
  const s=$("hex").value.replace(/\s/g,"")
  if(s.length>131072){notice("输入超过示例上限 64 KiB。",true);return}
  if(!/^(?:[\da-fA-F]{2})*$/.test(s)){notice("请输入成对的十六进制字节。",true);return}
  parse(Uint8Array.from(s.match(/../g)||[],v=>parseInt(v,16)))
}
$("binary").onchange=async e=>{
  const f=e.target.files[0],token=++pending
  if(!f)return
  try{const bytes=await f.slice(0,65537).arrayBuffer();if(token===pending)parse(new Uint8Array(bytes))}
  catch{if(token===pending)notice("读取失败，已保留上次结果。",true)}
}
document.querySelectorAll("nav button").forEach(b=>b.onclick=()=>{
  cancel();pending++;active=b.dataset.panel;notice("")
  for(const m of document.querySelectorAll("nav button")){
    $(m.dataset.panel).hidden=m!==b
    if(m===b)m.setAttribute("aria-current","page");else m.removeAttribute("aria-current")
  }
  $("actions").hidden=active==="frames"
  document.querySelector("h1").textContent={docs:"查找与替换",timeline:"多轨时间线",frames:"数据帧解析"}[active]
  refresh()
})
window.addEventListener("pagehide",()=>{pending++;cancel()})
$("parse").click()
refresh()
