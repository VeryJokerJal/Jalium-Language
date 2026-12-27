// Each example is an ordinary, standalone JAL program. Related parts share
// a use case (for example a column header and its table). No catalogue
// state or type predicates are needed to compile the result.
import {strict as assert} from "node:assert"
import {readFileSync} from "node:fs"
import {indent, row, button, status, action, init, sample} from "./gallery-samples/kit.mjs"
import {input, range, schedule, color} from "./gallery-samples/inputs.mjs"
import {table, swipe, navigation} from "./gallery-samples/collection.mjs"
import {commandBar, fileMenu, ribbon, notice} from "./gallery-samples/commands.mjs"
import {layout, document, typography} from "./gallery-samples/content.mjs"
import {chart, shapes, effect, graphic} from "./gallery-samples/graphics.mjs"
import {service} from "./gallery-samples/platform.mjs"

const modules={Local:"WebView",TS:"TreeSelector",Ed:"Editors",Syn:"Syntax",Rich:"RichText",Shape:"Shapes",H:"Charts",Diag:"Diagrams",Flow:"Mermaid",SV:"ScrollViewer",TV:"TreeView",TG:"TreeDataGrid",JT:"JsonTree",PG:"PropertyGrid",Rib:"Ribbon",OL:"Overlays",CT:"Containers",DK:"Docking",CP:"ColorPicker",Cmd:"Commands",DG:"DataGrid",FD:"FontDialog",W:"Widgets",C:"Controls",D:"Drawing",L:"Layout",A:"Accessibility",
  P:"Plots",G:"Graphics",V:"DataViews",U:"Components",E:"Editing",B:"Bars",F:"Fields",OS:"Platform",T:"Terminal",Maps:"MapView",Nav:"Navigation",List:"Choices",
  S:"Surfaces",X:"Workspace",Z:"Panels",Anim:"Animation",
  Amount:"DecimalModel",Numeric:"DecimalText",
  Grid:"GridState",Sheet:"GridView",Gesture:"GridInput",Keys:"GridNavigation",Sort:"GridSort",Pan:"GridPan",
  Motion:"Motion",Swipe:"SwipeAction",Item:"SwipeItems",Session:"SwipeSession",Slider:"Sliders",Chart:"ChartView",
  MD:"Markdown",FX:"TextEffects",RD:"Reader",Diff:"DiffViewer",Hex:"HexEditor",Ink:"Ink"}

