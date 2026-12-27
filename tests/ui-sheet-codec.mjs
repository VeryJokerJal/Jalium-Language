import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {openCompiler} from "../web/compiler.mjs"
import {sceneMemory} from "../ui/web/runtime.mjs"

// Exercise the JAL codecs as published, including embedded NUL bytes.
// The isolated test application borrows its otherwise idle animation arena.
export async function codec(imports,functions,release=true){
  const read=name=>readFileSync(new URL("../"+name,import.meta.url))
  const compile=await openCompiler(read("bin/jalc.wasm"))
  const src=imports+`
use Std.UI.Motion as M;
buffer source[65536];
buffer output[65536];
buffer scratch[4096]:u32;
`+functions+`
main noalloc = {
    n=M._get(0);mode=M._get(1);
    n>65536=>70;
    each i<n {
        v=M._get(2+i/4);
        source[i]->(v>>((i%4)*8))&255;
    }
    len=convert(mode,n)?;
    len>65536=>71;
    each j<(len+3)/4 {value=output[j*4:le32];do M._set(2+j,value);}
    do M._set(0,len);
    0;
}`
  const file=compile(src,"wasm32",{stdlib:read("stdlib/Std.UI.jalpkg"),release})
  const {main,memory}=new WebAssembly.Instance(new WebAssembly.Module(sceneMemory(file)),{env:{sys:()=>assert.fail()}}).exports
  const port=1048576+4160+262144
  return (data,mode=0)=>{
    assert(data.length<=65536)
    const fields=new Uint32Array(memory.buffer,port,2)
    fields.set([data.length,mode])
    const bytes=new Uint8Array(memory.buffer,port+8,65536)
    bytes.set(data)
    const code=main()
    if(code)throw new Error("codec rejected input "+code)
    return Buffer.from(bytes.subarray(0,fields[0]))
  }
}
