// Independent double-precision reference for the moving wave and rim.
// Use different saturated colours for the old surface and its destination.
// A white-on-black probe cannot detect a missing shadow or a hue leak.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
const sat=x=>Math.min(1,Math.max(0,x))
const ease=x=>sat(x)**2*(3-2*sat(x))
const halo=(x,r)=>(1+(x/r)**2)**-2
const arrivals=q=>1080*q/(1.33+Math.sqrt(Math.max(0,1.7689-1.32*q)))
const rgb=c=>[c>>>16&255,c>>>8&255,c&255]
function reference(x,y,w,h,px,py,age,clock,opacity,corner,scale,base,bright,alpha) {
  const a=w/2,b=h/2,x0=x-a,y0=y-b
  const u=Math.abs(x0)-a+corner,v=Math.abs(y0)-b+corner
  const sd=Math.hypot(Math.max(0,u),Math.max(0,v))+Math.min(0,Math.max(u,v))-corner
  if(sd*scale>=.5||!opacity)return base
  const reach=Math.hypot(Math.max(px,w-px),Math.max(py,h-py,h-2))+26
  const t=sat(age/540),fade=opacity/1000,front=reach*t*(1.33-.33*t)
  const dist=Math.hypot(x-px,y-py),gap=front-dist,end=ease((t-.64)/.36)
  const face=ease((40+gap)/70)*(1-end)+end
  const peak=(.38*(1-ease((6-gap)/55))*(1-ease((gap-6)/93))+
    .16*halo(dist,62)*(1-ease(t/.42)))*(1-end)
  const power=fade*ease(age/55)
  const nx=Math.max(u,0)*Math.sign(x0),ny=Math.max(v,0)*Math.sign(y0)
  const n=Math.max(.001,Math.hypot(nx,ny))
  const distance=Math.hypot(x-px-sd*nx/n,y-py-sd*ny/n)
  const border=front-distance,local=power*ease((border+5)/14)
  const elapsed=clock-arrivals(distance/reach)
  const impact=local*ease((elapsed+5)/32)*(1-ease((elapsed-30)/390))
  const taper=gap=>1-.955*(1-ease((gap+1)/48))*(1-ease((t-.84)/.16))
  const z=-sd/(23*taper(border))
  const shoulder=(.48*halo(z,.26)+.35*halo(z,.7))*ease(2*(1-z))
  const hit=clock-arrivals(dist/reach)
  const pulse=ease((hit+6)/24)*(1-ease((hit-24)/390))
  const rim=shoulder*(.56*local+.88*impact)+.28*impact*halo(z,.65)*ease((1-z)*2)
  const reached=power*ease((gap+4)/11)
  const band=.45*sat(2.2+sd)*reached+.55*sat(.75+1.45*taper(gap)+sd)*sat(reached*(1+pulse))
  const gain=reached*(.24+.49*pulse)
  const cover=alpha*fade*sat(.5-sd*scale)
  return base.map((old,i)=>{
    const fill=.44*old*(1-face)+bright[i]*face
    const lit=fill+(255-fill)*peak
    const limit=255-(255-old)*.44*(1-face)*(1-peak)
    const edge=Math.min(limit,lit+bright[i]*rim/fade)
    const line=bright[i]+(255-bright[i])*gain
    return Math.round(old+cover*(edge+(line-edge)*band-old))
  })
}
for(const file of ["software-basic","software"]){
  const src=readFileSync(new URL("../ui/web/"+file+".wasm",import.meta.url))
  const r=new WebAssembly.Instance(new WebAssembly.Module(src)).exports
  function draw(scale,w,h,px,py,age,clock,opacity,corner,base=0xff000000,light=0xffffffff){
    const op=[48,0x3149554a,0,base,17,4|(px<<16),4|(py<<16),w|(age<<16),h|(clock<<16),light,opacity,corner]
    new Uint32Array(r.memory.buffer,r.batch(),op.length).set(op)
    const p=r.render(48,168,56,168*scale,56*scale)
    return p&&new Uint8Array(r.memory.buffer,p,168*56*scale**2*4)
  }
  let checks=0,maxError=0
  for(const shape of [[160,48,12,17,0],[160,48,80,24,10],[160,48,120,33,24],[48,48,36,17,24]]){
    const [w,h,x,y,corner]=shape
    for(const scale of [1,1.125,1.25,1.5,2,2.75])for(const [age,clock,fade] of [
      [1,1,1000],[60,60,1000],[240,240,1000],[380,380,1000],[380,830,500],
      [540,540,1000],[840,840,1000],[1000,1050,191],[1099,1600,0]]){
      const bg=0xffb55426,color=scale===1.5?0x8534acd2:0xff34acd2
      const base=rgb(bg),bright=rgb(color)
      const px=draw(scale,w,h,x,y,age,clock,fade,corner,bg,color)
      assert(px)
      for(let j=0;j<56*scale;j++)for(let i=0;i<168*scale;i++){
        const expected=reference((i+.5)/scale-4,(j+.5)/scale-4,w,h,x,y,age,clock,fade,corner,scale,base,bright,(color>>>24)/255)
        const index=(j*168*scale+i)*4
        for(let ch=0;ch<3;ch++){
          const value=px[index+ch],error=Math.abs(value-expected[ch])
          maxError=Math.max(maxError,error)
          if(error>1)assert.fail(JSON.stringify({file,shape,scale,age,clock,fade,i,j,ch,value,expected}))
        }
        if(px[index+3]!==255)assert.fail("opaque surface lost alpha")
      }
      checks++
    }
  }
  // A real press starts in the left part of the face. Probe away from
  // the rim. After coverage, changing only the old colour has no effect.
  const light=0xff168bca
  for(const old of [0xff4f4f4f,0xff224b82,0xff195d4c,0xff573a7b,0xfff0faf0]){
    const at=(ms,x,fade=1000)=>{
      const offset=(28*168+4+x)*4
      return [...draw(1,160,48,18,24,ms,ms,fade,12,old,light).subarray(offset,offset+3)]
    }
    // The initial contact flash still contributes about one level at
    // this distance. It carries no colour from the arriving highlight.
    const flash=.16*halo(Math.hypot(120.5,.5),62)*(1-ease(60/540/.42))
    assert.deepEqual(at(60,138),rgb(old).map(n=>Math.round(.44*n*(1-flash)+255*flash)))
    assert(at(60,46)[0]>rgb(light)[0]+55,"missing crest")
    assert.deepEqual(at(540,28),rgb(light))
    assert.deepEqual(at(900,130),rgb(light))
    assert.deepEqual(at(900,130,0),rgb(old))
  }
  // Centre-line samples from BloomTaper.c's RENDER_TEST frames (grey
  // preset). A half-DIP shift matches its integer pixel centres. Avoid
  // the independent border palette and allow for byte rounding.
  for(const [age,samples] of [[60,[36,64,181,64,36]],[280,[154,140,119,140,154]],
                            [420,[138,119,119,119,138]],[700,[119,119,119,119,119]]]){
    const ops=[112,0x3149554a,0,0xff4f4f4f,16,32768,32768,65536,65536,0,0,0,
      17,150<<16,41<<16,300|(age<<16),82|(age<<16),0xff777777,1000,30,3,0,0,0,0,0,0,0]
    new Uint32Array(r.memory.buffer,r.batch(),ops.length).set(ops)
    const ptr=r.render(ops[0],302,84,302,84)
    assert(ptr)
    const row=new Uint8Array(r.memory.buffer,ptr+41*302*4,302*4)
    for(const [i,x] of [36,90,150,210,264].entries()){
      for(let c=0;c<3;c++)assert(Math.abs(row[x*4+c]-samples[i])<=1,JSON.stringify({file,age,x,c}))
    }
  }
  for(const args of [[48,48,49,18,60,60,1000,12],[0,48,0,0,20,20,10,0],
    [48,48,10,10,300,100,400,20],[42,48,24,24,100,130,1001,20],[48,48,0,0,100,100,1000,25]])
    assert.equal(draw(1,...args),0)
  // The same ink is used before, inside and after a nested SVG contour.
  // Shift and scale it independently from the face. The gradient must
  // remain in the face's coordinates, with no reset at the left clip.
  const key=0xffacf0cd,colors=[0xff08431d,0xff051321,0xffffffff,0xffcabcde]
  const brush=[22,99,key,...colors,58|(65<<8)]
  const packet=(ops,s=1)=>{
    const n=16+ops.length*4
    new Uint32Array(r.memory.buffer,r.batch(),n/4).set([n,0x3149554a,0,0xff624479,...ops])
    return r.render(n,168,56,168*s,56*s)
  }
  const pop=[3,0,0,0,0,0,0,0],clip=[2,4,4,160,48,0,0,0]
  const shape=[19,0,0,280,32,4,0,0,0,280,280+(32<<16),32<<16]
  let samples=0
  for(const s of [1,1.125,1.25,1.5,2,2.75])for(const age of [0,110,174,360]){
    const wave=[17,4+(12<<16),4+(24<<16),160+(age<<16),48+(age<<16),0xff73dfca,1000,12]
    const ptr=packet([...clip,...wave,...brush,16,14<<16,12<<16,32768,65536,0,0,0,
      ...shape,1,0,0,280,32,key,key,0,...pop,...pop,1,92,25,8,6,0xff8c31df,0xff8c31df,0,
      ...pop,1,4,5,8,45,key,key,0],s)
    assert(ptr)
    const img=new Uint8Array(r.memory.buffer,ptr,168*56*s*s*4)
    const t=age/540,front=(Math.hypot(148,46)+26)*t*(1.33-.33*t)
    const meta=new Float32Array(r.memory.buffer,r.inkWaves(),10)
    assert.equal(r.inkWaveWords(),10)
    assert(Math.abs(front-meta[3])<.001&&meta[1]===16*s&&meta[2]===28*s&&meta[4]===s)
    for(let j=16;j<=40;j+=6)for(let i=6;i<152;i++){
      const x=Math.floor(i*s),y=Math.floor(j*s)
      if(i>=10&&i<16||i>=91&&i<102&&(j!==28||i<93||i>=99))continue
      const d=Math.hypot((x+.5)/s-16,(y+.5)/s-28)-front+64
      const k=d<58?0:d<65?1:2,left=[0,58,65][k],right=[58,65,104][k]
      const weight=sat((d-left)/(right-left))
      const start=rgb(colors[k]),end=rgb(colors[k+1])
      const want=i<10?rgb(key):i>=93&&i<99&&j===28?rgb(0xff8c31df):
        start.map((v,ch)=>Math.round(v+(end[ch]-v)*weight))
      const pos=(y*168*s+x)*4
      for(let ch=0;ch<3;ch++)assert(Math.abs(img[pos+ch]-want[ch])<=1,
        JSON.stringify({s,age,i,j,ch,actual:img[pos+ch],want}))
      samples++
    }
  }
  const wave=[17,4,4,160,48,0xffffffff,1000,12]
  // A light crest between dark areas needs two narrow transitions.
  // After normalization the stop positions must still be in face DIP.
  const double=[17,4,4,160|(240<<16),48|(240<<16),0xff606060,1000,12]
  const ends=[22,9,key,0xffffffff,0xff000000,0xff000000,0xffffffff,
    24|(78<<8)|(22<<16)|(80<<24)]
  assert(packet([...double,...ends]))
  const f=new Float32Array(r.memory.buffer,r.inkWaves(),10)
  const stops=new Uint32Array(f.buffer,f.byteOffset,10)[9],t=240/540
  const front=(Math.hypot(160,48)+26)*t*(1.33-.33*t)
  for(const [i,d] of [0,stops&255,stops>>>8,104].entries())
    assert(Math.abs((f[3]-64+d)*f[4]-(front-64+[22,24,78,80][i]))<.3)
  for(const invalid of [brush,[...wave,...brush.slice(0,7)],[...wave,...brush.slice(0,7),34|(12<<8)],
    [...wave,22,0,key,1,...colors.slice(1),58|(65<<8)]])assert.equal(packet(invalid),0)
  assert(packet(wave)&&!r.inkWaveWords())
  console.log("ok ",file,samples,"radial ink samples, nested SVG masks, brush scope and validation")
  console.log("ok ",file,checks,"wave frames, max channel difference",maxError)
}
