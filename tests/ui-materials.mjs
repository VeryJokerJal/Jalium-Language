// Offline, deterministic, same byte streams for Wasm, Metal, Vulkan and D3D12.
// For cross-device comparison use the whole RGBA image (including antialiasing).
import assert from "node:assert/strict"
import {readFileSync as read,writeFileSync as write,mkdirSync} from "node:fs"
import {join} from "node:path"
import {openCompiler} from "../web/compiler.mjs"
import {spawnSync} from "node:child_process"
const [out,backend,...extra]=process.argv.slice(2)
assert(out,"pass a scratch directory, then optionally the native host executable")
mkdirSync(out,{recursive:true})
const file=name=>read(new URL("../"+name,import.meta.url))
// Same synthetic coverage as replay.hpp. No platform font or tolerance changes.
const font=Buffer.alloc(2048+512*512)
for(let y=0;y<4;y++)font.fill(255,2048+y*512,2052+y*512)
for(let i=1;i<=95;i++){
  font.writeUInt32LE(31+i,8*i)
  font.writeUInt32LE(16*64,8*i+4)
  for(let y=5;y<25;y++)for(let x=3;x<17;x++)
    font[2048+((i>>4)*32+y)*512+i%16*32+x]=(x*17+y*31+i*13)&255
}
const sw=new WebAssembly.Module(file("ui/web/software.wasm"))
function raster(){
  const cpu=new WebAssembly.Instance(sw).exports
  new Uint8Array(cpu.memory.buffer,cpu.atlas(),font.length).set(font)
  return cpu
}
function words(...args){
  const buf=Buffer.alloc(4*args.length)
  args.forEach((v,i)=>buf.writeUInt32LE(v,i*4))
  return buf
}
function packet(ops,clear=0xff000000){
  const b=Buffer.concat([words(0,0x3149554a,0,clear),...ops])
  b.writeUInt32LE(b.length)
  return b
}
const rect=(x,y,w,h,c,r=0,end=c)=>words(1,x,y,w,h,c,end,r)
function material({x=16,y=20,w=288,h=160,r=24,tint=0,kind=1,opacity=1000,blur=0,noise=0,brightness=1000,contrast=1000,
                   saturation=1000,hue=0,gray=0,sepia=0,invert=0,luminosity=1000,bend=0,dispersion=0,lx=65535,ly=65535,
                   boost=0,shape=0,fusion=30,seed=0,neighbors=[],rotation=0,sigma=0}={}){
  return words(7,x,y,w,h,tint,kind,r,opacity,blur,noise,brightness,contrast,saturation,hue,gray,sepia,invert,
    luminosity,bend,dispersion,lx,ly,boost,shape,fusion,seed,neighbors.length,rotation,sigma,...neighbors.flat())
}
const rgb=[0,0xffffff,0xe84259,0x046cb0,0xffcc36,0x1a9e81,0x431a8e,0xffffff]
const bars=rgb.map((c,i)=>rect(i*40,0,40,200,0xff000000+c))
for(let i=0;i<20;i++)bars.push(rect(i*16,112,8,88,0xff101428))
const lens={kind:4,blur:8,bend:60,tint:0x4d141414}
const cases=[],cpu=raster(),fresh=raster()
function render(f,b,w,h,pw,ph){
  new Uint8Array(f.memory.buffer,f.batch(),b.length).set(b)
  const address=f.render(b.length,w,h,pw,ph)
  if(!address)return null
  return Buffer.from(new Uint8Array(f.memory.buffer,address,pw*ph*4))
}
let partial=0,unchanged=0
function run(name,ops,w=320,h=200,scale=1,clear=0xff000000){
  const pw=Math.round(w*scale),ph=Math.round(h*scale),buf=packet(ops,clear)
  const output=render(cpu,buf,w,h,pw,ph)
  assert(output,name)
  const [x,y,dx,dy]=new Uint32Array(cpu.memory.buffer,cpu.damage(),4)
  assert(x+dx<=pw&&y+dy<=ph)
  if(!dx||!dy)unchanged++
  else if(dx*dy<pw*ph)partial++
  fresh.invalidate()
  assert(output.equals(render(fresh,buf,w,h,pw,ph)),name+" incremental != full frame")
  cases.push({name,w,h,pw,ph,output,buf,damage:[x,y,dx,dy]})
  return output
}
const sources=[null,{blur:12},{kind:2,blur:12},{kind:3,blur:12,noise:35},{invert:1000},{gray:1000},
               {tint:0x80ff0000},{opacity:0,invert:1000,noise:1000,blur:40},lens]
