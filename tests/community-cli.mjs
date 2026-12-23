// Exercise the user-facing commands as well as the direct compiler API.
// This directory owns only the requested final executables.
import {strict as assert} from "node:assert"
import {spawnSync} from "node:child_process"
import {mkdtempSync, readFileSync, readdirSync, rmSync, statSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {fileURLToPath} from "node:url"

const win=process.platform==="win32"
const system=process.platform==="darwin"
const root=fileURLToPath(new URL("../",import.meta.url))
const directory=mkdtempSync(join(tmpdir(),"Jalium community "))
const cases=JSON.parse(readFileSync(join(root,"tests/community/expected.json")))
const files=[]
function command(cmd,args) {
  const result=spawnSync(cmd,args,{input:Buffer.alloc(0),timeout:30000,cwd:directory})
  if(result.error)throw result.error
  assert(!result.signal,cmd+" "+args.join(" ")+" "+result.signal)
  return result
}
function jal(action,src,...args) {
  if(win)return command("pwsh",["-NoProfile","-File",join(root,"jal.ps1"),action,src,...args])
  return command(join(root,"jal"),[action,src,...args])
}
function verify(test,r,execute=false) {
  const log=(r.stdout.toString()+r.stderr.toString()).replaceAll("\r\n","\n")
  if(test.diagnostic) {
    assert.equal(r.status,test.status,log)
    assert(log.includes(test.diagnostic),log)
  }else{
    assert.equal(r.status,execute?test.status:0,test.name+" "+log)
    assert.equal(r.stdout.toString(),execute?test.stdout:"",test.name)
  }
}

try {
  const rows=[]
  for(const [id,test] of Object.entries(cases)) {
    const src=join(root,"tests/community/"+id+".jal")
    const check=jal("check",src)
    verify(test,check)
    const row={id,task:test.name,check:check.status,modes:{}}
    for(const release of [false,true]) {
      const mode=release?"release":"dev"
      const options=release?[win?"-Release":"--release"]:[]
      const wasm=jal("run",src,...options)
      verify(test,wasm,true)
      const observation={wasm:{status:wasm.status,stdout:wasm.stdout.toString()}}
      for(const target of system?["native","macos-system"]:["native"]) {
        const name=id+"-"+mode+"-"+target+(win?".exe":"")
        const path=join(directory,name)
        const args=target==="native"?[]:["--target",target]
        const build=jal("build",src,"-o",path,...options,...args)
        verify(test,build)
        if(test.diagnostic) {
          observation[target]={build:build.status,diagnostic:test.diagnostic,bytes:null}
        }else{
          files.push(name)
          const run=command(path,[])
          verify(test,run,true)
          observation[target]={build:build.status,status:run.status,
                               stdout:run.stdout.toString(),bytes:statSync(path).size}
        }
        assert.deepEqual(readdirSync(directory).sort(),files.slice().sort(),name)
      }
      row.modes[mode]=observation
    }
    rows.push(row)
  }
  if(process.argv.includes("--json")) {
    console.log(JSON.stringify({host:process.platform,arch:process.arch,rows},null,2))
  }else{
    const n=2*rows.filter(r=>!cases[r.id].diagnostic).length
    console.log("ok ",rows.length,"CLI checks,",n,"Wasm runs,",n,"native executions,"+
      (system?" "+n+" macOS system runs,":""),
      "R16 rejected without output files in both modes")
  }
} finally {
  rmSync(directory,{recursive:true,force:true})
}
