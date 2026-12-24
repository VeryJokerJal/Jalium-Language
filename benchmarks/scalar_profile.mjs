// Rebuild the precise scale workloads for every native ISA. These are
// instruction counts in the project simulator, never elapsed times.
// From the repository root run node benchmarks/scalar_profile.mjs
// to use this release's community samples. For a historical run, supply
// a matching pair of compiler path and native_scale.py JSONL sample path.
// --stress checks two non-periodic alternatives at each size.
// --layouts replays the same arithmetic with fewer or no function calls.
// --imports compares unchanged workloads with unused Std declarations.
import { strict as assert } from "node:assert"
import { execFile, execFileSync } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { machine } from "../tests/isa/host.mjs"
import { openCompiler, standardHeader, targets } from "../web/compiler.mjs"

// Stream the large request while draining stdout. A synchronous child
// with a multi-megabyte input can stall on the macOS pipe handoff.
function buildImage(path,input) {
  return new Promise((resolve,reject)=>{
    const child=execFile(path,[],{encoding:"buffer",maxBuffer:32<<20,timeout:60000},
      (error,bytes)=>error?reject(error):resolve(bytes))
    child.stdin.on("error",reject)
    child.stdin.end(input)
  })
}

const digest = data => createHash("sha256").update(data).digest("hex")
const option = process.argv[2]
const compiler = option && !option.startsWith("--") ? option : "bin/jalc"

if (option === "--stress") await stress()
else if (option?.startsWith("--") && !["--imports","--layouts"].includes(option)) throw Error("Unknown option "+option)
else {
  const records = process.argv[3]
    ? readFileSync(process.argv[3],"utf8").trim().split("\n").map(row => JSON.parse(row))
    : JSON.parse(gunzipSync(readFileSync("benchmarks/community/samples.json.gz")).toString("utf8")).scale
  const samples = records.filter(row => row.language === "Jalium")
  assert.deepEqual(samples.map(x=>x.lines),[100000,1000000])
  for(const sample of samples) {
    const {lines, input_hex, output_sha256, source_sha256, binary_sha256} = sample
    const source = execFileSync("python3",["-IB","-c",
      'import sys;sys.path.insert(0,"benchmarks");from native_scale import generate;sys.stdout.buffer.write(generate("Jalium",int(sys.argv[1])))',
      String(lines)],{maxBuffer:32<<20})
    assert.equal(digest(source),source_sha256)
    if (option === "--imports") {
      await checkImports(lines,source)
      continue
    }
    const data = Buffer.from(input_hex,"hex")
    assert.equal(data.length,256)
    assert.equal(new Set(data).size,256)
    if (option === "--layouts") {
      await checkLayouts(sample,source,data)
      continue
    }
    for (const [name,tag] of Object.entries(targets)) {
      if (!/-(arm64|x64)$/.test(name)) continue
      const image = await buildImage(compiler,Buffer.concat([Buffer.from("R"+tag),source]))
      const sha256 = digest(image)
      if (name === "linux-arm64") {
        assert.equal(sha256, binary_sha256, "Linux ARM64 program differs from the selected scale sample")
        assert.equal(image.length, sample.binary_bytes)
      }
      const run = machine(name,image)
      const {status, stdout, stderr, steps, transfers, profile} = run(data,{profile:true})
      assert.equal(status,0)
      assert.equal(stderr.length,0)
      assert.equal(digest(stdout),output_sha256)
      const {peak, regMoves, immMoves, memMoves, calls} = profile
      console.log(JSON.stringify({lines, target:name, bytes:image.length, sha256, steps, transfers,
        stack:peak, regMoves, immMoves, memMoves, calls}))
    }
  }
}

