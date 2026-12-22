import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {openCompiler,targets} from "../web/compiler.mjs"
import {createRenderer} from "../ui/web/runtime.mjs"
import {machine} from "./isa/host.mjs"

const file=name=>readFileSync(new URL("../"+name,import.meta.url))
const compile=await openCompiler(file("bin/jalc.wasm"))
const seed=await openCompiler(file("bin/j0.wasm"),file("bin/jalc.j0"))
const stdlib=file("stdlib/Std.UI.jalpkg"),core=file("stdlib/Std.jalpkg")
const source=file("examples/ui/bay/main.jal")
// These headless protocol tests have no font service. Glyph rendering is tested in live windows.
const font=Buffer.alloc(2048+512*512).fill(255,2048,2052),software=file("ui/web/software.wasm")
function words(...args){
  const buf=Buffer.alloc(4*args.length)
  args.forEach((v,i)=>buf.writeUInt32LE(v,i*4))
  return buf
}
function event(kind,state=0,x=0,y=0){
  return words(0x31554a00+kind,320,320,x,y,1000,0,state)
}
const input=Buffer.concat([event(1),event(2,0,201,250),event(3,1),event(4)])
function wasm(program,bytes=Buffer.alloc(0)){
  let i=0
  const out=[]
  const app=new WebAssembly.Instance(new WebAssembly.Module(program),{env:{
    sys:()=>{throw Error("unexpected system call")},read:()=>bytes[i++]??256, write:b=>out.push(b)
  }})
  return {status:app.exports.main(),stdout:Buffer.from(out)}
}
assert.throws(()=>compile(source,"wasm32",{stdlib:core}))
for(const release of [false,true]){
  const options={stdlib,release}
  const program=compile(source,"wasm32",options)
  assert.equal(wasm(program).status,69)
  assert.equal(wasm(program,input.subarray(0,31)).status,65)
  assert.equal(wasm(program,event(5)).status,65)
  assert.equal(wasm(compile("use Std.UI.Drawing; buffer a[47]; main={do Drawing.beginFrame(edit a,0,0)?; Drawing.rect(edit a,0,0,1,1,0)?;}", "wasm32",options)).status,75)
  const {status,stdout}=wasm(program,input)
  assert.equal(status,0)
  let offset=0
  for(const state of [0,1,0]){
    assert.equal(stdout.toString("ascii",offset+4,offset+8),"JUI1")
    assert.equal(stdout.readUInt32LE(offset+8),state)
    offset+=stdout.readUInt32LE(offset)
  }
  assert.equal(offset,stdout.length)
  for(const [target,tag] of Object.entries(targets)){
    if(!"mdalwvb".includes(tag))continue
    const bytes=Buffer.from(compile(source,target,options))
    assert(bytes.equals(Buffer.from(seed(source,target,options))),target)
    assert.deepEqual(compile("main=42;",target,options),compile("main=42;",target,{stdlib:core,release}))
    if(tag!=="b"){
      const actual=machine(target,bytes)(input)
      assert.equal(actual.status,0,target)
      assert(actual.stdout.equals(stdout),target)
    }
  }
  console.log("ok  UI",release?"release":"debug","seed and self, seven targets, six ISA observers, click, activation, close")
}
const sw=new WebAssembly.Module(software)
assert.deepEqual(WebAssembly.Module.imports(sw),[])
const cpu=new WebAssembly.Instance(sw).exports
new Uint8Array(cpu.memory.buffer,cpu.atlas(),font.length).set(font)
function batch(...ops){
  const data=Buffer.concat([words(0,0x3149554a,0,0xff000000),...ops])
  data.writeUInt32LE(data.length,0)
  new Uint8Array(cpu.memory.buffer,cpu.batch(),data.length).set(data)
  return cpu.render(data.length,4,4,4,4)
}
const rect=(color,r=0)=>words(1,0,0,4,4,color,color,r)
const clip=words(2,1,1,2,2,0,0,0),pop=words(3,0,0,0,0,0,0,0)
const pixels=ptr=>Buffer.from(cpu.memory.buffer,ptr,64)
const red=pixels(batch(clip,rect(0x80ff0000),pop))
for(let i=0;i<16;i++)assert.equal(red.readUInt32LE(i*4),[5,6,9,10].includes(i)?0xff000080:0xff000000)
const round=pixels(batch(rect(0xffffffff,2)))
assert(round[0]>0&&round[0]<255&&round[20]===255)
const text=words(4,0,0,2,18,0xffffffff,0,0)
for(const ops of [[clip],[pop],[words(1)],[words(5,0,0,0,0,0,0,0)],
  [text,Buffer.of(0xc0,0x80)],[text,Buffer.of(0xc2)],[...Array(17).fill(clip),...Array(17).fill(pop)]])
  assert.equal(batch(...ops),0)
assert.equal(cpu.render(262145,1,1,1,1),0)
assert.equal(cpu.render(16,1,1,8192,8192),0)
const renderer=createRenderer(compile(source,"wasm32",{stdlib,release:true}),software,font)
for(const [width,height,scale] of [[280,240,1],[4096,240,1],[900,560,1.25],[360,640,2],[280,4096,1]]){
  const frame=renderer({width,height,scale})
  assert(frame.bytes<=262144)
  assert.equal(frame.pixels.length,Math.round(width*scale)*Math.round(height*scale)*4)
}
assert.throws(()=>renderer({width:4096,height:4096,scale:2}),RangeError)
renderer({kind:4,width:320,height:320})
assert.throws(()=>renderer({width:320,height:320}),/关闭/)
console.log("ok  clipped alpha, rounding, invalid commands and UTF-8, bounded raster and memory growth")

