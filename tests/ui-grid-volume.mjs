// A real large model, separate from the seven-ISA suite so the small
// instruction-level emulators need not walk a multi-megabyte dataset.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {openCompiler} from "../web/compiler.mjs"

const read=path=>readFileSync(new URL("../"+path,import.meta.url))
const compile=await openCompiler(read("bin/jalc.wasm"))
const source=`use Std.UI.DataGrid as G;
use Std.UI.Layout as L;
use Std.UI.Controls as C;
use Std.UI.Widgets as W;
use Std.UI.Drawing as D;
buffer tree[6145]:u32;
buffer frame[131072];
buffer cells[4800048];
buffer rows[100000]:u32;
buffer scratch[100000]:u32;
buffer kinds[12]:u32;
buffer weights[6]:u32;
main noalloc = {
    t=G.Table(100000,12,4,20);
    each c<12 {cells[c*4] -> 1;cells[c*4+1] -> c+65;}
    each i<100000 {
        at=(i+1)*48+8;
        cells[at] -> 1;cells[at+1] -> 48+i%10;
    }
    kinds[2] -> G.number;
    do G.identity(edit rows,100000)?;
    do G.sort(edit rows,edit scratch,cells,t,2,true,true)?;
    rows[0]!=9 or rows[9999]!=99999 or rows[99999]!=99990=>1;
    total=G.summary(rows,cells,t,2)?;
    total.sum!=450000 or total.count!=100000=>2;
    count=G.filterRows(edit scratch,rows,cells,t,2,G.between,"",false,4,6)?;
    count!=30000 or scratch[0]!=6 or scratch[count-1]!=99994=>3;
    each i<6 {weights[i] -> 1;}
    each i<64 {
        do D.beginFrame(edit frame,0,0xffffffff)?;
        do C.begin(edit tree)?;
        first=i*99980/63;
        v=G.View(first,rows[first+4],2,0,0);
        p=G.Pane(1,1,1,1,i%7,6);
        n=G.drawPane(edit tree,edit frame,100,0,0,L.Box(0,0,900,900),W.miniStyle(1,0)?,t,cells,rows,kinds,weights,rows[0..0],v,p,0,false,"","大表")?;
        n!=20 or C.count(tree)?!=148=>4;
    }
    0;
}`
const binary=compile(source,"wasm32",{stdlib:read("stdlib/Std.UI.jalpkg"),release:true})
const instance=new WebAssembly.Instance(new WebAssembly.Module(binary),{env:{sys:()=>assert.fail("unexpected syscall")}})
const start=performance.now()
assert.equal(instance.exports.main(),0)
console.log("ok 100,000 rows × 12 columns, stable sort, filter, summary, 64 viewports, 148 nodes per viewport,",Math.round(performance.now()-start),"ms")
