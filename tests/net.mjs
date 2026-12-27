import assert from "node:assert/strict"
import {readFileSync, writeFileSync, rmSync, mkdtempSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {spawn} from "node:child_process"
import {createServer, createConnection} from "node:net"
import {once} from "node:events"
import {openCompiler, targets} from "../web/compiler.mjs"
import {runSystem} from "../web/system.mjs"
import {runTcp} from "../web/tcp.mjs"
import {nodeListener,nodeConnector} from "../tools/node-tcp.mjs"
import {nodeSystem} from "../tools/node-system.mjs"
import {machine} from "./isa/host.mjs"
import {socketModel} from "./isa/sockets.mjs"
import {systemObserver} from "./isa/system.mjs"

const read=path=>readFileSync(new URL("../"+path,import.meta.url))
const stdlib=read("stdlib/Std.jalpkg")
const build=await openCompiler(read("bin/jalc.wasm"))
const seed=await openCompiler(read("bin/j0.wasm"),read("bin/jalc.j0"))
const host="127.0.0.1"
const native=({darwin:"macos",linux:"linux",win32:"windows"})[process.platform]+"-"+process.arch
function observe(target,image){
  const sockets=socketModel({short:2,blockedWrites:2,clients:[["he",null,"llo"]]})
  const clock=systemObserver()
  function system(m,id,args){
    const clocks=m.os==="windows"?["GetTickCount64"]:m.os==="macos"?[-89,0x1000059-0x2000000,116]:[113,228]
    return (clocks.includes(id)?clock.system:sockets.net)(m,id,args)
  }
  const result=machine(target,image)(Buffer.alloc(0),{system})
  assert.equal(result.status,0,target)
  assert.equal(sockets.active.size,0)
  assert.equal(Buffer.from(sockets.sent[0]).toString(),"0123456789")
  assert(sockets.history.includes("shutdown")&&sockets.history.includes("getsockopt"))
}
function launch(target,image,dir,input=Buffer.alloc(0)) {
  const file=join(dir,"network"+(target.startsWith("windows")?".exe":""))
  writeFileSync(file,image,{mode:0o755})
  const child=spawn(file,[],{cwd:dir,timeout:12000})
  let error=""
  child.stderr.on("data",data=>error+=data)
  child.stdin.end(input)
  const finished=once(child,"close").then(([code,signal])=>{
    assert.equal(code,0,target+" "+signal+" "+error)
  })
  return {child,finished}
}
async function run(target,image,dir,input){
  if(target!=="wasm32")return launch(target,image,dir,input).finished
  const module=new WebAssembly.Module(image)
  if(!WebAssembly.Module.imports(module).some(i=>i.name==="mix"||i.name==="tcp")){
    assert.equal(runSystem(module,{},nodeSystem([])),0)
    return
  }
  let at=0
  const status=await runTcp(image,{read:()=>input?.[at++]??256},
    {listen:nodeListener,connect:nodeConnector,system:nodeSystem([]),signal:AbortSignal.timeout(10000)})
  assert.equal(status,0,target)
}
async function listener(handle) {
  const server=createServer(socket=>{
    let data=Buffer.alloc(0)
    socket.on("error",()=>{})
    socket.on("data",chunk=>{
      data=Buffer.concat([data,chunk])
      handle(socket,data)
    })
  })
  server.listen(0,host)
  await once(server,"listening")
  return server
}
async function client(target,image,dir){
  let attempts=0,queries=0
  const dns=await listener((s,b)=>{
    if(b.length<2||b.length<2+b.readUInt16BE())return
    queries++
    assert.equal(b.subarray(14).toString("hex"),"066a616c69756d04746573740000010001")
    // The first record is a CNAME. Its target uses a compressed suffix.
    const reply=Buffer.concat([b,Buffer.from("c00c000500010000001e0005026970c013c029000100010000001e00047f000001","hex")])
    reply.writeUInt16BE(reply.length-2)
    reply.writeUInt16BE(0x8180,4)
    reply.writeUInt16BE(2,8)
    s.write(reply.subarray(0,1))
    setTimeout(()=>s.end(reply.subarray(1)),5)
  })
  const http=await listener((s,b)=>{
    if(!b.includes("\r\n\r\n"))return
    assert.match(b.toString(),/^GET \/data HTTP\/1\.1\r\nHost: jalium\.test\r\n/)
    if(++attempts===1)return s.end("HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\nX")
    s.write("HTTP/1.1 200 OK\r\nContent-Len")
    setTimeout(()=>s.end("gth: 6\r\n\r\n你好"),5)
  })
  try{
    const config=Buffer.alloc(4)
    config.writeUInt16BE(dns.address().port)
    config.writeUInt16BE(http.address().port,2)
    await run(target,image,dir,config)
    assert.equal(queries,1)
    assert.equal(attempts,2)
  }finally{dns.close();http.close()}
}
async function service(target,image,dir){
  const wasm=target==="wasm32"
  let line="", announce, child, finished
  const announced=new Promise(resolve=>announce=resolve)
  if(wasm){
    finished=runTcp(image,{write:c=>{if(c===10)announce(+line);else line+=String.fromCharCode(c)}},
      {listen:nodeListener,system:nodeSystem([]),signal:AbortSignal.timeout(10000)}).then(code=>assert.equal(code,0))
  }else{
    ;({child,finished}=launch(target,image,dir))
    child.stdout.on("data",b=>{line+=b;if(line.includes("\n"))announce(parseInt(line))})
  }
  const peers=[]
  try{
    const port=await Promise.race([announced,finished.then(()=>{throw Error("no port")})])
    async function open(){
      const s=createConnection({port,host})
      peers.push(s)
      await once(s,"connect")
      s.setTimeout(5000,()=>s.destroy(new Error("timeout")))
      let response=""
      s.on("data",b=>response+=b)
      const result=once(s,"end").then(()=>response)
      return {s,result}
    }
    const slow=await open(), idle=await open(), fast=await open(), stop=await open()
    const request=path=>"GET /"+path+" HTTP/1.1\r\nHost: localhost\r\n\r\n"
    slow.s.write(request("slow").slice(0,-2))
    idle.s.write("GET ")
    fast.s.end(request("fast"))
    assert.match(await fast.result,/\r\n\r\nJalium\n$/)
    stop.s.end(request("stop"))
    assert.match(await stop.result,/\r\n\r\nJalium\n$/)
    slow.s.end("\r\n")
    assert.match(await slow.result,/\r\n\r\nJalium\n$/)
    assert.equal(await idle.result,"")
    await finished
  }finally{
    for(const peer of peers)peer.destroy()
    if(child?.exitCode===null)child.kill()
  }
}
async function real(target,images){
  const dir=mkdtempSync(join(tmpdir(),"Jalium-M13-"))
  try{
    for(const image of images.slice(1,4))await run(target,image,dir)
    await client(target,images[4],dir)
    await service(target,images[5],dir)
    console.log("ok  real TCP, DNS, truncated GET retry, slow peers and drain",target)
  }finally{rmSync(dir,{recursive:true,force:true})}
}
const programs=["tests/net-short.jal","tests/net-loop.jal","tests/tasks.jal","tests/net.jal","tests/net-client.jal","examples/standard/http/main.jal"].map(read)
for(const release of [true,false])for(const [target,tag] of Object.entries(targets)){
  if(tag==="?")continue
  const images=programs.map(source=>{
    const image=Buffer.from(build(source,target,{stdlib,release}))
    assert(image.equals(Buffer.from(seed(source,target,{stdlib,release}))),target+" compiler mismatch")
    return image
  })
  if(target!=="wasm32" && target!=="macos-system")observe(target,images[0])
  if(target===native||target==="wasm32"||target==="macos-system"&&process.platform==="darwin")await real(target,images)
  console.log("ok  M13",target,release?"release":"debug")
}

// Waking before the next monotonic tick must not look like an idle
// timeout. Exercise a delayed task and an empty queue across wraparound.
const coarse=build(`use Std.Threading; use Std.Tasks; buffer pool[8]:u32;
main noalloc={
  do Tasks.init(edit pool)?;
  key=Threading.submit(edit pool,1)?;
  Threading.dispatch(edit pool,0)?!=key => 1;
  do Threading.yieldWorker(edit pool,key,1)?;
  Threading.dispatch(edit pool,5)?!=key => 2;
  Threading.dispatch(edit pool,3)?!=0 => 3;
  0;
}`,"wasm32",{stdlib})
let ticks=0x7fffffff
const waits=[]
assert.equal(runSystem(new WebAssembly.Module(coarse),{},{
  ticks:()=>ticks, wait(ms){waits.push(ms);if(waits.length>1)ticks+=ms}
}),0)
assert.deepEqual(waits,[1,1,3])

// No ambient socket API, denied access, pending connect timeout and abort.
const testImage=Buffer.from(build(`use Std.Net.Tcp;use Std.Tasks;
main={s=Tcp.connect(Tcp.loopback,1234,Tasks.timeout(100)?)?;Tcp.close(s)?;}`,"wasm32",{stdlib,release:true}))
if(typeof globalThis.TCPSocket==="undefined")
  assert.equal(await runTcp(testImage,{}),0xffffffff)
assert.equal(await runTcp(testImage,{},{connect(){throw Error("denied")}}),0xfffffff9)
let closed=0
const pending=()=>({opened:new Promise(()=>{}),async close(){closed++}})
assert.equal(await runTcp(testImage,{},{connect:pending}),0xfffffff2)
const controller=new AbortController()
const aborted=runTcp(testImage,{},{connect(...args){
  setTimeout(()=>controller.abort(new Error("cancelled")),1)
  return pending(...args)
},signal:controller.signal})
await assert.rejects(aborted,/cancelled/)
assert.equal(closed,2)
console.log("ok  missing TCP capability, connection failure, timeout and abort cleanup")
