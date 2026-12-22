// Scalar-u32 reference for native byte sums. Keep the checks independent
// of the SIMD decoders, including partial and empty ranges.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

function sumProgram(size,loop) {
  return `buffer request[12];buffer bytes[${size}];
    main={
      received=read into request[0..12];
      n=read into bytes[0..${size}];
      s:=request[0:le32];
      first=request[4:le32];
      last=request[8:le32];
      ${loop}
      request[0:le32]->s;
      write from request[0..4];
      0;
    }`
}
const forms=[
  "each b in bytes { s -> s +% b; }",
  "each i < last { s -> s +% bytes[i]; }",
  "each i in first..last { s -> s +% bytes[i]; }",
  "each b in bytes[first..last] { s -> s +% b; }",
  "each i,b in bytes {s -> s +% b;}"
]
const packet=(value,start,limit)=>{
  const words=Buffer.alloc(12)
  words.writeUInt32LE(value)
  words.writeUInt32LE(start,4)
  words.writeUInt32LE(limit,8)
  return words
}
// Check the register frame as well as a main function with stack locals.
// Overflow can be returned from a fallible function before an invalid load.
// Range iteration over a slice instead checks the complete range up front.
function checkedProgram(size,form,fallible) {
  const mark=fallible?"?":""
  return `buffer request[12];buffer bytes[${size}];
    sum(x,first,last)${mark}={
      s:=x;
      ${form}
      s;
    }
    main={
      received=read into request[0..12];
      n=read into bytes[0..${size}];
      v=sum(request[0:le32],request[4:le32],request[8:le32])${mark};
      request[0:le32]->v;
      write from request[0..4];
      0;
    }`
}
function checkedSums({compile,all,seedCompile,execute}) {
  for(const fallible of [true,false])for(const [shape,loop] of forms.entries()){
    const full=shape===0||shape===4
    const size=16449,form=loop.replace("+%","+")
    const text=checkedProgram(size,form,fallible)
    const data=Buffer.alloc(size,255)
    const max=0xffffffff, overflow=fallible?75:71
    const cases=[[0,0,size],[max-255*size,0,size],[max+1-255*size,0,size],[max,0,size]]
    if(!full){
      for(const n of [0,1,2,15,16,17,31,63,64,65,127,128,129,143,144,145,159,160,161,8191,8192,8193,16383,16384,16385]){
        const at=shape===1?0:9
        cases.push([max-255*n,at,at+n],[max-255*n+Number(n!==0),at,at+n])
      }
      cases.push([0,0,size+1,71],[max,0,size+1,shape===3?71:overflow])
      if(shape===2)cases.push([42,size+1,size+1],[max,size+1,2],[max,size,size+1,71],[max,size-1,size+1,overflow])
    }
    for(const target of all) {
      const image=Buffer.from(compile(text,target,{release:true}))
      const label=target+" "+form+" "+fallible
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(text,target,{release:true}))),label+" seed")
      const run=target==="wasm32"?null:machine(target,image)
      for(const [value,start,last,error] of cases) {
        const input=Buffer.concat([packet(value,start,last),data])
        const expected=value+Math.max(0,last-start)*255
        const status=error??(expected>max?overflow:0)
        if(!run&&status===71){
          assert.throws(()=>execute(image,input),WebAssembly.RuntimeError,label)
          continue
        }
        const result=run?run(input,{profile:true}):null
        const [code,stdout]=result?[result.status,result.stdout]:execute(image,input)
        const context=label+" "+[value,start,last]
        assert.equal(code,status,context)
        assert.equal(stdout.length,status===0?4:0,context)
        if(status===0)assert.equal(stdout.readUInt32LE(),expected,context)
        if(result&&status===0&&last-start>=8192)assert(result.steps<(last-start)*1.8,context+" scalar")
      }
    }
  }
}
function bigSums({compile,all,seedCompile,execute}) {
  const max=0xffffffff,last=max/255,size=last+1
  const input=Buffer.alloc(size+12,255)
  packet(0,0,size).copy(input)
  for(const fallible of [false,true]){
    const text=checkedProgram(size,forms[2].replace("+%","+"),fallible)
    for(const target of all){
      if(!target.startsWith("linux")&&target!=="macos-arm64"&&target!=="wasm32")continue
      const image=Buffer.from(compile(text,target,{release:true}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(text,target,{release:true}))))
      const run=target==="wasm32"?null:machine(target,image)
      for(const [start,seed,error] of [[1,0,false],[0,0,true],[1,1,true],[0,max,true]]){
        input.writeUInt32LE(seed)
        input.writeUInt32LE(start,4)
        const st=error?(fallible?75:71):0
        if(!run&&st===71)assert.throws(()=>execute(image,input),WebAssembly.RuntimeError)
        else{
          const r=run?run(input,{chunk:2**25}):null
          const [status,stdout]=r?[r.status,r.stdout]:execute(image,input)
          assert.equal(status,st)
          if(!error)assert.equal(stdout.readUInt32LE(),max)
          else assert(!stdout.length)
        }
      }
    }
  }
}
export function verifyByteSums({compile,all,seedCompile,execute}) {
  checkedSums({compile,all,seedCompile,execute})
  bigSums({compile,all,seedCompile,execute})
  for(const [shape,form] of forms.entries()){
    for(const size of [15,16,63,64,143,144,257,8291,16387]) {
      const text=sumProgram(size,form)
      const runs=all.map(target=>{
        const image=Buffer.from(compile(text,target,{release:true}))
        if(seedCompile)assert(image.equals(Buffer.from(seedCompile(text,target,{release:true}))),target+" "+form)
        if(size>=144 && target.endsWith("arm64")) {
          // Two LD1s and eight UDOTs per aligned group on Apple silicon.
          // Keep the general-purpose NEON path on the other ARM targets.
          const dot=Buffer.from("0021df4c1094996e","hex")
          assert.equal(image.includes(dot),target==="macos-arm64",target+" dot-product lowering")
        }
        return [target,target==="wasm32"?data=>{
          const [status,stdout]=execute(image,data)
          return {status,stdout}
        }:machine(target,image)]
      })
      // Vary every 256-byte stripe as well as the lane. A repeating
      // byte pattern can hide a skipped or duplicated half of a buffer.
      const data=Buffer.from(Array.from({length:size},(_,i)=>
        (i*73+0xf1+(i>>>8)*79+(i>=size/2?53:0))&255))
      const full=shape===0||shape===4
      for(const n of new Set(full?[size]:[0,1,2,15,16,17,31,32,63,64,65,127,128,129,143,144,145,255,256,257,270,271,272,273,383,384,385,8191,8192,8193,16384,size-1,size])){
        if(n>size)continue
        const start=full||shape===1?0:(size-n)%13
        const input=Buffer.concat([packet(0xfffffffe,start,start+n),data])
        const answer=data.subarray(start,start+n).reduce((v,x)=>(v+x)>>>0,0xfffffffe)
        for(const [target,run] of runs) {
          const result=run(input,{chunk:21,profile:true})
          assert.equal(result.status,0,target+" "+form)
          assert.equal(result.stdout.length,4)
          assert.equal(result.stdout.readUInt32LE(),answer,target+" "+form+" "+n)
          if(result.profile&&n>=8192)assert(result.steps<n*1.8,target+" sum remained scalar")
        }
      }
      if(!full) {
        const input=Buffer.concat([packet(42,0,size+1),data])
        for(const [target,run] of runs) {
          if(target==="wasm32")assert.throws(()=>run(input),WebAssembly.RuntimeError)
          else assert.equal(run(input).status,71)
        }
      }
    }
  }
  for(const form of [forms[0],forms[1],forms[3]]){
    const text=sumProgram(64,form.replace("+%","+"))
    const input=Buffer.concat([packet(0xffffffff,0,64),Buffer.alloc(64,1)])
    for(const target of all){
      const image=Buffer.from(compile(text,target,{release:true}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(text,target,{release:true}))),target+" checked "+form)
      if(target==="wasm32")assert.throws(()=>execute(image,input),WebAssembly.RuntimeError)
      else {
        const run=machine(target,image)(input)
        assert.equal(run.status,71,target+" checked "+form)
        assert.equal(run.stdout.length,0)
      }
    }
  }
  console.log("ok  SIMD byte sums, checked overflow, empty tails and bounds on seven targets")
}
