// Independent area oracle. Do not obtain reference pixels from the renderer.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
const one=65536
const move=(x,y,s=1,t=s)=>[16,x*one,y*one,s*one,t*one,0,0,0]
const end=[3,0,0,0,0,0,0,0]
const ink=0xffffffff
const rect=(x,y,w,h)=>[1,x,y,w,h,ink,ink,0]
const clip=(x,y,w,h)=>[2,x,y,w,h,0,0,0]
const mesh=(x,y,w,h)=>[9,x,y,w,h,2,2,0,0,ink,10000,ink,0,ink,10000,ink]
const area=(x,a,b)=>Math.max(0,Math.min(x+1,b)-Math.max(x,a))
for(const kind of ["software","software-basic"]){
  const file=new URL("../ui/web/"+kind+".wasm",import.meta.url)
  const r=new WebAssembly.Instance(new WebAssembly.Module(readFileSync(file))).exports
  function render(scale,ops){
    const words=Uint32Array.from([0,0x3149554a,0,0xff000000,...ops.flat()])
    words[0]=words.byteLength
    new Uint32Array(r.memory.buffer,r.batch(),words.length).set(words)
    const w=32*scale,h=24*scale
    const ptr=r.render(words.byteLength,32,24,w,h)
    return ptr?Buffer.from(new Uint8Array(r.memory.buffer,ptr,w*h*4)):null
  }
  const damage=()=>[...new Uint32Array(r.memory.buffer,r.damage(),4)]
  let cases=0
  const verify=(s,ops,...regions)=>{
    const image=render(s,ops)
    assert(image,JSON.stringify(ops))
    for(let y=0;y<24*s;y++)for(let x=0;x<32*s;x++){
      let k=0
      for(const [l,t,r,b] of regions)
        k+=(1-k)*area(x,l*s,r*s)*area(y,t*s,b*s)
      const index=(y*32*s+x)*4
      const expected=Math.round(255*k)
      for(let c=index;c<index+3;c++)if(Math.abs(image[c]-expected)>1)
        assert.fail(JSON.stringify({kind,s,ops,x,y,expected,actual:image[c]}))
      assert.equal(image[index+3],255)
    }
    cases++
    return image
  }
  for(const s of [1,1.125,1.25,1.5,2,2.75]){
    // The basic host deliberately rejects effect layers, including meshes.
    if(kind==="software-basic")assert.equal(render(s,[move(.5,.5),mesh(0,0,5,5),end]),null)
    for(const shape of kind==="software"?[rect,mesh]:[rect]){
      for(const x of [-.625,-.25,0,.125,.5,.875,1.25]){
        const ops=[move(x,.75),shape(3,4,6,8),end]
        const pixels=verify(s,ops,[3+x,4.75,9+x,12.75])
        assert.deepEqual(render(s,ops),pixels)
        const [, ,width,height]=damage()
        assert(width*height===0,"stable frames must be retained")
      }
      verify(s,[move(3.25,2.25,.25,.125),shape(0,0,1,1),end],[3.25,2.25,3.5,2.375])
      verify(s,[move(.125,-.25,1.5,.75),clip(2,3,8,9),move(1.25,1.5,1.25,2),
        shape(0,0,5,8),end,end,end,rect(16,14,3,5)],[3.125,2,11.375,8.75],[16,14,19,19])
      verify(s,[move(-20,-20),shape(0,0,2,2),end])
      verify(s,[move(.125,.25),clip(1,2,9,7),shape(0,0,20,20),end,end],[1.125,2.25,10.125,9.25])
    }
    // A change must invalidate both the vacated edge and the arriving one.
    const a=verify(s,[move(.125,.25),rect(6,7,4,5),end],[6.125,7.25,10.125,12.25])
    const b=verify(s,[move(.25,.375),rect(6,7,4,5),end],[6.25,7.375,10.25,12.375])
    assert(!a.equals(b))
    const [x,y,w,h]=damage()
    assert(x<=6.125*s&&y<=7.25*s&&x+w>=10.25*s&&y+h>=12.375*s)
    assert(w<32*s&&h<24*s)
    const ops=[move(1.5,.5),rect(1,2,10,10),end]
    const expected=verify(s,ops,[2.5,2.5,12.5,12.5])
    r.invalidate()
    assert.deepEqual(render(s,ops),expected)
  }
  // Integrate vertical pixel coverage along the actual line, independently
  // of signed distance, gap tags and the shader's antialiasing function.
  // The zero crossing need not land at an integer or half-pixel boundary.
  let strict=0,fringe=0,peak=0
  for(const s of [1,1.125,1.25,1.5,2,2.75])for(const [y0,y1,base] of [
    [2,20,13],[19,3,7],[2,18,21],[18,3,21],[21,4,2],[4,21,2],[15,15,8],[9,15,9],[10,2,2]
  ]){
    const image=render(s,[[14,3,y0,25,y1,ink,0x80000000,base]])
    assert(image)
    for(let x=Math.ceil(3*s);x<Math.floor(28*s);x++)for(let y=0;y<24*s;y++){
      let expected=0
      for(let i=0;i<32;i++){
        const t=((x+(i+.5)/32)/s-3)/25
        const v=(y0+(y1-y0)*t)*s
        expected+=area(y,Math.min(base*s,v),Math.max(base*s,v))/32
      }
      const actual=image[(y*32*s+x)*4]/255
      const error=Math.abs(expected-actual)
      if(expected===0||expected===1)strict++
      else fringe++
      peak=Math.max(error,peak)
      assert(error<.004,JSON.stringify({kind,s,x,y,y0,y1,base,expected,actual}))
    }
  }
  // Fractional edges and a clipped origin, including an area narrower than
  // one device pixel. Integrate at sub-samples within the visible interval.
  let clippedPeak=0,checked=0
  for(const s of [1,1.125,1.25,1.5,2,2.75]){
    for(const [y0,y1,base,width,k] of [[4,21,12,1,.5],[20,5,21,9,1],[10,3,1,11,1],[8,18,6,20,.5]]){
      const image=render(s,[move(.375,.125,k,1),clip(2,4,17,15),[14,3,y0,width,y1,ink,0x80000000,base],end,end])
      const start=(.375+3*k)*s,right=(.375+Math.min(3+width,19)*k)*s
      for(let y=0;y<24*s;y++)for(let x=Math.floor(start);x<Math.ceil(right);x++){
        const l=Math.max(x,start),r=Math.min(x+1,right)
        const t=Math.max(y,4.125*s),b=Math.min(y+1,19.125*s)
        let expected=0
        if(t<b)for(let i=0;i<128;i++){
          const v=(l+(r-l)*(i+.5)/128-start)/(width*s*k)
          const end=(.125+y0+(y1-y0)*v)*s,zero=(.125+base)*s
          expected+=Math.max(0,Math.min(Math.max(end,zero),b)-Math.max(Math.min(end,zero),t))*(r-l)/128
        }
        const actual=image[(y*32*s+x)*4]/255
        const error=Math.abs(actual-expected)
        clippedPeak=Math.max(error,clippedPeak);checked++
        assert(error<.004,JSON.stringify({kind,s,x,y,y0,y1,base,width,k,expected,actual}))
      }
    }
  }
  console.log("ok ",kind,checked,"clipped area samples, max error",clippedPeak.toFixed(3))
  assert.equal(render(1,[[14,0,4,8,8,ink,0x80010000,2]]),null)
  console.log("ok ",kind,strict,"interior/exterior,",fringe,"fringe samples in signed areas, max error",peak.toFixed(3))
  // A projected caption has stable logical bounds. Corrupt suffixes and
  // attempts to transform an editable field must fail closed.
  const caption=[18,2,3,20,17,9,3|(8<<8)|(13<<16),4,ink,0,0x64636261,8125|(7750<<16),1030|(1010<<16)]
  verify(1,[caption])
  const cropped=caption.with(6,2|(13<<16)).with(-2,37|(13<<16)).with(-1,84|(30<<16)|0x80000000)
  verify(1,[cropped])
  // Controls.clippedRow also accepts buttons. The cropped baseline uses
  // the same suffix and does not move the button's logical hit target.
  verify(1,[cropped.with(6,3|(13<<16))])
  assert.equal(r.controlCount(),1)
  const at=new Uint32Array(r.memory.buffer,r.controls(),1)[0]
  assert.deepEqual([...new Uint32Array(r.memory.buffer,r.batch()+at+4,4)],[2,3,20,17])
  for(const bad of [[caption.slice(0,-1)],[caption.with(6,5|(13<<16))],
    [cropped.with(6,5|(13<<16))],[cropped.with(-2,65)],[cropped.with(-2,14<<16)],
    [caption.with(-2,17000)],[caption.with(-1,999)],
    [caption.with(-1,2000|(1030<<16))],[end],[move(0,0)],[move(0,0,0),end],[move(0,0,-1),end],
    [move(0,0,1,257),end],[move(0,0,256),move(0,0,256),end,end],
    [[16,0,0,one,one,42,0,0],end],[...Array(17).fill(move(1,1)),...Array(17).fill(end)]]){
    assert.equal(render(1,bad),null)
    verify(1,[rect(1,2,4,5)],[1,2,5,7])
  }
  console.log("ok ",kind,cases,"fractional transforms, thin edges, clipping, mesh, retained damage and recovery")
}
