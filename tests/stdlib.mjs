import { strict as assert } from "node:assert"
import { readFileSync as read, readdirSync, existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { createHash } from "node:crypto"
import { runChild } from "./child.mjs"
import { wasmRunner } from "../web/wasm-transport.mjs"
import { openCompiler, joinSources, mayUseStandard, standardHeader, targets } from "../web/compiler.mjs"
import { openSession, openWorkerSession } from "../web/session.mjs"
import { openNativeSession } from "../tools/native-session.mjs"
import { machine } from "./isa/host.mjs"
import { verifyOwnership } from "./ownership.mjs"
import { verifyCollections } from "./collections.mjs"
import { verifyExact } from "./exact.mjs"
import { verifyGraphemes } from "./graphemes.mjs"
import { verifyTextConsole } from "./text-console.mjs"
import { verifySystemSessions } from "./system-sessions.mjs"
import { verifySystem } from "./system.mjs"
import { verifyPaths } from "./stdlib-paths.mjs"
import { verifyStandardOrders } from "./standard-orders.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const bytes = path => read(root + path)
const code = path => bytes("examples/standard/" + path).toString()
const stdlib = bytes("stdlib/Std.jalpkg")
const opts = {stdlib}
const host = root + "bin/jalc" + (process.platform === "win32" ? ".exe" : "")
function execute(image, input = "") {
  const data = Buffer.from(input), out = []
  let at = 0
  const app = new WebAssembly.Instance(new WebAssembly.Module(image), {env:{
    read: () => data[at++] ?? 256, write: b => out.push(b & 255)
  }})
  return [app.exports.main() >>> 0, Buffer.from(out).toString()]
}
function checkStdHints() {
  // Compare byte offsets, including views that start in the middle of a
  // word and tokens straddling either end of a group.
  const match = /Std|Big|Dec|\?[a-zA-Z_]|[0-9a-fA-F_]{32}/
  function check(b) {
    const expected = match.test(b.toString("latin1"))
    assert.equal(mayUseStandard(b), expected)
    assert.equal(mayUseStandard(new Uint8Array(b.buffer, b.byteOffset, b.length)), expected)
  }
  for (const token of ["Std", "Big", "Dec", "St", "Bi", "De", "?x", "?_", "?A", "?9", "?", "Z".repeat(33),
                       "09_Af".repeat(6)+"_", "aF_0".repeat(8), "1".repeat(33)]) {
    for (let i=0; i<100; i++) {
      const data = Buffer.from("Std" + " ".repeat(i) + token + " ".repeat(65) + "Big")
      check(data.subarray(3, 3+i+token.length))
      check(data.subarray(3, -3))
    }
  }
  // Include every possible byte at each lane, not just ASCII programs.
  for (let b=0; b<256; b++) {
    for (let i=0; i<4; i++) {
      const bytes = Buffer.alloc(101, 0x20)
      bytes.fill(0x5f, 36+i, 68+i)
      bytes[63] = b
      check(bytes)
      bytes[63] = 0
      bytes[12+i] = b
      bytes.write("td", 13+i)
      check(bytes)
    }
  }
}

export async function verifyStdlib({directCompile, seedCompile, selfWasm, format}) {
  checkStdHints()
  function compile(source, target = "wasm32", options = opts) {
    const image = directCompile(source, target, options)
    assert.deepEqual(image, seedCompile(source, target, options), target)
    return image
  }
  function check(source, expected, output = "", input = "") {
    for (const release of [false,true]) {
      assert.deepEqual(execute(compile(source, "wasm32", {stdlib,release}), input),
        [expected,output], source)
    }
  }
  function invalid(source, pattern, options = opts) {
    let message
    for (const build of [directCompile,seedCompile]) {
      assert.throws(() => build(source, "check", options), err => {
        assert(err instanceof SyntaxError)
        assert.match(err.message, pattern)
        if (message) assert.equal(err.message, message)
        message = err.message
        return true
      })
    }
    if (existsSync(host)) {
      const header=standardHeader(options.stdlib)
      const input=Buffer.concat([header,Buffer.from("?"),joinSources(Array.isArray(source)?source:[source])])
      const result=runChild(host,[],input)
      assert.equal(result.status,65)
      assert.equal(result.stdout.toString().trim(),message)
    }
  }
  // A packaged command may always send S, even when the cheap JS filter
  // would omit it. Exercise every word boundary and each alignment of the
  // shortest integer beyond the signed 128-bit range. A dirty package
  // must not affect a program that never asks for its declarations.
  const raw=wasmRunner(new WebAssembly.Module(selfWasm))
  const pkg=standardHeader(stdlib), tag=Buffer.from("b")
  for (const [source,alignments] of [
    ["main={x=0x80000000000000000000000000000000;x==x=>42;0;}",32],
    ["main={x=0x8_0_0000_0000_0000_0000_0000_0000_0000_00;x==x=>42;0;}",32],
    ["main={x=BigInt(9);x==x=>42;0;}",4],
    ["main={x=Decimal(0.3);x==x=>42;0;}",4],
    ["main=Math.max(5,42);use Std.Math;",4],
    ["use Std;main=Math.max(5,42);",4],
  ]) {
    const reference=Buffer.from(compile(source))
    assert.equal(execute(reference)[0],42)
    for(let i=0;i<alignments;i++){
      const input=Buffer.from(" ".repeat(i)+source)
      const result=raw.run([pkg,tag,input])
      assert.equal(result.status,0,source+" offset "+i)
      assert(reference.equals(result.bytes),source+" offset "+i+" produced different code")
    }
  }
  for(const tail of ["","S","St","123456789abcdef_".repeat(2),"Std","Big","Dec"]){
    const input=Buffer.from("main=42;//"+tail)
    const result=raw.run([standardHeader(Buffer.from("bad")),tag,input])
    assert.equal(result.status,0)
    assert.deepEqual(execute(result.bytes),[42,""])
  }
  const catalogue = JSON.parse(bytes("stdlib/Std.index.json"))
  assert.equal(catalogue.bytes,stdlib.length)
  assert.equal(catalogue.sha256,createHash("sha256").update(stdlib).digest("hex"))
  const sources = readdirSync(root+"stdlib/src").filter(path=>path.endsWith(".jal"))
    .map(path=>"Std."+bytes("stdlib/src/"+path).toString().match(/^module ([\w.]+) /)[1])
  assert.deepEqual(Object.keys(catalogue.modules).sort(),sources.sort())
  for (const name of ["Paths","RealIO","Roots","SystemRoots","Primes","Polynomial","Equations"])
    assert.ok(catalogue.modules["Std."+name], name)
  for (const [module,{functions}] of Object.entries(catalogue.modules)) {
    const names=functions.map(fn=>fn.split("(")[0])
    assert.equal(new Set(names).size,names.length)
    const src=names.map((name,i)=>`use ${module}.${name} as fn${i};`).join("\n")+"\nmain=0;"
    assert.equal(compile(src,"check").length,0,module)
    assert.equal(compile(`use ${module}.*; main=0;`,"check").length,0,module)
  }
  const sessions=[(options=opts)=>openSession(selfWasm,"wasm32",options)]
  if (existsSync(host)) sessions.push((options=opts)=>openNativeSession("wasm32",options))
  await verifySystem({compile,invalid,format})
  await verifySystemSessions(selfWasm,directCompile,stdlib,existsSync(host))
  await verifyPaths({compile, check, invalid, execute, stdlib, code, sessions, raw,
    worker:options=>openWorkerSession(selfWasm,"wasm32",options)})
  await verifyStandardOrders({compile, execute, stdlib, code, host, sessions})
  verifyTextConsole({compile,check,invalid,execute,stdlib,code})
  verifyCollections({compile,check,invalid,execute,stdlib,code})
  verifyExact({compile, check, invalid, execute, stdlib, code})
  verifyOwnership({compile, check, invalid, execute, stdlib})
  const units = [code("00-main.jal"),code("90-imports.jal")]
  const paths = [code("path/main.jal"),code("path/imports.jal")]
  const core = [code("core/main.jal"),code("core/imports.jal")]
  for (const [name, tag] of Object.entries(targets)) {
    for (const release of [false,true]) {
      const options = {stdlib,release}
      const small = compile(units, name, options)
      assert.deepEqual(compile([...units].reverse(), name, options), small)
      assert.deepEqual(compile([units[0].replace("max(", "Math.max("), "use Std.Math;"], name, options), small)
      const grouped = compile(paths, name, options)
      assert.deepEqual(compile([...paths].reverse(), name, options), grouped)
      assert.deepEqual(compile([paths[0],"use Std.IO.Console;use Std.IO.Path;"], name, options), grouped)
      const combined = compile(core, name, options)
      const dynamic="main=Math.max(read,42);"
      assert.deepEqual(compile("use Std;"+dynamic,name,options),
        compile("use Std.Math;"+dynamic,name,options),name+" group emitted unrelated code")
      if (name !== "wasm32" && name !== "macos-system" && name !== "check") {
        const run = machine(name,Buffer.from(combined))
        const result = run(Buffer.from("3\n4294967295\n5\n"),{chunk:2})
        assert.equal(result.status, 0, name)
        assert.equal(result.stdout.toString(), "4294967295\n")
      }
      if (existsSync(host)) {
        const input = Buffer.concat([standardHeader(stdlib),Buffer.from((release?"R":"")+tag),joinSources(core)])
        const result = runChild(host, [], input)
        assert.equal(result.status,0)
        assert.deepEqual(result.stdout,Buffer.from(combined))
      }
    }
  }
  for (const [example,inputs] of [
    ["trim",["112","0","4294967295","4294967296","","3a","0".repeat(256)+"112"]],
    ["reserve",[Buffer.of(3,6,5),Buffer.of(0,255,1),""]]
  ]) {
    const original = compile(code("../" + example + ".jal"))
    const updated = compile(code("compat/" + example + ".jal"))
    for (const input of inputs) assert.deepEqual(execute(updated,input),execute(original,input))
  }
  check(units, 0, "5\n")
  check(core, 0, "4294967295\n", "3\r\n4294967295\n42")
  check(core, 75, "", "4294967296\n")
  check(core, 75, "", "1\n".repeat(9))
  check(core, 66, "", "")
  check(core, 65, "", Buffer.of(0xc0,0x80,10))
  const math = "use Std.Math;"
  check("main=M.max(0,42); use // comment\n Std . Math as M;",42)
  check(math+math+"main=Math.max(42,3);",42)
  check("use Std.Math.max as f; main=f(3,42);",42)
  check("use Std.Math as value; use Std.Convert; main=Convert.parseU32(\"42\")?;",42)
  check("module Std { n=42; } use Std.n;main=n;",42)
  check("module Std { Math=40; } use Std as Local; use Local.Math as n; use ::Std.Math as M; main=M.max(n,2)+2;",42)
  check('main={write "use Std.Math;";0;} // use Std.Math;',0,"use Std.Math;")
  invalid("module Std { Math=2; }"+math+"main=0;",/ambiguous Std/)
  invalid(math+"main=max(3,5);",/unknown name/)
  invalid("main=Math.max(3,5);",/unknown name/)
  invalid("use Std.Math as M;main=Math.max(3,5);",/unknown name/)
  invalid("use Std.Math.none;main=0;",/member/)
  invalid("use Std.Math as M;use Std.Text as M;main=0;",/duplicate/)
  invalid("use Std.Math;\nmain=notFound;",/line 2:/)
  invalid("use Std.IO.Math;main=0;",/library/)
  invalid(math+"main=0;",/missing Std package/,{})
  invalid(math+"main=0;",/damaged Std package/,{stdlib:stdlib.subarray(0,-1)})
  const old = Buffer.from(stdlib); old[3] = 51
  invalid(math+"main=0;",/incompatible Std package/,{stdlib:old})
  assert.deepEqual(compile("main=42;","wasm32",{stdlib:old}), compile("main=42;","wasm32",{}))
  const maxCall = math+"main=Math.max(read,42);"
  const releaseOptions = {stdlib,release:true}
  assert.deepEqual(compile(maxCall,"wasm32",releaseOptions),
    compile("use Std.Text;"+maxCall,"wasm32",releaseOptions))
  for (const release of [false,true]) {
    const image = compile(math+`buffer a[5];main={
        read into a[0..5] != 5 => 66;
        n=a[0:le32];
        print Math.sqrt(n);
        v=Math.pow(n,a[4])?;
        print v;
        0;
    }`, "wasm32", {stdlib, release})
    const input = Buffer.alloc(5)
    for (const n of [0,1,2,3,4,5,16,255,256,65535,65536,2147483647,4294967295]) {
      input.writeUInt32LE(n)
      for (const k of [0,1,2,3,4,7,8,31,32,33,255]) {
        input[4] = k
        const value = BigInt(n) ** BigInt(k)
        const overflow = value > 4294967295n
        const output = Math.floor(Math.sqrt(n))+"\n"+(overflow ? "" : value+"\n")
        assert.deepEqual(execute(image,input),[overflow ? 75 : 0,output])
      }
    }
  }
  check(math+"main=Math.pow(2,32) catch e => e;",75)
  check(math+"main=Math.clamp(3,5,4) catch e => e;",65)
  check(math+"main=Math.sqrt(4294967295);",65535)
  check(math+"main=Math.pow(0,0)?;",1)
  check("value=4294967295 +% 1;main=value +% (0 -% 1) *% (read +% 1);",4294967294,"",[1])
  invalid("main=true +% false;",/type mismatch/)
  invalid("main={fit 2 +% 1 == ?x => x;0;}",/./)
  check('use Std.Convert;buffer b[2];main={b[0]->42;do Convert.formatInto(edit b,100) catch e=>e;b[0];}',42)
  // Decimal capacity and the first failing digit, including leading zeros.
  {
    const values=[0,1,2,42,4294967295,...Array.from({length:9},(_,i)=>10**(i+1)).flatMap(v=>[v-1,v,v+1])]
    const lines=values.map(n=>"do show("+n+")?;").join("\n")
    check('use Std.Convert;buffer buf[10];'+
      'show(x)?={n=Convert.formatInto(edit buf,x)?;print n;print Convert.parseU32(buf[0..n])?;0;}'+
      'main={'+lines+'0;}',0,values.map(n=>String(n).length+"\n"+n+"\n").join(""))
    for(const [src,result] of [["00000000000042",42],["4294967296a",75],["429496729x6",65],["-1",65],[" 1",65]])
      check('use Std.Convert;main=Convert.parseU32("'+src+'")?;',result)
  }
  // CRLF is a single grapheme. A later combining mark can prevent an
  // ASCII delimiter from being a cluster. Errors leave the output intact.
  check('use Std.Text;buffer a[4]:Text.Range;main={'+
    'print Text.splitInto(edit a,",x,,",",")?;'+
    'each r in a {print r.start;print r.end;}'+
    'print Text.splitInto(edit a,"a\\r\\nb","\\r")?;'+
    'print Text.splitInto(edit a,"a\\r\\nb","\\n")?;'+
    'print Text.splitInto(edit a,""," ")?;'+
    'Text.splitInto(edit a,"a,\\xcc\\x81b",",")?;}',1,"4\n0\n0\n1\n2\n3\n3\n4\n4\n1\n1\n1\n")
  check('use Std.Text;buffer a[1]:Text.Range;main={a[0]->Text.Range(21,42);'+
    'print Text.splitInto(edit a,"x x"," ") catch e=>e;'+
    'print Text.splitInto(edit a,"x x\\xff"," ") catch e=>e;'+
    'print a[0].start;a[0].end;}',42,"75\n65\n21\n")
  check('use Std.Convert;main=Convert.parseU32("12a")?;',65)
  check('use Std.Convert;main=Convert.parseU32("")?;',65)
  check('use Std.Memory;buffer b[5];main={do Memory.copy(edit b,"abcde")?; do Memory.move(edit b,1,0,4)?; write b;do Memory.move(edit b,0,1,4)?;write b;0;}',0,"aabcdabcdd")
  check('use Std.Memory;buffer b[2];main={do Memory.fill(edit b,42)?;do Memory.move(edit b,1,0,2) catch e=>e;b[1];}',42)
  check('use Std.IO.Console;buffer b[2];main={print Console.readLineInto(edit b) catch e=>e;print Console.readLineInto(edit b)?;write b;0;}',0,"75\n2\n42","long\n42\r\n")
  check('use Std.Text;main={print Text.length("你👍🏽好")?;print Text.codePointCount("你👍🏽好")?;Text.find("你👍🏽好","好")?;}',2,"3\n4\n")
  check('use Std.Text;main=Text.find("á","a")?;',66)
  check('use Std.Text;main=Text.length("\\xed\\xa0\\x80")?;',65)
  check('use Std.Text;buffer a[3]:Text.Range;main={print Text.splitInto(edit a,"你,,👩‍💻",",")?;print a[1].start; a[2].end;}',16,"3\n4\n")
  const replace = 'Text.replaceInto(edit b,"你好，{{name}}👍🏽！","{{name}}","Jalium")'
  check('use Std.Text;buffer b[26];main noalloc={n='+replace+'?;write b;n;}',26,"你好，Jalium👍🏽！")
  check('use Std.Text;buffer b[25];main noalloc={b[0]->42;print '+replace+' catch e=>e;b[0];}',42,"75\n")
  const prefix = "use Std.Collections as C;buffer a[4]:u32;main noalloc={"
  check(prefix+"do C.append(edit a,2)?;do C.insert(edit a,0,42)?;C.removeAt(edit a,0)?;}",42)
  check(prefix+"do C.push(edit a,1)?;do C.push(edit a,42)?;C.pop(edit a)?;}",42)
  check(prefix+"do C.enqueue(edit a,1)?;do C.enqueue(edit a,2)?;do C.dequeue(edit a)?;do C.enqueue(edit a,42)?;do C.dequeue(edit a)?;C.dequeue(edit a)?;}",42)
  check(prefix+"do C.put(edit a,1,5)?;do C.put(edit a,1,42)?;do C.put(edit a,2,7) catch e=>e;C.get(a,1)?;}",42)
  check(prefix+"do C.add(edit a,42)?;do C.add(edit a,42)?;print C.size(a)?;C.at(a,0)?;}",42,"1\n")
  check(prefix+"C.pop(edit a)?;}",66)
  invalid(prefix+"b=a[0..4];do C.push(edit b,1)?;0;}",/edit|read-only/)
  const empty = await openSession(selfWasm)
  try {
    await assert.rejects(empty.compile(math+"main=0;"), /missing Std package/)
    const local = "module StXd{Math=42;}use StXd.Math;main=Math;"
    await empty.compile(local)
    await assert.rejects(empty.edit(local.lastIndexOf("X"),1,""), /missing Std package/)
    assert.equal(execute((await empty.repeat()).bytes)[0],42)
  } finally { await empty.close() }
  await verifyGraphemes(compile,stdlib)
  for (const open of [
    () => openSession(selfWasm,"wasm32",opts),
    () => openWorkerSession(selfWasm,"wasm32",opts),
    ...existsSync(host)?[() => openNativeSession("wasm32",opts)]:[]
  ]) {
    const session = await open()
    try {
      const src = "main=Math.max(3,5);"+math
      const edited = src.replace("5","7")
      const image = compile(edited)
      assert.deepEqual(Buffer.from((await session.compile(src)).bytes),Buffer.from(compile(src)))
      assert.deepEqual(Buffer.from((await session.edit(src.indexOf("5"),1,"7")).bytes),Buffer.from(image))
      await assert.rejects(session.edit(src.indexOf("use"),math.length,""),/unknown name/)
      assert.deepEqual(Buffer.from((await session.repeat()).bytes),Buffer.from(image))
      assert.deepEqual(Buffer.from((await session.restart()).bytes),Buffer.from(image))
      await assert.rejects(session.compile("main=Math.max(3,5);"),/unknown name/)
      assert.deepEqual(Buffer.from((await session.compile(core)).bytes),Buffer.from(compile(core)))
      // No explicit import. A small edit turns an ordinary initializer
      // into a BigInt and the session must supply the package on that edit.
      const initial = "main={x=1234567890123456789012345678901;x>x=>1;0;}"
      const offset = initial.indexOf(";")
      const extra = "2345678901234"
      await session.compile(initial)
      const big = await session.edit(offset,0,extra)
      const full = compile(initial.slice(0,offset)+extra+initial.slice(offset))
      assert.deepEqual(Buffer.from(big.bytes),Buffer.from(full))
      assert.deepEqual(execute(big.bytes),[0,""])
      assert.deepEqual(Buffer.from((await session.restart()).bytes),Buffer.from(full))
      const queue = "use Std.Collections as C;main={a=C.queue(1)?;do C.queueEnqueue(a,1)?;do C.queueEnqueue(a,2)?;C.count(a)?;}"
      const auto = await session.compile(queue)
      assert.deepEqual(execute(auto.bytes),[2,""])
      const fixed = await session.edit(queue.indexOf("queue("),5,"fixedQueue")
      assert.deepEqual(Buffer.from(fixed.bytes),Buffer.from(compile(queue.replace("queue(","fixedQueue("))))
      assert.deepEqual(execute(fixed.bytes),[75,""])
      assert.deepEqual(Buffer.from((await session.restart()).bytes),Buffer.from(fixed.bytes))
      const copy = "use Std.Memory as M;main={a=M.allocate(2)?;v=a;M.at(v,1)?;}"
      const managed = compile(copy)
      assert.deepEqual(Buffer.from((await session.compile(copy)).bytes), Buffer.from(managed))
      await assert.rejects(session.edit(copy.indexOf("v=a")+1,0,":"), /ownership/)
      assert.deepEqual(Buffer.from((await session.repeat()).bytes), Buffer.from(managed))
      const moved = copy.replace("v=a","v=M.slice(a,0,1)?")
      const changed = await session.edit(copy.indexOf("v=a")+2,1,"M.slice(a,0,1)?")
      assert.deepEqual(Buffer.from(changed.bytes), Buffer.from(compile(moved)))
      assert.equal(execute(changed.bytes)[0],75)
      assert.deepEqual(Buffer.from((await session.restart()).bytes), Buffer.from(changed.bytes))
    } finally { await session.close() }
  }
  // This expression fills register-planner scratch past the parser's
  // package fields. A new Wasm entry (including repeat) must retain the
  // committed package and patch only the helper, as the native loop does.
  {
    const target = "macos-arm64"
    const body = "use Std;long(n)={v:=n;" + "v->(v^1)+%17;v->(v^2)+%21;".repeat(4) +
      "v;}helper(x)=x+5;main=helper(Math.max(long(read),10));"
    const before = Buffer.from(compile(body, target))
    const after = Buffer.from(compile(body.replace("x+5", "x+6"), target))
    assert.notDeepEqual(before, after)
    for (const open of [
      () => openSession(selfWasm,target,opts),
      () => openWorkerSession(selfWasm,target,opts),
      ...existsSync(host) ? [() => openNativeSession(target,opts)] : []
    ]) {
      const session = await open()
      try {
        assert.deepEqual(Buffer.from((await session.compile(body)).bytes), before)
        for (const [digit,previous,expected] of [["6",before,after],["5",after,before]]) {
          assert.deepEqual(Buffer.from((await session.repeat()).bytes), previous)
          const result = await session.edit(body.indexOf("x+5")+2,1,digit)
          assert.equal(result.reused, 2)
          assert.equal(result.backend, "patch")
          assert.deepEqual(Buffer.from(result.bytes), expected)
        }
      } finally { await session.close() }
    }
  }
  // Editing a binding without changing the application body or signature
  // must invalidate its call site. The host can reuse its original buffer.
  for (const tag of Object.keys(targets)) {
    const options = {stdlib:Buffer.from(stdlib)}
    const src = "main=apply(3,42); use Std.Math.max as apply;"
    const a = Buffer.from(compile(src, tag))
    const b = Buffer.from(compile(src.replace("max","min"), tag))
    const plain = Buffer.from(compile("main=3;", tag))
    for (const open of [
      () => openSession(selfWasm,tag,options),
      () => openWorkerSession(selfWasm,tag,options),
      ...existsSync(host) ? [() => openNativeSession(tag,options)] : []
    ]) {
      options.stdlib.set(stdlib)
      const session = await open()
      options.stdlib.fill(0)
      try {
        assert.deepEqual(Buffer.from((await session.compile(src)).bytes),a)
        assert.deepEqual(Buffer.from((await session.edit(src.indexOf("max"),3,"min")).bytes),b)
        assert.deepEqual(Buffer.from((await session.restart()).bytes),b)
        assert.deepEqual(Buffer.from((await session.edit(src.indexOf("max"),3,"max")).bytes),a)
        assert.deepEqual(Buffer.from((await session.compile("main=3;")).bytes),plain)
      } finally { await session.close() }
    }
  }
  console.log("ok  Std package, "+sources.length+" modules, aliases, errors, wrapping, sessions and targets")
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const selfWasm = bytes("bin/jalc.wasm")
  await verifyStdlib({selfWasm, directCompile:await openCompiler(selfWasm),
    seedCompile:await openCompiler(bytes("bin/j0.wasm"),bytes("bin/jalc.j0"))})
}
