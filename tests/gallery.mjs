// Run with node tests/gallery.mjs after bootstrap/self.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {openCompiler} from "../web/compiler.mjs"
import {sceneSource} from "../tools/ui-scene.mjs"
import {createRenderer} from "../ui/web/runtime.mjs"

const read = path => readFileSync(new URL("../" + path, import.meta.url))
const source = sceneSource(new URL("../gallery.jalproj",import.meta.url))
const compile = await openCompiler(read("bin/jalc.wasm"))
const options = {stdlib:read("stdlib/Std.UI.jalpkg"),release:true}
for (const obsolete of ["Forms","Desktop","Templates","Adorners","Presenters"]) {
  assert.throws(()=>compile("use Std.UI."+obsolete+"; main=0;","wasm32",options),SyntaxError)
}
const software = read("ui/web/software.wasm")
const font = Buffer.alloc(2048+512*512).fill(255,2048,2052)
const scene = compile(source,"wasm32",options)
const renderer = createRenderer(scene,software,font,{presenters:true})
let width=1280, height=800, controls
function send(kind=1,x=0,text="",y=0) {
  controls = renderer({kind,x,y,text,width,height,flags:32}).controls
  for (const c of controls) {
    assert(c.x+c.w<=width && c.y+c.h<=height, c.name+" outside "+width+"×"+height)
  }
}
const get=id=>controls.find(c=>c.id===id)
function click(id) {
  assert(get(id),"missing control "+id)
  send(6,id)
}
function select(i) {
  if(get(4))click(4)
  if(!get(10+i)){
    send(10,36)
    for(let n=0;n<9 && !get(10+i);n++){send(14,0,"",52);send(17,320)}
  }
  if(get(180+i)){
    click(180+i)
    assert(get(180+i).flags&2)
  }
  click(10+i)
  assert(get(4).flags&4)
}
send()
assert.equal(get(1).name,"Jalium UI Mini")
assert.equal(get(2).name,"Jalium UI Mini")
assert(get(2).x+get(2).w<=get(900).x)
// The chart, its stepper, and the axis marker refer to the same sample.
assert.deepEqual([111,113,115,95].map(id=>get(id).name),["4","72","37","72"])
const point=i=>get(130+i).x+11
const y=get(122).y+10
send(11,point(0),"",y)
assert.equal(get(113).name,"32")
send(16,point(6),"",y)
send(12,point(6),"",y)
assert.equal(get(111).name,"7")
click(92)
assert.equal(get(95).name,"95")
click(92)
assert.equal(get(113).name,"100")
assert(get(92).flags&1)
click(93)
assert.equal(get(111).name,"1")
click(90)
assert.equal(get(111).name,"4")
// Footer buttons and selected navigation buttons animate inside stable hit targets.
for (const [width,height] of [[1200,780],[1000,420]]) {
  const render=createRenderer(scene,software,font)
  const frame=(kind=1,x=0,y=0,phase=0)=>render({width,height,kind,x,y,flags:32|(phase<<16)})
  function settle() {
    let result
    for(let i=0;i<24;i++)result=frame(17,16)
    return result
  }
  frame()
  if(width===1000)frame(6,4)
  for(const id of [93,90,900,910]) {
    const initial=frame()
    const bounds=f=>{
      const {x,y,w,h}=f.controls.find(c=>c.id===id)
      return [x,y,w,h]
    }
    const [x,y,w,h]=bounds(initial)
    const cx=x+Math.floor(w/2),cy=y+Math.floor(h/2)
    const edges=f=>{
      const rgba=new Uint32Array(f.pixels.buffer,f.pixels.byteOffset,f.width*f.height)
      return [rgba[cy*f.width+x-1],rgba[cy*f.width+x+w],rgba[(y-1)*f.width+cx],rgba[(y+h)*f.width+cx]]
    }
    const idle=edges(initial)
    frame(1,cx,cy,1)
    const hovered=settle()
    assert.deepEqual(bounds(hovered),[x,y,w,h])
    assert(edges(hovered).every((value,i)=>value!==idle[i]),"clipped button "+id)
    frame(1,0,0,4)
    assert.deepEqual(edges(settle()),idle)
    if(id===900||id===910) {
      // A separately painted selection would remain at the original top edge.
      const top=f=>new Uint32Array(f.pixels.buffer,f.pixels.byteOffset,f.width*f.height)[y*f.width+cx]
      const normal=top(frame())
      assert.notEqual(normal,idle[2])
      frame(1,cx,cy,2)
      const pressed=settle()
      assert.deepEqual(bounds(pressed),[x,y,w,h])
      assert.equal(top(pressed),idle[2],"stationary selection under button "+id)
      frame(1,cx,cy,3)
      frame(1,0,0,4)
      assert.equal(top(frame(17,1000)),normal)
    }
  }
  // The theme switch rests flush against the right end of its hit box.
  // Both edges of the 42 DIP track must be free to grow past it.
  const idle=frame(17,500)
  const {x,y,w,h}=idle.controls.find(c=>c.id===4)
  const cx=x+w-21,cy=y+Math.floor(h/2)
  const edges=f=>{
    const rgba=new Uint32Array(f.pixels.buffer,f.pixels.byteOffset,f.width*f.height)
    const p=cy*f.width+cx
    return [rgba[p-23],rgba[p+22]]
  }
  const rest=edges(idle)
  function hover(dx){
    frame(1,cx+dx,cy,1)
    return edges(frame(17,400)).map((color,i)=>color!==rest[i])
  }
  assert.deepEqual(hover(0),[true,true])
  assert.deepEqual(hover(-16),[true,false])
  assert.deepEqual(hover(16),[false,true])
  frame(1,0,0,4)
  assert.deepEqual(edges(frame(17,400)),rest)
}
// The hex examples initialize their shared sample data on each page change.
send(7,5,"HexEditor")
click(30)
assert.equal(get(130).name,"89")
const hexSelection=()=>controls.filter(c=>c.role===10&&c.flags&2).map(c=>c.name).join(" ")
assert.equal(hexSelection(),"49 44 41 54")
assert(controls.some(c=>c.name==="IDAT"))
for(const header of ["Offset","00","0F","ASCII"])assert(controls.some(c=>c.role===2&&c.name===header))
assert.equal(get(194).value,"JAL:hex00000040")
// Gutter clicks keep the selection. Bookmarks follow offsets, even when
// two of them share a row, and never overwrite a byte or its colour.
const bookmarkRow=id=>{
  const x=get(get(id).parent).x+9,y=get(id).y+3
  send(11,x,"",y)
  send(12,x,"",y)
}
assert(get(194).flags&16)
assert(get(123).flags&2)
bookmarkRow(130)
assert.equal(get(123).name,"书签 2")
assert.equal(hexSelection(),"49 44 41 54")
click(125)
assert.equal(hexSelection(),"89")
click(124)
assert.equal(hexSelection(),"49")
click(195)
send(8,195)
send(10,113,"",2)
assert.equal(get(123).name,"书签 3")
assert(get(195).flags&16)
send(10,113,"",1)
assert.equal(hexSelection(),"49")
send(10,113)
assert.equal(hexSelection(),"44")
click(123)
assert(!(get(195).flags&16))
bookmarkRow(194)
bookmarkRow(130)
assert.equal(get(123).name,"书签 0")
assert(get(124).flags&1 && get(125).flags&1)
click(90)
assert.equal(get(123).name,"书签 1")
const hexTrack=()=>controls.find(c=>c.value.startsWith("十六进制编辑器滚动条\t"))
const hexOffset=()=>Number(hexTrack().value.split("\t")[3])
const hexLimit=()=>Number(hexTrack().value.split("\t")[2])
assert.equal(hexOffset(),0)
assert(hexLimit()>0)
assert.equal(Number(hexTrack().value.split("\t")[5]),get(130).parent)
send(8,hexTrack().id)
send(10,40)
assert.equal(hexOffset(),1)
assert.equal(get(130).value,"JAL:hex00000010")
assert.equal(hexSelection(),"49 44 41 54")
send(10,35)
assert.equal(hexOffset(),hexLimit())
assert(controls.some(c=>c.value==="JAL:hex0000021F"&&c.name==="FF"))
assert(get(92).flags&1)
const hexRailId=hexTrack().id
// A tall 16-column viewport used to exhaust the shared control tree.
// Exercise both the filtered directory and a full page of search results.
for (const query of ["HexEditor","e"]) {
  send(7,5,query)
  for ([width,height] of [[1080,1080],[1040,1200],[1120,1440],[1220,1200],[1034,1080],[1035,1080]]) {
    send(15)
    assert.equal(hexTrack().id,hexRailId)
    assert.equal(hexOffset(),hexLimit())
    assert(controls.some(c=>c.value==="JAL:hex0000021F"))
    assert(get(120)&&get(121)&&get(90)&&get(941))
    assert(controls.length<=512)
  }
}
send(7,5,"HexEditor")
width=375;height=640
send(15)
assert.equal(hexTrack().id,hexRailId)
assert.equal(hexOffset(),hexLimit())
send(10,38)
assert.equal(hexOffset(),hexLimit()-1)
width=1280;height=800
send(15)
send(10,36)
assert.equal(hexOffset(),0)
assert.equal(hexSelection(),"49 44 41 54")
send(9,hexTrack().id)
// Redraw at the new size can precede the host's resize event.
click(194)
send(8,194)
width=375;height=640
send()
const moved=controls.find(c=>c.role===10&&c.flags&4)
assert.equal(moved.value,"JAL:hex00000040")
assert(moved.flags&16)
send(8,moved.id)
send(10,39,"",1)
assert.equal(hexSelection(),"49 44")
width=1280;height=800
send(15)
click(90)
click(145)
assert.equal(get(120).value,"52")
send(7,120,"G1")
assert(get(121).flags&1)
assert.equal(get(145).name,"52")
send(7,120,"AF")
click(121)
assert.equal(get(145).name,"AF")
send(8,145)
send(10,39,"",1)
assert.equal(hexSelection(),"AF 00")
assert(get(146).flags&4)
send(10,35)
assert.equal(hexSelection(),"FF")
assert.equal(hexOffset(),hexLimit())
assert(get(92).flags&1)
send(10,36)
assert.equal(hexSelection(),"89")
assert(get(91).flags&1)
click(92)
assert.notEqual(get(130).value,"JAL:hex00000000")
click(91)
assert.equal(get(145).name,"AF")
click(90)
assert.equal(get(145).name,"52")
assert.equal(hexSelection(),"49 44 41 54")
send(7,5,"NumberBox")
click(30)
send(7,5,"HexEditorTextView")
click(30)
assert.equal(get(145).name,"52")
assert(!get(121))
send(14,0,"",24)
assert.equal(hexOffset(),1)
assert.equal(hexSelection(),"49 44 41 54")
send(7,5,"LineChart")
click(30)
// One field owns the hint, text layout and caret. The magnifier falls
// inside the editor, but the clear action has its own hit target.
click(6)
const search=get(5),group=get(60003)
assert.equal(search.parent,group.id)
assert.equal(search.field.hint,"搜索控件或分类")
assert(!get(16)&&!get(6))
assert(search.x<=group.x+12)
const textLeft=c=>c.x+(c.field.horizontal&65535)
assert.equal(textLeft(search),group.x+38)
send(8,5)
send(7,5,"输入")
assert.equal(get(5).value,"输入")
assert.equal(textLeft(get(5)),textLeft(search))
assert(get(5).x+get(5).w<=get(6).x)
assert.equal(get(6).value,"清空搜索")
assert(get(30)&&!get(18))
send(10,27)
assert.equal(get(5).value,"")
assert.equal(get(5).w,search.w)
assert(get(5).flags&4)
assert(!get(6))
for(const query of ["devtool","DevToolsActionButton","DevToolsColorSampleView","诊断部件"]){
  send(7,5,query)
  assert(get(18)&&!get(30),query)
}
send(7,5,"no-such-control")
assert(get(18)&&!get(30))
click(22)
assert.equal(get(5).value,"")
assert(get(5).flags&4)
const row=get(31)
assert(row.flags&32)
assert.equal(row.x,get(60003).x)
send(11,row.x+20,"",row.y+12)
send(12,row.x+20,"",row.y+12)
assert.equal(get(9).name,"Calendar")
// A short landscape window still needs six complete weeks of day buttons.
width=520
height=420
send(15)
assert(get(118).h>=24&&get(130).h>=20)
assert(get(4))
width=1920
height=1080
send(15)
for(const type of ["DocumentPage","Article"]){
  send(7,5,type)
  click(30)
  assert.equal(get(9).name,type)
  const pt=get(130).size
  click(121)
  assert(get(130).size>pt)
}
width=1280
height=800
send(15)
click(6)
const last=controls.filter(c=>c.id>=30&&c.id<50).at(-1)
send(8,last.id)
send(10,40)
const focused=controls.find(c=>c.id>=30&&c.id<50&&c.flags&4)
assert(focused&&focused.h===37)
send(8,focused.id)
send(10,38)
assert(controls.some(c=>c.name===last.name&&c.flags&4))
send(10,36)
assert(get(30).flags&4)
click(30)
const navBounds=()=>[900,901,902].map(id=>{
  const {x,y,w,h,flags}=get(id)
  assert.equal(flags&40,40)
  assert(y>=5&&h<=42)
  return [x,y,w,h]
})
const nav=navBounds()
click(901)
assert.deepEqual(navBounds(),nav)
assert(get(901).flags&2)
click(902)
assert(get(930))
assert.equal(get(950).role,10)
assert(get(950).flags&32)
assert.equal(get(950).x+12,get(945).x)
assert.equal(get(931).value,"上一课")
assert.equal(get(932).value,"下一课")
assert(get(931).flags&1)
assert(!(get(932).flags&1))
click(932)
assert(!(get(931).flags&1))
click(931)
assert(get(931).flags&1)
click(901)
assert.equal(controls.filter(c=>c.id>=10 && c.id<19).length,9)
assert.equal(get(3).flags&2,2)
click(60)
click(72)
assert.equal(get(200).name,"1")
assert.equal(get(207).name,"65")
select(7)
assert.equal(get(42).name,"65")
send(10,27)
assert(get(17).flags&4)
click(7)
assert.equal(get(207).name,"60")
for(let i=0;i<9;i++) {
  select(i)
  const example=get(83).value
  assert.match(example,/use Std\.UI\.View as UI;/)
  assert.doesNotMatch(example,/\b(?:frame|tree)\b/)
  assert(example.includes(get(100).name))
  assert.match(get(100).value,/^JAL1[A-F0-9]{96}[A-P]+$/)
  click(81)
  assert(example.includes(get(100).name))
  assert.match(get(100).value,/^JAL1[A-F0-9]{96}[A-P]+$/)
  const demo=createRenderer(compile(example,"wasm32",options),software,font)
  const id=[60,61,62,63,64,66,69,72,73][i]
  const frame=demo({width,height})
  assert(frame.controls.some(c=>c.id===id))
  const act=()=>demo({width,height,kind:i===1?7:6,x:id,text:i===1?"明天":""})
  const image=f=>Buffer.from(new Uint8Array(f.pixels.buffer,f.pixels.byteOffset,f.pixels.byteLength))
  const original=image(frame)
  const changed=act()
  const after=image(changed)
  const repaint=demo({width,height,kind:15})
  assert.deepEqual(repaint.controls,changed.controls,"persist state across repaint "+i)
  if(i===0)assert.equal(act().controls.find(c=>c.id===90).name,"2")
  if(i===1)assert.equal(repaint.controls.find(c=>c.id===61).value,"明天")
  if(i>=2&&i<=6){
    assert.equal(!!(repaint.controls.find(c=>c.id===id).flags&2),i!==3&&i!==4)
    if(i<=4)assert.equal(!!(act().controls.find(c=>c.id===id).flags&2),i!==2)
  }
  if(i===7||i===8){
    assert(!after.equals(original))
    assert(after.equals(image(repaint)),"value must survive repaint "+i)
    assert(!after.equals(image(act())),"second action must advance "+i)
  }
  if(i===1) send(7,id,"明天")
  else click(id)
  if(i===0)assert.equal(get(42).name,"1")
  if(i===1)assert.equal(get(42).name,"6")
  if(i>=2&&i<=6)assert.equal(!!(get(id).flags&2),i!==3&&i!==4)
  if(i===7)assert.equal(get(42).name,"65")
  if(i===8)assert.equal(get(42).name,"70%")
  click(50)
  if(i===0)assert.equal(get(42).name,"0")
  if(i===1)assert.equal(get(61).value,"你好，Jalium")
  if(i===7)assert.equal(get(42).name,"60")
}
for ([width,height] of [[280,480],[520,306],[390,740],[900,560],[1360,820],[1920,1080]]) {
  send(15)
  for(let i=0;i<9;i++) {
    select(i)
    click(81)
    if(get(82))click(82)
    click(4)
    assert(get(10+i).flags&4)
  }
  click(3)
}
console.log("ok  Gallery, 9 interactive examples, 6 viewport sizes")
