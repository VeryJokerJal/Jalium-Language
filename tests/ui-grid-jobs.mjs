// Drive a real import/export one callback at a time. Each call returns to
// the host before another chunk is requested, including the bounds pass.
import {readFileSync} from "node:fs"
import assert from "node:assert/strict"
import {openCompiler} from "../web/compiler.mjs"
import {sceneMemory} from "../ui/web/runtime.mjs"

const read=name=>readFileSync(new URL("../"+name,import.meta.url))
const cc=await openCompiler(read("bin/jalc.wasm"))
const stdlib=read("stdlib/Std.UI.jalpkg")
const source=String.raw`use Std.UI.GridState as G;
use Std.UI.GridEvents as E;
use Std.UI.GridFiles as F;
use Std.UI.GridBinding as J;
use Std.UI.GridSelection as A;
use Std.UI.GridClipboard as C;
use Std.UI.DataGrid;
use Std.UI.Motion as M;
use Std.Convert;
buffer s[1601200]:u32;
buffer cells[1200024];
buffer data[1200000];
buffer ids[50000]:u32;
buffer paths[512];
buffer work[1040];
buffer json[160];
buffer out[2400000];
opts() noalloc=C.Options(A.allData,44,C.headers|C.selected);
init()? noalloc = {
    do G.init(edit s,DataGrid.Table(50000,2,12,128),50000)?;
    do G.configure(edit s,0,G.Column(G.number,G.enabledColumn,G.fixed,90,40,240))?;
    do J.setPath(edit paths,0,"id")?;
    do J.setPath(edit paths,1,"note")?;
    each c<2 {
        p=c*12;q=c*256;size=paths[q];
        each j<size+1 {cells[p+j]->paths[q+j];}
    }
    each i<50000 {
        p=(i+1)*24;
        n=Convert.formatInto(edit cells[p+1..p+12],i+1)?;
        cells[p]->n;
        cells[p+12]->3;cells[p+13]->65+i%26;cells[p+14]->34;cells[p+15]->10;
    }
    do A.all(edit s,A.allData,A.select)?;
    0;
}
verify() noalloc = {
    each i<50000 {
        when ids[i]!=i+1 {true=>1;}
        each j<2 {
            p=i*24+j*12;k=p+24;
            when cells[k]!=data[p] or cells[k+1..k+1+cells[k]]!=data[p+1..p+1+data[p]] {true=>2;}
        }
    }
    0;
}
main noalloc = {
    cmd=M._get(0);token=M._get(1);size=M._get(2);limit=M._get(3);
    cmd==0=>init()?;
    cmd==1=>F.beginExport(edit s,opts())?;
    cmd==2=>F.beginJson(edit s,edit json,out[0..size])?;
    cmd==3=>{F.cancel(edit s,token)=>0;1;}
    cmd==4=>verify();
    do E.clear(edit s)?;
    phase={cmd==5=>F.exportRows(edit s,edit out,edit json,cells,ids[0..0],work[0..0],opts(),F.json,token,limit)?;
        F.readJson(edit s,edit data,edit ids,edit json,edit work,out[0..size],paths,"",token,limit)?;};
    phase==F.cancelled=>phase;
    info=F.result(s);
    do M._set(4,info.done);do M._set(5,info.total);do M._set(6,info.row);do M._set(7,s[G.inspectColumn]);
    when phase!=F.failed {
        event=E.take(edit s)?;
        event.kind!=E.progress or event.detail!=info.done or E.count(s)!=0=>255;
    }
    phase;
}`
for(const release of [false,true]){
  const image=cc(source,"wasm32",{stdlib,release})
  const {main,memory}=new WebAssembly.Instance(new WebAssembly.Module(sceneMemory(image)),{env:{sys:()=>assert.fail()}}).exports
  const io=new Uint32Array(memory.buffer,1048576+4160+262144,8)
  let size=0, callbacks=0
  const run=(cmd,token=0,limit=97)=>{
    io.set([cmd,token,size,limit])
    return main()
  }
  assert.equal(run(0),0)
  for(const start of [1,2]){
    const step=start+4
    const first=run(start)
    assert.equal(run(step,first),3-start)
    assert.equal(run(3,first),0)
    const next=run(start)
    assert.notEqual(next,first)
    assert.equal(run(step,first),4)
    let done=0,rows=0
    for(;;){
      const limit=97+callbacks%31
      const phase=run(step,next,limit)
      callbacks++
      assert([3-start,3].includes(phase),"job status "+phase)
      const [, , , ,progress,total,count,bytes]=io
      assert.equal(total,start===1?100000:size)
      assert(progress>done&&progress<=total)
      assert(count>=rows&&count-rows<=limit)
      if(start===1)assert(progress-done<=limit)
      done=progress;rows=count
      if(phase===3){
        assert.equal(progress,total)
        assert.equal(rows,50000)
        if(start===1)size=bytes
        break
      }
    }
  }
  assert.equal(run(4),0)
  console.log("ok  50k selected rows",release?"release":"debug",callbacks,"bounded callbacks,",size,"bytes, cancellation, retry and lossless JSON round trip")
}
