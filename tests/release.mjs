// Dead functions are still diagnosed. Reachable functions must behave like
// an independently trimmed program, including address fixups and imports.
import { strict as assert } from "node:assert"
import { openCompiler } from "../web/compiler.mjs"

const cases = [
  ["unused()={ print 12; 85; }main=42;",
   "main=42;"],
  ["buffer b[65536]; module X{unused(n)={b[n]->2;read;}}main=42;",
   "main=42;"],
  ["main=f(21);unused(y)=y*5; f(x)={x==0=>1;x*2;} end()=unused(8);",
   "main=f(21);f(x)={x==0=>1;x*2;}"],
  ["a(n)={n==0=>1;b(n-1);}d(n)=e(n);b(n)={n==0=>2;a(n-1);}e(n)=d(n);main=a(13);",
   "a(n)={n==0=>1;b(n-1);}b(n)={n==0=>2;a(n-1);}main=a(13);"],
  ["module X{a(n)={n==0=>2;next n-1;}d(x)={write 11;7;}} e()={print 1;9;} main={print X.a(9); 0;}",
   "module X{a(n)={n==0=>2;next n-1;}}main={print X.a(9);0;}"],
  ["buffer mem[128];d(n)=n+100;main={mem[4:le32]->42;mem[4:le32];}",
   "buffer mem[128];main={mem[4:le32]->42;mem[4:le32];}"],
  ["buffer chunk[2]; bad()={stop 92;}main={n=read into chunk[0..2];write from chunk[0..n];n;}",
   "buffer chunk[2];main={n=read into chunk[0..2];write from chunk[0..n];n;}"],
  ["dead()={stop 43;}f(n)={n==1=>stop 17;0;}main={do f(1);print 4;0;}",
   "f(n)={n==1=>stop 17;0;}main={do f(1);print 4;0;}"],
  ["a(x)=x+2;no()=0;main={n:=0;each i<4{when i>0 and i<3{n->n+i;}} a(n);}",
   "a(x)=x+2;main={n:=0;each i<4{when i>0 and i<3{n->n+i;}} a(n);}"],
  ["extra()=read;main={p={read==3=>42;0;};p;}",
   "main={p={read==3=>42;0;};p;}"],
  ["hidden()={write 9;0;} record Pair(x,y); f(a:Pair)=a.x+a.y;main=f(Pair(40,2));",
   "record Pair(x,y); f(a:Pair)=a.x+a.y;main=f(Pair(40,2));"],
  ["first()=other(10);unused()=read;other(x)=2*x;main=first()+other(4);",
   "first()=other(10);other(x)=2*x;main=first()+other(4);"]
]

export async function verifyRelease({all, compile, build, execute, format, compilerSource, run}) {
  const release = { release: true }
  for (const [whole, trimmed] of cases) {
    for (const target of all) {
      const image = build(whole, target, release)
      format(target, image)
      assert.deepEqual(image, build(trimmed, target, release), "retained dead code on " + target)
      assert.deepEqual(Buffer.from(compile(whole, target, release)), image)
      if (target === "wasm32") {
        for (const input of [[], [3], [0, 255]]) {
          assert.deepEqual(execute(image, input), execute(build(whole, target), input))
        }
      }
    }
  }
  const simple = build(cases[1][0], "wasm32", release)
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(simple)), [])
  assert.throws(() => compile("broken()=missing();main=0;", "wasm32", release), SyntaxError)
  assert.throws(() => compile("main=0;", "wasm32", { release: 1 }), TypeError)

  // No machine recursion while marking a dependency chain or a dead cycle.
  const count = 4096
  const lines = ["main=f0(0);"]
  for (let i=0; i<count; i++) {
    lines.push("f"+i+"(x)="+(i+1<count ? "f"+(i+1)+"(x+1)" : "x+1")+";")
    lines.push("d"+i+"(x)=d"+((i+1)%count)+"(x);")
  }
  const chain = lines.join("\n")
  const wasm = build(chain, "wasm32", release)
  assert.equal(execute(wasm)[0], count)
  assert.deepEqual(wasm, build(lines.filter((_,i) => !i || i%2).join("\n"), "wasm32", release))
  const raw = build(chain, "wasm32")
  assert(wasm.length < raw.length)

  // Recompile the compiler with its own release linker, then use it again.
  const linked = build(compilerSource, "wasm32", release)
  const self = await openCompiler(linked)
  assert.deepEqual(Buffer.from(self(compilerSource, "wasm32", release)), linked)
  for (const target of all) {
    assert.deepEqual(Buffer.from(self(chain, target, release)), build(chain, target, release))
  }
  const example = (name, status) => {
    const file = "examples/" + name + ".jal"
    return process.platform === "win32"
      ? run("pwsh", "", status, ["-NoProfile", "-File", "./jal.ps1", "run", file, "-Release"]).stdout
      : run("./jal", "", status, ["run", file, "--release"]).stdout
  }
  assert.equal(example("basics", 0).toString(), "21\n231\n")
  assert.equal(example("conflict.invalid", 65).length, 0)
  console.log("ok ", cases.length, "release graphs on seven targets, 4096 live / 4096 dead functions, Wasm bytes", raw.length, "to", wasm.length)
}
