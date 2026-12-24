import { strict as assert } from "node:assert"
import { existsSync, readFileSync as read } from "node:fs"
import { openNativeSession } from "../tools/native-session.mjs"
import { openSession } from "../web/session.mjs"

const cases = [
  ["buffer b[3];pure(n)=n+1;main={v=b;n=pure(41);n+v[1];}",42],
  ["buffer a[3];buffer b[3];fill(n)={b[0]->n;0;} main={a[0]->42;v=a;do fill(2);v[0];}",42],
  ["buffer a[3];buffer b[3];fill(n)={b[0]->n;0;}pass()=fill(2);main={v=a;each i<3{do pass();write v[i];}42;}",42],
  ["buffer a[3];buffer b[3];fill(n)={b[0]->n;0;}pass()=fill(2);main={v=b;each i<3{write v[i];do pass();}42;}",null],
  ["buffer a[3];buffer b[3];fill(n)={b[0]->n;0;}pass()=fill(2);main={v=b;do pass();v[0];}",null],
  ["buffer a[3];buffer b[3];snap()={copy a into b;0;}main={v=a;do snap();42+v[0];}",42],
  ["buffer a[3];buffer b[3];snap()={copy a into b;0;}main={v=b;do snap();42+v[0];}",null],
  ["buffer a[3];buffer b[3];r()=read into b[0..1];main={v=a;do r();42+v[0];}",42],
  ["buffer a[3];buffer b[3];r()=read into b[0..1];main={v=b;do r();42+v[0];}",null],
  ["buffer a[3];r(n)={n==0=>0;r(n-1);}main={v=a;do r(3);v[0];}",null],
  ["buffer a[3];main={v=a;do readOnly();v[0];}readOnly()=0;",null],
  ["buffer a[3];buffer b[3];module M{inc()={b[2]->1;42;}}main={v=a;M.inc()+v[0];}",42],
  ["buffer a[3];buffer b[3];module M{inc()={b[2]->1;42;}}main={v=b;M.inc()+v[0];}",null],
  ["buffer a[1];buffer b[4];main={a[0]->4;b[0:le32]->38;a[0]+b[0:le32];}",42],
  ["buffer a[1];buffer b[4];main={a[0]->42;old=a;b[0:le32]->5;old[0];}",42],
  ["buffer a[1];buffer b[4];main={a[0]->42;old=a;each i<4{b[i]->old[0];}b[3];}",42],
  ["buffer a[1];buffer b[4];main={a[0]->42;old=a;v=old;each i<4{b[i]->v[0];}b[3];}",42],
  ["buffer a[1];buffer b[4];main={old=b;b[0]->42;old[0];}",null],
  ["buffer a[1];buffer b[4];main={old=b;each i<4{b[i]->old[0];}0;}",null],
  ["buffer a[1];buffer b[4];main={old=b;each i<4{each j<4{b[j]->old[0];}}0;}",null],
  ["buffer a[1];buffer b[4];main={old=b;each i<4{each j<4{a[0]->old[j];}}0;}",0],
  ["buffer a[1];buffer b[4];main={a[0:le32];}",null],
  ["buffer a[1];buffer a[4];main=0;",null],
  ["buffer a[1610612736];buffer b[1];main=0;",null],
  ["buffer a[65539];buffer b[16];main={b[12:le32]->42;b[12:le32];}",42],
  ["buffer a[2];buffer b[20];main={n=read into b[1..18];write from b[0..19];n;}",0],
  ["buffer a[66001];buffer b[4];buffer c[5];main={n=read into b[0..4];write from c[1..5];n;}",0],
  ["buffer a[4];buffer b[1];main={old=a;n=read into b[0..1];old[0]+n;}",0],
  ["buffer a[1];buffer b[1];main={old=a;n=read into a[0..1];old[0]+n;}",null],
  ["buffer a[1];buffer b[4];get()=b[0:le32];main={b[0:le32]->42;get();}",42],
  ["buffer a[1];buffer b[4];main={old=b;old2=old; each i<4{a[0]->old2[i];}0;}",0],
  ["buffer a[1];buffer b[4];main={old=b;old2=old; b[0]->41;old2[0];}",null],
  ["buffer x[4];buffer y[4];main={x[2]->42;copy x into y;x[2]->1;y[2];}",42],
  ["buffer x[4];buffer y[4];main={x[2]->42;v=x;copy v[1..4] into y[0];x[2]->4;y[1];}",42],
  ["buffer b[6];main={b[0:le32]->0x002a_0201;copy b[0..4] into b[1];b[3];}",42],
  ["buffer b[6];main={b[1:le32]->0x002a_0201;copy b[1..5] into b[0];b[2];}",42],
  ["buffer x[42];main=x.size;",42],
  ["buffer a[10];buffer b[36];main={v=b;v.size+a.size-4;}",42],
  ["buffer b[6];main={copy b[6..6] into b[6];42;}",42],
  ["buffer a[10];buffer b[64];main={v=b;copy a into b;v[0];}",null],
  ["buffer a[10];buffer b[64];main={v=b;copy a into v;0;}",null],
  ["buffer a[10];main={v=a;copy v into a;v[1];}",null],
  ["buffer a[10];main={copy a;0;}",null],
  ["buffer a[10];main=a.width;",null],
  ["copy(n)=n+1;main=copy(41);",42],
  ["buffer a[5];buffer b[9];main={v=a;a[1]->12;v.size;}",null],
  ["buffer a[10];buffer b[8192];main={b[7]->42;copy b[6..8] into a[6];a[7];}",42]
]
const buffers = Array.from({length:32}, (_,i) => "buffer r" + i + "[1];").join("")
cases.push(
  [buffers + "main={r31[0]->42;v=r31;each i<4{r0[0]->v[0];}r0[0];}",42],
  [buffers + "main={r31[0]->42;v=r31;each i<4{r31[0]->v[0];}r0[0];}",null],
  [buffers + "buffer extra[1];main=0;",null],
  ["buffer x[4];main={copy x[0..true] into x;0;}",null],
  ["buffer x[4];main={copy x[0..2] into x[false];0;}",null],
  ["buffer x[4];main={copy x[0..2] into x[0..2];0;}",null],
  ["buffer x[4];main={v=x;copy v[0..2] into x[2];42;}",42],
  ["buffer x[4];main={v=x;each i<2{copy v[0..2] into x[2];}0;}",null],
  ["buffer x[4];main={copy x[0..2] into q;0;}",null],
  ["buffer x[4];main={copy x[0..2] into x[2] 0;}",null],
  ["buffer x[4];main={v=x;copy v[0..0] into x;0;}",0],
  ["buffer a[2];buffer b[4];main={a[1]->2;b[0:le32]->40;b[0:le32]+a[1];}",42]
)

