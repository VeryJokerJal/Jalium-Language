// Independent oracles exercise the optimized self-hosted compiler. The
// smaller seed also supplies an unoptimized reference where the input fits.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

const release = {release:true}
const u = n => n >>> 0
const packet = (...words) => {
  const data = Buffer.alloc(words.length*4)
  words.forEach((word,i)=>data.writeUInt32LE(u(word),4*i))
  return data
}
const scramble = (k,n=619) => {
  const updates=[], steps=[]
  for(let i=0;i<n;i++){
    k=u(Math.imul(k,1664525)+1013904223)
    const mask=k>>>24, amount=k>>>11&8191
    steps.push([mask,amount])
    updates.push(`v -> (v ^ ${mask}) +% ${amount};`)
  }
  return {
    body:updates.join("\n"),
    step:x=>{
      for(const [a,b] of steps)x=u((x^a)+b)
      return x
    }
  }
}
function blocked(body, mixed=false, flag="", before="", after="") {
  return `buffer data[8];
  transform(word)${flag} = {v := word; ${before} ${body} ${after} v;}
  main [n = read into data[0..8]] = {
      n == 0 => 0;
      n != 8 => 65;
      v := data[0:le32];
      each i < data[4:le32] {
          nextValue = transform(${mixed?"v ^ i":"v"})${flag};
          v -> nextValue;
      }
      data[0:le32] -> v;
      write from data[0..4];
      next read into data[0..8];
  }`
}
// The oracle only uses addition, function composition and the definition
// of the source program. It does not need the permutation or its period.
function oracle(step) {
  const levels=[Array.from({length:256},(_,i)=>u(step(i)-i))]
  for(let i=1;i<32;i++) {
    const prev=levels[i-1]
    levels.push(prev.map((d,x)=>u(d+prev[(x+d)&255])))
  }
  return (x,n,mixed=false)=>{
    if (mixed) {
      for(let i=0;i<n;i++)x=u((x^i)+levels[0][(x^i)&255])
    } else {
      for(let i=0;n>0;n>>>=1,i++)if(n&1)x=u(x+levels[i][x&255])
    }
    return u(x)
  }
}
function runner(target,bytes,execute) {
  if(target!=="wasm32")return machine(target,bytes)
  return data=>{
    const [status,stdout]=execute(bytes,data)
    return {status,stdout}
  }
}
function check(run,data,answer,status=0) {
  const result=run(data,{chunk:3,profile:true,maxSteps:2_000_000})
  assert.equal(result.status,status)
  assert.deepEqual(result.stdout,answer)
  return result
}
function vectors() {
  const requests=[]
  for(let i=0;i<256;i++) {
    requests.push([i,1],[0xffffff00+i,1],[u(Math.imul(i,0xad1e3259)),i%19])
  }
  for(const n of [0,1,2,255,256,257,511,512,513,514,515,516,767,768,769])requests.push([0xf1234567,n])
  return requests
}
function cycles({all,compile,execute,seedCompile}) {
  const {body,step}=scramble(0x7f38427d)
  const requests=vectors(), advance=oracle(step)
  const inputs=Buffer.concat(requests.map(r=>packet(...r)))
  for(const mixed of [true,false]) {
    const code=blocked(body,mixed)
    const expected=Buffer.concat(requests.map(([x,n])=>packet(advance(x,n,mixed))))
    const sample=packet(0xefac923b,5), reply=packet(advance(0xefac923b,5,mixed))
    const seed=Buffer.from(seedCompile(code,"wasm32",release))
    check(runner("wasm32",seed,execute),sample,reply)
    for(const target of all) {
      const image=Buffer.from(compile(code,target,release))
      const dev=Buffer.from(compile(code,target))
      const short=runner(target,dev,execute)
      check(short,inputs,expected)
      check(short,Buffer.of(4,3,2),Buffer.alloc(0),65)
      const run=runner(target,image,execute)
      check(run,inputs,expected)
      check(run,Buffer.of(4,3,2),Buffer.alloc(0),65)
      // A large source uses the directory and temporary entry graph.
      // Compare both compact paths before running the longest recurrence.
      const wide=Buffer.from(compile(code+"//"+" ".repeat(1<<20),target))
      const compact=runner(target,wide,execute)
      check(compact,inputs,expected)
      if(target==="wasm32") {
        for(const bytes of [dev,wide,image])
          assert(bytes.length<seed.length*0.8,"arithmetic remained in "+target)
      } else if(!mixed) {
        for(const app of [short,compact]) {
          const trip=n=>check(app,packet(0xffffffff,n),packet(advance(0xffffffff,n,false)))
          assert.equal(trip(2).steps,trip(0xffffffff).steps,target+" compact cycle")
        }
      }
      const trial=n=>check(run,packet(0xffffffff,n),packet(advance(0xffffffff,n,mixed)))
      const a=trial(2), b=trial(mixed?4097:0xffffffff)
      if(target==="wasm32")continue
      if(mixed){
        assert.deepEqual([a.profile.stackLoad,a.profile.stackStore],[b.profile.stackLoad,b.profile.stackStore],
          "stack traffic grows with iteration count on "+target)
        assert(b.steps-a.steps<=14*(4097-2),target+" mixed inner loop")
      } else {
        assert.equal(a.steps,b.steps,"closed form lost on "+target)
      }
    }
  }
}

// Synthesized read-only tables do not extend writable program storage.
// Vary the unaligned writable prefix, keep a second table live, and test
// both the shared text path and a release with no writable data at all.
function immutableTables({all,compile,execute}) {
  const a=scramble(17), b=scramble(19)
  const functions=`f(x)={v:=x; ${a.body} v;} g(x)={v:=x; ${b.body} v;}`
  for(const t of all){
    const single=Buffer.from(compile(functions+"main={print f(read);0;}",t,release))
    if(t.startsWith("linux-"))assert.equal(single.readUInt16LE(56),2,"table-only release declared writable storage")
    check(runner(t,single,execute),Buffer.of(255),Buffer.from(a.step(255)+"\n"))
    for(const size of [9,4096,65543])for(const literal of ["","literal-".repeat(43)]){
      const source=`buffer data[${size}];${functions}
        main = {
          read into data[1..5]!=4=>65;
          x=data[1:le32];
          data[${size-4}:le32]->f(x);
          write from data[1..1];
          ${literal?'write "' + literal + '";':""}
          write from data[${size-4}..${size}];
          data[1:le32]->g(x);
          write from data[1..5];
          0;
        }`
      const image=Buffer.from(compile(source,t,release))
      if(t.startsWith("linux-")&&!literal)assert.equal(image.readUInt32LE(160),size)
      const run=runner(t,image,execute)
      for(const x of [0,255,0xf0000001,0xffffffff]){
        check(run,packet(x),Buffer.concat([Buffer.from(literal),packet(a.step(x),b.step(x))]))
      }
    }
  }
}

