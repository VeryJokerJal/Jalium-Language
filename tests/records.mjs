import {existsSync,readFileSync as read} from "node:fs"
import {machine} from "./isa/host.mjs"
import { strict as assert } from "node:assert"
import { openSession } from "../web/session.mjs"
import { openNativeSession } from "../tools/native-session.mjs"

const valid = [
  ["record Size(a,b);module G{record Size(x);f(p:Size)=p.x;get()=f(Size(42));}main=G.get();",42],
  ["record Count(x);module G{f(c:Count)=c.x;get()=f(Count(42));}main=G.get();",42],
  ["module Sample{f()=9;}module G{record Sample(x);f(c:Sample)=c.x;get()=f(Sample(42));}main=G.get();",42],
  ["record Pair(a,b); main = { p = Pair(39,3); p.a + p.b; }",42],
  ["record Pair(a,b); add(p:Pair) = p.a+p.b; main = add(Pair(40,2));",42],
  ["record Pair(a,b); apply(n,p:Pair,m) = (p.a+p.b)*n+m; main = apply(2,Pair(11,9),2);",42],
  ["record Pair(a,b); main={ p:=Pair(8,2); p -> Pair(p.b,p.a); p.a -> p.a * 17; p.a+p.b; }",42],
  ["record Pair(a,b); f(p:Pair,n) = { n == 0 => p.a; next Pair(p.a+p.b,p.b),n-1; } main = f(Pair(12,3),10);",42],
  ["module G { record Size(w,h); area(s:Size)=s.w*s.h; } main=G.area(G.Size(6,7));",42],
  ["module G { record Size(w,h); } area(s:G.Size)=s.w*s.h; main=area(G.Size(6,7));",42],
  ["record P(x,y); main={ p:=P(1,2); copy=p; p.y->42; copy.y+p.y-2; }",42],
  ["record A(x); f(a:A)=a.x; main=f(A(42));",42],
  ["record P(x,y); f(a:P,b:P)=a.x+b.y; main=f(P(3,11),P(7,39));",42],
  ["record P(x,y); main={ p=P(42,0); p.x==42=>p.x;0; }",42],
  ["record P(x,y); main={ p:=P(15,3); p->P(p.y,p.x); print p.x; print p.y; 0; }",0],
  ["record Pair(a,b); go(p:Pair)=p.a*10+p.b; main={p=Pair(4,2);go(p);}",42],
  ["record Pair(a,b); go(n,p:Pair)= {n==0=>p.a; next n-1,Pair(p.b,p.a); } main=go(3,Pair(5,42));",42],
  ["record Pair(a,b);go(n,p:Pair)= {n==0=>p.a+p.b;go(n-1,p);}main=go(7,Pair(5,37));",42],
  ["record Triple(a,b,c);main={p:=Triple(5,12,25);p -> Triple(p.c,p.a,p.b);p.a+p.b+p.c;}",42],
  ["record Trip(x,y,z); main={a:=Trip(4,5,33); a.y->a.x+a.y; a.z+a.y;}",42],
  ["module X{record A(x,y);} module Y{record A(y,x);} a(r:X.A)=r.x; b(r:Y.A)=r.x; main=a(X.A(18,0))+b(Y.A(0,24));",42],
  ["record Point(x,y);main={p:=Point(0,0);each i<6{p.x->p.x+i;p.y->p.y+5;}p.x+p.y-3;}",42]
]
const invalid = [
  "record Size(w);module G{record Size(x);f(p:Size)=p.x;}main=G.f(Size(3));",
  "record P(x,y); main={ p=P(1,2); p.z; }",
  "record P(x,x); main=0;",
  "record P(x,y); main={ p=P(1,2); p.x->3;0; }",
  "record P(x,y); main={ p:=P(1);0; }",
  "record A(x,y);record B(x,y); f(a:A)=a.x;main=f(B(1,2));",
  "record A(x,y);record B(x,y); main={p:=A(1,2);p->B(2,3);0;}",
  "record A(x,y); main = { p=A(1,2); p; }",
  "record A(x,y); main=f(1,2); f(v:A)=v.x;",
  "record A(x,y); f(p:A)={p.x==0=>42;next 1,2;}main=f(A(1,2));",
  "record P(x,y); main={p:=P(0,1);p.x->read;p.x;}",
  "record A(x,y); main={p=A(1,2);p->A(2,3);0;}",
  "record A(x,y); main=A(1,2);",
  "record Empty(); main=1;",
  "record A(i); f(a:Other)=a.i; main=0;",
  "record A(i); f(a:A)=a.i; main=f(42);",
  "record A(i);f(a:A)={a.i->3; a.i;}main=f(A(1));",
  "record A(i); f(a:A)=a.i; main=f(A(42),1);",
  "record A(i);main={a:=A(1);a.i->true;0;}",
  "record A(i);main={a=A(1);a.i+true;}",
  "record A(i);main={a=A(1);print a;0;}",
  "record A(i);main={a=A(1);b=A(a);0;}",
  "record A(x,y);main={a:=A(1,2);a->A(read,3);0;}",
  "module A{record R(x);} module B{record R(x);run(v:R)=v.x;}main=B.run(A.R(2));",
  "record A(x); record A(x);main=0;"
]

