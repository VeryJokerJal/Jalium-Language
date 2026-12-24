import { strict as assert } from "node:assert"
import { existsSync, readFileSync as read } from "node:fs"
import { openNativeSession } from "../tools/native-session.mjs"
import { openSession } from "../web/session.mjs"

const cases = [
  ["record Clip(x,y);buffer rows[32]:Clip; main={rows[2]->Clip(10,32);v=rows[2];v.x+rows[2].y;}",42],
  ["record Clip(x,y);buffer rows[32]:Clip;main={rows[31].y->42; rows[31].y;}",42],
  ["buffer t[2]:u32; main={t[1]->0x11223344;t[0]->3;t[1];}",287454020],
  ["buffer mem[3];record Clip(x,y);buffer rows[32]:Clip;buffer a[32]:Clip;main={mem[2]->1; rows[1]->Clip(10,32);copy rows[0..2] into a[1];copy a[2..3] into rows[0];rows[0].x+rows[0].y+mem[2];}",43],
  ["record Clip(x,y);buffer rows[32]:Clip;main={rows[0]->Clip(10,32);copy rows[0..31] into rows[1];rows[1].y+rows[1].x;}",42],
  ["record R(x,y); buffer data[9]:R;main={v=data; v[8].y+v.size;}",9],
  ["record R(x,y); buffer data[9]:R; main={v=data; data[0].x->1;v[0].x;}",null],
  ["record R(x);buffer data[9]:R;main={data[0]->42;0;}",null],
  ["record R(x);buffer data[9]:R;main={data[0].z;}",null],
  ["buffer a[4];buffer b[4]:u32;main={copy a into b;0;}",null],
  ["buffer a[4]:u32;main={a[0:le32];}",null],
  ["buffer a[4]:u32;main={read into a[0..1];}",null],
  ["buffer a[402653185]:u32;main=0;",null],
  ["buffer a[7]:Bogus;main=0;",null],
  ["f()=42;buffer a[6];main=f();",null],
  ["record R(x,y);buffer a[1]:R; f(r:R)=r.x+r.y; main={a[0]->R(40,2);f(a[0]);}",42],
  ["buffer b[2]:u32; f(r:u32)=r+2; main={b[0]->40;f(b[0]);}",42],
  ["record One(a);buffer rows[1]:One;main={rows[0]->One(42);rows[0].a;}",42],
  ["module M{record P(x,y);}buffer rows[1]:M.P;main={rows[0]->M.P(21,21);rows[0].x+rows[0].y;}",42],
  ["record R(x);buffer a[3]:R;buffer b[3]:u32;main={copy a into b;0;}",null],
  ["record R(x);record T(x);buffer a[3]:R;buffer b[3]:T;main={copy a into b;0;}",null],
  ["record R(x);record T(x);buffer a[3]:R;main={a[0]->T(42);0;}",null],
  ["record R(x,y);buffer a[3]:R;main={a[0]->R(42,0);p=a[0];a[0].x->2;p.x;}",42],
  ["record R(x,y);buffer a[3]:R;main={a[0]->R(42,0);a[1]->a[0];a[1].x;}",42],
  ["record R(x,y);buffer a[3]:R;main={a[0]->R(42,0);a[0]->R(a[0].y,a[0].x);a[0].y;}",42],
  ["record R(x,y);buffer a[3]:R;main={v=a;v[0].x->42;0;}",null],
  ["record R(x,y);buffer a[3]:R;main={v=a;v[0]->R(42,0);0;}",null],
  ["record R(x,y);buffer a[3]:R;main={v=a;v[0].x==0=>{a[1].x->42;a[1].x;}0;}",42],
  ["record R(x,y);buffer a[3]:R;f()={a[0].x->2;0;}main={v=a;do f();v[0].y;}",null],
  ["record R(x,y);buffer a[3]:R;main={v=a;copy v[0..1] into a[1];v[0].x;}",null],
  ["record R(x,y);buffer a[3]:R;main={v=a;copy v[0..1] into a[1];a[1].x;}",0],
  ["buffer a[2]:u32;buffer b[2]:u32;main={a[0]->0xfedcba98;copy a into b; b[0];}",4275878552],
  ["buffer a[2]:u32;main={a[0]->true;0;}",null],
  ["buffer a[2]:u32;main={write from a[0..1];0;}",null],
  ["record R(x,y);buffer a[3]:R;main={a[0].y->false;0;}",null],
  ["module M{buffer b[4];}main=0;",null],
  ["buffer x[1];buffer a[402653184]:u32;main=0;",null],
  ["record R(x,y);buffer a[536870913]:R;main=0;",null],
  ["record R(x,y);buffer a[201326593]:R;main=0;",null],
  ["buffer a[16777216]:u32;main={a[a.size-1]->42;a[a.size-1];}",42],
  ["record R(x,y);buffer a[8388608]:R;main={a[a.size-1]->R(2,42);a[a.size-1].y;}",42],
  ["buffer a[2];buffer b[30000]:u32;main={b[29999]->8;a[0]->34;a[0]+b[29999];}",42],
  ["record R(x,y);buffer a[1]:R;main={p=R(1,2);a[0]->p;a[0].y;}",2],
  ["record R(x,y);buffer a[1]:R;main={a[0]->R(1,2);v=a;p=v[0];a[0]->R(4,5);p.y;}",2]
]

