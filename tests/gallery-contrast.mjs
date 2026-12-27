// Measure the native text colours against the scene before the host paints
// glyphs. Use the dominant colour near the text to avoid icons and edges.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {openCompiler} from "../web/compiler.mjs"
import {sceneSource} from "../tools/ui-scene.mjs"
import {createRenderer} from "../ui/web/runtime.mjs"

const path=file=>new URL("../"+file,import.meta.url)
const read=file=>readFileSync(path(file))
const compile=await openCompiler(read("bin/jalc.wasm"))
const scene=compile(sceneSource(path("gallery.jalproj")),"wasm32",
  {release:true,stdlib:read("stdlib/Std.UI.jalpkg")})
const names=read("docs/ui-catalogue.tsv").toString().trim().split("\n").slice(1).map(row=>row.split("\t")[0])
const software=read("ui/web/software.wasm")
const hex=c=>"#"+(c&0xffffff).toString(16).padStart(6,"0")
function luminance(rgb){
  const linear=v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4
  const channel=shift=>linear(((rgb>>>shift)&255)/255)
  return .2126*channel(16)+.7152*channel(8)+.0722*channel(0)
}
const scale=0.5
// Pair the sampled background pixel with the actual brush at that point.
// The semantic fallback colour only applies outside an active press.
function waveInk(c,x,y){
  if(!c.wave)return c.ink
  const {x:l,y:t,ux,uy,colors,front,band}=c.wave
  const d=Math.hypot((x-l)/ux,(y-t)/uy)-front+64
  const b=[0,band&255,band>>>8,104]
  const j=d<b[1]?0:d<b[2]?1:2,weight=Math.min(1,Math.max(0,(d-b[j])/(b[j+1]-b[j])))
  const mix=n=>Math.round((colors[j]>>>n&255)*(1-weight)+(colors[j+1]>>>n&255)*weight)
  return mix(16)<<16|mix(8)<<8|mix(0)
}
function background({pixels,width},c){
  const centered=c.flags&8
  // Native captions begin after the leading glyph. Sampling 22 DIP from
  // the left edge of a short label such as Table would read the icon.
  const inset=c.role===3&&c.flags&32?(centered?26:42):c.role===10&&c.flags&32?12:0
  const mid=(c.w-inset)/2
  const pos=centered?mid:Math.min(mid,Math.max(10,c.size*c.name.length*.32))
  const x=Math.floor((c.x+inset+pos)*scale)
  const y=Math.floor((c.y+c.h/2)*scale)
  const frequencies=new Map()
  let most=0,fill,sampleX=x,sampleY=y
  for(let j=y-3;j<=y+3;j++)for(let i=x-4;i<=x+4;i++){
    const p=(j*width+i)*4
    const rgb=pixels[p]<<16|pixels[p+1]<<8|pixels[p+2]
    const n=(frequencies.get(rgb)??0)+1
    frequencies.set(rgb,n)
    if(n>most){most=n;fill=rgb;sampleX=i;sampleY=j}
  }
  return [fill,waveInk(c,(sampleX+.5)/scale,(sampleY+.5)/scale)]
}
for(const theme of ["dark","light"]){
  const render=createRenderer(scene,software,Buffer.alloc(264192))
  let frame,worst=Infinity
  function send(kind=1,x=0,text="",y=0){
    frame=render({width:1280,height:800,scale,flags:32,kind,x,y,text})
  }
  function check(page,fullSyntax=false){
    for(const c of frame.controls){
      // Groups, images, dialogs and icon-only buttons have no body text.
      if([1,8,13].includes(c.role)||c.flags&64||!c.name.trim()||c.role===5&&!c.value)continue
      assert.equal(c.ink>>>24,255,page+" opaque text "+c.id)
      const [bg,foreground]=background(frame,c)
      const colors=[foreground]
      // Terminal and document demos supply their own styled runs. Test the
      // colours used there and all 16 available classes in the JAL readers.
      if(c.role===2&&c.flags&128&&c.value.startsWith("JAL1")){
        const styles=fullSyntax?"ABCDEFGHIJKLMNOP":new Set(c.value.slice(100))
        for(const style of styles){
          const i=4+(style.charCodeAt(0)-65)*6
          colors.push(parseInt(c.value.slice(i,i+6),16))
        }
      }
      for(const fg of colors){
        const a=luminance(bg),b=luminance(fg)
        const contrast=(Math.max(a,b)+.05)/(Math.min(a,b)+.05)
        assert(contrast>=4.5,[theme,page,c.id,c.name,hex(fg),hex(bg),contrast].join(" "))
        worst=Math.min(worst,contrast)
      }
    }
  }
  send()
  if(theme==="light")send(6,4)
  check("overview")
  for(const name of names){
    send(7,5,name)
    send(6,30)
    assert.equal(frame.controls.find(c=>c.id===9)?.name,name)
    check(name)
    if(name==="RibbonGallery"){
      send(6,211)
      check("dark swatches")
    }
  }
  for(const id of [911,912,901,10,81,902,934,1101,1107]){
    assert(frame.controls.some(c=>c.id===id),"missing "+id)
    send(6,id)
    check("action "+id,true)
  }
  // Check native captions while the canvas underneath is changing, in
  // addition to static views and keyboard activations.
  for(const id of [902,901,900,910,911,912]){
    send(6,id)
    const c=frame.controls.find(v=>v.id===id)
    const x=c.x+Math.floor(c.w/2),y=c.y+Math.floor(c.h/2)
    send(16,x,"",y)
    send(17,180)
    check("hover "+id)
    send(11,x,"",y)
    for(const dt of [8,24,32,80,140,220]){
      send(17,dt)
      check("hold "+id+" +"+dt)
    }
    send(12,x,"",y)
    for(const dt of [17,68,115,560]){
      send(17,dt)
      check("release "+id+" +"+dt)
    }
  }
  // Exercise the Windows-only selector with the same JAL scene. A font
  // callback supplies a deterministic size so this test can run headless.
  const desktop=createRenderer(scene,software,Buffer.alloc(264192),{
    platform:3,measureLine:(role,flags,size,name)=>[name==="Jalium UI Mini"?136:112,28]
  })
  const dispatch=(kind=1,x=0,text="")=>{
    frame=desktop({width:1280,height:800,scale,flags:32,kind,x,text})
    return frame.controls.find(c=>c.id===2)
  }
  const brand=dispatch()
  assert.deepEqual([brand.w,brand.h],[136,28])
  if(theme==="light")dispatch(6,4)
  dispatch(7,5,"TextBlock")
  dispatch(6,30)
  for(const id of [945,946,944]){
    const c=dispatch(6,id)
    assert.deepEqual([c.x,c.y,c.w,c.h],[brand.x,brand.y,brand.w,brand.h])
    for(const button of [944,945,946])
      assert.equal(!!(frame.controls.find(c=>c.id===button).flags&2),button===id)
    assert.equal(dispatch().w,136)
    check("Windows TextBlock "+id)
  }
  console.log("ok",theme,names.length,"previews, readers, tour and lessons. Minimum sampled ratio",worst.toFixed(3))
}
