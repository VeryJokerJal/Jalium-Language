// node tests/ui-debug-surfaces.mjs path/to/Debug/index.html
import assert from "node:assert/strict"
import {readFileSync as read} from "node:fs"
import {createRenderer} from "../ui/web/runtime.mjs"

const html=read(process.argv[2],"utf8")
const assets=JSON.parse(html.match(/const assets=(\{[^\n]+\})/)[1])
const app=Buffer.from(assets["./scene.wasm"],"base64")
const raster=Buffer.from(assets["./software.wasm"],"base64")
const types=read(new URL("../docs/ui-catalogue.tsv",import.meta.url),"utf8").trim().split("\n").slice(1).map(row=>row.split("\t")[0])
const geometry=f=>f.controls.map(({id,parent,x,y,w,h})=>[id,parent,x,y,w,h])
const luminance=rgb=>{
  const [r,g,b]=rgb.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
  return .2126*r+.7152*g+.0722*b
}
// The shader owns the HUD outline. Retain coverage when changing the
// application palette and when the HUD is resized on a fractional display.
{
  const render=createRenderer(app,raster,Buffer.alloc(264192))
  const main=(kind=1,x=0)=>render({width:1200,height:780,flags:8,kind,x})
  main()
  main(10,114)
  for(const theme of ["dark","light","dark again"]){
    if(theme!=="dark")main(6,4)
    let minimum=Infinity
    for(const [width,scale] of [[404,1],[272,1.25],[390,1.5],[404,2]]){
      // Keep system flags constant and supply equal times to all three stages.
      const f=render({debugView:32,width,height:118,scale,flags:8,debugSample:[100,(100<<16)|100,0]})
      const a=(x,y)=>f.pixels[4*(y*f.width+x)+3]
      for(const x of [0,f.width-1])for(const y of [0,f.height-1])assert.equal(a(x,y),0)
      assert.equal(a(12,12),255)
      assert(Array.from({length:16},(_,x)=>a(x,0)).some(v=>v>0&&v<255))
      const rgb=(x,y)=>{
        const at=4*(Math.floor(y*scale)*f.width+Math.floor(x*scale))
        return Array.from(f.pixels.subarray(at,at+3))
      }
      const bg=luminance(rgb(8,8))
      assert(theme==="light"?bg>.8:bg<.1)
      const stages=new Set()
      for(const c of f.controls.filter(c=>c.parent===62000)){
        const ink=[16,8,0].map(n=>c.ink>>n&255)
        assert.equal(c.ink>>>24,255)
        const fg=luminance(ink)
        const ratio=(Math.max(bg,fg)+.05)/(Math.min(bg,fg)+.05)
        assert(ratio>=4.5,[theme,c.name,ratio].join(" "))
        minimum=Math.min(minimum,ratio)
        if(c.id>=62083&&c.id<=62085){
          stages.add(c.ink)
          assert.deepEqual(rgb(c.x+c.w/2,37),ink)
        }
      }
      assert.equal(stages.size,3)
    }
    console.log("ok F3",theme,"theme and text contrast",minimum.toFixed(3))
  }
  console.log("ok F3 transparent corners and antialiased edges across theme and DPI changes")
}
for(const [width,height] of [[280,480],[520,306],[1000,480],[1280,800]]){
  const render=createRenderer(app,raster,Buffer.alloc(264192))
  let f
  const send=(kind,x=0,text="")=>f=render({kind,x,text,width,height,flags:8,scale:0.25})
  const node=id=>f.controls.find(c=>c.id===id)
  const surface=(debugView,width,height)=>render({debugView,width,height,flags:8,scale:0.25})
  send(1)
  for(const name of types){
    if(!node(5))send(6,3)
    send(7,5,name)
    send(6,30)
    assert.equal(node(9)?.name,name)
    const base=geometry(f)
    assert.equal(node(60008)?.parent,60006)
    if(node(30)){
      assert.equal(node(30).parent,60004)
      assert.equal(node(60004).parent,60002)
    }
    for(const child of f.controls){
      if(child.parent<60001||child.parent>60015)continue
      const parent=node(child.parent)
      assert(child.x>=parent.x&&child.y>=parent.y&&child.x+child.w<=parent.x+parent.w&&
        child.y+child.h<=parent.y+parent.h,name+" #"+child.id+" outside #"+parent.id)
    }
    const same=frame=>assert.deepEqual(geometry(frame),base,name)
    same(send(10,114))
    assert.equal(f.debugMode,5)
    const hud=surface(32,Math.min(404,width-8),118)
    assert(hud.controls.find(c=>c.id===62082)?.name.includes(width+" × "+height))
    same(send(10,123))
    assert.equal(f.debugMode,7)
    const inspector=surface(16,420,640)
    assert.equal(inspector.controls[0].w,420)
    assert(inspector.controls.some(c=>c.id===62010))
    const find=id=>inspector.controls.find(c=>c.id===id)
    assert.equal(find(62008).flags&24,24)
    assert.equal(find(62100).role,11)
    assert.equal(find(62100).value,"1")
    assert.equal(find(62101).value,"2")
    assert(find(62028).x>find(62008).x+find(62008).w)
    assert(!find(62005)&&!find(62006))
    assert(!inspector.controls.some(c=>c.id===62080))
    assert(inspector.controls.every(c=>c.x+c.w<=420&&c.y+c.h<=640))
    same(send(10,114))
    assert.equal(f.debugMode,3)
    same(send(10,123))
    assert.equal(f.debugMode,1)
  }
  console.log("ok",types.length,"unchanged application layouts",width,height)
}

