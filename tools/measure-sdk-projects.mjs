// Developer-only measurement harness. Each SDK process gets an empty tool path.
import assert from "node:assert/strict"
import {spawnSync} from "node:child_process"
import {createHash} from "node:crypto"
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs"
import {cpus, release, tmpdir} from "node:os"
import {join, resolve} from "node:path"
import {fileURLToPath} from "node:url"

const repo=fileURLToPath(new URL("..",import.meta.url))
const host=({darwin:"macos",linux:"linux",win32:"windows"})[process.platform]+"-"+process.arch
const suffix=process.platform==="win32"?".exe":""
const kit=resolve(process.argv[2]??join(repo,"bin/sdk",host))
const cli=join(kit,"bin/jal"+suffix)
const work=mkdtempSync(join(tmpdir(),"jal-sdk-bench-"))
const args=["build","Orders.jalwork"]
const env={...process.env,PATH:join(work,"no-tools"),JALIUM_SDK_STATE:join(work,"state")}
const sha=file=>createHash("sha256").update(readFileSync(file)).digest("hex")
const entry=join(work,"standard/entry.jal"), shared=join(work,"10-orders.jal")
const app=name=>join(work,"bin",host,"debug",name+suffix)
const samples={unchanged:[],entry:[],shared:[]}
const builds={unchanged:[],entry:["Console"],shared:["Console","Inventory"]}
const runs=21, warmup=2
function build(mode,round) {
  const start=process.hrtime.bigint()
  const r=spawnSync(cli,args,{cwd:work,env,encoding:"utf8",timeout:30000})
  const elapsed=Number(process.hrtime.bigint()-start)/1e6
  assert.equal(r.status,0,r.stderr)
  const log=r.stderr.replaceAll("\\","/")
  assert.deepEqual([...log.matchAll(/^built (\w+)\.jalproj/gm)].map(m=>m[1]),builds[mode],log)
  assert.equal(log.includes("checked library Orders.jalproj"),mode==="shared",log)
  if(round>=0) samples[mode].push(+elapsed.toFixed(3))
}
function summary(ms) {
  const sorted=ms.toSorted((a,b)=>a-b)
  return {median:sorted[Math.ceil(.5*runs)-1],p95:sorted[Math.ceil(.95*runs)-1],ms}
}
try {
  for(const f of ["standard","tcp","tests","00-stock.jal","10-orders.jal",
                  "Orders.jalproj","Console.jalproj","Inventory.jalproj","Orders.jalwork"])
    cpSync(join(repo,"examples/orders",f),join(work,f),{recursive:true})
  const initial=readFileSync(entry,"utf8"), source=readFileSync(shared,"utf8")
  const main=initial.replace("Stock(10, 0)","Stock(11, 0)")
  const altered=source.replaceAll("201;","202;")
  assert.notEqual(main,initial)
  assert.notEqual(altered,source)
  build("shared",-1)
  for(let i=0;i<warmup+runs;i++){
    const round=i-warmup
    build("unchanged",round)
    const before=sha(app("Inventory"))
    writeFileSync(entry,i%2?initial:main)
    build("entry",round)
    assert.equal(sha(app("Inventory")),before)
    writeFileSync(shared,i%2?source:altered)
    build("shared",round)
    assert.notEqual(sha(app("Inventory")),before)
    const result=spawnSync(app("Console"),[],{cwd:work,env,input:"+,1,3\n",encoding:"utf8",timeout:5000})
    assert.equal(result.status,0)
    assert.equal(result.stdout.trim(),i%2?"201,7,3":"202,8,3")
  }
  console.log(JSON.stringify({
    version:spawnSync(cli,["--version"],{encoding:"utf8"}).stdout.trim(),host,kernel:release(),
    cpu:cpus()[0].model,harness:process.version,cliSha256:sha(cli),
    compilerSha256:sha(join(kit,"bin/jalc"+suffix)),stdlibSha256:sha(join(kit,"stdlib/Std.jalpkg")),
    args,fixture:"examples/orders",warmup,runs,
    scope:"Whole CLI process per invocation including discovery, validation, cache and output writes. Warm OS cache, managed debug outputs, no resident compiler. Edits and checks outside timer.",
    checkedApplicationBuilds:builds,
    timingMs:Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,summary(v)]))
  },null,2))
} finally {
  rmSync(work,{force:true,recursive:true})
}
