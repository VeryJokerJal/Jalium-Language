// Compare boolean matches for the common RE subset with the independent
// JavaScript engine. GridPattern returns byte ranges and leftmost-longest
// matches, so positional tests are separate in ui-grid-pattern.jal.
import {sceneMemory} from "../ui/web/runtime.mjs"
import {readFileSync} from "node:fs"
import assert from "node:assert/strict"
import {openCompiler} from "../web/compiler.mjs"
const read=name=>readFileSync(new URL("../"+name,import.meta.url))
const cc=await openCompiler(read("bin/jalc.wasm"))
const image=cc(`use Std.UI.GridPattern as P;
use Std.UI.Motion as M;
buffer state[4416]:u32;
buffer text[256];
buffer pat[256];
main noalloc = {
    n=M._get(0);m=M._get(1);
    each i<n {v=M._get(3+i);text[i]->v;}
    each j<m {v=M._get(259+j);pat[j]->v;}
    flags=M._get(2);
    match=P.search(edit state,text[0..n],pat[0..m],P.regex|flags,0)?;
    match.start==0xffffffff=>0;
    1;
}`,"wasm32",{stdlib:read("stdlib/Std.UI.jalpkg"),release:true})
const {main,memory}=new WebAssembly.Instance(new WebAssembly.Module(sceneMemory(image)),{env:{sys:()=>assert.fail()}}).exports
const input=new Uint32Array(memory.buffer,1048576+4160+262144,515)
let seed=14730,n=0
const pick=a=>a[(seed=(Math.imul(seed,1664525)+1013904223)>>>0)%a.length]
const words=["a","b","c","汉","名","3","!","A","B","2"," "]
const atoms=["a","[a-c]","[^bc]","[a-b汉]","\\w","\\d","\\S","[A-Z]","(a|b)",".","(名|\\d)","(?:AB|[23])","(ab?c|汉)"]
const quantify=["","?","+","*","{0}","{2}","{1,3}","{0,4}","{2,}"]
for(let i=0;i<384;i++){
  let query=pick(["","^"])+pick(atoms)+pick(quantify)+pick(atoms)+pick(quantify)+pick(["","$"])
  if(i%3===1)query+="|"+pick(atoms)+pick(quantify)
  const exact=i%4>=2, sensitive=i%2===1
  const re=new RegExp(exact?"^(?:"+query+")$":query,sensitive?"u":"iu")
  input[2]=(exact?128:0)+(sensitive?4:0)
  input[1]=Buffer.byteLength(query)
  input.set(Buffer.from(query),259)
  for(let j=0;j<16;j++){
    const value=Array.from({length:j},()=>pick(words)).join("")
    input[0]=Buffer.byteLength(value)
    input.set(Buffer.from(value),3)
    assert.equal(main(),Number(re.test(value)),JSON.stringify({i,value,query,exact,sensitive}))
    n++
  }
}
console.log("ok ",n,"grid regex cases compared to JS Unicode RegExp")
