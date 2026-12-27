// Host selection for low-level Drawing callers, without importing View.
// Pass a new directory to keep packages for Xvfb / native host replay.
import assert from "node:assert/strict"
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs"
import {tmpdir} from "node:os"
import {join,resolve} from "node:path"
import {fileURLToPath} from "node:url"
import {execFileSync} from "node:child_process"
import {createRenderer} from "../ui/web/runtime.mjs"

const root=fileURLToPath(new URL("../",import.meta.url))
const keep=process.argv[2],out=keep?resolve(keep):mkdtempSync(join(tmpdir(),"jal-ui-render-"))
if(keep)mkdirSync(out)
const linux=existsSync(join(root,"bin/ui/linux-x64/controls.so"))
const cases={
  rect:'do D.rect(edit frame,4,5,72,48,0xff317266)?;',
  diagonal:'do D.line(edit frame,4,5,63,51,3,0xff317266)?;',
  sector:'do D.sector(edit frame,4,4,54,42,500,3000,25,0xff317266,false)?;',
  polygon:`points[2]->72;points[4]->28;points[5]->48;
    do D.clipPolygon(edit frame,4,5,72,48,points,false)?;
    do D.rect(edit frame,4,5,72,48,0xff317266)?;
    do D.restore(edit frame)?;`
}
try{
  for(const [name,op] of Object.entries(cases)){
    const input=join(out,name+".jal")
    writeFileSync(input,`use Std.UI.Window as W;
use Std.UI.Drawing as D;
buffer frame[4096];
buffer points[6]:u32;
main noalloc = {
    e=W.receive()?;
    e.kind==0 or e.kind==W.closing=>0;
    nextState={e.kind==W.click=>1;e.kind==W.activate=>0;e.state;};
    do D.beginFrame(edit frame,nextState,0xff101010)?;
    ${op}
    do W.present(frame)?;
    0;
}`)
    const bundle=target=>{
      const dest=join(out,name+"-"+target)
      execFileSync(process.execPath,["tools/ui-package.mjs",input,"--release","--target",target,"-o",dest],
        {cwd:root,windowsHide:true})
      return dest
    }
    const html=readFileSync(join(bundle("wasm32"),"index.html"),"utf8")
    const assets=JSON.parse(html.match(/const assets=(\{[^\n]+\})/)[1])
    const data=key=>Buffer.from(assets["./"+key],"base64")
    const draw=createRenderer(data("scene.wasm"),data("software.wasm"),Buffer.alloc(264192))
    const pixels=draw({width:320,height:240,scale:1.25,kind:1}).pixels
    assert.ok(pixels.some((v,i)=>i%4===1&&v>80),name)
    if(linux){
      const dest=bundle("linux-x64")
      assert.equal(existsSync(join(dest,"materials.spv")),name!=="rect",name)
    }
    console.log("ok  low-level",name,linux?"Web + Linux resources":"Web")
  }
}finally{
  if(!keep)rmSync(out,{recursive:true,force:true})
}
