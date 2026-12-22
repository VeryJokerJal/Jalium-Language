import { strict as assert } from "node:assert"
import {machine} from "./isa/host.mjs"
import { existsSync, readFileSync as read } from "node:fs"

// Check each intermediate value, using a separate arithmetic definition.
function reference(input) {
  const lines = []
  for (const x of input) {
    let y = Math.imul((((x ^ 251) + 4095) << 5) - 6789, 7331) >>> 0
    lines.push(y)
    y = ((y >>> 3) | 4016) & 8191
    lines.push(y)
    y = Math.imul(y - 2, 4097) >>> 0
    if (x > 65) y = (y ^ 7021) - 4999
    y = Math.imul(y + 17, 421) >>> 0
    lines.push(y, (y + x) >>> 0, x * 37 + (x + 17) * 23 + (x + 2) * 17 + (x + 16) * 3)
    let nested = x + 17
    for (let i = 8; i >= 0; --i) nested = i % 2 ? x + i + nested : (x + i) ^ nested
    lines.push(nested)
  }
  return Buffer.from(lines.join("\n") + "\n")
}

function packedCases() {
  const ops = ["+%", "-%", "*%", "&", "|", "^", "<<", ">>"]
  const constants = [0, 1, 31, 32, 63, 64, 4095, 4096, 8191, 8192, 0xffffffff]
  const step = (v, k, op) => [v + k, v - k, Math.imul(v, k), v & k, v | k, v ^ k, v << k, v >>> k][op] >>> 0
  const code = ["main = {", "    v := read;"]
  const results = []
  let v = 7
  for (let i = 0; i < constants.length; ++i) {
    for (let a = 0; a < ops.length; ++a) for (let b = 0; b < ops.length; ++b) {
      const x = constants[i], y = constants[(i + 3 * a + b) % constants.length]
      code.push("    v -> (v " + ops[a] + " " + x + ") " + ops[b] + " " + y + ";", "    print v;")
      v = step(step(v, x, a), y, b)
      results.push(v)
    }
  }
  code.push("    0;", "}")
  return { text: code.join("\n"), expected: Buffer.from(results.join("\n") + "\n"), count: results.length }
}

