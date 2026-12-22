import {strict as assert} from "node:assert"
import {readFileSync as read} from "node:fs"
import {joinSources, projectPaths} from "../web/compiler.mjs"
import {openSession} from "../web/session.mjs"
import {openNativeSession} from "../tools/native-session.mjs"
import {machine} from "./isa/host.mjs"
import {socketModel} from "./isa/sockets.mjs"

const probe = read("tests/tcp/handles.jal")
const full = read("tests/tcp/capacity.jal")
const echo = read("examples/echo.jal")
const orderDir = "examples/orders/"
const units = projectPaths(read(orderDir+"server.jalproj"))
const server = joinSources(units.map(name=>read(orderDir+name)))
const blocked = [
  "main=tcp.unknown(1);",
  "main=tcp.listen(1,false);",
  "main=tcp.listen(1);",
  "main=tcp.poll(1,2);",
  "main=tcp.close(1,2);",
  "main=tcp.send(1,3);",
  'main=tcp.recv(1,"a");',
  "buffer a[4];main=tcp.recv(1,a);",
  "buffer a[4];main=tcp.send(1,edit a);",
  "buffer a[4];main={v=a;do tcp.recv(1,edit a);v[1];}",
  "buffer a[4]:u32;main=tcp.send(1,a);",
  "buffer a[4];main={v=a;tcp.recv(1,edit v);}",
  "main=tcp.writablee;", "main=tcp.writabl;", "main=tcp.l;"
]
const pool = 'list a;list b;main={a[]->42;b[]->2;tcp.send(12,a);}'
const inactive = 'unused()=tcp.listen(tcp.loopback,0);main=42;'

