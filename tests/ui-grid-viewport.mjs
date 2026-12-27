// Stress the virtualized grid through the actual command decoder, independently
// from the legacy DataGrid.Table benchmark and the desktop example.
import {readFileSync} from "node:fs"
import assert from "node:assert/strict"
import {openCompiler} from "../web/compiler.mjs"
import {createRenderer} from "../ui/web/runtime.mjs"

const read=name=>readFileSync(new URL("../"+name,import.meta.url))
const compile=await openCompiler(read("bin/jalc.wasm"))
const stdlib=read("stdlib/Std.UI.jalpkg")
const source=`use Std.UI.View as UI;
use Std.UI.GridState as G;
use Std.UI.DataGrid as D;
use Std.UI.GridLayout as L;
use Std.UI.GridPan as P;
use Std.UI.GridView as V;
use Std.UI.GridHeader as H;
use Std.UI.Drawing as Draw;
buffer cue[512];
use Std.UI.GridSelection as A;
use Std.UI.GridRows as R;
use Std.UI.GridInput as I;
use Std.UI.Layout;
use Std.UI.Window as W;
use Std.Convert;
buffer s[4201500]:u32;
buffer cells[9600096];
buffer groups[32]:u32;
buffer skin[16]:u32;
buffer buf[1152];
seed()? noalloc = {
    do G.init(edit s,D.Table(100000,12,8,32),100000)?;
    each c<12 {
        p=c*8;cells[p]->1;cells[p+1]->65+c;
        k={c==2=>G.check;c==5=>G.rating;c==4=>G.progress;c==8=>G.slider;c==11=>G.toggle;G.text;};
        do G.configure(edit s,c,G.Column(k,G.enabledColumn,G.fixed,96,16,420))?;
    }
    each i<100000 {
        p=(i+1)*96;
        each c<12 {
            at=p+c*8;cells[at]->1;cells[at+1]->48+(i+c)%7;
        }
        n=Convert.formatInto(edit buf,i+1)?;
        cells[p]->n;
        each j<n {cells[p+j+1]->buf[j];}
    }
    do R.resize(edit s,88888,76)?;
    do L.freeze(edit s,1,1,1,1)?;
    s[G.modeFlags]->I.allowFill|I.showChecks;
    do A.choose(edit s,88888,3,0)?;
    0;
}
main noalloc [ready=0] = {
    e=UI.receive()?;
    UI.closed(e)=>0;
    when ready==0 {do seed()?;}
    b=Layout.Box(0,0,e.width,e.height);
    do P.layout(edit s,b)?;
    when e.kind==W.keyDown {do L.reveal(edit s,88888,3)?;}
    when e.kind==W.scroll {do L.scroll(edit s,e.x,e.y)?;}
    do Draw.beginFrame(edit cue,0,0)?;
    H._sortFlag(edit cue,s,1,15,false)?!=0 or H._sortFlag(edit cue,s,1,15,true)?!=1000 or cue[0:le32]!=16=>3;
    count=G.realized(s);
    count>e.height/24+12=>2;
    do UI.canvas(e,count,0xfff0f0f0)?;
    do UI.gridView(edit s,edit groups,edit skin,edit buf,cells,900,b,0,"订单")?;
    do UI.present()?;
    next 1;
}`
for(const release of [false,true]){
  const app=compile(source,"wasm32",{stdlib,release})
  const render=createRenderer(app,read("ui/web/software.wasm"),new ArrayBuffer(264192))
  const run=(kind,width,height,x=0,y=0,scale=1,flags=0)=>render({kind,width,height,x,y,scale,flags})
  const normal=run(1,970,520)
  assert(normal.controls.length<214&&normal.state<24)
  const reveal=run(10,970,520)
  assert(reveal.controls.some(c=>c.name==="88889"))
  const bottom=run(14,760,540,65535,10000000)
  for(const label of ["100000","99999","1"])assert(bottom.controls.some(c=>c.name===label),label)
  const selected=run(10,428,462)
  assert(selected.controls.some(c=>c.name==="88889"))
  let max=0
  const shapes=[[18,14],[61,57],[90,38],[148,61],[288,306],[360,640],[940,640],[1280,820],[1500,960]]
  for(let i=0;i<192;i++)shapes.push([16+i*3,33+i%137])
  for(let i=0;i<shapes.length;i++){
    const [w,h]=shapes[i]
    const f=run(14,w,h,i*97%1301,i*73111%3800000,[1,1.25,1.5,2][i%4],i*4%32)
    const ids=new Set()
    for(const c of f.controls){
      assert(!ids.has(c.id)&&(!c.parent||ids.has(c.parent)))
      ids.add(c.id)
      assert(c.x>=0&&c.y>=0&&c.x+c.w<=w&&c.y+c.h<=h,JSON.stringify({w,h,c}))
      assert(c.name&&!c.name.includes("\0"))
    }
    assert(ids.size<=512)
    max=Math.max(max,f.bytes)
  }
  console.log("ok  100k × 12",release?"release":"debug",shapes.length,"decoded viewports, max",max,"bytes")
  run(4,640,480)
}
