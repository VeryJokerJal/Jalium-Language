// Produce images, validate their behavior and record the compiler that actually ran.
import assert from "node:assert/strict"
import {createHash} from "node:crypto"
import {readFileSync as read,writeFileSync,mkdirSync} from "node:fs"
import {join,dirname,resolve} from "node:path"
import {spawnSync} from "node:child_process"
import {openCompiler,targets,projectPaths,joinSources} from "../web/compiler.mjs"
import {machine} from "./isa/host.mjs"
import {socketModel} from "./isa/sockets.mjs"
import {runConsole} from "../web/console.mjs"

const dir=resolve(process.argv[2]), sha=b=>createHash("sha256").update(b).digest("hex")
mkdirSync(dir)
const source={
  documents:read("examples/documents.jal"),
  timeline:read("examples/timeline.jal"),
  frames:read("examples/phase2/frames.jal"),
  orders:Buffer.from(joinSources(projectPaths(read("examples/orders/server.jalproj")).map(p=>read("examples/orders/"+p))))
}
const compile=await openCompiler(read("bin/jalc.wasm"))
const seed=await openCompiler(read("bin/j0.wasm"),read("bin/jalc.j0"))
const desktop=Object.keys(targets).filter(t=>/-(x64|arm64)$/.test(t))
const observers=desktop.map(t=>[t,machine(t,read("bin/hosts/"+t+"/jalc"+(t.startsWith("windows")?".exe":"")))])
const evidence=[]
const render=lines=>Buffer.from(lines.join("\n")+"\n")
const before=["A=北京北北京北","B*北京北京北","C=北京北"]
const dirty=["A*·北京北·北京北","B*·北京北京北","C=北京北"]
const after=dirty.map(s=>s.replace("*","="))
const start=["A 9 2 70 8 200","A 0 0 10 50 100","S 0 30 1"]
const split=["A 0 0 10 20 100","A 1 0 30 30 120",start[0]]
const moved=[split[0],"A 1 2 40 30 120",start[0]]
function packet(id,bytes=[]){
  return Buffer.from([165,bytes.length,id,...bytes,bytes.reduce((s,v)=>s+v,id+bytes.length)&255])
}
const wire=Buffer.concat([Buffer.from([0,165,241]),packet(1),Buffer.from([165,1,4,6,0]),packet(8,[165,3,58]),
  Buffer.from([165,240,1,9]),packet(9,[2]),Buffer.from([165,7,6])])