export async function verifyTcp({all,build,compile,directCompile,seedCompile,execute,format,selfWasm,nativeCompiler}) {
  assert.deepEqual(projectPaths("\ufeffa.jal\r\n\r\nz/B-b.jal\n"),["a.jal","z/B-b.jal"])
  for (const entry of ["", "../x.jal", "x/../b.jal", "/x.jal", "x.js", "a:b.jal",
                       "a\\b.jal", "a//b.jal", "a/*b.jal", "a.jal\0b.jal"]) {
    assert.throws(()=>projectPaths(entry))
  }
  for (const bad of blocked) {
    let message
    for (const buildOne of [directCompile,seedCompile]) {
      assert.throws(()=>buildOne(bad,"check"), error=>{
        if (message) assert.equal(error.message,message,bad)
        message=error.message
        return error instanceof SyntaxError
      },bad)
    }
  }
  for (const simple of ["main={tcp=42;tcp;}", "module tcp{pick(x)=x;}main=tcp.pick(42);",
    "main={tcp.error==0xffffffff and tcp.again==0xfffffffe=>42;0;}"]) {
    assert.equal(execute(compile(simple))[0],42)
  }
  let simulations=0, images=0, edits=0
  for (const target of all) {
    for (const release of [false,true]) {
      const product = source => {
        const bytes=build(source,target,{release})
        format(target,bytes)
        assert.deepEqual(bytes,Buffer.from(compile(source,target,{release})),target)
        images++
        return bytes
      }
      const dead=product(inactive)
      if(release)assert.deepEqual(dead,build("main=42;",target,{release}))
      const [a,b,c,d,e]=[echo,server,probe,full,pool].map(product)
      if(target==="wasm32") {
        const imports = bytes => WebAssembly.Module.imports(new WebAssembly.Module(bytes)).map(i=>i.name)
        assert.deepEqual(imports(dead),release?[]:["tcp"])
        for(const bytes of [a,b])assert(imports(bytes).includes("tcp"))
        let instance, calls=0
        instance=new WebAssembly.Instance(new WebAssembly.Module(e), {env:{
          tcp(handle,from,to,operation) {
            assert.deepEqual([handle,to-from,operation],[12,1,7])
            assert.equal(new Uint8Array(instance.exports.memory.buffer)[from],42)
            calls++
            return 73
          }
        }})
        assert.equal(instance.exports.main(),73)
        assert.equal(calls,1)
        continue
      }
      const sample = (bytes,options,status,input=[]) => {
        const sim=socketModel(options)
        const result=machine(target,bytes)(Buffer.from(input),{net:sim.net,maxSteps:3000000})
        assert.equal(result.status,status,target+" "+sim.history.slice(-8))
        assert.equal(sim.active.size,0,"leaked socket")
        simulations++
        return {...sim,stdout:result.stdout.toString()}
      }
      const p=sample(c,{clients:[["ABC"]],short:8},42)
      assert.deepEqual(p.waits,[0x7fffffff,3001])
      assert.deepEqual(p.sent,[[74,97,108,66,67]])
      const limit=sample(d,{},42)
      assert.equal(limit.history.filter(op=>op==="close").length,129)
      const link=sample(a,{clients:[[[0,1,255],null,[4,5,6]]],blockedWrites:1,short:1},0)
      assert.deepEqual(link.sent,[[0,1,255,4,5,6]])
      assert.equal(link.stdout,"47564\n")
      for(const fail of ["socket","fcntl","bind","listen","getsockname","poll","accept","recv","send"]) {
        sample(a,{clients:[["ABC"]],fail},fail==="poll"?75:["accept","recv","send"].includes(fail)?74:69)
      }
      sample(a,{},75)
      // Halt after the last peer closes by injecting a poll failure. The
      // endpoint must have replied once per complete frame before cleanup.
      const traffic=sample(b,{
        clients:[["+",null,[65,1],"-A-A?"],[[43,66,1],"+B",[1],"?-B-B?"]],
        haltWhenDrained:true,short:1
      },74,[1,127,0,0,1,0,0])
      assert.deepEqual(traffic.sent[0],[1,166,65,1, 1,148,65,0, 1,148,65,0, 0,200,0,1])
      assert.deepEqual(traffic.sent[1],[0,201,66,1, 0,201,66,1, 0,200,0,1, 0,204,66,0, 0,204,66,0, 0,200,1,0])
    }
    // A getter may be inlined only within the logical owner. Neither
    // the text pool nor the TCP handle page extends that owner.
    for(const extra of ['out()={print "Jalium";0;}','open()=tcp.port(1);']) {
      for(const access of ["a[4]","a[4:le32]"]) {
        const src="buffer a[4];value()="+access+";"+extra+"main=value();"
        const bytes=build(src,target)
        if(target==="wasm32") {
          const env={tcp:()=>0,write:()=>{}}
          const run=new WebAssembly.Instance(new WebAssembly.Module(bytes),{env})
          assert.throws(()=>run.exports.main(),WebAssembly.RuntimeError)
        } else assert.equal(machine(target,bytes)().status,71)
      }
    }
    const sessions=[await openSession(selfWasm,target)]
    if(nativeCompiler)sessions.push(openNativeSession(target))
    for(const session of sessions) {
      let text="n()=1;port()=tcp.port(n());main={each i < 1 {do n();}port();}"
      try {
        assert.deepEqual(Buffer.from((await session.compile(text)).bytes),Buffer.from(directCompile(text,target)))
        for(const [from,to] of [["1;","2;"],["tcp.port","tcp.close"],["tcp.close(n())","n()"],
                                ["=n();","=tcp.port(n());"],["2;","5;"]]) {
          const at=text.indexOf(from)
          assert(at>=0)
          text=text.replace(from,to)
          const change=await session.edit(at,from.length,to)
          assert.deepEqual(Buffer.from(change.bytes),Buffer.from(directCompile(text,target)))
          format(target,Buffer.from(change.bytes))
          edits++
        }
      } finally {await session.close()}
    }
  }
  console.log("ok ",images,"TCP images,",simulations,"native ABI simulations,",blocked.length,"invalid,",edits,"session edits")
}
