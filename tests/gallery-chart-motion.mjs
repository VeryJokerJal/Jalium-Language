// Sample the actual Gallery raster, including the switch from two lines to
// seven intervals. A command-only test misses stale pixels at the end.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {openCompiler} from "../web/compiler.mjs"
import {sceneSource} from "../tools/ui-scene.mjs"
import {createRenderer} from "../ui/web/runtime.mjs"

const path=name=>new URL("../"+name,import.meta.url)
const read=name=>readFileSync(path(name))
const compile=await openCompiler(read("bin/jalc.wasm"))
const scene=compile(sceneSource(path("gallery.jalproj")),"wasm32",
  {release:true,stdlib:read("stdlib/Std.UI.jalpkg")})
const software=read("ui/web/software.wasm")
const duration=440
const phase=ms=>1-Math.pow(1-Math.min(ms/duration,1),3)

for(const [width,height,scale,step] of [[1200,780,1,16],[936,680,1.25,8],[800,600,1.5,11]]){
  const render=createRenderer(scene,software,Buffer.alloc(264192))
  let f
  const send=(kind=1,x=0,text="",flags=32)=>f=render({width,height,scale,kind,x,text,flags})
  const tick=ms=>send(17,ms)
  const get=id=>f.controls.find(c=>c.id===id)
  send()
  tick(1200)
  send(7,5,"GanttChart")
  assert.equal(get(30).name,"GanttChart")
  send(6,30)
  assert.equal(get(9).name,"GanttChart")
  const x=get(130).x+5,y=get(120).y+10
  const w=get(136).x-get(130).x+12,h=get(124).y-get(120).y
  const rows=[21,29,25,41,33,37,50]
  const edges=i=>{
    // Scan across the centre of this row. The grid and background are
    // neutral, and a coloured bar has a strong red/blue difference.
    const py=Math.floor((y+(i+.5)*h/7)*scale)
    let left=Infinity,right=-Infinity
    for(let px=Math.floor(x*scale);px<Math.ceil((x+w)*scale);px++){
      const p=(py*f.width+px)*4
      if(Math.abs(f.pixels[p]-f.pixels[p+2])>32){
        left=Math.min(left,px)
        right=px+1
      }
    }
    return [left,right]
  }
  const verify=(i,length,ms)=>{
    const [l,r]=edges(i)
    const start=(x+w*8*i/110)*scale
    const end=start+Math.max(1,w*length/110)*scale
    assert(Math.abs(l-start)<=1.1&&Math.abs(r-end)<=1.1,
      JSON.stringify({width,scale,ms,row:i,left:l,right:r,start,end}))
    return r
  }
  const raster=()=>{
    const lines=[]
    const pixels=Buffer.from(f.pixels.buffer,f.pixels.byteOffset,f.pixels.byteLength)
    for(let row=Math.ceil(y*scale);row<Math.floor((y+h)*scale);row++)
      lines.push(pixels.subarray((row*f.width+Math.ceil(x*scale))*4,(row*f.width+Math.floor((x+w)*scale))*4))
    return Buffer.concat(lines)
  }
  let ms=0
  const previous=rows.map(()=>0)
  while(true){
    rows.forEach((length,i)=>{
      const right=verify(i,length*phase(ms),ms)
      assert(right>=previous[i],"interval moved backwards")
      previous[i]=right
    })
    if(ms===duration)break
    if(ms===step*4){
      const before=raster()
      send(1)
      assert(raster().equals(before),"a redraw advanced or restarted the timeline")
    }
    const delta=Math.min(step,duration-ms)
    tick(delta)
    ms+=delta
  }
  const final=raster()
  tick(1200)
  assert(!f.animated&&raster().equals(final),"settling changed the final plot")
  send(6,91)
  verify(6,50,0)
  tick(87)
  const interrupted=50-3*phase(87)
  verify(6,interrupted,87)
  const mid=raster()
  send(6,92)
  assert(raster().equals(mid),"reversal must start at the displayed position")
  tick(117)
  verify(6,interrupted+(50-interrupted)*phase(117),117)
  tick(1200)
  assert(!f.animated&&raster().equals(final),"rapid edits changed the resting image")
  send(6,91)
  tick(100)
  send(1,0,"",32|8)
  verify(6,47,duration)
  const reduced=raster()
  send(1)
  assert(raster().equals(reduced),"turning motion back on replayed the entry")
  console.log("ok  GanttChart",width,height,scale,"stable anchors, cubic sweep, reversal and exact resting frame")
}
