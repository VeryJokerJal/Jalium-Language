import { strict as assert } from "node:assert"
import { readFileSync as read, existsSync } from "node:fs"
import { openNativeSession } from "../tools/native-session.mjs"
import { openSession } from "../web/session.mjs"

const cases=[
  ["module A[T]{get(x:T)=x;}main=42;",null],
  ["module A[T]{}module B[U]{}use B[u8] as BA;use B[u32] as BB;main=42;",null],
  ["module A[T]{}module B[U]{}use B[u8] as BA;use A[u32] as AA;main=42;",42],
  ["module A[T]{get(x:T)=x;}use A[u32] as B;main=B.get(42);",42],
  ["record R(a,b);module A[T]{get(x:T)=x;}use A[R] as B;main=B.get(R(0,42)).b;",42],
  ["record R(a,b);module A[T]{get(x,y)=T(x,y);}use A[R] as B;main=B.get(0,42).b;",42],
  ["buffer d[2];module A[T]{rev(edit x:[T])={x[0]->x[1];0;}}use A[u8] as B;main={d[1]->42;do B.rev(edit d);d[0];}",42],
  ["record R(a,b);buffer d[2]:R;module A[T]{rev(edit x:[T])={x[0]->x[1];0;}}use A[R] as B;main={d[1]->R(42,0);do B.rev(edit d);d[0].a;}",42],
  ["module A[T,U]{get(x:T,y:U)=x;}use A[u32,u8] as B;main=B.get(42,5);",42],
  ["module A[T]{get(x:T)=x;}use A[] as B;main=42;",null],
  ["module A[T]{get(x:T)=x;}use A[u32,u32] as B;main=42;",null],
  ["module A[T]{get(x:T)=x;}main=A.get(42);",null],
  ["module A[T]{get(x:T)=x;}use A[u8] as B;use A[u32] as C;main=B.get(1)+C.get(41);",42],
  ["module M[T] { byteLength(a:[T])=a.size; }buffer data[42];use M[u8] as Bytes;main=Bytes.byteLength(data);",42],
  ["module M[T] { byteLength(a:[T])=a.size; }buffer data[42];use M[u32] as Bytes;main=Bytes.byteLength(data);",null],
  ["module M[T]{id(x:T)=x;}use M[u8] as A;use M[u32] as B;main=A.id(300)-B.id(258);",42],
  ["module G { record R(a,b); }module M[T]{id(x:T)=x;}use M[G.R] as A;main=A.id(G.R(1,42)).b;",42],
  ["module G { record R(a,b); }module M[T]{id(x:T)=x.b;}use M[G.R] as A;main=A.id(G.R(1,42));",42],
  ["module G { record R(a,b); }module M[T]{id(x:T)=x.b;}use M[u32] as A;main=42;",null],
  ["module M[T]{f(a:T)={0==a=>42;next a-1;}}use M[u32] as A;main=A.f(100);",42],
  ["module M[T]{f(a:T)=a;g(a:T)=f(a);}use M[u32] as A;use M[u32] as B;main=A.g(41)+B.g(1);",42],
  ["module M[T]{f(a:T)=a;g(a:T)=f(a);}use M[u32] as A;main=M.f(42);",null],
  ["module M[T]{f(a:T)=a;g(a:T)=f(a);}use M[u32] as A;main=A.h(42);",null],
  ["module M[T]{f(a:T)=a;}use M[u32] as A;f(a)=a;main=A.f(f(42));",42],
  ["module M[T]{f(a:T)=a;}use M[u32] as A;main={T=41;A.f(T+1);}",42],
  ["module M[T]{f(a:T)={T=42;T;}}use M[u32] as A;main=42;",null],
  ["module M[T]{f(a:T)=a;}use M[u32] as T;main=T.f(42);",null],
  ["module M[T]{f(a:T)=a;}use M[u32] as A;use M[u32] as A;main=42;",null],
  ["module M[T]{f(a:T)=a;}use M[u32] as A;module A{}main=42;",null],
  ["module M[T]{f(a:T)=a;}use M[u32] as A;use A[u32] as B;main=42;",null],
  ["module M[T]{f(a:T)=a;}use M as A;main=42;",null],
  ["module M[T]{f(a:T)=a;}use M[u8] as A main=42;",null],
  ["module M[T]{f(a:T)=a;}use M[u8] as A;;main=42;",null],
  ["module M[T]{f(a:T)=a;}use M[Missing] as A;main=42;",null],
  ["module M[T]{f(a:T)=a;}use M[[u8]] as A;main=42;",null],
  ["module M[T]{f(a:T)=a;}use M[42] as A;main=42;",null],
  ["module M[T,U]{f(a:T)=a;}use M[u8] as A;main=42;",null],
  ["module M[T,U]{f(a:T)=a;}use M[u8,] as A;main=42;",null],
  ["module M[T,T]{f(a:T)=a;}use M[u8,u8] as A;main=42;",null],
  ["module M[U,T,U]{f(a:T)=a;}use M[u8,u8,u8] as A;main=42;",null],
  ["module M[]{f(a:T)=a;}main=42;",null],
  ["module M[u32]{f(a:u32)=a;}main=42;",null],
  ["module M[u8]{f(a:u8)=a;}main=42;",null],
  ["module M[T]{f(a:T)=a;}module M[U]{}main=42;",null],
  ["module M[T]{f(a:T)=a;}module M{}main=42;",null],
  ["module M{}use M[u8] as A;main=42;",null],
  ["use Unknown[u32] as A;main=42;",null],
  ["module M[T]{f(a:T)=a;}main=A.f(42);use M[u32] as A;",42],
  ["module M[T]{f(a:T)?={a==0=>fail 42;a;}}use M[u32] as A;main=A.f(0)?;",42],
  ["record P(a,b);module M[T]{head(a:[T])? noalloc={a.size==0=>fail 42;a[0];}}list xs[1]:P;use M[P] as A;main noalloc=A.head(xs)?.a;",42],
  ["record P(a,b);module M[T]{head(a:[T])? noalloc={a.size==0=>fail 42;a[0];}}list xs[1]:P;use M[P] as A;main noalloc={xs[]->P(1,42);A.head(xs)?.b;}",42],
  ["record P(a,b);module M[T]{head(a:[T])? noalloc={a.size==0=>fail 42;a[0];}}list xs[1]:P;use M[P] as A;main=A.head(xs).a;",null],
  ["record P(a,b);record Q(a,b);module Convert[T,U]{convert(x:T)=U(x.b,x.a);}use Convert[P,Q] as F;main=F.convert(P(42,0)).b;",42],
  ["record P(a,b);record Q(a,b);module Convert[T,U]{convert(x:T)=U(x.b,x.a);}use Convert[P,Q] as F;main=F.convert(Q(42,0)).b;",null],
  ["module M[T]{f(a:T)={print \"quote \\\" brace } {\";a;}}use M[u8] as A;main=A.f(42);",42],
  ["module M[T]{f(a:T)={print \"//} {🌲\";a;}};use M[u8] as A;main=A.f(42);",42],
  ["module M[T]{f(a:T)={do '}';do le\"}{\";do '\\'';a;}}//}\nuse M[u8] as A;main=A.f(42);",42],
  ["module M[T]{// }\nf(a:T)={//{\na;}\n}\nuse M[u8] as A;main=A.f(42);",42],
  ["module M[T]{f(a:T)={do '\\q';a;}}use M[u8] as A;main=A.f(42);",null],
  ["module M[T]{f(a:T)={print \"\\q\";a;}}use M[u8] as A;main=A.f(42);",null],
  ["module M[T]{f(a:T)={print \"abc;a;}}use M[u8] as A;main=A.f(42);",null],
  ["module M[T] f(a:T)=a;main=42;",null],
  ["module M[T]{f(a:T)=a;main=42;",null],
  ["module M[T]{module Nested{}}use M[u8] as A;main=42;",null],
  ["module M[T]{main=42;}use M[u8] as A;main=42;",null],
  ["module M[T]{buffer a[3]:T;}use M[u8] as A;main=42;",null],
  ["module M[T]{f(a:T)=a;}main=M;",null],
  ["module M[T]{f(a:T)=T(a);}use M[u8] as A;main=A.f(42);",null],
  ["module M[T]{f(a:T)=T;}use M[u32] as A;main=A.f(42);",null],
  ["module M[T]{record R(id,time);f(a:T)=R(0,a);}use M[u32] as A;use M[u32] as B;main=A.f(21).time+B.f(21).time;",42],
  ["module M[T]{rule total(a,b,c)=a+b==c;f(a:T)=a;}use M[u8] as A;main=A.f(42);",null],
  ["list q;module M[T]{put(x:T)={q[]->x;0;}}use M[u8] as A;main noalloc=A.put(42);",null],
  ["list q[2];module M[T]{put(x:T)={q[]->x;0;}}use M[u32] as A;main noalloc={do A.put(42);q[0];}",42],
  ["buffer q[2];module M[T]{f(x:T)={q[0]->x;42;}}use M[u8] as A;main={v=q;do A.f(42);v[0];}",null],
  ["buffer q[2];module M[T]{f(edit x:[T])={x[0]->42;q[1];}}use M[u8] as A;main=A.f(edit q);",null],
  ["buffer q[2];module M[T]{f(edit x:[T])={x[0]->42;x[0];}}use M[u8] as A;main=A.f(edit q);",42],
  ["module M[T]{f(a:T)=a;}module Z[T]{g(a:T)=a;}use M[u32] as A;use Z[u32] as B;main=A.f(B.g(42));",42],
  ["module M[T]{f(a:T)=a;}module Z[T]{g(a:T)=A.f(a);}use M[u32] as A;use Z[u32] as B;main=B.g(42);",42],
  ["module M[T]{f(a:T)=a;}use M[u32] as A;module Z[T]{g(a:T)=A.f(a);}use Z[u32] as B;main=B.g(42);",42]
]