function wide(n) {
  const fields = Array.from({length:n}, (_,i) => "k" + i)
  const args = fields.map((_,i) => i === 0 ? 11 : i + 1 === n ? 31 : 0)
  return "record Wide(" + fields.join(",") + ");\n" +
    "sum(p:Wide) = p.k0 + p.k" + (n - 1) + ";\n" +
    "main = { p = Wide(" + args.join(",") + "); sum(p); }"
}
valid.push([wide(127),42])
invalid.push(wide(128))

// A computed record can be returned, selected, consumed as an argument,
// stored in an array or reused as private loop state.
valid.push(
  ["record P(a,b);pair()=P(40,2);main={p=pair();p.a+p.b;}",42],
  ["record P(a,b);pair(x,y)=P(x,y);main=pair(5,42).b;",42],
  ["record R(x);one()=R(42);main=one().x;",42],
  ["record P(a,b);main={r={true=>P(20,22);P(1,2);};r.a+r.b;}",42],
  ["record P(a,b);main={r:={true=>P(20,22);P(1,2);};r.a->40;r.a+2;}",42],
  ["record P(a,b);main={r [s=P(20,22)] = {s.a==42=>s;next P(s.a+s.b,0);};r.a;}",42],
  ["record P(a,b);pair(n)={n==0=>P(40,2);next n-1;}main=pair(200).a+2;",42],
  ["record P(a,b);main={r={false=>stop 65;P(40,2);};r.a+2;}",42],
  ["record P(a,b);p(n)={n==0=>stop 65;P(n,2);} main=p(0).a;",65],
  ["record P(a,b);p(n)={n==0=>stop 65;P(n,2);} f(n)=p(n); main=f(0).b;",65],
  ["record P(a,b);p(n)={n==0=>P(40,2);p(n-1);}main=p(12).a+2;",42],
  ["record P(a,b);p()=P(40,2); f(x:P)=x.b+x.a;main=f(p());",42],
  ["record P(a,b);pair(x,y)=P(x,y);f(x:P)=x.b+x.a;main=f(pair(1,pair(2,41).b));",42],
  ["record P(a,b);buffer a[2]:P;pair()=P(40,2);main={a[0]->pair();a[0].a+a[0].b;}",42],
  ["module M{record P(a,b);pair(x,y)=P(x,y);}main=M.pair(42,2).a;",42],
  ["record P(a,b);p()=P(20,22);main={do p();42;}",42],
  ["record P(a,b);f(x)=P(x,42);main=(f(10)).b;",42]
)
invalid.push(
  "record P(a,b);main=P(1,2);",
  "record P(a,b);p()={true=>P(1,2);2;}main=0;",
  "record P(a,b);p()={true=>1;P(1,2);}main=0;",
  "record P(a,b);record Q(a,b);p()={true=>P(1,2);Q(2,1);}main=0;",
  "record P(a,b);main={p={true=>P(1,2);0;};p.a;}",
  "record P(a,b);p()=P(1,2);main=p().missing;",
  "record P(a,b);main={r=p();0;}p()=P(1,2);"
)
const recordWidths = []
for(const n of [1,2,3,4,5,6,7,16,23,31,32,63,64,126,127]) {
  const fields = Array.from({length:n}, (_,i)=>"f"+i)
  const prologue = "record W("+fields+");build()=W("+fields.map((_,i)=>i+1)+");again()=build();id(p:W)=p;"
  const returned = prologue+"main=id(again()).f"+(n-1)+";"
  const local = prologue+"main={v={x=build();x;};v.f0+v.f"+(n-1)+";}"
  recordWidths.push([returned,n])
  valid.push([returned,n])
  if(n<127) valid.push([local,n+1])
  else {
    invalid.push(local)
    valid.push([local.replace("x=build();x;","build();"),n+1])
  }
}

