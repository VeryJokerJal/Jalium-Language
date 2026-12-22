import { strict as assert } from "node:assert"
import { readFileSync as read, existsSync } from "node:fs"
import { openNativeSession } from "../tools/native-session.mjs"
import { openSession } from "../web/session.mjs"

const probe=read("tests/bools.jal","utf8")
const cases=[
  ["not(v:bool)=!v;main={not(false)=>42;0;}",42],
  ["yes(v:bool)=v;main={yes(3)=>42;0;}",null],
  ["f(v:bool)={v=>42;next true;}main=f(false);",42],
  ["main [ok=false]={ok=>42;next true;}",42],
  ["main={k [active=true]={active=>next false;42;};k;}",42],
  ["record Pair(ok:bool,n);main={p=Pair(true,42);p.ok=>p.n;0;}",42],
  ["record Pair(n:u32,ok:bool);main={p:=Pair(42,false);p.ok->!p.ok;p.ok=>p.n;0;}",42],
  ["record Pair(n,ok:bool);f(p:Pair)=p.ok;main={f(Pair(0,true))=>42;0;}",42],
  ["record Pair(n,ok:bool);f(n)=Pair(n,n==42);main={f(42).ok=>42;0;}",42],
  ["record Pair(n,ok:bool);main={Pair(42,true).ok=>42;0;}",42],
  ["record Pair(n,ok:bool);main={x=Pair(1,1);42;}",null],
  ["buffer x[2]:bool;main={x[1]->true;x[1]=>42;0;}",42],
  ["list x:bool;main={x[]->true;x[0]=>42;0;}",42],
  ["list x:bool;main={x[]->1;0;}",null],
  ["list x:bool;main={x[]->true;each v in x{v=>42;}0;}",42],
  ["buffer x[2]:bool;set(edit v:[bool])={v[1]->true;v[1];}main={set(edit x)=>42;0;}",42],
  ["record R(n,ok:bool);buffer x[2]:R;main={x[1].ok->true;x[1].ok=>42;0;}",42],
  ["record R(n,ok:bool);buffer x[2]:R;get(v:[R])=v[1].ok;main={x[1]->R(1,true);get(x)=>42;0;}",42],
  ["record R(n,ok:bool);buffer x[2]:R;set(edit v:[R])={v[1].ok->true;v[1].ok;}main={set(edit x)=>42;0;}",42],
  ["record R(n,ok:bool);buffer x[2]:R;main={x[1].ok->1;42;}",null],
  ["record R(n,ok:bool);buffer x[2]:R;main={x[1].ok->true;x[1].ok+42;}",null],
  ["record R(n,ok:bool);buffer x[2]:R;main={x[1]->R(42,true);each p in x{p.ok=>p.n;}0;}",42],
  ["module M[T]{record R(value:T);wrap(v:T)=R(v);}use M[bool] as A;main={A.wrap(true).value=>42;0;}",42],
  ["module M[T]{f(x:T)=x;}use M[bool] as B;main={B.f(true)=>42;0;}",42],
  ["buffer a[3]:bool;module M[T]{get(x:[T])=x[2];}use M[bool] as B;main={a[2]->true;B.get(a)=>42;0;}",42],
  ["record R(n,ok:bool);main={v:=R(0,false);v.ok->true;v.ok;}",null],
  ["buffer a[3]:bool;buffer b[3];main={copy a into b;42;}",null],
  ["buffer a[3]:bool;main={do read into a[0..2];42;}",null],
  ["buffer a[4]:bool;main=a[0:le32];",null],
  ["buffer a[3]:bool;buffer b[3]:bool;main={a[2]->true;copy a into b;b[2]=>42;0;}",42],
  ["f(ready:bool,n)={ready=>n;0;}main=f(true,42);",42],
  ["f(x:bool,y:bool)=x!=y;main={f(true,false)=>42;0;}",42],
  ["f(x:bool,y:bool)=x!=y;main={f(true,1)=>42;0;}",null],
  ["main=f(1);f(x:bool)={x=>42;0;}",null],
  ["main=f(true);f(x:bool)={x=>42;0;}",null],
  ["ok(n)?={n==0=>fail 66;true;}f(ready:bool)={ready=>42;0;}main=f(ok(1)?);",42],
  ["ok(n)?={n==0=>fail 66;true;}f(ready:bool)={ready=>42;0;}main=f(ok(0) catch e => e==66);",42],
  ["ok(n)?={n==0=>fail 66;true;}f(ready:bool)={ready=>42;0;}main=f(ok(0) catch e => e);",null],
  ["f(v:bool,n)={v and n==42=>42;next !v,n+1;}main=f(true,0);",42],
  ["main [x=false,y=1]={x=>42;next true,y+1;}",42],
  ["main [x=false,y=1]={x=>42;next 1,y+1;}",null],
  ["main [x=false]={x=>42;next 0;}",null],
  ["main={flag [x=true]={x=>next false;!x;};flag=>42;0;}",42],
  ["main={x:=true;y:=false;x->y,y->x;!x and y=>42;0;}",42],
  ["record R(x:bool,y:bool);main={p:=R(true,false);p.x->!p.x;!p.x and !p.y=>42;0;}",42],
  ["record R(x:bool);main={p:=R(true);p.x->42;0;}",null],
  ["record R(x:bool);main={p=R(true);p.x->false;0;}",null],
  ["record R(x:bool);main={p:=R(true);p->R(0);0;}",null],
  ["record R(x:bool);main={p=R(true);p.x+1;}",null],
  ["record R(x:bool);main={p=R(true);print p.x;0;}",null],
  ["record R(x:bool);main=R(true).x;",null],
  ["record R(x:bool);main={R(true).x=>42;0;}",42],
  ["record R(x:bool);main={R(false).x==false=>42;0;}",42],
  ["record R(x:bool);f(a:R)=a.x;main={f(R(true))=>42;0;}",42],
  ["record R(x:bool);f(a:R)={a.x=>42;next R(true);}main=f(R(false));",42],
  ["record R(x:bool,y:bool);f(a:R,b:bool)={a.y and b=>42;next R(false,true),true;}main=f(R(true,false),false);",42],
  ["record R(x:bool,y);main={p:=R(false,42);p->R(true,p.y);p.x=>p.y;0;}",42],
  ["record R(x:bool,y);f()=R(true,42);main={f().x=>f().y;0;}",42],
  ["record R(x:bool,y);f()?=R(true,42);main={f()?.x=>f()?.y;0;}",42],
  ["record R(x:bool,y);f()?={false=>fail 4;R(true,42);}main={f()?.x=>f()?.y;0;}",42],
  ["record R(x:bool,y);f()?={true=>fail 4;R(true,42);}main={p=f() catch e => R(e==4,42);p.x=>p.y;0;}",42],
  ["record A(x);record B(f:A);main=42;",null],
  ["record R(x:u8);main=42;",null],
  ["record R(x:bool,x);main=42;",null],
  ["record R(x:bool,y);main={p=R(1,true);0;}",null],
  ["record R(x:bool,y);main={p=R(true);0;}",null],
  ["record R(x:bool,y);main={p=R(true,42,3);0;}",null],
  ["record R(x:bool,y);main={p=R(true,42);p.x==1=>42;0;}",null],
  ["record R(x:bool,y);main={p=R(true,42);p.x<true=>42;0;}",null],
  ["record R(x:bool);list xs[2]:R;snapshot old[2]:R;main={xs[]->R(true);old->copy xs;xs[0].x->false;old[0].x and !xs[0].x=>42;0;}",42],
  ["record R(x:bool);list xs[2]:R;main={xs[]->R(true);xs[0].x->!xs[0].x;!xs[0].x=>42;0;}",42],
  ["record R(x:bool);list xs[2]:R;main={xs[]->R(true);xs[0].x->2;0;}",null],
  ["record R(x:bool);buffer xs[2]:R;main={xs[0].x->true;xs[0].x+1;}",null],
  ["buffer a[3]:bool;main={a[1]->true;v=a;v[1]=>42;0;}",42],
  ["buffer a[3]:bool;main={a[1]->true;v=a;a[1]->false;v[1]=>42;0;}",null],
  ["buffer a[3]:bool;main={a[1]->true;v=a;v[1]->false;0;}",null],
  ["buffer a[3]:bool;main={a[1]->true;v=a[1..3];v[0]=>42;0;}",42],
  ["buffer a[3]:bool;main={a[1]->true;a[0]->!a[1];a[1] and !a[0]=>42;0;}",42],
  ["buffer a[3]:bool;main={a[1]->1;0;}",null],
  ["buffer a[3]:bool;main={print a[1];0;}",null],
  ["buffer a[3]:bool;main={write from a[0..2];0;}",null],
  ["buffer a[3]:bool;f(v:[u8])=v[0];main=f(a);",null],
  ["buffer a[3];f(v:[bool])=v[0];main={f(a)=>42;0;}",null],
  ["buffer a[3]:bool;f(edit v:[bool])={copy v[0..2] into v[1];v[2];}main={a[1]->true;f(edit a)=>42;0;}",42],
  ["buffer a[3]:bool;f(edit v:[bool])={v[1]->42;0;}main=f(edit a);",null],
  ["buffer a[3]:bool;buffer b[3];main={copy b into a;0;}",null],
  ["list xs:bool;main={xs[]->false;xs[]->true;xs[1]=>42;0;}",42],
  ["list xs:bool;main noalloc={xs[]->false;0;}",null],
  ["list xs[4]:bool;snapshot saved[4]:bool;main noalloc={xs[]->true;saved->copy xs;xs.size->0;saved[0]=>42;0;}",42],
  ["list xs[4];snapshot saved[4]:bool;main={saved->copy xs;42;}",null],
  ["list xs[4]:bool;f(x:[bool],found:bool)={x.size==0=>found;next x[1..x.size],found or x[0];}main={xs[]->false;xs[]->true;f(xs,false)=>42;0;}",42],
  ["module M[T]{identity(v:T)=v;}use M[bool] as B;main={B.identity(1)=>42;0;}",null],
  ["module M[T]{record R(x:T);make(a:T)=R(a);}use M[u32] as A;use M[bool] as B;main={B.make(true).x=>A.make(42).x;0;}",42],
  ["module M[T]{record R(x:T);make(a:T)=R(a);}record P(v);use M[P] as A;main=42;",null],
  ["record R(x:bool);buffer xs[2]:R;module M[T]{readFlag(data:[T])=data[1].x;}use M[R] as A;main={xs[1]->R(true);A.readFlag(xs)=>42;0;}",42],
  ["module A[bool]{}use A[u32] as B;main=0;",null]
]

