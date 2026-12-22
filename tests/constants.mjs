import { strict as assert } from "node:assert"
import { readFileSync as read, existsSync } from "node:fs"
import { openNativeSession } from "../tools/native-session.mjs"
import { openSession } from "../web/session.mjs"

const cases=[
  ["size=42;main=size;",42],
  ["module A{part=7;total=6*part;f()=total;}main=A.f();",42],
  ["A=2;B=A+4;C=A*B;buffer xs[C+30];main=xs.size;",42],
  ["A=2;B=false and 1/0==0;ok=!B or 0%0==5;main={ok=>42;0;}",42],
  ["A=0xFFFF_FFFF;B=A>>30;C=(1<<B)-2;main=C*7;",42],
  ["n=6;rule m(x)=x*n;main={fit m(?k)==252=>k;0;}",42],
  ["module M{unit=6;}main={fit M.unit*?k==252=>k;0;}",42],
  ["n=2;list xs[n*21];main=xs.limit;",42],
  ["size=1;data=42;main={v:=0;v->v+data;v;}",42],
  ["n=6;module M{n=7;f()=n;}main=n*M.f();",42],
  ["n=1;main={n=2;n;}",null],
  ["n=read;main=n;",null],
  ["get()=1;n=get();main=n;",null],
  ["n=42;main=n();",null],
  ["n=1/0;main=42;",null],
  ["n=1%0;main=n;",null],
  ["z=2 and 4;main=z;",null],
  ["x=true;main=x;",null],
  ["value=3*9+15;main=value;",42],
  ["k=(1+2)*(3+4);main=k*2;",42],
  ["k=(4294967295+%8)*6;main=k;",42],
  ["v=((0-%1)>>28)+27;main=v;",42],
  ["v=le\"*\" & 255;main=v;",42],
  ["v=be\"AB*\" & 255;main=v;",42],
  ["v=1 << 37 | 10;main=v;",42],
  ["v=0xff>>2 & 0b101010;main=v;",42],
  ["v=(5==5)==(!false and 2>=1 or false);main={v=>42;0;}",42],
  ["v=(5<6 or 1/0==1) and false or (3%2)!=0;main={v=>42;0;}",42],
  ["v=(false and 1/0==0) or (false and 1%0==0);main={!v=>42;0;}",42],
  ["v=false and (true or 1/0==0) and (1/0==0);main={!v=>42;0;}",42],
  ["v=true or (false and (1/0==0)) or 1/0==0;main={v=>42;0;}",42],
  ["v=true or false and false;main={v=>42;0;}",42],
  ["v=true and false!=true;main={v=>42;0;}",42],
  ["v=true or false;record R(ok:bool);main={R(v).ok=>42;0;}",42],
  ["module A{v=2;} module B{v=A.v+40;go()=v;}main=B.go();",42],
  ["module A{v=2;} module B{v=A.v+40;}main=B.v;",42],
  ["module A{v=20;} n=A // note\n . v*2;main=n+A.v/10;",42],
  ["module M[T]{answer=42;get()=answer;}use M[u8] as U;use M[bool] as V;main=U.get()+V.answer-42;",42],
  ["module M{n=6;rule times(x)=n*x;}main={fit M.times(?a)==252=>a;0;}",42],
  ["n=6;module M{rule times(x)=n*x;}main={fit M.times(?a)==252=>a;0;}",42],
  ["module M{n=6;}rule times(x)=M.n*x;main={fit times(?a)==252=>a;0;}",42],
  ["n=6;main={a:=3;b:=4;keep (a->2)*n+(b->?) else 0;b+32;}",42],
  ["cap=32;list xs[cap+10]:bool;main=xs.limit;",42],
  ["module M{cap=21;}snapshot old[M.cap*2];main=old.limit;",42],
  ["n=21;buffer x[2*n]:u32;main=x.size;",42],
  ["n=6;record R(x,y);buffer a[n*7]:R;main=a.size;",42],
  ["keepCount=0;main [i=keepCount]={i==42=>i;next i+1;}",42],
  ["answer=42;f(n)=n+answer;main=f(0);",42],
  ["choice=true;f(v:bool)={v=>42;0;}main=f(choice);",42],
  ["e=42;f()?={fail e;}main=f()?;",42],
  ["n=42;main={a:=0;a->n;a;}",42],
  ["n=42;main={sum:=0;each i in 0..n {sum->sum+1;}sum;}",42],
  ["f()=42;n=0;main=f()+n;",42],
  ["n=0;module M{n=42;}main=M.n;",42],
  ["x=true;x=false;main=0;",null],
  ["x=x;main=x;",null],
  ["x=y;y=42;main=x;",null],
  ["x=1;main={x->42;x;}",null],
  ["x=1;main={x:=42;x;}",null],
  ["x=1;f(x)=x;main=f(42);",null],
  ["x=2;main={defer x();0;}",null],
  ["x=2;rule k(x)=x+1;main=0;",null],
  ["x=true;buffer a[x];main=0;",null],
  ["x=false;rule k(a)=a+x;main=0;",null],
  ["n=1;buffer a[n-1];main=0;",null],
  ["list a[1-1];main=0;",null],
  ["snapshot a[0];main=0;",null],
  ["buffer a[1/0];main=0;",null],
  ["buffer a[read];main=0;",null],
  ["buffer a[-1];main=0;",null],
  ["x=false and 1;main=0;",null],
  ["x=true or read==1;main=0;",null],
  ["x=true or missing==1;main=0;",null],
  ["x=1 or true;main=0;",null],
  ["x=1 and 1;main=0;",null],
  ["x=1==false;main=0;",null],
  ["x=true<false;main=0;",null],
  ["x=2+true;main=0;",null],
  ["x=!!1;main=0;",null],
  ["x=-false;main=0;",null],
  ["x=false or 1%0==1;main=0;",null],
  ["x=true and 1/0==0;main=0;",null],
  ["x=1;f()=2;x()=3;main=x;",null],
  ["x()=1;x=2;main=x;",null],
  ["module M{a=1;a=2;}main=0;",null],
  ["x={42;};main=x;",null],
  ["x=42\nmain=x;",null],
  ["x=42;main=x;y=1",null],
  ["x=read;main=0;",null],
  ["x=true;x=2;main=0;",null],
  ["buffer data[2];x=data[0];main=x;",null],
  ["x=42;module M{v=x();}main=0;",null],
  ["x=1;v=x();main=0;",null],
  ["x=1;v=x.foo;main=0;",null],
  ["x=1;v=y.unknown;main=0;",null],
  ["v=main;main=0;",null],
  ["n=1;list q[n/0];main=42;",null],
  ["n=1;main={fit (n->2)+?x==44=>x;0;}",null],
  ["n=1;main={keep (n->2)+(v->?) else 1;0;}",null]
]
for(const n of [127,128])cases.push(["o="+"(".repeat(n)+"42"+")".repeat(n)+";main=o;",n===127?42:null])

