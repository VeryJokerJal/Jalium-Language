// Compare the optimized owner path with ordinary calls. Reuse the same
// arena after both successful returns and interruptions. Include direct
// indexing, repeated offsets, empty, full and partially used write logs.
import {strict as assert} from "node:assert"
import {readFileSync as read} from "node:fs"
import {packStandard,unpack} from "../tools/standard-package.mjs"
import {machine} from "./isa/host.mjs"
const stdlib=read(new URL("../stdlib/Std.jalpkg",import.meta.url))
const source=`
use Std.Memory as M;
buffer request[21];
exercise(n,count,d,seed)? = {
    a=M.allocate(n)?;
    sum:=seed;
    x:=seed;
    each i<count {
        x->(x*%7919)+%17;
        j=(x^(x>>9))%d;
        old=M.get(a,j)?;
        got=M.put(a,j,x)?;
        sum->sum+%old+%got;
    }
    print sum;
    print M.get(a,0)?;
    print M.get(a,n-1)?;
    each j<n {t=M.get(a,j)?;sum->sum*%251+%t;}
    sum;
}
offset(n,start,count)? = {
    a=M.allocate(n)?;
    each i in start..count {do M.put(a,i,i*%1921)?;}
    sum:=0;
    each i in start..count { t=M.get(a,i)?; sum->sum+%t; }
    sum;
}
nested(n,count,d,seed)? = {
    b=M.allocate(7)?;
    do M.put(b,2,seed)?;
    print exercise(n,count,d,seed) catch e=>e;
    M.get(b,2)?;
}
stale(n,count,d,seed)? = {
    a=M.allocate(15)?;
    do M.put(a,9,seed)?;
    view=M.slice(a,9,1)?;
    print M.grow(a,n) catch e=>e;
    print M.at(view,0) catch e=>e;
    each i<count {
        at=(i*%23457)%d;
        do M.put(a,at,i^seed)?;
    }
    M.get(a,9)?;
}
changing(n,count,d,seed)? = {
    a=M.allocate(n)?;
    div:=d;
    each i<count {
        at=(i^seed)%div;
        do M.put(a,at,i)?;
        div->div+%1;
    }
    M.get(a,0)?;
}
alias(n,count,d,seed)? = {
    a=M.allocate(n)?;
    b=M.allocate(7)?;
    x:=seed;
    each i<count {
        at=x%d;
        old=M.get(a,at)?;
        do M.put(b,at,i)?;
        x->old+%i;
    }
    print M.get(b,1)?;
    M.get(a,0)?;
}
readTail(n,j,k,v)? = {
    a=M.allocate(n)?;
    M.put(a,j,v)?+%M.get(a,k)?;
}
readShift(n,j,k,v)? = {
    a=M.allocate(n)?;
    M.put(a,j,v)?^M.get(a,k-1)?;
}
manyTail(n,j,k,v)? = {
    a=M.allocate(n)?;
    do M.put(a,0,v)?;
    M.get(a,j)?+%M.get(a,k)?+%M.get(a,n-1)?;
}
tailHeld(n,j,k,v)? = {
    b=M.allocate(3)?;
    do M.put(b,0,v)?;
    print readTail(n,j,k,v) catch e=>e;
    M.get(b,0)?;
}
// Read both ends after a recursive call. Run with and without failure
// injection to cover unwinding, the fast LIFO drop and the next claim.
stack(n,depth,seed)? = {
    a=M.allocate(n)?;
    when n!=0 {
        t=M.get(a,0)?|M.get(a,n-1)?;
        t!=0=>fail 70;
        do M.put(a,0,seed)?;
    }
    value={depth==0=>0;stack(n,depth-1,seed+%1)?;};
    n==0=>value;
    (value*%37)+%M.get(a,0)?+%M.get(a,n-1)?;
}
cleared(n)? = {
    a=M.allocate(n)?;
    sum:=0;
    each j<n {t=M.get(a,j)?; sum->sum|t;}
    sum;
}
main = {
    m=read into request[0..21];
    m!=21=>65;
    op=request[0]; seed=request[1:le32]; n=request[5:le32];
    count=request[9:le32]; d=request[13:le32]; nextSize=request[17:le32];
    print exercise(n,3,n,seed) catch e=>e;
    when op==5 {do M.failAfter(seed&1);}
    when op==12 {do M.failAfter(d);}
    result={
        op==11 or op==12=>stack(n,count,seed) catch e=>e;
        op==1=>offset(n,d,count) catch e=>e;
        op==2=>nested(n,count,d,seed) catch e=>e;
        op==3 or op==5=>stale(n,count,d,seed) catch e=>e;
        op==4=>changing(n,count,d,seed) catch e=>e;
        op==6=>alias(n,count,d,seed) catch e=>e;
        op==7=>readTail(n,count,d,seed) catch e=>e;
        op==8=>readShift(n,count,d,seed) catch e=>e;
        op==9=>manyTail(n,count,d,seed) catch e=>e;
        op==10=>tailHeld(n,count,d,seed) catch e=>e;
        exercise(n,count,d,seed) catch e=>e;
    };
    print result;
    do M.allowAllocations();
    print cleared(nextSize)?;
    print cleared(n)?;
    print M.allocations();print M.releases();print M.liveBlocks();
    0;
}`