// Full-width arithmetic, conditional paths and operations which must
// still perform input or raise a trap. Compare emitted bytes only when
// the entire expression can be replaced without losing an effect.
function scalarFolding({all,build,compile,execute}) {
  const equivalent = [
    ["main=(4*12-6)*12345/12345;","main=42;"],
    ["main=0xffffffff*%0xffffffff;","main=1;"],
    ["main=0-%(0-%42);","main=42;"],
    ["main=0x80000000>>31;","main=1;"],
    ["main={!(2*3==6)=>1;42;}","main={false=>1;42;}"],
    ["main={print (1+2)*14;0;}","main={print 42;0;}"],
    ["main=read + (6*7);","main=read + 42;"],
    ["main=(read+0)*1/1&0xffffffff;","main=read;"],
    ["main=((read>>64)<<32)^0|0;","main=read;"],
    ["main=read*%0x80000000;","main=read<<31;"],
    ["main=read/16;","main=read>>4;"],
    ["main=read%16;","main=read&15;"],
    ["main=read%1;","main=read&0;"],
    ["buffer a[4];main={a.size*10+2;}","buffer a[4];main=42;"],
    ["main=\"你好\".size*7;","main=42;"],
    ["record R(x);main=R(21).x*2;","record R(x);main=42;"],
    ["f(x)=x;main=f(6*7);","f(x)=x;main=f(42);"]
  ]
  let pairs=0
  for(const target of all)for(const release of [false,true])for(const [text,folded] of equivalent) {
    const image=build(text,target,{release})
    assert.deepEqual(image,build(folded,target,{release}),target+" "+text)
    assert.deepEqual(image,Buffer.from(compile(text,target,{release})),target+" "+text)
    pairs++
  }
  // The second arm of a native short-circuit expression may end with
  // an immediate. It is unsafe to treat that as the entire expression.
  const runtime = [
    ["main={(read==1 or false)==true=>42;0;}",[1],42],
    ["main={(read==1 and true)==false=>42;0;}",[2],42],
    ["main={!((read==1 or false)==true)=>42;0;}",[2],42],
    ["main={false and 9/(4-4)==0=>0;read;}",[42],42],
    ["main={true or 9%(4-4)==0=>read;0;}",[42],42],
    ["main={do read%1;read;}",[7,42],42],
    ["main={do read*0;read;}",[7,42],42],
    ["main=read*2+read/8+read%8;",[19,24,1],42],
    ["main=0xffffffff/0x80000000;",[],1],
    ["main=read+%(0-%40+1);",[81],42],
    ["main={print (read+0)*1;read;}",[81,42],42,"81\n"],
    ["main=read/(6-6);",[1],null],
    ["main=0%(0xffffffff+%1);",[],null],
    ["main={do 1/0*0;42;}",[],null],
    ["buffer a[1];main=a[1]%1;",[],null]
  ]
  for(const release of [false,true])for(const [text,input,want,output=""] of runtime) {
    const b=build(text,"wasm32",{release})
    assert.deepEqual(b,Buffer.from(compile(text,"wasm32",{release})))
    if(want===null)assert.throws(()=>execute(b,input),WebAssembly.RuntimeError)
    else assert.deepEqual(execute(b,input),[want,Buffer.from(output)],text)
  }
  const chain="main=1"+"+1".repeat(99999)+";"
  for(const target of all) {
    const b=build(chain,target)
    assert.deepEqual(b,build("main=100000;",target))
    assert.deepEqual(b,Buffer.from(compile(chain,target)))
  }
  console.log("ok ",pairs,"folded images,",runtime.length*2,"effects and traps, 100000 constant terms on seven targets")
}

// A checked access can cover later uses of the same argument only when
// the first access dominates and the later bound is at least as large.
function indexSafety({all,build,compile,execute}) {
  const arrays="buffer a[4];buffer b[8]:u32;buffer c[2];"
  const equal=arrays+"work(i,j)={v=a[i];b[i]->v+21;b[i]+a[i]+j;}main={a[3]->7;work(3,3);}"
  const other=equal.replaceAll("b[i]","b[j]")
  const positive=[
    [equal,38],[other,38],
    [arrays+"get(i)={v=a[i];b[i]->v+42;b[i];}main=get(3);",42],
    [arrays+"get(i)={v=b[i];a[i]->v+42;a[i];}main=get(3);",42],
    [arrays+"ok(i)={v=a[i:le32];c[i]->v;c[i];}main={a[0]->42;ok(0);}",42],
    ["record Key(id,n);buffer flags[4]:bool;buffer nums[4]:u32;"+
      "get(k:Key)={old=flags[k.id];old=>0;nums[k.id]->k.n;flags[k.id]->true;flags[k.id]=>nums[k.id];0;}"+
      "main=get(Key(3,42));",42],
    ["buffer data[4];buffer dest[4];f(i)={x=data[i];dest[i]->x;"+
      "((i+1)^(i+3))+(i+(i+(i+(i+(i+(i+(i+(i+dest[i]))))))));}main={data[3]->16;f(3);}",42]
  ]
  const traps=[
    "f(i)={v=a[i];c[i];}main=f(2);",
    "f(i)={v=a[i];c[i]->v;0;}main=f(2);",
    "f(i)={v=a[i];a[i:le32];}main=f(1);",
    "f(i)={v=a[i];a[i:le32]->v;0;}main=f(1);",
    "f(i)={v=a[i];b[i];}main=f(4);",
    "f(i,j)={v=a[i];b[j];}main=f(3,8);",
    "f(i)={v=a[i];b[i+7];}main=f(1);",
    "f(i)={v=a[i];a[i-1];}main=f(0);",
    "f(i)={v=a[i];i==3=>next 4;b[i];}main=f(3);",
    "f(i)={when i==0{x=a[i];}a[i];}main=f(4);",
    "f(i)={each k<i-4{x=a[i];}a[i];}main=f(4);",
    "f(i)={v={i==4=>0;x=a[i];x;};a[i];}main=f(4);",
    "f(i)={v=a[i];v;}g(i)=a[i];main=g(4);",
    "f(i)={v=a[i];w=b[0..1];w[i];}main=f(1);",
    "list nums[8];f(i)={v=a[i];nums[i];}main=f(1);",
    "list nums[8];f(i)={v=nums[i];nums.size->0;nums[i];}main={nums[]->1;f(0);}"
  ]
  let checked=0
  for(const target of all)for(const release of [false,true]) {
    function check(src) {
      const image=build(src,target,{release})
      assert.deepEqual(image,Buffer.from(compile(src,target,{release})),target+" "+src)
      checked++
      return image
    }
    const wasm=target==="wasm32"
    for(const [src,n] of positive) {
      const image=check(src)
      const status=wasm?execute(image,[])[0]:machine(target,image)(Buffer.alloc(0)).status
      assert.equal(status,n,target+" "+src)
    }
    for(const tail of traps) {
      const image=check(arrays+tail)
      if(wasm)assert.throws(()=>execute(image,[]),WebAssembly.RuntimeError,tail)
      else assert.equal(machine(target,image)(Buffer.alloc(0)).status,71,target+" "+tail)
    }
    if(release&&(wasm||target.startsWith("linux"))) {
      assert(check(equal).length<check(other).length,target+" checked index was not reused")
    }
  }
  console.log("ok ",checked,"fixed index builds including narrower limits, branches, loops, views and lists")
}

