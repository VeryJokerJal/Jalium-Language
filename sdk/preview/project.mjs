// Virtual paths only. The host supplies a snapshot of the selected tree.
// No resolution path can trigger filesystem access or a registry request.
import {wasmRunner} from "../../web/wasm-transport.mjs"

const utf8 = new TextEncoder()
const text = new TextDecoder("utf-8", {fatal:true})
export function binary(base64) {
  return Uint8Array.from(atob(base64), c => c.charCodeAt(0))
}

function requireValue(ok, message) {
  if (!ok) throw new Error(message)
}

function resolve(owner, path) {
  const parts = owner.split("/").slice(0,-1)
  requireValue(!/^\/|[\\:\x00-\x1f]/.test(path), "无效路径 " + path)
  for (const part of path.split("/")) {
    if (!part || part === ".") continue
    if (part === "..") {
      requireValue(parts.length, owner + " 引用了所选目录之外的文件，请打开共同的上级目录")
      parts.pop()
    } else parts.push(part)
  }
  return parts.join("/")
}

function parse(reader, name, source) {
  const bytes = utf8.encode(source)
  requireValue(bytes.length <= 4194304, name + " 清单超过 4 MiB")
  const result = reader.run([bytes])
  const data = result.bytes
  const view = new DataView(data.buffer,data.byteOffset,data.length)
  const project = {name, sources:[], refs:[], resources:[], bindings:new Map(), packages:[], settings:Array(8).fill(""), legacy:false}
  let prefix
  const location = offset => name + ":" + text.decode(bytes.subarray(0,offset)).split("\n").length + ": "
  for (let i=0; i<data.length;) {
    const kind = data[i]
    const offset = view.getUint32(i+1,true)
    const size = view.getUint32(i+5,true)
    i += 9
    const value = text.decode(data.subarray(i,i+size))
    i += size
    switch (kind) {
    case 0: project.legacy=true; break
    case 1: project.title=value; break
    case 2: throw new Error(name + " 请指定一个应用项目")
    case 3:
      requireValue(!project.type && ["console","ui","test","library"].includes(value), location(offset)+"项目类型无效或重复")
      project.type=value
      break
    case 4: project.sources.push(value); break
    case 5: project.refs.push(resolve(name,value)); break
    case 7:
      requireValue(!project.packages.some(d=>d.id===value), location(offset)+"重复包 "+value)
      project.packages.push({id:value})
      break
    case 8: project.packages.at(-1).range=value; break
    case 11: project.packages.at(-1).file=value; break
    case 12: project.resources.push(value); break
    case 13: throw new Error(location(offset)+"预览禁止加载原生动态库")
    case 15: prefix=value.replace(/\.\*$/,""); break
    case 16:
      requireValue(!project.bindings.has(prefix),location(offset)+"发布者重复绑定")
      project.bindings.set(prefix,value)
      break
    case 19: case 20: case 21: case 22: case 23: case 24: case 25: case 26:
      requireValue(!project.settings[kind-19],location(offset)+"应用发布设置重复")
      project.settings[kind-19]=value
      break
    case 255: throw new SyntaxError(location(offset)+value)
    }
  }
  requireValue(!result.status && (project.type || project.legacy),name+":1: 请声明项目类型")
  return project
}

