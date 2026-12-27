// Derive the window-bound JAL entry points from the public drawing signatures.
// Each call forwards the original views and errors. No runtime reflection,
// heap allocation, JS host dependency, or second implementation of a control.
import assert from "node:assert/strict"
import {readFileSync as read,writeFileSync} from "node:fs"

const aliases={
  "Platform.surface":"serviceSurface","WebView.page":"webPage",
  "Components.menu":"menuList","Plots.segment":"plotSegment",
  "Feedback.focus":"focusRing",
  "Feedback.error":"fieldError",
  "Commands.item":"menuItem",
  "Charts.select":"selectPoint","Charts.toggle":"toggleSeries","Charts.cursor":"chartCursor",
  "DataGrid.drawPane":"gridPane","DataGrid.updatePane":"gridPaneInput",
  "DataGrid.drawColumns":"gridColumns","DataGrid.draw":"dataGrid",
  "DataGrid.indicator":"columnIndicator","DataGrid.cellView":"gridCell",
  "ColorPicker.draw":"colorPicker","ColorPicker.preview":"colorPreview",
  "DevTools.command":"inspectCommand","DevTools.treeView":"inspectTree",
  "DevTools.name":"inspectName","DevTools.graph":"frameGraph",
  "Docking.indicator":"dockIndicator","Docking.strip":"dockStrip",
  "FontDialog.draw":"fontDialog","FontDialog.preview":"fontPreview",
  "HexEditor.draw":"hexEditor","HexEditor.drawRange":"hexEditorRange","Ink.draw":"ink","Materials.draw":"material",
  "Mermaid.draw":"mermaid","Markdown.image":"markdownImage","Markdown.page":"markdown",
  "Navigation.strip":"navigation","Plots.grid":"plotGrid",
  "QRCode.draw":"qrCode","Reader.view":"document","Shapes.image":"scaledImage",
  "Syntax.label":"syntaxLabel","Syntax.line":"syntaxLine","TextEffects.draw":"animatedText",
  "TreeView.draw":"treeView","TreeView.row":"treeRow","WebView.draw":"webView",
  "TreeDataGrid.draw":"treeDataGrid","Terminal.draw":"terminal","PropertyGrid.row":"propertyRow",
  "PropertyGrid.draw":"propertyGrid","DiffViewer.draw":"diffViewer","Platform.webView":"webSurface",
  "MapView.route":"mapRoute","MapView.handle":"mapInput","ScrollViewer.track":"scrollTrack",
  "TreeSelector.popup":"treePopup","TreeSelector.anchor":"treeSelector",
  "DevTools.pick":"inspectPick",
}
const drawDst=new Set("Accessibility Animation Bars Components DataViews Drawing Graphics Ink Materials Panels Plots QRCode Widgets".split(" "))
const drawSpecial=new Set("ColorPicker.preview Documents.open Documents.save Surfaces.mapLayer Surfaces.video Surfaces.videoSurface".split(" "))
const skip=new Set("Drawing.beginFrame Controls.begin".split(" "))
const lower=name=>name[0].toLowerCase()+name.slice(1)
export function viewBindings(modules){
  const out=new Map()
  for(const [path,m] of Object.entries(modules)){
    if(!path.startsWith("Std.UI.")||path==="Std.UI.View")continue
    const mod=path.slice(7)
    for(const signature of m.functions){
      const [,fn,args]=signature.match(/^(\w+)\(([^)]*)\)/)
      const key=mod+"."+fn
      if(skip.has(key))continue
      const params=args.split(",").map(raw=>{
        const [,edit,name,type]=raw.match(/^(edit )?(\w+)(?::(.+))?$/)??[]
        const local=m.records.includes(type)?mod+"."+type:type
        const decl=(edit??"")+name+(local?":"+local:"")
        const tree=name==="tree"&&type==="[u32]"
        const frame=type==="[u8]"&&(name==="frame"||name==="dst"&&(drawDst.has(mod)||drawSpecial.has(key)))
        const style=local==="Widgets.Style"
        const context=tree?"_viewNodes":frame?"_viewBytes":style?"style()":null
        return {name,decl,context,value:(edit??"")+(context??name),write:!!edit&&(tree||frame)}
      })
      if(!params.some(p=>p.context?.startsWith("_view")))continue
      assert(signature.endsWith(")? noalloc"),signature)
      const name=aliases[key]??(fn==="update"?lower(mod)+"Input":fn)
      const nested=params.some(p=>p.name==="parent")
      const hidden=p=>p.context||nested&&(p.name==="parent"||p.name==="flags")
      out.set(key,{mod,fn,name,params,nested,hidden})
    }
  }
  return out
}

export function buildView(modules,check,debug=false){
  const bindings=viewBindings(modules)
  const deps=new Set(["Window","Controls","Drawing","Layout","Widgets","Theme","Accessibility"])
  const members=new Set()
  let body=""
  for(const [key,{mod,fn,name,params,nested,hidden}] of bindings){
    deps.add(mod)
    for(const p of params){
      const dep=p.decl.match(/:(\w+)\./)?.[1]
      if(dep)deps.add(dep)
    }
    const variants=nested?[false,true]:[false]
    for(const full of variants){
      if(key==="Widgets.button"&&!full)continue
      const method=name+(full?"In":"")
      assert(!members.has(method),"Duplicate "+key+" as "+method)
      members.add(method)
      const args=params.filter(p=>!(full?p.context:hidden(p))).map(p=>p.decl)
      const call=params.map(p=>!full&&!p.context&&hidden(p)?"0":p.value)
      body+="    "+method+"("+args.join(",")+")? noalloc = {\n"
      if(params.some(p=>p.write))body+="        do _ready()?;\n"
      body+="        "+key+"("+call.join(",")+")?;\n    }\n"
    }
  }
  const template=new URL("../ui/scene/view.jal",import.meta.url)
  const file=new URL("../stdlib/ui/View.jal",import.meta.url)
  const imports="    use Memory;\n"+(debug?"    use Text;\n    use Convert;\n":"")
  const state=debug?"    buffer _viewOpen[13745]:u32;\n    buffer _debugText[8192];":"    buffer _viewOpen[1]:u32;"
  const hooks=debug?["devtools","inspector","inspector-box","inspector-view","debug-surface"].map(name=>
    read(new URL("../ui/scene/"+name+".jal",import.meta.url),"utf8").replaceAll("\r","")).join("\n"):""
  const src="module UI.View {\n    use System;\n"+imports+[...deps].sort().map(d=>"    use UI."+d+";\n").join("")+
    "\n    // Generated by tools/ui-view.mjs from ui/scene/view.jal and the control APIs.\n"+
    read(template,"utf8").replaceAll("\r","").replace("    // @state",state)
      .replace(/    \/\/ @normal\n([\s\S]*?)    \/\/ @end\n/g,debug?"":"$1")
      .replace("    // @controls",body)+hooks+"}\n"
  // Reserve disjoint JUI1 frame and tree ranges without taking two more
  // application buffer slots. Normal View calls retain the 256 KiB limit.
  if(debug)return Buffer.from(src.replace("buffer _viewBytes[262144]","buffer _viewBytes[327680]")
    .replaceAll("_viewBytes.size","262144")
    .replace(/edit _viewBytes(?=,|\))/g,"edit _viewBytes[0..262144]")
    .replaceAll("_toolBytes","_viewBytes[262144..327680]")
    .replaceAll("_toolNodes","_viewOpen[7600..13745]"))
  if(check)assert.equal(read(file,"utf8"),src,"Stale Std.UI.View")
  else writeFileSync(file,src)
  return Buffer.from(src)
}
