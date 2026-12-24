// Same 1000 modules, 100000 lines and expected image for every split.
// Run after bootstrap/self. Pass --types after the run count to change
// the layout of a record read by all 1000 modules instead of a local body.
import {strict as assert} from "node:assert"
import {createHash} from "node:crypto"
import {existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync} from "node:fs"
import {cpus, release, tmpdir} from "node:os"
import {join} from "node:path"
import {fileURLToPath} from "node:url"
import {projectSource} from "../web/compiler.mjs"
import {openNativeSession} from "./native-session.mjs"
import {runImage} from "./pipe.mjs"

process.chdir(fileURLToPath(new URL("..",import.meta.url)))
const runs = Number(process.argv[2] ?? 21)
if (!Number.isInteger(runs) || runs < 1 || runs > 1000) throw Error("Expected 1..1000 iterations")
const types = process.argv[3] === "--types"
if (process.argv.length > (types ? 4 : 3)) throw Error("Usage: node tools/measure-projects.mjs [runs] [--types]")
const target = "wasm32", windows = process.platform === "win32"
const binary = "bin/jalc"+(windows?".exe":"")
const sha = bytes => createHash("sha256").update(bytes).digest("hex")
const samples = values => {
  const sorted = [...values].sort((a,b)=>a-b)
  const percentile = p => +sorted[Math.ceil(sorted.length*p)-1].toFixed(3)
  return {median:percentile(.5),p95:percentile(.95),max:percentile(1),ms:values}
}
async function invoke(cmd, args, input) {
  const r = await runImage(cmd,args,input,{maxBuffer:32*1024*1024,timeout:60000})
  if (r.status !== 0) throw Error(String(r.stderr)+String(r.stdout.subarray(0,200)))
  return r.stdout
}
async function measured(fn, times, i) {
  const start = process.hrtime.bigint()
  const result = await fn()
  if (i >= 0) times.push(Number(process.hrtime.bigint()-start)/1e6)
  return result
}
let expected = 7
const modules = Array.from({length:1000},(_,i)=>{
  const lines = ["module Stage"+i+" {",i ? "use Stage"+(i-1)+" as Prior;" : "// input",
    "run(x) = {",i ? "v := Prior.run(x);" : "v := x;"]
  if (types) {
    lines[1] = i ? lines[1]+" use Stage0.Pair;" : "record Pair(left,right);"
    lines[2] = "run(p:Pair) = {"
    lines[3] = i ? "v := Prior.run(p) +% p.left;" : "v := p.left;"
    if (i) expected=(expected+7)>>>0
  }
  while (lines.length < (i===999 ? 96 : 97)) {
    const j = i * 97 + lines.length
    const mask = 100 + (j*43)%151, amount = 100 + (j*73)%151
    expected = ((expected ^ mask) + amount) >>> 0
    lines.push("v -> (v ^ "+mask+") +% "+amount+";")
  }
  lines.push("v;","}","}")
  if (i===999) lines.push(types?"main=Stage999.run(Stage0.Pair(7,13));":"main=Stage999.run(7);")
  return lines.join("\n")
})
const single = modules.join("\n")
assert.equal(single.split("\n").length,100000)
const full = text => invoke(binary,[],Buffer.from("b"+text))
const reference = await full(single)
const run = bytes => new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports.main() >>> 0
assert.equal(run(reference),expected)
console.log(JSON.stringify({host:[process.platform,release(),process.arch,cpus()[0].model],
  node:process.version,compiler:sha(readFileSync(binary)),target,release:false,runs,warmups:2,
  cli:sha(readFileSync(windows?"jal.ps1":"jal")),
  reader:!windows && existsSync("bin/jal-input") ? sha(readFileSync("bin/jal-input")) : null,
  compilerInput:"fresh jalc process, buffered stdin, stdout in memory",
  cliInput:"fresh jal build directory, --target wasm32 -o NEW_FILE",
  editInput:types ? "persistent native jalc, editFile, swap Stage0.Pair fields used by all 1000 modules, full response"
    : "persistent native jalc, editFile, replace 3 digits in Stage499, full response",
  resizeInput:types ? undefined : "same session, alternate ^ and +% in Stage499, full response",
  source:sha(single),bytes:single.length,lines:100000,modules:1000,image:sha(reference),
  imageBytes:reference.length,expected,cache:"OS caches not purged"}))
