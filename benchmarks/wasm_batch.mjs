// Whole 256-input requests using the same compiled WebAssembly module.
// The caller owns every input and every result. No I/O or prepared answers
// enter the program. Times include both copies across the JS/Wasm boundary.
import assert from "node:assert/strict"
import {execFile, execFileSync} from "node:child_process"
import {createHash, randomBytes} from "node:crypto"
import {readFileSync} from "node:fs"
import {parseArgs} from "node:util"
import {openByteProgram} from "../web/bytes.mjs"
import {wasmRunner} from "../web/wasm-transport.mjs"

const {values:options}=parseArgs({options:{
  check:{type:"string"}, replay:{type:"boolean"}, cpp:{type:"boolean"}, summary:{type:"boolean"},
  rounds:{type:"string",default:"101"}, requests:{type:"string",default:"128"}
}})
if(options.replay && !options.check)throw Error("--replay requires --check and a sample file")
const hash=bytes=>createHash("sha256").update(bytes).digest("hex")
const rows=path=>readFileSync(path,"utf8").trim().split("\n").map(line=>JSON.parse(line))
const charts=rows("docs/native-scale-current-summary.jsonl").filter(r=>r.language==="Jalium")
assert.deepEqual(charts.map(c=>c.lines),[100000,1000000])
const controls=options.cpp ? JSON.parse(readFileSync(0,"utf8")) : null
const comparison=options.check ? rows(options.check) : null
if(comparison)assert.equal(comparison.length,charts.length)
const now=process.hrtime.bigint
const programs=["jalium","scalar","buffered"]
const rivals=["packed","whole","simd"]
const cppSource=hash(readFileSync("benchmarks/scalar_table.cpp"))

function build(input) {
  return new Promise((resolve,reject)=>{
    const child=execFile("bin/jalc",[],{encoding:"buffer",timeout:60000,maxBuffer:1<<24},
      (err,out)=>err?reject(err):resolve(out))
    child.stdin.on("error",reject)
    child.stdin.end(Buffer.concat([Buffer.from("Rb"),input]))
  })
}

function prepare(bytes) {
  const mod=new WebAssembly.Module(bytes)
  return ()=>{
    const app=openByteProgram(mod)
    assert(app.batched)
    return (data,out)=>{
      const result=app.run(data,out)
      if(result.status || result.bytes.length!==out.length || result.bytes.buffer!==out.buffer)
        throw Error("bad batch result")
      return result.bytes
    }
  }
}

function scalar(bytes,buffered) {
  const mod=new WebAssembly.Module(bytes)
  if(buffered)return ()=>{
    const app=wasmRunner(mod,true)
    return data=>{
      const result=app.run([data])
      if(result.status)throw Error("buffered I/O error")
      return result.bytes
    }
  }
  return ()=>{
    let data,out,i,j
    const app=new WebAssembly.Instance(mod,{env:{
      read:()=>data[i++]??256,write:n=>{out[j++]=n}
    }})
    return (input,output)=>{
      data=input;out=output;i=j=0
      if(app.exports.main() || i!==data.length+1 || j!==out.length)throw Error("scalar I/O error")
      return out
    }
  }
}

function distribution(samples) {
  const sorted=[...samples].sort((a,b)=>a-b)
  const n=sorted.length
  assert(n>=3 && sorted.every(n=>Number.isFinite(n)&&n>0))
  return {n,median:(sorted[(n-1)>>1]+sorted[n>>1])/2,p95:sorted[Math.ceil(n*.95)-1]}
}

function order(names,index) {
  const a=index%(names.length*2)<names.length ? names : names.slice().reverse()
  const k=index%names.length
  return a.slice(k).concat(a.slice(0,k))
}

