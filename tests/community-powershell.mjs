// Run the PowerShell binary transport with both self-hosted and J0 drivers.
// The child compiler is native to this machine. Its PE files are compared
// byte for byte, so this test also runs on macOS and Linux with pwsh.
import {strict as assert} from "node:assert"
import {spawnSync} from "node:child_process"
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {fileURLToPath} from "node:url"

const root=fileURLToPath(new URL("../",import.meta.url))
const suffix=process.platform==="win32"?".exe":""
const compiler=join(root,"bin/jalc"+suffix)
const folder=join(root,"tests/community")
const cases=JSON.parse(readFileSync(join(folder,"expected.json")))
const directory=mkdtempSync(join(tmpdir(),"Jalium PowerShell "))
const script=join(directory,"jal.ps1")
const dest=join(directory,"out")
function command(executable,args,input) {
  const r=spawnSync(executable,args,{cwd:directory,input,timeout:30000})
  if(r.error)throw r.error
  assert.equal(r.signal,null,executable)
  return r
}
function invoke(args) {
  return command("pwsh",["-NoProfile","-NonInteractive","-File",script,...args])
}
try {
  for(const name of ["bin","bootstrap","out"])mkdirSync(join(directory,name))
  for(const name of ["jal.ps1","bootstrap/io.ps1","bin/jalc.j0"])
    copyFileSync(join(root,name),join(directory,name))
  const seed=join(root,"bin/j0"+suffix)
  copyFileSync(existsSync(seed)?seed:join(root,"bin/j0-self"+suffix),join(directory,"bin/j0.exe"))
  const files=[]
  for(const driver of ["J0","direct"]) {
    if(driver==="direct")copyFileSync(compiler,join(directory,"bin/jalc.exe"))
    let passed=0
    for(const [id,test] of Object.entries(cases)) {
      const src=join(folder,id+".jal")
      const input=readFileSync(src)
      for(const [tag,target,flags] of [["w","windows-x64",[]],["Rv","windows-arm64",["-Release"]]]) {
        const name=driver+"-"+id+"-"+target+".exe"
        const path=join(dest,name)
        const args=["build",src,"-o",path,"-Target",target,...flags]
        const r=invoke(args)
        const expected=command(compiler,[],Buffer.concat([Buffer.from(tag),input]))
        const reason=driver+" "+name+" "+r.stderr.toString()
        assert.equal(expected.status,test.diagnostic?test.status:0,reason)
        assert.equal(r.status,expected.status,reason)
        assert.equal(r.stdout.length,0,reason)
        if(test.diagnostic) {
          assert.equal(existsSync(path),false,reason)
          assert(r.stderr.toString().includes(test.diagnostic),reason)
          const check=invoke(["check",src])
          assert.equal(check.status,test.status,reason)
          assert(check.stderr.toString().includes(test.diagnostic),reason)
        }else{
          assert.equal(r.stderr.length,0,reason)
          assert.equal(expected.stdout.toString("ascii",0,2),"MZ")
          assert.deepEqual(readFileSync(path),expected.stdout,reason)
          files.push(name)
          if(id==="R01") {
            assert.notEqual(invoke(args).status,0,"replaced an existing output")
            assert.deepEqual(readFileSync(path),expected.stdout)
          }
          passed++
        }
        assert.deepEqual(readdirSync(dest).sort(),files.slice().sort(),name)
      }
    }
    console.log("ok ",driver,passed,"PowerShell PE files, R16 status and output protection")
  }
} finally {
  rmSync(directory,{recursive:true,force:true})
}
