// Correctness only. Replay exactly the same resident regressions on
// both the released and the optional low-resident-memory compiler.
import {strict as assert} from "node:assert"
import {execFileSync} from "node:child_process"
import {createHash} from "node:crypto"
import {readFileSync} from "node:fs"
import {resolve} from "node:path"
import {fileURLToPath} from "node:url"
import {verifyResident} from "../../../tests/resident.mjs"

if(process.platform!=="darwin"||process.arch!=="arm64")throw Error("Requires macOS ARM64")
const project=fileURLToPath(new URL("../../../",import.meta.url))
const work=resolve(process.argv[2]??resolve(project,"bin/resident-compact"))
const manifest=JSON.parse(readFileSync(resolve(work,"build.json")))
const hash=data=>createHash("sha256").update(data).digest("hex")
for(const compact of [false,true]){
  const compiler=compact?resolve(work,"jalc-compact"):resolve(project,"bin/jalc")
  assert.equal(hash(readFileSync(compiler)),compact?manifest.self_host:manifest.compiler)
  function compile(source,target,options) {
    assert.equal(target,"macos-arm64")
    assert.equal(options.release,true)
    return execFileSync(compiler,[],{input:"Rm"+source,maxBuffer:32<<20})
  }
  if(compact){
    const app=compile(readFileSync(resolve(project,"benchmarks/resident/plan.jal"),"utf8"),
                      "macos-arm64",{release:true})
    assert.equal(hash(app),manifest.application)
    assert.deepEqual(app,readFileSync(resolve(work,"plan-compact")))
  }
  verifyResident({compile,compact})
  for(const test of ["differential","limits"])
    execFileSync(process.execPath,[resolve(project,"benchmarks/resident/counters",test+".mjs"),compiler],
                 {stdio:"inherit",timeout:180000})
}