export function verifyNumericOwners({all,directCompile,seedCompile,execute}) {
  const reference=directCompile(source,"wasm32",{stdlib})
  const cases=[]
  function add(op,n,count,d,nextSize,seed=0x9e3779b9) {
    const input=Buffer.alloc(21)
    input[0]=op
    for(const [i,value] of [seed,n,count,d,nextSize].entries())input.writeUInt32LE(value,1+4*i)
    const [status,out]=execute(reference,input)
    const label=input.toString("hex")
    assert.equal(status,0,label)
    const [first,second,allocs,frees,live]=out.toString().trim().split(/\s+/).slice(-5).map(Number)
    assert.deepEqual([first,second,allocs,live],[0,0,frees,0],label)
    cases.push([input,out.toString()])
  }
  for(const n of [1,31,1023,1024,1033,1097]){
    for(const count of [0,1,2,15,16,31,63,64,65,127,257]) {
      add(0,n,count,n,1025)
      add(0,n,count,1,1033)
    }
    for(const count of [0,1,71,n,n+1])add(1,n,count,count%7,1024)
    for(const d of [0,1,7,n,n+1,0xffffffff]){
      for(const op of [0,2,3,4,6])add(op,n,17,d,17)
    }
    for(const [j,k] of [[0,0],[0,1],[0,n],[n-1,n],[n-1,0],[n-1,n-1],[n,n-1],[n,-1>>>0],[0,-1>>>0]]){
      for(const op of [7,8,9,10])add(op,n,j,k,1024)
    }
    add(5,n,13,11,15,0)
    add(5,n,39,n,31,1)
  }
  for(const n of [0,1,2,3,4,5,7,8,9,15,16,17,31,32,33,63,64,65,1023,1024]){
    add(11,n,19,0,1033)
    for(const permitted of [0,1,4,5,6])add(12,n,4,permitted,9)
  }
  // Change semantically equivalent predicates. Both specializations
  // must decline an unrecognized package, including the inlined drop.
  const different=packStandard(unpack(stdlib).map(src=>{
    if(!src.toString().startsWith("module Memory "))return src
    return Buffer.from(src.toString()
      .replace("size < 1024","size < 1023")
      .replace("when key > 8 and","when key > 9 and"))
  })).bytes
  function fastPaths(image) {
    const hits=[false,false,false,false]
    for(let i=0;i<=image.length-4;i+=4){
      const w=image.readUInt32LE(i)
      if(w===0x2902b80c)hits[0]=true
      if(w===0x29003cdf)hits[1]=true
      if(w===0x2902adc9)hits[2]=true
      if(w===0x29003dcf)hits[3]=true
    }
    return hits
  }
  let checks=0
  for(const target of all.filter(t=>t.endsWith("arm64"))){
    const options={release:true,stdlib}
    const code=Buffer.from(directCompile(source,target,options))
    if(seedCompile)assert(code.equals(Buffer.from(seedCompile(source,target,options))),target+" owner seed mismatch")
    assert.deepEqual(fastPaths(code),[true,true,true,true],target+" owner layout")
    const fallback=Buffer.from(directCompile(source,target,{release:true,stdlib:different}))
    assert.deepEqual(fastPaths(fallback),[false,false,false,false],target+" modified Memory layout")
    if(seedCompile)assert(fallback.equals(Buffer.from(seedCompile(source,target,{release:true,stdlib:different}))))
    let logs=0,tails=0
    for(let i=0;i<=code.length-4;i+=4){
      if(code.readUInt32LE(i)===0xb83079f1)tails++
      if((code.readUInt32LE(i)&0xffffffe0)===(0xb81fc620|0))logs++
    }
    assert(tails>=2,target+" guarded tails "+tails)
    assert(logs>=2,target+" guarded writes "+logs)
    const generic=machine(target,fallback)
    for(const [input,out] of cases.filter(([input])=>input[0]===11)){
      const result=generic(input,{maxSteps:6000000})
      assert.equal(result.status,0,target)
      assert.equal(result.stdout.toString(),out,target+" fallback "+input.toString("hex"))
    }
    const run=machine(target,code)
    for(const [input,out] of cases){
      const label=target+" "+input.toString("hex")
      let actual
      try{actual=run(input,{maxSteps:6000000})}
      catch(cause){throw new Error(label,{cause})}
      assert.equal(actual.status,0,label)
      assert.equal(actual.stdout.toString(),out,label)
      checks++
    }
  }
  verifyShort({all,directCompile,seedCompile,execute})
  console.log("ok ",checks,"recycled owners, access guards, partial logs and cleanup")
}

