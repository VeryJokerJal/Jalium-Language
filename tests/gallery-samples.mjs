import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {scenarios} from "../tools/gallery-samples.mjs"
import {openCompiler} from "../web/compiler.mjs"
import {createRenderer} from "../ui/web/runtime.mjs"

const read=path=>readFileSync(new URL("../"+path,import.meta.url))
const samples=scenarios()
assert.equal(samples.size,read("docs/ui-catalogue.tsv").toString().trim().split("\n").length-1)
const compile=await openCompiler(read("bin/jalc.wasm"))
const options={stdlib:read("stdlib/Std.UI.jalpkg"),release:true}
const software=read("ui/web/software.wasm"),font=Buffer.alloc(264192)
// A new dispatch calls main again. The quick start must keep its state in
// the window instance and must not leak a selection into another window.
for(const file of ["docs/ui-controls.md","docs/ui-library.md"]){
  const [,code]=read(file).toString().match(/\x60{3}jalium\r?\n(use Std\.UI\.View as UI;[^\x60]+)\x60{3}/)
  const image=compile(code,"wasm32",options)
  const first=createRenderer(image,software,font),second=createRenderer(image,software,font)
  const check=(render,kind)=>render({width:560,height:400,kind,x:1}).controls[0].flags&2
  assert.deepEqual([check(first,1),check(first,6),check(first,15),check(second,1),check(first,6)],[0,2,2,0,0],file)
}
const programs=new Set(),failures=[]
for(const [name,{source,drawLine,eventLine}] of samples){
  try{
    assert.match(source.split("\n")[drawLine-1],/^draw\(/)
    assert.match(source.split("\n")[eventLine-1],/^onEvent\(/)
    assert.match(source,/use Std\.UI\.View as UI;/)
    assert.match(source,/do UI\.begin\(e\)\?;/)
    assert.match(source,/do UI\.present\(\)\?;/)
    assert.doesNotMatch(source,/\b(?:tree|frame)\b/)
    assert.doesNotMatch(source,/isType\(|indexState|category\(\)|galleryAction/)
    if(programs.has(source))continue
    programs.add(source)
    const scene=compile(source,"wasm32",options)
    for(const [width,height] of [[280,306],[280,480],[520,306],[1200,780]]){
      const demo=createRenderer(scene,software,font)
      let controls
      function send(kind=1,x=0,y=0,text=""){
        const f=demo({width,height,scale:0.5,kind,x,y,text})
        assert(f.compact)
        controls=f.controls
        assert.equal(new Set(controls.map(c=>c.id)).size,controls.length)
        for(const c of controls)assert(c.x+c.w<=width&&c.y+c.h<=height,c.name)
      }
      const get=id=>controls.find(c=>c.id===id)
      send()
      if(name==="HexEditor"){
        assert.equal(controls.filter(c=>c.role===10&&c.flags&2).map(c=>c.name).join(""),"49444154")
        assert(get(36).flags&16)
        send(8,36)
        send(10,113,2)
        assert(!(get(36).flags&16))
        send(10,113,2)
        send(6,20)
        send(10,113)
        assert(get(36).flags&2)
        send(6,36)
        send(7,10,0,"47")
        send(6,11)
        assert.equal(get(36).name,"47")
        assert(get(36).flags&16)
        assert.equal(get(37).name,"44")
        const rail=controls.find(c=>c.value.startsWith("十六进制编辑器滚动条\t"))
        assert(rail)
        send(8,rail.id)
        send(10,35)
        assert(controls.some(c=>c.value==="JAL:hex00000117"&&c.name==="FF"))
        send(6,20)
        send(7,10,0,"ab")
        send(6,11)
        assert.equal(get(20).name,"AB")
        send(8,rail.id)
        send(10,36)
        assert.equal(get(20).name,"89")
        assert.equal(get(36).name,"47")
      }
      if(name==="Calendar"){
        assert(get(44).flags&1)
        send(6,42);send(6,48)
        assert.equal(get(60).name,"2026-12-22 ~ 2026-12-23")
        send(6,49);send(6,12);send(6,24)
        assert.equal(get(60).name,"2026-12-29 ~ 2027-01-04")
        send(8,24);send(10,35,1)
        assert.equal(get(60).name,"2026-12-29 ~ 2027-01-09")
      }
      if(name==="ComboBox"){
        send(6,10);send(6,13)
        assert.equal(get(30).name,"上海")
        send(6,10);send(8,13);send(10,35)
        assert.equal(get(15).name,"扬州")
        // Enter on a focused option is a native button activation.
        send(8,15);send(6,15)
        assert.equal(get(30).name,"扬州")
      }
      if(name==="AutoCompleteBox"){
        send(8,10);send(7,10,0,"州")
        assert.equal(get(11).h,116)
        send(10,40);send(10,13)
        assert.equal(get(10).value,"苏州")
        send(7,10,0,"不在列表")
        assert.equal(get(12).name,"没有匹配的城市")
        send(10,27)
        assert(!get(11))
      }
      if(name==="TimePicker"){
        send(6,13)
        assert.equal(get(30).name,"07:55")
        send(6,14)
        assert.equal(get(30).name,"08:00")
      }
      if(name.startsWith("Swipe")){
        const b=get(60),x=b.x+b.w-15,y=b.y+12
        function settle(){for(let i=0;i<20;i++)send(17,16)}
        send(11,x,y);send(16,x-100,y)
        assert(get(60).w<b.w)
        send(13);settle()
        assert.equal(get(60).w,b.w)
        send(11,x,y);send(16,x-185,y);send(12,x-185,y);settle()
        assert.equal(get(60).name,"已完成整理周报")
        send(6,12)
        send(8,10);send(10,37,4);settle()
        assert(get(11))
        send(10,13)
        assert.equal(get(60).name,"已完成整理周报")
      }
      if(name==="NumberBox"){
        send(8,11);send(7,11,0,"13");send(10,13)
        assert.equal(get(60).name,"2")
        send(10,27)
        assert.equal(get(11).value,"2")
        send(7,11,0,"6");send(10,38)
        assert.equal(get(60).name,"7")
      }
      if(name==="ColorPicker"){
        const start=get(20).name
        send(6,11)
        assert.notEqual(get(20).name,start)
        assert.match(get(20).name,/^#[0-9A-F]{8}$/)
      }
      if(name==="ListBox"){
        send(6,12);send(6,14);send(6,34)
        assert.equal(get(31).name,"2")
        assert.equal(get(15).name,"文档与本地化")
        assert(get(12).flags&2)
        send(8,14);send(10,65,2)
        assert.equal(get(31).name,"6")
      }
      if(name==="DataGrid"){
        const center=id=>{const c=get(id);return [c.x+c.w/2|0,c.y+c.h/2|0]}
        const click=id=>{const p=center(id);send(11,...p);send(12,...p)}
        assert.equal(get(137).name,"铅笔")
        send(8,101)
        click(153)
        assert.equal(get(137).name,"信封")
        click(139)
        assert.equal(get(60).name,"已复核 0 / 3")
        send(10,32)
        assert.equal(get(60).name,"已复核 1 / 3")
        const [x,y]=center(152),end=get(154).x+get(154).w-6
        send(11,x,y);send(16,end,y);send(12,end,y)
        assert.equal(get(154).name,"物料")
        assert.equal(get(139).name,"信封")
        click(152)
        assert.equal(get(139).name,"纸张")
        assert.equal(get(148).name,"1")
      }
      if(name==="DataGridCheckBoxColumn"){
        const a=get(12),b=get(14)
        assert.equal(get(16).name,"铅笔")
        send(6,13)
        assert.equal(get(16).name,"信封")
        assert.equal(get(18).flags&2,2)
        send(6,18)
        assert.equal(get(18).flags&2,0)
        send(11,a.x+24,a.y-16)
        send(16,b.x+24,b.y-16)
        send(12,b.x+24,b.y-16)
        assert(get(12).x>get(14).x)
        send(8,16)
        send(10,37)
        assert(get(18).flags&4)
        send(6,13)
        assert.equal(get(16).name,"纸张")
        assert.equal(get(26).flags&2,0)
      }
      if(["LineChart","BarChart","ChartPlotView"].includes(name)){
        function settle(){for(let i=0;i<40;i++)send(17,16)}
        settle()
        assert.equal(Array.from({length:7},(_,i)=>get(30+i)?.name).join(""),"一二三四五六日")
        send(8,40);send(10,39);send(10,32);settle()
        assert.equal(get(41).name,"32")
        assert.equal(get(10).name,"当天 +5")
        send(6,10);settle()
        assert.equal(get(41).name,"37")
        const before=get(31).x
        send(10,187);settle()
        assert.notEqual(get(31).x,before)
        send(6,11);settle()
        assert.equal(get(31).x,before)
        send(10,27)
        assert.equal(get(10).name,"每天 +5")
      }
      if(name==="PieChart"){
        assert.equal(get(60).name,"100")
        assert.deepEqual([20,21,22].map(id=>get(id).name),["48%","32%","20%"])
        for(const id of [10,11,12])send(6,id)
        assert.equal(get(60).name,"103")
        send(6,12)
        assert.equal(get(22).name,"21%")
      }
      for(const c of [...controls]){
        if(!get(c.id)||c.flags&1)continue
        if(c.role===5){
          send(7,c.id,0,"杭州")
          send(7,c.id,0,"")
        }
        if([3,4,9,10,11,12].includes(c.role)){
          send(8,c.id)
          send(6,c.id)
          send(9,c.id)
        }
      }
      send(11,90,130)
      send(16,160,164)
      send(12,160,164)
      send(14,0,120)
      send(17,450)
    }
  }catch(e){
    failures.push(name+" "+e.message)
  }
}
assert.deepEqual(failures,[])
console.log("ok",samples.size,"entries,",programs.size,"distinct programs, four viewports and input events")
