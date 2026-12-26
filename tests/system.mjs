import {strict as assert} from "node:assert"
import {readFileSync as read, writeFileSync, mkdtempSync, rmSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {spawnSync} from "node:child_process"
import {fileURLToPath} from "node:url"
import {targets,openCompiler} from "../web/compiler.mjs"
import {createSystem,runSystem} from "../web/system.mjs"
import {nodeSystem} from "../tools/node-system.mjs"
import {runTcp} from "../web/tcp.mjs"
import {machine} from "./isa/host.mjs"
import {systemObserver} from "./isa/system.mjs"

const root=new URL("../",import.meta.url)
const bytes=name=>read(new URL(name,root))
const stdlib=bytes("stdlib/Std.jalpkg")
const source=bytes("tests/system.jal")
const slots=bytes("tests/system-slots.jal")
const argumentsSource=`use Std.System;
buffer data[16];
main noalloc = {
    n = System.argumentInto(0,edit data[0..16])?;
    write from data[0..n];
    0;
}`
const probe=bytes("examples/standard/system/main.jal")
const expected=["open","open","close","open","read","read","wait","ready","close"]

function boundaries() {
  const memory=new ArrayBuffer(128), view=new Uint8Array(memory)
  const signal=new AbortController()
  let live=0, fail=false
  const files={
    open(path) {
      path[0]=0
      if(fail)throw {name:"NotAllowedError"}
      return ++live
    },
    read(_,size){return new Uint8Array(size)},
    close(){--live;if(fail)throw {errno:5}}
  }
  view[0]=97
  const {call,dispose}=createSystem(()=>memory,{files,signal:signal.signal})
  const open=()=>call(0,0,1,16)
  assert.equal(call(0,1,0,16),-8)
  assert.equal(call(0,1,129,16),-8)
  assert.equal(call(0,1,2,16),-8)
  fail=true
  assert.equal(open(),-2)
  fail=false
  const handles=Array.from({length:64},open)
  assert.equal(live,64)
  assert.equal(view[0],97)
  assert.equal(open(),-9)
  assert.equal(call(257,0,0,18),-3)
  fail=true
  assert.equal(call(handles[0],0,0,18)>>>0,0x80000005)
  assert.equal(call(handles[0],0,0,18),-3)
  fail=false
  const next=open()
  assert.equal(next,handles[0]+256)
  assert.equal(call(handles[0],0,0,17),-3)
  signal.abort()
  assert.equal(call(next,0,1,17),-6)
  dispose()
  assert.equal(live,0)
}

function realFile(compile,release) {
  const local=({darwin:"macos",linux:"linux",win32:"windows"})[process.platform]+"-"+process.arch
  if(!targets[local])return
  const folder=mkdtempSync(join(tmpdir(),"Jalium system "))
  try {
    writeFileSync(join(folder,"README.md"),"verified file")
    for(const target of process.platform==="darwin"?[local,"macos-system"]:[local]) {
      function run(name,src,args=[],output="") {
        const path=join(folder,target+"-"+name+(process.platform==="win32"?".exe":""))
        writeFileSync(path,compile(src,target,{stdlib,release}),{mode:0o755})
        const result=spawnSync(path,args,{cwd:folder,timeout:15000})
        assert.ifError(result.error)
        assert.equal(result.status,0,target+" "+name+" "+result.stderr)
        assert.equal(result.stdout.toString(),output)
      }
      run("probe",probe,[],"verified\n")
      run("slots",slots)
      // All possible octets, two full host transfer windows and a tail.
      run("binary",`use Std.IO.File; use Std.IO.Stream;
        buffer payload[131105]; buffer check[131105];
        main={
          each i < payload.size { payload[i] -> (i*137)&255; }
          file=File.replace("blocks.bin")?;
          defer File.dispose(file);
          do File.writeAll(file,payload)?;
          do File.seek(file,0)?;
          do Stream.readExact(file,edit check)?;
          each i < payload.size { payload[i]!=check[i] => 1; }
          0;
        }`)
      const blocks=read(join(folder,"blocks.bin"))
      assert.equal(blocks.length,131105)
      assert.deepEqual(blocks,Buffer.from(Array.from(blocks,(_,i)=>i*137)))
      if(target===local && process.platform!=="win32")
        run("args",argumentsSource,["a 路径"],"a 路径")
    }
  } finally {rmSync(folder,{recursive:true,force:true})}
}

export async function verifySystem({compile,invalid,format}) {
  boundaries()
  invalid("use Std.System;main=host(19,0);",/unknown name/)
  invalid("use Std.System;probe() pure=System.platform();main=probe();",/pure/)
  invalid("use Std.IO.File;buffer b[2];main={f=File.open(\"x\")?;File.readInto(f,b)?;}",/edit/)
  const clock=`use Std.Time; use Std.System;
    main noalloc={
      Time.elapsed(0x7ffffffd,2)? != 5 => 1;
      err=Time.elapsed(5,4) catch e=>e;
      err!=System.invalid => 2;
      Time.expired(1,5,5)? or !Time.expired(1,6,5)? => 3;
      Time.secondOfDay(86399)!=86399 or Time.utcDay(86400)!=1 => 4;
      do Time.milliseconds()?;
      0;
    }`
  for(const release of [false,true]) {
    const options={stdlib,release}
    const module=src=>new WebAssembly.Module(compile(src,"wasm32",options))
    for(const [target,tag] of Object.entries(targets)) {
      if(!"mdalwv".includes(tag))continue
      const image=Buffer.from(compile(source,target,options))
      format?.(target,image)
      const obs=systemObserver("例.txt",Buffer.from("test"))
      const result=machine(target,image)(undefined,obs)
      assert.equal(result.status,0,target)
      assert.equal(result.stdout.toString(),"test")
      assert.deepEqual(obs.events,expected)
    }
    realFile(compile,release)
    const host=module(probe)
    assert.equal(runSystem(host,{write(){}}),69)
    let out=""
    const local=nodeSystem([])
    const open=local.files.open
    local.files.open=path=>{
      assert.equal(Buffer.from(path).toString(),"README.md")
      return open(Buffer.from(fileURLToPath(new URL("README.md",root))))
    }
    assert.equal(runSystem(host,{write:c=>out+=String.fromCharCode(c)},local),0)
    assert.equal(out,bytes("README.md").subarray(0,8).toString("latin1")+"\n")
    assert.equal(runSystem(module(slots),{},local),0)
    const env=module(argumentsSource.replace("argumentInto","environmentInto"))
    let item=""
    assert.equal(runSystem(env,{write:c=>item+=String.fromCharCode(c)},{environment:["A=42"]}),0)
    assert.equal(item,"A=42")
    assert.equal(runSystem(module(clock),{}, {ticks:()=>0}),0)
    let ms=0, live=0, reads=0
    const files={
      open(path) {
        if(Buffer.from(path).toString()==="denied")throw {errno:13}
        assert.equal(Buffer.from(path).toString(),"例.txt")
        live++
        return 0
      },
      read(){return Buffer.from(reads++?"":"test")},
      close(){live--}
    }
    const settings={files,ticks:()=>ms,now:()=>86401000,wait:n=>{ms+=n},waitInput:()=>1}
    assert.equal(runSystem(module(source),{write(){}},settings),0)
    assert.equal(live,0)
    const failure=module(`use Std.System;use Std.IO.File;use Std.Diagnostics;
      attempt()? noalloc={f=File.open("例.txt")?;File.close(f)?;}
      main={e=attempt() catch c=>c;Diagnostics.kind(e) == System.retry => 0;1;}`)
    assert.equal(runSystem(failure,{}, {files:{...files,open(){throw {code:"EAGAIN"}}}}),0)
    const trap=module('use Std.IO.File;main={f=File.open("例.txt")?;1/read;}')
    assert.throws(()=>runSystem(trap,{read:()=>0},settings),WebAssembly.RuntimeError)
    assert.equal(live,0)
    const mix='use Std.System;main={tcp.close(0)!=tcp.error=>1;System.platform();}'
    const mixed=module(mix)
    assert(WebAssembly.Module.imports(mixed).some(i=>i.name==="mix"))
    if(WebAssembly.Suspending)assert.equal(await runTcp(mixed,{},{listen(){throw Error("unexpected listen")}}),4)
    for(const os of ["windows-x64","windows-arm64"]) {
      const img=Buffer.from(compile(mix,os,options))
      format?.(os,img)
      assert.equal(machine(os,img)().status,3)
    }
    if(release) {
      const cold=module("use Std.System; main=0;")
      assert.equal(WebAssembly.Module.imports(cold).length,0)
    }
  }
  console.log("ok  system ABI, six native targets, real local files, Wasm capabilities, cancellation and mixed TCP")
}

if(process.argv[1]===fileURLToPath(import.meta.url)) {
  const build=await openCompiler(bytes("bin/jalc.wasm"))
  const seed=await openCompiler(bytes("bin/j0.wasm"),bytes("bin/jalc.j0"))
  await verifySystem({
    compile(...args) {
      const image=build(...args)
      assert.deepEqual(image,seed(...args))
      return image
    },
    invalid(source,re) { for(const compiler of [build,seed])assert.throws(()=>compiler(source,"check",{stdlib}),re) }
  })
}