// Probe the physical bytes after drop as well as the public result.
// A caller with the length first, last or in the middle distinguishes
// argument-register order from the reverse numbering of JIR locals.
const shortSource = `
use Std.Memory as M;
buffer q[17];
buffer pool[131]:u32;
take(v,n)? = {
    p=M.arenaTake(edit pool,n)?;
    pool[p]->v;
    result=pool[p]+%pool[p+n-1];
    do M.arenaReset(edit pool)?;
    result;
}
starts(n,v)? = {
    do M.arenaStart(edit pool,n)?;
    pool[1]->v;
    pool[1]+%pool[n];
}
// At length 15 the two symbolic addresses are equal. At length 8
// the stored word is the final element of the allocation.
cross(left,n,right,seed)? = {
    do M.arenaStart(edit pool,n)?;
    pool[8]->left^right;
    (pool[n-7]^pool[8])+%pool[n]+%seed;
}
reverse(n,v)? = {
    do M.arenaStart(edit pool,n)?;
    pool[n-3]->v;
    pool[n-3]^pool[6];
}
outside(v,n)? = {
    do M.arenaStart(edit pool,n)?;
    pool[8]->v;
    pool[9];
}
populate()? = {
    a=M.allocate(70)?;
    each i<70 {do M.put(a,i,(i+%1)*%3343)?;}
    0;
}
pair(v,n)? = {
    a=M.allocate(n)?;
    do M.put(a,0,v)?;
    M.get(a,0)?+%M.get(a,n-1)?;
}
offset(n,j,k,v)? = {
    a=M.allocate(n)?;
    M.put(a,j,v)?^M.get(a,k)?;
}
fixed(j,k,v)? = {
    a=M.allocate(37)?;
    do M.put(a,j,v^0x11223344)?;
    M.get(a,k)?+%M.get(a,j)?;
}
middle(i,j,n,k,u,v)? = {
    a=M.allocate(n)?;
    do M.put(a,j,v^u)?;
    (M.get(a,i)?^M.get(a,k)?)+%M.get(a,j)?;
}
peek(n,k)? = {
    a=M.allocate(n)?;
    M.get(a,0)?|M.get(a,k)?;
}
main = {
    got=read into q[0..17];
    got!=17=>65;
    op=q[0]; n=q[1:le32]; j=q[5:le32]; k=q[9:le32]; v=q[13:le32];
    when op>=8 {
        each i<pool.size {pool[i]->v+%i;}
        pool[0]->j;
        when op==8 {print M.arenaTake(edit pool,n) catch e=>e;}
        when op==9 {print M.arenaStart(edit pool,n) catch e=>e;}
        when op==10 {print take(v,n) catch e=>e;}
        when op==11 {print starts(n,v) catch e=>e;}
        when op==12 {print cross(v,n,k,j) catch e=>e;}
        when op==13 {print reverse(n,v) catch e=>e;}
        when op==14 {print outside(v,n) catch e=>e;}
        each i<pool.size {print pool[i];}
        true=>0;
    }
    do populate()?;
    when op==5 or op==6 {do M.failAfter(op-5);}
    when op==7 {do M.testLast();}
    result={
        op==0=>pair(v,n) catch e=>e;
        op==2=>middle(0,j,n,k,v,0x56781234) catch e=>e;
        op==3=>fixed(j,k,v) catch e=>e;
        op==4=>peek(n,k) catch e=>e;
        offset(n,j,k,v) catch e=>e;
    };
    print result;
    each i<12 {print M.testRead(i);}
    each i<70 {print M.testRead(5306+i);}
    0;
}
`
function verifyShort({all,directCompile,seedCompile,execute}) {
  const pkg=packStandard(unpack(stdlib).map(src=>{
    if(!src.toString().startsWith("module Memory "))return src
    return Buffer.from(src.toString().replace("allocations()",`
    testRead(i) noalloc = storageArena[i];
    testBudget(left) noalloc = {
        storageArena[0] -> 0xffff_ffff - left;
        storageArena[1] -> storageArena[0] - 2;
        0;
    }
    testRoom(n) noalloc = {
        storageArena[0] -> 0xffff_ffff - n;
        storageArena[1] -> storageArena[0];
        0;
    }
    testLast() noalloc = {
        storageArena[0] -> 0xffff_ffff;
        storageArena[1] -> 0xffff_ffff;
        0;
    }
    allocations()`))
  })).bytes
  verifyBatches({all,directCompile,seedCompile,execute},pkg)
  verifyLogged({all,directCompile,seedCompile,execute},pkg)
  verifyNested({all,directCompile,seedCompile,execute},pkg)
  const reference=directCompile(shortSource,"wasm32",{stdlib:pkg})
  const pastEnd=Buffer.alloc(17)
  pastEnd[0]=10
  pastEnd.writeUInt32LE(130,5)
  // A zero-word request in a full pool succeeds at the one-past-end
  // offset. Dereferencing that offset must still trap.
  assert.throws(()=>execute(reference,pastEnd),WebAssembly.RuntimeError)
  const cases=[]
  function add(op,n,j,k=0,v=0x8c032ace) {
    const input=Buffer.alloc(17)
    input[0]=op
    for(const [i,x] of [n,j,k,v].entries())input.writeUInt32LE(x>>>0,1+i*4)
    const [status,out]=execute(reference,input)
    assert.equal(status,0,input.toString("hex"))
    cases.push([input,out.toString()])
  }
  for(let n=0;n<=66;n++){
    add(0,n,0)
    add(1,n,n-1,n-1)
    add(2,n,1,n-1)
    add(4,n,0,n-1)
    add(9,n,123)
    for(const base of [0,3,130-n,131-n]){
      add(8,n,base)
      if(base!==130 || n!==0)add(10,n,base)
    }
    for(const op of [11,12,13,14])add(op,n,17,0xabcde91)
  }
  for(const n of [7,8,9,21,37,63,64,65,128,131,0xffffffff]){
    for(const j of [0,1,36,37,n-1,n,0xffffffff]){
      for(const op of [1,2,3,5,6,7])add(op,n,j,1,11)
    }
    add(8,n,131)
    add(8,n,0xffffffff)
    add(9,n,0xffffffff)
    for(const op of [10,11,12,13,14])add(op,n,0,123)
  }
  for(const target of all.filter(t=>t.endsWith("arm64"))){
    const options={release:true,stdlib:pkg}
    const code=Buffer.from(directCompile(shortSource,target,options))
    if(seedCompile)assert(code.equals(Buffer.from(seedCompile(shortSource,target,options))))
    const words=Array.from({length:code.length>>>2},(_,i)=>code.readUInt32LE(4*i))
    assert(words.filter(w=>w===0x29003dcf).length>=4,target+" short owners")
    assert(words.filter(w=>w===0x51002160).length>=2,target+" short arenas")
    assert.equal(words.filter(w=>w===0xb90001cd).length,3,target+" forwarded arena words")
    const run=machine(target,code)
    assert.equal(run(pastEnd).status,71,target+" zero-word allocation")
    for(const [input,want] of cases){
      const label=target+" "+input.toString("hex")
      const got=run(input,{maxSteps:2000000})
      assert.equal(got.status,0,label)
      assert.equal(got.stdout.toString(),want,label)
    }
  }
  console.log("ok ",cases.length,"short owner and arena inputs on each ARM64 target")
}

