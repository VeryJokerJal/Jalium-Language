// A bounded symbolic summary must behave exactly like the original JIR.
// Padding exercises the source window boundaries without a giant fixture.
import {strict as assert} from "node:assert"
import {openCompiler} from "../web/compiler.mjs"
import {openSession} from "../web/session.mjs"
import {openNativeSession} from "../tools/native-session.mjs"
import {machine} from "./isa/host.mjs"

const MiB=1<<20
const last=130
const count=48
function model() {
  const terms=Array.from({length:last+1},(_,i)=>100+(i*19)%137)
  const change={literal:"",helper:13,readAgain:false,write:false,overflow:false}
  const mask=i=>11+i%80
  function program() {
    let src="apply(x)=(x^"+change.helper+")+17;"
    for(let i=0;i<=last;++i) {
      const start=i?"step"+(i-1)+"(x)":"x"
      src+="step"+i+"(x)={v:="+start+";"
      src+=("v->(v^"+mask(i)+")+"+terms[i]+";").repeat(count)
      if(i===96 && change.readAgain)src+="v->v^(x&255);"
      if(i===79 && change.write)src+="write v&255;"
      if(i===81 && change.overflow)src+="v->v+4294967295;"
      if(i===119)src+="a=apply(v);v->a;"
      src+="v;}"
    }
    const prefix=change.literal?`write "${change.literal}";`:""
    return src+"main={"+prefix+"print step"+last+"(read);0;}//"
  }
  function output(x) {
    let v=x
    const bytes=Array.from(Buffer.from(change.literal))
    for(let i=0;i<=last;++i) {
      for(let j=0;j<count;++j)v=(v^mask(i))+terms[i]
      if(i===96 && change.readAgain)v^=x&255
      if(i===79 && change.write)bytes.push(v&255)
      if(i===81 && change.overflow)return Buffer.from(bytes)
      if(i===119)v=(v^change.helper)+17
    }
    return Buffer.concat([Buffer.from(bytes),Buffer.from(v+"\n")])
  }
  return {terms,change,program,output}
}

// Build the smallest single edit that takes one ASCII fixture to the
// next. Either end can grow or shrink when crossing a layout boundary.
function update(session,prior,text) {
  if(prior===null)return session.compile(text)
  let a=0,k=0
  const n=Math.min(prior.length,text.length)
  while(a<n && prior[a]===text[a])++a
  assert(a<n || text.length!==prior.length)
  while(a+k<n && prior[prior.length-1-k]===text[text.length-1-k])++k
  return session.edit(a,prior.length-k-a,text.slice(a,text.length-k))
}

// A session can compress g against f, though a small full build keeps
// both bodies. Taking g in and out of the reachable graph must never
// change the code chosen by an edit relative to a fresh build.
async function mixedBlocks(t,session,compile) {
  const steps="x->(x^17)+97;".repeat(45)
  const aux="(a,b)={x:=a;"+steps+"x+b;}"
  let prefix="buffer data[4];f"+aux+"g"+aux
  for(let i=0;i<11;++i) {
    const start=i?"s"+(i-1)+"(v)?":"v"
    prefix+="s"+i+"(v)?={x:="+start+";"+steps+"x;}"
  }
  prefix+="main={read into data[0..4]!=4=>65;print s10(data[0:le32]) catch error=>error;"
  let prior=null
  const cases=[[8191,""],[8192,""],[8193,"g"],[8193,"f"],[8193,""],[8191,"g"],[8192,"g"],[8192,""]]
  for(const [n,fn] of cases) {
    const text=(prefix+(fn?"print "+fn+"(4,1);":"")+"0;}//").padEnd(n)
    assert.equal(text.length,n)
    const data=Buffer.from((await update(session,prior,text)).bytes)
    prior=text
    assert(data.equals(Buffer.from(compile(text,t))),t+" retained helper mismatch at "+n+" "+fn)
    const input=Buffer.of(9,0,0,0)
    let x=9,y=4
    for(let i=0;i<11*45;++i)x=(x^17)+97
    for(let i=0;i<45;++i)y=(y^17)+97
    const expected=Buffer.from(x+"\n"+(fn?(y+1)+"\n":""))
    if(t==="wasm32") {
      let pos=0
      const out=[]
      const app=new WebAssembly.Instance(new WebAssembly.Module(data),{env:{
        read:()=>input[pos++]??256,write:c=>out.push(c&255)
      }})
      assert.equal(app.exports.main(),0)
      assert.deepEqual(Buffer.from(out),expected)
    } else {
      const result=machine(t,data)(input,{maxSteps:1_000_000})
      assert.equal(result.status,0)
      assert.deepEqual(result.stdout,expected)
    }
  }
  return cases.length
}

