// Release check. Run each cross-built compiler on the six-module application.
// The OS and CPU are simulated, including short transfers of the package.
import {strict as assert} from "node:assert"
import {readFileSync as read} from "node:fs"
import {fileURLToPath} from "node:url"
import {joinSources, openCompiler, projectPaths, standardHeader, targets} from "../web/compiler.mjs"
import {systemObserver} from "./isa/system.mjs"
import {machine} from "./isa/host.mjs"

process.chdir(fileURLToPath(new URL("../",import.meta.url)))
const stdlib=read("stdlib/Std.jalpkg")
const manifest=read("examples/orders/standard.jalproj")
const source=joinSources(projectPaths(manifest).map(path=>read("examples/orders/"+path)))
const fileName=joinSources(["path/main.jal","path/imports.jal"].map(path=>read("examples/standard/"+path)))
const build=await openCompiler(read("bin/jalc.wasm"))
const header=standardHeader(stdlib)
const group=Buffer.from('use Std;use Std.Math.*;main={v=Convert.parseU32("42")?;do Console.writeU32(max(7,v));0;}')
const bad='use Std.Math;\nmain=Math.unknown(3);'
let diagnostic
assert.throws(()=>build(bad,"check",{stdlib}),error=>{
  diagnostic=error.message
  return error instanceof SyntaxError && /line 2/.test(diagnostic)
})
for (const [target,tag] of Object.entries(targets)) {
  if (!/-(x64|arm64)$/.test(target)) continue
  const compiler=read("bin/hosts/"+target+"/jalc"+(target.startsWith("windows")?".exe":""))
  const translate=machine(target,compiler)
  for (const release of [false,true]) {
    const packet=Buffer.concat([header,Buffer.from((release?"R":"")+tag),source])
    const compiled=translate(packet,{chunk:4093})
    assert.equal(compiled.status,0,target)
    assert(compiled.stdout.equals(build(source,target,{stdlib,release})),target+" image differs")
    const run=machine(target,compiled.stdout)(Buffer.from("+,1,4\r\n+,2,x\n-,1\n?"),{chunk:1})
    assert.equal(run.status,0,target)
    assert.equal(run.stdout.toString(),"201,6,4\n400,6,4\n204,10,0\n200,10,0\n",target)
  }
  const app=translate(Buffer.concat([header,Buffer.from("R"+tag),fileName]),{chunk:4093})
  assert.equal(app.status,0,target)
  assert(app.stdout.equals(build(fileName,target,{stdlib,release:true})))
  const name=machine(target,app.stdout)(Buffer.alloc(0),{chunk:1})
  assert.equal(name.status,0)
  assert.equal(name.stdout.toString(),"说明.txt\n")
  const sys=read("tests/system.jal")
  const image=translate(Buffer.concat([header,Buffer.from("R"+tag),sys]),{chunk:4093})
  assert.equal(image.status,0,target)
  assert(image.stdout.equals(build(sys,target,{stdlib,release:true})))
  const result=machine(target,image.stdout)(undefined,systemObserver("例.txt",Buffer.from("test")))
  assert.equal(result.status,0,target)
  assert.equal(result.stdout.toString(),"test")
  const grouped=translate(Buffer.concat([header,Buffer.from("R"+tag),group]),{chunk:4093})
  assert.equal(grouped.status,0,target)
  assert(grouped.stdout.equals(build(group,target,{stdlib,release:true})))
  const output=machine(target,grouped.stdout)(Buffer.alloc(0),{chunk:1})
  assert.equal(output.status,0,target)
  assert.equal(output.stdout.toString(),"42")
  const error=translate(Buffer.concat([header,Buffer.from("?"+bad)]))
  assert.equal(error.status,65)
  assert.equal(error.stdout.toString().trim(),diagnostic)
  console.log("ok ",target,"simulated compiler, Std package, development and release orders, Std.IO.Path, system ABI, diagnostic")
}
