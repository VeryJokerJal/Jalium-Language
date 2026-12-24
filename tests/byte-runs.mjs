// Check unrolled edits with independent incoming bytes. The reference
// uses the original conservation laws and a full u32 after every step.
import { strict as assert } from "node:assert"
import { openSession } from "../web/session.mjs"
import { machine } from "./isa/host.mjs"

// Crossing the large-source threshold changes representation only.
// Repeated calls, owners that move at link time, mismatched addresses
// and extra observable effects exercise direct linking and fallback.
function verifyByteLinks({all,source,directCompile,execute}) {
  const decl=source("reel").split("main noalloc")[0]
  const pad="//"+" ".repeat(1024*1024)+"\n"
  let builds=0,outputs=0
  for(const options of [{},{twice:true},{skew:true},{live:true},{extra:true},
      {second:true},{guard:true},{gap:1},{unused:true},{other:true}]){
    const {text,length}=experiment(decl,11,24,{...options,add:true,tail:true})
    const unit=options.unused?"buffer before[611]; "+text:options.other?
      text.replace("v=block10(","do block7(321)?;v=block10("):text
    const ref=directCompile(unit,"wasm32")
    const records=[0,1,127,255].map(n=>{
      const b=Buffer.from(Array.from({length},(_,i)=>i*n+179))
      b.writeUInt32LE(n?n*149451:0xffffffff)
      return [b,execute(ref,b)]
    })
    for(const target of [...all,"macos-system"]){
      const plain=Buffer.from(directCompile(unit,target,{release:true}))
      const packed=Buffer.from(directCompile(pad+unit,target,{release:true}))
      assert(packed.equals(plain),target+" large release mismatch "+JSON.stringify(options))
      ++builds
      if(target==="macos-system")continue
      const run=target==="wasm32"?b=>execute(packed,b):machine(target,packed)
      for(const [b,want] of records){
        const out=run(b)
        assert.deepEqual(Array.isArray(out)?out:[out.status,out.stdout],want,target+" "+JSON.stringify(options))
        ++outputs
      }
    }
  }
  console.log("ok ",builds,"large release byte links,",outputs,"dynamic outputs")
}

function experiment(decl,groups,width,options) {
  const {gap=0,period=0,tail=false,add=false,drift=false,live=false,skew=false,
    dynamic=false,extra=false,guard=false,offset=1,mask=15,second=false,
    bad=false,zero=false,near=false,twice=false,single=false,literal,start=100,free=15}=options
  const steps=[]
  let index=0,termIndex=0
  const length=groups*(width+gap)+11
  const code=[`buffer data[${length}];`,decl,
    "plus(v,x,y)=v+%((x+%1)*%y);"]
  for(let i=0;i<groups;i++){
    const value=i?"block"+(i-1)+"(x)?":"x"
    const prefix=add&&i%3===0
    const bias=options.aligned?255:drift&&i===3?200:100
    code.push(`block${i}(x)? = { v := ${prefix?`plus(${value},${bias},17)`:value};`)
    code.push(`clip := Reel(${start},15,4,3,${free});`)
    if(prefix)steps.push(v=>(v+(bias+1)*17)>>>0)
    if(guard)code.push("when x != 0 {")
    for(let j=0;j<width;j++){
      const at=7+index++
      const k=skew&&j===2?at-1:at
      const mix=second&&i===2&&j===0?at-2:k
      const subscript=dynamic&&j===1?"(v & 3)":String(k)
      const currentOffset=bad&&j===width-1?19:offset
      const f=`(((v+%data[${subscript}]) & ${mask}) +% ${currentOffset})`
      const rhs=[`resize(${f})`,`trim(${start+60}-%4*%${f})`,`reserve(${free+45}-%3*%${f})`][at%3]
      const t=termIndex++
      const term=literal?literal(t):zero?0:1+((period?t%period:t)*53+11+(near&&i===groups-1&&j===width-1?1:0))%255
      code.push(`edit clip.${rhs}?;`)
      if(extra&&j===0)code.push("write clip.count();")
      const left=options.swap?"first":"count",right=options.swap?"count":"first"
      code.push(`v -> (v ^ clip.${left}())${term?" +% "+term:""} +% data[${mix}];`)
      if(!single)code.push(`v -> v ^ clip.${right}(); v -> v ^ clip.available();`)
      steps.push((v,data,out)=>{
        const n=((v+data[dynamic&&j===1?v&3:k])&mask)+currentOffset
        if(n>20)return null
        if(extra&&j===0)out.push(n)
        const first=start+60-4*n
        const a=((v^(options.swap?first:n))+term+data[mix])>>>0
        return single?a:(a^(options.swap?n:first)^(free+45-3*n))>>>0
      })
    }
    if(guard)code.push("}")
    if(typeof tail==="number"?i<tail:tail&&i%2===0){
      const t=termIndex++,term=1+((period?t%period:t)*53+11)%255
      const flip=options.tailXor?.(i)??67
      code.push(`v -> (v ^ ${flip}) +% ${term};`)
      steps.push(v=>((v^flip)+term)>>>0)
    }
    if(live)code.push("write clip.first();")
    code.push("v; }")
    index+=gap
  }
  const name="block"+(groups-1)
  code.push(`main={n=read into data[0..${length}]; v=${name}(data[0:le32])?;`)
  if(twice)code.push(`do ${name}(v)?;`)
  code.push("data[0:le32]->v;write from data[0..4];0;}")
  const run=data=>{
    let v=data.readUInt32LE(0)
    const out=[]
    for(const step of steps){
      v=step(v,data,out)
      if(v===null)return null
    }
    const result=Buffer.alloc(4)
    result.writeUInt32LE(v)
    return [0,Buffer.concat([Buffer.from(out),result])]
  }
  return {text:code.join("\n"),length,run}
}

