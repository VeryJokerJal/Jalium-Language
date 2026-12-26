import { strict as assert } from "node:assert"
import { existsSync, readFileSync as read, readdirSync } from "node:fs"
import { joinSources } from "../web/compiler.mjs"
import { openSession } from "../web/session.mjs"
import { openNativeSession } from "../tools/native-session.mjs"

const imported = [
  "module Math { add(a,b)=a+b; } use Math.*; main=add(40,2);",
  "module A { record P(n); point(p:P)=p.n; } module B { use A . * ; run()=point(P(42)); } main=B.run();",
  "module A[T]{id(v:T)=v;}use A[u32] as N;use N.*;main=id(42);",
  "module Math { add(a,b)=a+b; } use Math; main=add(40,2);",
  "module Math { add(a,b)=a+b; } use Math as M; main=M.add(40,2);",
  "module Math { add(a,b)=a+b; } use Math.add; main=add(40,2);",
  "module Math { add(a,b)=a+b; } use Math.add as plus; main=plus(40,2);",
  "module X { record P(n); add(p:P)=p.n+2; } use X; main=add(P(40));",
  "module A {object Box(v){get()=v;}} use A.Box as B; main=B(42).get();",
  "module A{rate=6;rule scale(n)=n*rate;} use A.scale; main={fit scale(?x)==252=>x;0;}",
  "module A{word=\"abc\";count=39;}use A;main=word.size+count;",
  "module A {add(n)=n+2;} module B {use A; f()=add(40);}main=B.f();",
  "module A {add(n)=n+2;} module B {use A as M; f()=M.add(40);}main=B.f();",
  "module A {add(n)=n+2;} use A.add as plus; module B {f()=plus(40);}main=B.f();",
  "module A {record Point(x,y);} use A.Point as Pt; module B {get(p:Pt)=p.x;}main=B.get(Pt(42,0));",
  "module A[T]{id(v:T)=v;} use A[u32] as N; main=N.id(42);",
  "module A[T]{id(v:T)=v;} use A[u32] as N; use N.id;main=id(42);",
  "module A[T]{id(v:T)=v;} main=N.id(42); use A[u32] as N;",
  "module A {add(n)=n+2;}use // gap\nA . add as plus ; main=plus(40);",
  "module Table{label=\"*\";}use Table.label;main=label[0];",
  "module A{value=42;}use A as B;use B.value;main=value;",
  "module Cost {cost(n)?={n>42=>fail 61;n;}}use Cost.cost as f;main=f(42)?;",
  "module Math{ use(x)=x; }use Math;main=use(42);",
  "module A {record P(x,y);}module B {use A.P as V;f(p:V)=p.x+p.y;}main=B.f(A.P(39,3));",
  "module A {flag=true;rate=7;}use A;buffer b[rate*6];main={flag=>b.size;0;}",
  "module A {f(n)=n+1;}use A as U;use U.f as g;main=g(41);",
  "module A{value=1;}use A;module B{value=42; f()=value;}main=B.f();",
  "module A{f()=5;}use A;module B{f()=42; z()=f();}main=B.z();",
  "module A{f()=42;}use A.f as foo;module B{z()=foo();}main=B.z();",
  "module A{msg=\"*\";}module B{use A.msg;f()=msg[0];}main=B.f();",
  "module A{n=6;}module B{use A.n;v=n*7;}main=B.v;",
  "module A{n=6;}module B[T]{use A.n; f(v:T)=v*n;}use B[u32] as C;main=C.f(7);",
  "module A{f(x)=x+2;}module B{use A as C;use C.f as g;go()=g(40);}main=B.go();",
  "module O{object A(v){b()=v;}object C(v){b()=v+1;}role P=A|C;}use O;main=P(C(41)).b();",
  "module A{obj=5;}use A.obj as num;main=7+num*7;",
  "module Math{f(x)=x+1;}module B{use Math.f;go(n)=f(n);}use B;main=go(41);",
  "module C{record P(x,y);}module D[T]{fn(p:T)=p.y;}use C.P; use D[P] as V; use V.fn;main=fn(P(3,42));",
  "module M{Y=42;}use M.Y;main={v:=Y;v->v;v;}",
  "module A{f(n)=n+1;}module B {use A.f as g;z()=g(41);}use B;main=z();",
  "module A{f(n)=n+1;}use A.f;module B {f(n)=n+2;z()=f(40);}use B.z;main=z();",
  "module M {object Box(n,m){edit{keep n+m else fail 57;}set(v)?->{keep n->v,m->?;}get()=m;}}use M;main={b:=Box(4,40);edit b.set(2)?;b.get();}",
  "module Things{object A(x){v()=x;}object B(x,y){v()=x+y;}role R=A|B;}use Things.R as View;use Things.B;main=View(B(38,4)).v();"
]
const valid = [
  ["module A { scale=3.5; f(n:f64)=n*scale; } main={A.f(12.0)==42.0=>42; 1;}",42],
  ["module A { limit=1.0/0.0; ok(n:f64)=n<limit; } main={A.ok(42.0)=>42;1;}",42],
  ["module A{ n=1.5; test()=n; } module B{ n=2.5; test()=n; } main={A.test()+B.test()==4.0=>42;1;}",42],
  ...imported.map(source => [source,42]),
  ["module A { add(x) = x + 1; } main = A.add(41);",42],
  ["module A { f(x) = x + 1; start(n) = f(n); } module B {f(x)=x+2;} main=A.start(B.f(39));",42],
  ["main = A.run(21); module A {run(x) = x * 2;}",42],
  ["module Math { rule edge(a,b)=a+b; } main = {fit Math.edge(2, ?y) == 44 => y;0;}",42],
  ["module Math {rule edge(a,b) = a+b; split(x)={fit edge(2,?z)==x => z;0;}} main=Math.split(44);",42],
  ["module A { run(x)={x==0=>42;B.run(x-1);} } module B{run(x)={x==0=>42;A.run(x-1);}} main=A.run(19);",42],
  ["module A{f()=198;}module B{f()=42;}main=B.f();",42],
  ["module(x)=x+22; main=module(20);",42],
  ["buffer data[16]; module M {readN()=read into data[1..2];}main=M.readN();",0],
  ["module Math { ok(x) = x==42; } main={Math.ok(42) => 42; 0;}",42],
  ["module A { f()=1; } main = { A . f() == 1 => 42; 3; }",42],
  ["module A { f(x) = x; } module B { f(x) = x*2; g(x) = f(x); } main = A.f(B.g(21));",42],
  ["module A { z(n) = n; } z(n)=n*2; main=z(A.z(21));",42],
  ["module A { f(n) = n; } main = A // comment\n . f(42);",42],
  ["module A { f()=3; } module B { f()=6; } main = A.f()*B.f();",18],
  ["module A { f(a) = a+1; } module B { f(a) = a-1; } main = A.f(B.f(42));",42],
  ["module A { f(n) = { n == 0 => 42; next n-1; } } main = A.f(1000);",42]
]
const invalid = [
  "module A {n=42;} use A.* as other; main=0;",
  "module A {n=42;} use A*; main=0;",
  "module A {n=42;} use A.* main=n;",
  "module A {n=42;} module B {use A.*;} use B.*; main=n;",
  "module A {n=42;} module B {n=3;} use A.*; use B.*; main=n;",
  "use Missing;main=0;",
  "module A{}use A.x;main=0;",
  "module A{f()=0;}module B{f()=1;}use A;use B;main=0;",
  "module A {}use A as;main=0;",
  "module A{f()=1;}import A;main=0;",
  "module S[T]{}module M=S[u8];main=0;",
  "module S[T]{}use S[u8];main=0;",
  "module A{f()=1;}use A.f as g;main=g(0);",
  "module A{f()=1;}module B{use A;}main=B.f();",
  "module A{f()=1;}module B{use A;}use B.f;main=f();",
  "use X;module X{}main=0;",
  "module A {use A;}main=0;",
  "module S[T]{}use S;main=0;",
  "module A{}use A as B;main=B;",
  "module A{}use A main=1;",
  "module A{f()=0;}use A.f as b;use A.f as b;main=0;",
  "module A{hidden=42;}module B{use A as C;}main=C.hidden;",
  "module A{hidden=42;}module B{use A as C;}main=B.C.hidden;",
  "module M{a=42;}use M.a as q;main={q->1;q;}",
  "module M{f()=42;}use M.f;f()=4;main=f();",
  "module M{f()=42;}use M.f;main={f=1;f;}",
  "module M{object Box(n){value()=n;}}use M;main=Box(2).n;",
  "module M{object Box(n){value()=n;}}use M.Box.value;main=0;",
  "module M{f(x)?={x==0=>fail 40;x;}}use M.f as g;main=g(42);",
  "buffer a[1];module A{bump()={a[0]->1;0;}}use A.bump as change;main={view=a;do change();view[0];}",
  "list q;module M{put(n)={q[]->n;0;}}use M.put as push;main noalloc=push(1);",
  "module T[V]{id(n:V)=n;}use T[u32] as X;use T[u32] as X;main=42;",
  "module M{a=42;}use M.a as q main=q;",
  "module M{a=42;}main={use M;a;}",
  "module M{a=42;}use M.a as nope;main=M.nope;",
  "module M{a=42;}use M as m;main=m;",
  "v=42;use v;main=v;",
  "module A {a=1;} use A.a as val; use A.a as val; main=val;",
  "module M{object X(v){n()=v;}}use M.X as Y;main=Y(1).v;",
  "module A{f()=0;}module B{use A.f;g()=f();}use B;main=f();",
  "module A{one=1;}use A.missing as k;main=0;",
  "module A{bad()=0; } main=A;",
  "module A{main=2;}",
  "module A{f(x)=x;} module A {g(x)=x;} main=0;",
  "module A{f(x)=x;f(x)=42;}main=0;",
  "module A {f()=42;} main=f();",
  "module A { module B {} } main=0;",
  "module A { f()=42; main=0;",
  "main=A.missing();",
  "main={x=2;x.f();}",
  "module A { ok() = true; } main = A.ok();",
  "module A { v(x)=x; } main = A.v();",
  "module A { f() = 3; } main = B.f();",
  "module A { f() = 3; } main = A.();",
  "module A { f() = 3; } main = A . f;",
  "module A { f() = 3; ",
  "module A g()=0; main=0;",
  "module A { rule f(x)=x; } main=A.f(3);",
  "module A { rule add(x,y)=x+y; } main={fit A.add(?n)==10 => n; 0;}"
]

