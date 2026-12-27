import assert from "node:assert/strict"
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from "node:fs"
import {join} from "node:path"
import {tmpdir} from "node:os"
import {spawnSync} from "node:child_process"
import {openCompiler,targets} from "../web/compiler.mjs"
import {createSystem,runSystem} from "../web/system.mjs"
import {nodeSystem} from "../tools/node-system.mjs"
import {packStandard,unpack} from "../tools/standard-package.mjs"
import {machine} from "./isa/host.mjs"
import {dataObserver} from "./isa/data.mjs"

const read=name=>readFileSync(new URL("../"+name,import.meta.url))
const stdlib=read("stdlib/Std.jalpkg")
const build=await openCompiler(read("bin/jalc.wasm"))
const seed=await openCompiler(read("bin/j0.wasm"),read("bin/jalc.j0"))
const local=({darwin:"macos",linux:"linux",win32:"windows"})[process.platform]+"-"+process.arch
function real(target,image,stream){
  const dir=mkdtempSync(join(tmpdir(),"Jalium-stream-"))
  try{
    if(target==="wasm32"){
      const prev=process.cwd()
      process.chdir(dir)
      try{assert.equal(runSystem(new WebAssembly.Module(image),{},nodeSystem([])),0)}
      finally{process.chdir(prev)}
    }else{
      const file=join(dir,"program"+(process.platform==="win32"?".exe":""))
      writeFileSync(file,image,{mode:0o755})
      const r=spawnSync(file,[],{cwd:dir,timeout:20000})
      assert.ifError(r.error)
      assert.equal(r.status,0,target+" "+r.stderr)
    }
    if(stream){
      assert.equal(readFileSync(join(dir,"stream.tmp"),"utf8"),"aZcd12!")
      assert.equal(readFileSync(join(dir,"append.tmp"),"utf8"),"new")
    }
  }finally{rmSync(dir,{recursive:true,force:true})}
}
for(const release of [false,true]){
  for(const [target,tag] of Object.entries(targets)){
    if(tag==="?")continue
    for(const name of ["heap","stream"]){
      const source=read("tests/"+name+".jal")
      const image=Buffer.from(build(source,target,{stdlib,release}))
      assert(image.equals(Buffer.from(seed(source,target,{stdlib,release}))),target+" "+name+" seed mismatch")
      if("mdalwv".includes(tag)){
        const obs={...dataObserver(),checkMappings:true}
        const result=machine(target,image,{large:true})(undefined,obs)
        assert.equal(result.status,0,target+" "+name)
        assert.equal(obs.handles.size,0)
        if(name==="stream"){
          assert.equal(obs.files.get("stream.tmp").toString(),"aZcd12!")
          assert.equal(obs.files.get("append.tmp").toString(),"new")
        }
      }
      if(target===local||tag==="b"||tag==="j"&&process.platform==="darwin")real(target,image,name==="stream")
    }
    console.log("ok  heap/stream",target,release?"release":"debug")
  }
}

