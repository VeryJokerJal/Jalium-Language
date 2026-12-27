// Exercise command order, discontinuous clipping and cache reuse independently
// of the DOM, then use the same checked JAL fixture in ui-text-box.mjs.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {buildScene} from "../tools/ui-scene.mjs"
import {createRenderer} from "../ui/web/runtime.mjs"

const read=path=>readFileSync(new URL("../"+path,import.meta.url))
const source=Buffer.from(`use Std.UI.View as UI;
use Std.UI.Window as W;
use Std.UI.Layout as L;
main noalloc = {
    e=W.receive()?;
    e.kind==0 or e.kind==W.closing=>0;
    do UI.begin(e)?;
    do UI.button(1,L.Box(10,10,100,40),"第一层")?;
    when e.x!=0 {do UI.shield(L.Box(28,6,45,20),false)?;}
    do UI.button(2,L.Box(10,10,100,40),"中间层")?;
    when e.x==2 {do UI.occlude(L.Box(52,18,45,20))?;}
    do UI.button(3,L.Box(10,10,100,40),"最上层")?;
    do UI.present()?;
    0;
}`)
export const sample=await buildScene(source,"wasm32",true)

const fixture=read("tests/ui-text-box-clip.jal").toString().replace("    do UI.present()?",`
    when e.kind==1 and e.x==1 {do UI.shield(L.Box(32,40,40,30),false)?;}
    when e.kind==1 and e.x==2 {do UI.occlude(L.Box(64,60,70,32))?;}
    do UI.present()?`)
export const clipped=await buildScene(Buffer.from(fixture),"wasm32",true)

for(const file of ["software.wasm","software-basic.wasm"]){
  const render=createRenderer(sample,read("ui/web/"+file),Buffer.alloc(264192),
    {reuseControls:true,presenters:true})
  const frame=x=>render({width:320,height:200,scale:1.25,kind:1,x}).controls
  const original=frame(0)
  const first=frame(1)
  const both=frame(2)
  assert.equal(first[0].blocked,true)
  assert.equal(first[1].clipPath,undefined)
  assert.equal(both[0].blocked,true)
  assert.equal(both[1].blocked,false)
  assert.equal(both[2].clipPath,undefined)
  // Classify every sample against the original rectangle difference.
  for(const [i,node] of both.entries()){
    const rects=[...(node.clipPath||"").matchAll(/M(\d+) (\d+)H(\d+)V(\d+)H\1Z/g)]
    for(let y=0;y<40;y++)for(let x=0;x<100;x++){
      const hidden=i===0&&x>=18&&x<63&&y<16||i<2&&x>=42&&x<87&&y>=8&&y<28
      const count=i===2?1:rects.filter(([,a,b,c,d])=>x>=a&&x<c&&y>=b&&y<d).length
      assert.equal(count,Number(!hidden),file+" node "+i+" at "+x+","+y)
    }
  }
  assert.deepEqual(frame(1),first)
  assert.deepEqual(frame(0),original)
  for(const node of original)assert.equal(node.clipPath,undefined)
  const crop=createRenderer(clipped,read("ui/web/"+file),Buffer.alloc(264192),
    {reuseControls:true,presenters:true})
  const field=(x,kind=1)=>crop({width:480,height:240,scale:1.5,kind,x}).controls.find(c=>c.id===10)
  const entry=field(0)
  assert.equal(entry.field.hint,"测试裁剪范围")
  assert.equal(entry.clipPath,"inset(12px 44px 12px 80px)")
  assert.equal(field(1).blocked,undefined)
  assert.equal(field(2).clipPath,'path("M80 12H256V20H80ZM110 20H256V44H110Z")')
  assert.equal(field(0).clipPath,entry.clipPath)
  assert.equal(field(20,6).clipPath,undefined)
  assert.equal(field(20,6).clipPath,entry.clipPath)
  console.log("ok ",file,"clipped template, independent shields and occluders")
  console.log("ok ",file,"12,000 coverage samples, overlapping popups, ordered input shields and restoration")
}
