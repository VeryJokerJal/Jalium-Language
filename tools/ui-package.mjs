// Assemble an offline application from the requested target only. Toolchain
// maintenance (native hosts and shaders) is separate from app builds.
import {openSync,closeSync,chmodSync,copyFileSync,existsSync,mkdirSync,readFileSync,statSync,writeFileSync,unlinkSync,rmdirSync} from "node:fs"
import {extname,join,resolve} from "node:path"
import {spawnSync} from "node:child_process"
import {fileURLToPath} from "node:url"
import {windowsApplication} from "./ui-windows.mjs"
import {targets} from "../web/compiler.mjs"
import {buildScene,sceneSource,uiProject} from "./ui-scene.mjs"

const root=fileURLToPath(new URL("../",import.meta.url))
const file=name=>join(root,name)
const read=name=>readFileSync(file(name))
const windows=process.platform==="win32"
function usage(){throw Error("jal ui package PROJECT --target TARGET -o NEW_DIRECTORY_OR_WINDOWS_EXE [--release]")}
// Conservative scan of the same validated project inputs as the compiler.
// Even a possibly unreachable call keeps the shader. Retain the full renderer
// for low-level writes and raw streams with no standard frame builder.
function usesMaterials(source,target){
  const text=Buffer.from(source).toString()
  // Composite controls may emit a wave, a mesh or a mask only after
  // interaction. A drawing-only package may still use the basic runtime.
  const controls=/\buse\s+Std\.UI\.(?!(?:Drawing|Window|Layout|Input|Theme|Accessibility|Controls|Animation)\b)/.test(text)
  // GTK renders analytic strokes and sectors through Vulkan's compute pass.
  // Other platforms can issue them directly in the fragment stage.
  const snapshots=target.startsWith("linux-")&&/\b(line|roundLine|smoothLine|stroke64|path|sector)\b/.test(text)
  return controls||snapshots||/\b(draw|mesh|bloom|surface|clipRounded|clipCorners|clipPolygon|command|write|le32|JUI1)\b/.test(text)||!/\bbeginFrame\b/.test(text)
}
function html(scene,effects,release) {
  const files={"scene.wasm":scene,"software.wasm":read(effects?"ui/web/software.wasm":"ui/web/software-basic.wasm")}
  const assets=Object.fromEntries(Object.entries(files).map(([name,b])=>["./"+name,b.toString("base64")]))
  const program=read("ui/web/bay.mjs").toString()
    .replace('import {createDeveloperTools} from "./devtools.mjs"',()=>release?
      "const createDeveloperTools=()=>null":read("ui/web/devtools.mjs").toString())
    .replace('import {createControls} from "./controls.mjs"',()=>read("ui/web/controls.mjs").toString())
    .replace('import {createTransfers} from "./transfers.mjs"',()=>read("ui/web/transfers.mjs").toString())
    .replace('import {createServices} from "./services.mjs"',()=>read("ui/web/services.mjs").toString())
    .replace('import {createRenderer} from "./runtime.mjs"',()=>read("ui/web/runtime.mjs").toString())
    .replace('import {createSystem} from "../../web/system.mjs"',()=>read("web/system.mjs").toString())
    .replace('import {load} from "./assets.mjs"',"const assets="+JSON.stringify(assets)+
      "\nconst load=path=>Uint8Array.from(atob(assets[path]),c=>c.charCodeAt(0)).buffer")
  if(program.includes("fetch(")||program.includes("import "))throw Error("无法嵌入离线资源")
  return read("ui/web/index.html").toString().replace('src="./bay.mjs">',()=>">\n"+program)
}
async function build(){
  const [project,...args]=process.argv.slice(2)
  const input=project&&uiProject(project)
  let target,out,release=false
  while(args.length){
    const arg=args.shift()
    if(arg==="--release"&&!release)release=true
    else if(arg==="--target"&&!target)target=args.shift()
    else if(arg==="-o"&&!out)out=args.shift()
    else usage()
  }
  if(input&&out&&["ios-arm64","ios-simulator-arm64","android-arm64","android-x64"].includes(target)){
    const result=spawnSync(windows?"python":"python3",["-IB",file("ui/mobile/package.py"),input,"--target",target,"-o",out,...release?["--release"]:[]],{stdio:"inherit"})
    if(result.error)throw result.error
    if(result.status)throw Error("移动端打包失败，请检查 docs/stdlib-m16.md 中的工具链配置。")
    return
  }
  if(!input||!out||!Object.hasOwn(targets,target)||target==="check")usage()
  if(target==="macos-system")throw Error("macos-system 没有窗口接口。请使用 macos-arm64 或 macos-x64 的 Metal 宿主。")
  const dest=resolve(out), files=[]
  const web=target==="wasm32",win=target.startsWith("windows-"),mac=target.startsWith("macos-")
  const source=sceneSource(input)
  if(win){
    const manifest=statSync(input).isDirectory()?join(input,"ui-services.json"):
      input.slice(0,input.length-extname(input).length)+".ui-services.json"
    const services=existsSync(manifest)?JSON.parse(readFileSync(manifest,"utf8")):{}
    if(!services||typeof services!=="object"||Array.isArray(services)||
       Object.entries(services).some(([k,v])=>k==="activeX"?typeof v!=="string":!["camera","notifications"].includes(k)||typeof v!=="boolean"))
      throw Error("ui-services.json accepts camera and notifications booleans and an optional activeX CLSID")
    const exe=await windowsApplication(file,source,target,release,usesMaterials(source,target),services)
    const directory=!/\.exe$/i.test(dest)
    const output=directory?join(dest,"Jalium.exe"):dest
    if(directory)mkdirSync(dest)
    let fd
    try{
      fd=openSync(output,"wx")
      try{writeFileSync(fd,exe)}finally{closeSync(fd)}
    }catch(e){
      if(fd!==undefined)try{unlinkSync(output)}catch{}
      if(directory)try{rmdirSync(dest)}catch{}
      throw e
    }
    console.log(target,"DirectX 12",output)
    return
  }
  const backend=web?"software.wasm":mac?"metal":"vulkan"
  const assets=web?[]:[backend,...(mac?["bay.metal"]:["bay.vert.spv","bay.frag.spv","controls.so"])]
  mkdirSync(dest)
  function path(name){const p=join(dest,name);files.push(p);return p}
  function copy(from,name){copyFileSync(file(from),path(name))}
  try{
    const scene=path(web?"scene.wasm":"scene")
    writeFileSync(scene,await buildScene(source,target,release),{flag:"wx"})
    const effects=usesMaterials(source,target)
    if(!web&&effects)assets.push(mac?"materials.inc":"materials.spv")
    for(const name of assets)if(!existsSync(file("bin/ui/"+target+"/"+name)))
      throw Error("缺少 "+target+" 的 "+name+"。请安装对应 UI 宿主，详见 docs/stdlib-m15.md")
    if(web){
      writeFileSync(path("index.html"),html(readFileSync(scene),effects,release))
    }else{
      for(const asset of assets)copy("bin/ui/"+target+"/"+asset,asset)
      chmodSync(join(dest,backend),0o755)
      writeFileSync(path(mac?"Start.command":"start"),'#!/bin/sh\nset -eu\nbase=$(CDPATH= cd -- "$(dirname "$0")" && pwd)\nexec "$base/'+backend+'" "$base/scene"\n',{mode:0o755})
    }
    console.log(target,backend,dest)
  }catch(error){
    // Remove only outputs created by this failed build.
    for(const p of files)try{unlinkSync(p)}catch{}
    try{rmdirSync(dest)}catch{}
    throw error
  }
}
try{await build()}catch(error){console.error(error.message);process.exitCode=1}
