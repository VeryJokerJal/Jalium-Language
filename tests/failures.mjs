import { strict as assert } from "node:assert"
import { readFileSync as read, existsSync } from "node:fs"
import { openNativeSession } from "../tools/native-session.mjs"
import { machine } from "./isa/host.mjs"
import { openSession } from "../web/session.mjs"

const probe=read("tests/failures.jal","utf8")
const cases=[
  ["f(x)?={x==0=>fail 65;42/x;}main=f(1)?;",42],
  ["f(x)?={x==0=>fail 65;42/x;}main=f(0)?;",65],
  ["f(x)?={x==0=>fail 65;42/x;}main=f(0) catch e => e-23;",42],
  ["f(x)?={x==0=>fail 65;42/x;}main=f(1) catch e => 1/0;",42],
  ["f(x)?={x==0=>fail 65;42/x;}g(x)?=2+f(x)?;main=g(1)?;",44],
  ["f(x)?={x==0=>fail 65;42/x;}g(x)?=2+f(x)?;main=g(0)?;",65],
  ["f(x)?={x==0=>fail 65;42/x;}g(x)?=2+f(x)?;main=g(0) catch code => code-23;",42],
  ["f(x)?={x==0=>fail 65;x==1;}main={f(1)?=>42;0;}",42],
  ["f(x)?={x==0=>fail 65;x==1;}main={ok=f(0) catch e => e==65;ok=>42;0;}",42],
  ["f(x)?={x==0=>fail 65;x==1;}main={f(0)?=>42;0;}",65],
  ["record P(x,y);f(x)?={x==0=>fail 65;P(x,42);}main=f(1)?.y;",42],
  ["record P(x,y);f(x)?={x==0=>fail 65;P(x,42);}main=f(0)?.y;",65],
  ["record P(x,y);f(x)?={x==0=>fail 65;P(x,42);}main={p=f(0) catch code => P(0,code-23);p.y;}",42],
  ["record P(x,y);f(x)?={x==0=>fail 65;P(x,42);}main={p=f(1) catch code => P(0,code);p.y;}",42],
  ["record P(x,y);f(x)?={x==0=>fail 65;P(x,42);}g(n)?=P(1,f(n)?.y);main=g(0)?.x;",65],
  ["f(x)?={fail x;}main=f(42)?;",42],
  ["f(x)?={fail 42;}main=f(5)?;",42],
  ["f(x)?={fail 0;}main=f(5)?;",null],
  ["f(x)?=x;main=f(42);",null],
  ["f(x)?=x;bad()=f(42)?;main=bad();",null],
  ["f(x)=x;main=f(42)?;",null],
  ["f(x)=x;main=f(42) catch code => 0;",null],
  ["f(x)?=x;main=f(42) catch code => true;",null],
  ["main?=42;",null],
  ["main={fail 65;}",null],
  ["main=f(42)?;f(x)?=x;",null],
  ["f(x)? noalloc={x==0=>fail 65;x;}main noalloc=f(42)?;",42],
  ["record P(x,y);f(p:P)?=p;main=f(P(7,42))?.y;",42],
  ["list a;f(v:[u8])?={v.size==0=>fail 65;v[0];}main={a[]->42;f(a)?;}",42],
  ["f(x)?={x==0=>fail 5;f(x-1)?;}main=f(42)?;",5],
  ["f(x)?={x==0=>fail 5;f(x-1)?;}main=f(42) catch code => 42;",42],
  ["f(x)?={x==0=>fail 65;next x-1;}main=f(42)?;",65],
  ["f(x)? [i=0]={i>=x=>fail 42;next i+1;}main=f(42)?;",42],
  ["f(x)?={x==0=>fail 65;x;}main={x=f(0) catch e => f(e-23)?;x;}",42],
  ["f(x)?={x==0=>fail 65;x;}main={x=f(0) catch e => f(0) catch c => 42;x;}",42],
  ["f(x)?={x==42=>fail x;x;}main=7+f(42)?*2;",42],
  ["f(x)?={x==42=>fail 42;x;}main={a=1+f(42) catch e => e-1;a;}",42],
  ["f(x)?={x==0=>fail 42;x;}main=(f(0) catch e => e-21)*2;",42],
  ["f(x)?={x==0=>fail 42;x;}main={x=f(0) catch code => code;code=2;x+code-2;}",42],
  ["f(x)?={x==0=>fail 42;x;}main={x=f(0) catch code => code;code;}",null],
  ["f(x)?={x==0=>fail 42;x;}main={code=5;x=f(0) catch code => code;x;}",null],
  ["f(x)?={x==0=>fail 42;x;}main={x=f(0) catch => 42;x;}",null],
  ["f(x)?={x==0=>fail 42;x;}main={x=f(0) catch e 42;x;}",null],
  ["f(x)?={x==0=>fail 42;x;}main={x=f(0) catch e => 42;x;}",42],
  ["f(x)?={x==0=>fail 42;x;}main={do f(0)?;70;}",42],
  ["f(x)?={x==0=>fail 42;x;}main={do f(0);70;}",null],
  ["f(x)?={x==0=>fail 42;x;}main={f(0)?==41=>10;70;}",42],
  ["f(x)?={x==0=>fail 42;x;}main={true or f(0)?==41=>42;70;}",42],
  ["f(x)?={x==0=>fail 42;x;}main={false and f(0)?==41=>70;42;}",42],
  ["f(x)?={x==0=>fail 42;x;}main={s [i=5]={i==0=>0;next f(i-1)?;};s;}",42],
  ["f(x)?={x==0=>fail 42;x;}main={each i<4{do f(3-i)?;}70;}",42],
  ["f(x)?={x==0=>fail true;1;}main=f(0)?;",null],
  ["f(x)?={x==0=>fail 42; n={x>3=>fail 42;2;};x+n;}main=f(5)?;",42],
  ["f(x)?={x==0=>fail 42; n={x>3=>fail 42;2;};x+n;}main=f(2)?;",4],
  ["f(x)?={x==0=>stop 73;fail 42;}main=f(0) catch e => 1;",73],
  ["f(x)?={x==0=>fail 42;fail 73;}main=f(1) catch e => e;",73],
  ["module A{load(x)? noalloc={x==0=>fail 42;x;}}main noalloc=A.load(0)?;",42],
  ["record R(v);buffer b[1]:R;f(v:[R])?={v[0].v==0=>fail 42;v[0];}main=f(b)?.v;",42],
  ["record R(v);buffer b[1]:R;f(v:[R])?={v[0].v==0=>fail 42;v[0];}main={b[0]->R(7);r=f(b) catch e => R(e);r.v;}",7],
  ["record R(v);f(v)?={v==0=>fail 42;R(v);}main={r=f(0) catch e => 1;r.v;}",null],
  ["record R(v);f(v)?={v==0=>fail 42;R(v);}main={r=f(0) catch e => R(e);r.v;}",42],
  ["list values[1];f(x)?={values[]->x else fail 42;0;}main={do f(1)?;do f(2)?;0;}",42],
  ["list values[1];f(x)?={values[]->x else fail 42;0;}main={do f(1)?;do f(2) catch code => code;values[0];}",1],
  ["list values;f(x)?={values[]->x;0;}main noalloc=f(42)?;",null],
  ["snapshot old[1];buffer data[2];save()?={old->copy data else fail 42;0;}main noalloc=save()?;",42],
  ["list a;f(x)?={x==0=>fail 42;x;}main={a[]->f(1)?;a[0];}",1],
  ["list a;f(x)?={x==0=>fail 42;x;}main={a[]->f(0) catch code => code;a[0];}",42],
  ["list a;f(x)?={x==0=>fail 42;x;}main={a[]->f(0)?;a[0];}",42],
  ["list a;bad(x)?={a[]->x;fail x;}main={a[]->bad(1)?;0;}",null],
  ["list a;bad(x)?={a[]->x;fail x;}main={v=a;do bad(1) catch e => e;v.size;}",null],
  ["f(x)?=x;g(a,b)=a+b;main=g(f(20)?,f(22)?);",42],
  ["f(x)?={x==0=>fail 42;1;}g(a,b)=a+b;main=g(f(77)?,f(0)?);",42],
  ["f(x)?={x==0=>fail 42;1;}g(a,b)=a+b;main=g(f(0)?,f(3)?);",42],
  ["f(x)?={x==0=>fail 42;1;}g(a,b)=a+b;main=g(f(0) catch e => e-1,f(3)?);",42],
  ["fail(x)=x;main=fail(42);",42],
  ["catch(x)=x;main=catch(42);",42],
  ["f(x)?={x==0=>fail 42;x;}g(x)?={x==0=>fail f(0)?;x;}main=g(0)?;",42],
  ["f()?={fail 0xffff_ffff;}main=(f() catch e => e)+%43;",42],
  ["f(x)?={x==0=>fail 42;f(x-1)?;}main=f(7) catch again => again;",42],
  ["f(x)?={x==0=>fail 42;next x-1;}main=f(1000000) catch again => again;",42],
  ["f(x)?={x==0=>fail 42;x;}main={when f(2)?==2{do f(0)?;}70;}",42],
  ["f(x)?={x==0=>fail 42;x;}main={x:=0;x->f(1)?;x;}",null]
]

