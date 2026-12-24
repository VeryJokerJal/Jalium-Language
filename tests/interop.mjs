// Host integration. Build the SDK with ./bootstrap/sdk first.
// With --dotnet run the managed consumer against the same shared library.
import {strict as assert} from "node:assert"
import fs from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {fileURLToPath} from "node:url"
import {spawnSync} from "node:child_process"

process.chdir(fileURLToPath(new URL("../",import.meta.url)))
const dir=fs.mkdtempSync(join(tmpdir(),"jal interop "))
const win=process.platform==="win32", mac=process.platform==="darwin"
const cc=process.env.CC || (win?"clang":"cc"), cxx=process.env.CXX || (win?"clang++":"c++")
const example="examples/interop/", lib=win?"jal.dll":mac?"libjal.dylib":"libjal.so"
const exe=name=>join(dir,name+(win?".exe":""))
function run(command,args,code=0) {
  const result=spawnSync(command,args,{encoding:"utf8",timeout:120000})
  if (result.error) throw result.error
  assert.equal(result.status,code,[command,...args,result.signal,result.stdout,result.stderr].join(" "))
  return result.stdout.trim()
}
const sdk=process.env.JALIUM_TEST_CLI||join("bin/sdk",(win?"windows":mac?"macos":"linux")+"-"+process.arch,"bin",win?"jal.exe":"jal")
function jal(args,code) {
  return run(sdk,args,code)
}

try {
  const call=example+"call.jal", exports=example+"exports.jal"
  const links=["--link",example+"sum.c","--link",example+"scale.cpp"]
  assert.equal(jal(["run",call,...links]),"42")
  const app=exe("app")
  jal(["build",call,"--release",...links,"-o",app])
  assert.equal(run(app,[]),"42")
  jal(["build",call,...links,"-o",app],73)
  assert.equal(run(app,[]),"42")
  const manifest=join(dir,"library.jalproj")
  fs.writeFileSync(manifest,"exports.jal\nlib.jal\n")
  fs.writeFileSync(join(dir,"exports.jal"),"use Arithmetic;\n"+
    fs.readFileSync(exports,"utf8").replace("left + right","total(left, right)"))
  fs.writeFileSync(join(dir,"lib.jal"),"module Arithmetic { total(x,y)=x+y; }")
  const library=join(dir,lib), object=join(dir,"exports.o")
  jal(["build",manifest,"--shared","--release","--header",join(dir,"jal.h"),"-o",library])
  jal(["build",exports,"--object","-o",object])
  for (const [compiler,name] of [[cc,"from-c.c"],[cxx,"from-cpp.cpp"]]) {
    const host=exe(name+".host")
    run(compiler,["-I",dir,example+name,win ? object : library,"-o",host])
    assert.equal(run(host,[]),"42")
  }
  console.log("ok  Jalium to C and C++ and back, executable, shared library, header and manifest")

  // The installed SDK links the transitive body selected by the project graph.
  if (fs.existsSync(sdk) && !run(sdk,["--version"]).includes("SDK 0.1.")) {
    const math=join(dir,"Math.jalproj")
    fs.writeFileSync(math,'project Math { type=library; source "lib.jal"; }')
    const before=run(sdk,["sources",manifest])
    run(sdk,["add","reference",manifest,math])
    assert.equal(run(sdk,["sources",manifest]),before)
    assert.match(fs.readFileSync(manifest,"utf8"),/type = library;/)
    for (const variant of ["migrated","project"]) {
      if (variant==="project")
        fs.writeFileSync(manifest,'\ufeff// native project\r\nproject Lib { type=library; source "exports.jal"; reference "Math.jalproj"; }')
      const output=join(dir,variant+"-"+lib), host=exe(variant+".host")
      jal(["build",manifest,"--shared","--release","-o",output])
      if (!win) {
        run(cc,["-I",dir,example+"from-c.c",output,"-o",host])
        assert.equal(run(host,[]),"42")
      }
    }
    console.log("ok  declarative shared library with a local project reference")
  }

  for (const [name,flags] of [["debug",[]],["release",["--release"]]]) {
    const folder=join(dir,name)
    fs.mkdirSync(folder)
    const obj=join(folder,"roundtrip.o"), host=exe(name+"-test")
    jal(["build","tests/interop/roundtrip.jal","--object","-o",obj,"--header",join(folder,"roundtrip.h"),...flags])
    run(cc,["-I",folder,"tests/interop/roundtrip.c",obj,"-o",host])
    assert.equal(run(host,[]),"ok")
  }
  console.log("ok  mixed registers and stack, word alignment, reentry, aliasing, traps and recovery")

  const src=join(dir,"cpp.jal"), imp=join(dir,"native.cpp"), obj=join(dir,"cpp.o")
  fs.writeFileSync(src,`extern "C++" twice(x:i64):i64;
    export "C" try_twice(x:i64) = twice(x);`)
  fs.writeFileSync(imp,`#include "cpp.h"
    int64_t twice(int64_t x) { if(x<0) throw 1; return x+x; }
    int main() {
        if(try_twice(-1)!=0 || jal_last_status()!=72) return 1;
        return try_twice(21)!=42 || jal_last_status()!=0;
    }`)
  jal(["build",src,"--object","--release","-o",obj,"--header",join(dir,"cpp.h")])
  run(cxx,[obj,imp,"-o",exe("exception")])
  run(exe("exception"),[])
  console.log("ok  native C++ linkage and exception containment")

  const bad=join(dir,"bad.jal"), dest=join(dir,"failed")
  fs.writeFileSync(bad,"extern missing():u32; main=missing();")
  const failure=spawnSync(sdk,["build",bad,"--ffi","-o",dest],{encoding:"utf8"})
  assert.ok(failure.status>0)
  assert.match(failure.stderr,/missing/)
  assert.ok(!fs.existsSync(dest))
  jal(["build",exports,"--shared","--target","wasm32","-o",dest],64)
  assert.ok(!fs.existsSync(dest))
  if (process.argv.includes("--dotnet")) {
    const project=join(dir,"managed")
    fs.mkdirSync(project)
    for (const file of ["Consumer.csproj","Program.cs"])
      fs.copyFileSync(example+"csharp/"+file,join(project,file))
    assert.match(run("dotnet",["run","--project",project,"--",library]),/42$/)
    console.log("ok  C# P/Invoke, array write-back and overflow status")
  }
} finally {
  fs.rmSync(dir,{recursive:true,force:true})
}
