// A scene is an ahead-of-time Jalium main with persistent storage. The
// renderer and the application each own an arena, even in the same window.
import {readFileSync,writeFileSync,readdirSync,statSync,existsSync} from "node:fs"
import {resolve,join,dirname} from "node:path"
import {fileURLToPath} from "node:url"
import {compile} from "./ui-render.mjs"
import {buildView} from "./ui-view.mjs"
import {readModule} from "./c-abi.mjs"
import {standardHeader,joinSources,projectPaths,targets} from "../web/compiler.mjs"
import {packStandard,unpack} from "./standard-package.mjs"
import {sceneMemory} from "../ui/web/runtime.mjs"

const root=fileURLToPath(new URL("../",import.meta.url))
const unit=name=>!name.startsWith(".")&&name.endsWith(".jal")

// Preserve the directory shortcut for a UI whose sources moved into
// subfolders. A normal directory project always keeps its original order.
export function uiProject(input){
  const file=input instanceof URL?fileURLToPath(input):input
  const manifest=resolve(file)+".jalproj"
  return existsSync(manifest)&&statSync(manifest).isFile()&&statSync(file).isDirectory()&&!readdirSync(file).some(unit)
    ?manifest:file
}

export function sceneSource(project){
  const input=uiProject(project)
  const files=statSync(input).isDirectory()
    ? readdirSync(input).filter(unit)
      .sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b))).map(n=>join(input,n))
    : input.endsWith(".jalproj")?projectPaths(readFileSync(input)).map(n=>join(dirname(input),n)):[input]
  return joinSources(files.map(name=>readFileSync(name)))
}

// Debug programs which opt in use the same View bindings with JAL
// inspection hooks. Ordinary and release programs keep the four-buffer View.
function sceneLibrary(library,target,release,inspector){
  if(release&&target==="wasm32")return library
  const platform=target.startsWith("windows-")?"windows":target.startsWith("macos-")?"macOS":"linux"
  const cpu=target.endsWith("-arm64")?"arm64":"x64"
  const modules=unpack(library).map(data=>{
    const text=data.toString()
    if(inspector&&text.startsWith("module UI.View {")){
      const {modules}=JSON.parse(readFileSync(join(root,"stdlib/Std.UI.index.json"),"utf8"))
      return buildView(modules,false,true)
    }
    // Match the Windows EDIT content and caret inset in ui/render/text.jal.
    if(platform==="windows"&&text.startsWith("module UI.Controls {")){
      return Buffer.from(text.replace("_fieldInset = 12;","_fieldInset = 10;"))
    }
    if(!release&&text.startsWith("module UI.Window {")){
      const debug=text.replace("_debugBuild = false;","_debugBuild = true;")
      if(debug===text)throw Error("Std.UI.Window debug switch missing")
      return Buffer.from(debug)
    }
    // Keep ambient path-based IO unavailable. The Windows scene accepts
    // only live stream tokens issued by its own LocalFiles service.
    if(target!=="wasm32"&&text.startsWith("module IO.File {")){
      const scoped=platform!=="windows"?text:text
        .replace("host(17,file.key,edit dst)","host(37,file.key,edit dst)")
        .replace("host(26,file.key,src)","host(38,file.key,src)")
        .replace("host(31,file.key,edit _control)","host(36,file.key,edit _control)")
        .replace("System.checked(host(18,file.key))","_request(file,3,0,0)")
        .replace("System.checked(host(27,file.key,offset))","_request(file,2,offset,0)")
        .replace("System.checked(host(28,file.key))","_request(file,4,0,0)")
      const local=scoped.replace(/host\((?:1[678]|2[678]|3[01]),[^()\n]*\)/g,"System.unsupported")
      if(/host\((?!3[678],)/.test(local)||local===text||platform==="windows"&&
         !["host(37,","host(38,","host(36,","_request(file,3,0,0)"].every(v=>local.includes(v)))
        throw Error("Std.IO.File layout changed")
      return Buffer.from(local)
    }
    if(target==="wasm32"||!text.startsWith("module System {"))return data
    // Keep the public signatures for capability-aware applications.
    // Passing a missing service through checked() reports unsupported.
    const metadata=[platform==="windows"?"4352":"0",platform,cpu]
    const local=text.replace(/host\(19,([012])\)/g,(_,i)=>metadata[i])
      .replace(/host\(2[34],index,edit dst\)|host\(2[25],milliseconds\)/g,"unsupported")
    if(local.includes("host(")||local===text)throw Error("Std.System layout changed")
    return Buffer.from(local)
  })
  return packStandard(modules).bytes
}
export async function buildScene(source,target,release){
  const library=readFileSync(join(root,"stdlib/Std.UI.jalpkg"))
  const cpu=target.replace(/^android-/,"linux-").replace(/^ios-(simulator-)?/,"macos-")
  const web=target==="wasm32"
  if(!web&&!/^(linux|macos|windows)-(arm64|x64)$/.test(cpu))throw Error("Unsupported UI target "+target)
  const inspector=!release&&(web||cpu.startsWith("windows-"))&&Buffer.from(source).includes("useDeveloperTools")
  const header=standardHeader(sceneLibrary(library,cpu,release,inspector))
  const prefix=target=>Buffer.concat([header,Buffer.from((release?"R":"")+target)])
  // The native ABI has no import list for built-in streams. Ask the same
  // compiler for its Wasm imports at build time, including transitive uses
  // in libraries. Only native code goes into desktop and mobile packages.
  const check=await compile(prefix(targets.wasm32),source)
  const imports=WebAssembly.Module.imports(new WebAssembly.Module(check))
  if(imports.some(f=>f.module!=="env"||f.name!=="sys"))
    throw Error("UI scenes require Window.receive and Window.present. Standard streams and TCP are unavailable.")
  if(web)return Buffer.from(sceneMemory(check))
  const bytes=await compile(prefix((imports.length?"U":"F")+targets[cpu]),source)
  const mod=readModule(bytes,cpu)
  if(!mod.main||mod.functions.length!==1||mod.size<1314880)throw Error("Expected one JAL UI main")
  // Retain the compiler's PC-relative layout. Exit branches use the
  // per-invocation recovery address set by jalEnterScene. No loader fixups.
  bytes.write(imports.length?"JSC3":"JSC2",0)
  bytes.writeUInt32LE(bytes.length*128+targets[cpu].charCodeAt(0),28)
  // ldur x16,[x19,#-24] + br x16, or jmp *-24(%r15) with padding.
  const slot=mod.arm?Buffer.from("70825ef800021fd6","hex"):Buffer.from("41ff67e890909090","hex")
  for(let at=bytes.readUInt32LE(16);at<mod.first;at+=8)slot.copy(bytes,at)
  return bytes
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [input,...args]=process.argv.slice(2)
  let out,target,release=false
  while(args.length){
    const arg=args.shift()
    if(arg==="--release")release=true
    else if(arg==="--target")target=args.shift()
    else if(arg==="-o")out=args.shift()
    else throw Error("Unknown scene option "+arg)
  }
  if(!input||!out||!target)throw Error("Expected project --target TARGET -o FILE [--release]")
  writeFileSync(out,await buildScene(sceneSource(input),target,release),{flag:"wx"})
}
