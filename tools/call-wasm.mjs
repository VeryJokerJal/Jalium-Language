// One synchronous request per invocation of main. The program receives
// one little-endian count, one word and EOF. No IPC or inner timing loop.
import { readFileSync, readdirSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { openCompiler } from "../web/compiler.mjs"

const packed=readFileSync(0)
// Build the control in a separate process outside the timing interval.
// Both builds use identical application source and flags. Remove the one
// selected pass only from the in-memory copy of the compiler source.
const passName=process.argv[2]
const native=["--affine-control","--checked-control","--polynomial-control","--output-control","--recursion-control","--wire-control","--batch-control","--cycle-control","--divisors-control","--residue-control","--walk-control"].includes(passName)
if(passName==="--control" || native) {
  const directory=new URL("../compiler/self/",import.meta.url)
  const self=readdirSync(directory).filter(name=>name.endsWith(".jal")).sort()
    .map(name=>readFileSync(new URL(name,directory),"utf8")).join("")
  const batch="batchPlan(at,arg) => { arm => batchEmit(at); xBatchEmit(at); }"
  const pass={
    "--batch-control":batch,
    "--divisors-control":"    armPinDivRange(at,cur) => true;",
    "--walk-control":"    armPinWalk(at,cur) => true;",
    "--residue-control":"residueSeries(source,head,isWasm())",
    "--cycle-control":"armPinCycleBits(proof) = proof;",
    "--control":"    !isRelease() and developmentImage() => flushImage();",
    "--wire-control":"and nativeByteRuns(end,arm);",
    "--recursion-control":"    when isRelease() and count == 1 { do treeSum(frame,isWasm()); }",
    "--output-control":"!isWasm() and eachOutput(bound, head, source)",
    "--polynomial-control":"    polynomialSeries(bound, head, body, size, index) => 0;",
    "--affine-control":"    affineSeries(bound, head, body, size, index, isWasm()) => 0;",
    "--checked-control":"    checkedSeries(bound, head, body, size, index) => 0;"
  }[passName]
  if(self.split(pass).length!==2)throw new Error("cannot identify exactly one compiler pass")
  const installed=native?readFileSync(new URL("../bin/jalc.wasm",import.meta.url)):packed
  const build=await openCompiler(installed)
  if(!Buffer.from(build(self,"wasm32")).equals(installed))
    throw new Error("the installed compiler does not match compiler/self")
  const replacement=(passName==="--output-control"||passName==="--residue-control")?"false":passName==="--cycle-control"?"armPinCycleBits(proof) = 0;":""
  let source=self.replace(pass,replacement)
  if(passName==="--walk-control") {
    const front="walkSeries(source,head,isWasm()) or "
    if(self.split(front).length!==2)throw new Error("cannot identify table walk lowering")
    source=source.replace(front,"")
  }
  if(passName==="--wire-control") {
    // Disable batching, the shared body and the per-function fallback for
    // byte-driven edits. Keep all arithmetic and object proofs intact.
    if(self.split(batch).length!==2)throw new Error("cannot identify record batching")
    const local="end == head => armChainBytes(at,head,arg,first,width);"
    if(self.split(local).length!==2)throw new Error("cannot identify byte edit lowering")
    const web="root = wasmBytePlan();"
    if(self.split(web).length!==2)throw new Error("cannot identify wasm byte edit lowering")
    const linked="    releaseByteImage() != 0 => 0;"
    if(self.split(linked).length!==2)throw new Error("cannot identify direct byte linking")
    source=self.replace(linked,"").replace(batch,"").replace(pass,"and false;").replace(local,"end == head => false;").replace(web,"root = 0;")
  }
  const control=build(source,"wasm32")
  if(Buffer.from(control).equals(installed))throw new Error("control compiler is unchanged")
  if(native) {
    // In this mode stdin is the application. Return only the executable,
    // and digests with which the native driver can verify its own build.
    const ordinary=await openCompiler(control)
    const target=process.argv[3]
    const digest=b=>createHash("sha256").update(b).digest("hex")
    const before=Buffer.from(ordinary(packed,target,{release:true}))
    const after=build(packed,target,{release:true})
    if(before.equals(after))throw new Error("loop optimization did not change the program")
    writeFileSync(1,JSON.stringify({control_sha256:digest(control),
      native_sha256:digest(after),executable:before.toString("base64")}))
  } else writeFileSync(1,control)
  process.exit(0)
}
let cursor=0
function next() {
  const n=packed.readUInt32LE(cursor)
  cursor+=4
  if (n>packed.length-cursor) throw new Error("truncated request stream")
  cursor+=n
  return packed.subarray(cursor-n,cursor)
}
const config=JSON.parse(next()), compiler=next(), source=next(), warm=next(), records=next()
if(cursor!==packed.length || (warm.length&7) || records.length!==config.calls*8)
  throw new Error("invalid request stream")
const compile=await openCompiler(compiler)
const image=compile(source,"wasm32",{release:config.release})
const module=new WebAssembly.Module(image)
const hash=b=>createHash("sha256").update(b).digest("hex")
const input=Buffer.alloc(8), output=Buffer.alloc(4)
input.writeUInt32LE(1)
let used=0, written=0, eof=0
const {main}=new WebAssembly.Instance(module,{env:{
  read() {
    if(used===input.length){ ++eof; return 256 }
    return input[used++]
  },
  write(b) {
    if(written===output.length)throw new Error("extra reply")
    output[written++]=b
  }
}}).exports

const elapsed=new Float64Array(config.calls), clock=new Float64Array(config.calls)
const now=process.hrtime.bigint
function invoke(rows,times) {
  for(let i=0;i<rows.length;i+=8) {
    input.writeUInt32LE(rows.readUInt32LE(i),4)
    used=written=eof=0
    const start=times?now():0n
    const code=main()
    if(times)times[i/8]=Number(now()-start)
    if(code!==0 || used!==8 || eof===0 || written!==4 || output.readUInt32LE()!==rows.readUInt32LE(i+4))
      throw new Error("wrong result at call "+(i/8)+" with input "+input.readUInt32LE(4))
  }
}
invoke(warm,null)
for(let i=0;i<clock.length;i++) {
  const t=now()
  clock[i]=Number(now()-t)
}
invoke(records,elapsed)
// Repeat the same single-call protocol with one exterior clock. It includes
// JS request framing and checking every reply and avoids per-call clock noise.
const start=now()
invoke(records,null)
const wall_ns=Number(now()-start)/config.calls
function summary(values) {
  const sorted=values.slice().sort(), n=values.length
  const percentile=x=>sorted[Math.ceil(x*n)-1]
  return {n,min:sorted[0],median:(sorted[(n-1)>>1]+sorted[n>>1])/2,p95:percentile(.95),
    p99:percentile(.99),mean:values.reduce((x,y)=>x+y,0)/n,max:sorted[n-1]}
}
console.log(JSON.stringify({...config,node:process.version,v8:process.versions.v8,
  compiler_sha256:hash(compiler), source_sha256:hash(source), image_sha256:hash(image),
  bytes:image.length, warm_verified:warm.length/8, warm_sha256:hash(warm),
  verified:records.length/8, stream_sha256:hash(records),
  wall_ns, clock_ns:summary(clock), call_ns:summary(elapsed), ...(config.raw?{raw_ns:Array.from(elapsed)}:{})}))