// Change the number, positions and sizes of the masks, the leaf widths,
// the binding names and how each result is assigned. The 1M scoped case
// includes leaves reduced to a checked add between ordinary calls. Do
// each operation on 256 words here, without the compiler's shortcuts.
function variedSource(n, direct) {
  let seed = 76153+n+(direct ? 8053 : 1777)
  const next = () => { seed^=seed<<13; seed^=seed>>>17; seed^=seed<<5; return seed>>>0 }
  const local = direct ? "nextValue" : "slot"
  const param = direct ? "origin" : "prev"
  const groups = Math.floor((n-3)/(direct ? 291 : 229))
  const lines = [direct ? "use Std;" : "cut = 255;"], calls = []
  const model = Uint32Array.from({length:256},(_,i)=>i)
  const total = n-3*groups-3
  let upper=255, masks=0
  for(let j=0;j<groups;j++) {
    const name=(direct?"apply":"stage")+j
    lines.push(name+"("+param+")"+(direct?" pure":"")+"={"+local+":="+param+";")
    const count = Math.floor(total/groups)+Number(j<total%groups)
    for(let k=0;k<count;k++) {
      const xor=next()%29===0, v=xor ? next()&1023 : next()%1951+1
      upper+=v
      lines.push(local+"->"+local+(xor?"^":"+")+v+";")
      if(xor) {
        ++masks
        for(let i=0;i<256;i++) model[i]^=v
      } else {
        for(let i=0;i<256;i++) model[i]+=v
      }
    }
    lines.push(local+";}")
    calls.push(direct ? "res->"+name+"(res);" : "when true{step="+name+"(res);res->step;}")
  }
  assert(upper<=0xffffffff)
  lines.push("main [key=read]={"+(direct?"key>=256":"key>cut")+"=>0;res:=key;")
  lines.push(...calls,"print res;next read;}")
  assert.equal(lines.length,n)
  return {source:Buffer.from(lines.join("\n")+"\n"),model,groups,masks}
}

async function stress() {
  const wasm = await openCompiler(readFileSync("bin/jalc.wasm"))
  for(const lines of [100000,1000000]) for(const direct of [false,true]) {
    const {source,model,groups,masks} = variedSource(lines,direct)
    const stdlib=direct ? readFileSync("stdlib/Std.jalpkg") : undefined
    const header=direct ? standardHeader(stdlib) : Buffer.alloc(0)
    const images=[]
    for(const release of [false,true]) for(const [target,tag] of Object.entries(targets)) {
      if(target!=="wasm32" && !/-(arm64|x64)$/.test(target)) continue
      const cmd=Buffer.from((release?"R":"")+tag)
      const bytes=await buildImage(compiler,Buffer.concat([header,cmd,source]))
      assert(bytes.equals(wasm(source,target,{release,stdlib})),target+" compiler mismatch")
      images.push({target,release,bytes})
    }
    const inputs=[Buffer.from(Array.from({length:256},(_,i)=>(i*117+173)&255)),randomBytes(256)]
    const results=[]
    for(const {target,release,bytes} of images) {
      const host=target==="wasm32" ? undefined : machine(target,bytes)
      const steps=[]
      for(const input of inputs) {
        const expected=Buffer.from(Array.from(input,b=>model[b]+"\n").join(""))
        if(host) {
          const batch=host(input,{maxSteps:4096})
          assert.equal(batch.status,0)
          assert.equal(batch.transfers,3)
          assert(batch.steps<=1400)
          assert(batch.stdout.equals(expected),target+" "+input.toString("hex"))
          steps.push(batch.steps)
        } else {
          let pos=0
          const output=[]
          const app=new WebAssembly.Instance(new WebAssembly.Module(bytes),{env:{
            read:()=>input[pos++]??256,write:v=>output.push(v&255)
          }})
          assert.equal(app.exports.main(),0)
          assert.equal(pos,257)
          assert(Buffer.from(output).equals(expected),target+" "+input.toString("hex"))
          assert(bytes.length<2048)
        }
      }
      results.push({target,release,bytes:bytes.length,steps})
    }
    console.log(JSON.stringify({lines,direct,groups,masks,sha256:digest(source),results}))
  }
}

