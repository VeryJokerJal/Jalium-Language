// Run the library's JAL tests through both compilers and all seven code
// generators. No platform window, display server or test-only UI module.
import {Worker,workerData,parentPort,isMainThread} from "node:worker_threads"
import assert from "node:assert/strict"
import {libraryInputs} from "./ui-suite.mjs"
import {openCompiler,targets} from "../web/compiler.mjs"
import {machine} from "./isa/host.mjs"

const selected=process.argv.slice(2)
const inputs=isMainThread?libraryInputs(selected):workerData
const {cases,stdlib,gallery}=inputs
const compile=await openCompiler(inputs.compiler)
const seed=await openCompiler(inputs.bootstrap,inputs.seed)
const jobs=Number(process.env.JALIUM_UI_JOBS??1)
assert.ok(Number.isInteger(jobs)&&jobs>=1&&jobs<=8,"Expected JALIUM_UI_JOBS from 1 to 8")
if(isMainThread&&!selected.length){
  // The compiler uses an ownership bit per storage declaration. Importing
  // Window uses Memory alone. View adds four private buffers per instance.
  const owners=Array.from({length:31},(_,i)=>"buffer block"+i+"[1];").join("\n")
  const maximal="use Std.UI.Window;\n"+owners+"\nmain noalloc=block30[0];"
  const view="use Std.UI.View as UI;\n"
  const maximalView=view+owners.split("\n").slice(0,27).join("\n")+"\nmain noalloc=block26[0];"
  for(const compiler of [compile,seed]){
    for(const ref of ["_viewNodes[0]","_viewTheme[0].text","UI._viewBytes[0]","UI._viewOpen[0]"]){
      assert.throws(()=>compiler(view+"main="+ref+";","wasm32",{stdlib}),SyntaxError,ref)
    }
    assert.throws(()=>compiler(view+"buffer extra[1];\n"+maximalView.slice(view.length),"wasm32",{stdlib}),SyntaxError)
  }
  for(const src of [maximal,maximalView,gallery]){
    const options={stdlib,release:true}
    const image=compile(src,"wasm32",options)
    assert.ok(Buffer.from(image).equals(seed(src,"wasm32",options)))
  }
  console.log("ok  all user buffer slots and full offline Gallery with Std.UI")
}
function test(name,src){
  for(const release of [false,true]){
    for(const [target,tag] of Object.entries(targets)){
      if(!"mdalwvb".includes(tag))continue
      const options={stdlib,release}
      const label=[name,target,release?"release":"debug"].join(" ")
      let image,reference
      try{
        image=Buffer.from(compile(src,target,options))
        reference=seed(src,target,options)
      }catch(error){
        throw Error(label+" compilation failed: "+error.message,{cause:error})
      }
      assert.ok(image.equals(reference),label+" seed and self differ")
      const status=tag==="b"
        ?new WebAssembly.Instance(new WebAssembly.Module(image),{env:{sys:()=>assert.fail("unexpected host request")}}).exports.main()
        :machine(target,image)().status
      assert.equal(status,0,label)
    }
  }
}

function passed(name){
  console.log("ok ",name,"debug + release, seed + self, Wasm + 6 ISA observers")
}

async function parallel(){
  // Send the captured bytes. Do not reopen a test file or a generated
  // package between jobs. Each worker owns its two compiler instances.
  const workers=[],done=new Set()
  let next=0
  const run=()=>new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{...inputs,cases:[],gallery:null}})
    workers.push(worker)
    let active
    const assign=()=>{
      if(next===cases.length){
        active=null
        worker.postMessage(null)
      }else{
        active=cases[next++]
        worker.postMessage(active)
      }
    }
    worker.on("message",name=>{
      if(!active||active[0]!==name||done.has(name))return reject(Error("Unexpected test result "+name))
      done.add(name)
      passed(name)
      assign()
    })
    worker.once("error",reject)
    worker.once("exit",status=>{
      if(status||active)reject(Error("Test worker stopped during "+active?.[0]+" with status "+status))
      else resolve()
    })
    assign()
  })
  try{
    await Promise.all(Array.from({length:Math.min(jobs,cases.length)},run))
    assert.equal(done.size,cases.length)
  }finally{
    await Promise.all(workers.map(worker=>worker.terminate()))
  }
}

if(!isMainThread){
  parentPort.on("message",item=>{
    if(item===null)return parentPort.close()
    test(...item)
    parentPort.postMessage(item[0])
  })
}else{
  if(jobs>1&&cases.length>1)await parallel()
  else for(const [name,src] of cases){test(name,src);passed(name)}
  if(!selected.length)console.log("ok  Std.UI snapshot",inputs.digest)
}
