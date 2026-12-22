// Independent array models check each visible result. Exercise generated Jalium
// code in both modes, including copy failures and stale borrows.
import { strict as assert } from "node:assert"
import { targets } from "../web/compiler.mjs"
import { machine } from "./isa/host.mjs"

const imports = "use Std.Collections as C;use Std.Memory as M;"
const kinds = [
  ["list", "listAppend", "listAt", "listRemoveAt"],
  ["stack", "stackPush", "stackPeek", "stackPop"],
  ["queue", "queueEnqueue", "queueFront", "queueDequeue"],
  ["dictionary", "dictionaryPut", "dictionaryGet", "dictionaryRemove"],
  ["set", "setAdd", "setAt", "setDiscard"]
]
const upper = s => s[0].toUpperCase()+s.slice(1)
const flag = "flag(b:bool) noalloc={b=>1;0;}"
const constructor = (kind,fixed) => fixed ? "fixed"+upper(kind) : kind

function operation(index, op, dst) {
  const [,push,get,remove]=kinds[index]
  const bool = expr => `flag(${expr})`
  if (op===0) {
    const put=`C.${push}(${dst},${index===3?"k,":""}v)?`
    return index===4 ? bool(put) : put
  }
  if (op===1) return `C.${get}(${dst}${[0,3,4].includes(index)?",k":""})?`
  if (op===2) {
    const pop=`C.${remove}(${dst}${[0,3,4].includes(index)?",k":""})?`
    return index===4 ? bool(pop) : pop
  }
  return [
    `C.listInsert(${dst},k,v)?`, `C.stackPeek(${dst})?`,
    `C.queueFront(${dst})?`, `C.dictionaryAdd(${dst},k,v)?`,
    bool(`C.setContains(${dst},v)?`)
  ][index]
}

function driver(index,fixed) {
  const kind=kinds[index][0], make=constructor(kind,fixed)
  const body=[]
  for(let op=0;op<4;op++) {
    const expr=operation(index,op,"a")
    const call=expr.startsWith("flag(") ? expr : expr.slice(0,-1)+" catch err=>err"
    body.push(`when op==${op} { print ${call}; }`)
  }
  // A failed boolean insert is observed separately from a duplicate.
  if(index===4) body[0]=`when op==0 {
    duplicate=C.setContains(a,v)?;
    b=C.setAdd(a,v) catch err=>report(err);
    when duplicate or b { print flag(b); }
  }`
  return imports+flag+`
    report(err)={print err;false;}
    run()?={
      a=C.${make}(3)?;
      backup=C.${kind}(0)?;
      each i<read {
        op=read; k=read; v=read;
        view=a;
        previous=C.capacity(a)?;
        ${body.join("\n")}
        when op==4 { do C.reset(a); print 0; }
        when op==5 { backup -> copy a; print C.count(backup)?; }
        when op==6 { a -> copy backup; print C.count(a)?; }
        n=C.count(a)?;
        print n;
        stamp=C.count(view) catch e=>e;
        when C.capacity(a)?>previous { stamp!=78 => fail 92; }
        when C.capacity(a)?==previous { stamp!=n => fail 93; }
        ${index===0?"each j<n { print C.listAt(a,j)?; }":""}
        ${index===3?"each j<n { key=C.dictionaryKeyAt(a,j)?; print key; print C.dictionaryGet(a,key)?; }":""}
        ${index===4?"each j<n { print C.setAt(a,j)?; }":""}
      }
      each j<C.count(a)? { print ${index===1?"C.stackPop(a)?":index===2?"C.queueDequeue(a)?":"0"}; }
      0;
    }
    main={do run()?;M.liveBlocks();}`
}
function trace(index,fixed) {
  const input=[0], out=[]
  let a=[], saved=[], state=2793+index
  const random=n=>((state=(Math.imul(state,1664525)+1013904223)>>>0)>>>10)%n
  function step(op,k,v) {
    input[0]++
    input.push(op,k,v)
    const n=a.length, full=fixed && n===3
    function run() {
      if(op===4) { a=[]; return 0 }
      if(op===5) { saved=a.map(x=>Array.isArray(x)?[...x]:x); return n }
      if(op===6) { a=saved.map(x=>Array.isArray(x)?[...x]:x); return a.length }
      if(index===3) {
        const i=a.findIndex(x=>x[0]===k)
        if(op===1) return i<0?66:a[i][1]
        if(op===2) return i<0?66:a.splice(i,1)[0][1]
        if(i>=0) {
          if(op===3) return 65
          a[i][1]=v
          return n
        }
        return full?75:a.push([k,v])
      }
      if(index===4) {
        if(op===1) return a[k]??66
        if(op===2) {
          if(!a.includes(k)) return 0
          a.splice(a.indexOf(k),1)
          return 1
        }
        if(op===3) return Number(a.includes(v))
        if(a.includes(v)) return 0
        if(full) return 75
        a.push(v)
        return 1
      }
      if(op===0) return full?75:a.push(v)
      if(index===0) {
        if(op===1) return a[k]??66
        if(op===2) return k>=n?66:a.splice(k,1)[0]
        if(k>n) return 66
        if(full) return 75
        a.splice(k,0,v)
        return n+1
      }
      if(!n) return 66
      if(op===2) return index===1?a.pop():a.shift()
      return index===1?a[n-1]:a[0]
    }
    out.push(run(),a.length)
    if(index===0||index>=3) out.push(...a.flat())
  }
  // Capacity three, wrapped queue, collisions modulo six, duplicate,
  // full update, overrun, deletion, copy, clear, reuse and restoration.
  for(const row of [[1,0,0],[2,0,0],[0,0,0],[0,6,6],[0,12,12],[0,6,6],
      [3,6,31],[0,18,18],[2,0,0],[0,24,24],[5,0,0],[0,30,30],
      [4,0,0],[0,1,1],[6,0,0]]) step(...row)
  for(let i=0;i<200;i++) {
    const op=[0,0,0,0,1,1,2,2,3,3,4,5,6][random(13)]
    step(op,index===3?6*random(10):random(8),index===4?6*random(10):random(256))
  }
  out.push(...(index===1?a.reverse():index===2?a:a.map(()=>0)))
  return [Buffer.from(input),out.join("\n")+"\n"]
}

