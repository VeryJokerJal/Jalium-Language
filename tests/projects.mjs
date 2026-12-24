// Run after bootstrap/self. Includes real host pipes, Wasm, and file-relative
// edits. The reference image is a single ordinary Jalium compilation.
import {strict as assert} from "node:assert"
import {spawnSync} from "node:child_process"
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {fileURLToPath} from "node:url"
import {openCompiler, projectPaths, projectSource, targets} from "../web/compiler.mjs"
import {openSession, openWorkerSession} from "../web/session.mjs"
import {openNativeSession} from "../tools/native-session.mjs"
import {machine} from "./isa/host.mjs"
import {systemObserver} from "./isa/system.mjs"

process.chdir(fileURLToPath(new URL("..", import.meta.url)))
const wasm = await WebAssembly.compile(readFileSync("bin/jalc.wasm"))
const compile = await openCompiler(wasm)
const stdlib = readFileSync("stdlib/Std.jalpkg")
const answer = bytes => new WebAssembly.Instance(new WebAssembly.Module(bytes),
  {env:{read:()=>256,write:()=>{}}}).exports.main()
const eq = (a,b,label) => assert.ok(Buffer.from(a).equals(Buffer.from(b)),label)
const path = "examples/geometry/"
const example = projectPaths(readFileSync(path+"app.jalproj")).map(name =>
  ({path:name,source:readFileSync(path+name,"utf8")}))
const flat = "module Geometry {record Size(width,height); area(s:Size)=s.width*s.height;}\n" +
  example[1].source + example[0].source
