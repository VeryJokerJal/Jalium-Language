// Compare a compact stream of scalar calls to both an independent u32
// model and the original, small, unoptimized development build.
import {strict as assert} from "node:assert"
import {readFileSync} from "node:fs"
import {runSystem} from "../web/system.mjs"
import {openSession} from "../web/session.mjs"
import {openNativeSession} from "../tools/native-session.mjs"
import {openByteProgram} from "../web/bytes.mjs"
import {machine} from "./isa/host.mjs"

const pad = " ".repeat(1<<20)
const count = 48
const words = 8
const readWord = "read|(read<<8)|(read<<16)|(read<<24)"
const add = (k,short)=>short ? (k===0?31:0) : 1+(101*k+Math.floor(k/5))%2047
const flip = (k,short)=>short ? (k*13+3)%255 : (k*129+768)%1024
function series(n,short=false) {
  for(let i=0;i<count*words;i++){
    n+=add(i,short)
    if(n>0xffffffff)return null
    n=(n^flip(i,short))>>>0
  }
  return n
}

function program(input="byte",mutate="",direct=false,short=false) {
  let text="",body=""
  for(let i=0;i<count;i++){
    let step="f"+i+"(a)"+(direct?" pure":"")+"={v:=a;"
    for(let j=0;j<words;j++){
      const k=i*words+j
      step+="v->v+"+add(k,short)+";v->v^"+flip(k,short)+";"
    }
    if(i===23)step+=mutate
    text+=step+"v;}\n"
    body+=direct?"x->f"+i+"(x);":"when true { copy=f"+i+"(x); x->copy; }"
  }
  if(input==="byte")return text+"main [b=read]={b==256=>0;x:=b;"+body+"print x;next read;}"
  return text+"main={x:="+input+";write 10;"+body+"print x;0;}"
}

// Keep all arithmetic in order and change only the call boundaries.
// Includes a zero XOR that the parser may reduce to a self-copy.
function regroup(groups, expression=false, input="byte") {
  const width = words*count/Math.max(groups,1)
  const methods=[]
  let body=""
  for(let i=0;i<(groups||1);++i) {
    let updates=""
    for(let j=0;j<width;++j) {
      const k=i*width+j
      updates+="x->x+"+add(k,false)+";x->x^"+flip(k,false)+";"
    }
    if(groups) {
      methods.push("part"+i+"(a) pure={x:=a;"+updates+"x;}")
      body+="x->part"+i+"(x);"
    }else body=updates
  }
  const source=input==="byte"?"main [v=read]={v==256=>0;":"main={v="+input+";write 10;"
  const result=expression?"print part0(v);":"x:=v;"+body+"print x;"
  return methods.join("")+source+result+(input==="byte"?"next read;}":"0;}")
}

// The cycle begins only after the first validated read. Include an
// incomplete final cycle, a late disagreement, and a period whose
// first pair collides with an earlier pair. No answer is sampled.
function repeating(input,period,alter=-1) {
  let pos=0
  const source=program(input).replace(/v->v\+\d+;v->v\^\d+;/g,()=>{
    const i=pos%period
    const k=pos++===alter?0:i
    return "v->v+"+(11+137*k)+";v->v^"+((k*93+593)%1024|1)+";"
  })
  assert.equal(pos,words*count)
  return source
}
function periodicValue(n) {
  for(let i=0;i<count*words;i++){
    const k=i%37
    n+=11+137*k
    if(n>0xffffffff)return null
    n=(n^((k*93+593)%1024|1))>>>0
  }
  return n
}
// Fold the two source statements into one expression without changing
// the evaluation order. The compiler sees different instructions.
function fused(src) {
  return src.replace(/([xv])->\1\+(\d+);\1->\1\^(\d+);/g,
    (_,x,a,b)=>x+"->("+x+"+"+a+")^"+b+";")
}

function carryChain(input="byte") {
  // Packed pairs, in-place deltas, a value above the signed range and
  // one final subtraction after the last XOR. Every operation wraps.
  const steps="x->(x+%7)^73;x->(x-%8001)^911;x->x+%37;x->x^617;"+
    "x->x-%23;x->x^27;x->(x+%4294967295)^529;"
  const body=steps.repeat(96)+"x->x-%70001;"
  return input==="byte" ? "main [v=read]={v==256=>0;x:=v;"+body+"print x;next read;}"
    : "main={x:="+input+";write 10;"+body+"print x;0;}"
}