export function verifyByteRuns({all,directCompile,seedCompile,source,execute}) {
  verifyByteLinks({all,source,directCompile,execute})
  const decl=source("reel").split("main noalloc")[0]
  let samples=0,compact=0,fallback=0
  const cases=[
    [1,1,{}],[1,2,{}],[2,4,{}],[3,3,{}],[6,12,{add:true,tail:true,period:17}],
    [4,5,{single:true}],[4,8,{period:9,zero:true}],[5,7,{mask:7,offset:3,tail:true}],
    [4,11,{add:true,period:13,near:true}],[3,24,{tail:true,add:true}],
    [4,9,{period:12}],[4,6,{drift:true,add:true}],[3,7,{extra:true}],
    [6,5,{gap:1}],[3,5,{live:true}],[3,7,{skew:true}],[4,5,{second:true}],
    [3,7,{dynamic:true}],[3,5,{guard:true}],[3,8,{bad:true}],
    [4,6,{twice:true}],[3,112,{}],[3,113,{}],
    [22,24,{tail:true,period:29,add:true}],[19,27,{period:37,near:true}],
    [24,23,{mask:7,offset:3}],[9,59,{mask:3,offset:11,single:true}],
    [10,52,{tail:true,mask:1,offset:1,period:71,add:true}],
    // In the first pair the largest first() is 255 or 256. Then
    // cancel two identical high bits, or leave only the second one.
    [23,23,{start:199}],[23,23,{start:200,wide:true}],
    [23,23,{start:356,free:271}],[23,23,{free:271,wide:true}],
    [16,32,{zero:true}],[7,73,{add:true}],[262,3,{period:17}],
    [16,32,{swap:true}], [16,32,{swap:true,single:true}],
    [16,32,{mask:3,offset:6,single:true}], [16,32,{mask:7,offset:0}],
    [64,8,{tail:true,period:71}],[52,10,{add:true,tail:true,period:91}],[7,74,{drift:true,add:true}]
  ]
  for(const [groups,width,opt] of cases) {
    const {text,length,run}=experiment(decl,groups,width,opt)
    const wasm=directCompile(text,"wasm32",{release:false})
    const inputs=Array.from({length:width>64||groups>200?5:17},(_,i)=>{
      const bytes=Buffer.from(Array.from({length},(_,j)=>((j*117+i*41)^(j*i*77))&255))
      if(i===0)bytes.fill(0)
      if(i===1)bytes.fill(255)
      if(i===2)bytes.writeUInt32LE(0xfffffffb)
      if(i>=3){
        let state=i+length
        for(let k=0;k<length;k++){
          state=(Math.imul(state,1664525)+1013904223)>>>0
          bytes[k]=state>>>24
        }
      }
      const want=execute(wasm,bytes)
      if(!opt.live&&!opt.guard&&!opt.bad)assert.deepEqual(want,run(bytes))
      return [bytes,want]
    })
    const shared=groups>=3&&width<=112&&!opt.drift&&!opt.gap&&!opt.extra&&!opt.live&&!opt.skew&&
      !opt.second&&!opt.dynamic&&!opt.guard&&!opt.bad
    for(const full of groups===4&&width===5?[false,true]:[false]) {
      const program=full?text.replace("buffer data["+length+"]","buffer data[65536]"):text
      const image=Buffer.from(directCompile(program,"wasm32",{release:true}))
      const control=Buffer.from(seedCompile(program,"wasm32",{release:true}))
      const label=JSON.stringify({groups,width,opt,full,target:"wasm32"})
      if(shared&&!full) {
        assert(image.length<control.length,label+" expected one shared loop")
        ++compact
      } else {
        assert(image.equals(control),label+" unexpectedly replaced a frame")
        ++fallback
      }
      // The table and term bytes must survive repeated calls. The
      // host has access only to read/write and the main export.
      let data,pos,out
      const env={read:()=>data[pos++]??256,write:v=>out.push(v&255)}
      const app=new WebAssembly.Instance(new WebAssembly.Module(image),{env})
      assert.deepEqual(Object.keys(app.exports),["main"])
      for(const [bytes,want] of inputs) {
        data=bytes;pos=0;out=[]
        assert.deepEqual([app.exports.main()>>>0,Buffer.from(out)],want,label)
        ++samples
      }
    }
    for(const target of all.filter(t=>t.endsWith("-arm64")||t.endsWith("-x64"))) for(const release of [false,true]){
      const label=JSON.stringify({groups,width,opt,target,release})
      const image=Buffer.from(directCompile(text,target,{release}))
      const control=Buffer.from(seedCompile(text,target,{release}))
      const same=image.equals(control)
      if(!release||!shared)assert(same,label)
      if(release&&shared&&target.startsWith("linux-")){
        assert(!same&&image.length<control.length,label+" expected one shared loop")
        if(target.endsWith("arm64")&&groups*width>=512 && groups>=20) {
          const shift=Buffer.from([0xa8,0x24,0xc8,0x9a])
          assert(image.includes(shift)&&!control.includes(shift),label+" expected packed state lookup")
          const left=Buffer.from(opt.wide?"ec7869b8":"ec686938","hex")
          assert(image.includes(left),label+" unexpected field width")
        }
        if(target.endsWith("x64")){
          const size=groups*width+(opt.tail?Math.ceil(groups/2):0)
          const fast=size>=512 && !opt.swap
          const original=Buffer.from(opt.wide?"413304d2":"41320452","hex")
          const right=Buffer.from("41330492","hex")
          assert.equal(image.includes(original),!fast,label+" left map")
          assert.equal(image.includes(right),fast&&!opt.single,label+" right map")
          if(fast){
            const bias=opt.offset??1
            const left=bias?Buffer.of(0x44,0x8d,0x72,bias,0x44,0x31,0xf0):Buffer.of(0x31,0xd0)
            assert(image.includes(left),label+" full-width XOR")
          }
        }
        ++compact
      }else if(release&&!shared)++fallback
      for(const im of same?[image]:[image,control]){
        const invoke=machine(target,im)
        for(const [bytes,[status,out]] of inputs){
          const r=invoke(bytes,{profile:true})
          assert.equal(r.status,status,label)
          assert.deepEqual(r.stdout,out,label)
          ++samples
        }
      }
    }
  }
  console.log("ok ",samples,"dynamic input edits,",compact,"shared loops,",fallback,"fallbacks")
}

