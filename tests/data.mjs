import assert from "node:assert/strict"
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from "node:fs"
import {join} from "node:path"
import {tmpdir} from "node:os"
import {spawnSync} from "node:child_process"
import {openCompiler,targets} from "../web/compiler.mjs"
import {createSystem,runSystem} from "../web/system.mjs"
import {nodeSystem} from "../tools/node-system.mjs"
import {machine} from "./isa/host.mjs"
import {dataObserver} from "./isa/data.mjs"

const read=name=>readFileSync(new URL("../"+name,import.meta.url))
const stdlib=read("stdlib/Std.jalpkg")
const build=await openCompiler(read("bin/jalc.wasm"))
const seed=await openCompiler(read("bin/j0.wasm"),read("bin/jalc.j0"))
const expected="2000-03-01T00:00:00Z\n𝄞\n-12345678901234567890123456789012345678901234567890\n12345678901234567.890000000000001\n"
const saved="12345678901234567890.000000000001\n2024-03-01T00:00:00Z\n"
const programs=["tests/data.jal","tests/data-file.jal","tests/directory.jal","examples/standard/data/main.jal"].map(read)
const local=({darwin:"macos",linux:"linux",win32:"windows"})[process.platform]+"-"+process.arch
function real(target,images){
  const dir=mkdtempSync(join(tmpdir(),"M12 数据 "))
  try{
    function run(i){
      const file=join(dir,"prog"+i+(process.platform==="win32"?".exe":""))
      writeFileSync(file,images[i],{mode:0o755})
      if(target==="wasm32"){
        const prev=process.cwd(),bytes=[]
        process.chdir(dir)
        try{
          const status=runSystem(new WebAssembly.Module(images[i]),{write:c=>bytes.push(c)},nodeSystem([]))
          assert.equal(status,0)
          return Buffer.from(bytes).toString()
        }finally{process.chdir(prev)}
      }
      const r=spawnSync(file,[],{cwd:dir,timeout:15000})
      assert.ifError(r.error)
      assert.equal(r.status,0,target+" "+i+" "+r.stderr)
      return r.stdout.toString()
    }
    assert.equal(run(0),expected)
    assert.equal(run(1),"abXYef")
    assert.equal(readFileSync(join(dir,"文件.txt"),"utf8"),"done")
    assert.equal(readFileSync(join(dir,"副本.txt"),"utf8"),"abXYef")
    assert.equal(readFileSync(join(dir,"空")).length,0)
    assert(run(2).split("\n").includes("文件.txt"))
    assert.equal(run(3),saved)
    const bytes=readFileSync(join(dir,"海湾.jdata"))
    assert.equal(bytes.readUInt32BE(),bytes.length-4)
    assert(bytes.subarray(4).toString().includes(saved.split("\n")[0]))
  }finally{rmSync(dir,{recursive:true,force:true})}
}

for(const release of [false,true]){
  for(const [target,tag] of Object.entries(targets)){
    if(tag==="?")continue
    const images=programs.map(source=>{
      const image=Buffer.from(build(source,target,{stdlib,release}))
      assert(image.equals(Buffer.from(seed(source,target,{stdlib,release}))),target+" seed mismatch")
      return image
    })
    if("mdalwv".includes(tag)){
      for(const [i,want] of [expected,"abXYef","文件.txt\n",saved].entries()){
        const obs=dataObserver()
        const result=machine(target,images[i])(undefined,obs)
        assert.equal(result.status,0,target+" "+i)
        assert.equal(result.stdout.toString(),want)
        assert.equal(obs.handles.size,0)
        if(i===1){
          assert.equal(obs.files.get("文件.txt").toString(),"done")
          assert.equal(obs.files.get("副本.txt").toString(),"abXYef")
        }
      }
    }
    if(target===local||tag==="b"||tag==="j"&&process.platform==="darwin")real(target,images)
    console.log("ok  M12",target,release?"release":"debug")
  }
}

