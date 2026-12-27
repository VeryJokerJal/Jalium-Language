// Build the same JAL renderer for the native hosts, including mobile AOT.
// The generated adapter and declarations live only in the build directory.
import {readFileSync as read, writeFileSync as write, readdirSync, existsSync, mkdirSync} from "node:fs"
import {join,resolve} from "node:path"
import {fileURLToPath} from "node:url"
import {adapter,header,readModule} from "./c-abi.mjs"
import {runImage} from "./pipe.mjs"
import {targets} from "../web/compiler.mjs"
import {wasmRunner} from "../web/wasm-transport.mjs"

const root=fileURLToPath(new URL("../",import.meta.url))
const folder=join(root,"ui/render")
export const unit=name=>read(join(folder,name),"utf8")
export const common=readdirSync(folder).filter(n=>/^\d.*\.jal$/.test(n)).sort()
export async function compile(tag,source) {
  const compiler=join(root,"bin",process.platform==="win32"?"jalc.exe":"jalc")
  const request=Buffer.concat([Buffer.from(tag),Buffer.from(source)])
  if(existsSync(compiler)) {
    const result=await runImage(compiler,[],request,{maxBuffer:32*1024*1024})
    if(result.status)throw Error(result.stdout.toString()+result.stderr)
    return result.stdout
  }
  const runner=wasmRunner(new WebAssembly.Module(read(join(root,"bin/jalc.wasm"))))
  const result=runner.run([request])
  if(result.status)throw Error(Buffer.from(result.bytes).toString())
  return Buffer.from(result.bytes)
}
export async function native(target,out,mode) {
  // Android uses the Linux register ABI and iOS the Darwin register ABI.
  const cpu=target.replace(/^android-/,"linux-").replace(/^ios-(simulator-)?/,"macos-")
  if(!/^(windows|macos|linux)-(x64|arm64)$/.test(cpu))throw Error("Unknown UI target "+target)
  const units=["native-storage.jal",...common,"native.jal"]
  if(target.startsWith("windows-")) {
    units.push("text.jal")
    if(mode!=="--text-test")units.push("windows.jal")
  }else units.push("dispatch.jal")
  const image=await compile("RF"+targets[cpu],units.map(unit).join("\n"))
  const mod=readModule(image,cpu)
  const options={instance:true,sceneEntry:true}
  mkdirSync(out,{recursive:true})
  write(join(out,"ui-jal.h"),header(mod,options)+"\n#define JAL_SCENE_CPU '"+targets[cpu]+"'\n#define JAL_UI_ARENA_BYTES "+(mod.size+16)+"u\n")
  write(join(out,"ui-jal.cpp"),adapter(mod,options))
  console.log(target,"JAL",image.length,"bytes,",mod.functions.filter(f=>f.cpp).length,"C++ imports")
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  await native(...process.argv.slice(2))
}