function* permutations(list) {
  if (!list.length) yield []
  for (const item of list) for (const rest of permutations(list.filter(other=>other!==item))) yield [item,...rest]
}
for (const target of Object.keys(targets)) for (const release of [false,true]) {
  const options = {release}
  const ref = compile(flat,target,options)
  const bytes = compile(example,target,options)
  eq(bytes,ref,target+" project vs one file")
  if (!["check","macos-system","wasm32"].includes(target)) {
    const result = machine(target,Buffer.from(bytes))(Buffer.alloc(0))
    assert.equal(result.status,0)
    assert.equal(result.stdout.toString(),"42\n")
  }
}
const image = compile(flat)
for (const files of permutations(example)) eq(compile(files),image,files.map(f=>f.path).join(" "))
if (process.argv.includes("--hosts")) {
  const source = projectSource(example)
  for (const [target,tag] of Object.entries(targets)) {
    if (!/-(x64|arm64)$/.test(target)) continue
    const compiler = readFileSync("bin/hosts/"+target+"/jalc"+(target.startsWith("windows")?".exe":""))
    const request = Buffer.concat([source.header,Buffer.from("R"+tag),source.bytes])
    const result = machine(target,compiler)(request,{chunk:17})
    assert.equal(result.status,0,target)
    eq(result.stdout,compile(flat,target,{release:true}),target+" compiler")
    if (!target.startsWith("windows")) {
      const reader = compile(readFileSync("tools/project-input.jal"),target,{release:true,stdlib})
      const pump = machine(target,Buffer.from(reader))
      const name = "资料 1.jal", data = Buffer.alloc(32800,65)
      const obs = systemObserver(name,data)
      const blocks = pump(Buffer.from((name+"\0").repeat(2)),{...obs,chunk:83})
      assert.equal(blocks.status,0,target)
      eq(blocks.stdout,Buffer.concat([data,Buffer.of(30),data]),target+" 64 KiB boundary")
      assert.equal(obs.events.filter(e=>e==="close").length,2)
      const denied = pump(Buffer.from(name+"\0denied\0"),systemObserver(name,data))
      assert.equal(denied.status,66)
      assert.equal(denied.stdout.length,0)
    }
  }
  console.log("ok  six cross-built compilers accept project requests with short reads")
}
const valid = [
  ["main=Calc.total(6);","module Calc{total(x)=x*rate;}","module Calc{rate=7;}"],
  ["main=G.v();","module G{v()=a(2);}","module G{use H.a;}","module H{a(n)=n+40;}"],
  ["main=G.v();","module G{v()=a(2);}","module G{use H;}","module H{a(n)=n+40;}"],
  ["main=G.v();","module G{v()=C.a(2);}","module G{use H as C;}","module H{a(n)=n+40;}"],
  ["module X{f()=k;}","use A;","main=X.f();","module A{k=42;}"],
  ["module X{f()=k;}","use A.k;","main=X.f();","module A{k=42;}"],
  ["main=X.f();","module X{use A;}","module X{use B;f()=k+x;}","module A{k=30;}","module B{x=12;}"],
  ["main=X.f();","module X{use A.*;f()=k+x;}","module X{use B;}","module A{k=30;}","module B{x=12;}"],
  ["main=f(P(42));","f(p:P)=g(p);","g(p:P)=p.n;","record P(n);"],
  ["main=A.f(B.f(39));","module A{use X as K; f(n)=K.add(n);}","module B{use Y as K; f(n)=K.add(n);}",
   "module X{add(n)=n+1;}","module Y{add(n)=n+2;}"],
  ["use A;main=n;","use A;","module A{n=42;}"],
  ["use Series[Box] as Boxes;main=Boxes.id(Box(42)).n;","module Series[T]{id(x:T)=x;}","record Box(n);"],
  ["main=Run.go();","module Run{go()=Math.max(2,42);}","use Std.Math;"],
  ["main=M.a();","module M{a()=b();}","module M{b()=42;} // no LF",""],
  ["main=G.f(P(42));","module G{f(p:P)=p.n;}","record P(n);"],
  ["main=A.run(8);","module A{run(n)={n==0=>42;B.run(n-1);}}","module B{run(n)=A.run(n-1);}"],
  ["module B{bar()=A.foo();}","module A{use B;foo()=42;}","main=B.bar();"],
  ["main={a[0]->42;A.get();}","module A{get()=a[0];}","buffer a[1];"],
  ["use // . }\r\n A . get as answer;main=answer();", "module A{get()={do '}';do le\"}{\"; // use B;\n42;}}",
   'module B{use A;msg="module A { use B; }";}'],
  ["main=A.v();","module A{v()=f(6);}", "module A{use B.f;}", "module B{f(x)=x*7;}"]
]
for (const files of valid) assert.equal(answer(compile(files,"wasm32",{stdlib})),42,files.join("\n"))
for (const [files,pattern] of [
  [["main=0;","main=1;"],/duplicate/],
  [["main=0;","module A{a=2;}","module A{a=3;}"],/duplicate/],
  [["main=0;","module A{} module A{}"],/duplicate/],
  [["use M;main=k;","use M.*;use M;","module M{k=42;}"],/duplicate/],
  [["use M;main=k;","use M;use M.k;","module M{k=42;}"],/duplicate/],
  [["use M;main=k;","use M.k;use M;","module M{k=42;}"],/duplicate/],
  [["use M;main=k;","use N;","module M{k=42;}","module N{k=1;}"],/duplicate/],
  [["use G[u32] as A;main=0;","module G[T]{}","module G[U]{}"],/duplicate/],
  [["main=0;","module G[T]{}","module G{}"],/duplicate/],
  [["main=0;","module A{use B;}","module B{use C;}","module C{use A;}"],/cyclic module import/],
  [["main=0;","use Missing;"],/library/],
  [["use H;main=secret;","module H{use A;}","module A{secret=42;}"],/unknown/],
  [["use H.missing;main=0;","module H{}"],/private library member/],
  [["main=0;","module A{f()=42;","}"],/unit 2:1: expected }/],
  [["f()=42",";main=f();"],/unit 1:1: expected ;/],
  [["main=0;", "module M{a()=notDefined();}"],/unit 2:1: unknown name/],
  [["main=0;","module M{\n  bad()=absent;\n}"],/unit 2:2: unknown name/],
  [["main=0;","\x1e"],/boundaries/],
  [["main=0;","\x00"],/invalid source byte/]
]) assert.throws(()=>compile(files),pattern,files.join("\n"))
assert.throws(()=>compile([example[0],example[0]]),/duplicate project path/)
assert.throws(()=>compile([{path:"one.jal",source:"\nmain=unknown;"}]),/one\.jal:2:/)
assert.throws(()=>compile("module A{}module A{}main=0;"),/duplicate/)
assert.throws(()=>compile("use A;module A{}main=0;"),/previously declared/)
assert.throws(()=>compile(Array(16385).fill("")),/16384/)

