import assert from "node:assert/strict"
import {readFileSync as read, mkdtempSync,rmSync} from "node:fs"
import {tmpdir} from "node:os"
import {join,resolve} from "node:path"
import {createHash} from "node:crypto"
import {execFileSync} from "node:child_process"
import {task,boundedImage} from "../sdk/preview/worker.mjs"
const [html,cli]=process.argv.slice(2)
const assets=Object.fromEntries([...read(html,"utf8").matchAll(/^(compiler|stdlib|packages|reader):"([^"]+)",$/gm)]
  .map(m=>[m[1],m[2]]))
assert.equal(Object.keys(assets).length,4)
const check=async(files,expected,project="App.jalproj")=>{
  const events=[]
  await task({snapshot:{files,project},action:"run"},assets,e=>events.push(e))
  const event=events.at(-1)
  if (expected instanceof RegExp) {
    assert.equal(event.type,"error")
    assert.match(event.message,expected)
  } else {
    assert.equal(event.type,"done",event.message)
    assert.equal(event.status,0)
    assert.equal(event.output,expected+"\n")
  }
}
const basic={"App.jalproj":"project App { type = console; }","src/main.jal":"main = { print 42; 0; }"}
await check({...basic,"src/Inner/Other.jalproj":"main.jal","src/Inner/main.jal":"invalid"},42)
await check({...basic,"App.jalproj":"project App {\n  type = ; }"},/App.jalproj:2:/)
await check({...basic,"App.jalproj":'project A {type = console; source "../a.jal";}'},/目录之外/)
await check({...basic,"../outside.jal":"main=1;"},/路径无效|目录之外/)
await check({...basic,"src/Main.jal":"main=1;"},/重复/)
await check({...basic,"src/main.jal":"\x1emain=1;"},/分隔符/)
await check({...basic,"src/main.jal":"main={ print unknown; 0; }"},/src\/main.jal:1:/)
const refs={
  "App/App.jalproj":'project App { type = console; reference "../Lib/Lib.jalproj"; }',
  "App/src/main.jal":"use Lib; main = { print Lib.answer(); 0; }",
  "Lib/Lib.jalproj":"project Lib { type = library; }",
  "Lib/src/api.jal":"module Lib { answer()=54; }"
}
await check(refs,54,"App/App.jalproj")
await check({...refs,"Lib/Lib.jalproj":'project Lib { type=library; reference "../App/App.jalproj"; }'},/循环/,"App/App.jalproj")
console.log("ok  nested project exclusion, diagnostics, paths, duplicate, framing, references and cycles")
function memory(pages) {
  return Uint8Array.of(0,97,115,109,1,0,0,0,5,4,1,0,128,pages/128)
}
assert.throws(()=>boundedImage(memory(1152)),/64 MiB/)
assert(WebAssembly.validate(boundedImage(memory(1024))))
assert.deepEqual([...boundedImage(memory(128)).slice(-2)],[128,8])
console.log("ok  linear memory maximum and rejection before instantiation")
const dir=mkdtempSync(join(tmpdir(),"jalium-preview-"))
try {
  const files={
    "Plot.jalproj":'project Plot { type=console; bind "Acme.*" = "private"; package "Acme.Charts" = "^1.0.0"; }',
    "src/main.jal":read("examples/packages/Plot/src/main.jal","utf8")
  }
  const pkg="packages/private/Acme.Charts-1.0.0.jalpkg"
  for (const kind of ["source","portable"]) {
    const path=join(dir,kind+".jalpkg")
    execFileSync(resolve(cli),["pack","examples/packages/Charts/Charts.jalproj","--id","Acme.Charts","--version","1.0.0","--kind",kind,"-o",path])
    const data=read(path)
    const hash=createHash("sha256").update(data).digest("hex")
    const lock="JALOCK 1\nAcme.Charts 1.0.0 "+hash+" private\n"
    const ok={...files,[pkg]:data.toString("base64"),"Plot.jal.lock":lock}
    await check(ok,42,"Plot.jalproj")
    await check(files,/锁定版本/,"Plot.jalproj")
    await check({...ok,"Plot.jal.lock":lock.replace("private","other")},/包源/,"Plot.jalproj")
    await check({...ok,"Plot.jal.lock":lock.replace(hash,"a".repeat(64))},/SHA-256/,"Plot.jalproj")
    await check({...ok,"Plot.jalproj":files["Plot.jalproj"].replace("^1.","^2.")},/锁定版本/,"Plot.jalproj")
    data[42]^=1
    await check({...ok,[pkg]:data.toString("base64")},/SHA-256/,"Plot.jalproj")
    console.log("ok  "+kind+" archives, frozen hash, range, prefix and corruption")
  }
} finally {rmSync(dir,{recursive:true,force:true})}