// Exercise mappings larger than the former aggregate heap on real hosts.
// Exceed the old descriptor count without asking a CI worker to
// physically commit one OS page for each handle. Then grow and release
// the directory again while tracking stale generations.
const directory=`use Std.Memory.Heap;
use Std.IO.Stream;
buffer handles[180000]:Heap.Block;
main={
    each i<handles.size {
        b=Heap.allocate(0)?;
        handles[i] -> b;
    }
    Heap.count()!=handles.size or Heap.used()!=0 => 71;
    each j<handles.size {
        i=(j*73)%handles.size;
        do Heap.free(handles[i])?;
    }
    Heap.count()!=0 or Heap.valid(handles[0]) => 72;
    s=Stream.memory(0)?;
    do Stream.seek(s,134217727)?;
    do Stream.writeByte(s,17)?;
    do Stream.setLength(s,9)?;
    do Stream.setLength(s,134217728)?;
    do Stream.seek(s,134217727)?;
    Stream.readByte(s)?!=0 => 73;
    do Stream.setCapacity(s,134217728)?;
    do Stream.setLength(s,1)?;
    do Stream.setCapacity(s,8)?;
    do Stream.seek(s,7)?;
    do Stream.writeByte(s,42)?;
    do Stream.seek(s,6)?;
    Stream.readByte(s)?!=0 or Stream.readByte(s)?!=42 => 74;
    do Stream.close(s)?;
    Heap.count();
}`
const stress=`use Std.Memory.Heap;
use Std.IO.Stream;
use Std.System;
list keys[64]:Heap.Block;
buffer sizes[64]:u32;
buffer values[64];
list dynamic;
main={
    each i < 64 {
        b=Heap.allocate(0)?;
        keys[] -> b;
    }
    total:=0;
    seed:=0x78a06919;
    each step < 4096 {
        seed -> seed*%1664525+%1013904223;
        i=(seed>>8)&63;
        n=(seed>>16)&4095;
        a=keys[i];
        old=sizes[i];
        when old!=0 {
            Heap.get(a,0)?!=values[i] or Heap.get(a,old-1)?!=values[i] => 1;
        }
        when (seed&31)==0 {
            do Heap.free(a)?;
            keys[i] -> Heap.allocate(n)?;
            Heap.valid(a) => 2;
            when n!=0 { Heap.get(keys[i],n-1)?!=0 => 3; }
        }
        when (seed&31)!=0 {
            do Heap.resize(a,n)?;
            when old!=0 and n!=0 {
                min={n<old=>n;old;};
                Heap.get(a,min-1)?!=values[i] => 4;
            }
            when n>old { Heap.get(a,n-1)?!=0 or Heap.get(a,old)?!=0 => 5; }
        }
        sizes[i] -> n;
        values[i] -> 1+step%254;
        do Heap.fill(keys[i],0,n,values[i])?;
        total -> total-old+n;
        Heap.used()!=total or Heap.count()!=64 => 6;
        when step%63==0 { do Heap.compact(); }
        dynamic[] -> step%255;
    }
    each i < 64 {
        b=keys[i];
        each j < sizes[i] { Heap.get(b,j)?!=values[i] => 7; }
        do Heap.free(b)?;
    }
    s=Stream.memory(1)?;
    do Stream.writeAll(s,dynamic[0..dynamic.size])?;
    do Stream.seek(s,0)?;
    each i<dynamic.size { Stream.readByte(s)?!=i%255 => 8; }
    do Stream.close(s)?;
    big=83886081;
    a=Heap.allocate(big)?;
    stream=Stream.memory(16777217)?;
    usage=Heap.usage();
    usage.low!=big+16777217 or usage.high!=0 or usage.blocks!=2 => 9;
    do Stream.seek(stream,16777216)?;
    do Stream.writeByte(stream,165)?;
    do Heap.put(a,big-1,0xfa)?;
    do Heap.free(a)?;
    do Stream.seek(stream,16777216)?;
    Stream.readByte(stream)?!=165 => 11;
    do Stream.close(stream)?;
    b=Heap.allocate(big)?;
    Heap.get(b,big-1)?!=0 => 10;
    do Heap.free(b)?;
    Heap.count();
}`
const random=read("tests/stream-random.jal")
for(const release of [false,true]){
  for(const target of ["wasm32",local]){
    real(target,Buffer.from(build(stress,target,{stdlib,release})),false)
    real(target,Buffer.from(build(directory,target,{stdlib,release})),false)
    real(target,Buffer.from(build(random,target,{stdlib,release})),false)
  }
}
console.log("ok  180000 dynamic handles, stale generations and zeroed sparse regrowth")
console.log("ok  4096 heap operations, resize, growable list and independent mappings above 64 MiB")
console.log("ok  4096 mixed operations on file and memory streams against an independent array")