// Compare continuations with physical descriptors and payloads. Each
// call begins with two live parents so the first child can bump. Test
// multiple recurrence bodies and both kinds of decrement. The last
// function may fail when reading a word and must keep its ordinary path.
const nestedSource = `
use Std.Memory as M;
buffer input[17];
wrap(value,depth)? = {
    count=9+%(value&15);
    a=M.allocate(count)?;
    do M.put(a,2,value)?;
    tail={depth==0=>117; wrap(value+%5,depth-%1)?;};
    (tail^M.get(a,2)?) +% M.get(a,count-3)?;
}
firm(value,depth)? = {
    a=M.allocate(41)?;
    do M.put(a,3,value)?;
    tail={depth==1=>47; firm(value-%7,depth-1)?;};
    M.get(a,3)?^tail;
}
chain(value,depth)? = {
    count=8+(value&31);
    a=M.allocate(count)?;
    do M.put(a,0,value)?;
    tail={depth==1=>0; chain(value+%1,depth-1)?;};
    (tail*%31)+%M.get(a,0)?+%M.get(a,count-1)?;
}
masked(value,depth)? = {
    count=33+(value&31);
    a=M.allocate(count)?;
    do M.put(a,17,value)?;
    tail={depth==0=>71; masked(value^0x1f,depth-1)?;};
    (M.get(a,17)?|tail)^M.get(a,count-16)?;
}
bad(value,depth)? = {
    count=8+(value&7);
    a=M.allocate(count)?;
    do M.put(a,4,value)?;
    tail={depth==1=>0; bad(value+%1,depth-1)?;};
    M.get(a,13)?+%tail+%M.get(a,0)?;
}
emitWord(v) = {
    write v&255;
    write (v>>8)&255;
    write (v>>16)&255;
    write v>>24;
    0;
}
exercise(op,d,v,n,limit)? = {
    left=M.allocate(n)?;
    do M.put(left,n-1,v)?;
    right=M.allocate(7)?;
    do M.put(right,5,~v)?;
    when limit<256 {do M.failAfter(limit);}
    when limit>=256 and limit<512 {do M.testBudget(limit-256);}
    z={
        op==1=>wrap(v,d) catch e=>e;
        op==2=>firm(v,d) catch e=>e;
        op==3=>masked(v,d) catch e=>e;
        op==4=>bad(v,d) catch e=>e;
        chain(v,d) catch e=>e;
    };
    do emitWord(z);
    do emitWord(M.get(left,n-1)?);
    do emitWord(M.get(right,5)?);
    // Include the next free descriptor and a sentinel on both ends.
    each i<24+4*d {do emitWord(M.testRead(i));}
    first=5304+n;
    last=first+14+(d+1)*66;
    end={last>262144=>262144;last;};
    each i in first..end {do emitWord(M.testRead(i));}
    do M.allowAllocations();
    0;
}
main={
    got=read into input[0..17];
    got!=17=>65;
    op=input[0]; n=input[1:le32]; d=input[5:le32];
    v=input[9:le32]; limit=input[13:le32];
    do exercise(op,d,v,n,limit)?;
    do emitWord(M.allocations());
    do emitWord(M.releases());
    do emitWord(M.liveBlocks());
    0;
}`