function independent({all,compile,execute}) {
  const a=scramble(319),b=scramble(907,703),c=scramble(919,831)
  const source=`buffer data[16];
  first(x)={ v:=x; ${a.body} v; }
  second(x)={ v:=x; ${b.body} v; }
  observable(x)={ write 65; v:=x; ${c.body} v; }
  main={
      n=read into data[0..4];
      n!=4=>65;
      x=data[0:le32];
      data[4:le32] -> first(x);
      data[8:le32] -> second(x);
      data[12:le32] -> observable(x);
      write from data[4..16];
      0;
  }`
  // Both calls to first have to use a single table. The second one
  // consumes a different word and sees the entire input domain.
  const repeated=source.replace("-> second(x);","-> first(second(x));")
  const nested=repeated.replace("main={","helper(x)={write 66; first(x);} main={")
    .replace("first(second(x))","helper(second(x))")
  for(const t of all) {
    const image=Buffer.from(compile(source,t,release))
    const shared=Buffer.from(compile(repeated,t,release))
    const indirect=Buffer.from(compile(nested,t,release))
    if(t==="wasm32") {
      const original=compile(source,t)
      assert(image.length<original.length*.6, "one failed proof disabled the independent kernels")
      assert(shared.length<image.length+256, "duplicate lookup table for the same function")
      assert(indirect.length<image.length+256, "missed a second caller inside a helper")
    }
    const run=runner(t,image,execute), twice=runner(t,shared,execute), via=runner(t,indirect,execute)
    for(const v of [0,0x100,0x7fffffff,0x80000000,0xfffffff7]) {
      check(run,packet(v),Buffer.concat([Buffer.of(65),packet(a.step(v),b.step(v),c.step(v))]))
      const words=packet(a.step(v),a.step(b.step(v)),c.step(v))
      check(twice,packet(v),Buffer.concat([Buffer.of(65),words]))
      check(via,packet(v),Buffer.concat([Buffer.of(66,65),words]))
    }
  }
}
function boundaries({all,compile,execute}) {
  const {body,step}=scramble(8481)
  const cases=[
    [blocked(body,false,"","v == 0x8000_0001 => 9;"),0x80000001,1,9],
    [blocked(body,false,"?","(v & 255) == 253 => fail 73;"),0x123400fd,1,null,73],
    [blocked(body,false,"?","(v & 255) == 253 => fail 73;"),0x123400fc,1,step(0x123400fc)],
    [blocked(body,false,"","write v & 255;"),7,1,step(7),0,7],
    [blocked(body,false,"","v -> v ^ data[4];"),43,1,step(42)],
    [blocked(body,false,"","v -> v *% 7;"),0xfffff900,1,step(u(Math.imul(0xfffff900,7)))],
    [blocked(body,false,"","v -> v ^ 256;"),0x01000007,1,step(0x01000107)],
    [blocked(body,false,"","v -> v >> 8;"),0xffffffff,1,step(0xffffff)],
    [blocked(body,false,"","v -> v | 4;"),901,2,step(step(901|4)|4)],
    [blocked(body,true,"","v -> v | 4;"),901,1120,oracle(v=>step(v|4))(901,1120,true)],
    [blocked(body,true).replace("data[8]","data[2488]"),1234,791,oracle(step)(1234,791,true)],
    [blocked(body,true).replace("each i <","each i in 1.."),1808,694,
      Array.from({length:693}).reduce((v,_,i)=>step(v^(i+1)),1808)],
    [blocked(body,false,"","v -> (v & 255) >> 4;"),0x123456af,1,step(10)],
    [blocked(body,false,"","v -> v + ((v & 255) >> 4);v -> (v + 2) & 15;"),0xff,1,step(0)],
    [blocked(body,false,"","v -> 33;"),999,1,step(33)],
    [blocked(body,false,"","v -> 12 / (v & 255);"),3,1,step(4)],
    [blocked(body,false,"","v -> 12 / (v & 255);"),0x100,1,null,70],
    [blocked(body,false,"","v -> (v -% (v +% 3)) ^ 2;"),9,1,step(0xffffffff)],
    [blocked(body).replace("each i <","each i in 1.."),23,3,step(step(23))],
    [blocked(body).replace("v -> nextValue;","v -> nextValue; write 9;"),7,1,step(7),0,9]
  ]
  for(const [code,x,n,result,status=0,extra] of cases) {
    const expected=Buffer.concat([extra===undefined?Buffer.alloc(0):Buffer.of(extra),
      result===null?Buffer.alloc(0):packet(result)])
    for(const t of all) {
      const image=Buffer.from(compile(code,t,release))
      if(t==="wasm32"&&status===70) {
        assert.throws(()=>execute(image,packet(x,n)),WebAssembly.RuntimeError)
        continue
      }
      check(runner(t,image,execute),packet(x,n),expected,status)
    }
  }
}

