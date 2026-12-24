import {strict as assert} from "node:assert"
import {readFileSync as read, existsSync} from "node:fs"
import {openNativeSession} from "../tools/native-session.mjs"
import {openSession} from "../web/session.mjs"

const probe=read("tests/lists.jal","utf8")
const cases=[
  ["list xs:u32;main={xs[]->42;xs[0];}",42],
  ["list xs[2]:u32;main={xs[]->41;xs[]->1;xs[]->99 else xs[0]+xs[1];0;}",42],
  ["list x[2];main={x[]->65;x.size;}",1],
  ["list x;main={x[]->65;x[0];}",65],
  ["list x;main={each i<42{x[]->i;}x.size;}",42],
  ["record Entry(id,n);list xs:Entry;main={xs[]->Entry(1,42);xs[0].n;}",42],
  ["record Entry(id,n);list xs:Entry;main={xs[]->Entry(1,2);xs[0].n->42;xs[0].n;}",42],
  ["list xs[1]:u32;main={xs[]->42;xs[]->1 else 42;0;}",42],
  ["list xs[2];main={xs[]->41;xs[]->2;xs.size->1;xs[]->1;xs[0]+xs[1];}",42],
  ["list a;list b:u32;main={a[]->40;b[]->2;a[0]+b[0];}",42],
  ["list a;list b:u32;buffer c[10];main={a[]->40;b[]->2;copy a into c[3];c[3]+b[0];}",42],
  ["list a;main={a[]->42;v=a;a[]->0;v[0];}",null],
  ["list a;main={a[]->42;v=a[0..1];x=v[0];a[]->0;x;}",42],
  ["list a;f(v:[u8])=v[0]+v.size;main={a[]->41;f(a);}",42],
  ["list a;f()={a[]->0;42;}main={a[]->f();0;}",null],
  ["list a[1];main=a.limit;",1],
  ["list a[0];main=0;",null],
  ["buffer a[4];main={a[]->3;0;}",null],
  ["list a;main={a[]->42;v=a;v[]->42;0;}",null],
  ["list a;main={a[]->42;a[0]->a[0]+1;a[0]-1;}",42],
  ["list a:u32;main={each i<20000{a[]->i;}a[19999]-19957;}",42],
  ["list a[3];main={a[]->1;a[]->2;a[]->3;v=a[0..2];copy v into a[1];a[2];}",2],
  ["list a;main={a[]->41;v=a;v.size->0;v[0];}",null],
  ["list a;main={a[]->41;a.limit->0;0;}",null],
  ["list a;main={a[]->41;a.size->0;a.size;}",0],
  ["list a;buffer b[3];main={a[]->40;b[2]->2;copy b[2..3] into a[0];a[0];}",2],
  ["list a;main={each i<4{a[]->0;}a[0:le32]->42;a[0:le32];}",42],
  ["list a[2];main [i=0]={a[]->i else a.size;next i+1;}",2],
  ["list a;list b;main={copy a into b;42;}",42],
  ["list a;list b;main={copy b into a;42;}",42],
  ["list a;list b;main={copy b[0..0] into b[0];42;}",42],
  ["list a;list b;main={write from b[0..0];42;}",42],
  ["list a;list b;main={do read into b[0..0];42;}",42],
  ["list a;list b;f(input:[u8])={copy input into a;42;}main=f(b);",42],
  ["list a;list b;f(input:[u8])={copy input into b;42;}main=f(a);",42],
  ["list a;list b;f(input:[u8])=input.size+42;main=f(b);",42],
  ["list x;main={x[]->1;v=x; x.size->0; v.size;}",null],
  ["list x;main={x[]->1;v=x; n=v.size; x.size->0; n;}",1],
  ["list a;main={a[]->1;v=a; a[]->v[0]+41; a[1];}",42],
  ["list a;main={a[]->1;v=a; a[]->v[0]+41; v.size;}",null],
  ["list a;main={a[]->1;v=a;a[0]->1;v.size;}",null],
  ["list a;main={a[]->1;v=a;v.limit;}",null],
  ["buffer b[3];main={b.size->1;0;}",null],
  ["list a;main={a.size->read;0;}",null],
  ["list a;main={a[]->read into a[0..0];42;}",null],
  ["list a;main={a[]->42;v=a;v[0]->42;0;}",null],
  ["list a;mutate()={a.size->0;42;}main={a[]->1;a[0]->mutate();a[0];}",null],
  ["list a;mutate()={a.size->0;42;}main={a[]->1;a[]->mutate();a[0];}",null],
  ["list a;main={a[]->1;a[]->a[0]+41;a[1];}",42],
  ["list a;list b;f()={a[]->41;1;}main={b[]->f();a[0]+b[0];}",42],
  ["record E(x);list a:E;main={a[]->1;0;}",null],
  ["record E(x);list a:u32;main={a[]->E(1);0;}",null],
  ["record E(x);list a:E;list b:E;f(v:[E])={copy v into b;0;}main={a[]->E(42);b[]->E(1);do f(a);b[0].x;}",42],
  ["list x[2]:u8; main={x[]->298; x[0];}",42],
  ["list x[2]; main={x[]->1; x[]->42; x.size->0; x[]->42; x.size+x[0]-1;}",42],
  ["list x:u32; main={x[]->0xffff_ffff;x[0]+%43;}",42],
  ["list x[2];main noalloc={x[]->1;x[]->2;x[]->3 else {x.size->1;x[]->42;x[1];}0;}",42],
  ["list x; main noalloc={x[]->42 else 0;1;}",null],
  ["list x; fill()={x[]->1;1;}main noalloc={false=>fill();42;}",null],
  ["list x; noalloc(x)=x;main=noalloc(42);",null],
  ["list x; noalloc(y)=y;main=noalloc(42);",42],
  ["list a;f(b:[u8]) noalloc=b.size;main={a[]->1;f(a);}",1],
  ["list x:u32;push(y)={x[]->y;0;}main noalloc={do push(42);x[0];}",null],
  ["list x;main noalloc=read;",256],
  ["list a;list b;buffer d[67108855];main=0;",null],
  ["buffer a[1610612732];list b;main=0;",null],
  ["list a[1610612733];main=0;",null],
  ["list a;buffer b[67108859];main={a[]->42;a[]->3 else a[0];0;}",42],
  ["list a; main noalloc={a[]->1;0;}",null],
  ["list a[2];main noalloc={a[]->42; a[0];}",42],
  ["list a;append(x)={a[]->x;0;} f(x) noalloc=append(x);main=f(1);",null],
  ["list a;main noalloc=f(42);f(x)=g(x);g(x)={a[]->x;0;}",null],
  ["list a;main noalloc=f(42);f(x)=g(x);g(x)={x==0=>42;f(x-1);}",42],
  ["list a;main noalloc=f(42);f(x)=g(x);g(x)={x==0=>{a[]->1;0;} f(x-1);}",null],
  ["list a;module M{push(x)={a[]->x;0;}}main noalloc=M.push(1);",null],
  ["list a;module M{push(x)={a[]->x;0;} test(x) noalloc=push(x);}main=42;",null],
  ["list a;unused()={a[]->1;0;} main noalloc=42;",42],
  ["list a;get(v:[u8]) noalloc=v[0];main={a[]->42;get(a);}",42],
  ["list a;get(v:[u8]) noalloc=v[0];main noalloc={a[]->42;get(a);}",null],
  ["list a;update(x) noalloc={a[0]->x;a[0];}main={a[]->0;update(42);}",42],
  ["list a;main noalloc [i=0]={i==10=>42;next i+1;}",42],
  ["list a[1];list b;main noalloc={a[]->42;a[]->2 else a[0];70;}",42],
  ["list a;main noalloc={print 1;42;}",42],
  ["main noalloc=42;",42],
  ["main noallocation=42;",null],
  ["buffer b[3]:u8; list x:u8; main={b[0]->42;x[]->b[0];x[0];}",42],
  ["record C(x);list v:C;\nadd() = {v[]->C(42); C(0);}\nmain noalloc=add().x;",null],
  ["list a;add()={a[]->1;true;}main noalloc={add()=>0;1;}",null],
  ["list a;val() noalloc=42;f() noalloc=val();main noalloc=f();",42],
  ["list a;display() noalloc={print 42;0;}main=display();",0]
]
const owners=Array.from({length:31},(_,i)=>"buffer p"+i+"[1];").join("")
cases.push([owners+"list last;main={last[]->42;last[0];}",42],
           [owners+"list last;main noalloc={last[]->42;last[0];}",null],
           [owners+"list last;list overflow;main=0;",null])

