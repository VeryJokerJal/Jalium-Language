// Run after bootstrap/self. The native checks link the actual JAL object.
import assert from "node:assert/strict"
import {mkdtempSync,readFileSync,rmSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {fileURLToPath} from "node:url"
import {execFileSync} from "node:child_process"
import {native} from "../tools/ui-render.mjs"

const root=fileURLToPath(new URL("../",import.meta.url))
const out=mkdtempSync(join(tmpdir(),"jal-render-tests-"))
const run=(cmd,...args)=>execFileSync(cmd,args,{stdio:"inherit",cwd:root,windowsHide:true})
try{
  for(const file of ["software.wasm","software-basic.wasm"]){
    const mod=new WebAssembly.Module(readFileSync(join(root,"ui/web",file)))
    assert.deepEqual(WebAssembly.Module.imports(mod),[])
    assert.deepEqual(WebAssembly.Module.exports(mod).map(f=>f.name).sort(),
      ["atlas","batch","controlCount","controls","coverCount","covers","damage","inkWaveWords","inkWaves","invalidate","memory","render","requested"])
    const a=new WebAssembly.Instance(mod).exports,b=new WebAssembly.Instance(mod).exports
    const draw=(r,ink)=>{
      new Uint32Array(r.memory.buffer,r.batch(),4).set([16,0x3149554a,0,ink])
      return r.render(16,2,1,2,1)
    }
    const bytes=(r,p)=>[...new Uint8Array(r.memory.buffer,p,4)]
    const pos=draw(a,0xff225588)
    assert.ok(pos)
    assert.equal(a.inkWaveWords(),0)
    assert.equal(a.inkWaves()%4,0)
    assert.deepEqual(bytes(b,draw(b,0xff113355)),[17,51,85,255])
    assert.deepEqual(bytes(a,pos),[34,85,136,255])
    assert.equal(a.render(16,2,1,8192,8192),0)
    assert.equal(draw(a,0xff225588),pos)
    assert.deepEqual([...new Uint32Array(a.memory.buffer,a.damage(),4)],[0,0,2,1])
    console.log("ok  offline exports and isolated Web frames",file)
  }
  if(process.platform==="win32"){
    run(process.execPath,"ui/native/build-d3d12.mjs","windows-"+process.arch,out,"--text-test")
    run(join(out,"ui-text.exe"))
    const media=join(out,"ui-media.exe")
    run(process.env.ZIG||"zig","c++","-target",process.arch==="x64"?"x86_64-windows-gnu":"aarch64-windows-gnu",
      "-U_WIN32_WINNT","-D_WIN32_WINNT=0x0a00","-std=c++17","-O2","-UNDEBUG","-s","-municode",
      "tests/ui-media-win32.cpp","-luser32","-lole32","-loleaut32","-luuid","-o",media)
    run(media,...process.env.JALIUM_UI_TEST_MP4?[process.env.JALIUM_UI_TEST_MP4]:[])
  }else{
    const target=(process.platform==="darwin"?"macos":"linux")+"-"+process.arch
    await native(target,out)
    const test=join(out,"ui-render")
    run(process.env.CXX||"c++","-std=c++17","-O2","-fno-lto","-I"+out,
      join(out,"ui-jal.cpp"),"ui/native/bindings.cpp","tests/ui-render.cpp","-o",test)
    run(test)
  }
}finally{rmSync(out,{recursive:true,force:true})}
