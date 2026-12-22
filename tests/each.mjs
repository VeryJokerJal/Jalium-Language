import { strict as assert } from "node:assert"
import { readFileSync as read, existsSync } from "node:fs"
import { openNativeSession } from "../tools/native-session.mjs"
import { openSession } from "../web/session.mjs"

const probe=read("tests/each.jal","utf8")
const cases=[
  ["main={s:=0;each i in 6..13{s->s+i;}s-21;}",42],
  ["main={s:=42;each i in 5..2{s->1;}s;}",42],
  ["buffer a[3];main={a[1]->42;s:=0;each x in a{s->s+x;}s;}",42],
  ["buffer a[8];main={a[3]->40;s:=0;each i,x in a[2..5]{s->s+i+x;}s-1;}",42],
  ["list a:u32;main={a[]->19;a[]->22;s:=0;each i,x in a{s->s+i+x;}s;}",42],
  ["record R(x,y);buffer a[3]:R;main={a[1]->R(9,33);s:=0;each r in a{s->s+r.x+r.y;}s;}",42],
  ["record R(x,y);buffer a[3]:R;sum(data:[R])={s:=0;each i,r in data{s->s+r.x+r.y+i;}s;}main={a[1]->R(7,32);sum(a);}",42],
  ["record R(x,y);buffer a[3]:R;sum(data:[R])={s:=0;each i,r in data[1..3]{s->s+r.x+r.y+i;}s;}main={a[1]->R(9,32);sum(a);}",42],
  ["buffer a[2];main={each x in a{a[1]->x;}0;}",null],
  ["list a;main={each x in a{a[]->x;}0;}",null],
  ["buffer a[2];f(edit d:[u8])={each x in d{d[1]->x;}0;}main=f(edit a);",null],
  ["buffer a[2];main={each i,i in a{print i;}0;}",null],
  ["buffer a[2];main={each i,x in 0..5{print i;}0;}",null],
  ["buffer a[2];main={each i,x in a{each j,y in a{do x+y+i+j;}}42;}",42],
  ["buffer a[3];main={a[0]->42;each x in a{x==42=>x;}65;}",42],
  ["main={each i in 0xffff_fffe..0xffff_ffff{i==0xffff_fffe=>42;}0;}",42],
  ["main={each i in 10..10{print 1;}42;}",42],
  ["main={s:=0;each i in(3+2)..(4*2){s->s+i;}s;}",18],
  ["main={s:=0;each //x\ni\nin\t0..7{s->s+i;}s*2;}",42],
  ["buffer attempts[1];step()={attempts[0]->attempts[0]+1;attempts[0];}main={s:=0;each i in step()..step(){s->s+i;}s+attempts[0];}",3],
  ["buffer a[5];main={each i in 1..5{a[i]->10;}s:=0;each v in a{s->s+v;}s+2;}",42],
  ["buffer a[5];main={a[4]->42;y=a[1..5];each x in y{x!=0=>x;}0;}",42],
  ["buffer a[5];main={a[4]->41;y=a[1..5];each i,x in y[2..4]{x!=0=>i+x;}0;}",42],
  ["buffer a[5];main={each x in a[5..5]{x!=0=>1;}a[3]->42;a[3];}",42],
  ["buffer a[5];main={each x in a{do x;}x=42;x;}",42],
  ["buffer a[5];main={each x in a{do x;}each x in a{do x;}42;}",42],
  ["buffer a[5];main={each i,x in a{do x+i;}i=0;x=42;x+i;}",42],
  ["buffer a[5];main={each i in a{do i;}a[3]->42;a[3];}",42],
  ["buffer a[5];main={each x in (a){do x;}42;}",42],
  ["buffer a[5];buffer b[2];main={a[0]->42;each i,x in a[0..2]{b[i]->x;}b[0];}",42],
  ["buffer a[2];buffer b[2];main={a[0]->10;each x in a{each y in a{b[0]->b[0]+x+y;}}b[0]+2;}",42],
  ["buffer a[2];buffer b[2];main={a[0]->10;each x in a{each y in b{a[0]->x+y;}}0;}",null],
  ["buffer a[2];buffer b[2];main={each x in a{b[0]->42;a[1]->x;}0;}",null],
  ["buffer a[2];mut()={a[0]->42;0;}main={each x in a{do mut();}0;}",null],
  ["buffer a[2];mut()={a[0]->42;0;}g()=mut();main={each x in a{do g();}0;}",null],
  ["buffer a[2];mut(edit x:[u8])={x[0]->42;0;}main={each x in a{do mut(edit a);}0;}",null],
  ["buffer a[2];main={each x in a{do read into a[0..1];}0;}",null],
  ["buffer a[2];main={each x in a{copy a into a;}0;}",null],
  ["buffer a[2];main={each x in a{x->42;}0;}",null],
  ["buffer a[2];main={each i,x in a{i->42;}0;}",null],
  ["buffer a[2];main={each i,x in a{do x;}x;}",null],
  ["buffer a[2];main={x=1;each x in a{do x;}0;}",null],
  ["buffer a[2];main={each a in a{do a;}0;}",null],
  ["buffer a[2];main={each x in a{each x in a{do x;}}0;}",null],
  ["buffer a[2];main={each x in a[1]{do x;}0;}",null],
  ["buffer a[2];main={each x in a..2{do x;}0;}",null],
  ["buffer a[2];main={each x in 0..a{do x;}0;}",null],
  ["buffer a[2];main={each x < a{do x;}0;}",null],
  ["buffer a[2];main={each x,y < 3{do x;}0;}",null],
  ["buffer a[2];main={each x,y,z in a{do x;}0;}",null],
  ["buffer a[2];main={each x inside a{do x;}0;}",null],
  ["main={each i in 1. .2 {do i;}0;}",null],
  ["main={each i in 1.. {do i;}0;}",null],
  ["main={each i in 1 {do i;}0;}",null],
  ["main={each i in true..3{do i;}0;}",null],
  ["main={each i in 0..true{do i;}0;}",null],
  ["main={each i in 1..2;0;}",null],
  ["main={each i in i..2{}0;}",null],
  ["main={each i in 0..2{42;}0;}",null],
  ["main={in=0;each i in in..2{i==1=>42;}0;}",42],
  ["main={each in in 41..43{in>41=>in;}0;}",42],
  ["list a;main={a[]->42;each x in a{a.size->0;}0;}",null],
  ["list a;main={a[]->41;a[]->1;s:=0;each x in a{s->s+x;}a.size->0;s;}",42],
  ["buffer a[3];snapshot b[3];main={a[0]->42;b->copy a;each x in b{a[0]->0;x!=0=>x;}0;}",42],
  ["buffer a[3];snapshot b[3];main={a[0]->42;b->copy a;each x in b{b->copy a;}0;}",null],
  ["buffer a[3];main={part=a;a[1]->42;each x in part{do x;}0;}",null],
  ["buffer a[3];main={part=a;each x in part{do x;}a[1]->42;a[1];}",42],
  ["buffer a[3];main={part=a;each i<3{each x in part{do x;}a[1]->42;}a[1];}",null],
  ["buffer a[3];main={each i<3{part=a;each x in part{do x;}a[1]->42;}a[1];}",42],
  ["buffer a[3];f(edit v:[u8])={each x in v{do x;}v[1]->42;v[1];}main=f(edit a);",42],
  ["buffer a[3];f(edit v:[u8])={part=v;each x in part{v[1]->42;}v[1];}main=f(edit a);",null],
  ["buffer a[3];f(edit v:[u8])={each x in v[0..2]{v[1]->42;}v[1];}main=f(edit a);",null],
  ["buffer a[3];f(edit v:[u8])={each x in v{do read into v[0..1];}v[1];}main=f(edit a);",null],
  ["buffer a[3];f(edit v:[u8])={each x in v{copy v into v;}v[1];}main=f(edit a);",null],
  ["buffer a[3];f(v:[u8])={each i,x in v{x!=0=>i+x;}65;}main={a[2]->41;f(a[1..3]);}",42],
  ["buffer a[3];f(v:[u8])={each i,x in v[1..v.size]{x!=0=>i+x;}65;}main={a[2]->41;f(a);}",42],
  ["buffer a[3]:u32;f(v:[u32])={each i,x in v{x!=0=>i+x;}65;}main={a[2]->40;f(a);}",42],
  ["buffer a[3]:u32;f(v:[u32])={each x in v{x!=0=>x;}65;}main={a[2]->42;f(a);}",42],
  ["buffer a[3]:u32;f(v:[u32])={q=v[0..3];each i,x in q[1..3]{x!=0=>x+i;}65;}main={a[2]->41;f(a);}",42],
  ["record P(a,b);list pts[3]:P;main={pts[]->P(3,4);pts[]->P(30,4);s:=0;each i,p in pts{s->s+i+p.a+p.b;}s;}",42],
  ["record P(a,b);list pts[3]:P;main={pts[]->P(3,4);each p in pts{p.b->2;}0;}",null],
  ["record P(a,b);list pts[3]:P;main={pts[]->P(3,4);each p in pts{p->P(1,2);}0;}",null],
  ["record P(a,b);list pts[3]:P;main={pts[]->P(3,4);each p in pts{pts[0].b->2;}0;}",null],
  ["record P(a,b);list pts[3]:P;f(v:[P])={each p in v{p.a==9=>p;}P(0,0);}main={pts[]->P(9,42);f(pts).b;}",42],
  ["record P(a,b);list pts[3]:P;f(v:[P])?={each p in v{p.a==9=>fail p.b;}0;}main={pts[]->P(9,42);f(pts)?;}",42],
  ["buffer a[4];f(v:[u8]) [n=0]={each x in v{x==n=>next n+1;}n;}main={a[1]->1;f(a)+40;}",42],
  ["record P(x);buffer a[3]:P;main={a[1]->P(41);val={each i,p in a{p.x!=0=>i+p.x;}0;};val;}",42]
]