// Add a maximum equal to the one-page minimum, in memory, only for this
// test. The guest must handle memory.grow returning -1 without a partial write.
export function capMemory(wasm) {
  for(let at=8;at<wasm.length;) {
    const start=at, id=wasm[at++]
    let size=0, shift=0, part
    do {
      assert(at<wasm.length && shift<35)
      part=wasm[at++]
      size+=(part&127)*2**shift
      shift+=7
    }while(part&128)
    assert(at+size<=wasm.length)
    if(id===5) {
      assert.deepEqual(Buffer.from(wasm.subarray(at,at+size)),Buffer.of(1,0,1))
      return Buffer.concat([wasm.subarray(0,start),Buffer.of(5,4,1,1,1,1),wasm.subarray(at+size)])
    }
    at+=size
  }
  assert.fail("missing Wasm memory section")
}

function historyModel(text) {
  const changes=[0]
  let pos=0
  for(const key of text) {
    if(key==="-")pos=Math.max(pos-1,0)
    else if(key==="+")pos=Math.min(pos+1,changes.length-1)
    else if(key>="0" && key<="9") {
      changes.length=pos+1
      changes.push(changes[pos]+Number(key))
      pos++
    } else if(key!=="\r" && key!=="\n")return [65,Buffer.alloc(0)]
  }
  return [0,Buffer.from(changes[pos]+"\n")]
}