function wide(width,start) {
  const fields=Array.from({length:width},(_,i)=>"x"+i).join(",")
  const values=Array.from({length:width},(_,i)=>width-i+40).join(",")
  return "record R("+fields+"); get(n)?={n==0=>fail 42;R("+values+");} main=get("+start+")?.x"+(width-1)+";"
}

// The same caller propagates failures from a scalar, an object and
// a record. Both the number of live operands and the return width vary.
function propagation(width) {
  const names=Array.from({length:width},(_,i)=>"x"+i)
  const tail=names.slice(1).map((_,i)=>i+12)
  return "record R("+names+");"+
    "object Pair(a,b){move(n)?->{n==1=>fail 52;a->a+n;}sum()=a+b;}"+
    "record Triple(x,y,z);"+
    "one(n)?={n==0=>fail 51;2;}three(n)?={n==2=>fail 53;Triple(4,5,6);}"+
    "wrap(n)?={p=Pair(11,15);R(6+one(n)?+p.move(n)?.sum()+three(n)?.y"+
        (tail.length?","+tail:"")+");}"+
    "main=wrap(read)?.x0;"
}
const cleanupPath="trace(x)={write x;0;} check(x)?={x==0=>fail 61;x;}"+
  "task(n)?={do check(n)?;defer trace(12);do check(n-1)?;"+
  "defer trace(13);do check(n-2)?;42;}main=task(read)?;"