// Read back every word, including untouched neighbors. The two arms
// share a join where the next literal stores must remain reachable.
function runStores({all,build,compile,execute}) {
  const cases=[]
  const stores=(lo,n,value)=>Array.from({length:n},(_,i)=>"a["+(lo+i)+"]->"+value+";").join("")
  const check=(offset,n,value,split=0)=>{
    const start=offset?"buffer guard["+offset+"];":""
    const prefix=start+"buffer a["+(n+2)+"]:u32;main={"+
      (offset?"guard["+(offset-1)+"]->42;":"")+
      "each i<"+(n+2)+"{a[i]->99;}"
    const body=(split?"when read==0{"+stores(1,split,value)+"}":"")+stores(1+split,n-split,value)
    const source=prefix+body+"each i<"+(n+2)+"{print a[i];}"+(offset?"guard["+(offset-1)+"]":"42")+";}"
    const options=[]
    for (const input of split?[0,1]:[0]){
      const words=Array(n+2).fill(99)
      words.fill(value,input===1?split+1:1,n+1)
      options.push([Buffer.of(input),Buffer.from(words.join("\n")+"\n")])
    }
    cases.push([source,options])
  }
  for(const [n,v] of [[4,0],[5,42],[6,0],[7,0xffff_ffff],[8,0x8080_8080],
      [16,0xffff_0001],[31,17],[64,12345],[65,0x8765_4321],[127,1],[130,0]])check(n%3,n,v)
  check(8195,17,0xff00_ff00)
  check(17,16,0x1234_5678,7)
  check(0,6,1,3)
  const spaced="buffer a[20]:u32;main={"+stores(0,6,7)+"a[6]->9;"+stores(7,6,7)+
    stores(14,6,7)+"each i<20{print a[i];}42;}"
  cases.push([spaced,[[Buffer.alloc(0),Buffer.from("7\n".repeat(6)+"9\n"+"7\n".repeat(6)+"0\n"+"7\n".repeat(6))]]])
  const out="buffer a[10]:u32;main={"+stores(0,11,7)+"0;}"
  let runs=0
  for(const target of all)for(const release of [false,true]){
    const wasm=target==="wasm32"
    function image(src) {
      const b=build(src,target,{release})
      assert.deepEqual(b,Buffer.from(compile(src,target,{release})),target)
      return b
    }
    for(const [src,variants] of cases){
      const b=image(src)
      for(const [data,expected] of variants) {
        if(wasm)assert.deepEqual(execute(b,data),[42,expected])
        else {
          const result=machine(target,b)(data)
          assert.equal(result.status,42,target)
          assert.deepEqual(result.stdout,expected,target)
        }
        runs++
      }
    }
    const b=image(out)
    if(wasm)assert.throws(()=>execute(b,[]),WebAssembly.RuntimeError)
    else assert.equal(machine(target,b)(Buffer.alloc(0)).status,71,target)
    runs++
  }
  console.log("ok ",runs,"word store runs with sentinels, joins, unaligned offsets and traps")
}

