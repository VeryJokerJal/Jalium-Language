// Produce a fully offline source companion. Use the Gallery's own dispatch
// for navigation and code selection so no second registry is needed.
import {readFileSync,writeFileSync,mkdirSync} from "node:fs"
import {dirname,join} from "node:path"
import {strict as assert} from "node:assert"
import {openCompiler,joinSources,projectPaths} from "../web/compiler.mjs"
import {entries} from "./gallery-grammar.mjs"
import {course,courseGuide} from "./gallery-course.mjs"
import {createRenderer} from "../ui/web/runtime.mjs"
const dir=process.argv[2]
if(!dir)throw Error("Usage: node tools/export-gallery.mjs NEW_DIRECTORY")
const path=name=>new URL("../"+name,import.meta.url)
const read=name=>readFileSync(path(name))
const text=name=>read(name).toString().replace(/\r\n/g,"\n")
const manifest=read("gallery.jalproj")
const files=projectPaths(manifest)
const units=files.map(read)
const source=joinSources(units)
const compile=await openCompiler(read("bin/jalc.wasm"))
const build=src=>compile(src,"wasm32",{stdlib:read("stdlib/Std.UI.jalpkg"),release:true})
const render=createRenderer(build(source),read("ui/web/software.wasm"),Buffer.alloc(264192))
let controls
function send(kind=1,x=0,text=""){
  controls=render({width:1280,height:800,flags:32,kind,x,text,scale:0.5}).controls
}
const get=id=>controls.find(c=>c.id===id)
function click(id){assert(get(id));send(6,id)}
function lesson(id,file){
  click(id)
  const code=get(927).value
  const fn=id===911?"draw":"onEvent"
  const start=code.indexOf("\n"+fn+"(")+1
  const end=code.indexOf("\n}\n",start)+2
  assert(start>0&&end>start&&get(928).name.startsWith(file),file)
  assert.doesNotMatch(code,/isType\(|indexState|category\(\)/)
  const line=code.slice(0,start).split("\n").length
  const link="["+file+"]("+file+") 第 "+line+" 行"
  return {code,section:"## "+get(id).name+"\n\n"+get(929).name+"\n\n"+link+"\n\n~~~jalium\n"+code.slice(start,end)+"\n~~~\n"}
}
send()
mkdirSync(dir)
const write=(file,data)=>writeFileSync(join(dir,file),data,{flag:"wx"})
for(const folder of ["controls","lessons","grammar"])mkdirSync(join(dir,folder))
// Export the original project layout so each unit remains editable.
write("gallery.jalproj",manifest)
for(const [i,file] of files.entries()){
  mkdirSync(dirname(join(dir,file)),{recursive:true})
  write(file,units[i])
}
write("gallery/README.md",read("gallery/README.md"))
// The Gallery guide also links to a host-provided unit outside the manifest.
mkdirSync(join(dir,"ui","scene"),{recursive:true})
write("ui/scene/devtools.jal",read("ui/scene/devtools.jal"))
let index="# Jalium UI Mini\n\n每个控件都有可单独编译的场景示例。相关部件可以共用同一个场景。平台控件会根据宿主报告的能力显示“系统接口”或“本地预览”。具体可用性取决于设备、应用配置和用户授权。\n\n在 Jalium 项目根目录运行 `jal ui check controls/PieChart.jal` 检查示例，按实际存放位置调整路径。[完整 Gallery 工程](gallery.jalproj)按清单顺序引用所有源文件。[源码说明](gallery/README.md)列出了各页面的位置。用同一版工具链执行 `jal ui check gallery.jalproj`，移动工程时请保留相对路径。\n\n## 控件教程\n\n"
const names=[]
const total=Number(get(7).name)
if(get(23))send(8,23)
for(;;){
  // Page the actual scrollbar. Partially visible rows may occur on both pages.
  const before=names.length
  for(const row of controls)if(row.id>=30&&row.id<50&&!names.includes(row.name))names.push(row.name)
  if(names.length>=total)break
  assert(get(23)&&names.length>before,"Gallery directory stopped advancing")
  send(10,34) // PageDown
}
if(get(23))send(9,23)
assert.equal(new Set(names).size,total)
for(const name of names){
  assert(/^\w+$/.test(name))
  send(7,5,name);click(30)
  assert.equal(get(9).name,name)
  const tag=get(8).name+" / "+get(11).name
  index+="- ["+name+"](controls/"+name+".md)  "+tag+"\n"
  const file=name+".jal"
  const draw=lesson(911,file),event=lesson(912,file)
  assert.equal(draw.code,event.code,name)
  build(draw.code)
  const intro="# "+name+"\n\n"+tag+"\n\n[完整示例 "+get(928).name+"]("+file+")\n\n"
  write("controls/"+file,draw.code)
  write("controls/"+name+".md",intro+draw.section+"\n"+event.section)
}
write("lessons/README.md",courseGuide(true))
index+="\n## [JAL 编程入门](lessons/README.md)\n\n每课有两份可运行源码，先预测输出，再到讲解页核对。\n"
for(const [i,c] of course.entries()){
  if(!i||course[i-1].unit!==c.unit)index+="\n### "+c.unit+"\n\n"
  const file="lessons/"+c.number
  build(c.source)
  build(c.modified)
  write(file+".jal",c.source)
  write(file+"-practice.jal",c.modified)
  index+="- ["+c.title+"](lessons/README.md#lesson-"+c.number+") · [原例]("+file+".jal) · [练习版]("+file+"-practice.jal)\n"
}
write("grammar/README.md",text("docs/jal-grammar.zh-CN.md"))
index+="\n## [关键字与符号手册](grammar/README.md)\n\n按手册编号打开独立源码。需要标准输入时，按手册给出的内容输入。\n"
for(const [i,e] of entries.entries()){
  const number=String(i+1).padStart(3,"0")
  const file="grammar/"+number+".jal"
  build(e.source)
  write(file,e.source)
  if(entries[i-1]?.section!==e.section)index+="\n### "+e.section+"\n\n"
  index+="- ["+number+"　"+e.title+"]("+file+")　"+(e.term==="\x60"?"<code>&#96;</code>":"\x60"+e.term+"\x60")+"\n"
}
index+="\n## 独立控件示例\n\n"
click(901)
for(const [i,title] of ["Button","TextBox","ToggleButton","ToggleSwitch","CheckBox","RadioButton","Segment","Slider","ProgressBar"].entries()){
  click(10+i)
  const code=get(83).value,file="0"+(i+1)+"-"+title+".jal"
  build(code)
  write(file,code)
  index+="- ["+title+"]("+file+")\n"
  click(4)
}
write("README.md",index)
console.log("Exported",names.length,"control tutorials and",names.length+9+2*course.length+entries.length,"standalone files and a",files.length,"file Gallery project")