function oracle(input) {
  let status=0, cursor=1, output=[], size=0, calls=0
  const next=()=>input[cursor++]??256
  function take() {
    const n=next()
    if(n===256)throw 65
    if(n===0)throw 66
    return n
  }
  function pair() {return [take(),take()]}
  function scale([a,b]) {
    if(b===255)throw 67
    return [a,b*2]
  }
  function append() {
    if(size===2)throw 75
    scale(pair())
    return ++size
  }
  function fallback(code) {
    calls++
    return [code,next()]
  }
  try {
    switch(input[0]) {
      case 0: output=pair(); break
      case 1: {
        let p
        try {p=pair()}catch(code){p=fallback(code)}
        output=[...p,calls,next()]
        break
      }
      case 2: append();append();append();status=70;break
      case 3: {
        const p=pair()
        let result
        try {result=scale(p)}catch(code){result=fallback(code)}
        output=[...result,calls,next()]
        break
      }
      case 4: output=Buffer.from((32+take())+"\n");break
      case 5: status=take()%2?41:42;break
      case 6: {
        const n=next()
        if(n===11)status=78
        else output=n===0?fallback(67):[n,n+1]
        break
      }
      case 7:
        try {output=pair()}catch(code){output=[code,take()]}
        break
      case 8: {
        let n
        try {n=append()}catch(code){n=code}
        output=[n,size,next()]
        break
      }
      case 9: for(let i=0;i<9;i++)take(); break
      default: status=65
    }
  } catch(code) {status=code}
  return [status,Buffer.from(output),size,cursor]
}