function example(group,name){
  if(name.startsWith("Swipe"))return swipe()
  if(group==="Menu"||name==="ToggleMenuFlyoutItem"){
    if(/^Ribbon(Quick|Tab|Contextual|Group|Gallery|$)/.test(name))return ribbon(name)
    if(/ToolBar|CommandBar/.test(name)&&!name.includes("Flyout"))return commandBar(false)
    return fileMenu(name)
  }
  if(group==="Chart")return chart(name)
  if(group==="Range"||name==="TimePicker"||name!=="ScrollDocument"&&/Scroll|Virtual/.test(name))return range(name)
  if(name==="TitleBarButton")return notice(name)
  if(group==="Date"||name==="DatePickerTextBox")return schedule(name)
  if(["Command","Check","Input"].includes(group))return input(name)
  if(group==="Color")return color(name)
  if(group==="Table"||name.startsWith("PropertyGrid"))return table(name)
  if(["List","Tree","Navigation","Dock"].includes(group))return navigation(group,name)
  if(group==="Status")return notice(name)
  if(group==="Layout")return layout(name)
  if(group==="Typography")return typography(name)
  if(group==="Document"||group==="Markdown")return document(name,group==="Markdown")
  if(group==="Shapes")return shapes(name)
  if(group==="Effects")return effect(name)
  if(group==="Diagram"||name.startsWith("MapView"))return graphic(name)
  if(group==="Service")return service(name)
  if(group==="Editors"&&name.startsWith("Hex"))return sample("PNG 字节片段","十六进制列与 ASCII 列共享选区，左侧显示书签。","点击地址或按 Ctrl+F2 切换书签，F2 跳到下一个。选择字节后可写入两位十六进制数。",
    `buffer data[280];
buffer marks[280];
buffer scratch[32];
buffer pair[4096];
buffer grab[1]:u32;
buffer press[1]:u32;
buffer first[1]:u32;
buffer cursor[4]:u32;`,
    `do UI.hexEditorRange(edit scratch,20,box,data,first[0],
    Hex.Cursor(cursor[0],0),cursor[1],cursor[3]!=0,marks)?;
cursor[3] -> 0;
text=pair[0..cursor[2]];
do UI.textBox(10,${row(0)},"两位十六进制数",text)?;
v=E.editByte(edit scratch,0,text) catch err=>256;
disabled={v==256=>A.disabled;0;};
do UI.buttonIn(11,0,disabled,${row(1)},true,"写入字节","")?;`,
    String.raw`when e.state==0 {
    do Memory.copy(edit data,"\x89PNG\r\n\x1A\n\x00\x00\x00\x0DIHDRIDAT\x78\x9C\xED\x9D")?;
    each i<256 {data[24+i] -> i;}
    do Memory.fill(edit marks[0..4],Hex.amber)?;
    do Memory.fill(edit marks[20..22],Hex.blue)?;
    do Hex.toggleBookmark(edit marks,16)?;
    cursor[0] -> 16;
    cursor[1] -> 19;
}
focus=Motion.focused();
cols=Hex.columns(box)?;
rows=Hex.visibleRows(box)?;
page=cols*rows;
at=UI.hexEditorInput(edit grab,20,box,data.size,first[0],e,focus)?;
first[0] -> at;
cell=focus>=20 and focus-20<page;
saved=Hex.bookmarkInput(edit marks,edit press,box,at,cursor[0],e,cell or focus==0)?;
jump=saved!=Hex.none;
click=e.kind==Window.action and e.x>=20 and e.x-20<page and at+e.x-20<data.size;
key=e.kind==Window.keyDown and e.x>=33 and e.x<=40 and cell;
when click {cursor[0] -> at+e.x-20;}
when key or jump {
    pos={jump=>saved;Hex.move(cursor[0],data.size,cols,rows,e.x)?;};
    cursor[0] -> pos;
    when pos<at {first[0] -> pos/cols*cols;}
    when pos>=at+page {first[0] -> (pos/cols+1-rows)*cols;}
    cursor[3] -> 1;
}
when e.state==0 or click or key or jump {
    when jump or e.state!=0 and (e.y&1)==0 {cursor[1] -> cursor[0];}
    do E.hexByte(edit pair,data[cursor[0]])?;
    cursor[2] -> 2;
}
when UI.changed(e,10) {cursor[2] -> UI.readText(e,edit pair)?;}
when UI.clicked(e,11) and UI.accepts(11)? {
    do E.editByte(edit data,cursor[0],pair[0..cursor[2]])?;
    cursor[1] -> cursor[0];
}`)
  if(group==="Editors")return sample("版本对照","对齐原文与草稿中的行，绘制增删或替换。","编辑草稿后重新比较。",
    "buffer draft[4096];\nbuffer size[1]:u32;\nbuffer beforeLines[2]:u32;\nbuffer afterLines[2]:u32;\nbuffer rows[12]:u32;\nbuffer work[8]:u32;",
    `original="周五发货";
text=draft[0..size[0]];
n=RD.lines(edit beforeLines,original)?;
m=RD.lines(edit afterLines,text)?;
result=Diff.compare(edit rows,edit work,original,
    beforeLines[0..n],text,afterLines[0..m])?;
do UI.diffViewer(20,box,original,beforeLines[0..n],text,
    afterLines[0..m],rows[0..result.rows*3],0,99)?;
do UI.textBox(10,bar,"草稿",text)?;
`,`${init('size[0] -> Memory.copy(edit draft,"周六发货")?;')}
when UI.changed(e,10) {
    size[0] -> UI.readText(e,edit draft)?;
}`)
  if(group==="Ink")return sample("签收手写板","把已记录的签名笔画裁剪到签收区域。","按下与拖动时记录点，撤销只去掉最后一笔。",
    "buffer points[1024]:u32;\nbuffer history[2]:u32;",`do UI.rounded(box.x,box.y,box.width,box.height,10,s.control)?;
do UI.ink(box,points,3,s.accent,12000)?;
${button("撤销",10,row(0))}
${button("重做",11,row(1),false)}`,`do Ink.sample(edit points,edit history,e,box)?;
${action("do Ink.undo(edit points,edit history)?;")}
${action("do Ink.redo(edit points,history)?;",11)}`)
  if(group==="Qr")return sample("自提取件码","把有效的短取件码编码到矩阵，再绘制二维码。","输入变化时检查字节长度，避免超过编码容量。",
    "buffer token[4096];\nbuffer size[1]:u32;\nbuffer qr[467];",
    `code=token[0..size[0]];
do UI.textBox(10,bar,"取件码",code)?;
when size[0]>0 and size[0]<=16 {
    do QRCode.encode(edit qr,code)?;
    do UI.qrCode(box,qr,0xff111111,0xffffffff)?;
}
when size[0]==0 or size[0]>16 {
    ${status('"请输入 1 至 16 个字节"')}
}`,`${init('size[0] -> Memory.copy(edit token,"PICKUP-018")?;')}
when UI.changed(e,10) {
    size[0] -> UI.readText(e,edit token)?;
}`)
  throw Error("Missing scenario for "+name)
}

