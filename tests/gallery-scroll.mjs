import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {openCompiler} from "../web/compiler.mjs"
import {sceneSource} from "../tools/ui-scene.mjs"
import {createRenderer} from "../ui/web/runtime.mjs"

const path=name=>new URL("../"+name,import.meta.url)
const read=name=>readFileSync(path(name))
const compile=await openCompiler(read("bin/jalc.wasm"))
const src=sceneSource(path("gallery.jalproj"))
const scene=compile(src,"wasm32",{release:true,stdlib:read("stdlib/Std.UI.jalpkg")})
const render=createRenderer(scene,read("ui/web/software.wasm"),Buffer.alloc(264192))
let width=1200,height=780,controls,animated
const get=id=>controls.find(c=>c.id===id)
function send(kind=1,x=0,y=0,flags=32,text=""){
  const frame=render({width,height,scale:0.5,kind,x,y,flags,text})
  controls=frame.controls;animated=frame.animated
  for(const c of controls)assert(c.x+c.w<=width&&c.y+c.h<=height,c.name)
}
const pulse=(x,dy,flags=32)=>send(14,0,dy,flags|((x+1)<<16))
const wheel=(x,dy)=>{
  pulse(x,dy)
  if(Math.abs(dy)>12)send(17,320)
}
const click=id=>{assert(get(id),"missing "+id);send(6,id)}
const drag=(track,start,end)=>{
  const {x,y,h}=get(track)
  send(11,x+9,y+start)
  send(16,x+9,y+h*end)
  send(12,x+9,y+h*end)
}
send()
const scrollPosition=id=>Number(get(id).value.split("\t")[3])
const maximum=id=>Number(get(id).value.split("\t")[2])
const atEnd=id=>scrollPosition(id)===maximum(id)
const checkPixel=(x,track,first,next)=>{
  const {y,h}=get(first), following=get(next).y, initial=scrollPosition(track)
  pulse(x,1)
  assert.equal(scrollPosition(track),initial+1)
  assert.equal(get(first).y,y)
  assert.equal(get(first).h,h-1)
  assert.equal(get(first).captionOffset>>>16,1)
  assert.equal(get(next).y,following-1)
  pulse(x,-1)
  assert.equal(scrollPosition(track),initial)
}
for(const id of [19,20,21,60005])assert(!get(id))
checkPixel(50,23,30,31)
// Follow a fixed item across recycled slots, rather than just checking
// the scrollbar's numeric value after a wheel impulse.
const itemY=name=>controls.find(c=>c.id>=30&&c.id<50&&c.name===name).y
const startY=itemY("ColorPicker")
pulse(50,48)
assert(animated)
const motion=[startY-itemY("ColorPicker")]
assert.equal(motion[0],scrollPosition(23))
for(let i=0;i<20;i++){
  send(17,16)
  const distance=startY-itemY("ColorPicker")
  assert.equal(distance,scrollPosition(23))
  assert(distance>=(motion.at(-1)??0)&&distance<=48)
  motion.push(distance)
}
assert(new Set(motion).size>=9)
assert(motion[0]>0&&motion[0]<=3,"input must move the content immediately without a row jump")
assert(motion[1]>motion[0]&&motion[1]<20)
assert(motion[3]>=30,"most of a detent should be visible within 48 ms")
assert.equal(motion.at(-1),48)
assert.equal(get(30).captionOffset>>>16,8)
pulse(50,48)
send(17,16)
pulse(50,48)
send(17,320)
assert.equal(scrollPosition(23),144)
pulse(50,120);send(17,16)
const moving=scrollPosition(23)
pulse(50,-48)
const reversed=scrollPosition(23)
assert(reversed<moving,"cancel the old target on the reversal event")
send(17,16)
assert(scrollPosition(23)<reversed)
const stopped=scrollPosition(23)
send(11,50,350);send(13);send(17,320)
assert.equal(scrollPosition(23),stopped)
pulse(50,-500,32|8)
assert.equal(scrollPosition(23),0)
// Compare 8 ms and 16 ms frame intervals using the same input.
// Measure a real row, including across a slot recycle.
function travel(dt,turns){
  const pixels=[]
  let last=scrollPosition(23)
  for(let ms=0;ms<=turns.at(-1)+256;ms+=dt){
    if(turns.includes(ms))pulse(50,56)
    send(17,dt)
    const now=scrollPosition(23)
    if(now<76)assert.equal(startY-itemY("ColorPicker"),now)
    pixels.push(now-last)
    last=now
  }
  assert.equal(last,56*turns.length)
  pulse(50,-500,32|8)
  return pixels
}
// A Windows ten-line setting advances four complete catalogue rows.
const itemStart=itemY("QRCode")
pulse(50,160)
const firstMove=itemStart-itemY("QRCode")
assert(firstMove>0&&firstMove<=12)
send(17,48)
assert(itemStart-itemY("QRCode")>=100)
send(17,112)
assert.equal(itemStart-itemY("QRCode"),160,"one full wheel turn must settle within 160 ms")
pulse(50,-160)
send(17,320)
assert.equal(itemY("QRCode"),itemStart)
const detent=travel(16,[0])
assert(detent[0]>detent[3]*2&&detent[0]<20,"ease out instead of accelerating after input")
assert(detent.slice(0,8).every((n,i)=>n>0&&(!i||n<=detent[i-1]+1)))
assert(detent.slice(10).every(n=>n===0))
for(const ms of [8,4]){
  const fast=travel(ms,[0]),count=16/ms
  assert.deepEqual(detent.slice(0,10),detent.slice(0,10).map((_,i)=>
    fast.slice(i*count,(i+1)*count).reduce((sum,d)=>sum+d,0)))
}
// Keep a single destination while the user turns the wheel rapidly.
for(let i=1;i<=5;i++){
  const before=scrollPosition(23)
  pulse(50,160)
  assert(scrollPosition(23)>before)
  send(17,48)
  assert(scrollPosition(23)>=160*i-96&&scrollPosition(23)<160*i)
}
send(17,160)
assert.equal(scrollPosition(23),800)
pulse(50,-800,32|8)
for(const [delta,flags] of [[20,32],[80,32|64]]){
  pulse(50,delta,flags)
  assert.equal(scrollPosition(23),delta,"precision input must be visible before any animation tick")
  send(17,160)
  assert.equal(scrollPosition(23),delta)
  pulse(50,-delta,flags)
  assert.equal(scrollPosition(23),0)
}
pulse(50,56);send(17,64)
const prior=scrollPosition(23)
pulse(50,1)
assert.equal(scrollPosition(23),prior+1)
send(17,256)
assert.equal(scrollPosition(23),57,"a small delta must not discard the rest of an impulse")
pulse(50,-500,32|8)
// The end button still takes a single step on click. Once held, the
// repeat timer must spread its displacement over the intervening frames.
const rail=get(23),finger=[rail.x+9,rail.y+rail.h-8]
send(16,...finger)
send(11,...finger)
assert.equal(scrollPosition(23),16)
send(17,420)
let held=scrollPosition(23)
for(let i=0;i<24;i++){
  send(17,16)
  const next=scrollPosition(23)
  assert(next-held>=3&&next-held<=4)
  held=next
}
send(12,...finger)
send(17,320)
assert.equal(scrollPosition(23),held)
pulse(50,-500,32|8)
const first=get(30).name
click(41)
assert.equal(get(9).name,"PieChart")
click(911)
const draw=get(925).value
assert(draw.includes("UI.ring("))
assert(!get(927).value.includes("isType"))
wheel(50,120)
assert.equal(get(30).name,"CheckBox")
assert.equal(get(925).value,draw)
wheel(810,120)
assert.notEqual(get(925).value,draw)
assert.equal(get(30).name,"CheckBox")
wheel(50,-120)
wheel(810,-120)
assert.equal(get(30).name,first)
assert.equal(get(925).value,draw)
drag(23,4,1)
assert(atEnd(23))
assert.equal(controls.filter(c=>c.id>=30&&c.id<50).at(-1).name,"WebView")
assert.equal(get(925).value,draw)
drag(23,get(23).h-4,0)
assert(scrollPosition(23)===0)
assert.equal(get(30).name,first)
click(923)
for(const id of [920,921,922])assert(!get(id))
checkPixel(810,926,1050,1051)
pulse(810,48);send(17,16)
assert(scrollPosition(926)>0&&scrollPosition(926)<25)
assert.equal(get(1050).captionOffset>>>16,scrollPosition(926))
assert.equal(get(1000).captionOffset,get(1050).captionOffset)
click(923);send(17,320)
assert.equal(scrollPosition(926),0)
assert(scrollPosition(926)===0)
drag(926,4,1)
assert(atEnd(926))
assert(get(925).value.endsWith("do UI.present()?;\n    0;\n}\n"))
const {x,y,h}=get(926)
send(11,x+9,y+h-6)
send(13)
send(16,x+9,y)
send(12,x+9,y)
assert(atEnd(926))
send(11,x+9,y+2)
send(12,x+9,y+2)
assert(!(atEnd(926)))
click(924)
assert.equal(get(925).value,draw)
click(912)
assert(get(925).value.includes("orders[channel]"))
send(10,36)
assert(scrollPosition(926)===0)
send(10,40)
assert.equal(get(1000).name,"1")
assert.equal(get(1050).captionOffset>>>16,16)
send(10,35)
assert(atEnd(926))
wheel(55,100000)
for(const [w,h] of [[1920,1080],[830,500],[1200,780]]){
  width=w;height=h;send(15)
  assert(atEnd(23)&&atEnd(926))
  assert.equal(controls.filter(c=>c.id>=30&&c.id<50).at(-1).name,"WebView")
}
wheel(55,-100000)
const last=get(925).value
// A focused rail consumes its own keys exactly once. The reader and
// directory use different row scales and cannot share a capture slot.
for(const id of [23,926]){
  assert.equal(get(id).role,3)
  assert.equal(get(id).value.split("\t")[4],"Y")
}
send(8,23)
send(10,36)
send(10,40)
assert.equal(scrollPosition(23),16)
assert.equal(get(925).value,last)
send(8,926)
send(10,36)
send(10,40)
assert.equal(scrollPosition(926),16)
assert.equal(scrollPosition(23),16)
send(10,35)
assert.equal(get(925).value,last)
send(8,30)
send(10,35)
assert(atEnd(23))
send(10,36)
assert(scrollPosition(23)===0)
assert.equal(get(925).value,last)
send(7,5,0,32,"PieChart")
assert(!get(23))
assert.equal(get(30).name,"PieChart")
wheel(60,120)
assert.equal(get(925).value,last)
click(6)
click(911)
width=390;height=740
send(15)
assert(!get(23)&&get(926))
assert(get(925).value.includes("draw("))
click(3)
assert(get(23)&&!get(926))
wheel(240,120)
assert.equal(get(30).name,"CheckBox")
click(3)
assert(get(925).value.includes("draw("))
width=1200;height=780
send(15)
click(902)
click(1101)
assert(get(1123))
for(const id of [1110,1111,1122])assert(!get(id))
checkPixel(110,1123,1140,1141)
const term=get(1180).name
send(8,1123)
send(10,40)
assert.equal(scrollPosition(1123),16)
assert.equal(get(1180).name,term)
send(10,36)
assert.equal(scrollPosition(1123),0)
send(9,1123)
wheel(110,120)
assert.notEqual(get(1140).name,term)
assert.equal(get(1180).name,term)
wheel(110,-120)
drag(1123,5,1)
assert(atEnd(1123))
click(1140)
assert.equal(get(1180).name,get(1140).name)
click(900)
width=800;height=490
send(15)
for(const name of ["VirtualList","VirtualWrap","ListView","ScrollViewer","ListBox","ScrollBar"]){
  send(7,5,0,32,name)
  click(controls.find(c=>c.name===name).id)
  assert(!get(91)||name==="ScrollBar")
  if(name==="ScrollBar"){
    const old=scrollPosition(120)
    wheel(555,1)
    assert.equal(scrollPosition(120),old+1)
    continue
  }
  const row=name==="ListBox"?278:120
  checkPixel(555,260,row,name==="VirtualWrap"?125:row+1)
  wheel(555,53)
  const selected=get(row+1).name
  click(row+1)
  assert(controls.find(c=>c.name===selected&&c.flags&2),name)
  wheel(555,1000000)
  assert(atEnd(260))
  assert(controls.some(c=>c.name===(name==="ListBox"?"视觉设计":"10000")))
  if(name==="VirtualWrap"){
    width=1280;height=920;send(15)
    assert(atEnd(260)&&controls.some(c=>c.name==="10000"))
    width=800;height=490;send(15)
    assert(atEnd(260))
  }
  wheel(555,-1000000)
  assert.equal(scrollPosition(260),0)
}
send(7,5,0,32,"ScrollDocument")
click(30)
const before=get(134).y
for(let y=1;y<=8;y++){
  pulse(522,1)
  assert.equal(scrollPosition(131),y)
  assert.equal(get(134).y,before-y,"move the document on each precision input")
  send(17,16)
}
send(17,500)
assert.equal(scrollPosition(131),8)
assert(!get(111))
click(901)
width=390;height=740
send(15)
for(const id of [5,6,178])assert(!get(id))
checkPixel(115,179,180,182)
wheel(115,10000)
assert(atEnd(179))
click(188)
assert(get(73))
click(18)
click(4)
assert(get(18).flags&4)
console.log("ok independent tracks, wheel, dragging, cancellation, keys, resize, search and grammar")