// Compare bytes directly so library resource declarations cannot quietly
// disable the optimization while leaving all numeric results correct.
async function checkImports(lines,source) {
  const header=standardHeader(readFileSync("stdlib/Std.jalpkg"))
  const index=JSON.parse(readFileSync("stdlib/Std.index.json","utf8"))
  const names=lines===100000 ?
    ["Std","Std.*","Std.IO","Std.Math.*","Std.Math.max",...Object.keys(index.modules)] :
    ["Std","Std.Math","Std.Net.Http","Std.IO.Console"]
  const [head,main]=source.toString("utf8").split("main [v = read]")
  const body=main.split("y := v;")[1].split("next read;")[0]
  const range="read into sample[0..336]"
  const buffered=Buffer.from("buffer sample[377];"+head+"main [n="+range+
    "]={n==0=>0;each i<n{y:=sample[i];"+body+"}next "+range+";}")
  let builds=0
  for(const src of [source,buffered]) for(const [target,tag] of Object.entries(targets)) {
    if(target!=="wasm32" && !/-(arm64|x64)$/.test(target)) continue
    for(const mode of ["","R"]) {
      const cmd=Buffer.from(mode+tag)
      const bare=await buildImage(compiler,Buffer.concat([cmd,src]))
      ++builds
      for(const name of names) {
        const image=await buildImage(compiler,Buffer.concat([header,cmd,Buffer.from("use "+name+";"),src]))
        assert(bare.equals(image),[lines,name,src===source?"scalar":"range",mode+tag].join(" "))
        ++builds
      }
    }
  }
  console.log(JSON.stringify({lines,builds,imports:names.length}))
}

// Reuse the exact operations from native_scale.py. Group boundaries
// and source line counts may change. All arithmetic stays in order.
async function checkLayouts(sample,source,input) {
  const bodies=source.toString().split(/^f\d+\(a\) = \{ x := a;\n|^x; \}\n/gm)
    .filter(s=>s.startsWith("x ->"))
  assert.equal(bodies.length,sample.lines/250)
  const updates=bodies.reduce((n,body)=>n+body.split("\n").length-1,0)
  assert.equal(updates,sample.lines-3*bodies.length-3)
  const prefix="main [b=read]={b==256=>0;"
  function regroup(groups,form) {
    const funcs=[], calls=[]
    for(let i=0;i<groups;i++){
      const at=k=>Math.floor(k*bodies.length/groups)
      funcs.push("part"+i+"(a) pure={x:=a;\n"+bodies.slice(at(i),at(i+1)).join("")+"x;}\n")
      calls.push(form==="guard" ? "when true{z=part"+i+"(x);x->z;}" : "x->part"+i+"(x);")
    }
    const result=form==="expression" ? "print part0(b);" :
      "x:=b;\n"+(groups?calls.join("\n"):bodies.join(""))+"print x;"
    return Buffer.from(funcs.join("")+prefix+result+"next read;}")
  }
  const references=new Map()
  const cases=[[bodies.length,"original"],[0,"inline"],[1,"direct"],[1,"expression"],
    [8,"direct"],[16,"guard"],[32,"direct"]]
  let builds=0
  for(const [groups,form] of cases) {
    const program=form==="original"?source:regroup(groups,form)
    for(const [target,tag] of Object.entries(targets)) {
      if(target!=="wasm32" && !/-(arm64|x64)$/.test(target))continue
      for(const mode of ["","R"]) {
        const cmd=mode+tag
        const image=await buildImage(compiler,Buffer.concat([Buffer.from(cmd),program]))
        const label=[sample.lines,groups,form,cmd].join(" ")
        if(form==="original")references.set(cmd,image)
        const reference=references.get(cmd)
        if(target==="wasm32") {
          // Wasm can retain different local declarations and block marks.
          assert(image.length<2048 && image.length<=reference.length+16,label)
          let i=0
          const output=[]
          const app=new WebAssembly.Instance(new WebAssembly.Module(image),{env:{
            read:()=>input[i++]??256,write:v=>output.push(v&255)
          }})
          assert.equal(app.exports.main(),0,label)
          assert.equal(i,input.length+1,label)
          assert.equal(digest(Buffer.from(output)),sample.output_sha256,label)
        }else {
          assert(image.equals(reference),label+" changed native output")
          const run=machine(target,image)(input,{maxSteps:1400})
          assert.equal(run.status,0,label)
          assert.equal(run.transfers,3,label)
          assert.equal(digest(run.stdout),sample.output_sha256,label)
        }
        ++builds
      }
    }
  }
  console.log(JSON.stringify({lines:sample.lines,updates,cases,builds}))
}