function relations({all,compile,seedCompile,execute,source}) {
  const preface=source("reel").split("main noalloc")[0]
  const edits=[]
  const actions=["trim(160 - 4 * #)","resize(#)","reserve(60 - 3 * #)"]
  for(let j=0;j<180;j++) {
    const f="(((v +% "+(j%23+1)+") & 15) + 1)"
    const method=actions[(2*j)%3].replace("#",f)
    edits.push(`edit obj.${method}?;
    v -> (v ^ obj.count()) +% ${(7*j)%53+1};
    v -> v ^ obj.first();
    v -> v ^ obj.available();`)
  }
  const body=edits.join("\n")
  const initial="obj:=Reel(100,15,4,3,15);"
  function step(v) {
    for(let j=0;j<180;j++) {
      const f=((v+(j%23+1))&15)+1
      v=u(((v^f)+(7*j)%53+1)^(160-4*f)^(60-3*f))
    }
    return v
  }
  const advance=oracle(step),requests=vectors()
  const input=Buffer.concat(requests.map(r=>packet(...r)))
  for(const mixed of [true,false]) {
    const program=preface+blocked(body,mixed,"?",initial)
    const expected=Buffer.concat(requests.map(([x,n])=>packet(advance(x,n,mixed))))
    const seed=Buffer.from(seedCompile(program,"wasm32",release))
    check(runner("wasm32",seed,execute),packet(0x87654321,2),packet(advance(0x87654321,2,mixed)))
    for(const t of all) {
      const image=Buffer.from(compile(program,t,release))
      if(t==="wasm32")assert(image.length*2 < seed.length)
      const run=runner(t,image,execute)
      check(run,input,expected)
      if(mixed)continue
      const x=0xabcd1234,n=0xffffffff
      check(run,packet(x,n),packet(advance(x,n)))
    }
  }
}

// A byte or EOF has a finite upper bound. A single wider call, a
// branch entering the call, a wrapped prefix or an overflowing final
// add must prevent an unsafe replacement of the function.
function checkedInputs({all,compile,seedCompile,execute}){
  const {body,step}=scramble(9812,611)
  const updates=body.replaceAll("+%","+")
  const program=(call,kind="?",before="",after="")=>`
    f(arg)${kind}={v:=arg;${before} ${updates} ${after} v;}
    main={print ${call};0;}`
  const text=program("f(read)?")
  const small=Buffer.from(compile(text,"wasm32",release))
  const ref=Buffer.from(seedCompile(text,"wasm32",release))
  assert(small.length*2<ref.length,"bounded checked kernel was not reduced")
  for(const target of all){
    const run=runner(target,Buffer.from(compile(text,target,release)),execute)
    for(const x of [0,7,15,32,129,254,255,256]){
      check(run,x===256?Buffer.alloc(0):Buffer.of(x),Buffer.from(step(x)+"\n"))
    }
    const programs=[
      program("f(0xffffffff)?"),
      program("f(read)? + f(0xffffffff)?"),
      program("f(n)?").replace("main={print","main={n={read==0=>0xffffffff;read;};print"),
      program("f(read)?","?","v -> v -% 1;"),
      program("f(read)?","?","","v -> v + 4294967295;"),
      program("f(read)?","?","v -> ((v + 4294967295) & 7);"),
      program("f(read)?","?","v -> v + 4294967039;")
    ]
    for(const [i,code] of programs.entries()){
      const input=[Buffer.alloc(0),Buffer.of(7),Buffer.of(0),Buffer.of(0),
        Buffer.of(1),Buffer.of(1),Buffer.alloc(0)][i]
      for(const cc of [compile,seedCompile]){
        const failing=runner(target,Buffer.from(cc(code,target,release)),execute)
        check(failing,input,Buffer.alloc(0),75)
      }
    }
    const trap=program("f(read)","","v -> v + 4294967039;")
    const fail=runner(target,Buffer.from(compile(trap,target,release)),execute)
    if(target==="wasm32")assert.throws(()=>fail(Buffer.alloc(0)),WebAssembly.RuntimeError)
    else check(fail,Buffer.alloc(0),Buffer.alloc(0),71)
  }
}

// The two proposals commit together. Return both ways around the pair,
// including the intermediate left value that a scalar-only fold could lose.
function alternating({all,compile,execute,seedCompile}) {
  for (const count of [288,289,290,291]) {
    const pairs=Array.from({length:count},(_,i)=>[(13+31*i)&255,(100+997*i)%65536])
    const edits=pairs.map(([mask,term],i)=>{
      const [a,b]=i&1?["w","v"]:["v","w"]
      return `edit ${a}.flip(${mask}) as part,${b}.addTo(part,${term});`
    })
    const program=`object Cell(value) {
        current() = value;
        flip(mask) -> { value -> value ^ mask; }
        addTo(base:Cell, term) -> { value -> base.current() + term; }
      }
      f(arg) = {
        v := Cell(arg);
        w := Cell(0);
        ${edits.join("\n")}
        v.current() ^ (w.current() & 255);
      }
      main = { print f(read); 0; }`
    const small=compile(program,"wasm32",release)
    assert(small.length*2 < seedCompile(program,"wasm32",release).length,
        "checked paired updates were not reduced")
    for (const target of all) {
      const run=runner(target,Buffer.from(compile(program,target,release)),execute)
      for (const input of [0,1,13,42,254,255,256]) {
        const a=[input,0]
        for (const [i,[m,n]] of pairs.entries()) {
          a[i&1]=u(a[i&1]^m)
          a[(i&1)^1]=a[i&1]+n
        }
        check(run,input===256?Buffer.alloc(0):Buffer.of(input),Buffer.from(u(a[0]^(a[1]&255))+"\n"))
      }
      const unsafe=program.replace("f(read)","f(0xffff_ffff)")
      const fail=runner(target,Buffer.from(compile(unsafe,target,release)),execute)
      if(target==="wasm32")assert.throws(()=>fail(Buffer.alloc(0)),WebAssembly.RuntimeError)
      else check(fail,Buffer.alloc(0),Buffer.alloc(0),71)
    }
  }
}