// Check the inspector's live, per-side values against the scene's own
// border boxes. Sample the JUI1 background before text is composited.
for(const light of [false,true]){
  const render=createRenderer(app,raster,Buffer.alloc(264192))
  const main=(kind=1,x=0,text="")=>render({width:1280,height:800,scale:0.5,flags:8,kind,x,text})
  main()
  if(light)main(6,4)
  main(7,5,"Border")
  main(6,30)
  const source=main(10,123)
  const outer=id=>source.controls.find(c=>c.id===id)
  let minimum=Infinity
  for(const [width,height] of [[1080,760],[560,460],[420,306]]){
    for(const id of [60016,60003,5,60008,30]){
      const f=render({debugView:16,width,height,flags:8,kind:7,x:62011,text:"#"+id})
      const control=i=>f.controls.find(c=>c.id===i)
      const sides=base=>[1,2,3,4].map(n=>Number(control(base+n).name))
      const margin=sides(62710),border=sides(62720),padding=sides(62730)
      assert.match(control(62023).name,new RegExp("#"+id+"$"))
      if(id===60016){
        assert.deepEqual(margin,[8,8,8,8])
        assert.deepEqual(border,[4,4,4,4])
        assert.deepEqual(padding,[8,8,8,8])
      }
      if(id===60003){
        assert.deepEqual(border,[1,1,1,1])
        assert.deepEqual(padding,[1,1,1,1])
      }
      if(id===5){
        assert.deepEqual(border,[0,0,0,0])
        assert.deepEqual(padding,[0,2,0,36])
      }
      const {w,h}=outer(id)
      const contentW=w-border[1]-border[3]-padding[1]-padding[3]
      const contentH=h-border[0]-border[2]-padding[0]-padding[2]
      assert.equal(control(62741).name,contentW+" × "+contentH)
      assert.equal(control(62024).name,w+" × "+h)
      const inks=new Set()
      for(const c of f.controls.filter(c=>c.parent===62700)){
        inks.add(c.ink)
        assert.equal(c.ink>>>24,255)
        const at=4*(Math.floor(c.y+c.h/2)*width+Math.floor(c.x+(c.flags&8?c.w/2:3)))
        const bg=luminance(Array.from(f.pixels.slice(at,at+3)))
        const fg=luminance([16,8,0].map(n=>c.ink>>n&255))
        const ratio=(Math.max(bg,fg)+.05)/(Math.min(bg,fg)+.05)
        assert(ratio>=4.5,[c.name,c.id,ratio].join(" "))
        minimum=Math.min(minimum,ratio)
      }
      assert.equal(inks.size,4)
    }
  }
  console.log("ok",light?"light":"dark","box model dimensions, edges and colour contrast",minimum.toFixed(3))

  // Hover the Border row while the root stays selected. Compare all four
  // real bands with the inspector palette, including the first and last
  // pixel of each strip and the unchanged pixels just outside the margin.
  const panel=(kind=1,x=0,y=0,text="",height=760)=>render({debugView:16,width:1080,height,flags:8,kind,x,y,text})
  const paint=()=>render({width:1280,height:800,flags:8})
  const find=(f,id)=>f.controls.find(c=>c.id===id)
  const locate=(f,id)=>f.controls.find(c=>c.id>=62400&&c.id<62500&&c.name==="#"+id)
  const info=panel(7,62011,0,"#60016")
  const palette=[62710,62720,62730,62740].map(id=>find(info,id).ink)
  panel(6,62014)
  const root=panel(10,36)
  const row=locate(root,60016)
  const base=paint(),original=base.pixels.slice()
  const hover=panel(16,row.x,row.y+15)
  assert(hover.redrawTarget)
  assert.equal(find(hover,62023).name,find(root,62023).name)
  assert.equal(find(hover,62100).flags&2,2)
  assert(!panel(16,10,row.y+2).redrawTarget,"moving within the same row")
  const frame=paint()
  assert.deepEqual(geometry(frame),geometry(base))
  assert.equal(frame.state,base.state)
  const {x,y,w,h}=outer(60016)
  const check=(ix,iy,layer,alpha)=>{
    const offset=(iy*1280+ix)*4
    for(let c=0;c<3;++c){
      const ink=(palette[layer]>>>(16-c*8))&255
      const expected=(ink*alpha+original[offset+c]*(255-alpha))/255
      assert(Math.abs(frame.pixels[offset+c]-expected)<=1.1,[ix,iy,layer,c,expected,frame.pixels[offset+c]])
    }
  }
  for(const [inset,layer,alpha] of [[-9,0,0],[-8,0,144],[-1,0,144],[0,1,255],[3,1,255],
    [4,2,144],[11,2,144],[12,3,255],[13,3,51]]){
    check(x+inset,y+(h>>1),layer,alpha)
    check(x+w-1-inset,y+(h>>1),layer,alpha)
    check(x+(w>>1),y+inset,layer,alpha)
    check(x+(w>>1),y+h-1-inset,layer,alpha)
  }
  check(x-5,y-5,0,144)
  check(x+6,y+6,2,144)
  assert(panel(16,700,260).redrawTarget)
  assert.deepEqual(paint().pixels,original)
  const small=(kind,x,y)=>panel(kind,x,y,"",360)
  assert(small(16,80,150).redrawTarget)
  assert.notDeepEqual(paint().pixels.subarray(0,4),original.subarray(0,4))
  const before=small(1)
  const pixel=small(14,80,1)
  assert.equal(find(pixel,62401).y,find(before,62401).y-1)
  assert.equal(find(pixel,62400).h,find(before,62400).h-1)
  assert.equal(find(pixel,62400).name,find(before,62400).name)
  const moved=small(14,80,89)
  assert(moved.redrawTarget,"scrolling a different row under the pointer")
  assert.equal(find(moved,62023).name,find(root,62023).name)
  const target=outer(Number(find(moved,62400).name.slice(1)))
  const offset=(target.y*1280+target.x)*4
  assert.notDeepEqual(paint().pixels.subarray(offset,offset+4),original.subarray(offset,offset+4))
  assert(small(13).redrawTarget)
  assert(!small(13).redrawTarget)
  assert.deepEqual(paint().pixels,original)
  // Move through the diagram and the properties one DIP at a time.
  const propTop=find(small(1),62028).y
  const treeFirst=find(small(1),62400).name
  for(let delta=1;delta<=420;delta++){
    const frame=small(14,845,1)
    assert.equal(find(frame,62400).name,treeFirst)
    const box=find(frame,62700)
    if(delta<27)assert.equal(box.y,propTop+27-delta)
    if(delta===28)assert.equal(find(frame,62710).captionOffset>>>16,1)
    for(const c of frame.controls){
      if(c.id>=62500||c.id===62028||c.id===62029)
        assert(c.y>=propTop&&c.y+c.h<=354,[delta,c.id,c.y,c.h])
    }
  }
  assert(find(small(1),62616))
  small(14,845,-420)
  assert.equal(find(small(1),62028).h,27)
  for(let i=0;i<40;i++)main(16,200,220+i)
  const events=small(6,62004)
  const log=small(14,177,1)
  assert.equal(find(log,62100).h,find(events,62100).h-1)
  assert.equal(find(log,62101).y,find(events,62101).y-1)
  console.log("ok",light?"light":"dark","tree hover, four overlay bands, pixel scrolling, property clipping, events and cancellation")
}