const stage = types ? 0 : 499
const marker = types ? modules[0].indexOf("left,right") : modules[stage].indexOf("^ ") + 2
const original = types ? "left,right" : modules[stage].slice(marker,marker+3)
const modified = types ? "right,left" : original === "137" ? "138" : "137"
const other = modules.slice()
other[stage] = other[stage].slice(0,marker)+modified+other[stage].slice(marker+original.length)
const changed = await full(other.join("\n"))
assert.notEqual(run(changed),expected)
let resized
if (!types) {
  other[stage] = modules[stage].replace("^ ", "+% ")
  resized = await full(other.join("\n"))
  assert.notEqual(run(resized),expected)
}
for (const count of [1,10,100,1000]) {
  const width=1000/count, files=[]
  for (let k=count-1;k>=0;k--) {
    files.push({path:"f"+String(count-1-k).padStart(4,"0")+".jal",
      source:modules.slice(k*width,k*width+width).join("\n")})
  }
  const part = projectSource(files)
  const request = Buffer.concat([part.header,Buffer.from("b"),part.bytes])
  const folder = mkdtempSync(join(tmpdir(),"jal-projects-"))
  const session = openNativeSession(target)
  const times=[], cli=[], edits=[], resize=[], reuse=[], modes={}
  try {
    for (const f of files) writeFileSync(join(folder,f.path),f.source)
    const out=join(folder,"program.wasm")
    const cmd = windows ? ["powershell.exe","-NoProfile","-File","jal.ps1","build",folder,"-Target",target,"-o",out]
      : ["./jal","build",folder,"--target",target,"-o",out]
    for (let i=-2;i<runs;i++) {
      const bytes = await measured(()=>invoke(binary,[],request),times,i)
      assert.ok(bytes.equals(reference),"compiler output differs")
      await measured(()=>invoke(cmd[0],cmd.slice(1)),cli,i)
      assert.ok(readFileSync(out).equals(reference),"CLI output differs")
      unlinkSync(out)
    }
    const initial=await session.compile(files)
    assert.ok(reference.equals(initial.bytes))
    const file=files[count-1-Math.floor(stage/width)]
    const offset=file.source.indexOf("module Stage"+stage+" {")+marker
    assert.equal(file.source.slice(offset,offset+original.length),original)
    async function alternate(at, old, replacement, expectedImage, samples) {
      for (let i=-2;i<runs;i++) {
        const change=(i&1)===0
        const start=process.hrtime.bigint()
        const result=await session.editFile(file.path,at,change?old.length:replacement.length,change?replacement:old)
        if(i>=0) {
          samples.push(Number(process.hrtime.bigint()-start)/1e6)
          reuse.push(result.reused)
          modes[result.backend]=(modes[result.backend]??0)+1
        }
        assert.ok((change?expectedImage:reference).equals(result.bytes),"incremental output differs")
      }
      if (runs&1) assert.ok(reference.equals((await session.editFile(file.path,at,replacement.length,old)).bytes))
    }
    await alternate(offset,original,modified,changed,edits)
    if (!types) await alternate(offset-2,"^","+%",resized,resize)
    console.log(JSON.stringify({files:count,compiler:samples(times),cli:samples(cli),edit:samples(edits),
      resize:types ? undefined : samples(resize),functions:initial.functions,minReused:Math.min(...reuse),modes}))
  } finally {
    await session.close()
    rmSync(folder,{recursive:true,force:true})
  }
}