// Exercise the operator table with signed JS bitwise results converted
// back to u32. One reference is computed in JS and another at runtime.
function expressions() {
  let seed=0x25122325
  function value() {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    return seed
  }
  const ops={
    "+%":(a,b)=>a+b, "-%":(a,b)=>a-b, "*%":Math.imul,
    "/":(a,b)=>Math.floor(a/b), "%":(a,b)=>a%b, "<<":(a,b)=>a<<b, ">>":(a,b)=>a>>>b,
    "&":(a,b)=>a&b, "|":(a,b)=>a|b, "^":(a,b)=>a^b,
    "==":(a,b)=>a===b, "!=":(a,b)=>a!==b, "<":(a,b)=>a<b,
    ">":(a,b)=>a>b, ">=":(a,b)=>a>=b, "<=":(a,b)=>a<=b
  }
  const tests=[]
  for(const [op,f] of Object.entries(ops)) {
    for(let i=0;i<64;i++) {
      const a=[0,1,0xffffffff,0x80000000,0x7fffffff][i]??value()
      let b=[32,31,1,0xffffffff,0x7fffffff,0,64][i]??value()
      if(b===0 && (op==="/" || op==="%"))b=1
      const expected=f(a,b), result=typeof expected==="boolean"?expected:expected>>>0
      const name="k"+tests.length
      const exp="("+a+op+b+")"
      const call="runtime"+Object.keys(ops).indexOf(op)
      const fn=i===0 ? call+"(x,y)=x"+op+"y;" : ""
      tests.push([name+"="+exp+";",name+"!="+result+"=>1;"+name+"!="+exp+
        "=>2;"+name+"!="+call+"("+a+","+b+")=>3;",fn])
    }
  }
  return tests
}

