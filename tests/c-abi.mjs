import {strict as assert} from "node:assert"
import {readFileSync} from "node:fs"
import {targets} from "../web/compiler.mjs"
import {wasmRunner} from "../web/wasm-transport.mjs"
import {readModule,header} from "../tools/c-abi.mjs"

// No SDK, linker or target executable required for the main verification
// suite. tests/interop.mjs separately runs the real host toolchains.
export function verifyCAbi({directCompile,selfWasm,nativeCompiler,run,all}) {
  const runner = wasmRunner(new WebAssembly.Module(selfWasm))
  const examples = ["call","exports"].map(file=>readFileSync("examples/interop/"+file+".jal"))
  const mixed = Buffer.from(`extern adjust(x:i64, y:f32, edit samples:[u32]):i64;
buffer data[3]:u32;
export transform(x:i64, y:f32) = adjust(x,y,edit data);
export message() = { print "Jalium"; 0; }
export halt(code) = { stop code; }`)
  for (const source of [...examples,mixed]) {
    assert.equal(directCompile(source,"check").length,0)
    assert.throws(()=>directCompile(source,"wasm32"),/C ABI declarations require/)
    for (const target of all.filter(t=>t!=="wasm32")) for (const prefix of ["F","RF"]) {
      const request=Buffer.concat([Buffer.from(prefix+targets[target]),source])
      const {status,bytes}=runner.run([request])
      assert.equal(status,0,Buffer.from(bytes.subarray(0,120)).toString())
      if (nativeCompiler) assert.deepEqual(run(nativeCompiler,request).stdout,Buffer.from(bytes))
      const mod=readModule(Buffer.from(bytes),target)
      const declarations=header(mod)
      if (source===mixed) {
        assert.match(declarations,/int64_t adjust\(int64_t a0, float a2, uint32_t \*a3, uint32_t n3\);/)
        assert.match(declarations,/int64_t transform\(int64_t a0, float a2\);/)
      } else if (source===examples[0]) {
        assert.ok(mod.main)
        assert.match(declarations,/c_sum\(const uint8_t \*a0, uint32_t n0\)/)
        assert.match(declarations,/extern "C\+\+" uint32_t cpp_scale/)
      } else {
        assert.equal(mod.main,0)
        assert.match(declarations,/double jal_scale\(double a0, double a2\)/)
      }
    }
  }
  for (const [source,reason] of [
    ["extern f(x):u32; main=f();",/argument count/],
    ["extern f(x):u32; main=f(true);",/type mismatch/],
    ["extern f(edit v:[u8]):void; buffer b[2]; main=f(b);",/match edit/],
    ["extern f(v:[u8],edit w:[u8]):u32; buffer b[2]; main=f(b,edit b);",/conflict/],
    ["extern f():u32; extern f():u32; main=0;",/duplicate/],
    ["export f(x:i128)=x;",/C ABI requires/],
    ["record Pair(x,y); export f(x,y)=Pair(x,y);",/C ABI requires/],
    ["export f(x)?=x+1;",/handle/],
    ['extern "Java" f():u32; main=f();',/linkage/],
    ["extern f():u32;",/expected main/],
    ["export jal_last_status()=1;",/reserved/],
    ["module A {export f(a)=a;} main=0;",/file scope/]
  ]) assert.throws(()=>directCompile(source,"check"),reason,source)
  assert.equal(directCompile("extern(x)=x; export(x)=extern(x); main=export(42);","check").length,0)
  console.log("ok  C ABI declarations, checked signatures and native blocks on six targets")
}
