// The original monotone solver is a compact independent reference for the
// proportional fast path. Compare column offsets as well as the total.
import {readFileSync} from "node:fs"
import assert from "node:assert/strict"
import {openCompiler} from "../web/compiler.mjs"
import {sceneMemory} from "../ui/web/runtime.mjs"

const read=name=>readFileSync(new URL("../"+name,import.meta.url))
const cc=await openCompiler(read("bin/jalc.wasm"))
const stdlib=read("stdlib/Std.UI.jalpkg")
const source=`use Std.UI.GridColumns as X;
use Std.UI.GridState as G;
use Std.UI.Motion as M;
use Std.UI.DataGrid;
buffer s[5500]:u32;
main noalloc = {
    n=M._get(0);available=M._get(1);
    do G.init(edit s,DataGrid.Table(1,n,8,1),0)?;
    each i<n {
        p=G.col(i);b=2+i*7;
        s[p+G.cSizing]->M._get(b);s[p+G.cDesired]->M._get(b+1);
        s[p+G.cMinimum]->M._get(b+2);s[p+G.cMaximum]->M._get(b+3);
        s[p+G.cHeaderWidth]->M._get(b+4);s[p+G.cCellWidth]->M._get(b+5);
        s[p+G.cFlags]->M._get(b+6);
    }
    do G.reindex(edit s)?;
    result=X.distribute(edit s,available)?;
    each i<s[G.shown] {
        p=G.col(G.nextColumn(s,i));
        do M._set(2*i+2,s[p+G.cLeft]);do M._set(2*i+3,s[p+G.cActual]);
    }
    result;
}`
const unit=4194304
function reference(columns,available){
  function widths(rate){
    return columns.map(([mode,v,lo,hi,a,b])=>{
      const raw=[v,Math.max(a,b)||v,b,a,Math.floor(rate*v/unit),Math.floor(rate/unit)][mode]
      return Math.min(hi,Math.max(lo,raw))
    })
  }
  const total=rate=>widths(rate).reduce((s,x)=>s+x,0)
  let a=0,b=16385*unit
  while(a+1<b){
    const mid=Math.floor((a+b)/2)
    if(total(mid)>available)b=mid
    else a=mid
  }
  const values=widths(a),next=widths(a+1)
  let extra=Math.max(0,available-total(a)),x=0
  const result=[]
  for(const [i,w] of values.entries()){
    const add=Number(extra>0&&next[i]>w)
    result.push(x,w+add)
    x+=w+add
    extra-=add
  }
  return [x,...result]
}

for(const release of [false,true]){
  const image=cc(source,"wasm32",{stdlib,release})
  const {main,memory}=new WebAssembly.Instance(new WebAssembly.Module(sceneMemory(image)),{env:{sys:()=>assert.fail()}}).exports
  const input=new Uint32Array(memory.buffer,1048576+4160+262144,1024)
  let seed=0x28517abc,count=0
  const rand=n=>Math.floor(((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)*n)
  function verify(columns,available){
    input[0]=columns.length
    input[1]=available
    input.set(columns.flat(),2)
    const visible=columns.filter(c=>!c[6])
    const expected=reference(visible,available)
    const actual=[main(),...input.subarray(2,2+visible.length*2)]
    assert.deepEqual(actual,expected,JSON.stringify({count,columns,available}))
    count++
  }
  for(let i=0;i<1900;i++){
    const n=i%64===0?128:1+rand(20)
    const cols=Array.from({length:n},()=>{
      const lo=16+rand(250),hi=lo+rand(i%7===0?16385-lo:550)
      const mode=i%8===0?4:rand(6)
      const value=mode===5?0:i%5===0?16384:i%8===0?1:1+rand(50)
      return [mode,value,lo,hi,rand(320),rand(360),rand(6)===0?8:0]
    })
    const target=rand(n*420)
    for(const w of [target,target+1,rand(30),i%2?2147483647:n*528])verify(cols,w)
  }
  for(let i=0;i<=420;i++)verify([[4,2,50,400,0,0,0],[5,0,60,130,0,0,0]],110+i)
  console.log("ok ",count,release?"release":"debug","grid width allocations against the reference solver")
}