// Exercise the last owner, the largest field index and unsigned base checks.
const owners = Array.from({length:31}, (_,i) => "buffer r" + i + "[1];").join("")
const names = Array.from({length:127}, (_,i) => "v"+i)
const allFields = "record Wide("+names.join(",")+");"+owners+"buffer tail[3]:Wide;"
cases.push(
  [allFields + "main={tail[2]->Wide(" + names.map((_,i) => i).join(",") + ");p=tail[2];p.v126;}",126],
  [allFields + "main={tail[2].v126->42;tail[2].v126;}",42],
  [allFields + "main={v=tail;tail[2].v126->42;v[2].v126;}",null]
)

const original = Buffer.of(201,...Array.from({length:40}, (_,i)=>i),202,203,0)

export async function verifyRows({all, build, compile, execute, format, run, host,
                                  directCompile, seedCompile, selfWasm, nativeCompiler}) {
  for (const [text, result] of cases) {
    if (result === null) {
      let message
      assert.throws(() => directCompile(text), error => {
        message = error.message
        return error instanceof SyntaxError
      }, text)
      assert.throws(() => seedCompile(text), error => error instanceof SyntaxError && error.message === message, text)
      continue
    }
    for (const release of [false,true]) {
      const image = build(text, "wasm32", {release})
      assert.deepEqual(image, Buffer.from(compile(text, "wasm32", {release})))
      assert.equal(execute(image)[0], result, text)
    }
  }
  const source = read("tests/rows.jal","utf8")
  const local = existsSync("bin/rows")
  for (const target of all) {
    for (const release of [false,true]) {
      const image = build(source,target,{release})
      format(target,image)
      assert.deepEqual(image,Buffer.from(compile(source,target,{release})))
      if (release) {
        assert.deepEqual(image,build(source.replace(/^buffer unused.*$/m,""),target,{release}))
        if (local && host === target) assert.deepEqual(read("bin/rows"),image)
      }
    }
  }
  let trials = 0, native = 0, trapped = 0
  for (const release of [false,true]) {
    let input, output, offset
    const module = new WebAssembly.Module(build(source,"wasm32",{release}))
    const app = new WebAssembly.Instance(module,{env:{
      read:()=>input[offset++] ?? 256, write:x=>output.push(x&255)
    }})
    function call(data,expected) {
      input=data
      offset=0
      output=[]
      if (expected === null) {
        assert.throws(()=>app.exports.main(),WebAssembly.RuntimeError)
        assert.equal(output.length,0)
        // Inspect the *same* memory after a trap, before any reinitialization.
        call([9], original)
        trapped++
      } else {
        assert.equal(app.exports.main(),0)
        assert.deepEqual(Buffer.from(output),expected)
      }
    }
    function trial(data,expected) {
      call(data,expected)
      if (local && release && (data[0] !== 0 || trials % 31 === 0)) {
        assert.deepEqual(run("bin/rows",Buffer.from(data),expected ? 0 : 71).stdout,expected ?? Buffer.alloc(0))
        native++
      }
      trials++
    }
    for (let lo=0;lo<=9;lo++) for (let hi=0;hi<=9;hi++) for (let dst=0;dst<=9;dst++) {
      const valid = lo<=hi && hi<=8 && dst+hi-lo<=8
      const expected=Buffer.from(original)
      if(valid)original.copy(expected,1+5*dst,1+5*lo,1+5*hi)
      trial([0,lo,hi,dst], valid ? expected : null)
    }
    const single=Buffer.from(original)
    for (let i=1;i<=5;i++)single[i]=i
    single[40]=32
    single[43]=8
    trial([1],single)
    const nested=Buffer.from(original)
    original.copy(nested,1,36,41)
    trial([6],nested)
    for(const mode of [2,3,4,5,7,8])trial([mode],null)
  }
  const module = await WebAssembly.compile(selfWasm)
  let responses=0
  for (const target of all) {
    const sessions=[await openSession(module,target)]
    if (nativeCompiler) sessions.push(openNativeSession(target))
    for (const session of sessions) {
      let text = "record P(left,right); buffer cells[4]:P; get()=cells[1].right; main={cells[1]->P(31,42);get();}"
      function check(result,answer) {
        assert.deepEqual(Buffer.from(result.bytes),build(text,target))
        if (target==="wasm32") assert.equal(execute(result.bytes)[0],answer)
        responses++
      }
      try {
        check(await session.compile(text),42)
        for(const [from,to,answer] of [["left,right","right,left",31],["31,42","33,42",33],["[4]","[8]",33],["right,left","left, right",42]]) {
          const at = text.indexOf(from)
          assert(at>=0)
          text = text.replace(from,to)
          check(await session.edit(at,from.length,to),answer)
        }
        await assert.rejects(session.edit(text.indexOf("right"),5,"missing"),/unknown record field/)
        check(await session.repeat(),42)
        await assert.rejects(session.edit(text.indexOf(":P;")+1,1,"u32"),SyntaxError)
        check(await session.repeat(),42)
      } finally {
        await session.close()
      }
    }
  }
  console.log("ok ",cases.length,"typed array cases,",trials,"array transfers and accesses,",trapped,"traps with memory rechecked,",native,"native runs,",responses,"incremental comparisons")
}