// The exact same lines are displayed, saved, and compiled. Keep the program
// small enough for the host's 4096-byte text transfer and avoid hidden helpers.
export const main=`main noalloc = {
    e=UI.receive()?;
    UI.closed(e) => 0;
    e.width<280 or e.height<306 => 65;
    do Window.allowCompact();
    width=L.constrain(e.width-32,248,520)?;
    height=L.constrain(e.height-112,194,320)?;
    left=(e.width-width)/2;
    box=UI.box(left,48,width,height);
    bar=UI.box(left,60+height,width,40);
    do onEvent(e,box)?;
    do UI.begin(e)?;
    do UI.heading(1,UI.box(left,6,width,34),scenarioTitle)?;
    do draw(box,bar)?;
    do UI.present()?;
    0;
}
`

function program(group,name){
  const {title,drawTip,eventTip,state,draw,event}=example(group,name)
  const style=/\bs\b/.test(draw)?"s=UI.style();\n":""
  const paint=`draw(box:L.Box,bar:L.Box)? noalloc = {
${indent(style+draw)}
    0;
}
`
  const events=`onEvent(e:Window.Event,box:L.Box)? noalloc = {
${indent(event)}
    0;
}
`
  const code=paint+events+main
  const dependencies=state+"\n"+code
  const imports=["Std.UI.View as UI","Std.UI.Window"]
  for(const [alias,module] of Object.entries(modules))if(new RegExp("\\b"+alias+"\\.").test(dependencies))imports.push("Std.UI."+module+" as "+alias)
  for(const module of ["Std.UI.Theme","Std.UI.Calendar","Std.UI.QRCode","Std.Convert","Std.Memory"]){
    if(dependencies.includes(module.split(".").at(-1)+"."))imports.push(module)
  }
  const prelude=imports.map(m=>"use "+m+";\n").join("")+
    (code.includes("Convert.")?"buffer digits[32];\n":"")+state+"\n"+
    "scenarioTitle="+JSON.stringify(title)+";\n"
  assert(!/\b(?:edit )?(?:tree|frame)\b/.test(code),name+" uses unbound buffers")
  const drawLine=prelude.split("\n").length
  const eventLine=drawLine+paint.split("\n").length-1
  const source=prelude+code
  assert(Buffer.byteLength(source)<=4096,name+" exceeds document size")
  assert(!/\bisType\b|indexState|category\(|\bhub\[/.test(source),name)
  return {group,title,drawTip,eventTip,body:prelude+paint+events,drawLine,eventLine,source}
}

// Keep the registration order used by register().
// Generating lessons must work even before generated files exist.
function catalogueEntries(){
  const read=name=>readFileSync(new URL("../"+name,import.meta.url),"utf8")
  return read("examples/ui/catalogue/src/index.jal")
}
export function scenarios(registry=catalogueEntries()){
  const samples=new Map()
  for(const [,group,entries] of registry.matchAll(/addNames\(family(\w+),"([^"]+)"\)/g)){
    for(const entry of entries.split("|").filter(Boolean)){
      assert(/^\d\w+$/.test(entry),entry)
      const name=entry.slice(1)
      assert(!samples.has(name),name)
      samples.set(name,program(group,name))
    }
  }
  return samples
}
