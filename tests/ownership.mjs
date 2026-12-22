// Exercise real generated programs. The caller compares seed and self-hosted
// output before running each image in both development and release modes.
import { strict as assert } from "node:assert"
import { machine } from "./isa/host.mjs"
import { targets } from "../web/compiler.mjs"

export function verifyOwnership({compile, check, invalid, execute, stdlib}) {
  const memory = "use Std.Memory as M;"
  const lifetime = memory + `
    observe(v:M.View) noalloc = { print M.at(v,0) catch e=>e; 0; }
    object Reader(tag) { retain(s:M.Shared) noalloc = s; }
    make(n)? = {
      x=M.allocate(n)?;
      do M.put(x,0,42)?;
      v=x;
      defer observe(v);
      n==1 => x;
      M.clone(x)?;
    }
    run()? = {
      a=make(1)?;
      b=M.clone(a)?;
      do M.put(b,0,17)?;
      print M.get(a,0)?;
      old=M.slice(a,0,1)?;
      do M.failAfter(0);
      print M.grow(a,8) catch e=>e;
      print M.at(old,0)?;
      do M.allowAllocations();
      do M.grow(a,8)?;
      print M.at(old,0) catch e=>e;
      print M.get(a,7)?;
      immutable=M.freeze(b)?;
      alias=immutable;
      third=Reader(1).retain(alias);
      print M.references(third);
      do M.put(b,0,91)?;
      print M.readAt(third,0)?;
      print M.liveBlocks();
      0;
    }
    main={ do run()?; print M.allocations(); print M.releases(); M.liveBlocks(); }
  `
  const expected="42\n42\n77\n42\n78\n0\n3\n17\n3\n4\n4\n"
  for (const name of Object.keys(targets)) {
    for (const release of [false,true]) {
      const image = compile(lifetime,name,{stdlib,release})
      if (name === "wasm32") assert.deepEqual(execute(image), [0,expected])
      else if (name !== "macos-system" && name !== "check") {
        const run = machine(name,Buffer.from(image))()
        assert.equal(run.status,0,name)
        assert.equal(run.stdout.toString(),expected,name)
      }
    }
  }
  check(memory+`
    use Std.Convert;
    buffer b[4];
    main noalloc={
      do M.failAfter(0);
      do M.fill(edit b,65)?;
      print M.sliceInto(edit b,"xyz",3,0)?;
      print M.sliceInto(edit b,"xyz",4294967295,2) catch e=>e;
      print M.sliceInto(edit b,"xyz",1,4294967295) catch e=>e;
      write b;
      do M.sliceInto(edit b,"xyz",1,2)?;
      write b;
      M.compare("x","x")!=0 => 1;
      M.compare("x","xy")>=0 => 2;
      M.compare("z","a")<=0 => 3;
      do Convert.formatInto(edit b,42)?;
      print M.allocations();
      M.releases();
    }`,0,"0\n75\n75\nAAAAyzAA0\n")
  check(memory+`
    step(n)? = {
      a=M.allocate(1)?;
      b=M.bytes("a")?;
      c=b;
      n>0 => next n-1;
      do M.get(a,1)?;
      0;
    }
    main={ print step(1024) catch e=>e; print M.allocations(); print M.releases(); M.liveBlocks(); }
  `,0,"75\n2050\n2050\n")
  check(memory+`
    build()?={ a=M.allocate(1)?; do M.put(a,0,42)?; b=M.clone(a)?; b; }
    probe()?={ a=build()?; M.get(a,0)?; }
    main={
      do M.failAfter(1);
      print probe() catch e=>e;
      print M.liveBlocks();
      do M.allowAllocations();
      print probe()?;
      print M.allocations();
      M.releases();
    }`,3,"77\n0\n42\n3\n")
  check(memory+`
    buffer data[1]:u32;
    readWord()?={
      data[0] -> 4294967295;
      a=M.words(data)?;
      b=M.thaw(a)?;
      do M.put(b,0,1)?;
      print M.readAt(a,0)?;
      text=M.bytes("Jalium")?;
      print M.readAt(text,0)?;
      M.sharedLength(text);
    }
    main={ print readWord()?; M.liveBlocks(); }`,0,"4294967295\n74\n6\n")
  check(memory+`
    test()?={
      a=M.allocate(0)?;
      empty=M.slice(a,0,0)?;
      print M.at(empty,0) catch e=>e;
      do M.grow(a,1)?;
      print M.grow(a,4294967295) catch e=>e;
      do M.put(a,0,42)?;
      M.get(a,0)?;
    }
    main={print test()?;M.liveBlocks();}`,0,"75\n77\n42\n")
  check(memory+`
    probe()?={
      a=M.allocate(1)?;
      when true { b=M.allocate(2)?; do M.put(b,1,33)?; }
      each i<4 { b=M.allocate(i)?; do M.length(b); }
      print M.liveBlocks();
      fail 65;
    }
    main={print probe() catch e=>e;print M.allocations();M.releases();}`,6,"1\n65\n6\n")
  // Two adjacent free blocks must be usable for a larger request even
  // while the block beyond them stays live. On real exhaustion the old
  // data and its view remain valid. Exercise the same Wasm heap repeatedly.
  const pressure = memory+`
    work()?={
      anchor=M.allocate(1)?;
      do M.put(anchor,0,42)?;
      when true {
        a=M.allocate(60000)?;
        b=M.allocate(60000)?;
        do M.put(b,0,66)?;
        do M.put(a,0,99)?;
        do M.grow(anchor,110000)?;
      }
      v=anchor;
      c=M.allocate(115000)?;
      M.get(c,0)?!=0 => fail 91;
      code=M.grow(anchor,120000) catch e=>e;
      code!=77 => fail 92;
      M.at(v,0)?!=42 => fail 93;
      M.get(anchor,0)?;
    }
    main={
      n=work()?;
      M.liveBlocks()!=0 => 94;
      n;
    }`
  for (const release of [false,true]) {
    const image = compile(pressure,"wasm32",{stdlib,release})
    const instance = new WebAssembly.Instance(new WebAssembly.Module(image))
    for (let i=0;i<8;i++) assert.equal(instance.exports.main(),42)
  }
  check(memory+`
    checkRef(s:M.Shared) noalloc={
      more=s;
      print M.references(more);
      0;
    }
    observe(v:M.View) noalloc={ print M.at(v,0) catch e=>e; 0; }
    work()?={
      a=M.allocate(1)?;
      v=a;
      defer observe(v);
      do M.grow(a,2)?;
      snap=M.freeze(a)?;
      do M.failAfter(0);
      defer M.allowAllocations();
      do checkRef(snap);
      print M.references(snap);
      0;
    }
    main={do work()?; print M.allocations(); M.releases();}`,3,"2\n1\n78\n3\n")
  // Vary the failure point across allocate, clone, grow, freeze and thaw.
  // A guard can return after two successful allocations. The other path
  // needs five. Compare the exact allocation delta on every exit.
  const repeated = memory+`
    exercise(n,value,mode)?={
      a=M.allocate(n)?;
      do M.put(a,n-1,value)?;
      b=M.clone(a)?;
      do M.put(b,n-1,value+1)?;
      v=M.slice(a,n-1,1)?;
      mode==0 => M.at(v,0)?;
      do M.grow(a,n*3)?;
      M.get(a,n*3-1)?!=0 => fail 99;
      saved=M.freeze(a)?;
      alias=saved;
      M.references(alias)!=2 => fail 96;
      do M.put(a,n-1,value+2)?;
      copy=M.thaw(alias)?;
      M.get(copy,n-1)?!=value => fail 97;
      M.get(b,n-1)?!=value+1 => fail 98;
      M.get(a,n-1)?;
    }
    main={
      n=read+1;
      value=read;
      mode=read;
      allowance=read;
      before=M.allocations();
      do M.failAfter(allowance);
      code=exercise(n,value,mode) catch e=>e;
      do M.allowAllocations();
      M.liveBlocks()!=0 => 9999;
      code+(M.allocations()-before)*10000;
    }`
  for (const release of [false,true]) {
    const image = compile(repeated,"wasm32",{stdlib,release})
    let input, seed=31415
    const byte = () => ((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>16)&255
    const app = new WebAssembly.Instance(new WebAssembly.Module(image),{env:{read:()=>input.shift()}})
    for (let i=0;i<4096;i++) {
      const size=byte(), value=byte(), mode=byte()%2, allowance=byte()%7
      input=[size,value,mode,allowance]
      const required=mode?5:2
      const expected=allowance<required?77:value+2*mode
      assert.equal(app.exports.main(),Math.min(allowance,required)*10000+expected,
        JSON.stringify({i,size,value,mode,allowance}))
    }
  }
  invalid(memory+`module ConvertOne[T]{duplicate(s:M.Shared,n:T)? noalloc={
    result=M.thaw(s)?;n;
  }}use ConvertOne[u32] as C;main=0;`,/C.duplicate -> Memory.thaw -> .*may allocate/)
  invalid(memory+`module Batch[T]{copyOne(n:T)?={a=M.allocate(1)?;n;}}
    use Batch[u32] as B;main noalloc=B.copyOne(1)?;`,
    /main -> B.copyOne -> Memory.allocate -> .*may allocate/)
  invalid(memory+`use Std.Convert;buffer out[10];format(n)?={
    count=Convert.formatInto(edit out,n)?; text=M.bytes(out[0..count])?; M.sharedLength(text);
    }main noalloc=format(42)?;`,/main -> format -> Memory.bytes -> .*may allocate/)
  invalid(memory+"main={a=M.allocate(1)?;b=a;M.put(b,0,3)?;}",/type mismatch/)
  for (const source of [
    "f()?={a=M.allocate(1)?;v=a;v;}main=0;",
    "f(v:M.View)=v;main=0;",
    "f(a:M.Owned)=a;main=0;",
    "main={a=M.allocate(1)?;b:=a;0;}",
    "main={a=M.allocate(1)?;b={a;};0;}",
    "main={a=M.allocate(1)?;b [s=a]={0;};0;}",
    "main={a=M.allocate(1)?;a.key;}",
    "main={a=M.Owned(8);0;}",
    "main={a=M.Shared(8);0;}",
    "main={a=M.View(8,0,0,1);0;}",
    "main={do M.allocate(1)?;0;}",
    "object A(n){id(s:M.Shared)=s;}main={a=M.bytes(\"X\")?;do A(2).id(a);0;}",
    "main=M.length(M.allocate(1)?);",
    "main={a=M.allocate(1)?;b=M.clone(a) catch e=>a;0;}",
    "use Std.Memory._del as release;main=release(8);",
    "main={defer M._del(8);0;}",
    "buffer bad[2]:M.Shared;main=0;"
  ]) invalid(memory+source,/ownership|escaping borrow/)
  console.log("ok  Std.Memory transfers, borrowed views, shared values, failure injection and noalloc")
}