const combo={blur:7,brightness:800,contrast:1250,saturation:1230,hue:35,gray:180,sepia:240,
             invert:170,tint:0x401f68ea,luminosity:1150,opacity:830}
sources.push({blur:12,sigma:2000},{sepia:1000},{hue:90},combo,
  {...lens,lx:160,ly:45,boost:200},{...lens,shape:4},{...lens,dispersion:600})
const images=sources.map((f,i)=>run("reference-"+i,f?[...bars,material(f)]:bars))
const panels=[[30,50,124,100,24],[164,50,126,100,24]]
images.push(run("reference-16",[...bars,...panels.map(([x,y,w,h,r],i)=>
  material({...lens,x,y,w,h,r,neighbors:[panels[1-i]]}))]))
images.push(run("reference-17",[...bars,material({opacity:350,tint:0x990000ff})]))
assert(images[0].equals(images[7]))
for(let i=9;i<=17;i++)assert(!images[i].equals(images[i>=13&&i<=16?8:0]))
const px=(buf,x,y,width=320)=>[...buf.subarray((y*width+x)*4,(y*width+x)*4+4)]
assert.deepEqual(px(images[4],60,60),[0,0,0,255])
assert.deepEqual(px(images[6],60,60),[255,127,127,255])
for(const x of [30,60,90,130,180,230,270]){
  const [r,g,b]=px(images[5],x,50)
  assert(r===g&&g===b)
}
assert(!images[2].equals(images[1])&&!images[2].equals(images[3]))
const filtered=(name,f)=>run(name,[...bars,material(f)])
const band=buf=>Array.from({length:40},(_,i)=>px(buf,20+i,60)[0]).filter(c=>c>10&&c<245).length
assert(band(filtered("blur-24",{blur:24}))>band(images[1]))
assert(images[9].equals(images[1]))
assert(band(filtered("sigma-8",{blur:12,sigma:8000}))>band(images[1]))
const noisy=filtered("noise",{noise:100,seed:5})
const noiseSet=new Set(Array.from({length:128},(_,i)=>px(noisy,100,i+20)[0]))
assert(noiseSet.size>16)
assert(noisy.equals(filtered("noise-still",{noise:100,seed:5})))
assert(!noisy.equals(filtered("noise-next",{noise:100,seed:6})))
for(const f of [{...lens,bend:0},{...lens,dispersion:1000}]){
  assert(!images[8].equals(filtered("glass-"+cases.length,f)))
}
assert.deepEqual(px(images[17],60,60),[201,201,255,255])
const ghost=run("alpha",[material({...lens,x:16,y:24,w:40,h:48,r:12,tint:0xffff0000,blur:0,
   neighbors:[[64,24,40,48,12]],fusion:32})],320,200,1,0)