// An identity catch keeps all 32 bits. Exercise the temporary at the
// end of a frame, a value live on just one edge, and a transformed
// fallback with an observable effect. Reusing a slot in a loop must
// not carry the answer from the previous iteration.
function identityCatches(checkStatus){
  const value=`value(n)?={
    n==0=>fail 67; n==1=>0; n==2=>0x80000000;
    n==3=>fail 0xffffffff; n==4=>fail n+70; n;
  }`
  const words=[67,0,0x80000000,0xffffffff,74,5]
  const samples=fn=>words.map((v,n)=>[n,...fn(v,n)])
  const caught="value(read) catch code => code"
  const full=v=>{
    const b=Buffer.alloc(4)
    b.writeUInt32LE(v>>>0)
    return [0,b]
  }
  for(const expr of [caught,"outer(read) catch code => code"]){
    const outer=expr===caught?"":"outer(n)?=value(n)?;"
    checkStatus("buffer data[4];"+value+outer+
      `main={data[0:le32]->${expr};write from data[0..4];0;}`,samples(full))
  }
  for(const op of ["==","!="]){
    const truth=v=>op==="=="?v===0:v!==0
    for(const locals of [0,2,7,10]){
      const prefix=Array.from({length:locals},(_,i)=>"v"+i+"="+i+";").join("")
      checkStatus(value+`main={${prefix} result=${caught};result${op}0=>41;42;}`,
                  samples(v=>[truth(v)?41:42]))
    }
    checkStatus(value+`main={result=${caught};result${op}0=>{write result&255;11;}12;}`,
                samples(v=>truth(v)?[11,[v&255]]:[12]))
  }
  checkStatus(value+`main={n=read;each i<3{
      result=value(n+i) catch code=>code;
      when result!=0{write result&255;}
    }0;}`,[[0,0,[67,0]],[1,0,[0,255]],[2,0,[0,255,74]],[3,0,[255,74,5]]])
  checkStatus(value+`note(n)={write 77;n^1;}
    main={result=value(read) catch code => note(code);result&255;}`,
    samples((v,n)=>[0,3,4].includes(n)?[(v^1)&255,[77]]:[v&255]))
  checkStatus(value+`main={n=read;result=7+% (value(n) catch code=>code);
      sum=result+% (value(n+1) catch code=>code);sum&255;}`,
    samples((v,n)=>[(7+v+(words[n+1]??6))&255]))
}