function verifyNested({all,directCompile,seedCompile,execute},pkg){
  const ref=directCompile(nestedSource,"wasm32",{stdlib:pkg})
  const cases=[]
  function add(op,d,seed,n=7,limit=0xffffffff){
    const input=Buffer.alloc(17)
    input[0]=op
    for(const [i,w] of [n,d,seed,limit].entries())input.writeUInt32LE(w>>>0,1+4*i)
    const [status,out]=execute(ref,input)
    const label=input.toString("hex")
    assert.equal(status,0,label)
    assert.equal(out.readUInt32LE(4),seed>>>0,label)
    assert.equal(out.readUInt32LE(8),~seed>>>0,label)
    assert.equal(out.readUInt32LE(out.length-4),0,label)
    cases.push([input,out])
  }
  for(let op=0;op<5;op++){
    for(const d of [1,2,3,8,17,32])add(op,d,0xfffffff5+d,10+d)
    for(const limit of [0,1,7,8,9,256,257,263,264,265])add(op,8,0x80000005,11,limit)
    for(const n of [256400,256590,256800])add(op,13,0x8f123461,n)
  }
  add(0,256,0xfff8)
  add(1,0,91)
  add(3,0,0x10021)
  const modified=packStandard(unpack(pkg).map(src=>Buffer.from(src.toString()
    .replace("size < 1024","size < 1023")))).bytes
  for(const target of all.filter(t=>t.endsWith("arm64"))){
    for(const active of [true,false]){
      const options={release:true,stdlib:active?pkg:modified}
      const code=Buffer.from(directCompile(nestedSource,target,options))
      if(seedCompile)assert(code.equals(Buffer.from(seedCompile(nestedSource,target,options))))
      const words=Array.from({length:code.length>>>2},(_,i)=>code.readUInt32LE(4*i))
      assert.equal(words.filter(w=>w===0x2900321f).length,active?4:0,target+" recursive owners")
      const machineRun=machine(target,code)
      for(const [input,out] of cases){
        if(!active && input.readUInt32LE(5)!==3)continue
        const label=target+" "+input.toString("hex")
        const got=machineRun(input,{maxSteps:12000000})
        assert.equal(got.status,0,label)
        assert(Buffer.from(got.stdout).equals(out),label+" state")
      }
    }
  }
  console.log("ok ",cases.length,"suspended owner stacks per ARM64 target")
}

