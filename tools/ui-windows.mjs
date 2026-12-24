// Static PE32+ link for the two layouts emitted by Jalium and build-d3d12.
// Jalium emits position-independent code (RIP-relative / ADRP). Move all
// scene sections by the same page delta, including the IAT and zero-fill.
// Windows resolves both sets of imports before entering the normal host CRT.
import {execFile} from "node:child_process"
import {existsSync,readFileSync} from "node:fs"
import {projectDiagnostic,standardHeader,targets} from "../web/compiler.mjs"

async function compile(file,source,target,release){
  const binary=name=>file("bin/"+name+(process.platform==="win32"?".exe":""))
  const direct=existsSync(binary("jalc")),seed=existsSync(binary("j0"))?"j0":"j0-self"
  const header=direct?[]:[readFileSync(file("bin/jalc.j0")),Buffer.of(0)]
  header.push(standardHeader(readFileSync(file("stdlib/Std.UI.jalpkg"))),
    source.header,Buffer.from((release?"R":"")+targets[target]))
  // Drain both output pipes while submitting large Std2 packages. A single
  // synchronous input write can stall at the socket buffer limit on macOS.
  const bytes=Buffer.concat([...header,source.bytes])
  return new Promise((resolve,reject)=>{
    const child=execFile(binary(direct?"jalc":seed),[],{
      encoding:"buffer",maxBuffer:32*1024*1024,windowsHide:true
    },(error,stdout,stderr)=>{
      if(error)reject(Error("Jalium 场景编译失败\n"+error.message+"\n"+stderr+projectDiagnostic(stdout.toString(),source)))
      else resolve(stdout)
    })
    // The driver may exit early after reporting a source error.
    child.stdin.on("error",error=>{if(error.code!=="EPIPE")reject(error)})
    let offset=0
    function send(){
      while(offset<bytes.length){
        const chunk=bytes.subarray(offset,offset+16384)
        offset+=chunk.length
        if(!child.stdin.write(chunk)){
          child.stdin.once("drain",send)
          return
        }
      }
      child.stdin.end()
    }
    send()
  })
}
function check(ok){if(!ok)throw Error("Windows UI 宿主、场景或着色器格式不匹配，请重新构建。")}
const align=(n,a)=>Math.ceil(n/a)*a
function image(data,cpu){
  const u=i=>data.readUInt32LE(i),put=(i,v)=>data.writeUInt32LE(v,i)
  const pe=u(60),opt=pe+24,table=opt+240,count=data.readUInt16LE(pe+6)
  check(data.toString("ascii",0,2)==="MZ"&&u(pe)===0x4550&&data.readUInt16LE(pe+4)===cpu&&
    data.readUInt16LE(pe+20)===240&&data.readUInt16LE(opt)===523&&u(opt+32)===4096&&
    u(opt+36)===512&&u(opt+108)===16&&table+count*40<=u(opt+60)&&!u(opt+144))
  const sections=Array.from({length:count},(_,i)=>{
    const s=table+i*40,offset=u(s+20),size=u(s+16)
    check(offset+size<=data.length)
    return {name:data.toString("ascii",s,s+8).split("\0")[0],rva:u(s+12),
      length:u(s+8),flags:u(s+36),bytes:data.subarray(offset,offset+size)}
  })
  const imports=sections.find(s=>s.rva<=u(opt+120)&&u(opt+120)<s.rva+s.bytes.length)
  check(imports)
  const records=[]
  for(let i=u(opt+120)-imports.rva;;i+=20){
    const entry=Buffer.from(imports.bytes.subarray(i,i+20))
    check(entry.length===20)
    if(entry.equals(Buffer.alloc(20)))break
    records.push(entry)
  }
  return {data,pe,opt,table,count,u,put,sections,records,imports}
}
export async function windowsApplication(file,source,target,release,effects){
  const cpu=target==="windows-x64"?0x8664:0xaa64
  const read=name=>readFileSync(file("bin/ui/"+target+"/"+name))
  const host=image(read("d3d12.exe"),cpu)
  const scene=image(await compile(file,source,target,release),cpu)
  const {data,pe,opt,table,count,u,put}=host
  const [code,iat,bss]=scene.sections
  check(data.includes(Buffer.from("Jalium.UI/1"))&&data.length%512===0&&
    table+40*(count+scene.count+1)<=u(opt+60)&&[2,3].includes(scene.count)&&
    code.name===".text"&&code.flags===0x60000020&&scene.u(scene.opt+16)===code.rva&&
    iat===scene.imports&&iat.name===".idata"&&iat.flags===0xc0000040&&
    (!bss||bss.name===".bss"&&bss.flags===0xc0000080&&!bss.bytes.length))
  const delta=u(opt+56)-code.rva
  const adjusted=new Set()
  for(const entry of scene.records){
    for(const i of [0,12,16]){
      const rva=entry.readUInt32LE(i)
      check(rva>=iat.rva&&rva<iat.rva+iat.length)
      entry.writeUInt32LE(rva+delta,i)
      if(i===12||adjusted.has(rva))continue
      adjusted.add(rva)
      for(let j=rva-iat.rva;;j+=8){
        const name=iat.bytes.readUInt32LE(j)
        check(iat.bytes.readUInt32LE(j+4)===0)
        if(!name)break
        check(name>=iat.rva&&name<iat.rva+iat.length)
        iat.bytes.writeUInt32LE(name+delta,j)
      }
    }
  }
  const chunks=[data]
  let offset=data.length,next=u(opt+56),index=count
  function append(name,bytes,length,flags){
    const s=table+40*index++,raw=align(bytes.length,512)
    data.fill(0,s,s+40)
    data.write(name,s,"ascii")
    put(s+8,length);put(s+12,next);put(s+16,raw);put(s+20,raw?offset:0);put(s+36,flags)
    chunks.push(bytes,Buffer.alloc(raw-bytes.length))
    const field=opt+(flags&32?4:raw?8:12)
    put(field,u(field)+(raw||length))
    next+=align(length,4096)
    offset+=raw
  }
  for(const s of scene.sections){
    check(next===s.rva+delta&&s.length>0&&s.bytes.length<=align(s.length,512))
    append(s===iat?".jaliat":".jal"+s.name.slice(1),s.bytes,s.length,s.flags)
  }
  const sizes=Buffer.alloc(16)
  sizes.write("JUI1")
  const shaders=["bay.vert.dxbc","bay.frag.dxbc",...effects?["materials.dxbc"]:[]].map((name,i)=>{
    const bytes=read(name)
    check(bytes.toString("ascii",0,4)==="DXBC"&&bytes.length>=32&&bytes.readUInt32LE(24)===bytes.length)
    sizes.writeUInt32LE(bytes.length,4+i*4)
    return bytes
  })
  const imports=Buffer.concat([...host.records,...scene.records,Buffer.alloc(20)])
  const resources=Buffer.concat([sizes,...shaders,imports])
  put(opt+120,next+resources.length-imports.length);put(opt+124,imports.length)
  // Keep the CRT host IAT directory. Its thunks live in read-only .rdata:
  // after moving the descriptors to .jalui, the loader can no longer infer
  // their protection range from the import directory's containing section.
  // The disjoint scene thunks already live in writable, non-executable .jaliat.
  const start=u(opt+208),end=start+u(opt+212)
  check(start>0 && end>start && host.records.every(record=>{
    const thunk=record.readUInt32LE(16)
    return thunk>=start && thunk+8<=end
  }))
  append(".jalui",resources,resources.length,0x40000040)
  data.writeUInt16LE(index,pe+6)
  put(opt+56,next);put(opt+64,0)
  data.writeUInt16LE(2,opt+68) // GUI subsystem, retain the Unicode CRT entry
  return Buffer.concat(chunks)
}