const response=render(["frame",1,0,"frame",8,3,"frame",9,1,"bytes",wire.length,3,4,wire.length-16])
const cases={
  documents:[
    [render([...before,"?ABC","北京北","/AB","北京北","·北京北","?","-","?","+",">"]),render([4,3,...dirty,...before,...after])],
    [render([...after,"?"]),render(after)],
    [render(["A=a","B="+"a".repeat(4091),"/AB","a","aa","?"]),render(["capacity","A=a","B="+"a".repeat(4091)])]
  ],
  timeline:[
    [render([...start,"M 1 2 39 2","P","U","P","R","P","M 1 2 65 0","P"]),render([...moved,...split,...moved,"conflict",...moved])],
    [render([...moved,"P"]),render(moved)]
  ],
  frames:[[wire,response],[packet(253,Array(240).fill(255)),render(["frame",253,240,"bytes",244,1,240,0])]]
}
function wasmRun(bytes,input,step,cut){
  const chunks=[]
  let at=0
  const status=runConsole(new WebAssembly.Module(bytes),{
    readInto:b=>{
      const n=Math.min(step,b.length,input.length-at,at<cut?cut-at:Infinity)
      b.set(input.subarray(at,at+n));at+=n;return n
    },
    writeFrom:b=>{chunks.push(Buffer.from(b));return b.length}
  })
  return {status,stdout:Buffer.concat(chunks)}
}
function verify(image,target,app){
  if(app==="orders"){
    if(target==="wasm32"){
      assert(WebAssembly.Module.imports(new WebAssembly.Module(image)).some(i=>i.name==="tcp"))
      return "tcp-import"
    }
    if(target==="macos-system")return "system-script"
    const sim=socketModel({clients:[["+",null,[65,1],"-A-A?"],[[43,66,1],"+B",[1],"?-B-B?"]],haltWhenDrained:true,short:1})
    const result=machine(target,image)(Buffer.from([1,127,0,0,1,0,0]),{net:sim.net})
    assert.equal(result.status,74)
    assert.equal(sim.active.size,0)
    assert.deepEqual(sim.sent[0],[1,166,65,1,1,148,65,0,1,148,65,0,0,200,0,1])
    assert.deepEqual(sim.sent[1],[0,201,66,1,0,201,66,1,0,200,0,1,0,204,66,0,0,204,66,0,0,200,1,0])
    return "isa-sockets"
  }
  if(target==="macos-system")return "system-script"
  for(const [input,expected] of cases[app]){
    const result=target==="wasm32"?wasmRun(image,input,7):machine(target,image)(input,{chunk:3})
    assert.equal(result.status,0,app+" "+target)
    assert.deepEqual(result.stdout,expected,app+" "+target+" "+result.stdout.toString().slice(0,130))
    if(target==="wasm32"&&app==="frames"){
      for(let cut=1;cut<input.length;cut++)assert.deepEqual(wasmRun(image,input,255,cut),{status:0,stdout:expected})
      for(let step=1;step<=255;step++)assert.deepEqual(wasmRun(image,input,step),{status:0,stdout:expected})
    }
  }
  return target==="wasm32"?"node-wasm":"isa"
}
for(const [app,src] of Object.entries(source)){
  writeFileSync(join(dir,app+".jal"),src)
  for(const release of [false,true])for(const target of [...desktop,"wasm32","macos-system"]){
    const type=release?"release":"debug", suffix=target==="wasm32"?".wasm":target.startsWith("windows")?".exe":""
    const relative=join(type,target,app+suffix),dest=join(dir,relative)
    const request=Buffer.concat([Buffer.from((release?"R":"")+targets[target]),src])
    const then=performance.now()
    const local=spawnSync("bin/jalc",[],{input:request})
    const buildMs=performance.now()-then
    assert.equal(local.status,0,local.stderr.toString())
    const image=local.stdout
    assert(image.equals(compile(src,target,{release})))
    assert(image.equals(seed(src,target,{release})))
    mkdirSync(dirname(dest),{recursive:true})
    writeFileSync(dest,image,{mode:target==="wasm32"?0o644:0o755})
    const execution=verify(image,target,app)
    const actual=[]
    if((target==="macos-system"||target==="macos-arm64")&&process.platform==="darwin"&&app!=="orders"){
      for(const [input,expected] of cases[app]){
        const result=spawnSync(dest,[],{input,timeout:15000})
        assert.equal(result.status,0,target+" "+app+" "+result.stderr)
        assert.deepEqual(result.stdout,expected)
      }
      actual.push(target)
    }
    const simulations={}
    for(const [host,translate] of observers){
      const start=performance.now()
      const product=translate(request)
      assert.equal(product.status,0,host+" "+relative)
      assert(product.stdout.equals(image),host+" "+relative)
      simulations[host]={ms:+(performance.now()-start).toFixed(3),steps:product.steps}
    }
    evidence.push({app,target,type,relative,sourceSha256:sha(src),bytes:image.length,sha256:sha(image),
      buildMs:+buildMs.toFixed(3),execution,actual,simulations})
    console.log("verified",relative,image.length)
  }
}
for(const [name,items] of Object.entries(cases))for(const [i,[input,expected]] of items.entries()){
  writeFileSync(join(dir,name+i+".in"),input)
  writeFileSync(join(dir,name+i+".out"),expected)
}
writeFileSync(join(dir,"images.json"),JSON.stringify(evidence,null,2)+"\n")
