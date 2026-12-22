// Real TCP traffic stays on 127.0.0.1. No test creates build artifacts.
// node tests/loopback.mjs [--native|--system] [--release]
import {strict as assert} from "node:assert"
import {spawn} from "node:child_process"
import {once} from "node:events"
import {createConnection} from "node:net"
import {fileURLToPath} from "node:url"
import {setTimeout as delay} from "node:timers/promises"

process.chdir(fileURLToPath(new URL("../",import.meta.url)))
const native=process.argv.includes("--native")
const system=process.argv.includes("--system")
assert(!(system&&native))
const release=process.argv.includes("--release")
const extension=process.platform==="win32"?".exe":""
const host="127.0.0.1"
const header=port=>Buffer.from([1,127,0,0,1,port>>8,port&255])

// The detached distribution supplies the complete command after --orders-image.
const at=process.argv.indexOf("--orders-image")
const image=at<0?null:process.argv.slice(at+1)
if(image)assert(image.length)
function launch(name,input=[]) {
  const source=name==="echo"?"examples/echo.jal":"examples/orders/server.jalproj"
  const argv=image??(system?["./bin/system-"+name]:native?["./bin/"+name+extension]:[process.execPath,"./web/run.mjs",source])
  if (!image && !native && !system && release)argv.push("--release")
  const proc=spawn(argv[0],argv.slice(1),{stdio:"pipe",windowsHide:true})
  const timer=setTimeout(()=>proc.kill("SIGKILL"),20000)
  const stderr=[]
  proc.stderr.on("data",b=>stderr.push(b))
  const done=once(proc,"close").finally(()=>clearTimeout(timer))
  proc.stdin.end(Buffer.from(input))
  return {
    proc,done,
    async status(expected) {
      const [code,signal]=await done
      assert.equal(code,expected,"exit "+code+" "+signal+" "+Buffer.concat(stderr).toString())
    },
    async port() {
      let line=""
      for await(const bytes of proc.stdout) {
        line+=bytes.toString()
        if(line.endsWith("\n")) {
          const number=Number(line.trim())
          assert(number>0 && number<65536 && Number.isInteger(number))
          return number
        }
      }
      assert.fail("no bound port: "+Buffer.concat(stderr).toString())
    }
  }
}

async function service(name,func) {
  const app=launch(name,name==="echo"?[]:header(0))
  const sockets=new Set()
  let port
  try {
    port=await app.port()
    async function connect() {
      const socket=createConnection({host,port})
      sockets.add(socket)
      socket.once("close",()=>sockets.delete(socket))
      socket.setTimeout(6000,()=>socket.destroy(new Error("socket timeout")))
      socket.setNoDelay(true)
      await once(socket,"connect")
      socket.on("error",()=>{})
      let pending=Buffer.alloc(0)
      const stream=socket[Symbol.asyncIterator]()
      async function response() {
        while(pending.length<4) {
          const {done,value}=await stream.next()
          assert(!done,"peer closed before a full reply")
          pending=Buffer.concat([pending,value])
        }
        const reply=[pending.readUInt16BE(),pending[2],pending[3]]
        pending=pending.subarray(4)
        return reply
      }
      async function ask(...bytes) {
        socket.write(Buffer.from(bytes))
        return response()
      }
      return {socket,ask,response,stream}
    }
    await func({port,connect,app})
  } finally {
    for(const s of sockets)s.destroy()
    if(app.proc.exitCode===null)app.proc.kill()
    await app.done
  }
  const attempt=createConnection({host,port})
  try {await assert.rejects(once(attempt,"connect"),{code:"ECONNREFUSED"})}
  finally {attempt.destroy()}
}