// Keep the compiler's zero-allocation checks independent of the managed
// allocator. Each fixed layout has one usable position.
function fixedBuffers(check) {
  const tests=[
    ["List",2,"append","at(a,0)","removeAt(edit a,0)"],
    ["Stack",2,"push","peek(a)","pop(edit a)"],
    ["Queue",3,"enqueue","front(a)","dequeue(edit a)"],
    ["Dictionary",3,"put","get(a,7)","remove(edit a,7)"],
    ["Set",2,"add","at(a,0)","discard(edit a,42)"]
  ]
  for(const [kind,width,put,get,remove] of tests) {
    const keyed=kind==="Dictionary"
    const insert=(dst,v)=>`C.${put}(edit ${dst},${keyed?"7,":""}${v})?`
    check(imports+`
      buffer a[${width}]:u32;
      buffer b[${width}]:u32;
      overflow()? noalloc={
        do C.${put}(edit a,${keyed?"8,":""}99)?;
        0;
      }
      main noalloc={
        do M.failAfter(0);
        print C.init${kind}(edit a)?;
        print C.${get} catch err=>err;
        do ${insert("a",42)};
        b -> copy a;
        print overflow() catch err=>err;
        print C.${get}?;
        do C.${remove}?;
        do ${insert("a",12)};
        do C.clear(edit a)?;
        do ${insert("a",11)};
        print C.${get}?;
        print C.${get.replace("(a","(b")}?;
        M.allocations();
      }`,0,"1\n66\n75\n42\n11\n42\n")
  }
}

