// Assemble an offline application from the requested target only. Toolchain
// maintenance (native hosts and shaders) is separate from app builds.
import {openSync,closeSync,statSync,readdirSync,chmodSync,copyFileSync,existsSync,mkdirSync,readFileSync,writeFileSync,unlinkSync,rmdirSync} from "node:fs"
import {dirname,join,resolve} from "node:path"
import {spawnSync} from "node:child_process"
import {fileURLToPath} from "node:url"
import {windowsApplication} from "./ui-windows.mjs"
import {joinSources,projectPaths,targets} from "../web/compiler.mjs"

const root=fileURLToPath(new URL("../",import.meta.url))
const file=name=>join(root,name)
const read=name=>readFileSync(file(name))
const windows=process.platform==="win32"
function usage(){throw Error("jal ui package PROJECT --target TARGET -o NEW_DIRECTORY_OR_WINDOWS_EXE [--release]")}
function compile(input,target,release,out) {
  const args=windows
    ? ["-NoProfile","-File",file("jal.ps1"),"build",input,"-UI","-Target",target,"-o",out,...release?["-Release"]:[]]
    : ["ui","build",input,"--target",target,"-o",out,...release?["--release"]:[]]
  const result=spawnSync(windows?"powershell.exe":file("jal"),args,{stdio:"inherit"})
  if(result.error)throw result.error
  if(result.status!==0)throw Error("Jalium 场景编译失败")
}
// Conservative scan of the same validated project inputs as the compiler.
// Even a possibly unreachable call keeps the shader. Retain the full renderer
// for low-level writes and raw streams with no standard frame builder.
function usesMaterials(source){
  const text=Buffer.from(source).toString()
  return /\b(draw|mesh|surface|command|write|le32|JUI1)\b/.test(text)||!/\bbeginFrame\b/.test(text)
}
function sources(input){
  const files=statSync(input).isDirectory()
    ? readdirSync(input).filter(n=>!n.startsWith(".")&&n.endsWith(".jal"))
      .sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b))).map(n=>join(input,n))
    : input.endsWith(".jalproj")?projectPaths(readFileSync(input)).map(n=>join(dirname(input),n)):[input]
  return files.map(name=>readFileSync(name))
}
function html(scene,effects) {
  const files={"scene.wasm":scene,"software.wasm":read(effects?"ui/web/software.wasm":"ui/web/software-basic.wasm")}
  const assets=Object.fromEntries(Object.entries(files).map(([name,b])=>["./"+name,b.toString("base64")]))
  const program=read("ui/web/bay.mjs").toString()
    .replace('import {createControls} from "./controls.mjs"',()=>read("ui/web/controls.mjs").toString())
    .replace('import {createRenderer} from "./runtime.mjs"',()=>read("ui/web/runtime.mjs").toString())
    .replace('import {createSystem} from "../../web/system.mjs"',()=>read("web/system.mjs").toString())
    .replace('import {load} from "./assets.mjs"',"const assets="+JSON.stringify(assets)+
      "\nconst load=path=>Uint8Array.from(atob(assets[path]),c=>c.charCodeAt(0)).buffer")
  if(program.includes("fetch(")||program.includes("import "))throw Error("无法嵌入离线资源")
  return read("ui/web/index.html").toString().replace('src="./bay.mjs">',()=>">\n"+program)
}
async function build(){
  const [input,...args]=process.argv.slice(2)
  let target,out,release=false
  while(args.length){
    const arg=args.shift()
    if(arg==="--release"&&!release)release=true
    else if(arg==="--target"&&!target)target=args.shift()
    else if(arg==="-o"&&!out)out=args.shift()
    else usage()
  }
  if(input&&out&&["ios-arm64","ios-simulator-arm64","android-arm64","android-x64"].includes(target)){
    const result=spawnSync("python3",["-IB",file("ui/mobile/package.py"),input,"--target",target,"-o",out,...release?["--release"]:[]],{stdio:"inherit"})
    if(result.error)throw result.error
    if(result.status)throw Error("移动端打包失败，请检查 docs/stdlib-m16.md 中的工具链配置。")
    return
  }
  if(!input||!out||!Object.hasOwn(targets,target)||target==="check")usage()
  if(target==="macos-system")throw Error("macos-system 没有窗口接口。请使用 macos-arm64 或 macos-x64 的 Metal 宿主。")
  const dest=resolve(out), files=[]
  const web=target==="wasm32",win=target.startsWith("windows-"),mac=target.startsWith("macos-")
  if(win){
    const source=joinSources(sources(input))
    const exe=await windowsApplication(file,source,target,release,usesMaterials(source))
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
    compile(input,target,release,scene)
    const effects=usesMaterials(joinSources(sources(input)))
    if(!web&&effects)assets.push(mac?"materials.inc":"materials.spv")
    for(const name of assets)if(!existsSync(file("bin/ui/"+target+"/"+name)))
      throw Error("缺少 "+target+" 的 "+name+"。请安装对应 UI 宿主，详见 docs/stdlib-m15.md")
    if(web){
      writeFileSync(path("index.html"),html(readFileSync(scene),effects))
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