export async function verifyConstants({all,build,compile,execute,format,host,run,source,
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
  const tests=expressions()
  const probe=source("window")
  const literal=probe.slice(probe.indexOf("buffer ring"))
    .replaceAll(/\bwidth\b/g,"8").replaceAll(/\bshift\b/g,"3").replaceAll(/\bmask\b/g,"7")
  for(const release of [false,true]) {
    for(let i=0;i<tests.length;i+=128) {
      const group=tests.slice(i,i+128)
      const code=group.map(pair=>pair[0]).join("")+group.map(pair=>pair[2]).join("")+
        "main={"+group.map(pair=>pair[1]).join("")+"0;}"
      const bytes=build(code,"wasm32",{release})
      assert.deepEqual(bytes,Buffer.from(compile(code,"wasm32",{release})))
      assert.equal(execute(bytes)[0],0)
    }
    for(const target of all) {
      const bytes=build(probe,target,{release})
      format(target,bytes)
      assert.deepEqual(bytes,Buffer.from(compile(probe,target,{release})))
      assert.deepEqual(bytes,build(literal,target,{release}))
      if(target===host && release && existsSync("bin/window"))assert.deepEqual(bytes,read("bin/window"))
    }
  }
  let streams=0,native=0,responses=0
  for(const release of [false,true])for(const shift of [0,1,2,3,4,7,8,10]) {
    const width=2**shift
    const code=probe.replace("shift = 3;","shift = "+shift+";")
    const image=build(code,"wasm32",{release})
    let input,output,pos
    const app=new WebAssembly.Instance(new WebAssembly.Module(image),{env:{
      read:()=>input[pos++]??256,write:y=>output.push(y&255)
    }})
    for(const n of [0,1,width-1,width,width+1,width*2-1,width*2,width*4+3,2000]) {
      for(const seed of [0,1,2,3,4]) {
        input=Buffer.from(Array.from({length:n},(_,i)=>[0,255,i&1?255:0,i,(i*199+3)**2][seed]))
        output=[]
        pos=0
        const want=Buffer.alloc(Math.max(0,n-width+1))
        for(let i=0;i<want.length;i++) {
          let sum=0
          for(let j=0;j<width;j++)sum+=input[i+j]
          want[i]=sum/width
        }
        assert.equal(app.exports.main(),0)
        assert.deepEqual(Buffer.from(output),want)
        if(release && shift===3 && existsSync("bin/window")) {
          assert.deepEqual(run("bin/window",input,0).stdout,want)
          native++
        }
        streams++
      }
    }
  }
  const wasm=await WebAssembly.compile(selfWasm)
  for(const target of all) {
    const sessions=[await openSession(wasm,target)]
    if(nativeCompiler)sessions.push(openNativeSession(target))
    for(const session of sessions) {
      let text="module C{block=6;enabled=true;}n=C.block*7;buffer a[n];readN()={C.enabled=>a.size;0;}main=readN();"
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
        await replace("6","5",35)
        await replace("true","false",0)
        await replace("5","12",0)
        await replace("false","true",84)
        await assert.rejects(replace("12","read"),/compile-time/)
        check(await session.repeat(),84)
        await assert.rejects(replace("12","1/0"),/zero divisor/)
        check(await session.repeat(),84)
        await assert.rejects(replace("7","true"),/type mismatch/)
        check(await session.repeat(),84)
        await replace("a.size","C.block",12)
        await replace("readN();","n+readN();",96)
        await replace("12","2",16)
        await replace("n+readN()","readN()+2",4)
        await replace("C.block*7","C.block*(1<<2)",4)
        await replace("=>C.block","=>a.size",10)
        await replace("2;enabled","3;enabled",14)
      } finally {await session.close()}
    }
  }
  console.log("ok ",cases.length,"constant programs,",tests.length,"operator comparisons,",
              streams,"window streams,",native,"native runs,",responses,"incremental comparisons")
}