// Full-domain calls need a different prefix maximum and output for
// each low byte. Near the last frame the discarded high part of x+65535
// can overflow even though the final answer itself would have fitted.
async function checkedBlocks(t,session,compile) {
  const terms=Array.from({length:82},(_,i)=>113+(i*37)%117)
  const masks=terms.map((_,i)=>17+(i*31)%67)
  let fields="a,b,c",prior=null,builds=0,padding=MiB
  const adjust=i=>i%17===2
  const watch=i=>i===24||i===80
  function source() {
    let src="buffer data[4096];record Fees(value,"+fields+");"
    for(let i=0;i<terms.length;++i) {
      if(adjust(i))src+="charge"+i+"(p:Fees)?=p.value+256*p.a+512*p.b;"
      const start=i?"s"+(i-1)+"(v)?":"v"
      src+="s"+i+"(v)?={x:="+start+";"
      if(adjust(i))src+="a=charge"+i+"(Fees(x,1,2,3))?;x->a;"
      src+=("x->(x^"+masks[i]+")+"+terms[i]+";").repeat(28)
      if(watch(i))src+="x->x^((x+65535)&255);"
      src+="x;}"
    }
    return src+"main={read into data[0..4096]!=4096=>65;each i<1024 {"+
      "p=i<<2;result=s81(data[p:le32]) catch error=>error;data[p:le32]->result;"+
      "}write from data[0..4096];0;}//"+" ".repeat(padding)
  }
  function cases() {
    const input=Buffer.alloc(4096),out=Buffer.alloc(4096)
    const names=fields.split(",")
    const delta=256*(names.indexOf("a")+1)+512*(names.indexOf("b")+1)
    for(let low=0;low<256;++low) {
      let x=low,peak=0
      for(let j=0;j<terms.length;++j) {
        if(adjust(j))x+=delta
        for(let k=0;k<28;++k)x=(x^masks[j])+terms[j]
        peak=Math.max(peak,x)
        if(watch(j)) {
          peak=Math.max(peak,x+65535)
          x^=(x+65535)&255
        }
      }
      const safe=0xffffff00-(peak&0xffffff00)
      assert(safe+256+x<=0xffffffff,"prefix must fail before the last result")
      for(const [j,h] of [0,safe,safe+256,0xffffff00].entries()) {
        const p=low*16+j*4
        input.writeUInt32LE(h+low,p)
        out.writeUInt32LE(h>safe?75:h+x,p)
      }
    }
    return {input,out}
  }
  async function check() {
    const text=source()
    const image=await update(session,prior,text)
    prior=text
    const data=Buffer.from(image.bytes)
    assert(data.length<20000,t+" unbounded continuation not reduced")
    assert(data.equals(Buffer.from(compile(text,t))),t+" cached guard mismatch")
    const {input,out}=cases()
    if(t!=="wasm32") {
      const result=machine(t,data)(input,{maxSteps:1_000_000})
      assert.equal(result.status,0)
      assert.deepEqual(result.stdout,out)
    } else {
      let pos=0
      const bytes=[]
      const mod=new WebAssembly.Module(data)
      const instance=new WebAssembly.Instance(mod,{env:{
        read:()=>input[pos++]??256,write:c=>bytes.push(c&255)
      }})
      assert.equal(instance.exports.main(),0)
      assert.deepEqual(Buffer.from(bytes),out)
    }
    ++builds
  }
  await check()
  for(const i of [1,2,8,9,24,80,81]){++terms[i];await check()}
  for(const order of ["b,c,a","c,b,a","a,b,c"]) {fields=order;await check()}

  // Remove all padding and recompile the very same word stream. Small
  // one-shot builds have no directory. Sessions keep a directory even
  // below the boundary and must agree after edits on either side.
  padding=0
  await check()
  const boundary=MiB-source().length
  assert(boundary>0)
  for(const i of [0,24,80,81]) {++terms[i];await check()}
  for(const order of ["b,c,a","c,b,a","a,b,c"]) {fields=order;await check()}
  for(const next of [boundary-1,boundary,boundary+1,boundary,0]) {
    padding=next
    await check()
    ++terms[8]
    await check()
  }
  return builds
}