// Each query consumes a new array of u32s. Cover displacement widths,
// bias, tails, both return conventions and the last halfword in a table.
function wordStreams({all,compile,execute}) {
  const words=Array.from({length:257},(_,i)=>u(Math.imul(0xaf65e701,i)+0xffffff03))
  const stage=scramble(3947)
  const cases=[
    {body:"v -> (v ^ 7) +% 17;".repeat(521), step:x=>{
      for(let i=0;i<521;i++)x=u((x^7)+17)
      return x
    }},
    {body:"v -> (v ^ 1) +% 2;".repeat(521), step:x=>u((x^1)+1042),flag:"?"},
    {...stage,flag:"?"},
    {body:"v -> v ^ 255;".repeat(521),step:x=>u(x^255)},
    {body:stage.body.replaceAll("+%","+"),step:stage.step,mask:0x3fffffff},
    {body:stage.body.replaceAll("+%","+"),step:stage.step,mask:0x7fffff00,slow:true}
  ]
  for(const {body,step,flag="",mask=0xffffffff,slow} of cases) {
    const src=`buffer prefix[4];buffer data[1031];
      f(arg)${flag} = { v:=arg; ${body} v; }
      main = {
        read into prefix[0..4]!=4 => 65;
        n=prefix[0:le32];
        bytes={ n>257=>0; n<<2; };
        read into data[0..bytes]!=bytes => 65;
        each i<n {
          offset=i<<2;
          value=data[offset:le32];
          result=f(value${mask===0xffffffff?"":" & "+mask})${flag};
          data[offset:le32]->result;
        }
        write from data[0..bytes];
        0;
      }`
    for (const t of all) {
      const image=Buffer.from(compile(src,t,release))
      const run=runner(t,image,execute)
      for(const n of [0,1,2,3,4,5,6,7,8,15,16,255,256,257]) {
        const items=words.slice(0,n)
        const r=check(run,packet(n,...items),packet(...items.map(x=>step(u(x&mask)))))
        if(n===257&&!slow&&t.startsWith("linux-")) {
          const bulk=run(packet(n,...items),{profile:true,chunk:4096})
          assert.equal(bulk.status,0)
          assert.deepEqual(bulk.stdout,r.stdout)
          assert(bulk.steps<(t.endsWith('x64')?11:8)*n+650,"word mapping still calls once per element "+bulk.steps)
        }
      }
      for(const bad of [258,0xffffffff]) {
        if(t==="wasm32")assert.throws(()=>run(packet(bad)), WebAssembly.RuntimeError)
        else check(run,packet(bad),Buffer.alloc(0),71)
      }
      check(run,packet(2,42),Buffer.alloc(0),65)
    }
  }
}

// The next input uses all bits of the previous answer. Exercise carries,
// truncating reads, a nonzero seed and the live state after loop exit.
function feedbackStreams({all,compile,execute}) {
  const {step,body}=scramble(0x22a03)
  const data=Array.from({length:257},(_,i)=>u(Math.imul(i,0xcf842317)^0xfffffff1))
  const source=`buffer prefix[8];buffer data[1028];
    f(arg)? = { v:=arg; ${body} v; }
    main = {
      read into prefix[0..8]!=8 => 65;
      n=prefix[0:le32];
      bytes={ n>257=>0; n<<2; };
      read into data[0..bytes]!=bytes => 65;
      prior:=prefix[4:le32];
      each i<n {
        offset=i<<2;
        value=data[offset:le32];
        result=f(value ^ prior)?;
        prior->result;
        data[offset:le32]->result;
      }
      prefix[0:le32]->prior;
      write from data[0..bytes];
      write from prefix[0..4];
      0;
    }`
  for(const [flag,mask] of [["?",0xffffffff],["",0xffffffff],["?",0x3fffffff]])for(const t of all) {
    let code=source.replaceAll("?",flag)
    if(mask!==0xffffffff) code=code.replaceAll("+%","+").replace("value ^ prior","(value ^ prior) & "+mask)
    const image=Buffer.from(compile(code,t,release))
    const run=runner(t,image,execute)
    for(const n of [0,1,2,3,4,5,7,8,15,31,32,255,256,257]) {
      const initial=u(Math.imul(n,11259469)^0xfffffff9)
      let prior=initial
      const items=data.slice(0,n)
      const answer=items.map(x=>prior=step(u((x^prior)&mask)))
      const input=packet(n,initial,...items)
      const expected=packet(...answer,prior)
      check(run,input,expected)
      if(n===257&&t.startsWith("linux-")) {
        const r=run(input,{chunk:4096,profile:true})
        assert.deepEqual(r.stdout,expected)
        assert(r.steps<12*n+590,"word feedback still calls once per word "+r.steps)
      }
    }
    const input=packet(258,0xffffffff)
    if(t==="wasm32")assert.throws(()=>run(input),WebAssembly.RuntimeError)
    else check(run,input,Buffer.alloc(0),71)
  }
}

// A read or write outside the map must retain its position without
// making local reads inside the map opaque to liveness analysis.
function gatedStreams({all,compile,execute}) {
  const {step,body}=scramble(2339)
  const words=Array.from({length:257},(_,i)=>u(Math.imul(0xa53c7667,i)+0xffff1234))
  for(const feedback of [false,true]){
    const code=`buffer prefix[4];buffer data[1028];
      f(arg)?={v:=arg; ${body.replaceAll("+%","+")} v;}
      main = {
        read into prefix[0..4]!=4 => 65;
        n=prefix[0:le32]; n>257=>65;
        bytes=n<<2;
        read into data[0..bytes]!=bytes => 65;
        ${feedback?"prior:=0;":""}
        when n!=0 { write 1; read!=1=>65; }
        each i<n {
          offset=i<<2;
          value=data[offset:le32];
          result=f((value ${feedback?"^ prior":""}) & 0x3fffffff)?;
          ${feedback?"prior->result;":""}
          data[offset:le32]->result;
        }
        when n!=0 { write 2; read!=2=>65; }
        write from data[0..bytes];
        0;
      }`
    let prev=0
    const answers=words.map(x=>prev=step((x^(feedback?prev:0))&0x3fffffff))
    for(const t of all){
      const run=runner(t,Buffer.from(compile(code,t,release)),execute)
      check(run,packet(0),Buffer.alloc(0))
      check(run,packet(1,5),Buffer.of(1),65)
      check(run,Buffer.concat([packet(1,5),Buffer.of(1,3)]),Buffer.of(1,2),65)
      for(const n of [1,3,4,5,256,257]){
        const ack=Buffer.of(1,2)
        const input=Buffer.concat([packet(n,...words.slice(0,n)),ack])
        const expected=Buffer.concat([ack,packet(...answers.slice(0,n))])
        check(run,input,expected)
        if(n===257&&t.startsWith("linux-")){
          const r=run(input,{chunk:4096,profile:true})
          assert.deepEqual(r.stdout,expected)
          assert(r.steps<(feedback?12:t.endsWith("x64")?11:8)*n+750,"unrelated I/O blocked word mapping "+r.steps)
        }
      }
    }
  }
}

