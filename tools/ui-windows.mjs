// Link the checked, position-independent scene and immutable shaders into
// two PE sections. The only import table belongs to the original host.
import {readFileSync} from "node:fs"
import {buildScene} from "./ui-scene.mjs"

function check(ok){if(!ok)throw Error("Windows UI 宿主、场景或着色器格式不匹配，请重新构建。")}
const align=(n,a)=>Math.ceil(n/a)*a
export async function windowsApplication(file,source,target,release,effects,services={}){
  const cpu=target==="windows-x64"?0x8664:0xaa64
  const read=name=>readFileSync(file("bin/ui/"+target+"/"+name))
  const data=read("d3d12.exe")
  const u=i=>data.readUInt32LE(i),put=(i,v)=>data.writeUInt32LE(v,i)
  const pe=u(60),opt=pe+24,table=opt+240,count=data.readUInt16LE(pe+6)
  check(data.toString("ascii",0,2)==="MZ"&&u(pe)===0x4550&&data.readUInt16LE(pe+4)===cpu&&
    data.readUInt16LE(pe+20)===240&&data.readUInt16LE(opt)===523&&u(opt+32)===4096&&
    u(opt+36)===512&&u(opt+108)===16&&!u(opt+144)&&table+40*(count+2)<=u(opt+60)&&
    data.includes(Buffer.from("Jalium.UI/2"))&&data.length%512===0)
  const chunks=[data]
  let offset=data.length,next=u(opt+56),index=count
  function append(name,bytes,flags){
    const s=table+40*index++,raw=align(bytes.length,512)
    data.fill(0,s,s+40)
    data.write(name,s,"ascii")
    put(s+8,bytes.length);put(s+12,next);put(s+16,raw);put(s+20,offset);put(s+36,flags)
    chunks.push(bytes,Buffer.alloc(raw-bytes.length))
    const field=opt+(flags&32?4:8)
    put(field,u(field)+raw)
    next+=align(bytes.length,4096)
    offset+=raw
  }
  append(".jaltext",await buildScene(source,target,release),0x60000020)
  const sizes=Buffer.alloc(16)
  sizes.write("JUI1")
  const shaders=["bay.vert.dxbc","bay.frag.dxbc",...effects?["materials.dxbc"]:[]].map((name,i)=>{
    const bytes=read(name)
    check(bytes.toString("ascii",0,4)==="DXBC"&&bytes.length>=32&&bytes.readUInt32LE(24)===bytes.length)
    sizes.writeUInt32LE(bytes.length,4+i*4)
    return bytes
  })
  // Camera access is explicit per application. Never infer it from source
  // text, the ambient environment or the contents of a scene packet.
  const binding=services.camera===true?Buffer.from("CAM1"):Buffer.alloc(0)
  let component=Buffer.alloc(0)
  if(services.activeX!==undefined){
    const id=services.activeX
    if(typeof id!=="string"||!/^([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i.test(id)||
       /^[-0]+$/.test(id))throw Error("ui-services.json activeX requires a non-zero CLSID")
    const [a,b,c,d,e]=id.split("-")
    component=Buffer.from("41583031"+a+b+c+d+e,"hex")
    component.subarray(4,8).reverse()
    component.subarray(8,10).reverse()
    component.subarray(10,12).reverse()
  }
  append(".jalui",Buffer.concat([sizes,...shaders,binding,component]),0x40000040)
  data.writeUInt16LE(index,pe+6)
  put(opt+56,next);put(opt+64,0)
  data.writeUInt16LE(2,opt+68)
  return Buffer.concat(chunks)
}