// A compact development image owns no patchable labels for the
// replaced prefix. Enter and leave the optimization in one session.
// Padding selects the same shared-source mode as a 100k-line build.
export async function verifyByteSessions({selfWasm,source,directCompile,execute}) {
  const decl=source("reel").split("main noalloc")[0]
  // Equal bodies include backward calls and distinct byte offsets.
  // Edit a template, then a later copy, then restore both.
  const {text,length}=experiment(decl,9,9,{add:true,tail:true})
  const prefix="//"+" ".repeat(1024*1024)+"\n"
  const input=Buffer.from(Array.from({length},(_,i)=>(i*67+15)&255))
  const module=await WebAssembly.compile(selfWasm)
  let builds=0
  for(const target of ["linux-x64","linux-arm64","windows-arm64","macos-arm64","wasm32","macos-system"]) {
    const session=await openSession(module,target)
    let unit=text,small=0
    function check(record,compact) {
      const result=Buffer.from(record.bytes)
      const fresh=Buffer.from(directCompile(prefix+unit,target))
      assert(result.equals(fresh),target+" stale byte run "+builds+" sizes "+result.length+" / "+fresh.length)
      const size=target==="macos-arm64"?result.readUInt32LE(216):result.length
      if(!small)small=size
      assert.equal(size<=small,compact,target+" wrong byte-run layout "+builds)
      if(target!=="macos-system") {
        const expected=execute(directCompile(unit,"wasm32"),input)
        if(target==="wasm32")assert.deepEqual(execute(result,input),expected)
        else {
          const r=machine(target,result)(input,{chunk:5})
          assert.deepEqual([r.status,r.stdout],expected,target)
        }
      }
      ++builds
    }
    async function edit(before,after,compact) {
      const pos=unit.indexOf(before)
      assert(pos>=0,before)
      unit=unit.slice(0,pos)+after+unit.slice(pos+before.length)
      check(await session.edit(prefix.length+pos,before.length,after),compact)
    }
    try {
      check(await session.compile(prefix+unit),true)
      check(await session.repeat(),true)
      await edit("+% 12 +% data[7]","+% 73 +% data[7]",true)
      await edit("+% 73 +% data[7]","+% 73 +% data[8]",false)
      await edit("+% 73 +% data[8]","+% 74 +% data[8]",false)
      await edit("+% 74 +% data[8]","+% 74 +% data[7]",true)
      await edit("+% data[43];","+% data[44];",false)
      await edit("+% data[44];","+% data[43];",true)
      await edit("v ^ 67","v ^ 33",true)
      await edit("v ^ 33","v ^ 67",true)
      await edit("v ^ clip.first()","v ^ clip.count()",false)
      await edit("v ^ clip.count(); v -> v ^","v ^ clip.first(); v -> v ^",true)
      check(await session.repeat(),true)
    } finally { await session.close() }
  }
  console.log("ok ",builds,"fresh and incremental byte-run images")
}

