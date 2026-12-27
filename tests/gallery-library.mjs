import {strict as assert} from "node:assert"
import {readFileSync} from "node:fs"
import {openCompiler} from "../web/compiler.mjs"
import {sceneSource} from "../tools/ui-scene.mjs"
import {wasmRunner} from "../web/wasm-transport.mjs"
import {createRenderer} from "../ui/web/runtime.mjs"
import {scenarios} from "../tools/gallery-samples.mjs"
import {course,chapters} from "../tools/gallery-course.mjs"
const path=name=>new URL("../"+name,import.meta.url)
const read=name=>readFileSync(path(name))
const compile=await openCompiler(read("bin/jalc.wasm"))
const options={release:true,stdlib:read("stdlib/Std.UI.jalpkg")}
// A saved language exercise runs through jal run, without any UI host.
const stdlib=read("stdlib/Std.jalpkg")
const programs=scenarios()
for(const {title,source,result,modified,output} of course){
  for(const [code,expected] of [[source,result],[modified,output]])for(const release of [false,true]){
    const mod=new WebAssembly.Module(compile(code,"wasm32",{release,stdlib}))
    const {status,bytes}=wasmRunner(mod).run([])
    assert.equal(status,0,title)
    assert.equal(Buffer.from(bytes).toString().replace(/\n$/,""),expected,title)
  }
}
const names=read("docs/ui-catalogue.tsv").toString().trim().split("\n").slice(1).map(line=>line.split("\t")[0])
const scene=compile(sceneSource(path("gallery.jalproj")),"wasm32",options)
for(const [width,height] of [[1280,800],[280,480],[520,306],[900,560]]){
  const render=createRenderer(scene,read("ui/web/software.wasm"),Buffer.alloc(264192).fill(255,2048,2052))
  let controls,pixels,animated,subject=""
  const node=id=>controls.find(c=>c.id===id)
  function send(kind=1,x=0,text="",y=0){
    try{
      const frame=render({width,height,scale:0.5,flags:32,kind,x,y,text})
      animated=frame.animated
      controls=frame.controls
      pixels=frame.pixels
      const ids=new Set()
      for(const c of controls){
        assert(!ids.has(c.id),"duplicate "+c.id)
        ids.add(c.id)
        assert(c.x+c.w<=width&&c.y+c.h<=height,"overflow "+c.id)
      }
    }catch(err){console.error({width,height,subject,kind,x});throw err}
  }
  const click=id=>{assert(node(id),subject+" missing "+id);send(6,id)}
  send()
  if(node(7))assert.equal(node(7).name,String(names.length))
  click(902)
  const paragraph=id=>controls.filter(c=>c.id>=id&&c.id<id+10).map(c=>c.name).join("")
  const directory=!!node(940)
  for(const [i,{title,concept,source,tip,result,answer,modified,term,output,why,line}] of course.entries()){
    subject=title
    if(i)click(932)
    assert.equal(node(930).name,title)
    assert.equal(paragraph(1240),concept)
    assert.equal(node(933)?.name??paragraph(1250),tip)
    assert.equal(!!(node(931).flags&1),i===0)
    assert.equal(!!(node(932).flags&1),i===course.length-1)
    assert(node(947).flags&2)
    assert(!node(935))
    assert.equal(node(937).value,source)
    click(934)
    assert.equal(node(935).name,result)
    assert.equal(paragraph(1260),answer)
    if(node(926)){send(10,34);send(10,33)}
    click(948)
    assert(node(948).flags&2)
    assert(!node(935))
    assert.equal(node(937).value,modified)
    assert(node(925).value.includes(modified.split("\n")[line-1].trim()),title+" edited line not visible")
    click(934)
    assert.equal(node(935).name,output)
    assert.equal(paragraph(1260),why)
    click(949)
    if(i+1===course.length){
      click(60)
      if(!node(902))click(4)
      click(902)
    }else{
      assert.equal(node(1180).name,term)
      click(1100)
    }
    assert.equal(node(937).value,modified)
    assert.equal(node(935).name,output)
    click(947)
    assert.equal(node(937).value,source)
    assert(!node(935))
  }
  send(10,39)
  assert.equal(node(930).name,course.at(-1).title)
  send(10,37)
  assert.equal(node(930).name,course.at(-2).title)
  if(directory){click(940);send(10,27);assert(node(930))}
  for(const [k,unit] of chapters.entries()){
    if(directory)click(940)
    click(980+k)
    const i=course.findIndex(c=>c.unit===unit)+1
    click(950+i)
    assert.equal(node(930).name,course[i].title)
  }
  click(900)
  for(const name of names){
    subject=name
    if(!node(5))click(3)
    send(7,5,name)
    assert.equal(node(30).name,name)
    click(30)
    assert.equal(node(9).name,name)
    if(width===1280)assert(node(942)?.name&&!node(929),name)
    assert(controls.some(c=>c.id>=91&&c.id<900&&[3,4,5,9,10,11,12].includes(c.role)&&!(c.flags&1)),name+" has no demo action")
    // A reset button alone cannot qualify as an interactive example.
    const state=()=>JSON.stringify(controls.filter(c=>c.id>=90&&c.id<900))
    // Settle entrance animations before checking the effect of a user action.
    if(animated)send(17,650)
    const initial=state(),image=Buffer.from(pixels)
    const different=()=>initial!==state()||!image.equals(new Uint8Array(pixels.buffer,pixels.byteOffset,pixels.byteLength))
    let changed=false
    if(name==="InkCanvas"){
      const {x,w}=node(9),y=Math.floor((node(910).y+36+node(90).y)/2)
      send(11,x+35,"",y)
      send(16,x+w-35,"",y+20)
      send(12,x+w-35,"",y+20)
      changed=different()
    }
    for(const c of [...controls]){
      if(c.id<91||c.id>=900||(c.flags&1)||!node(c.id))continue
      if(c.role===5)send(7,c.id,"42")
      else if([3,4,9,10,11,12].includes(c.role))click(c.id)
      else continue
      if(animated||name==="SplashScreen")send(17,650)
      changed||=different()
    }
    assert(changed,name+" failed to respond at "+width+"x"+height)
    if(node(90))click(90)
    for(const id of [911,912]){
      click(id)
      const program=programs.get(name)
      assert(node(928).name.startsWith(name+".jal"),name)
      assert.equal(node(927).value,program.source,name)
      if(node(929))assert.equal(node(929).name,node(929).w<360?program.title:id===911?program.drawTip:program.eventTip,name)
      assert(node(925).value.includes(id===911?"draw(":"onEvent("),name)
      if(width===1280)assert(node(929)?.name&&!node(942),name)
      assert(node(1050),name)
      const passage=node(925)
      if(width<=520)assert(passage,name)
      if(passage){
        assert.equal(passage.role,1,name)
        assert.equal(passage.flags&128,128,name)
        assert(Buffer.byteLength(passage.value)<=4096,name)
        const rows=controls.filter(c=>c.id>=1050&&c.id<1082)
        assert.equal(rows.map(c=>c.name).join(""),passage.value.replaceAll("\n",""),name)
      }
      for(const c of controls.filter(c=>c.id>=1050&&c.id<1082)){
        assert.equal(c.parent,passage?925:1,name)
        assert.equal(c.flags&128,128,name)
        assert.match(c.value,/^JAL1[A-F0-9]{96}[A-P]+$/,name)
        assert.equal(c.value.length,100+Buffer.byteLength(c.name),name)
      }
      if(node(926)){send(10,34);send(10,33)}
    }
    click(910)
    assert(!node(925)&&!node(1050),name)
  }
  console.log("ok",width,height,names.length,"controls, source tabs, actions and",course.length,"lessons")
}
