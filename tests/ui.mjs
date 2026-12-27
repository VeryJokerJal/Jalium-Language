import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {openCompiler,targets} from "../web/compiler.mjs"
import {buildScene} from "../tools/ui-scene.mjs"
import {emulateScene} from "./isa/scene.mjs"
import {createRenderer,sceneMemory} from "../ui/web/runtime.mjs"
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
// Use the actual in-process event storage on Wasm and all native CPUs.
function wasm(program) {
  const mod=new WebAssembly.Module(sceneMemory(program))
  assert.ok(WebAssembly.Module.imports(mod).every(f=>f.module==="env"&&f.name==="sys"))
  const app=new WebAssembly.Instance(mod,{env:{sys:()=>assert.fail("unexpected system call")}}).exports
  return {main:app.main,memory:new Uint8Array(app.memory.buffer)}
}
function drive({main,memory},events){
  const frames=[],fields=new Uint32Array(memory.buffer,memory.byteOffset+1048576,16)
  for(const [kind,w,h,x=0,y=0,scale=1000,flags=0,text=Buffer.alloc(0)] of events){
    fields.set([kind,w,h,x,y,scale,flags,text.length])
    fields[9]=0
    memory.set(text,1048576+64)
    assert.equal(main(),0)
    assert.equal(fields[0],0)
    const length=fields[9]
    if(kind===4)assert.equal(length,0)
    else{
      assert.ok(length>=16&&length<=262144)
      const frame=Buffer.from(memory.subarray(1048576+4160,1048576+4160+length))
      assert.equal(frame.readUInt32LE(),length)
      assert.equal(frame.toString("ascii",4,8),"JUI1")
      assert.equal(frame.readUInt32LE(8),fields[8])
      frames.push(frame)
    }
  }
  return frames
}
async function checkTargets(src,events,release){
  const opts={stdlib,release}
  const expected=events?drive(wasm(compile(src,"wasm32",opts)),events):[]
  for(const [target,tag] of Object.entries(targets)){
    if(!"mdalwvb".includes(tag))continue
    const image=Buffer.from(compile(src,target,opts))
    assert(image.equals(Buffer.from(seed(src,target,opts))),target+" seed")
    if(events){
      const scene=await buildScene(src,target,release)
      const app=tag==="b"?wasm(scene):emulateScene(scene,target)
      assert.deepEqual(drive(app,events),expected,target+" scene frames")
    }else assert.equal(tag==="b"?wasm(image).main():machine(target,image)().status,0,target)
  }
  return expected
}
assert.throws(()=>compile(source,"wasm32",{stdlib:core}))
for(const release of [false,true]){
  const options={stdlib,release}
  // Loading Surfaces after Memory must not rebind Memory.View.
  const viewport="use Std.Memory; use Std.UI.Surfaces as S; main={v=S.view(200,300,1)?;v.x;}"
  assert.deepEqual(seed(viewport,"wasm32",options),compile(viewport,"wasm32",options))
  const inbox=wasm(compile(`use Std.UI.Window; use Std.UI.Drawing;
buffer input[4]; buffer out[16];
main noalloc={
    e=Window.receive()?;
    e.x==1=>Window.readText(e,edit input)?;
    do Drawing.beginFrame(edit out,0,0)?;
    do Window.present(out)?;
    0;
}`,"wasm32",options))
  const meta=new Uint32Array(inbox.memory.buffer,1048576,16)
  for(const [x,bytes,status] of [[1,[65,66,67],3],[1,[65,0,67],65],[1,[0xff],65],[1,[1,2,3,4,5],75],[0,[1,2,3,4,5],0]]){
    meta.set([7,320,320,x,0,1000,0,bytes.length,0,0])
    const text=inbox.memory.subarray(1048576+64,1048576+64+bytes.length)
    text.set(bytes)
    assert.equal(inbox.main(),status)
    assert.ok(text.every(byte=>byte===0))
    assert.equal(meta[10],0)
  }
  // The host may intercept F3/F12 only when both switches agree. A
  // scene has to opt in and it has to have been built in debug mode.
  for(const optIn of [false,true]){
    const scene=await buildScene(`use Std.UI.Window; use Std.UI.Drawing;
buffer out[16];
main noalloc={
    e=Window.receive()?;
    ${optIn?"do Window.useDeveloperTools();":""}
    do Drawing.beginFrame(edit out,0,0)?;
    do Window.present(out)?;
    0;
}`,"wasm32",release)
    const frame=createRenderer(scene,software,font)({kind:1,width:320,height:320})
    assert.equal(frame.developerTools,optIn&&!release)
  }
  // Force a memory.grow during a frame. A detached input header must
  // not hide the completed frame or break the next event.
  const streamScene=size=>`use Std.IO.Stream; use Std.Memory.Heap;
use Std.UI.Window as W; use Std.UI.Drawing as D;
buffer frame[16];
main={
    e=W.receive()?;
    s=Stream.memory(0)?;
    do Stream.setLength(s,${size})?;
    do Stream.writeAll(s,"world")?;
    do Stream.seek(s,0)?;
    Stream.readByte(s)?!='w' => 1;
    do Stream.close(s)?;
    do D.beginFrame(edit frame,42+Heap.count(),0xff181818)?;
    do W.present(frame)?;
    0;
}`
  const growing=createRenderer(await buildScene(streamScene(131073),"wasm32",release),software,font)
  for(const kind of [1,2])assert.equal(growing({kind,width:320,height:320}).state,42)
  for(const target of ["windows-x64","windows-arm64"]){
    const scene=emulateScene(await buildScene(streamScene(16),target,release),target)
    const frames=drive(scene,[[1,320,320],[2,320,320]])
    assert.deepEqual(frames.map(f=>f.readUInt32LE(8)),[42,42])
  }
  const program=compile(source,"wasm32",options)
  const app=wasm(program),fields=new Uint32Array(app.memory.buffer,1048576,16)
  assert.equal(app.main(),69)
  for(const args of [[5,320,320,0,0,1000],[1,0,320,0,0,1000],[1,320,320,0,0,8001]]){
    fields.set(args)
    assert.equal(app.main(),65)
  }
  assert.equal(wasm(compile("use Std.UI.Drawing; buffer a[47]; main={do Drawing.beginFrame(edit a,0,0)?; Drawing.rect(edit a,0,0,1,1,0)?;}", "wasm32",options)).main(),75)
  const frames=await checkTargets(source,[[1,320,320],[2,320,320,201,250],[3,320,320],[4,320,320]],release)
  assert.deepEqual(frames.map(f=>f.readUInt32LE(8)),[0,1,0])
  for(const [target,tag] of Object.entries(targets)){
    if("mdalwvb".includes(tag))assert.deepEqual(compile("main=42;",target,options),compile("main=42;",target,{stdlib:core,release}))
  }
  console.log("ok  UI",release?"release":"debug","seed and self, seven targets, six ISA observers, click, activation, close")
}
for(const target of ["wasm32","linux-arm64","windows-x64"]){
  for(const op of ["read==0=>1;", "write 42;"]){
    const src=Buffer.from("use Std.UI.Window; main={e=Window.receive()?; "+op+" e.kind;}")
    await assert.rejects(buildScene(src,target,true),/Standard streams/)
  }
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
// Command 10 replaces the original per-column sequence. Check exact pixels
// including fractional coverage, clipping, area fill and non-integer DPI.
for(const module of [sw,new WebAssembly.Module(file("ui/web/software-basic.wasm"))]){
  const raster=new WebAssembly.Instance(module).exports
  function render(ops,scale=1){
    const bytes=Buffer.concat([words(0,0x3149554a,0,0xff142131),...ops])
    bytes.writeUInt32LE(bytes.length)
    new Uint8Array(raster.memory.buffer,raster.batch(),bytes.length).set(bytes)
    const w=128*scale,h=80*scale
    const ptr=raster.render(bytes.length,128,80,w,h)
    return ptr?Buffer.from(new Uint8Array(raster.memory.buffer,ptr,w*h*4)):null
  }
  const ink=0xff339af0,rgb=ink&0xffffff
  const segment=(dx,y,end,base)=>words(10,2,y,dx,end,ink,3|(74<<16),base)
  for(const [dx,y,end] of [[116,5,72],[83,71,24],[7,60,10],[90,37,37],[1,3,74]]){
    for(const base of [0,69]){
      const ops=[],spread=Math.floor(Math.abs(y-end)/dx/2)
      for(let j=0;j<dx;j++){
        const x=j+2,v=Math.floor((y*(dx-j)+end*j)*256/dx),mid=v>>>8,f=v&255
        const t=Math.max(3,mid-1-spread),d=Math.min(74,mid+2+spread)
        const add=(p,n,a,b=a)=>ops.push(words(1,x,p,1,n,a,b,0))
        if(base>mid)add(mid,base-mid,0x44000000+rgb,rgb)
        add(t,1,(255-f)*0x1000000+rgb)
        if(d>t+1)add(t+1,d-t-1,ink)
        if(f)add(d,1,f*0x1000000+rgb)
      }
      for(const scale of [1,1.25,2]){
        const area=words(2,3,4,100,65,0,0,0)
        const expected=render([area,...ops,pop],scale)
        assert(expected)
        assert.deepEqual(render([area,segment(dx,y,end,base),pop],scale),expected)
      }
    }
  }
  for(const bad of [segment(0,9,10,0),segment(4097,8,8,0),segment(2,1,6,0),segment(4,8,75,0),
    segment(9,20,22,2),words(10,65535,5,2,5,ink,8<<16,0),words(10,1,1,1,1,1,2<<16,0)])
    assert.equal(render([bad]),null)
  assert.equal(render([segment(4096,6,73,70),segment(4096,6,73,70)]),null)
  // Unsnapped strip anchors and transformed endpoints, measured against
  // an independent device-space distance function including clip fringes.
  const area=(p,lo,hi)=>Math.max(0,Math.min(p+1,hi)-Math.max(p,lo))
  for(const [x,y,u,v,weight,color] of [
    [0,0,31,31,1,ink],[11,70,119,3,2,0x80d9a074],[55,6,27,79,4,ink],
    [105,69,4,31,3,0x4800ff77],[64,74,62,2,1,ink],[0,0,1,79,8,ink]
  ]){
    const steep=Math.abs(y-v)>Math.abs(x-u)
    for(const scale of [1,1.25,2,2.75]){
      const scissor=words(2,0,0,104,72,0,0,0)
      const actual=render([scissor,words(11,x,y,u,v,color,weight,0),pop],scale)
      const base=render([],scale),solid=render([words(1,0,0,128,80,color,color,0)],scale)
      const dx=(u-x)*scale,dy=(v-y)*scale
      const left=(x+(steep?weight:1)*.5)*scale,top=(y+(steep?1:weight)*.5)*scale
      for(let j=0;j<80*scale;j++)for(let i=0;i<128*scale;i++){
        const a=i+.5-left,b=j+.5-top
        const t=Math.max(0,Math.min(1,(a*dx+b*dy)/(dx*dx+dy*dy)))
        const m=area(i,0,104*scale)*area(j,0,72*scale)
        const k=m*Math.max(0,Math.min(1,weight*scale/2+.5-Math.hypot(a-t*dx,b-t*dy)))
        const p=(j*128*scale+i)*4
        for(let c=p;c<p+3;c++) {
          const expected=Math.round(base[c]+(solid[c]-base[c])*k)
          if(Math.abs(expected-actual[c])>2)
            assert.fail("smooth stroke "+[x,y,u,v,weight,scale,i,j,expected,actual[c]])
        }
      }
      assert.deepEqual(render([scissor,words(11,u,v,x,y,color,weight,0),pop],scale),actual)
    }
  }
  // Device-space cap distance is compared to an independent Euclidean
  // reference. Reversal is exact and coverage is clipped in both axes.
  for(const scale of [1,1.25,2,2.75])for(const [x,y,u,v,weight] of [
    [10,12,15,17,2],[9,3,3,39,1],[7,14,23,14,3],[4,4,4,4,12],[9,47,1,4,2],
    [3.5,12.125,20.5,38.75,4],[9.015625,35.984375,20.78125,5.5,1],[3.25,6.75,3.25,6.75,5]
  ]){
    const scissor=words(2,3,4,20,36,0,0,0)
    const op=(x,y,u,v)=>{
      const frac=(x*64&63)<<8|(y*64&63)<<14|(u*64&63)<<20|(v*64&63)<<26
      return words(11,x|0,y|0,u|0,v|0,ink,(weight|frac)>>>0,frac?3:2)
    }
    const actual=render([scissor,op(x,y,u,v),pop],scale)
    assert(actual)
    assert.deepEqual(render([scissor,op(u,v,x,y),pop],scale),actual)
    const w=128*scale,dx=(u-x)*scale,dy=(v-y)*scale
    const base=render([],scale)
    const expected=Buffer.from(base)
    const solid=render([words(1,0,0,128,80,ink,ink,0)],scale)
    for(let j=0;j<80*scale;j++)for(let i=0;i<w;i++){
      const coverage=area(i,3*scale,23*scale)*area(j,4*scale,40*scale)
      const a=i+.5-x*scale,b=j+.5-y*scale
      const t=Math.max(0,Math.min(1,(a*dx+b*dy)/(dx*dx+dy*dy||1)))
      const k=coverage*Math.max(0,Math.min(1,weight*scale/2+.5-Math.hypot(a-t*dx,b-t*dy)))
      const p=(j*w+i)*4
      for(let c=p;c<p+3;c++)expected[c]=Math.round(base[c]+(solid[c]-base[c])*k)
    }
    for(let i=0;i<expected.length;i++)if(Math.abs(expected[i]-actual[i])>2)
      assert.fail("round stroke "+[x,y,u,v,weight,scale,i,expected[i],actual[i]])
  }
  for(const scale of [1,1.25,2,2.75]){
    const shape=words(12,8,8,64,48,ink,2,12)
    const pixels=render([shape],scale)
    const empty=render([],scale)
    const solid=render([words(1,0,0,128,80,ink,ink,0)],scale)
    const expected=Buffer.from(empty)
    const sat=v=>Math.min(1,Math.max(0,v))
    // The two-DIP stroke is centred one DIP in from the outer edge.
    // Its centre line has an eleven-DIP radius and unchanged arc centres.
    const distance=(i,j)=>{
      const x=Math.abs(i+.5-40*scale)-20*scale,y=Math.abs(j+.5-32*scale)-12*scale
      return Math.hypot(Math.max(x,0),Math.max(y,0))+Math.min(0,Math.max(x,y))-11*scale
    }
    for(let j=8*scale;j<56*scale;j++)for(let i=8*scale;i<72*scale;i++){
      const d=distance(i,j)
      const aa=Math.max(.0001,Math.hypot(distance(i^1,j)-d,distance(i,j^1)-d))
      const t=sat(.5-(Math.abs(d)-scale)/aa)
      const k=t*t*(3-2*t)
      const start=(j*128*scale+i)*4
      for(let c=start;c<start+3;c++)expected[c]=Math.round(empty[c]+(solid[c]-empty[c])*k)
    }
    assert(pixels)
    for(let c=0;c<pixels.length;c++)assert(Math.abs(pixels[c]-expected[c])<=1)
    const cut=words(2,15,9,32,36,0,0,0)
    const clipped=render([cut,shape,pop],scale)
    assert(!clipped.equals(pixels)&&!clipped.equals(empty))
  }
  // Compare subpixel curves and sloped gradients directly with the continuous
  // distance and alpha equations at device pixel centres.
  for(const scale of [1,1.25,2,2.75])for(const [from,to,level] of [
    [14.5,53.25,68],[61.25,9.75,68],[21,21,72],[7.75,47.5,0],[13.5,68,68],
  ]){
    const frac=Math.round(from%1*256)|(Math.round(to%1*256)<<8)
    const curve=words(13,8,Math.floor(from),88,Math.floor(to),ink,frac,level)
    const actual=render([curve],scale)
    assert(actual)
    const empty=render([],scale),solid=render([words(1,0,0,128,80,ink,ink,0)],scale)
    const sat=x=>Math.min(1,Math.max(0,x))
    const dx=88*scale,dy=(to-from)*scale
    for(let j=0;j<80*scale;j++)for(let i=0;i<128*scale;i++){
      const x=i+.5-8*scale,y=j+.5-from*scale
      const t=sat((x*dx+y*dy)/(dx*dx+dy*dy))
      const stroke=sat(1.5*scale+.5-Math.hypot(x-dx*t,y-dy*t))
      const top=from*scale+dy*x/dx
      const fill=x>=0&&x<dx&&top<level*scale&&j+.5>=Math.min(from,to)*scale
        ?(68/255)*sat(j+1-top)*sat((level*scale-j-.5)/(level*scale-top)):0
      const k=stroke+fill*(1-stroke)
      const p=(j*128*scale+i)*4
      for(let c=p;c<p+3;c++){
        const value=Math.round(empty[c]+(solid[c]-empty[c])*k)
        if(Math.abs(actual[c]-value)>2)assert.fail("subpixel trace "+[from,to,level,scale,i,j,value,actual[c]])
      }
    }
  }
  // Compare the encoded wedge to the unquantized cubic at device pixel
  // centres, including a scissor through the middle of both boundaries.
  for(const scale of [1,1.25,2,2.75])for(const [a,b,c,d] of [
    [8,47,25,14],[47,6,14,29],[12,23,44,8],[54,54,9,0],[15,28,0,21]
  ]){
    const strip=words(14,8,a,100,b,ink,c,d)
    const actual=render([words(2,14,2,90,70,0,0,0),strip,pop],scale)
    assert(actual)
    const bg=render([],scale),fg=render([words(1,0,0,128,80,ink,ink,0)],scale)
    const clamp=t=>Math.max(0,Math.min(1,t))
    for(let j=0;j<80*scale;j++)for(let i=0;i<128*scale;i++){
      const x=(i+.5)/scale,y=(j+.5)/scale,t=(x-8)/100,f=t*t*(3-2*t)
      const normal=(p,q)=>Math.hypot(1,6*t*(1-t)*(q-p)/100)
      const u=clamp(.5+(y-a-(b-a)*f)*scale/normal(a,b))
      const v=clamp(.5+(a+c+(b+d-a-c)*f-y)*scale/normal(a+c,b+d))
      const k=area(i,14*scale,104*scale)*area(j,2*scale,72*scale)*clamp(u+v-1)
      const offset=(j*128*scale+i)*4
      for(let p=offset;p<offset+3;p++){
        const value=Math.round(bg[p]+(fg[p]-bg[p])*k)
        if(Math.abs(actual[p]-value)>5)assert.fail("flow band "+[a,b,c,d,scale,i,j,value,actual[p]])
      }
    }
  }
  // Compare the ellipse gradient and sector opacity to a double-precision
  // atan2 reference, including transparent, narrow and clipped wedges.
  for(const scale of [1,1.25,2,2.75])for(const [w,h,first,after,hole,color] of [
    [112,54,0,4000,0,ink],[70,70,0,4000,95,ink],[83,65,120,583,40,0x8058cbb5],
    [64,64,0,3100,0,ink],[73,67,1000,3500,29,ink],[72,72,3169,3171,60,ink],
    [110,54,1840,3998,4,ink],[110,72,3,2035,14,ink]
  ]){
    const sector=words(15,8,5,w,h,color,first|(after<<12),hole)
    const actual=render([words(2,12,2,105,72,0,0,0),sector,pop],scale)
    assert(actual)
    const bg=render([],scale),fg=render([words(1,0,0,128,80,color,color,0)],scale)
    const clamp=t=>Math.max(0,Math.min(1,t))
    for(let j=0;j<80*scale;j++)for(let i=0;i<128*scale;i++){
      const x=(i+.5)/scale,y=(j+.5)/scale,a=w/2,b=h/2
      const u=(x-8-a)/a,v=(y-5-b)/b,d=Math.hypot(u,v)
      const px=scale*(d?d/Math.hypot(u/a,v/b):Math.min(a,b))
      let mask=clamp(.5+(1-d)*px)-(hole?clamp(.5+(hole/100-d)*px):0)
      if(first||after<4000){
        const angle=d?(4000+Math.atan2(u,-v)*2000/Math.PI)%4000:0
        const delta=Math.abs(angle-(first+after)*.5)
        const span=(after-first)*.5-Math.min(delta,4000-delta)
        mask*=clamp(.5+span*Math.max(.0001,d*Math.min(a,b)*scale*Math.PI/2000))
      }
      mask*=area(i,12*scale,117*scale)*area(j,2*scale,74*scale)
      const offset=(j*128*scale+i)*4
      for(let p=offset;p<offset+3;p++){
        const value=Math.round(bg[p]+(fg[p]-bg[p])*mask)
        if(Math.abs(actual[p]-value)>2)assert.fail("sector "+[w,h,first,after,hole,scale,i,j,value,actual[p]])
      }
    }
  }
  // Adjacent opaque slices never reveal the background at an internal seam.
  for(const scale of [1,1.25,2,2.75]){
    const joined=(first,after)=>words(15,16,4,72,72,ink,first|(after<<12),128)
    const whole=render([joined(0,4000)],scale)
    const parts=render([joined(0,683),joined(683,2199),joined(2199,4000)],scale)
    for(let y=0;y<80*scale;y++)for(let x=0;x<128*scale;x++){
      if(Math.hypot((x+.5)/scale-52,(y+.5)/scale-40)>=35)continue
      const offset=(y*128*scale+x)*4
      assert.equal(parts.readUInt32LE(offset),whole.readUInt32LE(offset))
    }
  }
  for(const bad of [words(11,1,0,129,2,ink,1|(1<<20),3),words(11,1,2,2,2,ink,13,3),
    words(11,1,2,2,2,ink,1<<20,3),words(11,2,3,8,7,ink,2,4),words(15,65535,2,2,7,ink,4000<<12,0),words(15,1,1,40,0,ink,4000<<12,0),
    words(15,2,1,4097,1,ink,20<<12,0),words(15,2,1,1,1,ink,20|(20<<12),0),
    words(15,2,1,1,1,ink,4001<<12,0),words(15,1,1,1,1,ink,4000<<12,96),
    words(15,2,1,1,1,ink,1<<12,256),words(15,1,1,1,1,0x80ffbbcc,1<<12,128)])
    assert.equal(render([bad]),null)
  for(const bad of [words(14,8,1,0,2,ink,2,1),words(14,4,3,90,10,ink,0,0),
    words(14,8,1,66,0,ink,256<<16,3),words(14,0,0,180,4096,ink,4,2),
    words(14,8,65535,22,65534,ink,3,1),words(14,65530,4,7,4,ink,2,2),
    words(13,1,1,0,1,ink,0,0),words(13,2,2,4097,4,ink,0,0),
    words(13,2,2,5,5,ink,1<<16,0),words(13,2,2,5,5,ink,0x8000,5),words(13,2,2,5,5,0x88ffffff,0,5),
    words(13,65535,0,2,1,ink,0,0),words(13,1,0,1,4096,ink,256,0),words(12,0,0,8,8,ink,0,3),words(12,0,0,8,8,ink,5,3),words(12,0,0,8,8,ink,1,5),words(11,0,0,129,2,ink,2,2),words(11,2,3,4,5,ink,13,2),words(11,0,0,0,1,ink,2,0),words(11,1,2,3,4,ink,0,0),
    words(11,1,2,3,4,ink,513,0),words(11,0,0,4097,10,ink,3,0),words(11,0,0,1,1,ink,3,1)])
    assert.equal(render([bad]),null)
}
console.log("ok  ellipses, sectors, compact plots, flow bands and antialiased strokes match reference geometry on both rasterizers, invalid bounds rejected")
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
const demo=(kind,x=0)=>[kind,375,640,x]
const motion=[demo(1),demo(6,32),demo(17,1200),demo(6,32),demo(4)]
const card=file("examples/ui/postcard/main.jal"),unit=file("tests/ui-controls.jal")
const caption=Buffer.from("风吹过山海 👩‍💻")
const mobile=(kind,x=0,y=0,text)=>[kind,320,500,x,y,2000,32,text]
const log=[[1,320,500],[7,320,500,7,0,1000,0,caption],
  mobile(18),mobile(19),mobile(20,15,0,caption),mobile(21,16,1),[6,320,500,11],[4,320,500]]
for(const release of [false,true]){
  for(const [src,data] of [[unit,null],[card,log],[animation,null],[prism,motion]])
    await checkTargets(src,data,release)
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
const truncated=wasm(program)
new Uint32Array(truncated.memory.buffer,1048576,16).set([7,320,500,7,0,1000,0,caption.length])
truncated.memory.set(caption.subarray(0,-1),1048576+64)
assert.equal(truncated.main(),65)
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