for(const n of [1,2,3,4,17,31,32,63,64,75,121,122,123,124,125,126,127])for(const via of [false,true]) {
  const ids=Array.from({length:n},(_,i)=>"x"+i)
  const intro="record R("+ids.join(",")+");buffer a[2]:R;"
  const body="each i,r in "+(via?"v":"a")+"{i==1=>r.x"+(n-1)+"+i;}"
  const fill="a[1]->R("+ids.map((_,i)=>40+n-i).join(",")+");"
  const text=intro+(via?"f(v:[R])={"+body+"0;}":"")+"main={"+fill+(via?"f(a);":body+"0;")+"}"
  cases.push([text,n>(via?122:125)?null:42])
}

function oracle([mode,from,to]) {
  if(mode!==0 && (from>to || to>[0,12,8,12,8,10,12][mode]))return null
  const out=[]
  for(let i=from;i<to;++i) {
    const id=i+[0,5,7,5,7,6,5][mode]
    if(mode===0)out.push(i)
    if(mode===1 || mode===2)out.push(i-from,id)
    if(mode===3 || mode===4)out.push(i-from,id,202-id)
    if(mode===5)out.push(id,202-id)
    if(mode===6)for(let j=from;j<to;++j)out.push(i-from,j-from,id,j+5)
  }
  return Buffer.from([...out,1,1])
}

