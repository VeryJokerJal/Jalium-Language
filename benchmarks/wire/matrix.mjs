// Read a single application and its records from the parent. The
// host compiler must agree with the native build before execution.
import {readFileSync,readdirSync} from "node:fs"
import {strict as assert} from "node:assert"
import {openCompiler} from "../../web/compiler.mjs"
import {machine} from "../../tests/isa/host.mjs"

const [target,mode]=process.argv.slice(2)
const data=readFileSync(0)
let cursor=0
function part(){
  const n=data.readUInt32LE(cursor)
  cursor+=4
  const b=data.subarray(cursor,cursor+n)
  cursor+=n
  assert.equal(b.length,n)
  return b
}
const unit=part(),image=part(),input=part(),expected=part()
assert.equal(cursor,data.length)
const compile=await openCompiler(readFileSync(new URL("../../bin/jalc.wasm",import.meta.url)))
const result=Buffer.from(compile(unit,target,{release:mode==="release"}))
assert(result.equals(image),target+" compiler hosts disagree")
// Observe the direct linker only in a disposable compiler in memory.
// Removing the shortcut must reproduce every output byte. A second
// root, a displaced input and an unused owner must all take the
// normal path, even after a successful proof with this compiler.
async function verifyLink(){
  const dir=new URL("../../compiler/self/",import.meta.url)
  const self=readdirSync(dir).filter(n=>n.endsWith(".jal")).sort()
    .map(n=>readFileSync(new URL(n,dir),"utf8")).join("")
  const hook="    releaseByteImage() != 0 => 0;"
  assert.equal(self.split(hook).length,2)
  const build=s=>openCompiler(compile(s,"wasm32"))
  const normal=await build(self.replace(hook,""))
  const observe=await build(self.replace(hook,
    "    releaseByteImage() != 0 => { write 1; 0; } write 0;"))
  const text=unit.toString()
  const call="print Stage20.p46(7)?;"
  const cases=[
    [text,1],
    [text.replace(call,call+" print Stage20.p46(23)?;"),1],
    [text.replace(call,call+" print Stage20.p45(23)?;"),0],
    [text.replace("+% wire[100];","+% wire[101];"),0],
    ["buffer unused[723]; "+text,0]
  ]
  assert.equal(new Set(cases.map(([s])=>s)).size,cases.length)
  for(const [source,expect] of cases){
    const actual=Buffer.from(observe(source,target,{release:true}))
    const before=Buffer.from(normal(source,target,{release:true}))
    assert.equal(actual[0],expect,target+" linker decision")
    assert(actual.subarray(1).equals(before),target+" direct link changed image")
    if(source===text)assert(before.equals(image),target+" ordinary link differs")
  }
  return cases.length
}
const linkChecks=mode==="release"?await verifyLink():0
if(target==="wasm32"||target==="macos-system"){
  const body=target==="wasm32"?image:Buffer.from(image.toString().match(/AGFzb[A-Za-z0-9+/=]+/)[0],"base64")
  let cursor=0
  const out=[],env={read:()=>input[cursor++]??256,write:v=>out.push(v&255)}
  const app=new WebAssembly.Instance(new WebAssembly.Module(body),{env})
  assert.equal(app.exports.main(),7)
  assert.deepEqual(Buffer.from(out),expected)
  console.log(JSON.stringify({linkChecks,engine:"WebAssembly",module_bytes:body.length}))
}else{
  const run=machine(target,image)
  const r=run(input,{chunk:2281,maxSteps:100000000,profile:true})
  assert.equal(r.status,7)
  assert.deepEqual(r.stdout,expected)
  console.log(JSON.stringify({linkChecks,engine:"ISA",steps:r.steps,...r.profile}))
}