// Reuse the native SDK's archive reader, range checks and JIR1 validation.
// WASI libc's error stream is disconnected. The module owns no capabilities.
export function packageReader(module) {
  let record, file, result
  function field(kind, ptr, size) {
    if (kind===11) { record.resources.set(file,new Uint8Array(api.memory.buffer,ptr,size).slice());return }
    if (kind===9) {result=new Uint8Array(api.memory.buffer,ptr,size).slice();return}
    const value=text.decode(new Uint8Array(api.memory.buffer,ptr,size))
    switch (kind) {
    case 0: throw new Error(value)
    case 1: record.id=value; break
    case 2: record.version=value; break
    case 3: record.hash=value; break
    case 4: record.deps.push({id:value}); break
    case 5: record.deps.at(-1).range=value; break
    case 6: record.deps.at(-1).file=value; break
    case 7: file=record.id+"@"+record.version+"/"+value; break
    case 8: record.units.push({path:file,source:value}); break
    case 10: file=record.id+"/"+value; break
    }
  }
  const denied=()=>8
  const api=new WebAssembly.Instance(module,{host:{field},wasi_snapshot_preview1:{
    fd_close:denied,fd_seek:denied,fd_write:denied
  }}).exports
  api._initialize()
  function copy(bytes) {
    const ptr=api.malloc(bytes.length)
    requireValue(ptr,"包内存不足")
    new Uint8Array(api.memory.buffer,ptr,bytes.length).set(bytes)
    return ptr
  }
  return {
    publish(pack,program,config,png,effects,pem=new Uint8Array(),extra) {
      for (const [kind,files] of [[0,extra?.inputs],[1,extra?.resources]]) {
        for (const [path,data] of files||[]) {
          const name=utf8.encode(path), key=copy(name), ptr=copy(data)
          api.addFile(kind,key,name.length,ptr,data.length)
          api.free(ptr);api.free(key)
        }
      }
      const bytes=utf8.encode(config.join("\0")+"\0")
      api.publish(copy(pack),pack.length,copy(program),program.length,copy(bytes),bytes.length,
        png.length?copy(png):0,png.length,effects,pem.length?copy(pem):0,pem.length,Math.floor(Date.now()/1000))
      requireValue(result,"没有生成发布文件")
      return result
    },
    accepts(range, version) {
      const r=copy(utf8.encode(range+"\0")), v=copy(utf8.encode(version+"\0"))
      try { return api.accepts(r,v) } finally { api.free(r); api.free(v) }
    },
    unpack(bytes) {
      record={deps:[],units:[],resources:new Map()}
      api.unpack(copy(bytes),bytes.length)
      return record
    }
  }
}