// A byte-oriented reference model. Results for completed IDs stay immutable.
function orderModel(bytes) {
  const rows = new Map(), lines = []
  let free = bytes[0]
  for (let i = 1; i < bytes.length;) {
    const op = bytes[i++], id = bytes[i++]
    const prior = rows.get(id)
    if (op === 45) {
      if (!prior?.accepted) lines.push(404)
      else {
        if (!prior.cancelled) free += prior.size
        prior.cancelled = true
        lines.push(204)
      }
      continue
    }
    const size = bytes[i++]
    if (!size) { lines.push(400); continue }
    if (prior) {
      lines.push(size !== prior.size ? 409 : prior.accepted ? 201 : 422)
      continue
    }
    const accepted = size <= free
    rows.set(id, { size, accepted })
    if (accepted) free -= size
    lines.push(accepted ? 201 : 422)
  }
  return Buffer.from([...lines, free, bytes[0] - free].join("\n") + "\n")
}

// Every library declares the same member names, and every client reuses
// the same aliases. No bindings may leak to a neighboring module.
function verifyScopedImports({all,directCompile,seedCompile,execute}) {
  const members = Array.from({length:48},(_,i)=>i)
  const scopes = Array.from({length:24},(_,i)=>i)
  let answer = 5
  const libraries = scopes.map(m=>{
    const functions = members.map(i=>{
      const value = 1 + (i*73 + m*7) % 215
      answer += value
      return `f${i}(n)=n+${value};`
    })
    return `module M${m}{${functions.join("")}}`
  })
  function program(form) {
    const clients = scopes.map(m=>{
      const imports = ["",`use M${m};`,`use M${m} as A;`,
        members.map(i=>`use M${m}.f${i};`).join(""),
        members.map(i=>`use M${m}.f${i} as item${i};`).join("")]
      const body = members.map(i=>{
        const f = [`M${m}.f${i}`,`f${i}`,`A.f${i}`,`f${i}`,`item${i}`][form]
        return `v${i+1}=${f}(v${i});`
      }).join("")
      return `module S${m}{${imports[form]} eval${m}(x)={v0=x;${body}v${members.length};}}`
    })
    const body = scopes.map(m=>`c${m+1}=eval${m}(c${m});`).join("")
    return [...libraries,...clients,...scopes.map(m=>`use S${m};`),
      `main={c0=5;${body}c${scopes.length};}`]
  }
  const sources = [0,1,2,3,4].map(program)
  let comparisons = 0
  for (const target of [...all,"macos-system","check"]) for (const release of [false,true]) {
    const expected = directCompile(sources[0],target,{release})
    if (target === "wasm32") assert.equal(execute(expected)[0],answer)
    for (const [i,units] of sources.entries()) {
      for (const build of [directCompile,seedCompile]) {
        assert.deepEqual(build(units,target,{release}),expected,`${target} use form ${i} release=${release}`)
        ++comparisons
      }
    }
  }
  console.log("ok ",libraries.length,"library scopes,",members.length*libraries.length,
    "members,",comparisons,"qualified and imported images or checks")
}