// Predictors can miss edits anywhere, including the seed, and some
// columns should remain raw. Compare both first and repeated use with
// original operations. The input owner and its first/last bytes remain
// observable and may not overlap the private decoded column.
export function verifyBytePatterns({source,directCompile}) {
  const decl=source("reel").split("main noalloc")[0]
  const adjustments=new Set([0,1,3,184,611,4095,4096,4402,4607])
  const ramp=t=>1+((t*73+Math.floor(t/19))%251)
  // Keep the sampled prefix intact. Corrections near the end require
  // long offsets and must switch back to raw literals after entry 128.
  const corrected=count=>t=>(1+t*73%251)^(t>=96*48-count?93:0)
  let samples=0
  for(const [literal,compact,extra] of [
    [t=>adjustments.has(t)?0:ramp(t),true,{}],
    [t=>1+(t*55+Math.floor(t/64))%255,true,{tail:true,add:true}],
    [t=>t%121===0?255:(t*53+Math.floor(t/7))%251,true,{single:true}],
    [t=>t%500===1?19:17,true,{}],
    [corrected(128),true,{single:true}],
    [corrected(129),false,{single:true}],
    [t=>((Math.imul(t,145925863)+Math.imul(t*t,163841))>>>15)&255,false,{}]
  ]) {
    const {text,length,run}=experiment(decl,96,48,{literal,...extra})
    const inputs=[Buffer.alloc(length),Buffer.alloc(length,255),
      Buffer.from(Array.from({length},(_,i)=>(i^(i>>5))&255))]
    for(const target of ["linux-arm64","linux-x64","wasm32"]){
      const image=Buffer.from(directCompile(text,target,{release:true}))
      const size=target==="wasm32"||target==="linux-x64"?2500:5000
      assert.equal(image.length<size,compact,target+" predictor size "+image.length)
      if(target==="wasm32"){
        let bytes,i,out
        const env={read:()=>bytes[i++]??256,write:v=>out.push(v&255)}
        const app=new WebAssembly.Instance(new WebAssembly.Module(image),{env})
        for(const data of inputs){
          bytes=data;i=0;out=[]
          assert.deepEqual([app.exports.main(),Buffer.from(out)],run(bytes))
          ++samples
        }
      }else{
        const execute=machine(target,image)
        for(const data of inputs){
          const r=execute(data,{chunk:91})
          assert.deepEqual([r.status,r.stdout],run(data),target)
          ++samples
        }
      }
    }
  }
  // Inspect every reconstructed byte. A wrong carry or a stale lane
  // can disappear from the final checksum. Cover all 16 tail lengths,
  // the short overlapping copies, both wrap edges and a modulus of 256.
  let columns=0
  const intervals=[[1,251,1],[129,127,126],[0,256,173],[3,251,119]]
  for(const [span,lo,modulus,step] of [
    ...[1,2,3,5,7,8,9,15,16,17,31,63,64].map(n=>[n,0,256,0]),
    [7,35,213,71],
    ...[1,3,7,15,...Array.from({length:16},(_,i)=>16+i),32,47,63,64]
      .map((n,i)=>[n,...intervals[i%4]])
  ]){
    let x=span*317+step+1
    const seed=Array.from({length:span},(_,i)=>{
      x^=x<<13;x^=x>>>17;x^=x<<5
      return i===0?0:i===1?modulus-1:(x>>>0)%modulus
    })
    const size=32*48
    const terms=Buffer.from(Array.from({length:size},(_,i)=>
      lo+(seed[i%span]+Math.floor(i/span)*step)%modulus))
    // The corrections must not participate in later recurrence steps.
    for(const i of [0,3,679,size-1])terms[i]^=93
    const t=experiment(decl,32,48,{literal:i=>terms[i],single:true})
    const bytes=Buffer.from(Array.from({length:t.length},(_,i)=>(i*31)^(i>>>2)))
    for(const target of ["linux-arm64","linux-x64"]){
      const label=JSON.stringify({target,span,lo,modulus,step})
      const image=Buffer.from(directCompile(t.text,target,{release:true}))
      const arm=target==="linux-arm64"
      const add=Buffer.from(arm?"0384214e":"660ffcc4","hex")
      const compare=Buffer.from(arm?"0434226e":"660fdac8","hex")
      const packed=(step*Math.ceil(16/span))%modulus!==0
      assert.equal(image.includes(add),packed,label+" progression")
      assert.equal(image.includes(compare),packed&&modulus!==256,label+" correction")
      const r=machine(target,image)(bytes,{chunk:91,bufferBytes:t.length+1+size})
      assert.deepEqual([r.status,r.stdout],t.run(bytes),label)
      assert.equal(r.buffers[t.length],1,label+" ready marker")
      assert.equal(r.buffers.subarray(t.length+1).compare(terms),0,label+" literal bytes")
      ++columns
    }
  }
  console.log("ok ",samples,"literal columns and sparse exceptions,",columns,"full column checks")
}

