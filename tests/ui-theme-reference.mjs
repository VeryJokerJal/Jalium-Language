// Check the actual compiled theme algorithms against full-precision sRGB.
// The oracle shares neither the table nor the integer thresholds with JAL.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {openCompiler} from "../web/compiler.mjs"
import {sceneMemory} from "../ui/web/runtime.mjs"

const read=name=>readFileSync(new URL("../"+name,import.meta.url))
const cc=await openCompiler(read("bin/jalc.wasm")),stdlib=read("stdlib/Std.UI.jalpkg")
const source=`use Std.UI.Theme as T;
use Std.UI.Widgets as W;
use Std.UI.Motion as M;
main noalloc = {
    c=M._get(0);h=M._get(1);mode=M._get(2);
    style=W.miniStyle(mode,0)?;
    face=W.tint(style,c)?;
    ink=W.buttonInk(style,c)?;
    do M._set(3,ink);
    do M._set(4,face.accent);
    do M._set(5,face.onAccent);
    do M._set(6,style.control);
    do M._set(7,style.base);
    do M._set(8,T._feedback(c,h)?);
    do M._set(9,T._feedback(ink,h)?);
    do M._set(10,T._feedback(c,c)?);
    0;
}`
const linear=Array.from({length:256},(_,i)=>{
  const s=i/255
  return s<=.04045?s/12.92:((s+.055)/1.055)**2.4
})
const luma=c=>.05+.2126*linear[c>>16&255]+.7152*linear[c>>8&255]+.0722*linear[c&255]
for(const release of [false,true]){
  const image=cc(source,"wasm32",{stdlib,release})
  const {main,memory}=new WebAssembly.Instance(new WebAssembly.Module(sceneMemory(image)),{env:{sys:()=>assert.fail()}}).exports
  const io=new Uint32Array(memory.buffer,1048576+4160+262144,11)
  let pairs=0,worst=Infinity,seed=0x81298578
  const rand=()=>seed=(Math.imul(seed,1664525)+1013904223)>>>0
  function check(a,b,kind){
    const ratio=luma(a)/luma(b)
    const actual=Math.max(ratio,1/ratio)
    if(actual<4.5)assert.fail(kind+" "+a.toString(16)+" "+b.toString(16)+" "+actual)
    worst=Math.min(worst,actual)
    pairs++
  }
  for(const mode of [1,2]){
    for(let i=0;i<16640;i++){
      const c=i<256?0xff000000+i*0x10101:(rand()|0xff000000)>>>0
      const h=rand()
      io.set([c,h,mode])
      assert.equal(main(),0)
      const [,,,ink,accent,on,control,base,feedback,hover,same]=io
      check(c,ink,"button")
      check(accent,on,"onAccent")
      check(accent,control,"control")
      check(accent,base,"scene")
      check(c,feedback,"feedback")
      check(ink,hover,"hover")
      check(c,same,"semantic")
      assert.equal(feedback>>>24,h>>>24)
      assert.equal(hover>>>24,h>>>24)
    }
  }
  console.log("ok ",release?"release":"debug",pairs,"sRGB pairs, minimum",worst.toFixed(5))
}
