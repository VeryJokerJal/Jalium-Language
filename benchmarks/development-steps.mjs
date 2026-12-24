// Profile development builds of the small buffered project on all six native
// targets. Only the compilers run on the host. Each image runs on the same
// independent simulator and receives the full tests/dynamic.py request stream.
import {strict as assert} from "node:assert"
import {execFile, execFileSync} from "node:child_process"
import {createHash} from "node:crypto"
import {readFileSync} from "node:fs"
import {resolve} from "node:path"
import {fileURLToPath} from "node:url"
import {parseArgs} from "node:util"
import {machine} from "../tests/isa/host.mjs"
import {openCompiler, targets} from "../web/compiler.mjs"

const {values} = parseArgs({options:{previous:{type:"string"}}})
const root = fileURLToPath(new URL("../",import.meta.url))
const digest = data => createHash("sha256").update(data).digest("hex")
const packet = execFileSync("python3",["-IB","-c",`
import struct,sys
sys.path.insert(0,"tests")
from dynamic import bench, requests
unit,_ = bench.prepare("reels",10000,gated=True,recover=True)
feed,answer,failed = requests(list(bench.stages("reels",10000)),False,20261221)
sys.stdout.buffer.write(struct.pack("<III",len(unit),len(feed),failed)+unit+feed+answer)
`],{cwd:root})
const end = 12 + packet.readUInt32LE(0)
const split = end + packet.readUInt32LE(4)
const source = packet.subarray(12,end)
const input = packet.subarray(end,split)
const expected = packet.subarray(split)
const overflows = packet.readUInt32LE(8)
assert.equal(expected.length,6445 * 4)
assert(overflows > 0 && overflows < expected.length/4)
const stream = digest(packet.subarray(end))
const web = await openCompiler(readFileSync(resolve(root,"bin/jalc.wasm")))
const compilers = [["current",resolve(root,"bin/jalc")]]
if (values.previous !== undefined) compilers.push(["previous",resolve(values.previous)])

// Drain stdout while sending source so a large development image cannot
// deadlock the caller on a full pipe.
function build(path,tag) {
  return new Promise((resolve,reject) => {
    const child = execFile(path,[],{encoding:"buffer",timeout:60000,maxBuffer:8<<20},
      (error,data) => error ? reject(error) : resolve(data))
    child.stdin.on("error",reject)
    child.stdin.end(Buffer.concat([Buffer.from(tag),source]))
  })
}

for (const [version,path] of compilers) {
  const compiler = digest(readFileSync(path))
  for (const [target,tag] of Object.entries(targets)) {
    if (!/-(arm64|x64)$/.test(target)) continue
    const image = await build(path,tag)
    if (version === "current") {
      assert(image.equals(Buffer.from(web(source,target,{release:false}))),target+" compiler mismatch")
    }
    // Older x64 images exceed the normal one-billion-instruction budget.
    // Raise the limit only when measuring the optional comparison compiler.
    const options = version === "previous" ? {profile:true,maxSteps:1_800_000_000} : {profile:true}
    const result = machine(target,image)(input,options)
    assert.equal(result.status,0)
    assert.equal(result.stderr.length,0)
    assert(result.stdout.equals(expected),target+" incorrect response")
    console.log(JSON.stringify({version,target,compiler,source:digest(source),stream,
      words:expected.length/4,overflows,bytes:image.length,sha256:digest(image),
      steps:result.steps,transfers:result.transfers,...result.profile}))
  }
}