function planeFixture(decl,groups,width,options) {
  const t=experiment(decl,groups,width,options)
  const call="block"+(groups-1)+"(data[0:le32])?"
  const src=t.text.split("main={")[0]+`main [j=0]={
    j==4=>0;n=read into data[0..${t.length}];n!=${t.length}=>81;
    v=${call};data[0:le32]->v;write from data[0..${t.length}];next j+1;}`
  const inputs=[Buffer.alloc(t.length),Buffer.alloc(t.length,255)]
  let x=width+groups
  for(let k=0;k<2;k++){
    const data=Buffer.alloc(t.length)
    for(let j=0;j<data.length;j++){
      x^=x<<13;x^=x>>>17;x^=x<<5
      data[j]=x
    }
    data.writeUInt32LE(k?0xfffffffc:x>>>0)
    inputs.push(data)
  }
  const input=Buffer.concat(inputs)
  const expected=Buffer.concat(inputs.map(data=>{
    const [status,value]=t.run(data)
    assert.equal(status,0)
    return Buffer.concat([value,data.subarray(4)])
  }))
  return {src,inputs,input,expected}
}

function verifyX64Planes(directCompile,decl,ramp,changing) {
  // The two-column sequence wraps independently. Corrupt the very
  // last byte to force raw storage after a long regular prefix.
  const flip=i=>1+(Math.floor(i/2)*119+(i%2)*33)%251
  const broken=i=>i===355?flip(i)^127:flip(i)
  const samples=[
    [256,32,{zero:true},true],
    // All high bytes exercise both carry planes and lane boundaries.
    [257,32,{literal:()=>255,mask:3,offset:7},true],
    [257,32,{period:19,tail:0},true],
    [257,32,{tail:1,offset:0},true],
    [346,24,{tail:37,literal:ramp,add:true,aligned:true},true],
    [237,35,{tail:5,literal:changing,add:true,aligned:true},true],
    [347,24,{tail:63,literal:ramp,add:true,aligned:true},true],
    [261,32,{tail:20,mask:7,offset:3},true],
    [306,27,{tail:80,mask:3,offset:11},true],
    [384,21,{tail:384,mask:1,period:37},true],
    [1024,7,{tail:1024,mask:1,period:37},true],
    [517,15,{tail:517,mask:7,period:11,tailXor:i=>1+(i*197)%255},true],
    [410,21,{tail:356,tailXor:flip,compressed:true},true],
    [410,21,{tail:356,tailXor:broken,compressed:false},true],
    [256,32,{tail:256,period:13,tailXor:i=>i%2?128:255},true],
    [277,30,{tail:2,mask:15,offset:5},true],
    [211,39,{period:7,mask:7,offset:10},true],
    [265,31,{tail:4,offset:2},true],
    [265,31,{tail:4,offset:4},true],
    [201,41,{tail:2,offset:1,mask:7},true],
    [105,78,{tail:105,offset:3,mask:7},true],
    [74,111,{tail:2,period:127},true],
    [74,112,{tail:1,period:7},true],
    [343,24,{single:true},false],
    [342,24,{swap:true},true],
    [342,24,{add:true},false],
    [342,24,{tail:true},false],
    [342,24,{start:200,wide:true},false],
    [255,32,{zero:true},false],
    // An oversized candidate must rewind completely before fallback.
    [320,32,{literal:t=>(Math.imul(t%5003,145925863)>>>19)&255},false],
    [204,41,{literal:t=>(Math.imul(t,145925863)>>>19)&255},false]
  ]
  let passed=0,plans=0,fallbacks=0
  const prefix=Buffer.from("66440f3a44e400","hex")
  for(const [groups,width,options,active] of samples) {
    const {src,inputs,input,expected}=planeFixture(decl,groups,width,options)
    const blocks=Math.ceil((groups*width+(options.tail||0))/128)
    for(const target of ["macos-x64","linux-x64","windows-x64"]) {
      const image=Buffer.from(directCompile(src,target,{release:true}))
      const label=JSON.stringify({target,groups,width,options})
      assert.equal(image.includes(prefix),active,label+" parallel prefix")
      if(active)++plans
      if(options.tailXor&&options.compressed!==undefined){
        const raw=Buffer.from(Array.from({length:options.tail},(_,i)=>options.tailXor(i)))
        assert.equal(image.includes(raw),!options.compressed,label+" tail storage")
      }
      const execute=machine(target,image)
      const variants=active?[{}, {pclmul:false}, {popcnt:false}, {ssse3:false,pclmul:false,popcnt:false}]:[{}]
      for(const opts of variants) {
        const chunk=opts.popcnt===false?65536:65
        const r=execute(input,{...opts,chunk,profile:true})
        assert.equal(r.status,0,label)
        assert.equal(r.stdout.compare(expected),0,label+" differs from the sequential oracle")
        const fast=active&&opts.pclmul!==false&&opts.popcnt!==false
        assert.equal(r.profile.cpuid??0,Number(active),label+" CPU probe count")
        assert.equal(r.profile.products??0,fast?16*blocks*inputs.length:0,label+" prefix products")
        assert.equal(r.profile.popcounts??0,fast?4*blocks*inputs.length:0,label+" carry counts")
        if(active) {
          // Each portable block reduces both carry masks together.
          // An older CPU must still use the complete vector scan.
          assert.equal(r.profile.byteSums??0,fast?0:blocks*inputs.length,label+" SSE2 carry reductions")
          if(!fast)fallbacks+=inputs.length
        }
        passed+=inputs.length
      }
      // Reject a partial frame before entering the recurrence. A previously
      // processed full frame must still be returned byte for byte.
      if(active&&target==="linux-x64")for(const count of [0,inputs[0].length+7]) {
        const partial=execute(input.subarray(0,count),{chunk:17,profile:true})
        assert.equal(partial.status,81,label)
        assert.equal(partial.stdout.compare(expected.subarray(0,count?inputs[0].length:0)),0,label+" partial")
        assert.equal(partial.profile.cpuid??0,Number(count!==0),label+" premature dispatch")
      }
    }
  }
  // With 8192 literal bytes, two 128-byte work blocks and 64-byte
  // alignment, exactly one reserved byte can decide the feature marker.
  const {src,inputs,input,expected}=planeFixture(decl,256,32,{zero:true})
  for(const spare of [8513,8512,0]) {
    const size=64*1024*1024-spare
    const t=src.replace("buffer data["+inputs[0].length+"]","buffer data["+size+"]")
    const image=Buffer.from(directCompile(t,"linux-x64",{release:true}))
    assert.equal(image.includes(prefix),spare===8513)
    const r=machine("linux-x64",image)(input)
    assert.equal(r.status,0)
    assert.deepEqual(r.stdout,expected)
  }
  console.log("ok ",passed,"x64 record buffers,",plans,"bit-plane images,",fallbacks,"CPU fallbacks")
}

