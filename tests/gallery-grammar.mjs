import {entries,keywords,contextual,kindOf} from "../tools/gallery-grammar.mjs"
import {strict as assert} from "node:assert"
import {readFileSync} from "node:fs"
import {openCompiler} from "../web/compiler.mjs"
import {sceneSource} from "../tools/ui-scene.mjs"
import {createConsole} from "../web/console.mjs"
import {createRenderer} from "../ui/web/runtime.mjs"
const path=name=>new URL("../"+name,import.meta.url)
const read=name=>readFileSync(path(name))
const compile=await openCompiler(read("bin/jalc.wasm"))
const options={release:true,stdlib:read("stdlib/Std.UI.jalpkg")}
const inventory=new Set(entries.map(e=>e.term))
const punctuation="= := -> => () {} ; , : [] . .. // _ == != < <= > >= ! + - * / % +% -% *% & | ^ << >> .* :: ?".split(" ")
const escapes=["\\n","\\r","\\t","\\0","\\'","\\\"","\\\\","\\xHH"]
for(const word of [...keywords,...contextual,...punctuation,...escapes])assert(inventory.has(word),word)
for(let i=33;i<127;i++){
  const char=String.fromCharCode(i)
  if(!/[A-Za-z0-9]/.test(char))assert(entries.some(e=>e.term.includes(char)),char)
}
const stdlib=read("stdlib/Std.jalpkg")
for(const {term,source,output,input} of entries){
  for(const release of [false,true]){
    const mod=new WebAssembly.Module(compile(source,"wasm32",{release,stdlib}))
    const stdin=Buffer.from(input),stdout=[]
    let at=0
    const {env,flush}=createConsole({
      readInto(dst){const n=stdin.copy(dst,0,at);at+=n;return n},
      writeFrom(src){stdout.push(Buffer.from(src));return src.length}
    })
    // Unused declarations can retain their imports in debug builds.
    // Fail the test on any actual host call, including a network request.
    const offline=()=>assert.fail(term+" must run offline")
    const app=new WebAssembly.Instance(mod,{env:{...env,sys:offline,tcp:offline,mix:offline}})
    assert.equal(app.exports.main(),0,term)
    flush()
    assert.equal(Buffer.concat(stdout).toString().replace(/\n$/,""),output,term)
  }
}
const scene=compile(sceneSource(path("gallery.jalproj")),"wasm32",options)
for(const [width,height] of [[1280,800],[280,480],[520,306],[900,560],[760,540],[390,740],[360,720]]){
  const render=createRenderer(scene,read("ui/web/software.wasm"),Buffer.alloc(264192).fill(255,2048,2052))
  let controls,subject=""
  const node=id=>controls.find(c=>c.id===id)
  function send(kind=1,x=0,text="",y=0){
    try{
      const frame=render({width,height,scale:0.5,flags:32,kind,x,y,text})
      controls=frame.controls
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
  click(902)
  click(1101)
  const index=()=>{if(!node(1102))click(1104)}
  index()
  click(1112)
  assert.equal(node(1140).name,"程序结构")
  const scroll=(id,key)=>{
    if(!node(id))return
    send(8,id);send(10,key);send(9,id)
  }
  scroll(1123,35)
  const last=controls.filter(c=>c.id>=1140&&c.id<1160).at(-1)
  assert.equal(last.name,"易混写法")
  click(last.id)
  assert.equal(node(1102).value,"易混写法")
  assert.equal(node(1140).name,"import")
  click(1103)
  scroll(1123,34)
  assert.notEqual(node(1140).name,"main")
  scroll(1123,36)
  send(7,1102,"no-such-word")
  assert(node(1121))
  click(1103)
  for(const group of new Set(entries.map(e=>e.section))){
    send(7,1102,group)
    const items=entries.filter(e=>e.section===group)
    const names=new Set(controls.filter(c=>c.id>=1140&&c.id<1160).map(c=>c.name))
    scroll(1123,35)
    for(const c of controls.filter(c=>c.id>=1140&&c.id<1160))names.add(c.name)
    assert(names.has(items.at(-1).term),group)
    scroll(1123,36)
    assert.equal(node(1140).name,items[0].term,group)
  }
  send(7,1102,"失败与清理")
  assert.equal(node(1140).name,"?")
  send(8,1102)
  send(10,40)
  send(10,13)
  assert.equal(node(1180).name,"fail")
  for(const entry of entries){
    subject=entry.term
    index()
    send(7,1102,entry.term)
    assert.equal(node(1140).name,entry.term,subject)
    click(1140)
    assert.equal(node(1180).name,entry.term)
    assert.equal(node(1181).name,entry.title)
    assert.equal(node(1182).name,kindOf(entry))
    for(const [id,field] of [[1200,"meaning"],[1210,"practice"]]){
      const lines=controls.filter(c=>c.id>=id&&c.id<id+10).map(c=>c.name)
      assert.equal(lines.join(""),entry[field])
      for (const row of lines.slice(1))assert.doesNotMatch(row,/^[，。！？、：；）】》」』”’]/u,subject+" "+width+" "+field)
    }
    if(!node(1107))click(1108)
    assert.equal(node(1109).value,entry.source)
    assert.equal(node(1186)?.name??"",entry.input)
    // The final viewport is clamped, so a few previous rows can reappear.
    // Verify the exact source bytes in each window and cover the full text.
    let seen="",previous=-1
    for(;;){
      let shown=""
      for(const c of controls.filter(c=>c.id>=1050&&c.id<1100)){
        assert.match(c.value,/^JAL1[A-F0-9]{96}[A-P]+$/,subject)
        assert.equal(c.value.length,100+Buffer.byteLength(c.name),subject)
        shown+=c.name
      }
      const visible=node(925).value
      assert.equal(shown,visible.replaceAll("\n",""),subject)
      const track=node(926)?.value.split("\t")
      const end=!track||track[2]===track[3]
      const start=end?entry.source.length-visible.length:entry.source.indexOf(visible,previous+1)
      assert(start>=previous&&start<=seen.length&&entry.source.startsWith(visible,start),subject)
      seen=seen.slice(0,start)+visible
      if(end)break
      assert(start>previous,subject)
      previous=start
      scroll(926,34)
    }
    assert.equal(seen,entry.source,subject)
    scroll(926,36)
    click(1107)
    assert.equal(node(1184).name,entry.output)
  }
  index()
  click(1103)
  click(1140)
  click(1106)
  assert.equal(node(1180).name,"=")
  click(1105)
  assert.equal(node(1180).name,"main")
  click(1100)
  assert(node(930))
  console.log("ok",width,height,entries.length,"grammar programs and explanations")
}