function carryValue(x) {
  for(let i=0;i<96;i++) {
    x=((x+7)^73)>>>0
    x=((x-8001)^911)>>>0
    x=((x+37)^617)>>>0
    x=((x-23)^27)>>>0
    x=((x+4294967295)^529)>>>0
  }
  return (x-70001)>>>0
}

function buffered(src,n) {
  const text=src.slice(0,src.indexOf("main ["))
  const body=src.split("x:=b;")[1].split("next read;")[0]
  const read="read into data[0.."+n+"]"
  return "buffer data["+n+"];\n"+text+"main [count="+read+"]={count==0=>0;"+
         "each i<count { x:=data[i];"+body+"}next "+read+";}"
}

function runner(t,image,large=false) {
  if(t==="wasm32"){
    const code = new WebAssembly.Module(image)
    return input=>{
      let pos=0
      const out=[]
      const app=new WebAssembly.Instance(code,{env:{
        read:()=>input[pos++]??256,write:b=>out.push(b&255)
      }})
      let status
      try { status=app.exports.main()>>>0 }
      catch(e) {
        if(!(e instanceof WebAssembly.RuntimeError))throw e
        status=71
      }
      return [status,Buffer.from(out)]
    }
  }
  const run=machine(t,Buffer.from(image),{large})
  return input=>{
    const {status,stdout}=run(input,{maxSteps:4000000})
    return [status,stdout]
  }
}
const payload=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b}
const size=(t,image)=>t.startsWith("macos-")?Buffer.from(image).readUInt32LE(216):image.length


// Repeating only a verified prefix must have exactly the same effect
// as parsing each assignment. Parentheses on every literal force the
// ordinary path while keeping the lowering and line numbers unchanged.
function checkedChains(t,compile,check) {
  let builds=0
  const cases=[
    ["x","+",[1,2,3,4,5,6,7,8,9,10]],
    ["bits","-",[3000,9,2,3,0,1,10]],
    ["subtotal","+",[12,10000000,13,3,19,4000000000,999999999]],
    ["t".repeat(15),"*",[2,3,5,7,11]],
    ["t".repeat(34),"*",[2,3,7,11,0,1,2,3]],
    ["t".repeat(58),"+",[1,2,99,4,5678]],
    ["t".repeat(64),"-",[1,2,4,8,9]],
    ["t".repeat(127),"+",[1,4294967294,2]],
    ["a","*",[22000,10000,77,0]],
    ["rolling","+%",[4294967290,1,2,3,5,8]],
    ["dec","-%",[7,12,900000000,900000000,900000000,900000000,900000000,0]],
    ["sum","+%",[999999999,999999999,999999999,999999999,294967300]]
  ]
  for(const [i,[name,op,values]] of cases.entries())for(const recover of [false,true]){
    const space=[""," ","\t","   "][i%4]
    const prefix=[name,"->",name,op,""].join(space)
    const source=plain=>{
      const steps=values.map((value,k)=>prefix+(plain?"("+value+")":value)+";"+
        ["","\r\n","\t","\n   "," // note\n"][k%5]).join("")
      const main="main={ value=f("+readWord+")"+(recover?" catch error => error":"")+";print value;0;}"
      return "f(seed)"+(recover?"?":"")+"={"+name+":=seed;"+steps+name+";}"+main
    }
    for(const release of [false,true]) {
      const label=t+" checked "+op+" "+i+" "+release+" "+recover
      const cooked=compile(source(false),t,{release})
      assert.deepEqual(cooked,compile(source(true),t,{release}),label+" ordinary")
      const invoke=runner(t,cooked)
      builds+=2
      for(const input of [0,1,7,127,3025,65535,0x80000000,0xffffffc8,0xffffffff]){
        let x=input,failed=false
        for(const y of values){
          if(op==="+%" || op==="-%"){x=(op==="+%"?x+y:x-y)>>>0;continue}
          x=op==="+"?x+y:op==="-"?x-y:x*y
          if(x<0 || x>0xffffffff){failed=true;break}
        }
        const want=failed&&!recover?[71,Buffer.alloc(0)]:[0,Buffer.from((failed?75:x)+"\n")]
        check(invoke,payload(input),want,label+" "+input)
      }
    }
  }
  return builds
}