export async function verifyModules({ all, host, run, execute, format, build, directCompile, seedCompile, selfWasm, nativeCompiler }) {
  for (const [text, answer] of valid) {
    const bytes = build(text, "wasm32")
    assert.equal(execute(bytes)[0], answer, text)
    assert.deepEqual(bytes, Buffer.from(directCompile(text)))
    assert.deepEqual(bytes, Buffer.from(seedCompile(text)))
  }
  for (const text of invalid) {
    let diagnostic
    assert.throws(() => directCompile(text), error => {
      diagnostic = error.message
      return error instanceof SyntaxError
    })
    assert.throws(() => seedCompile(text), error => error instanceof SyntaxError && error.message === diagnostic)
  }
  assert.throws(() => joinSources([]), TypeError)
  assert.throws(() => joinSources([42]), TypeError)
  const split = ["module A{ f()=42; } // ends here", "main = A.f();"]
  assert.equal(execute(directCompile(split))[0], 42)
  assert.deepEqual(directCompile(split), seedCompile(split))
  // Imports must preserve the code, type identity and error contracts
  // of qualified calls, whether or not unreachable members are stripped.
  verifyScopedImports({all,directCompile,seedCompile,execute})
  const math = "module Math { add(a,b)=a+b; unused(x)=x-1; } // no trailing newline"
  const ways = ["use Math; main=add(40,2);", "use Math as M; main=M.add(40,2);",
    "use Math.add; main=add(40,2);", "use Math.add as plus; main=plus(40,2);"]
  for (const target of [...all, "macos-system", "check"]) for (const release of [false,true]) {
    const expected = directCompile([math, "main=Math.add(40,2);"], target, {release})
    for (const main of ways) {
      const program = [math, main]
      assert.deepEqual(directCompile(program, target, {release}), expected)
      assert.deepEqual(seedCompile(program, target, {release}), expected)
    }
  }
  const files = dir => readdirSync(dir).filter(name => name.endsWith(".jal")).sort().map(file => read(dir + "/" + file))
  const units = files("examples/orders")
  const flat = joinSources(units)
  let wasm
  for (const target of all) {
    const image = build(flat, target)
    format(target, image)
    assert.deepEqual(image, Buffer.from(directCompile(units, target)))
    assert.deepEqual(image, Buffer.from(seedCompile(units, target)))
    if (target === host && existsSync("bin/orders")) assert.deepEqual(read("bin/orders"), build(flat,target,{release:true}))
    if (target === "wasm32") wasm = image
  }
  assert.deepEqual(Buffer.from(directCompile(files("compiler/self"))), selfWasm)
  const requests = [
    [1,43,65,1,43,66,1,43,65,1,45,65,45,65,43,65,1,43,66,1],
    [255,43,255,255,45,0,43,0,1,43,255,10,45,255,45,255],
    [0,43,1,0,43,1,1,45,1], [42],
    [5,43,65,3,43,66,4,43,65,3,45,65,45,65,43,67,5]
  ]
  for (let seed = 0; seed < 32; ++seed) {
    const data = [seed * 7]
    for (let i = 0; i < 500; ++i) {
      const id = (i * 43 + seed + (i >>> 2)) & 255
      if ((i + seed) % 5 === 4) data.push(45, id)
      else data.push(43, id, (i * 13 + (seed >>> 1)) % 17)
    }
    requests.push(data)
  }
  for (const data of requests) {
    const expected = orderModel(data)
    assert.deepEqual(execute(wasm, data), [0, expected])
    if (existsSync("bin/orders")) assert.deepEqual(run("bin/orders", Buffer.from(data)).stdout, expected)
  }
  for (const bad of [[], [5,1], [7,45], [8,43,255], [20,0,0]]) {
    assert.deepEqual(execute(wasm, bad), [65, Buffer.alloc(0)])
  }
  const stages = [await openSession(selfWasm)]
  if (nativeCompiler) stages.push(openNativeSession())
  for (const session of stages) {
    try {
      const initial = await session.compile(units)
      assert.deepEqual(Buffer.from(initial.bytes), wasm)
      const at = Buffer.from(flat).indexOf("422;")
      const updated = await session.edit(at, 3, "409")
      const text = Buffer.from(flat)
      text.write("409", at)
      assert.deepEqual(Buffer.from(updated.bytes), Buffer.from(directCompile(text)))
      assert(updated.reused > 0)
      assert.notDeepEqual(updated.bytes, initial.bytes)
      const field = text.indexOf("take(n)")
      await assert.rejects(session.edit(field, 7, "take(n, other)"), /wrong argument count/)
      assert.deepEqual((await session.repeat()).bytes, updated.bytes)

      const libs = ["module A { rate=21; price(n)=n*rate; } // library",
        "module B { rate=22; price(n)=n*rate; }",
        "use A.price as cost; total(n)=cost(n); main=total(2);"]
      const program = Buffer.from(joinSources(libs))
      const first = await session.compile(libs)
      assert.equal(execute(first.bytes)[0], 42)
      assert.deepEqual(Buffer.from(first.bytes), Buffer.from(directCompile(program)))
      const pos = program.indexOf("A.price")
      const change = await session.edit(pos, 1, "B")
      program.write("B", pos)
      assert.equal(execute(change.bytes)[0], 44)
      assert.deepEqual(Buffer.from(change.bytes), Buffer.from(directCompile(program)))
      await assert.rejects(session.edit(pos + 2, 5, "missing"), /unknown or private library member/)
      assert.deepEqual((await session.repeat()).bytes, change.bytes)
      const rate = program.indexOf("22")
      const adjusted = await session.edit(rate, 2, "23")
      program.write("23", rate)
      assert.equal(execute(adjusted.bytes)[0], 46)
      assert.deepEqual(Buffer.from(adjusted.bytes), Buffer.from(directCompile(program)))
    } finally { await session.close() }
  }
  console.log("ok ", valid.length, "module programs,", invalid.length, "invalid,", requests.length, "order streams")
}