for(const n of [1,2,3,16,32,63,64,95,126,127])for(const scalar of [false,true]) {
  const fields=Array.from({length:n},(_,i)=>"f"+i+":bool").join(",")
  const values=Array.from({length:n},(_,i)=>String(i===n-1)).join(",")
  const signature=scalar?fields:"row:R"
  const last=(scalar?"":"row.")+"f"+(n-1)
  const decl=scalar?"":"record R("+fields+");"
  const input=scalar?values:"R("+values+")"
  cases.push([decl+"test("+signature+")="+last+";main={test("+input+")=>42;0;}",42])
}

function oracle(data) {
  if(data.length>260)return [75,Buffer.alloc(0)]
  const out=[data.length?81:0]
  for(let i=0;i<data.length;++i) {
    const original=(data[i]!==0)!==Boolean(i&1)
    const enabled=original!==(i%3===0)
    out.push(i&255,Number(enabled),Number(i%3!==0),Number(original))
  }
  out.push(data.length?82:0)
  return [0,Buffer.from(out)]
}

export async function verifyBools({all,build,compile,execute,format,host,run,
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
  for(const target of all)for(const release of [false,true]) {
    const image=build(probe,target,{release})
    format(target,image)
    assert.deepEqual(image,Buffer.from(compile(probe,target,{release})))
    if(target===host && release && existsSync("bin/bools"))assert.deepEqual(image,read("bin/bools"))
  }
  let streams=0,native=0,responses=0
  for(const release of [false,true]) {
    const image=build(probe,"wasm32",{release})
    function trial(data) {
      const expected=oracle(data)
      assert.deepEqual(execute(image,data),expected)
      if(release && existsSync("bin/bools") && (streams%23===0 || data.length>250)) {
        assert.deepEqual(run("bin/bools",Buffer.from(data),expected[0]).stdout,expected[1])
        native++
      }
      streams++
    }
    for(let n=0;n<=9;n++)for(let mask=0;mask<2**n;mask++) {
      trial(Array.from({length:n},(_,i)=>mask>>i&1?((i*79)%255)+1:0))
    }
    for(const n of [15,16,17,31,32,33,95,126,127,128,129,254,255,256,257,259,260,261,400])
      for(const seed of [0,1,2,3])trial(Array.from({length:n},(_,i)=>seed===0?0:seed===1?255:i%(seed+1)===0?0:i&255))
  }

  const wasm=await WebAssembly.compile(selfWasm)
  for(const target of all) {
    const sessions=[await openSession(wasm,target)]
    if(nativeCompiler)sessions.push(openNativeSession(target))
    for(const session of sessions) {
      let text="record Flags(ok:bool,done:bool,cost:u32);make()=Flags(true,false,41);get()=make().ok;test()={get()=>make().cost+1;0;}main=test();"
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
        await replace("ok:bool,done:bool","done:bool,ok:bool",0)
        await replace("make().ok","make().done",42)
        await replace("cost:u32","cost",42)
        await assert.rejects(replace("done:bool","done:u32"),/type mismatch/)
        check(await session.repeat(),42)
        await replace("false","true",42)
        await replace("41","13",14)
        await assert.rejects(replace("true,true","1,true"),/type mismatch/)
        check(await session.repeat(),14)
        await replace("cost","cost:u32",14)
        await replace("true,true","false,true",0)
        await replace("make().done","make().ok",14)
        await assert.rejects(replace("cost:u32","cost:bool"),/type mismatch/)
        check(await session.repeat(),14)
        text="record A(v:bool);buffer items[1]:A;get()=items[0].v;main={get()=>0;42;}"
        check(await session.compile(text),42)
        await assert.rejects(replace("v:bool","v:u32"),/type mismatch/)
        check(await session.repeat(),42)
        await replace("get()=>0","!get()=>1",1)
      } finally {await session.close()}
    }
  }
  console.log("ok ",cases.length,"boolean programs,",streams,"boolean streams,",native,
              "native runs,",responses,"incremental comparisons")
}
