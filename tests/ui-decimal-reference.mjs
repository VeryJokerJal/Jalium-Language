// Test the same JAL checked operations used by the editor. JS BigInt is
// an independent reference and never ships with an application.
import {sceneMemory} from "../ui/web/runtime.mjs"
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {openCompiler} from "../web/compiler.mjs"
const read=name=>readFileSync(new URL("../"+name,import.meta.url))
const compile=await openCompiler(read("bin/jalc.wasm"))
const source=`use Std.UI.DecimalMath as D;
use Std.UI.DecimalText as F;
use Std.UI.Motion as M;
buffer data[4]:i128;
buffer stack[128]:i128;
buffer code[256];
buffer out[128];
place(j,neg,x,y,z,w) noalloc = {
    a=i128.cast(w)*1000000000+i128.cast(z);
    b=(a*1000000000+i128.cast(y))*1000000000+i128.cast(x);
    number={neg==0=>b;i128(0)-b;};
    data[j]->number;
    0;
}
ratio(mode) noalloc = {
    value=D.ratio(data[0],data[1],data[2],mode) catch e=>D.limit()+i128.cast(e);
    value==data[3]=>1;
    0;
}
roundTrip(scale,comma) noalloc = {
    o=F.Spec(scale,scale,0,44+comma*2,46-comma*2,3,0);
    n=F.format(edit out,data[0],o,"N","€ ",""," kg") catch e=>0;
    n==0=>2;
    v=F.parseFormatted(edit stack,edit code,out[0..n],o,"N","€ ",""," kg") catch e=>D.limit()+1;
    v!=data[0]=>3;
    0;
}
main noalloc = {
    each i<4 {
        p=i*5;
        do place(i,M._get(p),M._get(p+1),M._get(p+2),M._get(p+3),M._get(p+4));
    }
    ratio(M._get(20))!=1=>1;
    roundTrip(M._get(21),M._get(22));
}`
const binary=compile(source,"wasm32",{stdlib:read("stdlib/Std.UI.jalpkg"),release:true})
const {main,memory}=new WebAssembly.Instance(new WebAssembly.Module(sceneMemory(binary)),{env:{sys:()=>assert.fail()}}).exports
const fields=new Uint32Array(memory.buffer,1048576+4160+262144,23)
const max=10n**34n-1n
function write(v,index){
  let n=v<0n?-v:v
  const a=[]
  for(let i=0;i<4;i++,n/=1000000000n)a.push(Number(n%1000000000n))
  fields.set([Number(v<0n),...a],index*5)
}
let rng=673044
function random(){
  rng=(Math.imul(1664525,rng)+1013904223)>>>0
  return rng
}
function sample(){
  const v=BigInt(random())*10n**25n+BigInt(random())*10n**16n+BigInt(random())*10n**8n+BigInt(random())
  return (random()&2?-1n:1n)*(v%(max+1n))
}
function ref(a,b,d,mode){
  if(!d)return max+2103n
  const v=a*b
  let q=v/d
  const r=v%d
  const negative=(v<0n)!==(d<0n)
  if(r&&(mode===0&&(r<0n?-r:r)*2n>=(d<0n?-d:d)||mode===1&&negative||mode===2&&!negative))
    q+=negative?-1n:1n
  return q< -max||q>max?max+2101n:q
}
for(let i=0;i<4096;i++){
  const a=i%7?sample():max-BigInt(i)
  const b=i%4?sample():10n**BigInt(i%31)
  const d=i%32?sample():0n
  const mode=i%4,expected=ref(a,b,d,mode)
  ;[a,b,d,expected].forEach(write)
  fields.set([mode,i%31,i%2],20)
  assert.equal(main(),0,[i,a,b,d,mode,expected].join(' '))
}
console.log("ok  4096 signed decimal operations compared to BigInt and 4096 formatted round trips, 0..30 decimal places")
