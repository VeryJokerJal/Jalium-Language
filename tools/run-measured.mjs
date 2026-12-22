// Independent observer for tools/measure.py --suite. Receives complete bytes
// only after the timed compiler and optional final-file writes finish.
import {readFileSync} from "node:fs"
import {strict as assert} from "node:assert"
import {machine} from "../tests/isa/host.mjs"

const [target,expected,probe,answer] = process.argv.slice(2)
let bytes = readFileSync(0)
let input = Buffer.of(7)
const control = expected==="--control-packet"
const packets = control || expected==="--packets" || expected==="--dev-packets"
if (packets) {
  // The native and WebAssembly compilers must produce identical bytes.
  // Check before unwrapping macos-system, including its complete bridge.
  const {openCompiler}=await import("../web/compiler.mjs")
  const sourceEnd=8+bytes.readUInt32LE(0)
  const inputEnd=sourceEnd+bytes.readUInt32LE(4)
  assert(inputEnd<bytes.length)
  const source=bytes.subarray(8,sourceEnd)
  input=bytes.subarray(sourceEnd,inputEnd)
  bytes=bytes.subarray(inputEnd)
  // For size comparisons the last frame is a compiler with the
  // development image pass off. Count the complete file before unpacking.
  const installed=control ? bytes : readFileSync(new URL("../bin/jalc.wasm",import.meta.url))
  const compile=await openCompiler(installed)
  const web=Buffer.from(compile(source,target,{release:expected==="--packets"}))
  if (control) {
    const {createHash}=await import("node:crypto")
    bytes=web
    console.error(JSON.stringify({bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")}))
  } else assert(web.equals(bytes),target+" differs between native and WebAssembly compilers")
}
if (target==="macos-system") {
  // Outside macOS or without a delivery file, check the embedded module.
  // Full interpreter and CLI coverage belongs to tests/macos-system.mjs.
  const match=/initWithBase64EncodedStringOptions\("([A-Za-z0-9+/]+=*)",0\)/.exec(bytes.toString("ascii"))
  assert(match)
  bytes=Buffer.from(match[1],"base64")
  assert.equal(bytes.toString("base64"),match[1])
}
let text
if (target==="wasm32" || target==="macos-system") {
  let cursor=0
  const out=[]
  const app=new WebAssembly.Instance(new WebAssembly.Module(bytes),{env:{
    read:()=>input[cursor++]??256,write:x=>out.push(x&255)
  }})
  assert.equal(app.exports.main(),0)
  text=Buffer.from(out)
} else {
  const app=machine(target,bytes)
  if(packets && probe!==undefined) {
    // Run a separately verified packet on a fresh machine. Keep the
    // output channel reserved for the complete original request stream.
    const sample=machine(target,bytes)(Buffer.from(probe,"hex"),{profile:true,chunk:262144})
    assert.equal(sample.status,0)
    assert.equal(sample.stderr.length,0)
    assert.deepEqual(sample.stdout,Buffer.from(answer,"hex"))
    const {peak,stackLoad,stackStore,regMoves}=sample.profile
    console.error(JSON.stringify({steps:sample.steps,transfers:sample.transfers,peak,stackLoad,stackStore,regMoves}))
  }
  const result=app(input)
  assert.equal(result.status,0)
  assert.equal(result.stderr.length,0)
  text=result.stdout
}
if (packets) process.stdout.write(text)
else assert.deepEqual(text,Buffer.from(expected+"\n"))
