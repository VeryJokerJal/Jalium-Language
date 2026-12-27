// Exercise the compiler's own Std envelope, including raw sessions in which
// the package itself changes without a full source replacement.
import {strict as assert} from "node:assert"
import {readFileSync as read} from "node:fs"
import {openCompiler, standardHeader, targets} from "../web/compiler.mjs"
import {wasmRunner} from "../web/wasm-transport.mjs"
import {packStandard,unpack} from "../tools/standard-package.mjs"

const bin=name=>read(new URL("../bin/"+name,import.meta.url))
const wasm=bin("jalc.wasm")
const self=await openCompiler(wasm)
const seed=await openCompiler(bin("j0.wasm"),bin("jalc.j0"))
const raw=wasmRunner(new WebAssembly.Module(wasm))
const ascii=s=>Buffer.from(s)
function pkg(size,value=41,marker="a") {
  return packStandard([
    ascii("module Padding {\n    // "+marker+"a".repeat(size-1)+"\n    unused() = 0;\n}\n"),
    ascii("module UI.Sample {\n    sample() noalloc = "+value+";\n}\n")
  ]).bytes
}
function run(bytes) {
  const app=new WebAssembly.Instance(new WebAssembly.Module(bytes),{env:{write:()=>assert.fail(),read:()=>256}})
  return app.exports.main()
}
function word(n) {const bytes=Buffer.alloc(4);bytes.writeUInt32LE(n);return bytes}
const code="use Std.UI.Sample;main=Sample.sample()+1;"
const small=pkg(1), large=pkg(1024*1024+3,42)
assert(large.length>1000000)
assert.deepEqual(packStandard(unpack(large)).bytes,large)
// Include the envelope and directory in the old limit, not just padding.
const oldCap=256*1024
const overhead=pkg(oldCap).length-oldCap
const edge=[-1,0,1].map(d=>pkg(oldCap+d-overhead))
// Switch between the isolated Std region and the expandable input
// window without changing offsets, memory ownership or session state.
const boundary=1024*1024
function sized(bytes){
  const extra=pkg(bytes).length-bytes
  // The decimal checksum can change width. Vary an inert comment byte
  // to hit every length on both sides of the storage boundary.
  for(let i=-1;i<=1;i++)for(const marker of "abcdef0123456789"){
    const candidate=pkg(bytes-extra+i,42,marker)
    if(candidate.length===bytes)return candidate
  }
  assert.fail("unable to construct boundary package")
}
const threshold=[-1,0,1].map(d=>sized(boundary+d))
assert.deepEqual(edge.map(p=>p.length),[oldCap-1,oldCap,oldCap+1])
for(const stdlib of [small,...edge,pkg(393216),...threshold,large]){
  for(const release of [false,true]){
    const image=self(code,"wasm32",{stdlib,release})
    assert.deepEqual(image,seed(code,"wasm32",{stdlib,release}))
    assert.equal(run(image),stdlib===large||threshold.includes(stdlib)?43:42)
  }
  const bad=Buffer.from(stdlib)
  bad[bad.length-9]^=1
  for (const compile of [self,seed]){
    assert.throws(()=>compile(code,"check",{stdlib:bad}),/damaged Std package/)
    assert.throws(()=>compile("use Std.UI.Sample;\nmain=Sample.missing();","check",{stdlib}),/line 2:/)
    assert.throws(()=>compile("use Std.UI.Sample;list q;grow()={q[]->Sample.sample();0;}main noalloc=grow();",
      "check",{stdlib}),/main -> grow -> q\[\] may allocate/)
  }
}
// Keep the query ranges relative to the UTF-8 application, including the
// cold second parse used to see declarations after the active function.
const header=standardHeader(large)
const source="// 窗口\nuse Std.UI.Sample;main=Sample.sa;later(x)=x;"
const bytes=ascii(source), at=bytes.indexOf("sa;")
const query=raw.run([header,ascii("Q"),word(at),word(at+2),word(bytes.indexOf("Sample.sa")),
  word(bytes.indexOf("later")),word(0),word(2),bytes])