// Compare the visible result, descriptor, high water mark, full log
// and physical payload after a short scatter loop. The same backing
// block must also be clean on its next use, including after a failure.
const loggedSource = `
use Std.Memory as M;
buffer input[17];
scatter(seed,n,k)? = {
    a=M.allocate(n)?;
    x:=seed;
    sum:=0;
    each i<k {
        x->x*%251+%121;
        j=(x^(x>>7))%n;
        old=M.get(a,j)?;
        do M.put(a,j,x)?;
        now=M.get(a,j)?;
        sum->sum+%old+%now;
    }
    sum+%M.get(a,0)?+%M.get(a,n-1)?;
}
nextValue(n,k,v)? = {
    a=M.allocate(n)?;
    x:=v;
    s:=73;
    each i<k {
        j=(i^x)%n;
        do M.put(a,j,x)?;
        x->x+%17;
        r=M.get(a,j)?;
        s->s^r;
    }
    (s^M.get(a,1)?)+%M.get(a,n-2)?;
}
linear(k,v,n)? = {
    a=M.allocate(n)?;
    s:=v;
    each i<k {
        do M.put(a,i,s)?;
        r=M.get(a,i)?;
        s->r+%7;
    }
    s^M.get(a,0)?^M.get(a,49)?;
}
fixed(n,v)? = {
    a=M.allocate(n)?;
    s:=0;
    each i<5 {
        j=v%n;
        w=M.get(a,j)?;
        do M.put(a,j,v)?;
        r=M.get(a,j)?;
        s->s+%w+%r;
    }
    s^M.get(a,n-1)?;
}
nextIndex(n,v,k)? = {
    a=M.allocate(n)?;
    s:=0;
    each i<k {
        j:=v%n;
        do M.put(a,j,v)?;
        j->(v+%1)%n;
        r=M.get(a,j)?;
        s->s+%r;
    }
    s+%M.get(a,0)?;
}
oldWrites(n,k,v)? = {
    a=M.allocate(n)?;
    each i<k {do M.put(a,(v+%i)%n,v^i)?;}
    0;
}
clean(n)? = {
    a=M.allocate(n)?;
    s:=0;
    each i<n {w=M.get(a,i)?;s->s|w;}
    s;
}
emit(v) = {
    write v&255;
    write (v>>8)&255;
    write (v>>16)&255;
    write v>>24;
    0;
}
main = {
    got=read into input[0..17];
    got!=17=>65;
    op=input[0]; n=input[1:le32]; k=input[5:le32];
    v=input[9:le32]; before=input[13:le32];
    do oldWrites(1088,before,v)?;
    when op==5 {do M.failAfter(k&1);}
    when op==6 {do M.testLast();}
    t={
        op==1=>nextValue(n,k,v) catch e=>e;
        op==2=>linear(k,v,n) catch e=>e;
        op==3=>fixed(n,v) catch e=>e;
        op==4=>nextIndex(n,v,k) catch e=>e;
        scatter(v,n,k) catch e=>e;
    };
    do emit(t);
    do M.allowAllocations();
    each i<12 {do emit(M.testRead(i));}
    each i<64 {do emit(M.testRead(262080+i));}
    each i<1122 {do emit(M.testRead(5304+i));}
    do emit(clean(1120) catch e=>e);
    do emit(M.liveBlocks());
    0;
}`
function verifyLogged({all,directCompile,seedCompile,execute},pkg){
  const ref=directCompile(loggedSource,"wasm32",{stdlib:pkg})
  const cases=[]
  function add(op,n,k,v,before){
    const input=Buffer.alloc(17)
    input[0]=op
    for(const [i,w] of [n,k,v,before].entries())input.writeUInt32LE(w>>>0,1+4*i)
    const [status,out]=execute(ref,input)
    const label=input.toString("hex")
    assert.equal(status,0,label)
    assert.equal(out.readUInt32LE(out.length-8),op===6?77:0,label)
    assert.equal(out.readUInt32LE(out.length-4),0,label)
    cases.push([input,out])
  }
  for(let op=0;op<5;op++){
    for(const k of [0,1,2,4,17,63,64,65,127]){
      for(const before of [0,1,7,63,64])add(op,1024,k,k%2?0xffffffff:1023,before)
    }
    for(const n of [0,1,17,1023,1071,1088,1093])add(op,n,5,0xf0190515,7)
  }
  for(const k of [1,2,63,64])for(const op of [5,6])add(op,1033,k,0xd00ff,5)
  const modified=packStandard(unpack(pkg).map(src=>Buffer.from(src.toString()
    .replace("size < 1024","size < 1023")))).bytes
  for(const target of all.filter(t=>t.endsWith("arm64"))){
    for(const active of [true,false]){
      const options={release:true,stdlib:active?pkg:modified}
      const code=Buffer.from(directCompile(loggedSource,target,options))
      if(seedCompile)assert(code.equals(Buffer.from(seedCompile(loggedSource,target,options))))
      const words=Array.from({length:code.length>>>2},(_,i)=>code.readUInt32LE(4*i))
      const hits=words.filter(w=>w===0x290535cb).length
      if(active)assert(hits>=4,target+" logged path "+hits)
      else assert.equal(hits,0,target+" foreign memory package")
      const machineRun=machine(target,code)
      for(const [input,out] of cases){
        if(!active && input.readUInt32LE(5)!==17)continue
        const label=target+" "+input.toString("hex")
        const got=machineRun(input,{maxSteps:5000000})
        assert.equal(got.status,0,label)
        assert(Buffer.from(got.stdout).equals(out),label+" descriptor, log or payload")
      }
    }
  }
  console.log("ok ",cases.length,"logged allocation lifetimes per ARM64 target")
}