function lockedPackages(files, app, projects, module) {
  const lock=app.name.replace(/\.jalproj$/, ".jal.lock")
  const pins=new Map(), loaded=new Map(), visiting=new Set(), origins=new Map(), units=[]
  const check=packageReader(module)
  if (files.has(lock)) {
    const rows=files.get(lock).split(/\r?\n/)
    requireValue(rows.shift()==="JALOCK 1",lock+" 格式不兼容")
    for (const line of rows) {
      if (!line) continue
      const m=/^([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+) (\d+\.\d+\.\d+) ([0-9a-f]{64}) (file:.+|[A-Za-z0-9_-]+)$/.exec(line)
      requireValue(m && !pins.has(m[1]),lock+" 中的锁定记录无效或重复")
      pins.set(m[1],{version:m[2],hash:m[3],source:m[4]})
    }
  }
  function add(dep,owner) {
    const {id,range}=dep, prefix=id.split(".")[0]
    const pin=pins.get(id)
    requireValue(pin && check.accepts(range,pin.version),id+" 缺少匹配的锁定版本，请先运行 jal resolve 并携带 "+lock)
    const bound=app.bindings.get(prefix)
    const source=dep.file ? "file:" : bound || "official"
    const path=dep.file ? resolve(owner,dep.file) : resolve(app.name,"packages/"+source+"/"+id+"-"+pin.version+".jalpkg")
    requireValue(dep.file ? !bound && range===pin.version && pin.source.startsWith("file:") &&
      path===resolve(app.name,pin.source.slice(5)) : pin.source===source,id+" 包源与锁文件不符")
    requireValue(!origins.has(prefix)||origins.get(prefix)===source,prefix+" 包源冲突")
    origins.set(prefix,source)
    requireValue(!visiting.has(id),id+" 循环依赖")
    if (loaded.has(id)) return
    requireValue(files.has(path) && path.endsWith(".jalpkg"),"缺少离线包 "+path)
    const archive=binary(files.get(path))
    app.inputs.set(path,archive)
    const pkg=packageReader(module).unpack(archive)
    for(const [name,data] of pkg.resources) app.resources.set(name,data)
    requireValue(pkg.id===id && pkg.version===pin.version && pkg.hash===pin.hash,id+" 包标识、版本或 SHA-256 与锁文件不符")
    visiting.add(id)
    for (const child of pkg.deps) add(child,path)
    visiting.delete(id)
    loaded.set(id,pkg)
    units.push(...pkg.units)
  }
  for (const project of projects) for (const dep of project.packages) add(dep,project.name)
  requireValue(loaded.size===pins.size,lock+" 已过期，请显式更新依赖")
  return units
}

export function projectUnits(snapshot,readerModule,packagesModule) {
  const files=new Map(), paths=new Set(), projects=[], seen=new Set(), pending=new Set(), units=[]
  const reader=wasmRunner(readerModule)
  let total=0
  for (const [key,value] of Object.entries(snapshot.files)) {
    requireValue(key && key===resolve("",key) && !key.split("/").some(p=>p.startsWith(".")) &&
      !paths.has(key.toLowerCase()) && typeof value==="string","文件路径无效或重复 "+key)
    paths.add(key.toLowerCase())
    total+=utf8.encode(value).length
    requireValue(total<=24*1024*1024 && paths.size<=1024,"预览最多支持 1024 个文件和 24 MiB 数据")
    requireValue(!/[\0\x1e]/.test(value),"不允许源码分隔符 "+key)
    files.set(key,value)
  }
  const manifests=new Set([...paths].filter(p=>p.endsWith(".jalproj")).map(p=>p.split("/").slice(0,-1).join("/")))
  function walk(name,root=false) {
    requireValue(!pending.has(name),"循环项目引用 "+name)
    if (seen.has(name)) return
    requireValue(files.has(name) && name.endsWith(".jalproj"),"找不到项目 "+name)
    const project=parse(reader,name,files.get(name))
    if (!root) requireValue(project.legacy || project.type==="library",name+" 不是类库")
    requireValue(new Set(project.refs).size===project.refs.length,name+" 重复引用")
    pending.add(name)
    projects.push(project)
    const implicit=!project.legacy && project.sources.length===0
    const selected=new Set()
    for (const entry of implicit?["src"]:project.sources) {
      const path=resolve(name,entry)
      if (files.has(path) && path.endsWith(".jal")) selected.add(path)
      else {
        const prefix=path?path+"/":""
        const group=[...files.keys()].filter(p=>{
          if (!p.startsWith(prefix) || !p.endsWith(".jal")) return false
          let folder=path
          if (implicit && manifests.has(folder.toLowerCase())) return false
          for (const part of p.slice(prefix.length).split("/").slice(0,-1)) {
            folder=folder?folder+"/"+part:part
            if (manifests.has(folder.toLowerCase())) return false
          }
          return true
        }).sort()
        requireValue(!project.legacy && group.length,name+":1: 找不到源码 "+path)
        for (const item of group) selected.add(item)
      }
    }
    requireValue(selected.size,name+":1: 没有选中源码")
    for (const path of selected) if (!units.some(u=>u.path===path)) units.push({path,source:files.get(path)})
    for (const child of project.refs) walk(child)
    pending.delete(name)
    seen.add(name)
  }
  walk(snapshot.project,true)
  const app=projects[0]
  const inputs=new Map(), resources=new Map()
  for (const p of projects) {
    inputs.set(p.name,utf8.encode(files.get(p.name)))
    for (const path of p.resources) {
      const name=resolve(p.name,path)
      requireValue(files.has(name),"缺少工程资源 "+name)
      const data=/\.(jal|jalproj|jal\.lock)$/.test(name)?utf8.encode(files.get(name)):binary(files.get(name))
      inputs.set(name,data)
      const key="local."+p.title+"/"+path
      requireValue(!resources.has(key),"重复资源 "+key)
      resources.set(key,data)
    }
  }
  for (const u of units) inputs.set(u.path,utf8.encode(u.source))
  const lock=app.name.replace(/\.jalproj$/, ".jal.lock")
  inputs.set(lock,utf8.encode(files.get(lock)??"JALOCK 1\n"))
  app.inputs=inputs
  app.resources=resources
  const icon=app.settings[3]
  if (icon) {
    const name=resolve(app.name,icon)
    requireValue(name.endsWith(".png") && files.has(name),"缺少 PNG 图标 "+name)
    app.png=binary(files.get(name))
    inputs.set(name,app.png)
    requireValue(app.png.length,"图标为空")
  }
  Object.defineProperty(units,"app",{value:app})
  if (projects.some(p=>p.packages.length) || files.has(app.name.replace(/\.jalproj$/, ".jal.lock")))
    units.push(...lockedPackages(files,app,projects,packagesModule))
  return units
}