assert.equal(query.status,0)
assert.match(Buffer.from(query.bytes).toString(),/^sample\tF\t/m)
const broken=ascii("// 窗口\nuse Std.UI.Sample;main=missing;")
const diag=raw.run([header,ascii("D"),broken])
assert.equal(diag.status,65)
assert.equal(Number(Buffer.from(diag.bytes).toString().slice(1).split("\t")[0]),broken.indexOf("missing"))
// Last valid u32 lengths must reach the capacity check without ever
// adding the ASCII bias to the accumulator. Larger numbers are malformed.
const stage=wasmRunner(new WebAssembly.Module(bin("j0.wasm")))
for(const length of [4294967247,4294967248,4294967294,4294967295,4294967296,9999999999]){
  const parts=[ascii("S"+length+"\n?main=0;")]
  for(const reply of [raw.run(parts),stage.run([bin("jalc.j0"),Uint8Array.of(0),...parts])]){
    assert.equal(reply.status,65)
    assert.match(Buffer.from(reply.bytes).toString(),length>0xffff_ffff?/damaged Std package/:/compiler limit exceeded/)
  }
}
for(const input of ["S4294967296\n","S00000000000\n","S99999999\n","S1000000\nshort"]){
  const result=raw.run([ascii(input)])
  assert.equal(result.status,65)
  assert.match(Buffer.from(result.bytes).toString(),/damaged Std package|compiler limit exceeded/)
}
const edit=(pos,remove,str)=>[ascii("+"),word(pos),word(remove),word(Buffer.byteLength(str)),ascii(str)]
const prefix="main="
const noPkg="main=7;"
function checkRebase(std){
  const moving=standardHeader(std)
  const result=raw.run([
    ascii("@b"),word(noPkg.length),ascii(noPkg),
    moving,...edit(0,noPkg.length-1,code.slice(0,-1)),
    moving,...edit(code.length-2,1,"2"),
    standardHeader(small),...edit(code.length-2,1,"3"),
    ...edit(0,code.length-1,prefix+"8"),
    ascii("=Q")
  ])
  assert.equal(result.status,0)
  const replies=Buffer.from(result.bytes)
  let pos=0
  for (const value of [7,43,44,44,8,8]){
    assert.equal(replies[pos],64)
    const end=pos+14+replies.readUInt32LE(pos+1)
    assert.equal(run(replies.subarray(pos+14,end)),value)
    pos=end
  }
  assert.equal(pos,replies.length)
}
checkRebase(large)
for(const stdlib of threshold)checkRebase(stdlib)
// Shift the session directories once and then to the last whole step.
// Replacing the prefix must relocate the application across those regions.
if(process.argv.includes("--wide")){
  for(const mib of [27,37]){
    const stdlib=pkg(mib*1024*1024,42)
    for(const release of [false,true]) assert.equal(run(self(code,"wasm32",{stdlib,release})),43)
    checkRebase(stdlib)
  }
  // A selected body at the far end can contain text references as well
  // as instructions. Both code generators and edits must see those bytes.
  function textPackage(padding,label) {
    return packStandard([
      ascii("module Pad {\n    // "+" ".repeat(padding)+"\n    v=0;\n}\n"),
      ascii('module UI.Caption {\n    draw() noalloc = {write "'+label+'";0;}\n}\n')
    ]).bytes
  }
  const label="中文长🙂",changed="中文宽🙂"
  const program=ascii('use Std.UI.Caption;main={do Caption.draw();write "结尾";7;}')
  const near=textPackage(1,label)
  const padding=37*1024*1024+255*1024
  const far=textPackage(padding,label)
  for(const [target,tag] of Object.entries(targets)){
    if(!"mdalwvb".includes(tag))continue
    for(const release of [false,true]){
      const expected=self(program,target,{stdlib:near,release})
      assert.deepEqual(self(program,target,{stdlib:far,release}),expected,target)
    }
  }
  const request=standardHeader(far)
  const packet=raw.run([ascii("@"),request,ascii("b"),word(program.length),program,
    request,...edit(program.length-3,1,"8"),
    standardHeader(textPackage(padding,changed)),...edit(program.length-3,1,"9"),ascii("=Q")])
  assert.equal(packet.status,0)
  const replies=Buffer.from(packet.bytes)
  let offset=0
  for(const [status,text] of [[7,label],[8,label],[9,changed],[9,changed]]){
    assert.equal(replies[offset],64)
    const next=offset+14+replies.readUInt32LE(offset+1)
    const output=[]
    const app=new WebAssembly.Instance(new WebAssembly.Module(replies.subarray(offset+14,next)),
      {env:{write:c=>output.push(c),read:()=>256}})
    assert.equal(app.exports.main(),status)
    assert.equal(Buffer.from(output).toString(),text+"结尾")
    offset=next
  }
  assert.equal(offset,replies.length)
  console.log("ok  UTF-8 literals at the end of",far.length,"bytes, seven targets and raw session edits")
}
console.log("ok  variable Std prefixes, seed/self, old limits, noalloc, UTF-8 diagnostics, completion, session relocation and malformed lengths")