function boundedWords({all,compile,seedCompile,execute}) {
  const {body,step}=scramble(0x5d9a)
  const updates=body.replaceAll("+%","+")
  const make=arg=>`buffer data[4];
    f(x)? = {v:=x; ${updates} v;}
    main={read into data[0..4]!=4=>65; n=data[0:le32]; print f(${arg})?;0;}`
  for (const [arg,convert] of [
      ["data[1]",x=>(x>>8)&255],["n & 0x7fff_ffff",x=>x&0x7fffffff],
      ["n >> 1",x=>x>>>1],["n % 1048583",x=>x%1048583],["n / 13",x=>Math.floor(x/13)]]) {
    const code=make(arg)
    for(const target of all) {
      const image=Buffer.from(compile(code,target,release))
      if(target==="wasm32")assert(image.length*2<seedCompile(code,target,release).length,arg)
      const run=runner(target,image,execute)
      for(const x of [0,1,255,256,0x7ffffffd,0x80000000,0xffffff00,0xffffffff])
        check(run,packet(x),Buffer.from(step(convert(x))+"\n"))
      check(run,Buffer.alloc(0),Buffer.alloc(0),65)
    }
  }
  for (const expr of ["n & 0xffff_ffff","n >> 0","n / 1","n % 0xffff_ffff",
        "n & mask", "candidate"]) {
    const code=make(expr).replace("print f(","mask={n==0xffff_fffe=>n;15;};candidate={n==0xffff_fffe=>n;n>>2;};print f(")
    for(const target of all) {
      const run=runner(target,Buffer.from(compile(code,target,release)),execute)
      check(run,packet(0xfffffffe),Buffer.alloc(0),75)
    }
  }
}

// A checked sum may overflow before its value is masked away. At every
// residue, verify the last safe 256-word band and the first unsafe one.
// Compare representative entries to the original (seed) program as well.
// Caught overflow is the result of one word and may be the next word's
// input. A transient overflow can happen even though the stored sum fits.
// Some entries are smaller than the input byte. A modular negative
// delta alone sets carry on valid inputs. The guard must use the peak.
function decreasingLanes({compile,seedCompile,all,execute}) {
  const changes=Array.from({length:512},(_,i)=>`v->v^${(i*37+5)&255};`).join("")
  const src=`buffer data[2048];
    translate(x)?={v:=x; ${changes} (v^255)+1;}
    main={
      read into data[0..2048]!=2048=>65;
      n=512;
      each i<n {
        offset=i<<2;
        value=data[offset:le32];
        result=translate(value) catch error=>error;
        data[offset:le32]->result;
      }
      write from data[0..2048];
      0;
    }`
  const words=Array.from({length:512},(_,i)=>i<256?i:0xfffffe00+i)
  const card=packet(...words),expected=packet(...words.map(x=>x===0xffffff00?75:u((x^255)+1)))
  for(const t of all){
    const fast=Buffer.from(compile(src,t,release))
    check(runner(t,fast,execute),card,expected)
    if(t==="wasm32"){
      const cold=Buffer.from(seedCompile(src,t,release))
      check(runner(t,cold,execute),card,expected)
      assert(fast.length<cold.length,"negative displacement was not reduced")
    }
  }
}
function recoveredWords({all,compile,execute,seedCompile}) {
  const {body,step}=scramble(0xd90431,529)
  const update=body.replaceAll("+%","+")
  for (const extra of [false,true]) for (const dep of [false,true]) {
    const init=extra?"v-> v ^ ((v+0x4000_0000)&15);":""
    const src=`buffer count[4];buffer data[4096];
      f(x)?={v:=x; ${init} ${update} v;}
      main={
        read into count[0..4]!=4=>65;
        n=count[0:le32]; n>1024=>65;
        bytes=n<<2;
        read into data[0..bytes]!=bytes=>65;
        ${dep?"prior:=123;":""}
        each i<n {
          offset=i<<2;
          value=data[offset:le32];
          result=f(value${dep?"^prior":""}) catch error=>error;
          ${dep?"prior->result;":""}
          data[offset:le32]->result;
        }
        write from data[0..bytes];
        ${dep?"count[0:le32]->prior; write from count[0..4];":""}
        0;
      }`
    let prior=dep?123:0
    const input=[],output=[]
    for(let i=0;i<256;i++){
      const y=step(extra?i^(i&15):i), peak=Math.max(y,extra?i+0x40000000:0)
      const high=0xffffff00-(peak&0xffffff00)
      for(const h of [high+256,high,0,0xffffff00]){
        input.push(u((h+i)^prior))
        const result=h>high?75:u(h+y)
        output.push(result)
        if(dep)prior=result
      }
    }
    for(const t of all){
      const image=Buffer.from(compile(src,t,release))
      // With no scalar callers, only the loop and table belong in
      // the executable. A spare shared/split body adds 44..108 bytes.
      if (!dep && t==="linux-arm64") assert(image.length<=(extra?3012:1968),"unused checked translator")
      if (!dep && t==="linux-x64") assert(image.length<=(extra?2774:1742),"unused checked translator")
      if (t==="linux-arm64") {
        if(dep) {
          // All independent key bytes are prefetched. The full-word
          // delta (and optional prefix guard) must precede each low-byte
          // lookup. Carry selects 75 for the answer and the next key.
          const words=Array.from({length:4},(_,i)=>0x39400104+i*4097)
          for(let i=0;i<4;i++){
            const shift=i<<16, prev=i?i-1:3, source=i===3?10:i
            words.push(0x4a0f0084+i*33)
            if(extra)words.push(0xb8645a0e+shift)
            words.push((extra?0xb8645b91:0xb8645b8e)+shift,0x3864498f+shift,
                       0x4a000000+i+(source<<5)+(prev<<16))
            if(extra)words.push(0x2b0e001f+(i<<5),0x0b110000+i*33)
            else words.push(0x2b0e0000+i*33)
            words.push(0x1a8021a0+shift+i,0x1a8f21af)
          }
          assert(image.includes(packet(...words)),`four feedback lanes, split guard ${extra}`)
          // The tail uses the full result and X28 directly. It needs
          // neither the byte projection nor its separate carry select.
          const tail=[0xb9400100,0x4a030000,0x12001c04]
          if(extra)tail.push(0xb8645a0e)
          tail.push(0xb8645b84)
          if(extra)tail.push(0x2b0e001f,0x0b040000)
          else tail.push(0x2b040000)
          tail.push(0x1a8021a3,0xb8004503)
          assert(image.includes(packet(...tail)),`feedback tail, split guard ${extra}`)
        } else if(!extra)assert(image.includes(packet(0x12001c04,0xb8645b84)),"masked, scaled load from X28")
      }
      const run=runner(t,image,execute)
      for(const n of [0,1,2,3,4,5,15,22,251,256,257,1023,1024]){
        const card=packet(n,...input.slice(0,n))
        const expected=packet(...output.slice(0,n),...(dep?[n?output[n-1]:123]:[]))
        check(run,card,expected)
        if(n===1024&&t.startsWith("linux-")){
          const stats=run(card,{profile:true,chunk:4096})
          assert.deepEqual(stats.stdout,expected)
          assert(stats.steps<15*n+500,"caught overflow still calls once per item "+t+" "+stats.steps)
        }
      }
      // Recovery that changes the value cannot be replaced by raw status.
      const changed=src.replace("catch error=>error;","catch error=>error+9;")
      check(runner(t,Buffer.from(compile(changed,t,release)),execute),packet(1,input[0]),dep?packet(84,84):packet(84))
      if(t==="wasm32"){
        const ref=runner(t,Buffer.from(seedCompile(src,t,release)),execute)
        check(ref,packet(4,...input.slice(0,4)),packet(...output.slice(0,4),...(dep?[output[3]]:[])))
      }
    }
  }
}