// Shared dependency, private aliases, deliberate name-hash collision (Aa/BB).
const diamond = ["use Top;main=calc(20);","module Top{calc(n)=L.f(n)+R.f(n);}",
  "module R{use BB;f(n)=add(n);}","module L{use Aa;f(n)=add(n);}",
  "module Aa{use Core;add(n)=inc(n);}","module BB{use Core;add(n)=inc(n);}",
  "module Core{inc(n)=n+1;}"]
assert.equal(answer(compile(diamond)),42)
const chain = Array.from({length:1000},(_,i)=>i ?
  "module M"+i+"{use M"+(i-1)+" as C;f(n)=C.f(n)+1;}" : "module M0{f(n)=n;}")
assert.equal(answer(compile(["main=M999.f(1);",...chain.reverse()])),1000)
// Repeating a whole-module import should not build a million bindings.
const shared = Array.from({length:1000},(_,i)=>"use Shared; get"+i+"()=k"+i+";")
const constants = shared.map((_,i)=>"k"+i+"="+i+";").join("")
assert.equal(answer(compile(["main=get999();",...shared,"module Shared{"+constants+"}"])),999)

for (const open of [()=>openNativeSession(),()=>openSession(wasm),()=>openWorkerSession(wasm)]) {
  const session = await open()
  const files = ["use B; main=twice(19);","module B{use A; twice(n)=x(n)*2;}",
    "// 价格\r\nmodule A{x(n)=n+2;}","module C{x(n)=n+4;}"].map((source,i)=>({path:i+".jal",source}))
  const check = result => eq(result.bytes,compile(files),"edit vs clean image")
  const edit = async (i,from,to) => {
    const file = files[i], at = file.source.indexOf(from)
    assert(at>=0)
    const reply = await session.editFile(file.path,Buffer.byteLength(file.source.slice(0,at)),Buffer.byteLength(from),to)
    file.source = file.source.replace(from,to)
    check(reply)
    return reply
  }
  try {
    check(await session.compile(files))
    const local = await edit(2,"2","3")
    assert(local.reused >= 2)
    assert.equal(answer(local.bytes),44)
    await edit(0,"19","5")
    await edit(2,"3","222")
    await edit(2,"价格","行\n// 更新")
    await edit(1,"2","3")
    assert.equal(answer((await edit(1,"use A","use C")).bytes),27)
    await edit(1,"use C","use A")
    await edit(2,"222","12")
    await assert.rejects(edit(2,"12","missing"),/2\.jal:3: .*unknown name/)
    check(await session.repeat())
    await assert.rejects(session.editFile("unknown",0,0,""),/Unknown project file/)
    await assert.rejects(session.editFile("0.jal",0,999,""),/outside/)
    await assert.rejects(session.editFile("0.jal",files[0].source.length,1,""),/outside/)
    await assert.rejects(session.editFile("0.jal",0,0,"\x1e"),/separator/)
    await assert.rejects(session.compile([{path:"bad.jal",source:"main=oops;"},""]),/bad\.jal:1/)
    check(await session.restart())
    await edit(0,"5","19")
    const pending = session.compile(diamond)
    const follow = session.editFile(6,diamond[6].indexOf("1"),1,"2")
    assert.equal(answer((await pending).bytes),42)
    assert.equal(answer((await follow).bytes),44)
    const layout = ["main=View.pick(Pair(7,42));","module View{pick(p:Pair)=p.y;}","record Pair(x,y);"]
    assert.equal(answer((await session.compile(layout)).bytes),42)
    for (const fields of ["y,x","x, y","y, x","x,y"]) {
      const result = await session.editFile(2,12,layout[2].length-14,fields)
      layout[2] = "record Pair("+fields+");"
      eq(result.bytes,compile(layout),"field layout")
      assert.equal(answer(result.bytes),fields.startsWith("y")?7:42)
    }
    // With more file rows than the summary cache can hold, fall back to scanning.
    const many = ["main=X.f();",...Array(2600).fill(""),"module X{f()=42;}"]
    assert.equal(answer((await session.compile(many)).bytes),42)
    assert.equal(answer((await session.editFile(many.length-1,13,2,"123")).bytes),123)
    // Buffer widths and session response fields share scratch storage.
    // Keep the sixth buffer's stride live through code generation.
    const buffers = ["main={b5[1]->42;b5[1];}",
      Array.from({length:6},(_,i)=>"buffer b"+i+"[16];").join("")]
    eq((await session.compile(buffers)).bytes,compile(buffers),"sixth buffer stride")
    eq((await session.restart()).bytes,compile(buffers),"sixth buffer after restart")
    assert.equal(answer((await session.compile("main=42;")).bytes),42)
    await assert.rejects(session.editFile(0,0,0,""),/Unknown project file/)
  } finally { await session.close() }
}

