// Check the public Std.UI drawing API and the same card used in Gallery.
// The reference samples signed distances on a 2x2 device-pixel quad.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {openCompiler} from "../web/compiler.mjs"
import {sceneSource} from "../tools/ui-scene.mjs"
import {createRenderer} from "../ui/web/runtime.mjs"

const path=file=>new URL("../"+file,import.meta.url)
const read=file=>readFileSync(path(file))
const compile=await openCompiler(read("bin/jalc.wasm"))
const source=Buffer.from(sceneSource(path("gallery.jalproj"))).toString()
const start=source.lastIndexOf("main noalloc [running=0]")
assert(start>0)
const program=compile(source.slice(0,start)+`
main noalloc [running=0] = {
    e=UI.receive()?;
    UI.closed(e)=>0;
    do UI.styled(galleryStyle(),1)?;
    do rect(0,0,e.width,e.height,0xff000000)?;
    box=L.Box(9,7,78,50);
    when e.x==1 {do pill(box,18,0xffffffff)?;}
    when e.x==2 {do UI.outline(box.x,box.y,box.width,box.height,18,e.y,0xffffffff)?;}
    when e.x==3 or e.x==4 {
        do UI.clipCorners(9,7,78,50,18,0,9,80,e.x==4)?;
        do rect(0,0,e.width,e.height,0xffffffff)?;
        do UI.restore()?;
    }
    when e.x==5 {
        each i<e.y {do UI.clipRounded(9,7,78,50,18)?;}
        do rect(0,0,e.width,e.height,0xffffffff)?;
        each i<e.y {do UI.restore()?;}
    }
    when e.x==6 {do gallerySplitPanel(box,24,0xffff0000,0xff00ff00,0xff0000ff)?;}
    do rect(0,0,2,2,0xff00ffff)?;
    do UI.present()?;
    next 1;
}
`,"wasm32",{release:true,stdlib:read("stdlib/Std.UI.jalpkg")})
function expected(x,y,scale,mode,weight){
  const clip=mode>=3,half=mode===2?weight*scale/2:0
  const distance=(i,j)=>{
    const u=i+.5-48*scale,v=j+.5-32*scale
    const a=39*scale-half,b=25*scale-half
    const r=mode===3||mode===4?(u>0?(v>0?9:0):(v>0?25:18)):18
    const radius=Math.max(0,r*scale-half)
    const dx=Math.abs(u)-a+radius,dy=Math.abs(v)-b+radius
    return Math.hypot(Math.max(0,dx),Math.max(0,dy))+Math.min(0,Math.max(dx,dy))-radius
  }
  const d=distance(x,y)
  const dx=distance(x^1,y)-d,dy=distance(x,y^1)-d
  const width=Math.max(.0001,clip?Math.abs(dx)+Math.abs(dy):Math.hypot(dx,dy))
  const t=Math.max(0,Math.min(1,.5-(half?Math.abs(d)-half:d)/width))
  const mask=t*t*(3-2*t)
  return Math.round(255*(mode===4?1-mask:mask))
}
for(const name of ["software.wasm","software-basic.wasm"]){
  const render=createRenderer(program,read("ui/web/"+name),Buffer.alloc(264192))
  for(const scale of [1,1.25,1.5,2]){
    const frame=(x,y=1)=>Buffer.from(render({width:96,height:64,scale,x,y}).pixels)
    const width=96*scale
    for(const [mode,weight] of [[1,0],[2,1],[2,4],[3,0],[4,0],[5,1]]){
      const data=frame(mode,weight)
      assert.equal(data.readUInt32BE(0),0x00ffffff,"restored clip")
      for(let y=3*scale|0;y<64*scale;y++)for(let x=0;x<width;x++){
        const want=expected(x,y,scale,mode,weight),got=data[4*(y*width+x)]
        if(Math.abs(want-got)>1)assert.fail(`${name} mode ${mode} at ${scale}x pixel ${x},${y}: ${got} vs ${want}`)
      }
    }
    assert(frame(5,1).equals(frame(5,16)),"nested masks use minimum coverage")
    const card=frame(6),sample=y=>card.readUInt32BE(4*(Math.floor(y*scale)*width+width/2))
    assert.equal(sample(18),0x00ff00ff)
    assert.equal(sample(31.5),0xff0000ff)
    assert.equal(sample(48),0x0000ffff)
  }
  console.log("ok",name,"SDF, centre-line strokes, asymmetric, inverse and nested clips, Gallery card at four scales")
}