{
  // A popup wheel has a private clock. A frame updates the same tree
  // node and keeps the rest of the application's state intact.
  const render=createRenderer(app,raster,Buffer.alloc(264192))
  const main=(kind=1,x=0)=>render({width:1200,height:780,flags:32,kind,x})
  const inspector=(kind=1,x=0,y=0)=>render({debugView:16,width:800,height:360,flags:32,kind,x,y})
  const read=(f,id)=>f.controls.find(c=>c.id===id)
  main()
  main(10,123)
  const base=inspector()
  const y=read(base,62401).y
  const start=inspector(14,87,48)
  assert(start.animated&&read(start,62401).y<y,"the inspector must move on input")
  const frame=inspector(17,16)
  assert(read(frame,62401).y<y&&read(frame,62401).y>y-30)
  assert.equal(read(frame,62401).name,read(base,62401).name)
  const end=inspector(17,320)
  assert(!end.animated)
  assert.equal(read(end,62400).name,read(base,62401).name)
  assert.equal(read(end,62400).captionOffset>>>16,18)
  const edge=inspector(14,87,-19)
  assert(!edge.animated)
  assert.equal(read(edge,62100).h,1,"keep the first tree item focusable down to the last pixel")
  assert.equal(read(edge,62400).name,read(base,62400).name)
  console.log("ok independent inspector animation and partial row after wheel")
}