for(const n of [2,16,127,128]) {
  const names=Array.from({length:n},(_,i)=>"T"+i)
  const args=names.map((_,i)=>i%2?"u8":"u32")
  const text="module Last["+names.join(",")+"]{identity(v:T"+(n-1)+")=v;}"+
             "use Last["+args.join(",")+"] as I;main=I.identity(42);"
  cases.push([text,n<=127?42:null])
}

const example=read("examples/rotate.jal","utf8")
const series=example.slice(example.indexOf("module Series"),example.indexOf("use Series[u8]"))
const three=`record Pair(key, amount);
buffer pairs[4]:Pair;
buffer nums[3]:u32;
buffer bytes[4];
${series}
use Series[u8] as Bytes;
use Series[Pair] as Pairs;
use Series[u32] as Numbers;
main noalloc = {
    pairs[1] -> Pair(20, 2);
    bytes[1] -> 10;
    nums[0] -> 10;
    do Bytes.reverse(edit bytes);
    do Pairs.rotate(edit pairs, 1);
    do Numbers.rotate(edit nums, 2);
    pairs[0].key + pairs[0].amount + nums[1] + bytes[2];
}`
cases.push([three,42],[three.replace("Bytes.reverse","Pairs.reverse"),null],
           [three.replace("Numbers.rotate","Bytes.rotate"),null],
           [three.replace("edit bytes","bytes"),null],[three.replace("edit nums","edit bytes"),null])

