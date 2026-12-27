// Independent even-odd reference, including concave vertices and a hole.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"

const path=[[2,1],[42,1],[55,12],[42,23],[42,23],[2,23],[11,12]]
const pack=(line,inverse=0)=>[19,4,4,56,24,line.length,0,inverse,...line.map(([x,y])=>x|(y<<16))]
const restore=[3,0,0,0,0,0,0,0]
const fill=[1,0,0,64,32,-1,-1,0]
const distance=(x,y,line)=>{
  let inside=false,nearest=Infinity
  for(let i=0;i<line.length;i++){
    const [a,b]=line[i],[c,d]=line[(i+1)%line.length]
    if((b>y)!=(d>y)&&a+(c-a)*(y-b)/(d-b)>x)inside=!inside
    if(a===c&&b===d)continue
    const angle=Math.atan2(d-b,c-a)
    const tx=Math.cos(angle),ty=Math.sin(angle)
    const length=Math.hypot(d-b,c-a)
    const t=Math.max(0,Math.min(length,(x-a)*tx+(y-b)*ty))
    nearest=Math.min(nearest,Math.hypot(x-a-t*tx,y-b-t*ty))
  }
  return inside?-nearest:nearest
}
for(const file of ["software","software-basic"]){
  const module=new WebAssembly.Module(readFileSync(new URL("../ui/web/"+file+".wasm",import.meta.url)))
  const r=new WebAssembly.Instance(module).exports
  const draw=(scale,...ops)=>{
    const data=Uint32Array.from([0,0x3149554a,0,0xff000000,...ops.flat()])
    data[0]=data.byteLength
    new Uint32Array(r.memory.buffer,r.batch(),data.length).set(data)
    const p=r.render(data.byteLength,64,32,64*scale,32*scale)
    return p?Buffer.from(new Uint8Array(r.memory.buffer,p,64*32*4*scale*scale)):null
  }
  let frames=0
  for(const scale of [1,1.25,1.5,2,3])for(const invert of [0,1]){
    const mask=pack(path,invert),image=draw(scale,mask,fill,restore)
    assert(image)
    assert.deepEqual(image,draw(scale,pack([...path].reverse(),invert),fill,restore))
    for(let y=0;y<32*scale;y++)for(let x=0;x<64*scale;x++){
      const d=distance((x+.5)/scale-4,(y+.5)/scale-4,path)*scale
      const want=Math.round(Math.max(0,Math.min(1,.5+(invert?d:-d)))*255)
      const got=image[(y*64*scale+x)*4]
      assert(Math.abs(want-got)<=1,JSON.stringify({x,y,d,scale,want,got,invert,file}))
    }
    frames++
    if(invert)continue
    const wave=[17,4|(16<<16),4|(12<<16),56|(520<<16),24|(520<<16),-1,1000,0]
    const light=draw(scale,mask,wave,restore)
    const notch=draw(scale,mask,pack([[17,8],[32,8],[32,17],[17,17]],1),fill,restore,restore)
    const moved=draw(scale,[16,16384,32768,65536,65536,0,0,0],mask,fill,restore,restore)
    assert(light&&notch&&moved)
    let bright=0
    for(let i=0;i<image.length;i+=4){
      if(!image[i])assert.equal(light[i],0)
      if(light[i]>40)bright++
    }
    assert(bright>100)
    assert.equal(notch[(Math.floor(15*scale)*64*scale+Math.floor(30*scale))*4],0)
    assert(!moved.equals(image))
    frames+=3
  }
  const clip=pack(path)
  for(const bad of [clip.with(5,129),clip.with(5,2),clip.with(8,57),clip.with(7,2),clip.slice(0,-1)])
    assert.equal(draw(1,bad,fill,restore),null)
  // Warm masks, then change ink, pixel phase, scissor or one vertex.
  // The output should still match a cold, independent distance field.
  for(let i=0;i<16;i++){
    const shape=path.map(([x,y],j)=>[x+(j===6&&i%3===2?2:0),y])
    const shift=(i%4)+(i>=8?.25:0),start=i%5===0?16:0
    const value=i%2?119:255,ink=(0xff000000|value*0x10101)>>>0
    const image=draw(1,[2,start,0,64-start,32,0,0,0],[16,shift*65536,0,65536,65536,0,0,0],
      pack(shape),[1,0,0,64,32,ink,ink,0],restore,restore,restore)
    assert(image)
    for(let y=0;y<32;y++)for(let x=0;x<64;x++){
      const d=distance(x+.5-shift-4,y+.5-4,shape)
      const expected=x<start?0:Math.round(value*Math.max(0,Math.min(1,.5-d)))
      assert(Math.abs(image[(64*y+x)*4]-expected)<=1,JSON.stringify({file,i,x,y,d,expected}))
    }
    frames++
  }
  // Many large paths cannot overwrite the fixed-size mask arena.
  const large=pack(Array.from({length:128},(_,i)=>path[i%path.length]))
  assert.equal(draw(1,...Array.from({length:180},()=>[large,restore]).flat()),null)
  assert(draw(1,clip,fill,restore))
  console.log("ok ",file,frames,"contour frames, inverse, nested, fractional motion, wave clipping and malformed lengths")
}
