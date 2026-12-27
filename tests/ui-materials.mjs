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
// These backends load standalone sources. Detect drift between standalone
// fragments and the Metal / D3D12 / Vulkan / Web compute source.
for(const fn of ["sectorMask","signedAreaMask"]){
  const body=name=>file("ui/shaders/"+name).toString().replaceAll("\r","")
    .match(new RegExp("float "+fn+"\\([^]*?\\n\\}"))?.[0]
  const reference=body("materials.inc")
  assert(reference)
  for(const name of ["bay.frag","bay.metal","bay.hlsl"])assert.equal(body(name),reference)
}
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
const {sceneMemory}=await import("../ui/web/runtime.mjs")
const app=new WebAssembly.Instance(new WebAssembly.Module(sceneMemory(program)),{env:{sys:()=>assert.fail("unexpected host request")}})
const fields=new Uint32Array(app.exports.memory.buffer,1048576,16)
function sample(w,h,scale,kind,x=0,y=0,flags=0){
  fields.set([kind,w,h,x,y,Math.round(scale*1000),flags,0])
  fields[9]=0
  assert.equal(app.exports.main(),0)
  const bytes=Buffer.from(app.exports.memory.buffer,1048576+4160,fields[9])
  assert.equal(bytes.readUInt32LE(0),bytes.length)
  assert.equal(bytes.readUInt32LE(8),fields[8])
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
for(const scale of [1,1.25,2,2.75]){
  const arc=[
    words(15,8,4,164,72,0xa359e9df,4000<<12,0),
    words(2,26,1,182,116,0,0,0),
    words(15,20,7,116,116,0xff4378cb,533<<12,128|42),
    words(15,20,7,116,116,0xffd58950,533|(2300<<12),128|42),
    words(15,20,7,116,116,0xffa29df0,2300|(4000<<12),128|42),
    words(15,120,53,86,71,0xc93ec591,1076|(3702<<12),34),
    words(3,0,0,0,0,0,0,0)]
  run("sectors-"+scale,[...bars,...arc],216,123,scale)
  run("sectors-filtered-"+scale,[...bars,...arc,material({w:128,h:84,blur:3})],216,123,scale)
  const shape=[
    words(14,4,10,195,64,0x99e760a3,12,47),
    words(14,4,73,195,18,0xb07edbea,32,5),
    words(14,11,35,126,28,0x901921ae,5,30),
    words(12,17,10,148,104,0xe7c2a460,2,16),
    words(11,72,25,110,61,0xff43bdae,3,2),
    words(11,72,97,110,61,0xff43bdae,3,2),
    words(11,44,65,44,65,0xff218fc3,9,2),
    words(11,65,65,146,35,0xff73e4ce,(5|(12<<8)|(45<<14)|(33<<20)|(61<<26))>>>0,3),
    words(13,38,33,50,89,0xff24bf84,0xad80,106),
    words(13,88,89,66,15,0xff24bf84,0x4bad,106)]
  run("strokes-"+scale,[...bars,...shape],216,123,scale)
  run("strokes-filtered-"+scale,[...bars,...shape,material({w:128,h:84,blur:3})],216,123,scale)
  run("strokes-edge-"+scale,[...bars,...shape.slice(1),material({w:128,h:84,blur:3})],216,123,scale)
}
// Only the radii or the inherited mask change between some of these frames.
// Replay both paths to check the shader, the partial redraw and restore.
const pop=words(3,0,0,0,0,0,0,0)
const rounded=(x,y,w,h,tl,tr,br,bl,inverse=0)=>words(2,x,y,w,h,tl+65536*tr,br+65536*bl,inverse)
const stencil=rounded(13,7,74,101,22,2,12,16)
for(const malformed of [[stencil],[pop],[rounded(1,1,4,4,1,1,1,1,2),pop],
                         [...Array(17).fill(stencil),...Array(17).fill(pop)]])
  assert(!render(cpu,packet(malformed),100,120,100,120))
for(const scale of [1,1.25,1.5,2]){
  const fill=rect(0,0,100,120,0xccf26549,0,0xff4077f4)
  const hole=rounded(42,12,64,50,0,4,22,14,1)
  const content=[...bars.slice(0,3),stencil,clipMesh(),hole,fill,
    words(12,4,8,91,93,0xffa5f522,1,17),pop,pop,pop,rect(0,0,6,8,0xff04f798)]
  run("rounded-nested-"+scale,content,100,120,scale)
  run("rounded-glyph-"+scale,[rounded(26,55,48,24,12,4,7,3),label,pop],100,120,scale)
  run("rounded-depth-"+scale,[...Array(16).fill(stencil),fill,...Array(16).fill(pop)],100,120,scale)
  run("rounded-mesh-"+scale,[stencil,grid,pop],100,120,scale)
  run("rounded-blur-"+scale,[...bars.slice(0,3),stencil,material({x:0,y:0,w:100,h:120,r:0,blur:6,invert:1000}),pop],100,120,scale)
  for(const radius of [0,17,28,28,17,0]){
    const mask=rounded(9,7,82,102,radius,radius,radius,radius)
    run("rounded-damage-"+scale+"-"+radius,[mask,fill,pop],100,120,scale)
  }
}
// Preserve subpixel edges through both native shader pipelines. The same
// 1-DIP signed area crosses zero and a clip, followed by changing masks.
for(const scale of [1,1.125,1.25,1.5,2,2.75]){
  const move=words(16,24576,8192,32768,65536,0,0,0)
  const area=(x,y,w,z,zero)=>words(14,x,y,w,z,0xffe97057,0x80000000,zero)
  const regions=[area(3,4,1,21,12),area(6,20,9,5,21),area(16,10,11,3,1),
    area(28,8,20,18,6),area(48,1,61,31,18)]
  run("signed-area-"+scale,[move,words(2,2,4,99,15,0,0,0),...regions,pop,pop],64,32,scale)
  run("signed-open-"+scale,[move,...regions,pop],64,32,scale)
  const points=[[2,1],[42,1],[55,12],[42,23],[2,23],[11,12]]
  const polygon=inverse=>words(19,4,4,56,24,points.length,0,inverse,...points.map(([x,y])=>x+65536*y))
  for(const k of [0,1,0]){
    run("polygon-"+scale+"-"+k,[polygon(k),rect(0,0,64,32,0xff25e7aa),pop],64,32,scale)
  }
  for(const [age,clock,fade] of [[20,20,1000],[160,160,1000],[340,410,650],[490,830,100]]){
    const wave=words(17,4+(12<<16),4+(17<<16),56+(age<<16),24+(clock<<16),0xffffffff,fade,11)
    run("bloom-"+scale+"-"+clock,[wave],64,32,scale)
    run("contour-bloom-"+scale+"-"+clock,[polygon(0),wave,pop],64,32,scale)
    // A nested path and an adjacent solid shape share one clip stack.
    // Only the selected brush acquires the moving ink.
    const ink=words(22,0,0xffacf0cd,0xff08431d,0xff051321,0xffffffff,0xffcabcde,58|(65<<8))
    run("bloom-ink-"+scale+"-"+clock,[words(2,0,0,64,32,0,0,0),wave,ink,polygon(0),
      rect(4,4,56,24,0xffacf0cd),pop,rect(14,7,18,17,0x88acf0cd,4),pop,
      rect(50,4,3,20,0xffacf0cd)],64,32,scale)
    // Different source and destination hues reveal unwanted tinting or
    // double premultiplication. Keep the geometry fixed between presses.
    for(const tint of [0xff1888bf,0x804abc87]){
      const cast=words(17,4+(12<<16),4+(17<<16),56+(age<<16),24+(clock<<16),tint,fade,11)
      run("bloom-color-"+scale+"-"+clock+"-"+tint,[rect(4,4,56,24,0xff912d4b,11),cast],64,32,scale,0xffced3d8)
    }
  }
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
    if(/^reference-[04567]$|^(?:rounded|signed|polygon|bloom|contour-bloom)-/.test(r.name))assert(r.max<=2,JSON.stringify(r))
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
