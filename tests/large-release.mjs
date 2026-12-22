// Sparse release builds. No assembler, output files or persistent cache.
// All comparisons exercise the same input against both compilers.
import {strict as assert} from "node:assert"
import {existsSync,readFileSync} from "node:fs"
import {execFile} from "node:child_process"
import {openCompiler,targets} from "../web/compiler.mjs"
import {machine} from "./isa/host.mjs"

const MiB=1<<20
const compile=await openCompiler(readFileSync("bin/jalc.wasm"))
const native=process.platform==="win32"?"bin/jalc.exe":"bin/jalc"
let builds=0,runs=0

// Read output and feed input concurrently. A synchronous child can
// block indefinitely when writing a multi-MiB input to a local socket.
function compileNative(source,t) {
  return new Promise((resolve,reject)=>{
    const child=execFile(native,[],{encoding:"buffer",timeout:60_000,maxBuffer:24*MiB},
      (error,stdout)=>error ? reject(new Error(t+" "+error.message+" "+stdout.subarray(0,160),{cause:error})) : resolve(stdout))
    child.stdin.on("error",reject)
    child.stdin.write("R"+targets[t])
    child.stdin.end(source)
  })
}

async function build(source,t) {
  const image=Buffer.from(compile(source,t,{release:true}))
  if(existsSync(native)) {
    const output=await compileNative(source,t)
    assert(image.equals(output),t+" compiler disagreement")
  }
  ++builds
  return image
}
function run(t,image) {
  const vm=t==="wasm32"?null:machine(t,image)
  const wasm=vm?null:new WebAssembly.Module(image)
  return (input,output,status=0)=>{
    let at=0
    const bytes=[]
    const got=vm?vm(Buffer.from(input),{chunk:2}):null
    const value=vm?got.status:new WebAssembly.Instance(wasm,{env:{
      read:()=>input[at++]??256,write:b=>bytes.push(b&255)
    }}).exports.main()>>>0
    assert.equal(value,status,t+" exit")
    assert.deepEqual(vm?got.stdout:Buffer.from(bytes),Buffer.from(output),t+" output")
    ++runs
  }
}
const padded=(s,n)=>{
  const bytes=Buffer.alloc(n,32)
  assert(Buffer.byteLength(s)+2<=n)
  bytes.write(s+"//")
  return bytes
}
const code=(name,init,a,b,n,tail="")=>name+"(x)={v:="+init+";"+
  ("v -> (v ^ "+a+") + "+b+";").repeat(n)+tail+"v;}"
function calc(x,a,b,n){
  for(let j=0;j<n;++j)x=((x^a)+b)>>>0
  return x
}

// Fill all sixteen slots in the register plan. A subsequent branch
// relaxation pass must start on the same instruction boundary.
const mix="mix(a,b)={v:=a;"+"v->v*%13+%7;".repeat(17)+"v^b;}"+
  "main={n=read;n==0=>12;print mix(n,9);0;}"
let result=7
for(let k=0;k<17;++k)result=(Math.imul(result,13)+7)>>>0
for(const t of ["macos-x64","linux-x64","windows-x64"]){
  const small=await build(Buffer.from(mix),t)
  const shifted=await build(padded(mix,32*MiB-8),t)
  assert(small.equals(shifted),t+" register plan overlapped layout state")
  const app=run(t,small)
  app([0],"",12)
  app([7],((result^9)>>>0)+"\n")
}

const count=137
// The first two frames differ in an immediate and in a backward call.
// A referenced template can itself be called from inside its delta.
const helpers="seed(x)={v:=x;v->v^3;v->v^3;v;}plus(x)={t:=seed(x);t->t+3;t;}other(x)={t:=seed(x);t->t+4;t;}"
const first=code("first","plus(x)",5,9,count)
const second=code("second","other(x)",9,7,count)
const third=code("third","second(x)",5,9,count)
const show='main={a=read;b=read;print first(a);print third(b);0;}'
const both=helpers+first+second+third+show
const answer=(a,b)=>calc(a+3,5,9,count)+"\n"+calc(calc(b+4,9,7,count),5,9,count)+"\n"
// An observable write disqualifies the second proof after the first
// one has allocated a table. The original branches and calls must survive.
const side=helpers+first+second+code("third","second(x)",5,9,count,'write "yz";')+
  'main={a=read;b=read;a==42=>{print "early";17;}print first(a);print third(b);0;}'
// The first byte above the one-shot sharing threshold may select a
// different proof. No layout may change arithmetic, errors or effects.
for(const size of [MiB-1,MiB,MiB+1,4*MiB+1,32*MiB-8]){
  for(const t of ["linux-arm64","linux-x64","macos-arm64","macos-x64","windows-arm64","windows-x64","wasm32"]){
    const optimized=await build(padded(both,size),t)
    assert(optimized.length<20*1024,t+" repeated bodies were expanded")
    const probe=run(t,optimized)
    for(const pair of [[0,0],[1,255],[42,23],[255,254],[]])
      probe(pair,answer(pair[0]??256,pair[1]??256))
    const fallback=await build(padded(side,size),t)
    const compare=run(t,fallback)
    compare([42,8],"early\n",17)
    for(const pair of [[0,255],[1,42],[255,0]])compare(pair,answer(...pair).replace("\n","\nyz"))
  }
}

// This graph exceeds the 12 MiB instruction window when expanded.
// Side effects prohibit an algebraic replacement. Keep the original
// coordinates, release I/O helpers and every repeated operation.
function large() {
  let source='zero(x)={write "begin";x;}'
  let prev="zero", expected=7
  for(let j=0;j<512;++j){
    const a=2+j%7,b=3+j%11
    source+=code("k"+j,prev+"(x)",a,b,912)
    expected=calc(expected,a,b,912)
    prev="k"+j
  }
  source+='main={n=read;n==0=>{print "empty";12;}print '+prev+'(n);print "end";0;}'
  return [Buffer.from(source),expected]
}
const [huge,expected]=large()
assert(huge.length>4*MiB && huge.length<26*MiB)
for(const t of ["wasm32","linux-x64","macos-arm64"]) {
  const app=run(t,await build(huge,t))
  app([7],"begin"+expected+"\nend\n")
  app([0],"empty\n",12)
}
console.log("ok ",builds,"wide release builds,",runs,"multi-root, rollback, oversized effectful graph checks")