export async function verifyContinuations({all,nativeCompiler,selfWasm,directCompile}) {
  const module=await WebAssembly.compile(selfWasm)
  const hosts=[["wasm",target=>openSession(module,target)]]
  if(nativeCompiler)hosts.push(["native",openNativeSession])
  let builds=0,runs=0
  for(const [host,open] of hosts)for(const t of all) {
    const session=await open(t)
    const {program,terms,change,output}=model()
    let prior=null,padding=null
    const label=host+" -> "+t
    async function check(size,compact=true) {
      const text=program()
      if(size!==undefined||padding===null)padding=" ".repeat((size??(MiB+4096))-text.length)
      const src=text+padding
      const record=await update(session,prior,src)
      prior=src
      const data=Buffer.from(record.bytes)
      const ref=Buffer.from(directCompile(src,t))
      assert(data.equals(ref),label+" full build mismatch "+builds)
      if(compact)assert(data.length<20000,label+" lost compact code")
      else assert(data.length>20000,label+" expected regular code")
      const vm=t==="wasm32"?null:machine(t,data)
      const wasm=vm?null:new WebAssembly.Module(data)
      for(const x of compact && !vm ? Array.from({length:257},(_,i)=>i):[0,7,128,255,256]) {
        const input=Buffer.from(x===256?[]:[x])
        let out
        if(vm) {
          const result=vm(input,{maxSteps:3000000})
          assert.equal(result.status,change.overflow?71:0,label+" status")
          out=result.stdout
        } else {
          let pos=0
          const bytes=[]
          const app=new WebAssembly.Instance(wasm,{env:{
            read:()=>input[pos++]??256,write:c=>bytes.push(c&255)
          }})
          if(change.overflow)assert.throws(()=>app.exports.main(),WebAssembly.RuntimeError)
          else assert.equal(app.exports.main(),0)
          out=Buffer.from(bytes)
        }
        assert.deepEqual(out,output(x),label+" input "+x)
        ++runs
      }
      ++builds
    }
    try {
      const mixed=await mixedBlocks(t,session,directCompile)
      builds+=mixed
      runs+=mixed
      const guards=await checkedBlocks(t,session,directCompile)
      builds+=guards
      runs+=guards*1024
      await check()
      // Both sides of a partition, the shared base, a helper below the
      // first frame, and read-after-call of the outer function's argument.
      for(const i of [32,33,65,64,0,last]) {++terms[i];await check()}
      change.helper=15
      await check()
      change.readAgain=true
      await check()
      change.readAgain=false
      await check()
      change.write=true
      await check(undefined,false)
      change.overflow=true
      await check(undefined,false)
      change.overflow=false
      change.write=false
      await check()
      // The live literal and the private table share the text arena.
      // Restore both the compact entry and the table after a fallback.
      change.literal="before".repeat(16)
      await check()
      change.literal="edited".repeat(16)
      await check()
      change.write=true
      await check(undefined,false)
      change.write=false
      await check()
      change.literal=""
      await check(MiB,false)
      await check(4*MiB-8)
      await check(4*MiB-7)
      await check(5*MiB-8)
      await check(5*MiB-7)
      await check(MiB+4096)
      // The first bytes of JIR overlap the retained source or either
      // directory as its origin moves. Return through the same sizes
      // after an edit and verify that the saved prefix was restored.
      if(t==="wasm32"||t==="macos-arm64"){
        for(const size of [26*MiB-8,27*MiB,28*MiB,30*MiB,32*MiB-8]){
          await check(size)
          ++terms[47]
          await check()
        }
        await check(MiB+4096)
      }
      // Put alignment padding and sparse import fields on top of a
      // previous summary. Compare against a fresh one-shot compiler.
      if(t==="macos-arm64"||t==="windows-x64"){
        const count=t==="macos-arm64"?47000:32600
        const large="big()={false=>{"+"write 120;".repeat(count)+"0;}42;}main=big();"
        const fresh=await openCompiler(module)
        const expected=Buffer.from(fresh(large,t))
        assert(expected.length>3*MiB&&expected.length<4*MiB)
        for(let j=0;j<2;++j) {
          assert(Buffer.from((await session.compile(large)).bytes).equals(expected),label+" uninitialized padding")
          prior=null
          await check(MiB+4096)
          ++terms[47]
          await check()
        }
      }
      const repeated=await session.repeat()
      assert.equal(repeated.backend,"repeat")
      assert(Buffer.from(repeated.bytes).equals(Buffer.from(directCompile(prior,t))))
      await assert.rejects(session.edit(0,1,"?"),SyntaxError)
      assert(Buffer.from((await session.repeat()).bytes).equals(Buffer.from(repeated.bytes)))
    } finally {await session.close()}
  }
  console.log("ok ",builds,"development images,",runs,"continuation, invalidation and rollback checks")
}