for(const release of [false,true]){
  function module(src){
    return new WebAssembly.Module(build("use Std.IO.Stream;use Std.Memory.Heap;use Std.System;"+src,"wasm32",{stdlib,release}))
  }
  // A failed close is retryable. Only the uncommitted suffix is written.
  const buffered=module(`main={
    s=Stream.create("file")?;
    do Stream.setBufferSize(s,16)?;
    do Stream.writeAll(s,"abcdef")?;
    denied=Stream.close(s) catch e=>e;
    denied!=System.denied or !Stream.valid(s) or Stream.position(s)?!=6 => 1;
    do Stream.flush(s)?;
    do Stream.close(s)?;
    Heap.count();
  }`)
  let attempts=0,closed=0,position=0
  const bytes=[]
  const files={
    open(){return 1},read(){return new Uint8Array()},seek(fd,n){position=n},
    write(fd,data){
      if(++attempts===2)throw {name:"NotAllowedError"}
      const n=Math.min(2,data.length)
      bytes.push(...data.subarray(0,n))
      position+=n
      return n
    },
    flush(){},info(){return {position,length:bytes.length}},close(){closed++}
  }
  assert.equal(runSystem(buffered,{},{files}),0)
  assert.equal(Buffer.from(bytes).toString(),"abcdef")
  assert.equal(closed,1)
  const partial=module(`buffer part[8];main={
    src=Stream.fromBytes("abcdefgh",false)?;
    defer Stream.dispose(src);
    dst=Stream.replace("file")?;
    defer Stream.dispose(dst);
    p=Stream.copyProgress(src,dst,edit part);
    p.low!=2 or p.high!=0 or p.error!=System.denied => 2;
    Stream.position(src)?!=2 or Stream.readByte(src)?!='c' => 3;
    0;
  }`)
  attempts=0
  assert.equal(runSystem(partial,{},{files}),0)
  assert.equal(closed,2)
  // Cross 4 GiB in a pending write and in a read-ahead buffer. Model a
  // sparse file so the test never needs a multi-gigabyte disk or buffer.
  const wide=module(`main={
    s=Stream.update("wide")?;
    do Stream.setBufferSize(s,16)?;
    do Stream.seek(s,0xfffffffe)?;
    do Stream.writeAll(s,"abcd")?;
    w=Stream.info(s)?;
    w.positionHigh!=1 or w.position!=2 or w.lengthHigh!=1 or w.length!=2 => 1;
    limit=Stream.length(s) catch e=>e;
    limit!=System.exhausted => 2;
    do Stream.flush(s)?;
    do Stream.setLength64(s,16,1)?;
    do Stream.seekFrom(s,0-%18,Stream.end)?;
    Stream.readByte(s)?!='a' or Stream.position(s)?!=0xffffffff => 3;
    do Stream.seekFrom(s,2,Stream.current)?;
    Stream.readByte(s)?!='d' => 4;
    do Stream.setLength64(s,1,1)?;
    shrunk=Stream.info(s)?;
    shrunk.positionHigh!=1 or shrunk.position!=1 or shrunk.lengthHigh!=1 or shrunk.length!=1 => 5;
    do Stream.setLength(s,7)?;
    Stream.position(s)?!=7 or Stream.length(s)?!=7 => 6;
    do Stream.close(s)?;
    Heap.count();
  }`)
  const sparse=new Map(), lengths=[]
  let cursor=0,extent=0
  assert.equal(runSystem(wide,{},{files:{...files,
    info(){return {position:cursor,length:extent}},
    seek(fd,n){cursor=n},
    setLength(fd,n){
      for(const key of sparse.keys())if(key>=n)sparse.delete(key)
      lengths.push(n)
      extent=n
    },
    write(fd,data){
      for(const byte of data)sparse.set(cursor++,byte)
      extent=Math.max(extent,cursor)
      return data.length
    },
    read(fd,count){
      const n=Math.max(0,Math.min(extent-cursor,count))
      return Uint8Array.from({length:n},()=>sparse.get(cursor++)??0)
    }
  }}),0)
  assert.deepEqual(lengths,[4294967312,4294967297,7])
  assert.equal(cursor,7)
  // Exercise the count carry itself, not just a seek past 4 GiB. The
  // adapter reuses a single short page and the sink keeps no file data.
  const largeCopy=module(`buffer chunk[65536];
    main={
      src=Stream.open("generated")?;
      defer Stream.dispose(src);
      dst=Stream.nullStream()?;
      defer Stream.dispose(dst);
      r=Stream.copyProgress(src,dst,edit chunk);
      r.error!=0 or r.high!=1 or r.low!=123 => 1;
      do Stream.seek(src,0)?;
      over=Stream.copyTo(src,dst,edit chunk) catch e=>e;
      over!=System.exhausted => 2;
      do Stream.seek(src,0)?;
      n=Stream.copyExactly(src,dst,edit chunk,0xffffffff)?;
      n!=0xffffffff or Stream.readInto(src,edit chunk)?!=124 => 3;
      Stream.readInto(src,edit chunk)?;
    }`)
  const page=new Uint8Array(65521)
  const extent64=4294967296+123
  const rest=[]
  let remaining=extent64, reads=0, closes=0
  assert.equal(runSystem(largeCopy,{}, {files:{
    open(){return 1},
    seek(fd,offset){rest.push(remaining);remaining=extent64-offset},
    read(fd,requested){
      const n=Math.min(page.length,requested,remaining)
      remaining-=n
      ++reads
      return n===page.length?page:page.subarray(0,n)
    },
    close(){++closes}
  }}),0)
  assert.equal(remaining,0)
  assert.deepEqual(rest,[0,0])
  assert(reads>3*65536)
  assert.equal(closes,1)
  const grow=module(`list user;
    main={
      user[] -> 7;
      first=Heap.allocate(2097153)?;
      do Heap.put(first,2097152,55)?;
      other=Heap.allocate(513)?;
      do Heap.put(other,512,89)?;
      do Heap.resize(first,3145729)?;
      Heap.get(first,2097152)?!=55 or Heap.get(other,512)?!=89 or user[0]!=7 => 4;
      do Heap.free(other)?;
      do Heap.free(first)?;
      each j < 512 {
        h=Heap.allocate(4096)?;
        do Heap.put(h,2048,3)?;
        do Heap.free(h)?;
      }
      Heap.count();
    }`)
  assert.equal(runSystem(grow,{},{}),0)
  // A host policy can refuse capacity without losing the old mapping.
  // Keep the smaller stream table only in this test package.
  const tiny=packStandard(unpack(stdlib).map(data=>Buffer.from(data.toString()
    .replace("buffer _table[16384]","buffer _table[48]")))).bytes
  const compact=new WebAssembly.Module(build(`use Std.Memory.Heap;use Std.System;
    main={
      Heap.limit()<=67108864 => 1;
      left=Heap.allocate(32)?;
      last=Heap.allocate(32)?;
      do Heap.put32(last,20,0x11223344)?;
      failGrowth=Heap.resize(last,33) catch e=>e;
      failGrowth!=System.exhausted or Heap.get32(last,20)?!=0x11223344 or Heap.size(last)?!=32=>5;
      do Heap.free(left)?;
      bigger=Heap.reallocate(last,64)?;
      Heap.get32(last,20)?!=0x11223344 or Heap.get32(bigger,60)?!=0 => 2;
      denied=Heap.allocate(1) catch e=>Heap.Block(0,e);
      denied.slot!=0 or denied.generation!=System.exhausted or Heap.used()!=64 => 3;
      do Heap.free(bigger)?;
      Heap.valid(last) or Heap.count()!=0 => 4;
      0;
    }`,"wasm32",{stdlib:tiny,release}))
  assert.equal(runSystem(compact,{},{heapBytes:64}),0)
  // Two heap slots and two stream slots. A failed memory stream must
  // release its descriptor. With the table full, replace must not even
  // open the path, or the host may truncate an existing file.
  const slots=new WebAssembly.Module(build(`use Std.Memory.Heap;use Std.IO.Stream;use Std.System;
    main={
      a=Heap.allocate(0)?;
      b=Heap.allocate(0)?;
      each i<3 {
        over=Stream.memory(1) catch e=>Stream.Handle(0,e);
        over.slot!=0 or over.generation!=System.exhausted => 1;
      }
      do Heap.free(a)?;
      s=Stream.memory(1)?;
      t=Stream.nullStream()?;
      denied=Stream.replace("keep") catch e=>Stream.Handle(0,e);
      denied.slot!=0 or denied.generation!=System.exhausted => 2;
      do Stream.close(s)?;
      reused=Stream.memory(1)?;
      Stream.valid(s) or !Stream.valid(reused) or Heap.valid(a) => 3;
      do Stream.close(t)?;
      do Stream.close(reused)?;
      do Heap.free(b)?;
      Heap.count();
    }`,"wasm32",{stdlib:tiny,release}))
  let opens=0
  assert.equal(runSystem(slots,{},{heapBlocks:2,files:{...files,open(){opens++;return 1}}}),0)
  assert.equal(opens,0)
  // Exclusive creation may lose a race. No truncating mode is allowed.
  const append=module(`main={
      s=Stream.append("raced")?;
      Stream.position(s)?!=7 => 1;
      Stream.close(s)?;
    }`)
  const modes=[]
  let at=0
  assert.equal(runSystem(append,{},{files:{...files,
    open(path,mode){
      modes.push(mode)
      if(modes.length===1)throw {errno:2}
      if(modes.length===2)throw {errno:17}
      return 1
    },
    info(){return {position:at,length:7}},seek(fd,n){at=n}
  }}),0)
  assert.deepEqual(modes,[4,1,4])
  assert.equal(at,7)
  assert.throws(()=>module("main noalloc={b=Heap.allocate(8)?;Heap.dispose(b);}"),/alloc/i)
  assert.throws(()=>module("main noalloc={b=Heap.Block(1,1);Heap.resize(b,16)?;}"),/alloc/i)
  assert.throws(()=>module("main=Heap._request.size;"))
  assert.throws(()=>module("main=Stream._table[0];"))
  const memory=new ArrayBuffer(128)
  const host=createSystem(()=>memory,{files})
  new Uint8Array(memory)[0]=120
  const key=host.call(1,0,1,16)
  assert(key>0)
  assert.equal(host.call(key,0,15,31),-8)
  assert.equal(host.call(key,114,130,31),-8)
  const fields=new DataView(memory)
  fields.setUint32(0,1,true)
  assert.equal(host.call(key,0,16,31),-1)
  fields.setUint32(0,2,true)
  fields.setUint32(12,0x200000,true)
  assert.equal(host.call(key,0,16,31),-9)
  fields.setUint32(12,0x80000000,true)
  assert.equal(host.call(key,0,16,31),-8)
  assert.equal(host.call(key,0,0,18),0)
  assert.equal(host.call(key,0,16,31),-3)
  assert.equal(host.call(1,0,31,32),-8)
  fields.setUint32(12,64,true)
  assert.equal(host.call(1,0,32,32),0)
  assert.equal(host.call(3,0,32,33),0)
  assert.equal(host.call(63,0,2,34),-8)
  assert.equal(host.call(0,0,1,34),-3)
  assert.equal(host.call(3,0,32,33),0)
  assert.equal(host.call(2,0,32,33),0)
  assert.equal(host.call(0,0,1,35),-3)
  assert.equal(host.call(2,0,32,33),-3)
  host.dispose()
}
console.log("ok  retryable close, partial copy, >4 GiB transfers, buffered 64-bit offsets, growth, slot exhaustion, stale handles, privacy, noalloc and host validation")