function* histories() {
  yield* ["","123--+9+","123--++","0-+","++--","123\n4\r-","12!","abcd",
          "3".repeat(17000)+"-".repeat(16000)+"+".repeat(12000)]
  let state=0x6448932
  const keys="0123456789-----+++++"
  for(let n=0;n<100;n++) {
    let text=""
    for(let i=0;i<=n*7;i++) {
      state=(Math.imul(state,1664525)+1013904223)>>>0
      text+=keys[(state>>>8)%keys.length]
    }
    yield text
  }
}

const row=i=>[i,i+10,i+20]
const initial=[0,1,2].map(row)
const full=[...initial,row(3)]
const data=[60,61,62,63]
const snapshot=(items=initial,calls=3,bytes=data)=>
    [151,152,calls,items.length,...items.flat(),...bytes]

export async function verifyLists({all,build,compile,execute,format,host,run,source,
                                   directCompile,seedCompile,selfWasm,nativeCompiler}) {
  function rejected(text,pattern) {
    let message
    assert.throws(()=>directCompile(text),e=>{message=e.message;return e instanceof SyntaxError},text)
    assert.throws(()=>seedCompile(text),e=>e instanceof SyntaxError && e.message===message,text)
    if(pattern)assert.match(message,pattern)
  }
  for(const [text,expected] of cases) {
    if(expected===null)rejected(text)
    else for(const release of [false,true]) {
      const image=build(text,"wasm32",{release})
      assert.deepEqual(image,Buffer.from(compile(text,"wasm32",{release})))
      assert.equal(execute(image)[0],expected,text)
    }
  }
  const chain=Array.from({length:48},(_,i)=>
    "f"+i+"()="+(i===47?"{values[]->42;0;}":"f"+(i+1)+"();")+"\n").join("")
  rejected("list values;\nmain noalloc=f0();\n"+chain,
    /^Jalium line 2: noalloc path main -> f0 -> .*f4 -> \.\.\. -> f42 -> .*f47 -> values\[\] may allocate$/)
  rejected("list a;\nmodule M{push(x)={a[]->x;0;}}\nmain noalloc=M.push(1);",
           /^Jalium line 3: noalloc path main -> M\.push -> a\[\] may allocate$/)
  const bounded="list x[3]:u32;list y;f() noalloc={x[]->42;x[0];}main noalloc=f();"
  const history=source("history")
  for(const target of all) for(const release of [false,true]) {
    for(const [text,path] of [[probe,"bin/lists"],[history,"bin/history"],[bounded,null]]) {
      const image=build(text,target,{release})
      format(target,image)
      assert.deepEqual(image,Buffer.from(compile(text,target,{release})))
      if(path && release && host===target && existsSync(path))assert.deepEqual(image,read(path))
      if(!path)assert.deepEqual(image,build(text.replaceAll(" noalloc",""),target,{release}))
    }
  }

  let runs=0,native=0,traps=0,streams=0,responses=0
  for(const release of [false,true]) {
    const fail=build("list xs:u32;main={each i<20000{xs[]->i else {each j<xs.size{xs[j]!=j=>74;}print xs.size;print xs[xs.size-1];0;}}70;}","wasm32",{release})
    assert.deepEqual(execute(fail),[70,Buffer.alloc(0)])
    assert.deepEqual(execute(capMemory(fail)),[0,Buffer.from("16383\n16382\n")])
    const auto=build("list xs:u32;main={each i<20000{xs[]->i;}0;}","wasm32",{release})
    assert.throws(()=>execute(capMemory(auto)),WebAssembly.RuntimeError)

    const undo=build(history,"wasm32",{release})
    for(const text of histories()) {
      const input=Buffer.from(text)
      const expected=historyModel(text)
      assert.deepEqual(execute(undo,input),expected)
      if(release && existsSync("bin/history")) {
        assert.deepEqual(run("bin/history",input,expected[0]).stdout,expected[1])
        native++
      }
      streams++
    }
    let input,offset,output
    const app=new WebAssembly.Instance(new WebAssembly.Module(build(probe,"wasm32",{release})),
      {env:{read:()=>input[offset++]??256,write:x=>output.push(x&255)}})
    function invoke(request,expected) {
      input=request
      offset=0
      output=[]
      if(expected===null) {
        assert.throws(()=>app.exports.main(),WebAssembly.RuntimeError,request.join(","))
        assert.equal(output.length,0)
        invoke([99],request[0]===1?snapshot(full,4):snapshot())
        traps++
      } else {
        assert.equal(app.exports.main(),0)
        assert.deepEqual(Buffer.from(output),Buffer.from(expected),request.join(","))
      }
    }
    function trial(request,expected) {
      invoke(request,expected)
      if(release && existsSync("bin/lists") && (request[0]!==10 || runs%11===0)) {
        const result=run("bin/lists",Buffer.from(request),expected===null?71:0)
        assert.deepEqual(result.stdout,Buffer.from(expected??""))
        native++
      }
      runs++
    }
    trial([0],snapshot(full,4))
    for(const mode of [1,5,6,7,8,9,11,13,17,18])trial([mode],null)
    for(const i of [0,1,2,3,4,5,255]) {
      const items=initial.slice()
      items[i]=[5,6,7]
      trial([2,i],i<3?snapshot(items):null)
      trial([3,i],i<=3?snapshot(initial.slice(0,i)):null)
      trial([14,i],i<3?[i+20]:null)
    }
    trial([4],snapshot([row(0),row(6)],4))
    for(let start=0;start<5;start++)for(let end=0;end<5;end++)for(let dest=0;dest<5;dest++) {
      const valid=start<=end && end<=3 && dest+end-start<=3
      const items=initial.slice()
      if(valid)items.splice(dest,end-start,...initial.slice(start,end))
      trial([10,start,end,dest],valid?snapshot(items):null)
    }
    trial([12],snapshot(initial,3,[4,3,2,1]))
    trial([15,42],[42])
    trial([16],"20000\n70000\n86384\n89999\n42\n")
    trial([19],data)
  }

  const wasm=await WebAssembly.compile(selfWasm)
  for(const target of all) {
    const sessions=[await openSession(wasm,target)]
    if(nativeCompiler)sessions.push(openNativeSession(target))
    for(const session of sessions) {
      let text="list a:u32;\nvalue()=42;\nreadValue()=value();\nmain noalloc=readValue();"
      function check(result,value) {
        assert.deepEqual(Buffer.from(result.bytes),build(text,target))
        if(target==="wasm32")assert.equal(execute(result.bytes)[0],value)
        responses++
      }
      async function replace(from,to,value) {
        const at=text.indexOf(from)
        assert(at>=0)
        const result=await session.edit(at,from.length,to)
        text=text.replace(from,to)
        check(result,value)
      }
      try {
        check(await session.compile(text),42)
        const push="{a[]->41;a[0];}"
        await assert.rejects(replace("42;",push),/line 4: noalloc path main -> readValue -> value -> a\[\]/)
        check(await session.repeat(),42)
        await replace("a:u32","a[2]:u32",42)
        await replace("42;",push,41)
        await replace("41;","42;",42)
        await assert.rejects(replace("a[2]:u32","a:u32"),/noalloc path/)
        check(await session.repeat(),42)
        await replace(" noalloc","",42)
        await replace("a[2]:u32","a:u32",42)
        await assert.rejects(replace("main","main noalloc"),/noalloc path/)
        check(await session.repeat(),42)
        await replace("42;","43;",43)
      } finally {await session.close()}
    }
  }
  console.log("ok ",cases.length,"list and noalloc programs,",runs,"list checks,",traps,
    "traps with state rechecked,",streams,"history streams,",native,"native runs,",responses,"incremental comparisons")
}