function variants(type) {
  const head="record Point(x,y);buffer a[7]:"+type+";"
  const program="main noalloc={do Sample.rotate(edit a,2);0;}"
  const instance=head+series+"use Series["+type+"] as Sample;"+program
  const specialized=series.slice(series.indexOf("{")+1,series.lastIndexOf("}")).replaceAll("[T]","["+type+"]")
  return [instance,head+specialized+program.replace("Sample.","")]
}

function filter(bytes) {
  const out=[]
  for(let i=0;i<bytes.length;i+=3) {
    if(i>=3*256)return [75,Buffer.alloc(0)]
    if(i+2>=bytes.length)return [65,Buffer.alloc(0)]
    if(bytes[i])out.push(bytes[i+1],i/3,bytes[i+2])
  }
  return [0,Buffer.from(out)]
}

export async function verifyGenerics({all,build,compile,execute,format,host,run,source,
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
  const error=`module Component[T] {
    use(v:T) = {
        missing;
    }
}
use Component[u32] as U;
main = U.use(42);`
  for(const check of [directCompile,seedCompile]) {
    assert.throws(()=>check("main=42;\nmodule Unbound[T]{get(x:T)=x;}"),/line 2: .*concrete instance/)
    assert.throws(()=>check(error),/line 3: unknown name/)
    assert.throws(()=>check(error.replace("missing","v").replace("U.use(42)","absent")),/line 7: unknown name/)
    assert.throws(()=>check("list q;module M[T]{put(x:T)={q[]->x;0;}}use M[u8] as A;main noalloc=A.put(42);"),
                  /main -> A\.put -> q\[\] may allocate/)
  }
  let comparisons=0,streams=0,native=0,responses=0
  for(const target of all)for(const release of [false,true]) {
    for(const type of ["u8","u32","Point"]) {
      const [instance,plain]=variants(type)
      const image=build(instance,target,{release})
      assert.deepEqual(image,build(plain,target,{release}))
      assert.deepEqual(image,Buffer.from(compile(instance,target,{release})))
      comparisons++
    }
    for(const text of [three,source("select")]) {
      const image=build(text,target,{release})
      format(target,image)
      assert.deepEqual(image,Buffer.from(compile(text,target,{release})))
      if(target===host && release && text!==three && existsSync("bin/select"))assert.deepEqual(image,read("bin/select"))
    }
  }
  for(const release of [false,true]) {
    const select=build(source("select"),"wasm32",{release})
    function trial(data) {
      const bytes=Buffer.from(data)
      const expected=filter(bytes)
      assert.deepEqual(execute(select,bytes),expected)
      if(release && existsSync("bin/select") && (streams%29===0 || bytes.length>=3*254)) {
        assert.deepEqual(run("bin/select",bytes,expected[0]).stdout,expected[1])
        native++
      }
      streams++
    }
    for(let n=0;n<=8;n++)for(let mask=0;mask<2**n;mask++) {
      const rows=Array.from({length:n},(_,i)=>[(mask>>i)&1,255-i,i*19]).flat()
      trial(rows)
      trial([...rows,1])
      trial([...rows,1,2])
    }
    for(const n of [15,32,64,127,128,254,255,256,257])for(const mode of [0,1,2]) {
      trial(Array.from({length:n},(_,i)=>[mode===2?i%3:mode*255,i,255-i]).flat())
    }
  }
  const wasm=await WebAssembly.compile(selfWasm)
  for(const target of all) {
    const sessions=[await openSession(wasm,target)]
    if(nativeCompiler)sessions.push(openNativeSession(target))
    for(const session of sessions) {
      let text="record P(a,b);record Q(a,b);module Read[T]{first(v:T)=v.a;}use Read[P] as A;use Read[Q] as B;test()=A.first(P(1,7))+B.first(Q(41,8));main=test();"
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
        return result
      }
      try {
        check(await session.compile(text),42)
        await replace("P(a,b)","P(b,a)",48)
        await replace("Q(a,b)","Q(b,a)",15)
        await replace("v.a","v.b",42)
        assert((await replace("(1,7)","(2,7)",43)).reused>0)
        await replace("(41,8)","(40,8)",42)
        await assert.rejects(replace("v.b","v.unknown"),SyntaxError)
        check(await session.repeat(),42)
        await replace("first(v:T)=v.b;","first(v:T)=v.b+1;",44)
        await assert.rejects(replace("Read[P]","Read[Q]"),SyntaxError)
        check(await session.repeat(),44)
        await replace("main=test();","main=test()+1;",45)
        await replace("(40,8)","(10,8)",15)
        await replace("use Read[P] as A;","use Read[P] as A;use Read[Q] as C;",15)
        await replace("B.first","C.first",15)
        await replace("Q(b,a)","Q(a,b)",13)
        await assert.rejects(replace("Read[Q]","Read[]"),/type arguments/)
        check(await session.repeat(),13)
      } finally {await session.close()}
    }
  }
  console.log("ok ",cases.length,"generic module programs,",comparisons,"identical direct specializations,",
              streams,"filtered streams,",native,"native runs,",responses,"incremental comparisons")
}