function encode(data) {
  const encoded=[]
  for(let i=0;i<data.length;) {
    const byte=data[i]
    let end=i+1
    while(end<data.length && end<i+255 && data[end]===byte)end++
    encoded.push(end-i,byte)
    i=end
  }
  return Buffer.from(encoded)
}

export async function verifyEach({all,build,compile,execute,format,host,run,source,
                                      directCompile,seedCompile,selfWasm,nativeCompiler}) {
  for(const [text,expected] of cases) {
    if(expected===null) {
      let message
      assert.throws(()=>directCompile(text),e=>{message=e.message;return e instanceof SyntaxError},text)
      assert.throws(()=>seedCompile(text),e=>e instanceof SyntaxError && e.message===message,text)
    } else for(const release of [false,true]) {
      const image=build(text,"wasm32",{release})
      assert.deepEqual(image,Buffer.from(compile(text,"wasm32",{release})))
      assert.equal(execute(image)[0],expected,text)
    }
  }
  let streams=0,traps=0,native=0,encodings=0,responses=0
  for(const [name,text] of [["each",probe],["runs",source("runs")]]) {
    for(const target of all)for(const release of [false,true]) {
      const image=build(text,target,{release})
      format(target,image)
      assert.deepEqual(image,Buffer.from(compile(text,target,{release})))
      if(host===target && release && existsSync("bin/"+name))assert.deepEqual(image,read("bin/"+name))
    }
  }
  for(const release of [false,true]) {
    const runs=build(source("runs"),"wasm32",{release})
    for(const n of [0,1,2,3,127,254,255,256,510,511,4095,4096,4097,8193,65537]) {
      for(const k of [1,3,255,4091,90000]) {
        const input=Buffer.from(Array.from({length:n},(_,i)=>Math.floor(i/k)*29&255))
        const expected=encode(input)
        assert.deepEqual(execute(runs,input),[0,expected])
        if(release && existsSync("bin/runs")) {
          assert.deepEqual(run("bin/runs",input).stdout,expected)
          native++
        }
        encodings++
      }
    }
    let input,offset,output
    const app=new WebAssembly.Instance(new WebAssembly.Module(build(probe,"wasm32",{release})),
      {env:{read:()=>input[offset++]??256,write:x=>output.push(x&255)}})
    function invoke(request) {
      input=request
      offset=0
      output=[]
      assert.equal(app.exports.main(),0,request.join(","))
      assert.equal(offset,request.length)
      return Buffer.from(output)
    }
    const points=[...Array.from({length:14},(_,i)=>i),255]
    for(let mode=0;mode<7;mode++)for(const from of points)for(const to of points) {
      const request=[mode,from,to]
      const expected=oracle(request)
      if(expected===null) {
        assert.throws(()=>invoke(request),WebAssembly.RuntimeError,request.join(","))
        assert.deepEqual(output,[])
        assert.deepEqual(invoke([99]),Buffer.of(1,1))
        traps++
      } else assert.deepEqual(invoke(request),expected,request.join(","))
      if(release && existsSync("bin/each") && streams%23===0) {
        const result=run("bin/each",Buffer.from(request),expected===null?71:0)
        assert.deepEqual(result.stdout,expected??Buffer.alloc(0))
        native++
      }
      streams++
    }
  }

  const wasm=await WebAssembly.compile(selfWasm)
  for(const target of all) {
    const sessions=[await openSession(wasm,target)]
    if(nativeCompiler)sessions.push(openNativeSession(target))
    for(const session of sessions) {
      let text="record P(a,b);buffer rows[3]:P;buffer out[3];touch()={out[0]->42;0;}main={rows[1]->P(41,9);each i,r in rows{do touch();i==1=>r.a+i;}0;}"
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
        await replace("a,b","b,a",10)
        await replace("r.a","r.b",42)
        await replace("in rows","in rows[1..3]",1)
        await replace("i==1","i==0",41)
        await assert.rejects(replace("out[0]","rows[0].a"),/conflicts/)
        check(await session.repeat(),41)
        await assert.rejects(replace("do touch()","rows[1].a->0"),/conflicts/)
        check(await session.repeat(),41)
        await replace("r.b+i","r.b",41)
        await replace("i==0","r.b!=0",41)
        await replace("i,r","r",41)
        await replace("in rows[1..3]","in rows",41)
        await assert.rejects(replace("in rows","in 1..2"),SyntaxError)
        check(await session.repeat(),41)
        await assert.rejects(replace("r.b!=0=>r.b;","r==2=>r+40;"),SyntaxError)
        check(await session.repeat(),41)
        await replace("in rows{do touch();r.b!=0=>r.b;","in 1..3{do touch();r==2=>r+40;",42)
      } finally {await session.close()}
    }
  }
  console.log("ok ",cases.length,"each programs,",streams,"range and sequence loops,",traps,
              "traps with single evaluation,",encodings,"block encodings,",native,
              "native runs,",responses,"incremental comparisons")
}