function checkedWords({all,compile,seedCompile,execute}) {
  const {body,step}=scramble(0x438d,541)
  const updates=body.replaceAll("+%","+")
  const main=arg=>`main={read into data[0..4]!=4=>65;
    answer=${arg}; data[0:le32]->answer;write from data[0..4];0;}`
  const code=(flag,prior="",tail="",outer=false)=>`buffer data[4];
    f(x)${flag}={ v:=x;${prior}${updates}${tail} v;}
    ${outer?"wrapper(x)?={v=f(x)?;v+1;}":""}
    ${main((outer?"wrapper":"f")+"(data[0:le32])"+flag)}`
  const pad=0x40000000
  for (const [flag,extra,outer] of [["",false,false],["?",false,false],
      ["",true,false],["?",true,false],["?",false,true]]) {
    const src=code(flag,extra?"v->v^((v+0x4000_0000)&15);":"", "",outer)
    const fail=flag?75:71
    const wasm=Buffer.from(compile(src,"wasm32",release))
    assert(wasm.length*2<seedCompile(src,"wasm32",release).length,
      "missing checked reduction "+flag+" "+extra+" "+outer+" "+wasm.length)
    for (const t of all) {
      const image=Buffer.from(compile(src,t,release))
      const run=runner(t,image,execute)
      const ref=runner(t,Buffer.from(seedCompile(src,t,release)),execute)
      for(let i=0;i<256;i++) {
        const result=step(extra?i^(i&15):i)+Number(outer)
        const peak=Math.max(result,extra?i+pad:0)
        const safe=0xffffff00-(peak&0xffffff00)
        for(const impl of i%41?[run]:[run,ref]){
          check(impl,packet(safe+i),packet(safe+result))
          const input=packet(safe+256+i)
          if(t==="wasm32"&&!flag)assert.throws(()=>impl(input),WebAssembly.RuntimeError)
          else check(impl,input,Buffer.alloc(0),fail)
        }
      }
    }
  }
  // A caught inner failure is a value. It must not be forwarded as a
  // caller error. A preceding wrapping add can turn a high input small.
  const base=code("?")
  const cases=[
    [base.replace("main={","g(x)?={a=f(x) catch err=>err+8;a;}main={")
         .replace("answer=f(","answer=g("),0xfffffff8,83],
    [code("?","v->v+%13;"),0xfffffff8,step(5)],
    [code("?","v->v^((v+%13)&15);"),0xfffffff8,null],
    [code("?","v->v-1;"),0,null]
  ]
  for (const [src,input,result] of cases)for(const t of all) {
    for (const compiler of [compile,seedCompile]) {
      const run=runner(t,Buffer.from(compiler(src,t,release)),execute)
      check(run,packet(input),result===null?Buffer.alloc(0):packet(result),result===null?75:0)
    }
  }
}
// Propagating a failed proposal skips both stores. A local catch can
// inspect both values, in which case the checked method must stay visible.
function checkedJoint({all,compile,execute,seedCompile}) {
  for (const count of [288,289,290,291]) {
    const pairs=Array.from({length:count},(_,i)=>[(31*i)&255,i===count-1?65535:(997*i)&65535])
    const edits=pairs.map(([mask,term],i)=>{
      const [a,b]=i&1?["w","v"]:["v","w"]
      return `edit ${a}.flip(${mask}) as part,${b}.addTo(part,${term})?;`
    })
    const code=`object Cell(value) {
        current() = value;
        flip(mask) -> { value -> value ^ mask; }
        addTo(base:Cell, term)? -> { value -> base.current() + term; }
      }
      buffer data[4];
      apply(input)? = {
        v := Cell(input);
        w := Cell(29);
        ${edits.join("\n")}
        v.current() ^ (w.current() & 255);
      }
      main = {
        read into data[0..4]!=4 => 65;
        result=apply(data[0:le32]) catch error=>error;
        data[0:le32]->result;
        write from data[0..4];
        0;
      }`
    const ref=(x,n=count,old=false)=>{
      const values=[x,29]
      for (let i=0;i<n;i++) {
        const [mask,amount]=pairs[i]
        const proposal=u(values[i&1]^mask)
        const value=(old ? values[1-(i&1)] : proposal)+amount
        if(value>0xffffffff)return null
        values[i&1]=proposal
        values[1-(i&1)]=value
      }
      return values
    }
    const result=values=>values ? u(values[0]^(values[1]&255)) : 75
    const cases=[]
    for (let i=0;i<256;i++) {
      const peak=ref(i)[count&1]
      const high=0xffffff00-(peak&0xffffff00)
      for(const x of [high+i,high+i+256])cases.push([x,result(ref(x))])
    }
    const optimized=compile(code,"wasm32",release)
    assert(optimized.length*2 < seedCompile(code,"wasm32",release).length,
      "missed fallible joint update "+count)
    for(const t of all) {
      const run=runner(t,Buffer.from(compile(code,t,release)),execute)
      for(const [x,expected] of cases)check(run,packet(x),packet(expected))
      if (count!==291)continue
      const start=code.lastIndexOf("?;",code.indexOf("v.current() ^"))
      const caught=code.slice(0,start)+" catch e => v.current() ^ w.current() ^ e"+code.slice(start+1)
      const readOld=code.replace("base.current() + term","value + term")
      for (const cc of [compile,seedCompile]) {
        const recover=runner(t,Buffer.from(cc(caught,t,release)),execute)
        const other=runner(t,Buffer.from(cc(readOld,t,release)),execute)
        for (const [x] of cases.slice(0,6)){
          const previous=ref(x,count-1)
          assert(previous)
          check(recover,packet(x),packet(ref(x)?result(ref(x)):previous[0]^previous[1]^75))
          check(other,packet(x),packet(result(ref(x,count,true))))
        }
      }
    }
  }
}
// Adjacent checked chains need not share a value. On a switch of
// destination keep the larger prefix, even when its result is discarded.
function distinctPeaks({all,compile,execute,seedCompile}) {
  const src=`buffer data[4];
    change(x)?={
      a:=x; b:=x;
      ${"a -> (a ^ 17) + 2048;".repeat(280)}
      ${"b -> (b ^ 51) + 256;".repeat(280)}
      a -> 0;
      b;
    }
    main={
      read into data[0..4]!=4=>65;
      v=change(data[0:le32]) catch e=>e;
      data[0:le32]->v;
      write from data[0..4];0;
    }`
  const small=compile(src,"wasm32",release)
  assert(small.length*2<seedCompile(src,"wasm32",release).length)
  const last=0xffffffff-280*2048
  for(const t of all){
    const run=runner(t,Buffer.from(compile(src,t,release)),execute)
    for (let i=0;i<256;i++) {
      check(run,packet(last-i),packet(last-i+280*256))
      check(run,packet(last+1+i),packet(75))
    }
  }
}
// Exercise both checked epilogues and the cases in which the call or
// its cleanup must be retained. Every input is supplied at runtime.
function checkedPrimitive({all,compile,execute,seedCompile}) {
  const ticket=`object Ticket(value) {
    get() = value;
    add(n)? -> { value -> value + n; }
    subtract(n)? -> { value -> value - n; }
    inc()? -> { value -> value + 5; }
    maskTimes(mask,k)? -> { value -> (value ^ mask) * k; }
    from(other:Ticket,n)? -> { value -> other.get() + n; }
    flip(mask) -> { value -> value ^ mask; }
    check(n)? -> { value==31 => fail 19; value -> value + n; }
    twice(n)? -> { value -> value+n; value -> value+n; }
    reverse(n)? -> { value -> n - value; }
  }
  buffer packet[4];
  mark(n)={write n;0;}`
  const limit=0xffffffff
  const checked=x=>x<0||x>limit?75:x
  const cases=[
    ["edit a.inc()?;",x=>checked(x+5)],
    ["edit a.add(3)?;",x=>checked(x+3)],
    ["edit a.subtract(5)?;",x=>checked(x-5)],
    ["edit a.reverse(5)?;",x=>checked(5-x)],
    ["edit a.maskTimes(5,7)?;",x=>checked(u(x^5)*7)],
    ["edit a.check(9)?;",x=>x===31?19:checked(x+9)],
    ["edit a.twice(8)?;",x=>checked(x+16)],
    ["edit a.add(b.get()+3)?;",x=>checked(x+26)],
    ["defer mark(91); edit a.inc()?;",x=>checked(x+5),[91]],
    ["edit b.flip(6) as p, a.from(p,n)?;",x=>checked((23^6)+x)],
    ["defer mark(47); edit b.flip(6) as p, a.from(p,n)?;",x=>checked((23^6)+x),[47]],
    ["edit a.flip(7) as p, b.from(p,43) catch code=>a.get() ^ b.get() ^ code;",
      x=>u(x^7)>limit-43 ? u(x^23^75) : u(x^7)]
  ]
  for (const [action,answer,trace=[]] of cases) {
    const src=ticket+`
      change(n)?={a:=Ticket(n); b:=Ticket(23); ${action} a.get();}
      main={
        read into packet[0..4]!=4=>65;
        x=change(packet[0:le32]) catch e=>e;
        packet[0:le32]->x;
        write from packet[0..4];
        0;
      }`
    for (const t of all) for(const release of [false,true]){
      const image=Buffer.from(compile(src,t,{release}))
      assert(image.equals(Buffer.from(seedCompile(src,t,{release}))),t+" "+action)
      const run=runner(t,image,execute)
      for (const x of [0,1,4,5,6,31,0x24924925,0x80000000,limit-25,limit-4,limit-1,limit])
        check(run,packet(x),Buffer.concat([Buffer.from(trace),packet(answer(x))]))
    }
  }
}
// One checked function may serve a feedback loop, an ordinary map and
// a scalar caller. Check both table layouts, including a real text literal.
function sharedGuardTables({all,compile,execute}) {
  const {body,step}=scramble(0xba5e1234,563)
  const updates=body.replaceAll("+%","+")
  for (const extra of [false,true]) for (const text of ["","end"]) {
    const src=`buffer data[4096];
      f(x)?={v:=x; ${extra?"v->v^((v+0x4000_0000)&15);":""} ${updates} v;}
      main={
        read into data[0..4096]!=4096=>65;
        first=f(data[4:le32]) catch e=>e;
        n=1024; prior:=0x8500_0007;
        each i<n {
          offset=i<<2;
          value=data[offset:le32];
          result=f(value^prior) catch error=>error;
          prior->result;
          data[offset:le32]->result;
        }
        write from data[0..4096];
        each i<n {
          offset=i<<2;
          value=data[offset:le32];
          result=f(value) catch error=>error;
          data[offset:le32]->result;
        }
        write from data[0..4096];
        data[0:le32]->first;
        write from data[0..4];
        ${text?'write "end";':""}
        0;
      }`
    const f=x=>{
      const low=x&255, high=x-low
      const answer=step(extra?low^(low&15):low)+high
      return answer>0xffffffff || (extra && x>=0xc0000000) ? 75 : answer
    }
    const input=Array.from({length:1024},(_,i)=>u(Math.imul(i,0x935ba06b)^0xbe010201))
    let prev=0x85000007
    const first=input.map(x=>prev=f(u(x^prev)))
    const expected=Buffer.concat([packet(...first,...first.map(f),f(input[1])),Buffer.from(text)])
    for (const t of all) {
      const app=runner(t,Buffer.from(compile(src,t,release)),execute)
      check(app,packet(...input),expected)
    }
  }
}