function grammar(release){
  const module=new WebAssembly.Module(build(`use Std.Serialization.Json;
    buffer s[160]; buffer one[1];
    main={
        do Json.begin(edit s)?;
        result [n=0]={
            c=read;
            c==256 => Json.finish(s)?;
            one[0] -> c;
            do Json.feed(edit s,one)?;
            next n+1;
        };
        result;
    }`,"wasm32",{stdlib,release}))
  let cursor,data
  const app=new WebAssembly.Instance(module,{env:{sys:()=>{throw Error("unexpected system call")},read:()=>data[cursor++]??256}})
  function check(value,valid){
    data=Buffer.from(value)
    cursor=0
    assert.equal(app.exports.main()===0,valid,String(value))
  }
  for(const value of ["",",","-","1.","-0.","1e","00","01","+2","1e+","NaN","[1 2]","[1,]","[}",
      '{"x":1,}',"true false","truex",'{"a"}','{"a":}',"[[[]]","truf","nUll",'"\\uD800"',
      '"\\uDC00"','"\\uD800\\u0041"','"\\z"','"\n"','"\\u000G"',Buffer.of(34,0xc0,0x80,34),
      Buffer.of(34,0xed,0xa0,0x80,34),Buffer.of(34,0xf4,0x90,0x80,0x80,34),
      "[".repeat(65)+"]".repeat(65)])check(value,false)
  for(const value of ["[]","true","-0","-3.14E+15","null","false","  {}\t\r\n",
      '"\\u0000\\t\\b\\n\\f\\/\\r\\\\\\""', "[".repeat(64)+"]".repeat(64),
      JSON.stringify({key:[123,{},null,false,"🧭水",["a",true]]})])check(value,true)
  for(let i=0;i<500;i++){
    const text=JSON.stringify({n:i-240,s:"中文"+i+"\n",nested:[i/37,[],{}]})
    const pos=(i*73)%text.length
    const variant=text.slice(0,pos)+['"',":",",","0","}","["," "][i%7]+text.slice(pos+1)
    let ok=true
    try{JSON.parse(variant)}catch{ok=false}
    check(variant,ok)
  }
}

function failures(release){
  const module=source=>new WebAssembly.Module(build("use Std.IO.File;use Std.IO.Stream;use Std.System;use Std.Diagnostics;"+source,"wasm32",{stdlib,release}))
  const save=module('main={result=File.save("x","abcdef") catch e=>e; Diagnostics.kind(result);}')
  const partial=module(`main={f=File.create("x")?; defer File.dispose(f);
      p=Stream.writeFully(f,"abcdef"); p.count!=2 => 1; Diagnostics.kind(p.error);}`)
  let opens=0,closes=0,flushes=0,output=[]
  const files={
    open(){opens++;return 33},read(){return Buffer.alloc(0)},
    write(fd,bytes){assert.equal(fd,33);output.push(bytes[0]);bytes.fill(255);return 1},
    flush(){flushes++},close(){closes++}
  }
  assert.equal(runSystem(save,{},{}),-1>>>0)
  assert.equal(runSystem(save,{}, {files:{...files,flush:null}}),-1>>>0)
  assert.equal(opens,0)
  assert.equal(runSystem(save,{}, {files}),6)
  assert.equal(Buffer.from(output).toString(),"abcdef")
  assert.equal(flushes,1)
  const disk=()=>{throw {errno:28}}
  assert.equal(runSystem(save,{}, {files:{...files,write:()=>0}}),-7>>>0)
  assert.equal(runSystem(save,{}, {files:{...files,write:()=>7}}),-7>>>0)
  assert.equal(runSystem(save,{}, {files:{...files,flush:disk}}),-12>>>0)
  assert.equal(runSystem(save,{}, {files:{...files,close(){closes++;disk()}}}),-12>>>0)
  let first=true
  assert.equal(runSystem(partial,{}, {files:{...files,write(){
    if(!first)throw {name:"NotAllowedError"}
    first=false;return 2
  }}}),-2>>>0)
  const signal=new AbortController()
  assert.equal(runSystem(save,{}, {signal:signal.signal,files:{...files,write(){signal.abort();return 1}}}),-6>>>0)
  assert.equal(opens,closes)
  const stage=module(`buffer paths[32];main={
    n=File.saveStaged(edit paths,"new","old","body") catch e=>e;
    Diagnostics.kind(n);
  }`)
  for(const fault of ["write","flush","close","publish","none"]){
    const events=[]
    let content="original",buffer=""
    function event(step){events.push(step);if(step===fault)disk()}
    const options={files:{...files,
      open(name,mode){
        assert.equal(Buffer.from(name).toString(),"new")
        assert.equal(mode,1)
        event("open")
        return 1
      },
      write(_,bytes){event("write");buffer=Buffer.from(bytes).toString();return bytes.length},
      flush(){event("flush")},
      close(){event("close")},
      publish(a,b){
        assert.equal(Buffer.from(a).toString(),"new")
        assert.equal(Buffer.from(b).toString(),"old")
        event("publish")
        content=buffer
      }}}
    assert.equal(runSystem(stage,{},options),fault==="none"?4:-12>>>0)
    assert.equal(content,fault==="none"?"body":"original")
    assert.equal(events.filter(e=>e==="close").length,1)
    if(events.includes("publish"))assert.deepEqual(events,["open","write","flush","close","publish"])
  }
  const memory=new ArrayBuffer(32)
  const host=createSystem(()=>memory,{files})
  assert.equal(host.call(0,0,33,26),-8)
  assert.equal(host.call(0,0,1,27),-3)
  host.dispose()
}
for(const release of [false,true]){grammar(release);failures(release)}
console.log("ok  JSON bytewise grammar, UTF-8, rollback, short writes, quota errors, permission changes and cleanup")