if(!image)await service("echo",async ({connect,app})=>{
  const {socket,stream}=await connect()
  const bytes=Buffer.allocUnsafe(524552)
  for(let i=0;i<bytes.length;++i)bytes[i]=i&255
  let at=0
  for(const len of [1,2,23,4000,4097]) {
    socket.write(bytes.subarray(at,at+len))
    at+=len
  }
  socket.end(bytes.subarray(at))
  const out=[]
  for await (const part of stream)out.push(part)
  assert.deepEqual(Buffer.concat(out),bytes)
  await app.status(0)
})

const name="orders-server"
await launch(name,[1,127,0]).status(65)
await service(name,async ({port,connect})=>{
  await launch(name,header(port)).status(69)
  const [slow,a,b]=await Promise.all([connect(),connect(),connect()])
  slow.socket.write("+Z")
  const query=c=>c.ask(63)
  const available=[200,1,0], held=[200,0,1]
  assert.deepEqual(await query(a),available)
  assert.deepEqual(await query(b),available)
  const responses=await Promise.all([a.ask(43,65,1),b.ask(43,66,1)])
  const ordered=responses.toSorted((x,y)=>x[0]-y[0])
  assert.deepEqual(ordered.map(r=>r[0]),[201,422])
  const id=ordered[0][1]
  assert.deepEqual(await query(b),held)
  assert.deepEqual(await a.ask(43,id,1),ordered[0])
  assert.deepEqual(await b.ask(43,id,2),[409,id,2])
  for (const peer of [a,b])assert.deepEqual(await peer.ask(45,id),[204,id,0])
  assert.deepEqual(await query(b),available)
  for (const result of ordered)assert.deepEqual(await a.ask(43,result[1],1),result)
  assert.deepEqual(await query(a),available)

  // Discard an acknowledged reply at the transport boundary. Reconnect on
  // a fresh socket and retry the same ID. Verify the ledger independently.
  const lost=await connect()
  const incoming=once(lost.socket,"readable")
  lost.socket.end(Buffer.from([43,68,1]))
  await incoming
  assert(lost.socket.readableLength>0)
  lost.socket.destroy()
  const again=await connect()
  assert.deepEqual(await query(again),held)
  assert.deepEqual(await again.ask(43,68,1),[201,68,1])
  assert.deepEqual(await query(again),held)
  again.socket.write("-D-D?")
  for (const wanted of [[204,68,0],[204,68,0],available])assert.deepEqual(await again.response(),wanted)
  again.socket.destroy()

  assert.deepEqual(await slow.ask(1),[201,90,1])
  assert.deepEqual(await query(b),held)
  assert.deepEqual(await slow.ask(45,90),[204,90,0])
  assert.deepEqual(await query(a),available)
  const broken=await connect()
  broken.socket.write("+J")
  broken.socket.destroy()
  assert.deepEqual(await b.ask(43,74,0),[400,74,0])
  assert.deepEqual(await b.ask(255),[400,0,0])
  assert.deepEqual(await query(b),available)
  const group=await Promise.all(Array.from({length:48},connect))
  const jobs=await Promise.all(group.map((peer,i)=>peer.ask(43,i,1)))
  assert.equal(jobs.filter(r=>r[0]===201).length,1)
  assert.equal(jobs.filter(r=>r[0]===422).length,47)
  assert.deepEqual(await query(a),held)
  const final=jobs.find(r=>r[0]===201)[1]
  assert.deepEqual(await a.ask(45,final),[204,final,0])
  for(const peer of group)peer.socket.destroy()
  for(let i=0;i<150;i++) {
    const connection=await connect()
    assert.deepEqual(await query(connection),available)
    connection.socket.destroy()
  }
  for(let i=0;i<12;i++) {
    const reset=await connect()
    reset.socket.write("?")
    reset.socket.resetAndDestroy()
    await delay(2)
    assert.deepEqual(await query(b),available)
  }
})
console.log("ok ",image?"installed orders":system?"macOS system":native?"native":release?"release Wasm":"Wasm",
  (image?"":"real loopback echo 524552 bytes, ")+"contention 2/48, lost ACK, retries, partial requests, 150 reconnects, 12 resets and shutdown")
