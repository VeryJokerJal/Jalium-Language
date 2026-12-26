// System mode is a single executable script with one complete Wasm module.
// Compare the payload to the ordinary target before testing the OS bridge.
import {strict as assert} from "node:assert"
import {existsSync, readFileSync as read} from "node:fs"
import {joinSources, projectPaths, targets} from "../web/compiler.mjs"
import {openSession} from "../web/session.mjs"
import {openNativeSession} from "../tools/native-session.mjs"

const target="macos-system"
const head="#!/usr/bin/osascript -l JavaScript\n"
function unpack(script,wasm) {
  const text=script.toString()
  assert(text.startsWith(head))
  const match=/initWithBase64EncodedStringOptions\("([A-Za-z0-9+/]+=*)",0\)/.exec(text)
  assert(match)
  const payload=Buffer.from(match[1],"base64")
  assert.equal(payload.toString("base64"),match[1])
  assert.deepEqual(payload,Buffer.from(wasm))
  const imports=WebAssembly.Module.imports(new WebAssembly.Module(payload))
  for(const name of ["read","write","tcp"]) {
    assert.equal(text.includes("env."+name+"="),imports.some(i=>i.name===name))
  }
  assert.equal(text.includes('link("socket",'),imports.some(i=>i.name==="tcp"))
  return text.slice(head.length)
}

export async function verifySystem({build,compile,directCompile,execute,run,source,selfWasm,compilerSource,nativeCompiler}) {
  const dir="examples/orders/"
  const server=joinSources(projectPaths(read(dir+"server.jalproj")).map(name=>read(dir+name)))
  const programs=[
    ["constant","main=42;",[]],
    ["input","main=read;",[255]],
    ["repeated-eof","main={print read;print read;print read;0;}",[42]],
    ["output",'main={print "北京";0;}',[]],
    ["both",source("copy"),Array.from({length:17001},(_,i)=>(i*73)&255)],
    ["fault","main=1/0;",[]],
    ["documents",source("documents"),"A=北京北北京\n/A\n北京\n文\n?\n-\n?\n+\n>\n"],
    ["timeline",source("timeline"),"A 0 1 10 100 25\nS 0 30 5\nP\nU\nP\nR\nP\n"],
    ["resync",source("resync"),[3,165,2,7,65,66,140,165,0,8,8]],
    ...["accounts","warehouse","quotes","settlement","checkout","budget","clip","pipeline","pickup","capacity","reel"].map(name=>[name,source(name),[]]),
    ["echo",source("echo")],
    ["orders-server",server]
  ]
  const sizes={}
  let runs=0, edits=0
  for (const [name,src,input] of programs) {
    for (const release of [false,true]) {
      const script=build(src,target,{release})
      assert.deepEqual(Buffer.from(compile(src,target,{release})),script)
      const wasm=directCompile(src,"wasm32",{release})
      const body=unpack(script,wasm)
      const file="bin/system-"+name
      const delivered=release&&existsSync(file)
      if(delivered)assert.deepEqual(read(file),script,file)
      if(release) {
        sizes[name]=script.length
        assert(script.length<=10000,name)
      }
      if(process.platform!=="darwin"||input===undefined)continue
      const data=Buffer.from(input)
      const [status,out]=name==="fault"?[70,Buffer.alloc(0)]:execute(wasm,data)
      const p=delivered?run(file,data,status&255):
        run("/usr/bin/osascript",data,status&255,["-l","JavaScript","-e",body])
      assert.deepEqual(p.stdout,out,name)
      runs++
    }
  }
  if(process.platform==="darwin") {
    const body=build(source("copy"),target,{release:true}).toString().slice(head.length)
    const copy=(script,bytes)=>{
      const data=Buffer.from(bytes)
      const child=run("/usr/bin/osascript",data,0,["-l","JavaScript","-e",script])
      assert.deepEqual(child.stdout,data)
      runs++
    }
    // Include both ends of a full block and binary tails without newlines.
    copy(body,Buffer.concat([Buffer.alloc(131073,255),Buffer.alloc(40000,10),Buffer.from([0,128,255])]))
    const mixed=Buffer.from(Array.from({length:17023},(_,i)=>i*137))
    copy("Uint8Array.fromBase64=undefined\n"+body,mixed)
    // Force repeated short transfers even on a local blocking pipe.
    const short=body.replace("read(0,src,8192)","read(0,src,73)").replace("out:block.bytes,used)","out:block.bytes,Math.min(19,used))")
    assert(short.includes("read(0,src,73)")&&short.includes("Math.min(19,used)"))
    copy(short,mixed)
  }
  // Across multiple Base64 output windows, including both partial tails.
  const tails=new Set()
  for(let i=0;i<3;i++) {
    const src='main={write "'+"x".repeat(24576+i)+'";0;}'
    const wasm=directCompile(src)
    tails.add(wasm.length%3)
    unpack(build(src,target),wasm)
  }
  assert.equal(tails.size,3)
  const self=build(compilerSource,target,{release:true})
  unpack(self,directCompile(compilerSource,"wasm32",{release:true}))
  const executable="bin/system-jalc"
  if(existsSync(executable)) {
    // Avoid constructing an enormous diff of two Base64 compiler images.
    const installed=read(executable)
    assert(installed.equals(self),
      executable+" is out of date ("+installed.length+" bytes, expected "+self.length+"). Rebuild the macos-system release compiler.")
    if(process.platform==="darwin") {
      const bytes=run(executable,Buffer.concat([Buffer.from("Rj"),compilerSource])).stdout
      assert(bytes.equals(self),executable+" failed to reproduce its own release image")
      for(const [name,tag] of Object.entries(targets)) {
        const src=source("resync")
        assert.deepEqual(run(executable,tag+src).stdout,Buffer.from(directCompile(src,name)))
        runs++
      }
    }
  }
  const sessions=[await openSession(selfWasm,target)]
  if(nativeCompiler)sessions.push(openNativeSession(target))
  for (const session of sessions) {
    try {
      let src='f(x)={write "字符串";x+32;}main=f(10);'
      await session.compile(src)
      for (const [from,to] of [["+32","+41"],["+41","+4096"],["10","read"],
          ['write "字符串";',""],["read","tcp.port(1)"],["tcp.port(1)","0"]]) {
        const at=src.indexOf(from)
        assert(at>=0)
        const change=await session.edit(Buffer.byteLength(src.slice(0,at)),Buffer.byteLength(from),to)
        src=src.replace(from,to)
        const clean=Buffer.from(directCompile(src,target))
        assert.deepEqual(Buffer.from(change.bytes),clean)
        assert.deepEqual(Buffer.from((await session.repeat()).bytes),clean)
        edits++
      }
      await assert.rejects(session.compile("main="),SyntaxError)
      assert.deepEqual(Buffer.from((await session.restart()).bytes),Buffer.from(directCompile(src,target)))
    } finally {await session.close()}
  }
  console.log("ok  macOS system scripts,",runs,"local runs,",edits,"edits, release bytes",JSON.stringify(sizes))
}
