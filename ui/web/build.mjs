// Link JAL's private byte output to a C++/SIMD kernel module. Both live
// in the same offline Wasm image, with no JS imports or system services.
import {common,unit,compile} from "../../tools/ui-render.mjs"
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs"
import {join} from "node:path"
import {fileURLToPath} from "node:url"
import {tmpdir} from "node:os"
import {execFileSync} from "node:child_process"
import {strict as assert} from "node:assert"

const dir=fileURLToPath(new URL(".",import.meta.url))
const tmp=mkdtempSync(join(tmpdir(),"jal-web-"))
const at=name=>join(tmp,name)
const zig=process.env.ZIG||"zig",merge=process.env.WASM_MERGE||"wasm-merge"
function run(command,args){
  const script=command.replaceAll("\\","/").endsWith("binaryen/bin/wasm-merge")
  execFileSync(script?process.execPath:command,script?[command,...args]:args,{stdio:"inherit",windowsHide:true})
}
const leb=n=>n<128?[n]:[(n&127)|128,...leb(n>>>7)]
function reader(bytes,start=0){
  let i=start
  const skip=n=>{assert(i+n<=bytes.length);i+=n;return bytes.subarray(i-n,i)}
  function size(){
    let n=0,k=0,b
    do {assert(i<bytes.length && k<35);b=bytes[i++];n|=(b&127)<<k;k+=7}while(b&128)
    return n
  }
  return {size,skip,position:()=>i}
}
function sections(bytes){
  const parts=[],r=reader(bytes,8)
  while(r.position()<bytes.length)parts.push([r.skip(1)[0],r.skip(r.size())])
  return parts
}
const section=(id,part)=>Buffer.concat([Buffer.from([id,...leb(part.length)]),part])
// Keep the existing browser API. The two cross-module entries are private
// once wasm-merge has linked them, including in offline HTML bundles.
function publicModule(bytes){
  const result=[bytes.subarray(0,8)]
  for(let [id,part] of sections(bytes)){
    if(id===7){
      const r=reader(part),count=r.size(),exports=[]
      for(let i=0;i<count;i++){
        const start=r.position(),name=r.skip(r.size()).toString()
        r.skip(1)
        r.size()
        if(name!=="main"&&name!=="write")exports.push(part.subarray(start,r.position()))
      }
      assert.equal(r.position(),part.length)
      part=Buffer.concat([Buffer.from(leb(exports.length)),...exports])
    }
    result.push(section(id,part))
  }
  return Buffer.concat(result)
}
// Replace the private memory declaration with an identical memory import.
// Preserve all function indices, instruction bytes and data segments.
function shareMemory(bytes,pages){
  const parts=sections(bytes),result=[bytes.subarray(0,8)]
  const mem=parts.find(([id])=>id===5)[1]
  assert.deepEqual([...mem],[1,0,...leb(pages)])
  for(let [id,part] of parts){
    if(id===5)continue
    if(id===2){
      assert.equal(part[0],1)
      part=Buffer.concat([Buffer.of(2),part.subarray(1),Buffer.from("\x03env\x06memory\x02"),mem.subarray(1)])
    }
    result.push(section(id,part))
  }
  return Buffer.concat(result)
}

try{
  // All shared buffers have fixed, word-aligned offsets. Allow the Wasm
  // compiler to use its own stack and globals only beyond JAL storage.
  const code=["web-storage.jal",...common.map(n=>n==="01-vertices.jal"?"web-coverage.jal":n),"web.jal"].map(unit).join("\n")
  let bytes=0,defines=""
  for(const [,name,count,type] of code.matchAll(/^buffer (\w+)\[(\d+)\](?::(u32|f32))?;$/gm)){
    assert.equal(bytes%4,0)
    defines+="#define UI_"+name+" "+bytes+"u\n"
    bytes+=Number(count)*(type?4:1)
  }
  writeFileSync(at("layout.h"),defines)
  const pages=Math.ceil(bytes/65536)
  const jal=await compile("Rb",code)
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(jal)),[{module:"env",name:"write",kind:"function"}])
  writeFileSync(at("frame.wasm"),shareMemory(jal,pages))
  for(const basic of [true,false]){
    const name=basic?"software-basic.wasm":"software.wasm"
    run(zig,["c++","-target","wasm32-freestanding","-nostdlib","-fno-exceptions","-fno-rtti","-O3",
      "-I"+tmp,"-Wl,--no-entry","-Wl,--export-dynamic","-Wl,--export-memory","-Wl,--strip-all",
      "-Wl,-z,stack-size=65536","-Wl,--global-base="+pages*65536,...basic?["-DBASIC_UI"]:["-msimd128"],join(dir,"kernels.cpp"),"-o",at("pixels.wasm")])
    run(merge,[at("frame.wasm"),"jal",at("pixels.wasm"),"env","--all-features","-o",at(name)])
    const image=publicModule(readFileSync(at(name))),mod=new WebAssembly.Module(image)
    assert.deepEqual(WebAssembly.Module.imports(mod),[])
    const r=new WebAssembly.Instance(mod).exports
    new Uint32Array(r.memory.buffer,r.batch(),4).set([16,0x3149554a,0,0xff225588])
    const pos=r.render(16,1,1,1,1)
    assert(pos && new Uint32Array(r.memory.buffer,pos,1)[0]===0xff885522,"JAL / Wasm memory layout")
    writeFileSync(at(name),image)
    console.log(name,image.length)
  }
  for(const name of ["software-basic.wasm","software.wasm"])writeFileSync(join(dir,name),readFileSync(at(name)))
}finally{rmSync(tmp,{recursive:true,force:true})}