assert(px(ghost,59,48)[3]>200)
assert.deepEqual(px(ghost,68,48),[0,0,0,0])
const utf8=Buffer.from("Jalium")
const label=Buffer.concat([words(4,30,70,utf8.length,23,0xffffffff,0,0),utf8])
const shadow=material({kind:5,x:21,y:64,w:177,h:88,blur:14,tint:0x9a10082c})
for(const scale of [1,1.25,1.5,2,1]){
  for(const k of [0,13,38,0,0]){
    const first={...lens,x:20+k,y:50,w:170,h:88,shape:4,rotation:k,lx:120+k,ly:82}
    const second={...lens,x:56+k,y:70,w:88,h:60,blur:4,bend:14,dispersion:270}
    run("nested-"+cases.length,[...bars,shadow,words(2,14,10,290,180,0,0,0),
        material(first),material(second),words(3,0,0,0,0,0,0,0),label],320,200,scale)
  }
}
for(let x of [20,25,92,316]){
  run("scroll-"+x,[...bars,rect(x,63,9,21,0xff554433),material({...combo,w:105,h:97}),label])
}
// Include a full Jalium application, not just hand-authored packets. Check
// cached blur reuse during play, drag, resize, theme and kernel transitions.
const compile=await openCompiler(file("bin/jalc.wasm"))
const program=compile(file("examples/ui/prism/main.jal"),"wasm32",{stdlib:file("stdlib/Std.UI.jalpkg"),release:true})
let inputBytes,pos,state=0,frameBytes
const app=new WebAssembly.Instance(new WebAssembly.Module(program),{env:{
  read:()=>inputBytes[pos++]??256,write:v=>frameBytes.push(v),sys:()=>{throw Error("unexpected syscall")}
}})
function sample(w,h,scale,kind,x=0,y=0,flags=0){
  inputBytes=words(0x31554a00+kind,w,h,x,y,Math.round(scale*1000),flags,state)
  pos=0;frameBytes=[]
  assert.equal(app.exports.main(),0)
  const bytes=Buffer.from(frameBytes)
  assert.equal(bytes.readUInt32LE(0),bytes.length)
  state=bytes.readUInt32LE(8)
  return run("prism-"+cases.length,[bytes.subarray(16)],w,h,scale,bytes.readUInt32LE(12))
}
sample(900,560,1,1)
sample(900,560,1,6,32)
sample(900,560,1,17,1000)
assert(cpu.requested())
const held=sample(900,560,1,6,32)
assert(!cpu.requested())
assert(held.equals(sample(900,560,1,17,550)))
sample(900,560,1,11,150,154)
sample(900,560,1,16,208,230)
sample(900,560,1,12,208,230)
sample(900,560,1,6,12)
sample(900,560,1,6,21)
sample(900,560,1,6,31)
sample(375,640,1.25,15)
sample(375,640,1.25,6,20)
sample(375,640,1.5,6,22)
sample(375,640,1.5,6,30)
sample(375,640,2,6,32,0,8)
assert(!cpu.requested())
sample(280,480,1,15,0,0,4)
sample(280,480,1,15,0,0,2)
sample(768,540,1,6,33)
assert(partial>10&&unchanged>=5)
const grid=words(9,0,0,100,120,2,2,0,0,0xff000000,10000,0xffffffff,0,0xffff0000,10000,0xff00ff00)
const invalid=Buffer.from(grid)
invalid.writeUInt32LE(10001,32)
run("mesh",[grid],100,120,1.25)
run("mesh-clipped",[clipMesh(),grid,words(3,0,0,0,0,0,0,0)],100,120,1.25)
function clipMesh(){return words(2,5,10,80,99,0,0,0)}
assert(!render(cpu,packet([invalid]),100,120,100,120))
assert(!render(cpu,packet([grid.subarray(0,-1)]),100,120,100,120))
for(const op of [material({kind:0}),material({kind:9}),material({blur:65}),material({noise:1001}),
                 material({neighbors:[[1,2,3,4,5]]}),material({kind:4,neighbors:Array(5).fill([1,1,1,1,1])}),
                 material({rotation:361}),material({sigma:64001}),material({shape:1}),material().subarray(0,119),
                 Buffer.concat(Array(33).fill(material())),Buffer.concat(Array(2).fill(words(8,0,0,0,0,0,0,0)))]){
  assert.equal(render(cpu,packet([op]),320,200,320,200),null)
}
const input=join(out,"frames.bin"),result=join(out,"device.rgba")
write(input,Buffer.concat(cases.flatMap(c=>[words(c.w,c.h,c.pw,c.ph),c.buf])))
write(join(out,"expected.rgba"),Buffer.concat(cases.map(c=>c.output)))
write(join(out,"cases.json"),JSON.stringify(cases.map(({output,buf,...meta})=>meta),null,2))
console.log("ok  Wasm materials",cases.length,"frames,",partial,"partial,",unchanged,"unchanged, malformed input rejected")
if(backend){
  if(backend!=="--compare"){
    const p=spawnSync(backend,[...extra,"--replay",input,result],{stdio:"inherit",timeout:120000})
    assert.equal(p.status,0,p.error?.message)
  }
  const actual=read(result),report=[]
  let cursor=0
  for(const c of cases){
    const ref=c.output,got=actual.subarray(cursor,cursor+ref.length)
    cursor+=ref.length
    assert.equal(got.length,ref.length)
    let sum=0,max=0,count=0
    for(let i=0;i<ref.length;i++){
      const delta=Math.abs(ref[i]-got[i])
      sum+=delta;max=Math.max(max,delta);count+=Number(delta>3)
    }
    report.push({name:c.name,mae:sum/ref.length,max,above3:count/ref.length})
  }
  assert.equal(cursor,actual.length)
  write(join(out,"differences.json"),JSON.stringify(report,null,2))
  console.log("worst mean",Math.max(...report.map(r=>r.mae)),"peak",Math.max(...report.map(r=>r.max)))
  for(const r of report){
    const nested=r.name.startsWith("nested-")
    assert(r.mae<=(nested?.7:.35)&&r.above3<=(nested?.03:.01),JSON.stringify(r))
    if(/^reference-[04567]$/.test(r.name))assert(r.max<=2,JSON.stringify(r))
  }
  console.log("ok  native device against software and full redraw")
}