export async function verifyFailures({all,build,compile,execute,format,host,run,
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
  const widths=[1,2,4,16,63,64,100,125,126,127]
  for(const width of widths)for(const start of [0,1]) {
    const text=wide(width,start)
    for(const target of all) {
      const image=build(text,target,{release:true})
      format(target,image)
      assert.deepEqual(image,Buffer.from(compile(text,target,{release:true})))
      if(target==="wasm32")assert.equal(execute(image)[0],42-start)
    }
  }
  for(const target of all)for(const release of [false,true]) {
    const image=build(probe,target,{release})
    format(target,image)
    assert.deepEqual(image,Buffer.from(compile(probe,target,{release})))
    if(host===target && release && existsSync("bin/failures"))assert.deepEqual(image,read("bin/failures"))
  }

  let propagated=0
  for(const target of all)for(const release of [false,true]) {
    const checkStatus=(source,samples)=>{
      const bytes=Buffer.from(directCompile(source,target,{release}))
      assert.deepEqual(bytes,Buffer.from(seedCompile(source,target,{release})),target)
      const proc=target==="wasm32"?null:machine(target,bytes)
      for(const [n,expected,out=[]] of samples) {
        const input=Buffer.of(n)
        if(proc) {
          const result=proc(input)
          assert.equal(result.status,expected,target)
          assert.deepEqual(result.stdout,Buffer.from(out),target)
        } else assert.deepEqual(execute(bytes,input),[expected,Buffer.from(out)])
        propagated++
      }
    }
    for(const width of [1,2,5,32,33,64,125,127])
      checkStatus(propagation(width),[[0,51],[1,52],[2,53],[3,42]])
    identityCatches(checkStatus)
    checkStatus(cleanupPath,[[0,61],[1,61,[12]],[2,61,[13,12]],[3,42,[13,12]]])
  }
  if(process.argv.includes("--deep")) {
    // Branch to a failure return more than one MiB before the final call.
    // The short AArch64 CBNZ cannot reach that far.
    const distant="check(x)?={x==0=>fail 62;x;}main={do check(1)?;"+
      "do check(1)?;".repeat(90000)+"check(read)?;}";
    for(const release of [false,true]) {
      const bytes=Buffer.from(directCompile(distant,"linux-arm64",{release}))
      // Check the actual branch spans, not just the size of the ELF.
      // Both CBNZ and the expanded CBZ + B must target the same handler.
      const near = new Set(), far = new Set()
      for (let at=256; at+8<=bytes.length; at+=4) {
        const ins=bytes.readUInt32LE(at)
        if ((ins>>>24)===0x35 && (ins&0x800000)) near.add(at+((ins<<8)>>11))
        if ((ins>>>5)!==(0x34000040>>>5)) continue
        const jump=bytes.readUInt32LE(at+4)
        if ((jump>>>26)!==5) continue
        const dest=at+4+((jump<<6)>>4)
        if (at-dest>1048576) far.add(dest)
      }
      assert([...far].some(dest=>near.has(dest)), "expected status branches on both sides of 1 MiB")
      assert.deepEqual(bytes,build(distant,"linux-arm64",{release}))
      const runLarge=machine("linux-arm64",bytes)
      assert.equal(runLarge(Buffer.of(0)).status,62)
      assert.equal(runLarge(Buffer.of(42)).status,42)
      propagated+=2
    }
  }

  let streams=0,native=0,responses=0
  for(const release of [false,true]) {
    const zero=build("f(n)?={fail n;}main=f(0)?;","wasm32",{release})
    assert.throws(()=>execute(zero),WebAssembly.RuntimeError)
    let input,offset,output
    const app=new WebAssembly.Instance(new WebAssembly.Module(build(probe,"wasm32",{release})),
      {env:{read:()=>input[offset++]??256,write:x=>output.push(x&255)}})
    function invoke(request,code,bytes,consumed) {
      input=request
      offset=0
      output=[]
      assert.equal(app.exports.main(),code,request.join(","))
      assert.equal(offset,consumed,request.join(","))
      assert.deepEqual(Buffer.from(output),bytes,request.join(","))
    }
    function trial(request) {
      const [status,out,size,consumed]=oracle(request)
      invoke(request,status,out,consumed)
      invoke([99,42],0,Buffer.of(size,42),2)
      if(release && existsSync("bin/failures") && (streams%47===0 || request.length>5)) {
        const result=run("bin/failures",Buffer.from(request),status)
        assert.deepEqual(result.stdout,out)
        native++
      }
      streams++
    }
    const alphabet=[0,1,11,255]
    for(let i=0;i<=4;i++)for(let pattern=0;pattern<4**i;pattern++) {
      const data=Array.from({length:i},(_,n)=>alphabet[(pattern>>(2*n))&3])
      for(let mode=0;mode<=9;mode++)trial([mode,...data])
    }
    for(const input of [[2,1,2,3,4,5,6],[2,1,2,3,255],[2,1,2,3,0,5],
                        [9,1,2,3,4,5,6,7,8,9],[9,1,2,3,4,5,6,7,8,0]])trial(input)
  }

  const wasm=await WebAssembly.compile(selfWasm)
  for(const target of all) {
    const sessions=[await openSession(wasm,target)]
    if(nativeCompiler)sessions.push(openNativeSession(target))
    for(const session of sessions) {
      let text="record P(a,b);readPair(n)?={n==0=>fail 65;P(n,42);}get(n)?=readPair(n)?.b;main=get(1)?;"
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
        await replace("get(1)","get(0)",65)
        await replace("65","73",73)
        await assert.rejects(replace("get(n)?","get(n)"),/declare the caller/)
        check(await session.repeat(),73)
        await replace("get(0)?","get(0) catch code => code-31",42)
        await replace("a,b","b,a",42)
        await replace("get(0)","get(3)",3)
        await replace("?.b","?.a",42)
        await assert.rejects(replace("get(3) catch code => code-31","get(3)"),/handle this call/)
        check(await session.repeat(),42)
        await replace("get(3) catch code => code-31","get(0)?",73)
        await assert.rejects(replace("73","0"),/nonzero/)
        check(await session.repeat(),73)
      } finally {await session.close()}
    }
  }
  console.log("ok ",cases.length,"failure programs,",widths.length,"result widths,",propagated,"propagation checks,",streams,
              "short-circuit and recovery streams,",native,"native runs,",responses,"incremental comparisons")
}