const tmp = mkdtempSync(join(tmpdir(),"jal projects "))
const win = process.platform==="win32"
function cli(action,file,args=[],status=0) {
  const cmd = win ? ["powershell.exe","-NoProfile","-File","jal.ps1"] : ["./jal"]
  const r = spawnSync(cmd[0],[...cmd.slice(1),action,file,...args],{timeout:30000})
  if (r.error) throw r.error
  assert.equal(r.status,status,r.stderr.toString())
  return r
}
try {
  const sub = join(tmp,"src")
  mkdirSync(sub)
  const manifest = join(tmp,"demo.jalproj")
  writeFileSync(manifest,"\ufeff"+example.map(f=>"src/"+f.path).join("\r\n"))
  for (const file of example) writeFileSync(join(sub,file.path),file.source)
  for (const entry of [manifest,sub]) {
    cli("check",entry)
    assert.equal(cli("run",entry).stdout.toString(),"42\n")
    const out = join(tmp,"out.wasm")
    cli("build",entry,[win?"-Target":"--target","wasm32","-o",out])
    eq(readFileSync(out),image,"CLI bytes")
    rmSync(out)
  }
  const out = join(tmp,"bad.wasm")
  writeFileSync(join(sub,"area.jal"),"module Geometry {\r\narea(s:Size)=missing; }")
  for (const op of ["build","check","run"]) {
    assert.match(cli(op,manifest,op==="build"?["-o",out]:[],65).stderr.toString(),/area\.jal:2: .*unknown name/)
    assert(!existsSync(out))
  }
  // A block-sized first input, a split path block, empty files, UTF-8
  // and trailing comments exercise the large-directory reader.
  writeFileSync(join(sub,"area.jal"),example[2].source)
  writeFileSync(join(sub,"00.jal"),"//"+"a".repeat(65534))
  for (let i=0;i<100;i++) writeFileSync(join(sub,"数据 "+i+"z".repeat(60)+".jal"),i%2?"":"// end")
  const large = join(tmp,"large.wasm")
  cli("build",sub,[win?"-Target":"--target","wasm32","-o",large])
  eq(readFileSync(large),image,"batched file reads")
  writeFileSync(join(sub,"故障.jal"),"// test\nwrong=missing;")
  for (const op of ["check","build"]) {
    assert.match(cli(op,sub,op==="build"?["-o",out]:[],65).stderr.toString(),/故障\.jal:2:/)
    assert(!existsSync(out))
  }
} finally { rmSync(tmp,{recursive:true,force:true}) }
console.log("ok  projects, 24 input orders, 8 targets, 1000 modules, native/Wasm/worker edits and CLI")