// A dynamic bit-plane plan may combine arbitrary term columns,
// biases divisible by 256, and a prefix of scalar tails. Exercise
// the transposed constants on the first call and on repeated calls.
// The oracle applies all original edits sequentially in u32.
export function verifyPlanes({source,directCompile}) {
  const decl=source("reel").split("main noalloc")[0]
  const ramp=t=>1+(t*73+Math.floor(t/19))%251
  const changing=t=>t===4097||t===2||t===6143?0:ramp(t)
  verifyX64Planes(directCompile,decl,ramp,changing)
  const samples=[
    [128,32,{zero:true},true],
    [129,32,{period:19,tail:0},true],
    [128,32,{tail:1,offset:0},true],
    [176,24,{tail:37,literal:ramp,add:true,aligned:true},true],
    [177,35,{tail:5,literal:changing,add:true,aligned:true},true],
    [177,35,{tail:63,literal:ramp,add:true,aligned:true},true],
    [131,32,{tail:20,mask:7,offset:3},true],
    [166,27,{tail:80,mask:3,offset:11},true],
    [512,7,{tail:512,mask:1,period:37},true],
    [139,30,{tail:2,mask:15,offset:5},true],
    [109,39,{period:7,mask:7,offset:10},true],
    [133,31,{tail:4,offset:2},true],
    [139,31,{tail:4,offset:4},true],
    [105,41,{tail:2,offset:1,mask:7},true],
    [53,78,{tail:53,offset:3,mask:7},true],
    [41,111,{tail:2,period:127},true],
    [171,24,{single:true},false],
    [181,24,{add:true},false],
    [167,27,{tail:true},false],
    [140,29,{period:3},false]
  ]
  let passed=0,plans=0
  for(const [groups,width,options,plan] of samples){
    const {src,inputs,input,expected}=planeFixture(decl,groups,width,options)
    for(const target of ["macos-arm64","linux-arm64","windows-arm64"]) for(const release of [false,true]){
      const image=Buffer.from(directCompile(src,target,{release}))
      const label=JSON.stringify({target,groups,width,options,release})
      const pmull=Buffer.from("7ce3f70e7de3f74e","hex")
      const bytes=Buffer.from("7d57094f7c1f3d6e","hex")
      const active=plan&&release
      assert.equal(image.includes(pmull),active&&target!=="windows-arm64",label+" polynomial prefix")
      assert.equal(image.includes(bytes),active&&target!=="macos-arm64",label+" byte prefix")
      if(active)++plans
      const dual=active&&target==="linux-arm64"
      if(target==="linux-arm64")assert.equal(image.readUInt32LE(24)!==0x400100,dual,label+" entry")
      // Replace the unused variant's first operation by an invalid
      // instruction. A silent fallback to the other path must fail.
      const both=0x20010
      const hwcaps=dual?[undefined,2,0x12,0x20002,0x20012,0xefb3ffff]:[undefined]
      for(const armHwcap of hwcaps)for(const chunk of [65,65536]){
        const checked=Buffer.from(image)
        if(dual){
          const unused=(armHwcap&both)===both?bytes:pmull
          for(let pos=checked.indexOf(unused);pos>=0;pos=checked.indexOf(unused,pos+4))
            checked.writeUInt32LE(0,pos)
        }
        const r=machine(target,checked)(input,{chunk,armHwcap})
        assert.equal(r.status,0,label)
        assert.equal(r.stdout.compare(expected),0,label+" differs from the sequential oracle")
        passed+=inputs.length
      }
    }
  }
  console.log("ok ",passed,"full buffers after dynamic edits,",plans,"ARM64 bit-plane images")
}

