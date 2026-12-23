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
    bad=false,zero=false,near=false,twice=false,single=false,literal}=options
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
    code.push("clip := Reel(100,15,4,3,15);")
    if(prefix)steps.push(v=>(v+(bias+1)*17)>>>0)
    if(guard)code.push("when x != 0 {")
    for(let j=0;j<width;j++){
      const at=7+index++
      const k=skew&&j===2?at-1:at
      const mix=second&&i===2&&j===0?at-2:k
      const subscript=dynamic&&j===1?"(v & 3)":String(k)
      const currentOffset=bad&&j===width-1?19:offset
      const f=`(((v+%data[${subscript}]) & ${mask}) +% ${currentOffset})`
      const rhs=[`resize(${f})`,`trim(160-%4*%${f})`,`reserve(60-%3*%${f})`][at%3]
      const t=termIndex++
      const term=literal?literal(t):zero?0:1+((period?t%period:t)*53+11+(near&&i===groups-1&&j===width-1?1:0))%255
      code.push(`edit clip.${rhs}?;`)
      if(extra&&j===0)code.push("write clip.count();")
      code.push(`v -> (v ^ clip.count())${term?" +% "+term:""} +% data[${mix}];`)
      if(!single)code.push("v -> v ^ clip.first(); v -> v ^ clip.available();")
      steps.push((v,data,out)=>{
        const n=((v+data[dynamic&&j===1?v&3:k])&mask)+currentOffset
        if(n>20)return null
        if(extra&&j===0)out.push(n)
        const a=((v^n)+term+data[mix])>>>0
        return single?a:(a^(160-4*n)^(60-3*n))>>>0
      })
    }
    if(guard)code.push("}")
    if(typeof tail==="number"?i<tail:tail&&i%2===0){
      const t=termIndex++,term=1+((period?t%period:t)*53+11)%255
      code.push(`v -> (v ^ 67) +% ${term};`)
      steps.push(v=>((v^67)+term)>>>0)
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
    [16,32,{zero:true}],[7,73,{add:true}],[262,3,{period:17}],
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
        }
        if(target.endsWith("x64")){
          const tableLoad=Buffer.from("413304d2","hex")
          assert(image.includes(tableLoad),label+" expected indexed field load")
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
  let samples=0
  for(const [literal,compact,extra] of [
    [t=>adjustments.has(t)?0:ramp(t),true,{}],
    [t=>1+(t*55+Math.floor(t/64))%255,true,{tail:true,add:true}],
    [t=>t%121===0?255:(t*53+Math.floor(t/7))%251,true,{single:true}],
    [t=>t%500===1?19:17,true,{}],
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
  console.log("ok ",samples,"literal columns and sparse exceptions")
}

// A dynamic bit-plane plan may combine arbitrary term columns,
// biases divisible by 256, and a prefix of scalar tails. Exercise
// the transposed constants on the first call and on repeated calls.
// The oracle applies all original edits sequentially in u32.
export function verifyPlanes({source,directCompile}) {
  const decl=source("reel").split("main noalloc")[0]
  const ramp=t=>1+(t*73+Math.floor(t/19))%251
  const changing=t=>t===4097||t===2||t===6143?0:ramp(t)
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
    for(const target of ["linux-arm64","windows-arm64","macos-arm64"]){
      const image=Buffer.from(directCompile(src,target,{release:true}))
      const planned=image.includes(Buffer.from("00103c2e21103c6e","hex"))
      assert.equal(planned,fast,target+" "+label+" unexpected batch plan")
      if(planned){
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
        plans++
      }
      const run=machine(target,image)
      for(const chunk of [199,1<<20]){
        const r=run(bytes,{chunk})
        assert.equal(r.status,0,label)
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
  const target="linux-arm64"
  const mark=Buffer.from("00103c2e21103c6e","hex")
  assert.ok(Buffer.from(directCompile(src,target,{release:true})).includes(mark))
  let rejected=0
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
  ]){
    assert.notEqual(variant,src,name)
    const image=Buffer.from(directCompile(variant,target,{release:true}))
    assert.equal(image.includes(mark),false,name)
    const dev=machine(target,Buffer.from(directCompile(variant,target,{release:false})))(input)
    const actual=machine(target,image)(input)
    assert.equal(actual.status,dev.status,name)
    assert.equal(actual.stdout.compare(dev.stdout),0,name)
    rejected++
  }
  console.log("ok ",records,"independent records,",plans,"batched ARM64 images,",runs,"complete dynamic streams,",rejected,"guard cases")
}