// Each function is shorter than the single-frame cutoff. Together
// they are a long path. A side effect halfway down still blocks the
// replacement, including when that effect is reached through a caller.
function shortChains({all,compile,seedCompile,execute}) {
  const pieces=Array.from({length:30},(_,i)=>scramble(117+i,16+i))
  const functions=pieces.map(({body},i)=>
    `u${i}(x)={v:=${i?"u"+(i-1)+"(x)":"x"}; ${body} v;}`).join("\n")
  const body=`buffer words[4];${functions}
    main [got=read into words[0..4]]={
      got==0=>0;
      got!=4=>65;
      words[0:le32]->u29(words[0:le32]);
      write from words[0..4];next read into words[0..4];
    }`
  const wide="\n//"+" ".repeat(1<<20)
  const words=[0,1,255,256,0x7fffffff,0x80000000,0xfffffffe,0xffffffff]
  const results=words.map(x=>pieces.reduce((v,p)=>p.step(v),x))
  // Both layouts now compact a buffered stream. The independent seed
  // preserves the long call sequence and provides the size reference.
  const seed=Buffer.from(seedCompile(body,"wasm32"))
  check(runner("wasm32",seed,execute),packet(...words),packet(...results))
  for(const target of all)for(const padding of ["",wide]) {
    const image=Buffer.from(compile(body+padding,target))
    const small=runner(target,image,execute)
    const r=check(small,packet(...words),packet(...results))
    if(target==="wasm32")assert(image.length*2<seed.length,"uncompacted call chain")
    else assert(r.steps<3000,target+" walked every update in a short chain")
    const effect=body.replace("u14(x)={","u14(x)={write 33;")
    const fallback=runner(target,Buffer.from(compile(effect+padding,target)),execute)
    check(fallback,packet(...words),Buffer.concat(results.map(x=>Buffer.concat([Buffer.of(33),packet(x)]))))
  }
}
// Single-use stores disappear before the table proof. Exercise all
// four lengths of the last group and the first unencodable mask and
// term. A wrapping step can lower the high part of an intermediate
// result, so a preceding checked overflow must still be reported.
function stackPairs({all,compile,seedCompile,execute}) {
  let checks=0
  for(const tail of [0,1,2,3,"mask","term","wrap","effect"]) {
    const n=520+(Number.isInteger(tail)?tail:3)
    const pairs=Array.from({length:n},(_,i)=>[i*43&255,i*73%515])
    pairs[0]=[0,0]
    pairs[9]=[255,65535]
    if(tail==="mask")pairs[n-2][0]=256
    if(tail==="term")pairs[n-2][1]=65536
    const body=pairs.map(([mask,term],i)=>{
      const write=tail==="effect"&&i===n-1?"write 87;":""
      const wrap=tail==="wrap"&&i===n-2?"%":""
      return write+"v->(v^"+mask+")+"+wrap+term+";"
    }).join("")
    const src="buffer b[4];f(x)={v:=x;"+body+"v;}"+
      "main={read into b[0..4]!=4=>65;v=f(b[0:le32]);b[0:le32]->v;write from b[0..4];0;}"
    const reference=input=>{
      let v=input, bytes=[]
      for(const [i,[mask,term]] of pairs.entries()) {
        if(tail==="effect"&&i===n-1)bytes.push(87)
        const t=u(v^mask)+term
        if(t>0xffffffff && !(tail==="wrap"&&i===n-2))return [Buffer.from(bytes),71]
        v=u(t)
      }
      return [Buffer.concat([Buffer.from(bytes),packet(v)]),0]
    }
    const words=[0,255,256,0x80000000,0xffffffff]
    for(let low=0;low<256;low+=13) {
      const top=reference(low)[0].readUInt32LE(tail==="effect"?1:0)
      const edge=0xffffff00-(top&0xffffff00)+low
      words.push(edge-256,edge,edge+256)
    }
    for(const t of all) {
      const code=Buffer.from(compile(src,t,release))
      const seed=Buffer.from(seedCompile(src,t,release))
      if(t==="wasm32"&&Number.isInteger(tail))assert(code.length*2<seed.length,"lost stack reduction "+tail)
      const run=runner(t,code,execute), original=runner(t,seed,execute)
      for(const [i,x] of words.entries()) {
        const [bytes,status]=reference(x)
        for(const impl of i%17?[run]:[run,original]) {
          if(t==="wasm32"&&status)assert.throws(()=>impl(packet(x)),WebAssembly.RuntimeError)
          else check(impl,packet(x),bytes,status)
          ++checks
        }
      }
    }
  }
  console.log("ok ",checks,"stack expression tails, overflow boundaries, wraps and writes")
}
export function verifyPeriodic(suite) {
  stackPairs(suite)
  shortChains(suite)
  sharedGuardTables(suite)
  checkedPrimitive(suite)
  distinctPeaks(suite)
  checkedJoint(suite)
  decreasingLanes(suite)
  recoveredWords(suite)
  checkedWords(suite)
  boundedWords(suite)
  gatedStreams(suite)
  feedbackStreams(suite)
  wordStreams(suite)
  alternating(suite)
  checkedInputs(suite)
  cycles(suite)
  immutableTables(suite)
  independent(suite)
  boundaries(suite)
  relations(suite)
  console.log("ok  release residue tables, checked object edits, cycles, effect guards and register loops on seven targets")
}