function checkBounds(text, {build,all,compile,host,run}) {
  const wasm = [false,true].map(release=>new WebAssembly.Module(build(text,"wasm32",{release})))
  const local = existsSync("bin/bounds")
  for (const target of all) {
    const image=build(text,target,{release:true})
    assert.deepEqual(image,Buffer.from(compile(text,target,{release:true})))
    if (local&&target===host)assert.deepEqual(image,read("bin/bounds"))
  }
  let count=0
  function trial(input,status,output,alsoNative=false) {
    for (const mod of wasm) {
      let pos=0
      const bytes=[]
      const app=new WebAssembly.Instance(mod,{env:{read:()=>input[pos++]??256,write:x=>bytes.push(x&255)}})
      assert.equal(app.exports.main(),status)
      assert.equal(Buffer.from(bytes).toString(),output)
    }
    if (alsoNative&&local)assert.equal(run("bin/bounds",input,status).stdout.toString(),output)
    count++
  }
  for (const n of [0,1,7,64,255,256,511,4096]) {
    const data=Buffer.from(Array.from({length:n},(_,i)=>((i*137+n*17)>>>2)&255)).sort()
    for (let key=0;key<256;key++) {
      let first=0
      while (first<n && data[first]<key)first++
      let end=first
      while (end<n && data[end]===key)end++
      trial(Buffer.concat([Buffer.of(key),data]),0,first+"\n"+(end-first)+"\n",key%85===0)
    }
  }
  for (const data of [Buffer.alloc(0),Buffer.of(1,2,1),Buffer.alloc(4098)])trial(data,65,"",true)
  return count
}

export async function verifyRecords(api) {
  const { all,build,compile,execute,directCompile,seedCompile,selfWasm,nativeCompiler } = api
  const searches = checkBounds(api.source("bounds"),api)
  for (const [text, result] of valid) {
    const b = build(text, "wasm32")
    assert.deepEqual(b, Buffer.from(compile(text)))
    assert.equal(execute(b)[0], result, text)
  }
  for (const [text,result] of recordWidths) {
    for (const target of all) {
      const image=build(text,target,{release:true})
      assert.deepEqual(image,Buffer.from(compile(text,target,{release:true})))
      const code=target==="wasm32" ? execute(image)[0] : machine(target,image)().status
      assert.equal(code,result,target+" "+text)
    }
  }
  for (const text of invalid) {
    let reason
    assert.throws(() => directCompile(text), error => {
      reason = error.message
      return error instanceof SyntaxError
    }, text)
    assert.throws(() => seedCompile(text), error => error instanceof SyntaxError && error.message === reason, text)
  }
  const initial = [
    "module Shared { record Pair(a,b); }",
    "module Math { code(p:Shared.Pair) = p.a * 10 + p.b; }",
    "extra(x) = x + 2;",
    "local() = { p = Shared.Pair(5,6); p.b; }",
    "main = Math.code(Shared.Pair(1,2)) + local() + extra(1);"
  ].join("\n")
  const module = await WebAssembly.compile(selfWasm)
  let checked = 0
  for (const target of all) {
    const sessions = [await openSession(module, target)]
    if (nativeCompiler) sessions.push(openNativeSession(target))
    for (const session of sessions) {
      let source = initial
      const compare = (r, answer) => {
        assert.deepEqual(Buffer.from(r.bytes), Buffer.from(compile(source, target)), target)
        if (target === "wasm32") assert.equal(execute(r.bytes)[0], answer)
        ++checked
      }
      try {
        compare(await session.compile(source), 21)
        const at = source.indexOf("a,b")
        source = source.replace("a,b","b,a")
        const changed = await session.edit(at, 3, "b,a")
        compare(changed, 29)
        assert.equal(changed.reused, 1)
        source = source.replace("x + 2", "x + 4")
        compare(await session.edit(source.indexOf("4;"), 1, "4"), 31)
        source = source.replace("b,a", "a, b")
        compare(await session.edit(at, 3, "a, b"), 23)
        await assert.rejects(session.edit(at, 4, "a, wrong"), /unknown record field/)
        compare(await session.repeat(), 23)
        await assert.rejects(session.edit(at, 4, "a, a"), /duplicate name/)
        compare(await session.repeat(), 23)
        source = source.replace("a, b","a, // field\nb")
        compare(await session.edit(at, 4, "a, // field\nb"), 23)
        source="record P(a,b);record Q(a,b);pair()=P(20,22);sum(p:P)=p.a+p.b;main=sum(pair());"
        compare(await session.compile(source),42)
        const pos=source.indexOf("P(20,22)")
        await assert.rejects(session.edit(pos,1,"Q"),/type mismatch/)
        compare(await session.repeat(),42)
        source=source.replace("20,22","40,22")
        compare(await session.edit(pos+2,2,"40"),62)
        source=source.replace("P(40,22);","{true=>P(40,22);stop 65;}")
        compare(await session.edit(pos,9,"{true=>P(40,22);stop 65;}"),62)
      } finally {
        await session.close()
      }
    }
  }
  console.log("ok ", valid.length, "record programs,", invalid.length, "invalid,", checked, "incremental record results,",searches,"span searches")
}