// Compare a whole run with ordinary scalar allocation, observing
// released storage as well as the payload and final counters.
function verifyBatches({all,directCompile,seedCompile,execute},pkg) {
  const plans=[
    ["claim","i^seed","8+(i&31)"],["claim","seed|i","17+%(i&45)"],
    ["claim","i&seed","23"],["claim","i+%seed","(i&127)+8"],
    ["claim","seed-%i","7+(i&7)"],["claim","i-%seed","8+%(i&15)"],
    ["claim","i*%seed","16+%(i&15)"],["claim","seed","8"],["claim","i","14"],
    ["claim","data[i]","9+(i&21)"],["take","i^seed","8+(i&31)"],
    ["start","i^seed","8+(i&31)"],["take","data[i]","13+(i&15)"],
    ["start","seed-%i","9+(i&15)"],["other","i^seed","8+(i&7)"],
    // Dependencies, possible aliasing and failure, an escaping write,
    // a read from the destination, capacity and arithmetic boundaries.
    ["claim","i^sum","8+(i&31)"],["claim","i^seed","3+(i&7)"],
    ["claim","i^seed","0+%(i&7)"],["leak","i^seed","8+(i&31)"],
    ["start","pool[i]","8+(i&31)"],["start","i^seed","63+(i&31)"],
    ["under","i^seed","8+(i&5)"],["claim","i^seed","8+(i&31)",true],
    ["claim","data[i]^seed","8+(i&31)"],["other","seed-%data[i]","12"],
    ["claim","raw[i<<2:le32] ^ seed","8+(i&31)"],["take","seed|raw[i*4:le32]","11"],
    ["claim","raw[i*%4:le32]*%seed","11"],["start","data[i]+%seed","11"],
    ["claim","data[i]-%seed","11"],["claim","seed&data[i]","8+(i&45)"],
    ["claim","data[i]+seed","12"],["claim","raw[i:le32]","8+(i&7)"]
  ]
  const folds=plans.map(([fn,expr,len,more],i)=>`fold${i}(seed,n)? = {
    sum:=seed;
    each i<n {
        v=${fn}(${fn=="other"?len+","+expr:expr+","+len})?;
        sum->sum+%v;
        ${more?"hits[0]->hits[0]+%1;":""}
    }
    sum;
}`).join("\n")
  const code=`use Std.Memory as M;
buffer input[17];
buffer data[512]:u32;
buffer raw[2049];
buffer pool[73]:u32;
buffer hits[1]:u32;
claim(v,len)? = {
    a=M.allocate(len)?;
    do M.put(a,2,v)?;
    M.get(a,2)?+%M.get(a,len-2)?;
}
other(len,v)? = {
    a=M.allocate(len)?;
    do M.put(a,0,v)?;
    M.get(a,0)?+%M.get(a,len-1)?;
}
take(v,len)? noalloc = {
    first=M.arenaTake(edit pool,len)?;
    pool[first]->v;
    z=pool[first]+%pool[first+len-1];
    do M.arenaReset(edit pool)?;
    z;
}
start(v,len)? noalloc = {
    do M.arenaStart(edit pool,len)?;
    pool[1]->v;
    pool[1]+%pool[len];
}
leak(v,len)? = {
    a=M.allocate(len)?;
    do M.put(a,2,v)?;
    hits[0]->hits[0]+%1;
    M.get(a,2)?;
}
under(v,len)? = {
    a=M.allocate(len)?;
    do M.put(a,1,v)?;
    M.get(a,1)?+%M.get(a,len-9)?;
}
${folds}
dispatch(op,n,seed)? = {
${plans.map((_,i)=>`    op==${i}=>fold${i}(seed,n)?;`).join("\n")}
    fail 65;
}
send(v) = {write v&255;write (v>>8)&255;write (v>>16)&255;write v>>24;0;}
held(op,n,seed)? = {
    a=M.allocate(41)?;
    do M.put(a,5,seed)?;
    r=dispatch(op,n,seed)?;
    do send(M.get(a,5)?);
    r;
}
dirty(seed)? = {
    a=M.allocate(154)?;
    each i<154 {do M.put(a,i,i+%seed)?;}
    0;
}
main={
    got=read into input[0..17];
    got!=17=>65;
    op=input[0]; n=input[1:le32]; seed=input[5:le32];
    mode=input[9:le32]; arg=input[13:le32];
    each i<data.size {data[i]->(i*%seed)^0x0d36ff01;raw[i<<2:le32]->(i*%7)+%seed;}
    each i<pool.size {pool[i]->(i+%seed)^0x91a6e102;}
    pool[0]->0;
    when mode!=0 {do dirty(seed)?;}
    when mode==2 {do M.failAfter(arg);}
    when mode==3 {do M.testRoom(arg);}
    when mode==4 {pool[0]->arg;}
    z={mode==5=>held(op,n,seed) catch e=>e;dispatch(op,n,seed) catch e=>e;};
    do send(z);
    do send(hits[0]);
    each i<24 {do send(M.testRead(i));}
    each i in 5304..5461 {do send(M.testRead(i));}
    each i<pool.size {do send(pool[i]);}
    do M.allowAllocations();
    do send(claim(7,12) catch e=>e);
    do send(M.allocations());do send(M.releases());
    0;
}`
  const ref=directCompile(code,"wasm32",{stdlib:pkg})
  const cases=[]
  function add(op,n,seed,mode,arg=0) {
    const input=Buffer.alloc(17)
    input[0]=op
    for(const [i,w] of [n,seed,mode,arg].entries())input.writeUInt32LE(w>>>0,1+4*i)
    const [status,out]=execute(ref,input)
    assert.equal(status,0,input.toString("hex"))
    cases.push([input,out])
  }
  for(let op=0;op<plans.length;op++) {
    for(const n of [0,1,2,3,31,32,33,34,47,63,65,137,257]) {
      if(op===19 && n>73)continue
      add(op,n,Math.imul(17*n+op,0x9e3779b9),n&1)
    }
  }
  for(const n of [47,83,256]) {
    for(const seed of [0,1,0x80000000,0xffffffff])add(0,n,seed,0)
    for(const k of [0,1,2,31,n-1,n,n+1]) {
      add(0,n,0xfef21931,2,k)
      add(0,n,0xffffffff,3,k)
    }
    for(const k of [1,66,72,73])add(10,n,0x2156591,4,k)
    add(0,n,0xabcdef01,5)
  }
  for(const target of all.filter(t=>t.endsWith("arm64"))) {
    const opts={release:true,stdlib:pkg}
    const image=Buffer.from(directCompile(code,target,opts))
    if(seedCompile)assert(image.equals(Buffer.from(seedCompile(code,target,opts))))
    const bytes=Buffer.from([0x2a,0x29,0x00,0x29])
    let count=0
    for(let p=image.indexOf(bytes);p>=0;p=image.indexOf(bytes,p+4))count++
    assert.equal(count,17,target+" allocation batches")
    const run=machine(target,image)
    for(const [packet,expected] of cases){
      const label=target+" "+packet.toString("hex")
      const result=run(packet,{maxSteps:4800000})
      assert.equal(result.status,0,label)
      assert(Buffer.from(result.stdout).equals(expected),label+" state")
    }
    // A few bounded executions cover huge induction variables, the
    // high product bit and the final successful generation. The oracle
    // partitions each XOR prefix into aligned blocks, independent of
    // the per-bit summation in the release compiler.
    for(const length of [0x80000000,0x80000001,0xfffffff0,0xfffffffe,0xffffffff]){
      for(const seed of [0,0x80000000,0x8456afae,0xffffffff]){
        const packet=Buffer.alloc(17)
        packet.writeUInt32LE(length,1)
        packet.writeUInt32LE(seed,5)
        const result=run(packet,{maxSteps:160000})
        assert.equal(result.status,0)
        const out=Buffer.from(result.stdout)
        let expected=BigInt(seed),end=BigInt(length)
        while(end){
          const size=end&-end
          end-=size
          expected+=size*((end^BigInt(seed))&-size)+size*(size-1n)/2n
        }
        assert.equal(out.readUInt32LE(0),Number(BigInt.asUintN(32,expected)))
        assert.equal(out.readUInt32LE(8),length)
        assert.equal(out.readUInt32LE(12),length)
        assert.equal(out.readUInt32LE(48),length)
        assert.equal(out.readUInt32LE(52),8+((length-1)&31))
        assert.equal(out.readUInt32LE(4*(2+24+4)),((length-1)^seed)>>>0)
        assert.equal(out.readUInt32LE(out.length-12),length===0xffffffff?77:7)
        assert.equal(out.readUInt32LE(out.length-8),Math.min(length+1,0xffffffff))
        assert.equal(out.readUInt32LE(out.length-4),Math.min(length+1,0xffffffff))
      }
    }
    const foreign=packStandard(unpack(pkg).map(src=>Buffer.from(src.toString()
      .replace("size < 1024","size < 1023")))).bytes
    const fallback=Buffer.from(directCompile(code,target,{release:true,stdlib:foreign}))
    assert(!fallback.includes(bytes),target+" substituted allocator")
    const scalar=machine(target,fallback)
    for(const [packet,out] of cases)if(packet[0]===0 && packet.readUInt32LE(1)===47){
      const answer=scalar(packet,{maxSteps:4800000})
      assert.equal(answer.status,0)
      assert(out.equals(Buffer.from(answer.stdout)))
    }
  }
  console.log("ok ",cases.length,"allocation states and 20 full-width ranges per ARM64 target")
}
