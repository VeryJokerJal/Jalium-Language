import {copyFileSync,mkdirSync,mkdtempSync,rmSync} from "node:fs"
import {execFileSync} from "node:child_process"
import {tmpdir} from "node:os"
import {join,resolve} from "node:path"
import {fileURLToPath} from "node:url"
import {native} from "../../tools/ui-render.mjs"

const root=fileURLToPath(new URL("../../",import.meta.url))
const [target,output,mode]=process.argv.slice(2)
const cpu=target==="windows-x64"?"x86_64":target==="windows-arm64"?"aarch64":null
if(!cpu||mode&&mode!=="--text-test")throw Error("Expected windows-x64 or windows-arm64 [output] [--text-test]")
const out=resolve(root,output||"bin/ui/"+target),tmp=mkdtempSync(join(tmpdir(),"jal-dx-"))
const test=mode==="--text-test"
const exe=test?"ui-text.exe":"d3d12.exe"
function build(...args){
  execFileSync(process.env.ZIG||"zig",["c++","-target",cpu+"-windows-gnu","-std=c++17","-O2",...args],
    {cwd:root,stdio:"inherit",windowsHide:true})
}
try{
  await native(target,tmp,mode)
  // The JFF1 adapter has private assembly labels. Assemble the adapter
  // before LTO, so LLVM cannot discard imports called from that assembly.
  const obj=join(tmp,"jal.obj")
  build("-fno-lto","-c",join(tmp,"ui-jal.cpp"),"-o",obj)
  build("-U_WIN32_WINNT","-D_WIN32_WINNT=0x0a00","-s","-municode","-I"+tmp,obj,"ui/native/bindings.cpp",
    ...(test?["-UNDEBUG","tests/ui-render.cpp","tests/ui-text-win32.cpp"]:["ui/native/windows.cpp"]),"-ldwmapi","-ld3d12","-ldwrite","-ldxgi","-luser32",
    "-lgdi32","-ladvapi32",...test?[]:["-ldcomp","-lole32","-loleaut32","-luuid"],"-o",join(tmp,exe))
  mkdirSync(out,{recursive:true})
  if(!test)for(const name of ["bay.vert.dxbc","bay.frag.dxbc","materials.dxbc"])
    copyFileSync(join(root,"ui/shaders",name),join(out,name))
  copyFileSync(join(tmp,exe),join(out,exe))
}finally{rmSync(tmp,{recursive:true,force:true})}