// Array-of-records fusion must preserve the complete final work buffer,
// the caller's live values, and every result in the original order.
export function verifyByteBatches({source,directCompile}) {
  const decl=source("reel").split("main noalloc")[0]
  const marker=t=>Buffer.from(t.endsWith("x64")?"0fa2c1e90983e101":"00103c2e21103c6e","hex")
  let plans=0,records=0,runs=0
  for(const [n,groups,width,options,fast=true] of [
    [16,64,4,{zero:true}],
    [16,32,8,{tail:4,offset:0}],
    [32,36,8,{tail:true,period:23,offset:3,mask:7}],
    [48,27,12,{tail:10,mask:1,add:true,aligned:true}],
    [48,21,16,{tail:true,offset:4}],
    [64,17,24,{offset:2,mask:7,single:true}],
    [96,16,32,{tail:true,period:19,add:true,aligned:true}],
    [128,21,28,{tail:5,mask:3,offset:6}],
    [192,10,112,{tail:10,mask:7,period:37}],
    [80,43,8,{add:true,aligned:true,mask:7,period:23}],
    [64,175,24,{tail:51,mask:15,period:47,add:true,aligned:true}],
    [256,64,4,{mask:15,offset:4,literal:()=>255}],
    // Moving the descending field before the add rules out replacing
    // the left map by a constant increment. Test both right-map forms.
    [33,31,12,{mask:15,offset:1,swap:true,tail:true}],
    [16,36,8,{mask:3,offset:5,swap:true,single:true}],
    // Force a compressed column with a nonzero step and a final
    // partial vector. The same column is used after both cache hits.
    [17,21,112,{literal:i=>(i%19+Math.floor(i/19)*7)%251}],
    [15,24,12,{},false],
    // The first and last vectors must stay in the source even with a
    // one-record tail. Check repetitions and groups with a full gap.
    ...[17,19,24,31,33,39,47,49,55,63,65,79,81,95,97,111,127,129,143,145,177,193,207,241,255].map((n,i)=>
      [n,32,[8,12,16,24][i%4],{offset:i%6,tail:i%4?5:0,mask:i%2?15:3,period:23}]),
    [64,31,9,{},false],
    [32,23,16,{add:true},false],
    [16,24,24,{gap:1},false],
    [16,24,24,{second:true},false]
  ]){
    const t=experiment(decl,groups,width,options)
    const initial=(0xffff9b00+groups+width)>>>0
    const size=n*t.length,call="block"+(groups-1)+"("+initial+")?"
    const src=`buffer pad[3];buffer payload[${size}];buffer result[${n*4}];
      ${t.text.split("main={")[0]}
      main [j=0]={
        j==3=>0;
        live=read;
        got=read into payload[0..${size}];got!=${size}=>65;
        each i<${n} {
          start=i*${t.length};
          copy payload[start..start+${t.length}] into data[0];
          v=${call};result[i*4:le32]->v;
        }
        write live;write from result[0..${n*4}];write from data[0..${t.length}];
        next j+%1;
      }`
    const label=[n,groups,width,JSON.stringify(options)].join(" ")
    const input=[],expected=[]
    let x=initial
    for(let pass=0;pass<3;pass++){
      const batch=Buffer.alloc(size)
      for(let i=0;i<batch.length;i++){
        x^=x<<13;x^=x>>>17;x^=x<<5
        batch[i]=pass===0?0:pass===1?255:x
      }
      const token=Buffer.of(157+pass)
      input.push(token,batch)
      expected.push(token)
      for(let i=0;i<n;i++){
        const block=batch.subarray(i*t.length,(i+1)*t.length)
        block.writeUInt32LE(initial)
        block[5]=i
        expected.push(t.run(block)[1])
        ++records
      }
      expected.push(batch.subarray(-t.length))
    }
    const bytes=Buffer.concat(input),want=Buffer.concat(expected)
    for(const target of ["linux-arm64","windows-arm64","macos-arm64","linux-x64","windows-x64","macos-x64"]){
      const image=Buffer.from(directCompile(src,target,{release:true}))
      const x64=target.endsWith("x64")
      const planned=image.includes(marker(target))
      assert.equal(planned,fast,target+" "+label+" unexpected batch plan")
      if(planned&&!x64){
        const sets=n<=64?Math.ceil(n/16):Math.ceil(n/48)*3<Math.ceil(n/64)*4?3:4
        const spill=width%8===0 && sets>2?64:0
        const stack=64+sets*(48+spill)
        const pattern=Buffer.alloc(8)
        pattern.writeUInt32LE(0xd10003ff+1024*stack)
        pattern.writeUInt32LE(0xa90057f4,4)
        assert(image.includes(pattern),target+" "+label+" stack "+stack)
        // Each wide gather has one hint per interior row. The last
        // row has no successor guaranteeing a valid address.
        const hints=Array.from({length:image.length>>>2},(_,i)=>image.readUInt32LE(4*i))
          .filter(w=>(w&0xfffffc1f)>>>0===0xf9808000).map(w=>w>>>5&31)
        const count=width%8===0&&t.length>=256 ? 15*sets : 0
        assert.deepEqual(hints,Array.from({length:count},(_,i)=>i%15),target+" "+label)
      }
      if(planned)plans++
      const run=machine(target,image)
      for(const chunk of [199,1<<20]){
        const ssse3=chunk===199
        const r=run(bytes,{chunk,ssse3,profile:planned&&x64})
        assert.equal(r.status,0,label)
        if(planned&&x64){
          assert.equal(r.profile.cpuid,1,"probe once over three requests")
          assert.equal(!!r.profile.byteShuffles,ssse3,"feature selection")
          // The key register holds (input + state) & mask. Only a
          // proven unit-slope map may add the broadcast bias to it.
          assert.equal(image.includes(Buffer.from("66410ffcd9","hex")),!options.swap,label)
        }
        assert.equal(r.stdout.compare(want),0,target+" "+label+" whole buffer")
        runs++
      }
      if((n===16||n===17||n===65||n===129)&&fast){
        const r=run(bytes.subarray(0,bytes.length-1))
        assert.equal(r.status,65)
        assert.equal(r.stdout.compare(want.subarray(0,2*want.length/3)),0)
      }
    }
  }
  // Compare rejected forms with non-batched lowering, including
  // partial writes on a short destination and a failed object edit.
  const t=experiment(decl,32,8,{tail:true,mask:7})
  const size=16*t.length
  const src=`buffer payload[${size}]; buffer result[64];
    ${t.text.split("main={")[0]}
    main={
      got=read into payload[0..${size}]; got!=${size}=>65;
      each i<16 {
        start=i*${t.length};
        copy payload[start..start+${t.length}] into data[0];
        v=block31(7)?;result[i*4:le32]->v;
      }
      write from result[0..64];write from data[0..${t.length}];
      write from payload[0..64];0;
    }`
  const input=Buffer.from(Array.from({length:size},(_,j)=>(j*73+(j>>4))&255))
  let rejected=0
  for(const target of ["linux-arm64","linux-x64"])
    assert.ok(Buffer.from(directCompile(src,target,{release:true})).includes(marker(target)))
  for(const [name,variant] of [
    ["short source",src.replace("each i<16","each i<17").replace("result[64]","result[68]")],
    ["short result",src.replace("result[64]","result[63]").replace("result[0..64]","result[0..63]")],
    ["result overlaps input",src.replace("result[i*","payload[i*")],
    ["result overlaps work",src.replace("result[i*","data[i*")],
    ["short copy",src.replace("into data[0]","into data[1]")],
    ["call twice",src.replace("v=block31(7)?","do block31(3)?;v=block31(7)?")],
    ["different seed",src.replace("v=block31(7)?","v=block31(i)?")],
    ["side effect",src.replace("result[i*","write v;result[i*")],
    ["early return",src.replace("v=block31(7)?","i==7=>19;v=block31(7)?")],
    ["other buffer",src.replaceAll("+%data[","+%payload[").replaceAll("+% data[","+% payload[")],
    ["fallible edit",src.replaceAll("+% 1)","+% 20)")]
  ])for(const target of ["linux-arm64","linux-x64"]){
    const mark=marker(target)
    assert.notEqual(variant,src,name)
    const image=Buffer.from(directCompile(variant,target,{release:true}))
    assert.equal(image.includes(mark),false,name)
    const dev=machine(target,Buffer.from(directCompile(variant,target,{release:false})))(input)
    const actual=machine(target,image)(input)
    assert.equal(actual.status,dev.status,name)
    assert.equal(actual.stdout.compare(dev.stdout),0,name)
    rejected++
  }
  console.log("ok ",records,"independent records,",plans,"batched ARM64 and x64 images,",runs,"complete dynamic streams,",rejected,"guard cases")
}