function invalidChains(compile) {
  let errors=0
  const plain="value -> value + (7);", fast="value -> value + 7;"
  function diagnostic(text) {
    try { compile(text,"check") }
    catch(e){ assert(e instanceof SyntaxError); ++errors; return e.message }
    assert.fail("accepted malformed update: "+text.slice(-70))
  }
  for(const suffix of ["6a;","1__2;","0x;","1 + ;","3, value -> 4;","1.0;","false;","123\n?",
      "read;","?;","2;\n\nx -> 1;","4;\n  // note\n  nonsense();",";"]){
    const program=first=>"main = {\nvalue := read;\n"+(first+"\r\n  ").repeat(20)+
      "value -> value + "+suffix+"\n value;}"
    const text=diagnostic(program(fast))
    assert.equal(text,diagnostic(program(plain)),suffix)
    assert.match(text,/line (2[2-6])\b/,suffix)
  }
  return errors
}

// The fast path must consume actual bytes after compilation, including
// short requests, multiple blocks, overlapping input and output and EOF.
function checkByteProgram(compile,source,bytes,expected,batched=true) {
  const module=new WebAssembly.Module(compile(source,"wasm32",{release:true}))
  const runner=openByteProgram(module)
  assert.equal(runner.batched,batched,source.slice(-92))
  const check=(answer,want)=>{
    assert.equal(answer.status,0)
    assert(Buffer.from(answer.bytes).equals(want))
  }
  const first=runner.run(bytes)
  check(first,expected)
  const out=Buffer.alloc(expected.length+16,173)
  check(runner.run(bytes,out.subarray(8)),expected)
  assert(out.subarray(0,8).every(x=>x===173))
  assert(out.subarray(-8).every(x=>x===173))
  if(expected.length)assert.throws(()=>runner.run(bytes,out.subarray(0,expected.length-1)),RangeError)
  assert.throws(()=>runner.run("bad input"),TypeError)
  assert.throws(()=>runner.run(bytes,42),TypeError)
  check(runner.run(new Uint8Array()),Buffer.alloc(0))
  if (!batched) return

  const raw=expected.length===256
  const values=raw ? Array.from(expected,n=>Buffer.of(n))
    : expected.toString().trimEnd().split("\n").map(s=>Buffer.from(s+"\n"))
  const table=[]
  bytes.forEach((b,i)=>{table[b]=values[i]})
  for (const n of [1,37,255,257,4095,4096,4097,12593]) {
    const input=Buffer.from(Array.from({length:n},(_,i)=>(i*193+(i>>5)+17)&255))
    const want=Buffer.concat(Array.from(input,b=>table[b]))
    check(runner.run(input),want)
    const alias=Buffer.alloc(want.length+7)
    input.copy(alias)
    check(runner.run(alias.subarray(0,n),alias.subarray(7)),want)
  }
  check(first,expected)
  const unexpected=()=>assert.fail("a batch invoked a scalar import")
  const {jalBatch,memory}=new WebAssembly.Instance(module,{env:{read:unexpected,write:unexpected}}).exports
  const page=new Uint8Array(memory.buffer)
  assert.equal(page.length,65536)
  page.set(bytes,8192)
  const before=page.slice()
  for (const n of [-1,-2147483648,4097,65536]) assert.equal(jalBatch(n),-1)
  assert.equal(jalBatch(0),0)
  assert.deepEqual(page,before)
  assert.equal(jalBatch(256),expected.length)
  assert(expected.equals(page.subarray(16384,16384+expected.length)))
  assert(before.subarray(0,1024).every((v,i)=>page[i]===v))
  assert.deepEqual(page.subarray(8192,16384),before.subarray(8192,16384))
  // A prepared table must not change the scalar entry point.
  let i=0
  const output=[]
  const app=new WebAssembly.Instance(module,{env:{read:()=>bytes[i++]??256,write:n=>output.push(n)}})
  new Uint8Array(app.exports.memory.buffer).set(bytes,8192)
  assert.equal(app.exports.jalBatch(256),expected.length)
  assert.equal(app.exports.main(),0)
  assert(Buffer.from(output).equals(expected))
}

