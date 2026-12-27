// Exercise the catalogue's event routing, not only the individual drawing APIs.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {openCompiler} from "../web/compiler.mjs"
import {sceneSource} from "../tools/ui-scene.mjs"
import {createRenderer} from "../ui/web/runtime.mjs"

const path=name=>new URL("../"+name,import.meta.url)
const read=name=>readFileSync(path(name))
const compile=await openCompiler(read("bin/jalc.wasm"))
const software=read("ui/web/software.wasm")
const options={release:true,stdlib:read("stdlib/Std.UI.jalpkg")}
const near=(a,b)=>assert(Math.abs(a-b)<=1,`expected ${b} DIP, got ${a}`)

for(const project of ["gallery.jalproj","examples/ui/catalogue.jalproj"]){
  const scene=compile(sceneSource(path(project)),"wasm32",options)
  for(const [width,height] of [[1200,780],[280,480],[520,306]]){
    const render=createRenderer(scene,software,Buffer.alloc(264192))
    let frame
    const send=(kind=1,x=0,y=0,text="")=>frame=render({kind,x,y,text,width,height,flags:40})
    const get=id=>frame.controls.find(c=>c.id===id)
    const select=name=>{
      if(!get(5))send(6,3)
      send(7,5,0,name)
      assert.equal(get(30).name,name)
      send(6,30)
      assert.equal(get(9).name,name)
      const b=get(279)??get(280)
      assert(b?.flags&32,name+" needs a focusable canvas")
      return b
    }
    const raster=({x,y,w,h})=>{
      const data=Buffer.from(frame.pixels.buffer,frame.pixels.byteOffset,frame.pixels.byteLength)
      const rows=[]
      for(let j=y;j<y+h;j++)rows.push(data.subarray((j*width+x)*4,(j*width+x+w)*4))
      return Buffer.concat(rows)
    }
    const drag=(x,y,dx,dy)=>{
      send(11,x,y)
      send(16,x+dx,y+dy)
      send(12,x+dx,y+dy)
    }
    const positions=()=>[240,241,242,243].map(id=>[get(id).x,get(id).y])
    const check=(before,dx,dy,only=-1)=>positions().forEach(([x,y],i)=>{
      const move=only===-1||only===i
      near(x,before[i][0]+(move?dx:0))
      near(y,before[i][1]+(move?dy:0))
    })
    send()
    const b=select("FlowchartDiagram")
    const start=positions()
    const [x,y]=start[0]
    // Off-centre grabs retain their offset. Include the last release sample.
    send(11,x+5,y+18)
    assert(get(279).flags&4)
    check(start,0,0)
    send(16,x+5,y+32)
    check(start,0,14,0)
    send(12,x+25,y+32)
    check(start,20,14,0)
    const dropped=positions()
    send(16,1,1)
    send(6,92)
    assert.deepEqual(positions(),dropped)
    // Plain arrows translate the graph. Shift changes only the current node.
    send(8,279)
    send(10,39,1)
    check(dropped,12,0,1)
    send(10,36)
    assert.deepEqual(positions(),start)
    send(10,38)
    check(start,0,-12)
    send(10,36)
    const px=b.x+7,py=b.y+7
    // Dragging a blank corner moves every node by the same amount, even
    // for a one-DIP move or an immediate change of direction.
    send(11,px,py)
    for(const d of [1,2,3,0,-1,0]){
      send(16,px+d,py-d)
      assert.deepEqual(positions(),start.map(([x,y])=>[x+d,y-d]))
    }
    send(12,px,py)
    drag(px,py,14,12)
    check(start,14,12)
    const panned=positions()
    for(const event of [[13],[15],[18],[10,27]]){
      send(11,px,py)
      send(16,b.x+b.w,b.y+b.h)
      for(const [u,v] of positions())assert(u>=b.x&&v>=b.y&&u+52<=b.x+b.w&&v+28<=b.y+b.h)
      send(...event)
      send(12,1,1)
      assert.deepEqual(positions(),panned)
    }
    drag(1,1,b.x+23,b.y+31)
    assert.deepEqual(positions(),panned)
    send(6,90)
    assert.deepEqual(positions(),start)
    if(get(911)){
      send(11,px,py)
      send(16,px+10,py+10)
      send(6,911)
      send(12,px+30,py+30)
      send(6,910)
      send(16,px+20,py+20)
      assert.deepEqual(positions(),start)
    }
    // An overlapping node remains on top when picked up again. The
    // underlying label reappears as soon as the two faces separate.
    const [tx,ty]=start[2]
    drag(x+24,y+12,tx-x,ty-y)
    assert(get(240)&&!get(242))
    drag(tx+24,ty+12,x-tx,y-ty)
    assert.deepEqual(positions(),start)

    const net=select("NetworkGraph")
    const nx=net.x+12+Math.floor((net.w-24)*.15),ny=net.y+Math.floor(net.h/2)
    const pixel=(x,y)=>new Uint32Array(frame.pixels.buffer,frame.pixels.byteOffset,frame.width*frame.height)[y*width+x]
    const selected=pixel(net.x+Math.floor(net.w/2),net.y+12+Math.floor((net.h-24)*.84))
    const accent=(x,y)=>pixel(x,y)===selected
    drag(nx+4,ny,28,-23)
    assert(accent(nx+28,ny-23)&&!accent(nx,ny),"the grabbed station should follow the pointer")
    drag(net.x+6,net.y+6,11,14)
    assert(accent(nx+39,ny-9),"panning should include the moved station")

    for(const name of ["SankeyDiagram","MiniMap","MiniMapSurface","Viewport3D","MapScaleBar","GeographicHeatmap","GeographicHeatmapView"]){
      const box=select(name)
      const x=box.x+19,y=box.y+18
      const image=raster(box)
      send(11,x,y)
      assert(image.equals(raster(box)),name+" jumped on press")
      const dx=name.startsWith("MiniMap")?0:26
      const dy=name==="Viewport3D"?0:24
      send(16,x+dx,y+dy)
      assert(!image.equals(raster(box)),name+" ignored drag")
      send(16,x,y)
      send(12,x,y)
      assert(image.equals(raster(box)),name+" drifted after a round trip")
    }
    for(const name of ["MiniMap","MiniMapSurface"]){
      const box=select(name)
      const travel=box.h-48,home=Math.round(travel/2)
      // Sample just inside the right edge, clear of the text and the scale.
      const x=box.x+box.w-8,ink=pixel(x,box.y)
      const grid=new Set(Array.from({length:6},(_,i)=>Math.floor(i*(box.h-1)/5)))
      const checkTop=top=>{
        for(let i=0;i<box.h;i++)if(!grid.has(i))
          assert.equal(pixel(x,box.y+i)===ink,i>=top&&i<top+48,
            `${name}: expected viewport at ${top}, mismatch on row ${i}`)
      }
      const y=box.y+home+5
      send(11,x,y)
      checkTop(home)
      for(const dy of [0,1,15,16,-1,-15,box.h,-box.h,0]){
        send(16,box.x-5,Math.max(0,y+dy))
        checkTop(Math.max(0,Math.min(travel,home+dy)))
      }
      send(12,x,y+7)
      send(16,x,y+30)
      checkTop(home+7)
      send(11,x,y+7)
      send(16,x,y-14)
      checkTop(home-14)
      send(13)
      checkTop(home+7)
      // Start each new grab at the last painted position. Even one-DIP
      // drags must advance immediately, without a tick or a release.
      for(let i=7;i<12;i++){
        send(11,x,y+i)
        send(16,x,y+i+1)
        checkTop(home+i+1)
        send(12,x,y+i+1)
      }
      send(8,279)
      send(10,38)
      checkTop(home)
      send(10,40)
      checkTop(home+12)
      send(10,36)
      checkTop(home)
    }
    for(const name of ["MermaidDiagram","MarkdownDiagram"]){
      const area=select(name)
      const field=get(120),first=get(240)
      drag(field.x+8,field.y+5,18,76)
      assert.equal(get(240).y,first.y)
      drag(area.x+6,area.y+6,12,10)
      near(get(240).x,first.x+12)
      near(get(240).y,first.y+10)
      assert.equal(get(120).value,field.value)
      send(6,241)
      assert(get(241).flags&2)
      send(7,120,0,"A-->B-->C-->D-->E")
      assert(get(244),"use the layout margins when fitting longer diagrams")
      send(7,120,0,"A-->")
      assert(get(281)&&!get(279))
    }
    console.log("ok",project,width,height,"diagram dragging, selection, keyboard, cancel and bounds")
  }
}