// UI programs can use the same capability adapter as M10 console modules.
const withSystem=compile(`use Std.System; use Std.UI.Drawing; use Std.UI.Window;
buffer f[16];
main={
    e=Window.receive()?;
    e.kind==Window.closing => 0;
    do Drawing.beginFrame(edit f,System.platform(),0xff112233)?;
    do Window.present(f)?;
    0;
}`,"wasm32",{stdlib})
for(const platform of [4,5]){
  const render=createRenderer(withSystem,software,font,{platform})
  assert.equal(render({width:4,height:4}).state,platform)
  render({kind:4,width:4,height:4})
}
console.log("ok  UI with M10 browser and Node system capabilities")

// M14. The same event log must yield identical frames on every target.
const prism=file("examples/ui/prism/main.jal"),animation=file("tests/ui-animation.jal")
const demo=(kind,x,state)=>words(0x31554a00+kind,375,640,x,0,1000,0,state)
const motion=Buffer.concat([demo(1,0,0),demo(6,32,66),demo(17,1200,82),demo(6,32,82),event(4)])
const card=file("examples/ui/postcard/main.jal"),unit=file("tests/ui-controls.jal")
const caption=Buffer.from("风吹过山海 👩‍💻")
const edit=Buffer.concat([words(0x31554a07,320,500,7,caption.length,1000,0,12),caption])
const mobile=(kind,x=0,y=0)=>words(0x31554a00+kind,320,500,x,y,2000,32,12)
const log=Buffer.concat([words(0x31554a01,320,500,0,0,1000,0,0),edit,
  mobile(18),mobile(19),mobile(20,15,caption.length),caption,mobile(21,16,1),
  words(0x31554a06,320,500,11,0,1000,0,12),event(4)])
for(const release of [false,true]){
  const opts={stdlib,release}
  for(const [src,data] of [[unit,Buffer.alloc(0)],[card,log],[animation,Buffer.alloc(0)],[prism,motion]]){
    const expected=wasm(compile(src,"wasm32",opts),data)
    assert.equal(expected.status,0)
    for(const [target,tag] of Object.entries(targets)){
      if(!"mdalwvb".includes(tag))continue
      const image=Buffer.from(compile(src,target,opts))
      assert(image.equals(Buffer.from(seed(src,target,opts))),target+" seed")
      if(tag!=="b"){
        const result=machine(target,image)(data)
        assert.equal(result.status,0,target)
        assert(result.stdout.equals(expected.stdout),target+" event log")
      }
    }
  }
  console.log("ok  M14/M15",release?"release":"debug","layout, clipping, capture, focus, controls, animation clocks and material frames on seven targets")
}
const program=compile(card,"wasm32",{stdlib,release:true})
const render=()=>createRenderer(program,software,font)
const one=render(),two=render(),size={width:375,height:640}
const textOf=f=>f.controls.find(c=>c.role===5).value
assert.equal(textOf(one(size)),"山海之间")
assert.equal(textOf(one({...size,kind:7,x:7,text:caption.toString()})),caption.toString())
assert.equal(textOf(two(size)),"山海之间")
two({...size,kind:4})
assert.equal(textOf(one({...size,kind:15,width:900})),caption.toString())
assert.equal(one({...size,kind:6,x:12}).state,14)
assert.equal(one({...size,kind:6,x:13}).state,10)
assert.equal(textOf(one({...size,kind:6,x:14})),"山海之间")
assert.throws(()=>one({...size,kind:7,x:7,text:"测".repeat(1400)}),RangeError)
for(const [width,height] of [[280,480],[375,640],[710,540],[1120,760],[1600,900]]){
  const f=one({width,height})
  for(const c of f.controls)assert(c.x+c.w<=width&&c.y+c.h<=height)
  assert.equal(new Set(f.controls.map(c=>c.id)).size,f.controls.length)
}
const widget=(id,parent=0)=>Buffer.concat([words(6,0,0,4,4,id|parent<<16,1|16<<16,1,0xff000000,0),Buffer.of(65)])
assert(batch(widget(1),widget(2,1)))
assert.equal(cpu.controlCount(),2)
for(const commands of [[widget(0)],[widget(2,1)],[widget(1),widget(1)],[widget(1).subarray(0,40)]])
  assert.equal(batch(...commands),0)
assert.equal(wasm(program,edit.subarray(0,-1)).status,65)
const docs=render()
const action=(kind,x=0,text="")=>docs({...size,flags:32,kind,x,text})
assert(!one(size).controls.some(c=>c.role>=14))
assert.deepEqual(action(1).controls.filter(c=>c.role>=14).map(c=>c.role),[14,15])
const limit="字".repeat(1365)+"!"
assert.equal(textOf(action(20,15,limit)),limit)
assert.equal(textOf(action(21,16)),limit)
assert.equal(textOf(action(18)),limit)
assert.equal(action(19).controls.find(c=>c.role===15).value,limit)
assert.equal(textOf(action(20,15)), "")
assert.throws(()=>action(20,15,"a\0b"),RangeError)
assert.throws(()=>action(20,15,limit+"!"),RangeError)
console.log("ok  M16 document grants, maximum size, empty file and lifecycle")
console.log("ok  independent windows, committed Chinese, resize, invalid nodes and truncated payloads")
