// Extend the installed Std2 package. Use its byte lengths, never search
// module bodies for delimiters. Re-encoding checks the whole input.
import {readFileSync as read,readdirSync,writeFileSync} from "node:fs"
import {strict as assert} from "node:assert"
import {buildView} from "./ui-view.mjs"
import {compact,packStandard,unpack} from "./standard-package.mjs"

const path=name=>new URL("../stdlib/"+name,import.meta.url)
const [option,...roots]=process.argv.slice(2)
assert(!option||option==="--check"&&!roots.length||option==="--select"&&roots.length,
       "Usage: node tools/pack-ui.mjs [--check | --select Std.Module ...]")
const sources=unpack(read(path("Std.jalpkg")))
// Window hosts address the fixed event channel at the end of Memory.
// Keep the allocator's original upper bound and all View state separate.
const at=sources.findIndex(src=>src.toString().startsWith("module Memory {"))
const memory=sources[at].toString()
assert(memory.includes("buffer storageArena[262144]:u32;"))
const channel=read(new URL("../ui/scene/memory.jal",import.meta.url),"utf8")
// Fitted lines and 28 field defaults end at word 347245. A separate
// LocalFiles mailbox holds 16 words, 4 KiB of path and 256 KiB of data.
sources[at]=Buffer.from(memory.slice(0,-2).replace("storageArena[262144]","storageArena[413821]")
  .replaceAll("storageArena.size","262144")+channel+"}\n")
for(const name of readdirSync(path("ui/")).filter(name=>name.endsWith(".jal")&&name!=="View.jal").sort())
  sources.push(read(path("ui/"+name)))
sources.push(buildView(packStandard(sources).catalogue.modules,option!==undefined))
// Generate the public View from the original signatures. Use the SDK's
// compact representation on the wire, retaining source line numbers.
const {bytes,catalogue}=packStandard(sources.map(compact),option==="--select"?roots:undefined)
if(option==="--select"){
  process.stdout.write(bytes)
}else{
  catalogue.milestone="M16"
  catalogue.compatibility="docs/stdlib-m16.md"
  catalogue.modules["Std.UI.Materials"].capabilities=["backdrop","liquid-glass","shadow"]
  catalogue.modules["Std.UI.Animation"].capabilities=["frame-clock"]
  catalogue.modules["Std.UI.Accessibility"].capabilities=["semantic-controls","ime"]
  catalogue.modules["Std.UI.Input"].capabilities=["pointer","keyboard","touch"]
  catalogue.modules["Std.UI.Window"].capabilities=["in-process","window","lifecycle"]
  catalogue.modules["Std.UI.Documents"].capabilities=["user-selected-text"]
  catalogue.modules["Std.UI.Widgets"].capabilities=["drawn-controls","semantic-controls","pointer","keyboard","ime"]
  const add=(names,...caps)=>{
    for(const name of names.split(" ")){
      const module=catalogue.modules["Std.UI."+name]
      module.capabilities=[...new Set([...(module.capabilities??[]),...caps])]
    }
  }
  add("TextBox","drawn-controls","semantic-controls","pointer","keyboard","ime","layout")
  add("Feedback Bars Charts Diagrams DiffViewer Drawing Graphics Inspector Markdown Materials Mermaid Panels Plots Components QRCode RichText Shapes Surfaces Syntax TextEffects Workspace","drawn-controls")
  add("Calendar Choices ColorPicker Commands FontDialog DataGrid DataViews DevTools Docking Editors Fields HexEditor JsonTree MapView Navigation Overlays Platform PropertyGrid Ribbon ScrollViewer SwipeAction NumberBox Terminal TreeDataGrid TreeSelector TreeView","drawn-controls","semantic-controls")
  add("Calendar Choices ColorPicker Commands FontDialog Controls DataGrid Docking Editors Fields HexEditor JsonTree MapView Navigation Overlays PropertyGrid Ribbon ScrollViewer SwipeAction NumberBox TreeDataGrid TreeSelector TreeView","pointer","keyboard")
  add("TextBox","drawn-controls","semantic-controls","pointer","keyboard","ime","layout")
  add("Feedback Bars Charts Containers Controls DiffViewer Documents Editing Markdown Panels Components Reader RichText Shapes Surfaces Syntax TextEffects Workspace","semantic-controls")
  add("Bars Charts Containers","pointer","keyboard")
  add("Diagrams Graphics Components Reader Workspace","pointer")
  add("Terminal Reader","keyboard")
  add("Bars Charts Components DataGrid Motion NumberBox Plots ScrollViewer SwipeAction Overlays TextEffects Widgets","frame-clock")
  add("Choices Fields Editors DataGrid NumberBox NumberEditor GridEditor GridView GridPager","ime")
  add("SwipeAction","touch")
  add("Sliders ChartView SwipeItems SwipeSession NumberEditor","drawn-controls","semantic-controls","touch","pointer","keyboard","frame-clock")
  add("Ink","drawn-controls","pointer","touch")
  add("Containers Layout Panels","layout")
  add("Editing Editors Markdown Reader RichText Syntax Terminal Typography","text")
  add("View","window","lifecycle","drawn-controls","semantic-controls","pointer","keyboard","ime","frame-clock")
  add("GridView GridInput GridPan GridMotion GridHeader GridTemplates GridTotals GridPaint GridBands GridStyle GridEditor GridMenu GridPanel GridGroupPanel GridPager","drawn-controls","semantic-controls","touch","pointer","keyboard","frame-clock")
  add("GridTransfer LocalFiles","semantic-controls","host-services")
  add("LocalStreams","host-services","user-selected-text")
  add("Platform","host-services")
  add("WebView","drawn-controls","semantic-controls","pointer","keyboard","text")
  const index=Buffer.from(JSON.stringify(catalogue,null,2)+"\n")
  for(const [name,data] of [["Std.UI.jalpkg",bytes],["Std.UI.index.json",index]]){
    if(option==="--check")assert(data.equals(read(path(name))),"Stale "+name)
    else writeFileSync(path(name),data)
  }
}
