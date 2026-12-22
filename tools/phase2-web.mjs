// Embed only the three programs runnable in a regular offline tab.
import {readFileSync as read,writeFileSync,mkdirSync} from "node:fs"
import {join} from "node:path"
const [dir,out]=process.argv.slice(2)
const base="examples/phase2/"
const html=read(base+"workbench.html","utf8")
const js=read(base+"workbench.mjs","utf8")
mkdirSync(out)
for(const variant of ["debug","release"]){
  const images={raster:read("ui/web/software-basic.wasm").toString("base64")}
  for(const app of ["documents","timeline","frames"])
    images[app]=read(join(dir,variant,"wasm32",app+".wasm")).toString("base64")
  for(const mode of ["self","system"]){
    const script="const mode="+JSON.stringify(mode)+",images="+JSON.stringify(images)+"\n"+js
    const page=html.replace("/*SCRIPT*/",()=>script)
    writeFileSync(join(out,variant+"-"+mode+".html"),page,{flag:"wx"})
  }
}