// Keep small randomized clip, alpha, resize and rotation cases independent
// of the fixed cross-device stream. The seed makes every failure replayable.
{
  let value=3419234567
  const rnd=n=>{value=(Math.imul(value,1664525)+1013904223)>>>0;return Math.floor(value/4294967296*n)}
  const mesh=words(9,1,1,106,64,2,2,20,0,0xf4693426,10000,0xd2335599,0,0x409ff421,10000,0x93deff56)
  for(let test=0;test<115;test++){
    const w=108,h=68,scale=[1,1.25,1.5,2][rnd(4)]
    const layers=Array.from({length:1+rnd(3)},(_,i)=>{
       let kind=rnd(5)+1
       return {kind,x:rnd(w+16),y:rnd(h),w:1+rnd(74),h:1+rnd(65),r:rnd(50),blur:rnd(13),opacity:500+rnd(501),
         noise:30,tint:rnd(2**32),hue:rnd(360),bend:kind===4?rnd(24):0,dispersion:rnd(1001),rotation:rnd(360),shape:[0,4,7][rnd(3)]}
    })
    const bg=test%3===0?[mesh]:[rect(0,0,w,h,rnd(2**32),3,rnd(2**32))]
    const c=words(2,rnd(36),rnd(28),rnd(94),rnd(80),0,0,0)
    const fill=rnd(2**32)
    for(let step=0;step<7;step++){
      layers[rnd(layers.length)].x=rnd(108)
      const ops=[...bg,c,...layers.map(material),words(3,0,0,0,0,0,0,0)]
      if(step===6)ops.push(rect(53,30,2,3,0x45674999))
      const b=packet(ops,fill),pw=Math.round(w*scale),ph=Math.round(h*scale)
      const current=render(cpu,b,w,h,pw,ph)
      fresh.invalidate()
      const full=render(fresh,b,w,h,pw,ph)
      assert(current&&full)
      assert(current.equals(full),"Incremental mismatch in random sequence "+test+" step "+step)
    }
  }
  console.log("ok 805 deterministic randomized full vs partial frames")
}