function lifetimes(check,invalid) {
  check(imports+`
    make()?={
      a=C.queue(2)?;
      do C.queueEnqueue(a,11)?;
      do C.queueEnqueue(a,22)?;
      do C.queueDequeue(a)?;
      do C.queueEnqueue(a,33)?;
      a;
    }
    inspect(v:M.Lens)? noalloc=C.queueFront(v)?;
    test()?={
      a=make()?;
      old=a;
      dest=C.queue(1)?;
      do C.queueEnqueue(dest,55)?;
      prior=dest;
      do M.failAfter(0);
      print C.queueEnqueue(a,44) catch err=>err;
      print inspect(old)?;
      print C.capacity(old)?;
      print C.copyWithin(dest,old) catch err=>err;
      dest -> copy old else { print inspect(prior)?; 0; }
      fail 91;
    }
    main={do test()?;M.liveBlocks();}
  `,0,"77\n22\n2\n75\n55\n")
  check(imports+`
    run()?={
      a=C.fixedList(1)?;
      do C.listAppend(a,41)?;
      b=C.list(2)?;
      do C.listAppend(b,10)?;
      do C.listAppend(b,20)?;
      a -> copy b;
      fail 92;
    }
    main={print run() catch err=>err;M.liveBlocks();}
  `,0,"75\n")
  check(imports+`
    run()?={
      a=C.sharedSet(0)?;
      x=M.bytes("Aa")?;
      equal=M.bytes("Aa")?;
      collision=M.bytes("BB")?;
      !C.sharedSetAdd(a,x)? => fail 1;
      C.sharedSetAdd(a,equal)? => fail 2;
      !C.sharedSetAdd(a,collision)? => fail 3;
      print M.references(x);
      print M.references(equal);
      b=C.clone(a)?;
      c=C.fixedSharedSet(2)?;
      do M.failAfter(0);
      c -> copy a;
      c -> copy c;
      print M.references(x);
      !C.sharedSetDiscard(a,equal)? => fail 4;
      !C.sharedSetContains(a,collision)? => fail 5;
      do C.reset(b);
      print M.references(x);
      z=C.sharedSetAt(c,0)?;
      do C.reset(c);
      print M.readAt(z,1)?;
      0;
    }
    main={do run()?;M.liveBlocks();}
  `,0,"2\n1\n4\n2\n97\n")
  check(imports+`
    numbers()?={
      values=C.fixedDecimalSet(1)?;
      x=Decimal(1.0000);
      y=Decimal(0.25)*4;
      !C.decimalSetAddWithin(values,x)? => fail 1;
      C.decimalSetAdd(values,y)? => fail 2;
      !C.decimalSetContains(values,y)? => fail 3;
      z=C.decimalSetAt(values,0)?;
      z!=y => fail 4;
      huge=BigInt(0xffff_ffff_ffff_ffff_ffff_ffff_ffff_ffff);
      dict=C.bigIntDictionary(1)?;
      do C.bigIntDictionaryAdd(dict,4294967295,huge)?;
      do C.bigIntDictionaryPut(dict,1,huge)?;
      retrieved=C.bigIntDictionaryRemove(dict,4294967295)?;
      retrieved!=huge => fail 5;
      zero=BigInt(0);
      do C.bigIntDictionaryPut(dict,1,zero)?;
      changed=C.bigIntDictionaryGet(dict,1)?;
      changed!=zero => fail 6;
      0;
    }
    main={do numbers()?;M.liveBlocks();}
  `,0)
  check(imports+`
    run()?={
      s=C.fixedSharedStack(1)?;
      q=C.sharedQueue(1)?;
      l=C.fixedSharedList(1)?;
      d=C.fixedSharedDictionary(1)?;
      text=M.bytes("abc")?;
      do C.sharedStackPushWithin(s,text)?;
      popped=C.sharedStackPop(s)?;
      do C.sharedQueueEnqueue(q,popped)?;
      do C.sharedQueueEnqueue(q,text)?;
      removed=C.sharedQueueDequeue(q)?;
      do C.sharedListAppendWithin(l,removed)?;
      do C.sharedListSet(l,0,text)?;
      do C.sharedDictionaryPutWithin(d,42,text)?;
      do C.sharedDictionaryPutWithin(d,42,popped)?;
      print M.references(text);
      item=C.sharedDictionaryGet(d,42)?;
      do C.reset(d);
      print M.readAt(item,2)?;
      0;
    }
    main={do run()?;M.liveBlocks();}
  `,0,"6\n99\n")
  check(imports+`
    run()?={
      a=C.fixedSet(0)?;
      do C.setAdd(a,1)?;
      0;
    }
    main={print run() catch err=>err;M.liveBlocks();}
  `,0,"75\n")
  check(imports+`
    run()?={
      a=C.dictionary(1)?;
      do C.dictionaryAdd(a,0,41)?;
      v=a;
      do M.failAfter(0);
      print C.dictionaryAdd(a,0,42) catch err=>err;
      print C.dictionaryPut(a,2,42) catch err=>err;
      print C.dictionaryGet(v,0)?;
      do C.dictionaryPut(a,0,99)?;
      print C.dictionaryGet(v,0)?;
      print C.listAt(v,0) catch err=>err;
      print C.reserve(a,4294967295) catch err=>err;
      print C.dictionaryRemove(a,0)?;
      0;
    }
    main={do run()?;M.liveBlocks();}
  `,0,"65\n77\n41\n99\n65\n77\n99\n")
  for(const [kind,add] of kinds) {
    const args=kind==="dictionary"?"1,2":"1"
    invalid(imports+`main={a=C.${kind}(1)?;v=a;do C.${add}(v,${args})?;0;}`,/type mismatch|ownership/)
    invalid(imports+`main={a=C.${kind}(1)?;v:=a;0;}`,/ownership/)
    invalid(imports+`main={a=C.${kind}(1)?;v=a;v -> copy a;0;}`,/read-only|ownership/)
    invalid(imports+`f()?={a=C.${kind}(1)?;v=a;v;}main=0;`,/ownership/)
  }
  for(const source of [
    "main={a=C.queue(1)?;a.key;}",
    "main={a=M.Pack(8);0;}",
    "main={v=M.Lens(8,1);0;}",
    "f(a:M.Pack)=0;main=0;",
    "f(a:M.Lens)=a;main=0;",
    "main={do M._cut(8);0;}"
  ]) invalid(imports+source,/ownership/)
  invalid(imports+"main noalloc={x=C.list(0)?;0;}",/may allocate/)
  invalid(imports+`buffer slots[3]:u32;
    element()?={t=M.bytes("a")?; M.sharedLength(t);}
    main noalloc={do C.append(edit slots,element()?)?;0;}`,/element -> Memory.bytes .*may allocate/)
}