export async function verifyScalarCalls({all,directCompile,selfWasm,nativeCompiler}) {
  let builds=0,checks=0,traps=0
  const check=(run,input,expected,hint)=>{
    const [status,output]=run(input)
    assert.equal(status,expected[0],hint+" exit")
    assert(output.equals(expected[1]),hint+" output")
    ++checks
    if(status===71)++traps
  }
  const errors=invalidChains(directCompile)
  const stream=program()
  const stdlib=readFileSync(new URL("../stdlib/Std.jalpkg",import.meta.url))
  const imports=["use Std;","use Std.Math;","use Std.IO.Console;","use Std.Net.Http;",
    "use Std.IO.Stream;","use Std.Memory.Heap;"]
  const grow="use Std.Memory.Heap;"+stream.replace("x:=b;",
    "item=Heap.allocate(1)?;do Heap.put(item,0,b)?;x:=Heap.get(item,0)?;do Heap.free(item)?;")
  const service="use Std.System;finish()=System.platform();"+stream.replace("b==256=>0;","b==256=>finish();")
  const touched="use Std.Math;buffer side[12];"+stream.replace("x:=b;","side[2]->b;x:=b;")
    .replace("print x;",'write "result ";print x;write side[2];')
  const bytes=Buffer.from(Array.from({length:256},(_,i)=>(i*173+57)&255))
  const lines=Buffer.from(Array.from(bytes,n=>series(n)+"\n").join(""))
  const touchedOutput=Buffer.concat(Array.from(bytes,n=>Buffer.concat([
    Buffer.from("result "+series(n)+"\n"),Buffer.of(n)])))
  const whole=program(readWord)
  const periodic=repeating(readWord,37)
  const cycles=[repeating("byte",32),repeating("byte",37),repeating("byte",37,383),repeating("byte",47,32)]
  const mixed=program("byte","",true,true)
  const varying=Buffer.from(Array.from(bytes,n=>series(n,true)+"\n").join(""))
  assert(new Set(Array.from(bytes,n=>String(series(n,true)).length)).size>1)
  const block=buffered(stream,23)
  const raw=stream.replace("print x;","write x;")
  const rawBytes=bytes.map(n=>series(n))
  // Cross the ninth to tenth decimal digit. A variable row can be
  // 12 bytes including newline and length. Exercise its last vector
  // load, the maximum range size, and the full stack chunk.
  const large=mixed.replace("v->v+31;","v->v+999999911;")
  const bigLines=Buffer.from(Array.from(bytes,n=>series(n+999999880,true)+"\n").join(""))
  assert(new Set(bigLines.toString().trimEnd().split("\n").map(s=>s.length)).size===2)
  const huge=stream.replace("v->v+1;","v->v+4000000001;")
  const hugeLines=Buffer.from(Array.from(bytes,n=>series(n+4000000000)+"\n").join(""))
  // A shift by a multiple of 1024 commutes with every mask here.
  // Exercise exactly eight digits, a common first digit, and a
  // difference in the first (or the second) digit at constant width.
  const values=Array.from(bytes,n=>series(n))
  const middle=(Math.max(...values)+Math.min(...values))/2
  const digits=[11000000,120000000,200000000,1200000000].map((base,i)=>{
    const shift=Math.floor((base-middle)/1024)*1024
    const source=stream.replace("v->v+1;","v->v+"+(shift+1)+";")
    const words=values.map(n=>String(n+shift))
    assert.equal(new Set(words.map(x=>x.length)).size,1)
    assert.equal(new Set(words.map(x=>x.slice(0,-8))).size,i<2?1:2)
    return [source,1,Buffer.from(words.join("\n")+"\n")]
  })
  const narrow="main [b=read]={b==256=>0;x:=b;"+
    "x->(x+1000001)^73;".repeat(128)+"print x;next read;}"
  const narrowLines=Buffer.from(Array.from(bytes,x=>{
    for(let i=0;i<128;i++)x=(x+1000001)^73
    return x+"\n"
  }).join(""))
  const wrap=carryChain()
  const wrapLines=Buffer.from(Array.from(bytes,x=>carryValue(x)+"\n").join(""))
  // Compact across the first, middle and final updates, even when
  // checkedAction has already eliminated a call and its local binding.
  if(all.includes("wasm32")) {
    for(const [source,,expected] of [[stream,1,lines],[raw,1,rawBytes],
        [mixed,1,varying],[large,1,bigLines],[huge,1,hugeLines],...digits,
        [narrow,1,narrowLines],[wrap,1,wrapLines],[fused(stream),1,lines]])
      checkByteProgram(directCompile,source,bytes,expected)
    for(const source of [stream.replace("b==256","b>255"),stream.replace("b==256","b>=256")])
      checkByteProgram(directCompile,source,bytes,lines)
    checkByteProgram(directCompile,block,bytes,lines,false)
    checkByteProgram(directCompile,stream.replace("print x;","write 8;print x;"),bytes,
      Buffer.from(Array.from(bytes,n=>"\x08"+series(n)+"\n").join("")),false)
    checkByteProgram(directCompile,stream.replace("b==256=>0;","b==256=>0;b=="+bytes[0]+"=>0;"),bytes,
      Buffer.alloc(0),false)
  }
  const single=stream.replace(/f(0|6|18|19|38|47)\(a\)=\{.*?v;\}/g,
    (_,i)=>"f"+i+"(a)=a+"+(3000+Number(i))+";")
  const inPlace=stream.replace("x:=b;","x:=b;x->x+153;")
    .replace("when true { copy=f26(","x->x^768;x->x+657;when true { copy=f26(")
    .replace("print x;","x->x+321;print x;")
  const keep=program("byte","",true).replace("x:=b;","x:=b;aux:=0;")
    .replace(/x->f(\d+)\(x\);/g,"aux->f$1(x);x->aux;")
    .replace("print x;","x->x+321;print aux;print x;")
  // Include a full packed word before any call and an adjacent pair
  // after the last one. Other packed operations must remain intact.
  const packed=inPlace.replace("x->x+153;","x->x^331^989;")
    .replace("x->x+321;","x->x^9;x->x^49;")
  const bridges=[single,inPlace,packed].map(src=>{
    const [status,expected]=runner("wasm32",directCompile(src,"wasm32"))(bytes)
    assert.equal(status,0)
    return [src,1,expected]
  })
  const directReply=regroup(1,true)
  const grouped=[regroup(0),regroup(1),regroup(4),directReply,
    directReply.replace("print part0(v);","x=v;print part0(x);")]
  grouped.push(...grouped.map(fused),fused(stream))
  const controls=[
    stream,stream.replace("b==256","b>=256"),stream.replace("b==256","b>255"),
    stream.replace("b==256","b==255").replace("next read;","0;"),
    stream.replace("next read;","next read+2048;").replace("b==256=>0;","b==256=>0;b>=2048=>0;"),
    stream.replace("next read;","next read+1024;").replace("print x;","print x;b>255=>0;"),
    stream.replace("when true","when b>2"),stream.replace("x->copy;","x->copy;write 44;"),
    stream.replace("b==256=>0;","b==256=>0;write 8;"),
    program("byte","write 63;"),program("byte","v->v^4096;"),
    program("byte","v->v+%0xffffffff;"),program("byte","v->v+4294967295;"),
    program("byte","when v>255 {v->v+1;}"),program("byte","r=read;v->v+(r&1);"),
    program("byte","",true),program("read"),program("(read<<8) & 511"),
    // A constant branch with extra output cannot be discarded as a
    // single assignment. Also exercise a nonempty string pool.
    stream.replace("x->copy;","x->copy;write copy;"),
    stream.replace("print x;",'write "q";print x;'),
    stream.replace("f15(a)={v:=a;","f15(a)={v:=a;v->v+%2;"),
    stream.replace("b==256=>0;","b==256=>0;b==1=>19;"),
    stream.replace("f24(x)","f24(0)"),mixed,block,buffered(mixed,16),raw,buffered(raw,97),
    large,buffered(large,4096),huge,...digits.map(x=>x[0]),...cycles,
    block.replace("each i<count","each i<count%2"),
    block.replace("print x;","print x;write 97;"),
    block.replace("count==0=>0;","count==0=>29;"),
    block.replace("x:=data[i];","x:=data[i]+1024;"),
    block.replace("next read into data[0..23];","0;"),
    ...bridges.map(x=>x[0]),keep,
    ...grouped,narrow,wrap,
    wrap.replace("x->x+%37;","x->x+37;"),
    wrap.replace("x->x-%23;","x->x-23;"),
    wrap.replace("x->x^617;","x->x|617;"),
    wrap.replace("x->x^617;","write x;x->x^617;"),
    narrow.replace(")^73;",")^b;"),
    narrow.replace(")^73;",")^1024;"),
    narrow.replace(")^73;",")*%2;"),
    narrow.replace("x+1000001","x+4294967295"),
    narrow.replace("x+1000001","x+%4294967295"),
    directReply.replace("print part0(v);","print part0(v);print v;"),
    directReply.replace("print part0(v);","print part0(v)+1;"),
    directReply.replace("print part0(v);","print part0(v);v>255=>0;").replace("next read;","next read+1024;"),
    directReply.replace(" pure","").replace("x->x^0;","write 95;"),
    grouped[0].replace("x->x^0;","write x;"),
    grouped[0].replace("x->x^0;","when v>0 {x->x+4096;}"),
    grouped[0].replace("x->x^0;","x->x+4294967295;"),
    inPlace.replace("x->x+153;","x->x+4294967295;"),
    inPlace.replace("x->x^768;","x->x^879^1024;"),
    inPlace.replace("x->x+321;","x->x+4294967295;"),
    packed.replace("x->x^331^989;","x->x^1031^989;"),
    packed.replace("x->x^768;","x->x^768*%17;"),
    stream
  ]
  const samples=[Buffer.alloc(0),Buffer.of(1),Buffer.of(255,2,3)]
  const reference=controls.map(src=>{
    const run=runner("wasm32",directCompile(src,"wasm32"))
    return samples.map(run)
  })
  const cycleAnswers=cycles.map(src=>runner("wasm32",directCompile(src,"wasm32"))(bytes))
  assert(!cycleAnswers[1][1].equals(cycleAnswers[2][1]))
  const module=await WebAssembly.compile(selfWasm)
  for(const t of all) {
    builds+=checkedChains(t,directCompile,check)
    for(const release of [false,true]){
      const small=directCompile(stream,t)
      const image=directCompile((release?"":pad)+stream,t,{release})
      const full=directCompile((release?"":pad)+whole,t,{release})
      const label=t+" "+(release?"release":"development")
      assert(size(t,image)<size(t,small)/2,label+" bounded calls were not combined")
      assert(size(t,full)<size(t,small),label+" whole word calls were not combined")
      builds+=2
      check(runner(t,image),bytes,[0,lines],label)
      // Keep the full byte domain, trial order and decimal output.
      // A layout change alone must not bring a single call back.
      for(const [i,source] of grouped.entries()) {
        const data=directCompile((release?"":pad)+source,t,{release})
        const hint=label+" layout "+i
        if(t==="wasm32")assert(data.length<=image.length+8,hint+" uncombined function")
        else assert(Buffer.from(data).equals(image),hint+" different native code")
        check(runner(t,data),bytes,[0,lines],hint)
        ++builds
      }
      // Loading a library can declare fixed buffers, strings and host
      // services. Only live references may affect the linked image.
      const prefix=release?"":pad
      for(const unit of [stream,block]) {
        const bare=unit===stream?image:directCompile(prefix+unit,t,{release})
        if(unit!==stream)++builds
        for(const use of imports) {
          const result=directCompile(prefix+use+unit,t,{release,stdlib})
          assert(Buffer.from(bare).equals(result),label+" "+use+" extra code from an unused import")
          ++builds
        }
      }
      const side=directCompile(prefix+touched,t,{release,stdlib})
      check(runner(t,side),bytes,[0,touchedOutput],label+" live user buffer and text")
      const live=directCompile(prefix+service,t,{release,stdlib})
      const input=bytes.subarray(0,3)
      const expected=Buffer.from(Array.from(input,n=>series(n)+"\n").join(""))
      const growing=directCompile(prefix+grow,t,{release,stdlib})
      if(t==="wasm32") {
        for(const [code,result] of [[live,4],[growing,0]]) {
          let pos=0
          const out=[]
          const status=runSystem(new WebAssembly.Module(code),{read:()=>input[pos++]??256,write:b=>out.push(b)})
          assert.equal(status,result)
          assert(Buffer.from(out).equals(expected))
          ++checks
        }
      }else {
        const os=t.startsWith("windows")?3:t.startsWith("linux")?2:1
        check(runner(t,live),input,[os,expected],label+" live system call")
        check(runner(t,growing,true),input,[0,expected],label+" live growable package storage")
      }
      builds+=3
      // Every batch is computed from the bytes actually received.
      // Include short reads, final partial blocks, a one-byte sender,
      // changing decimal widths and the fallback for small ranges.
      const win=t.startsWith("windows-")
      for(const [src,n,line] of [[stream,1,lines],[mixed,1,varying],[block,23,lines],
          [buffered(mixed,4096),4096,varying],[buffered(stream,8),8,lines],
          [raw,1,rawBytes],[buffered(raw,4096),4096,rawBytes],
          [large,1,bigLines],[buffered(large,4096),4096,bigLines],[huge,1,hugeLines],
          ...bridges,...digits,[narrow,1,narrowLines],[wrap,1,wrapLines],[buffered(digits[1][0],4096),4096,digits[1][2]],
          [buffered(digits[0][0],17).replace("data[17];","data[512];"),17,digits[0][2]]]) {
        const data=src===stream?image:directCompile((release?"":pad)+src,t,{release})
        if(src!==stream)++builds
        if(bridges.some(b=>b[0]===src))assert(size(t,data)<size(t,small)/2,label+" interleaved updates")
        const copies=n===4096||line===rawBytes?17:3
        const input=Buffer.concat([...Array(copies).fill(bytes),bytes.subarray(0,1)])
        const first=line===rawBytes?line.subarray(0,1):line.subarray(0,line.indexOf(10)+1)
        const output=Buffer.concat([...Array(copies).fill(line),first])
        check(runner(t,data),input,[0,output],label+" bytes "+n)
        if(t==="wasm32" || n===8)continue
        const invoke=machine(t,Buffer.from(data))
        const sample=(input,options,expectStatus,expected)=>{
          const a=invoke(input,{maxSteps:4000000,...options})
          assert.equal(a.status,expectStatus,label+" I/O "+n+" "+JSON.stringify(options))
          assert(a.stdout.equals(expected),label+" short I/O "+n)
          ++checks
          return a
        }
        if(n===1)for(const size of [0,1,2,3,4,5,6,7,8,9,15,16,17,31,32,33,255]){
          const data=bytes.subarray(0,size)
          const output=line===rawBytes?line.subarray(0,size):
            Buffer.from(line.toString().split("\n").slice(0,size).map(s=>s+"\n").join(""))
          sample(data,{},0,output)
        }
        if(win)sample(bytes,{pipe:false,chunk:19},0,line)
        if(n===1) {
          const batch=sample(bytes,{profile:true},0,line)
          if(line!==rawBytes)assert(batch.profile.peak<=3072+80,label+" excessive row stack")
          if(t.endsWith("arm64") && [digits[0][2],digits[1][2],hugeLines].includes(line))
            assert(batch.steps<960,label+" expected scaled eight-digit loads")
          if(!win && t.endsWith("arm64") && line===digits[0][2]) {
            assert(batch.profile.regMoves<=6,label+" redundant row cursor moves")
            assert(batch.steps<=884,label+" eight-digit batch took "+batch.steps+" instructions")
          }
          if(line!==rawBytes && t==="linux-arm64" && line.length>=9*256)
            assert(batch.profile.peak<=3000,label+" response stack not sized to input")
          assert.equal(batch.transfers,3,label+" expected read, write, EOF")
          if(line!==varying && line!==bigLines) {
            const cap=t.endsWith("arm64")?(line===rawBytes?300:1280):(line===rawBytes?1000:1350)
            assert(batch.steps<=cap,label+" 256 inputs took "+batch.steps+" instructions")
          }
          sample(bytes,{interruptAt:[1]},73,Buffer.alloc(0))
        }else if(!win){
          sample(bytes,{interruptAt:[1,3]},0,line)
        }
        for(const chunk of [1,7,16,33,272,304,336,368,400,448,513])sample(input,{chunk},0,output)
        if(!win)sample(bytes,{interruptAt:[2]},0,line)
        // Resume from the partial write's cursor after consecutive EINTRs.
        if(n===1 && line!==rawBytes) {
          if(!win)sample(bytes,{chunk:17,interruptAt:[3,4]},0,line)
          sample(bytes,{chunk:17,zeroWriteAt:3},73,line.subarray(0,17))
        }
        for(const fault of ["read","write"])sample(bytes,{fault},73,Buffer.alloc(0))
      }
      for(const [i,src] of cycles.entries()){
        const app=directCompile((release?"":pad)+src,t,{release})
        check(runner(t,app),bytes,cycleAnswers[i],label+" period "+i)
        ++builds
      }
      const repeated=directCompile((release?"":pad)+periodic,t,{release})
      ++builds
      const inline=directCompile(prefix+regroup(0,false,readWord),t,{release})
      const expression=directCompile(prefix+regroup(1,true,readWord),t,{release})
      const fusedWord=directCompile(prefix+fused(regroup(0,false,readWord)),t,{release})
      const carry=directCompile(prefix+carryChain(readWord),t,{release})
      builds+=4
      const carryRun=runner(t,carry)
      for(let low=0;low<1024;low++)for(const top of [0,0x80000000,0xfffffc00]) {
        const x=top+low
        check(carryRun,payload(x),[0,Buffer.from("\n"+carryValue(x)+"\n")],label+" wrapping "+x)
      }
      for(const [app,model] of [[fusedWord,series],[full,series],[repeated,periodicValue],[inline,series],[expression,series]]){
        const run=runner(t,app)
        // Exactly the last accepted and first rejected high part for
        // every low value, including carries before the final XOR.
        for(let low=0;low<1024;low++){
          const projected=model(low)
          const high=0xfffffc00-((projected>>>10)*1024)
          for(const x of [low,high+low,high+low+1024]){
            const answer=model(x)
            const result=answer===null?[71,Buffer.of(10)]:[0,Buffer.from("\n"+answer+"\n")]
            check(run,payload(x),result,label+" "+model.name+" "+x)
          }
        }
      }
      if(release)for(const [i,src] of controls.entries()){
        const cooked=directCompile(src,t,{release})
        const runCase=runner(t,cooked)
        if((i===1||i===2) && t!=="wasm32") {
          const answer=machine(t,Buffer.from(cooked))(bytes)
          assert.equal(answer.transfers,3,label+" equivalent EOF guard "+i)
          assert.equal(answer.status,0)
          assert(answer.stdout.equals(lines))
          ++checks
        }
        ++builds
        for(const [j,input] of samples.entries())check(runCase,input,reference[i][j],label+" "+i)
      }
    }
    for(const open of [options=>openSession(module,t,options),
        ...(nativeCompiler?[options=>openNativeSession(t,options)]:[])]){
      const session=await open({stdlib})
      let last=""
      try{
        for(const [i,src] of controls.entries()){
          let a=0,b=0
          const len=Math.min(last.length,src.length)
          while(a<len && last[a]===src[a])++a
          while(a+b<len && last[last.length-1-b]===src[src.length-1-b])++b
          const result=!i?await session.compile(pad+src):
            await session.edit(pad.length+a,last.length-a-b,src.slice(a,src.length-b))
          const image=Buffer.from(result.bytes)
          assert(image.equals(Buffer.from(directCompile(pad+src,t))),t+" stale summary "+i)
          const run=runner(t,image)
          for(const [j,input] of samples.entries())check(run,input,reference[i][j],t+" edit "+i)
          ++builds
          last=src
        }
        // Insert, change and drop library state without changing the
        // code of main. A live service must undo the compact form.
        const clean=Buffer.from(directCompile(pad+stream,t))
        for(const src of [...imports.map(use=>use+stream),grow,service,"use Std;"+block,stream]) {
          const result=await session.edit(pad.length,last.length,src)
          const image=Buffer.from(result.bytes)
          assert(image.equals(directCompile(pad+src,t,{stdlib})),t+" stale imported program")
          if(src.endsWith(stream))assert(image.equals(clean),t+" stale library resource")
          last=src
          ++builds
        }
        await assert.rejects(session.edit(pad.length,1,"?"),SyntaxError)
        assert(Buffer.from((await session.repeat()).bytes).equals(Buffer.from(directCompile(pad+last,t))))
      }finally{await session.close()}
    }
  }
  console.log("ok ",builds,"scalar call builds,",checks,"results including",traps,"overflow traps and",errors,"matched diagnostics")
}