// The constant-length lowering must leave both flanking bytes intact,
// even at unaligned addresses and for a tail of one to three bytes.
for (const n of [1,2,3,4,5,7,8,15,16,17,31,32,33,127,256,257,4096,4097,65536,65541]) {
  const decl = "buffer pad[3];buffer a[" + n + "];buffer b[" + (n+1) + "];"
  const initialize = "pad[2]->5;a["+(n-1)+"]->34;b["+n+"]->3;"
  const check = "a["+(n-1)+"]->0;pad[2]+b["+(n-1)+"]+b["+n+"];"
  cases.push([decl+"main={"+initialize+"copy a into b;"+check+"}",42])
}
cases.push(
  ["buffer a[3];main={a[2]->42;copy a into a;a[2];}",42],
  ["buffer a[3];buffer b[4];main={a[2]->42;v=a;copy v[0..3] into b[0];b[2];}",42],
  ["buffer a[4];buffer b[5];z()={b[4]->21;0;}main={a[2]->21;copy a[z()..4] into b;b[2]+b[4];}",42],
  ["buffer a[4];buffer b[5];z()={b[4]->21;0;}main={a[2]->21;copy a[0..4] into b[z()];b[2]+b[4];}",42]
)

function expected(mode, lo, hi, at) {
  if (mode > 4 || (mode < 4 && (lo > hi || hi > 32 || at > 32 || hi-lo > 32-at))) return null
  const bytes = Buffer.from(Array.from({ length:64 }, (_, i) => i).concat([99,100]))
  const from = mode >= 2 ? 32 : 0
  const to = mode & 1 ? 32 : 0
  if (mode === 4) bytes.copy(bytes, 32, 0, 32)
  else bytes.copy(bytes, to + at, from + lo, from + hi)
  return bytes
}