// Fresh requests contain repetitions and omissions. Each request is
// independent, including its buffer. Rotate the order on every trial.
function measure(chart,outputs,record,factories,verify) {
  const {rounds,requests,seed,names}=record
  assert(Number.isInteger(rounds) && rounds>=3 && rounds<=1001)
  assert(Number.isInteger(requests) && requests>=1 && requests<=1024)
  assert(Number.isInteger(seed) && seed>0 && seed<=0xffffffff)
  let state=seed
  function randomByte() {
    state^=state<<13;state^=state>>>17;state^=state<<5
    return state>>>24
  }
  const known=Buffer.from(chart.input_hex,"hex")
  assert.equal(new Set(known).size,256)
  const width=outputs[0].length
  assert(outputs.length===256 && outputs.every(b=>b.length===width))
  assert.equal(hash(Buffer.concat(Array.from(known,b=>outputs[b]))),chart.output_sha256)
  const length=256*width
  const out=Buffer.alloc(requests*length)
  const inputs=Array.from({length:requests},()=>Buffer.alloc(256))
  const buffers=inputs.map((_,i)=>out.subarray(i*length,(i+1)*length))
  const received=Array(requests)
  const expected=Buffer.alloc(out.length)
  const cases=["freshInstance","fixed","fresh"]
  const active={}
  if(options.replay)assert.deepEqual(Object.keys(factories),names,
    "supply the matching C++ images with --cpp to replay a C++ comparison")
  if(!verify || options.replay)for(const key of names)active[key]=factories[key]()
  const result={}
  for(const kind of cases) {
    const cold=kind==="freshInstance"
    const count=cold ? 1 : requests
    const samples=[]
    const hashIn=createHash("sha256"),hashOut=createHash("sha256")
    const reference=verify ? record.cases[kind] : null
    if(verify)assert.equal(reference.samples_ns.length,rounds)
    for(let r=-2;r<rounds;r++) {
      for(let k=0;k<count;k++) {
        const batch=inputs[k]
        if(kind==="fixed")known.copy(batch)
        else for(let i=0;i<256;i++)batch[i]=randomByte()
        if(r>=0)hashIn.update(batch)
        for(let i=0;i<256;i++)outputs[batch[i]].copy(expected,k*length+i*width)
      }
      const want=expected.subarray(0,count*length)
      if(r>=0)hashOut.update(want)
      const row={}
      const sequence=order(names,r+2)
      if(verify && r>=0) {
        const previous=reference.samples_ns[r]
        assert.deepEqual(Object.keys(previous),sequence)
        for(const name of sequence)assert(Number.isSafeInteger(previous[name]) && previous[name]>0)
        samples.push(previous)
      }
      // Recreate the same instances and inputs, including both warmups.
      // A replay verifies actual output without replacing measured times.
      if(verify && !options.replay)continue
      for(const name of sequence) {
        out.fill(255)
        const t=verify ? 0n : now()
        const run=cold ? factories[name]() : active[name]
        for(let k=0;k<count;k++)received[k]=run(inputs[k],buffers[k])
        if(!verify)row[name]=Number(now()-t)
        for(let k=0;k<count;k++){
          if(received[k]!==buffers[k])buffers[k].set(received[k])
        }
        assert(out.subarray(0,want.length).equals(want),name+" output mismatch")
      }
      if(!verify && r>=0)samples.push(row)
    }
    const ns=Object.fromEntries(names.map(name=>[name,distribution(samples.map(row=>row[name]/count))]))
    const current={count,ns,input_sha256:hashIn.digest("hex"),output_sha256:hashOut.digest("hex"),samples_ns:samples}
    if(verify)assert.deepEqual(reference,current)
    result[kind]=current
  }
  return result
}

for(const [index,chart] of charts.entries()) {
  const report=comparison?.[index]
  const lines=chart.lines
  const source=execFileSync("python3",["-IB","-c",
    "import sys;sys.path.insert(0,'benchmarks');import native_scale as n;sys.stdout.buffer.write(n.generate('Jalium',"+lines+"))"],{maxBuffer:1<<25})
  assert.equal(hash(source),chart.source_sha256)
  const image=await build(source)
  const outputs=execFileSync("python3",["-IB","-c",
    "import sys;sys.path.insert(0,'benchmarks');import native_scale as n;sys.stdout.buffer.write(n.oracle("+lines+",range(256)))"])
    .toString().trimEnd().split("\n").map(s=>Buffer.from(s+"\n"))
  const meta={lines,source:hash(source),compiler:hash(readFileSync("bin/jalc")),
    wasm:hash(image),bytes:image.length,host:hash(readFileSync("web/bytes.mjs"))}
  const factories={jalium:prepare(image),scalar:scalar(image,false),buffered:scalar(image,true)}
  const cpp=controls ? {source:controls.source,compiler:controls.compiler,builds:{}} : null
  if(controls) {
    assert.equal(cpp.source,cppSource)
    for(const key of rivals){
      const {wasm,...build}=controls.images[lines][key]
      const code=Buffer.from(wasm,"base64")
      assert.equal(hash(code),build.sha256)
      assert.equal(code.length,build.bytes)
      factories[key]=prepare(code)
      cpp.builds[key]=build
    }
  }
  const record=report ?? {...meta,node:process.version,arch:process.arch,platform:process.platform,
    seed:randomBytes(4).readUInt32LE()||1,rounds:Number(options.rounds),requests:Number(options.requests),
    names:Object.keys(factories),cpp}
  if(report) {
    for(const [key,value] of Object.entries(meta))assert.equal(report[key],value,key)
    assert.deepEqual(report.names,report.cpp ? programs.concat(rivals) : programs)
    if(controls)assert.deepEqual(report.cpp,cpp)
    if(report.cpp) {
      assert.equal(report.cpp.source,cppSource)
      assert.deepEqual(Object.keys(report.cpp.builds),rivals)
      for(const build of Object.values(report.cpp.builds)){
        assert.match(build.sha256,/^[0-9a-f]{64}$/)
        assert(Number.isInteger(build.bytes)&&build.bytes>0)
        assert(build.flags.includes("-O3")&&build.flags.includes("-DLINES="+lines))
      }
    }
  }
  const cases=measure(chart,outputs,record,factories,!!report)
  if(options.summary)console.log(JSON.stringify({lines,bytes:image.length,
    ns:Object.fromEntries(Object.entries(cases).map(([k,v])=>[k,v.ns]))}))
  else if(report)console.log("ok",lines,"WebAssembly inputs, build, timings and statistics",
    options.replay ? "with all execution results replayed" : "with reference outputs")
  else console.log(JSON.stringify({...record,cases}))
}