export function verifyOptimizer({ all, format, build, compile, execute, run, host }) {
  scalarFolding({all,build,compile,execute})
  indexSafety({all,build,compile,execute})
  runStores({all,build,compile,execute})
  const program = read("tests/native-cases.jal")
  const packed = packedCases()
  const data = Buffer.from(Array.from({ length: 256 }, (_, i) => i))
  const expected = reference(data)
  for (const target of all) {
    const image = build(program, target)
    format(target, image)
    assert.deepEqual(image, Buffer.from(compile(program, target)))
    if (target === "wasm32") assert.deepEqual(execute(image, data), [0, expected])
    if (target === host && existsSync("bin/native-cases")) {
      assert.deepEqual(image, read("bin/native-cases"))
      assert.deepEqual(run("bin/native-cases", data).stdout, expected)
    }
    const bytes = build(packed.text, target)
    format(target, bytes)
    assert.deepEqual(bytes, Buffer.from(compile(packed.text, target)))
    if (target === "wasm32") assert.deepEqual(execute(bytes, [7]), [0, packed.expected])
    else for(const release of [false,true]) {
      for(const [source,input,output,dev] of [[program,data,expected,image],[packed.text,[7],packed.expected,bytes]]) {
        const file=release?build(source,target,{release}):dev
        if(release)assert.deepEqual(file,Buffer.from(compile(source,target,{release})))
        const result=machine(target,file)(Buffer.from(input))
        assert.equal(result.status,0,target)
        assert.deepEqual(result.stdout,output,target)
        assert.equal(result.stderr.length,0)
      }
    }
  }
  console.log("ok ", packed.count, "arithmetic pairs and", data.length * 6, "register and spill values")

  // A large text section puts the initial ExitProcess reference beyond
  // the signed literal range. Follow the call and thunk to its IAT entry.
  // Two separated bits require the materialized constant fallback.
  const long = "main = { x := read;\n" + "x -> (x ^ 2049) *% 127;\n".repeat(73000) + "x; }"
  const pe = build(long, "windows-arm64")
  format("windows-arm64", pe)
  const at = n => pe.readUInt32LE(n)
  const end = 512 + at(400)
  const importBase = 512 + at(444) - 4096
  assert(importBase >= 0x100000)
  assert.deepEqual(pe, Buffer.from(compile(long, "windows-arm64")))
  const start = pe.indexOf(Buffer.from([31, 32, 3, 213]), 512)
  assert(start >= 512 && start < 1024)
  const call = at(start + 4)
  assert.equal(call >>> 26, 0x25)
  const jump = start + 4 + (call & 0x03ffffff) * 4
  assert.equal(jump, end - 40 + 24)
  for (let i = 0; i < 5; ++i) {
    const pc = end - 40 + 8 * i
    assert.equal((at(pc) & 0xff00001f) >>> 0, 0x58000010)
    assert.equal(pc + ((at(pc) >>> 5) & 0x7ffff) * 4, importBase + 96 + i * 8)
    assert.equal(at(pc + 4), 0xd61f0200)
  }
  console.log("ok  Windows ARM64 long branch and five IAT addresses,", pe.length, "bytes")
}