export async function verifyStorage({ all, build, compile, execute, format, run, host,
                                      directCompile, seedCompile, selfWasm, nativeCompiler }) {
  for (const [text, result] of cases) {
    if (result === null) {
      let message
      assert.throws(() => directCompile(text), error => {
        message = error.message
        return error instanceof SyntaxError
      }, text)
      assert.throws(() => seedCompile(text), error => error instanceof SyntaxError && error.message === message, text)
    } else {
      for (const release of [false, true]) {
        const b = build(text, "wasm32", {release})
        assert.deepEqual(b, Buffer.from(compile(text, "wasm32", {release})))
        assert.equal(execute(b)[0], result, text)
      }
    }
  }
  const full = "buffer a[37];buffer b[39];main={a[36]->42;copy a into b;b[36];}"
  for (const target of all) {
    const plain = build(full, target, {release:true})
    const proven = build(full.replace("a into b","a[0..37] into b[0]"),target,{release:true})
    assert.deepEqual(plain, proven)
    const dynamic = build(full.replace("a into b","a[0..read] into b[0]"),target,{release:true})
    if (target==="wasm32" || target.startsWith("linux-")) assert(plain.length<dynamic.length)
    if (target==="wasm32") {
      assert.equal(execute(dynamic,[37])[0],42)
      assert.equal(execute(dynamic,[36])[0],0)
      assert.throws(()=>execute(dynamic,[38]),WebAssembly.RuntimeError)
    }
  }
  const source = read("tests/copy-ranges.jal", "utf8")
  const regular = read("tests/storage.jal", "utf8")
  const trimmed = source.replace(/^buffer unused.*$|^dead.*$/gm, "")
  for (const target of all) {
    for (const [text, release] of [[regular,false], [source,false], [source,true]]) {
      const bytes = build(text, target, {release})
      format(target, bytes)
      assert.deepEqual(bytes, Buffer.from(compile(text, target, {release})))
      // Compare live code under the same instruction-selection settings.
      if (release) assert.deepEqual(bytes, build(trimmed, target, {release}))
    }
  }
  const local = existsSync("bin/copy-ranges") && existsSync("bin/storage")
  if (local) {
    assert.deepEqual(read("bin/copy-ranges"), build(source, host, {release:true}))
    assert.deepEqual(read("bin/storage"), build(regular, host))
  }
  const storage = build(regular, "wasm32")
  for (const length of [0,1,123,4094,4095,4096,8191]) {
    const data = Buffer.from(Array.from({length}, (_,i) => (i * 73) & 255))
    const input = Buffer.concat([Buffer.of(0), data])
    const answer = Buffer.concat([Buffer.of(170,187), Buffer.from("305419896\n"),data.subarray(0,4095), Buffer.of(120,187,170)])
    assert.deepEqual(execute(storage, input), [0,answer])
    if (local) assert.deepEqual(run("bin/storage",input).stdout,answer)
  }
  for (const mode of [1,2,3,4,5]) {
    assert.throws(() => execute(storage,[mode]), WebAssembly.RuntimeError)
    if (local) assert.equal(run("bin/storage",Buffer.of(mode),71).stdout.length,0)
  }
  let actual = Buffer.alloc(66), count = 0, i, n, input, runs = 0
  const mod = new WebAssembly.Module(build(source, "wasm32", {release:true}))
  const instance = new WebAssembly.Instance(mod, {env: {
    read: () => input[i++] ?? 256,
    write: byte => { actual[n++] = byte }
  }})
  function trial(mode, lo, hi, at, native) {
    input = Buffer.of(mode, lo, hi, at)
    const wanted = expected(mode,lo,hi,at)
    i = n = 0
    if (wanted) {
      assert.equal(instance.exports.main(),0)
      assert.equal(n,66)
      assert.deepEqual(actual, wanted)
    } else {
      assert.throws(() => instance.exports.main(), WebAssembly.RuntimeError)
      assert.equal(n,0)
    }
    if (native && local) {
      const out = run("bin/copy-ranges",input,wanted ? 0 : 71).stdout
      assert.deepEqual(out,wanted ?? Buffer.alloc(0))
      ++runs
    }
    ++count
  }
  for (let mode=0;mode<4;mode++) {
    for (let lo=0;lo<=32;lo++) for (let hi=lo;hi<=32;hi++) {
      for (let at=0;at+hi-lo<=32;at++) trial(mode,lo,hi,at,count%547===0)
    }
    for (const [lo,hi,at] of [[0,32,1],[0,33,0],[3,1,0],[0,0,33],[32,32,32],[0,32,0],[1,31,0],[0,31,1]]) {
      trial(mode,lo,hi,at,true)
    }
  }
  for (let mode=4;mode<9;mode++) trial(mode,0,0,0,true)

  const sessionModule = await WebAssembly.compile(selfWasm)
  for (const target of all) {
    const sessions = [await openSession(sessionModule, target)]
    if (nativeCompiler) sessions.push(openNativeSession(target))
    for (const session of sessions) {
      let text = source
      try {
        await session.compile(text)
        for (const [from,to] of [["65541","65545"],["32 + i","37 + i"],["first[read..read]","second[read..read]"],["4096","1"],["copy first into second","copy first[0..31] into second"],
                                 ["[0..31]","[0..32]"],["first[0..32] into second","first into first"]]) {
          const pos = text.indexOf(from)
          assert(pos >= 0)
          text = text.replace(from,to)
          const after = await session.edit(pos,from.length,to)
          assert.deepEqual(Buffer.from(after.bytes), build(text,target))
        }
        // Change only which owner is written. The signature, instruction
        // count and every caller's source are unchanged.
        const effect = "buffer a[2];buffer b[2];set(x)={b[0]->x;0;}pass()=set(8);main={v=a;do pass();42+v[0];}"
        const good = await session.compile(effect)
        const mutate = effect.indexOf("b[0]->")
        await assert.rejects(session.edit(mutate,1,"a"), /conflict/)
        const recovered = await session.repeat()
        assert.deepEqual(Buffer.from(recovered.bytes), Buffer.from(good.bytes))
        const update = await session.edit(effect.indexOf("42+"),2,"41")
        assert.deepEqual(Buffer.from(update.bytes),build(effect.replace("42+","41+"),target))
        const changed = await session.edit(effect.indexOf("v=a")+2,1,"a")
        assert.deepEqual(Buffer.from(changed.bytes),Buffer.from(update.bytes))
        await assert.rejects(session.edit(effect.indexOf("v=a")+2,1,"b"), /conflict/)
      } finally { await session.close() }
    }
  }
  console.log("ok ", cases.length, "storage cases,",count,"copy transfers and traps,",runs,"native copy runs")
}
