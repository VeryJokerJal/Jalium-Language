// Extend the installed Std2 package. Use its byte lengths, never search
// module bodies for delimiters. Re-encoding checks the whole input.
import {readFileSync as read,readdirSync,writeFileSync} from "node:fs"
import {strict as assert} from "node:assert"
import {packStandard,unpack} from "./standard-package.mjs"

const path=name=>new URL("../stdlib/"+name,import.meta.url)
const [option,...roots]=process.argv.slice(2)
assert(!option||option==="--check"&&!roots.length||option==="--select"&&roots.length,
       "Usage: node tools/pack-ui.mjs [--check | --select Std.Module ...]")
const sources=unpack(read(path("Std.jalpkg")))
for(const name of readdirSync(path("ui/")).filter(name=>name.endsWith(".jal")).sort())
  // The Std2 reader accepts 256 KiB. Preserve line numbers and module
  // declarations, elide indents inside functions and comment-only lines.
  sources.push(Buffer.from(read(path("ui/"+name),"utf8").replace(/^ +\/\/[^\n]*|^ {8,}/gm,"")))
const {bytes,catalogue}=packStandard(sources,option==="--select"?roots:undefined)
if(option==="--select"){
  process.stdout.write(bytes)
}else{
  catalogue.milestone="M16"
  catalogue.compatibility="docs/stdlib-m16.md"
  catalogue.modules["Std.UI.Materials"].capabilities=["backdrop","liquid-glass","shadow"]
  catalogue.modules["Std.UI.Animation"].capabilities=["frame-clock"]
  catalogue.modules["Std.UI.Accessibility"].capabilities=["semantic-controls","ime"]
  catalogue.modules["Std.UI.Input"].capabilities=["pointer","keyboard","touch"]
  catalogue.modules["Std.UI.Window"].capabilities=["byte-io","window","lifecycle"]
  catalogue.modules["Std.UI.Documents"].capabilities=["user-selected-text"]
  catalogue.modules["Std.UI.Widgets"].capabilities=["semantic-controls","pointer","keyboard","ime"]
  for (const name of ["Surfaces","Panels","Inspector","Workspace","Bars","Forms","Presenters","DataViews","Graphics","Plots","QRCode","Editing"])
    catalogue.modules["Std.UI."+name].capabilities=["drawn-controls"]
  const index=Buffer.from(JSON.stringify(catalogue,null,2)+"\n")
  for(const [name,data] of [["Std.UI.jalpkg",bytes],["Std.UI.index.json",index]]){
    if(option==="--check")assert(data.equals(read(path(name))),"Stale "+name)
    else writeFileSync(path(name),data)
  }
}
