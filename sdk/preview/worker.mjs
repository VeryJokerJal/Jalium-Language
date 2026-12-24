import {openCompiler} from "../../web/compiler.mjs"
import {projectUnits,binary,packageReader} from "./project.mjs"

// Jalium emits at most one defined Wasm32 memory. Clamp the maximum
// before instantiation, including for programs that use memory.grow.
export function boundedImage(image) {
  let at=8
  const uint=()=>{
    let n=0
    for(let scale=1;scale<=2**28 && at<image.length;scale*=128) {
      const b=image[at++]
      n+=(b&127)*scale
      if (b<128) return n
    }
    throw new Error("Wasm 长度无效")
  }
  while (at<image.length) {
    const start=at, section=image[at++], length=uint(), end=at+length
    if (section===5) {
      if (uint()!==1 || uint()!==0) throw new Error("预览仅支持单个自有内存")
      const first=at, pages=uint()
      if (at!==end || pages>1024) throw new Error("预览内存超过 64 MiB")
      const body=[1,1,...image.subarray(first,end),128,8]
      const limited=new Uint8Array(start+2+body.length+image.length-end)
      limited.set(image.subarray(0,start))
      limited.set([5,body.length,...body],start)
      limited.set(image.subarray(end),start+body.length+2)
      return limited
    }
    at=end
  }
  return image
}

function execute(image, send) {
  const module=new WebAssembly.Module(boundedImage(image))
  for (const imp of WebAssembly.Module.imports(module)) {
    if (imp.kind!=="function" || imp.module!=="env" || !["read","write"].includes(imp.name))
      throw new Error("受限预览禁止调用 "+imp.module+"."+imp.name+"，请导出后在目标环境运行")
  }
  const output=new Uint8Array(65536)
  let used=0
  const env={
    read:()=>256,
    write(byte) {
      if (used===output.length) throw new Error("输出超过 64 KiB，已停止")
      output[used++]=byte
    }
  }
  const instance=new WebAssembly.Instance(module,{env})
  send({type:"running"})
  const status=instance.exports.main()>>>0
  send({type:"done",status,output:new TextDecoder().decode(output.subarray(0,used)),size:image.length})
}

export async function task({snapshot,action,target,pem="",component=null}, assets, send) {
  try {
    const module=name=>new WebAssembly.Module(binary(assets[name]))
    const units=projectUnits(snapshot,module("reader"),module("packages"))
    const compile=await openCompiler(module("compiler"))
    const ui=units.app.type==="ui", preview=ui && action==="run"
    if (preview) { action="build";target="wasm32/html" }
    const [platform,format]=String(target).split("/")
    const packaging=action==="build" && !!format
    if (packaging && !ui) throw new Error("发布应用需要在工程中声明 type = ui;")
    const mobile=packaging && /^(android|ios)-/.test(platform)
    const dest=action==="check"?"check":action==="run"||mobile?"wasm32":platform
    let image=compile(units,dest,{stdlib:binary(ui?assets.ui:assets.stdlib),release:packaging})
    if (packaging) {
      const source=units.map(u=>u.source).join("\n")
      const effects=/\b(draw|mesh|surface|command|write|le32|JUI1)\b/.test(source)||!/\bbeginFrame\b/.test(source)
      let root=units.app.name
      const inputs=new Map()
      if (format==="jalios") {
        let prefix=root.slice(0,root.lastIndexOf("/")+1)
        for (const path of units.app.inputs.keys())
          while (!path.startsWith(prefix)) prefix=prefix.slice(0,prefix.lastIndexOf("/",prefix.length-2)+1)
        for (const [path,data] of units.app.inputs) inputs.set(path.slice(prefix.length),data)
        root=root.slice(prefix.length)
      }
      const config=[platform,format,units.app.title,...units.app.settings,root]
      const signing=mobile && platform.startsWith("android-") ? new TextEncoder().encode(pem) : new Uint8Array()
      const extra=mobile?{resources:units.app.resources,inputs}:null
      let pack=binary(assets.publisher)
      if (platform.startsWith("android-") && component) {
        const addon=typeof component==="string" ? binary(component) : new Uint8Array(component)
        const joined=new Uint8Array(pack.length+addon.length)
        joined.set(pack)
        joined.set(addon,pack.length)
        pack=joined
      }
      image=packageReader(module("packages")).publish(pack,image,config,units.app.png||new Uint8Array(),effects,signing,extra)
    }
    if (action==="run") execute(image,send)
    else if (action==="check") send({type:"done",status:0,files:units.length})
    else if (action==="build") send({type:"done",status:0,size:image.length,image,preview,
      suffix:!format?null:["site","pwa"].includes(format)?format+".zip":format==="appimage"?"AppImage":format})
    else throw new Error("未知操作")
  } catch(error) {
    const message=error.message||String(error)
    const match=/^(.+?):(\d+): /.exec(message)
    send({type:"error",message,path:match?.[1],line:Number(match?.[2]||0)})
  }
}