function pressure(compile,stdlib) {
  // Fail each allocation in turn, then run again in the same instance.
  // An allocated slot left behind by a previous invocation is observable.
  const source=imports+`
    first(v:M.Lens)? noalloc={
      item=C.sharedQueueFront(v)?;
      M.readAt(item,0)?;
    }
    work()?={
      a=C.sharedQueue(1)?;
      text=M.bytes("x")?;
      do C.sharedQueueEnqueue(a,text)?;
      do C.sharedQueueEnqueue(a,text)?;
      b=C.clone(a)?;
      c=C.sharedQueue(0)?;
      c -> copy a;
      do C.reset(a);
      do C.reset(b);
      first(c)?;
    }
    main={
      before=M.allocations();
      do M.failAfter(read);
      result=work() catch err=>err;
      do M.allowAllocations();
      M.liveBlocks()!=0 => 9999;
      (M.allocations()-before)*1000+result;
    }`
  for(const release of [false,true]) {
    const image=compile(source,"wasm32",{stdlib,release})
    let limit
    const app=new WebAssembly.Instance(new WebAssembly.Module(image),{env:{read:()=>limit}})
    for(let i=0;i<1024;i++) {
      limit=i%8
      assert.equal(app.exports.main(),limit<6?limit*1000+77:6120)
    }
  }
}

export function verifyCollections({compile,check,invalid,execute,stdlib,code}) {
  fixedBuffers(check)
  pressure(compile,stdlib)
  lifetimes(check,invalid)
  const demo=code("compat/collections.jal")
  const output="75\n20\n78\n20\n30\n20\n40\n40\n3\n"
  for(const release of [false,true]) {
    for(const target of Object.keys(targets)) {
      const image=compile(demo,target,{stdlib,release})
      if(target==="wasm32") assert.deepEqual(execute(image),[0,output])
      else if(target!=="check" && target!=="macos-system") {
        const run=machine(target,Buffer.from(image))()
        assert.equal(run.status,0,target)
        assert.equal(run.stdout.toString(),output,target)
      }
    }
  }
  for(const index of kinds.keys()) {
    for(const fixed of [false,true]) {
      const [input,out]=trace(index,fixed)
      check(driver(index,fixed),0,out,input)
    }
  }
  console.log("ok  five collections, both capacity modes, 2150 operations per mode, native images")
}
