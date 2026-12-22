import {strict as assert} from "node:assert"
import {openNativeSession} from "../tools/native-session.mjs"
import {openSession} from "../web/session.mjs"

// Spread the readers across separate signature pages. The body of main
// uses the decimal formatting helper, whose call is patched after parsing.
function readers(count,steps) {
  const program=["record Color(r,g,b);"]
  let value="0"
  for(let i=0;i<count;i++) {
    program.push("sample"+i+"(p:Color)=p.r+10*p.g+100*p.b;")
    program.push("gap"+i+"(x)={v:=x;"+"v->(v^172)+87;".repeat(steps)+"v;}")
    value+="+sample"+i+"(Color(1,2,3))"
  }
  program.push("main={print "+value+";0;}")
  return program.join("\n")
}

export async function verifyLayouts({all,selfWasm,nativeCompiler,directCompile,execute}) {
  const wasm=await WebAssembly.compile(selfWasm)
  const large=readers(12,610)
  let patches=0, full=0, unchanged=0
  for(const target of all) {
    const sessions=[await openSession(wasm,target)]
    if(nativeCompiler) sessions.push(openNativeSession(target))
    for(const session of sessions) {
      let text=large
      function compare(r,value,mode) {
        const expected=directCompile(text,target)
        assert.equal(r.bytes.length,expected.length,target)
        assert.ok(Buffer.from(r.bytes).equals(expected),target+" incremental image differs from full compilation")
        if(mode)assert.equal(r.backend,mode,target+" wrong update path")
        if(target==="wasm32") {
          const [status,out]=execute(r.bytes)
          assert.equal(status,0)
          assert.equal(out.toString(),value+"\n")
        }
        if(r.backend==="patch") patches++
        if(r.backend==="full") full++
        if(r.backend==="unchanged") unchanged++
        return r
      }
      async function replace(before,after,value,mode) {
        const at=text.indexOf(before)
        assert.notEqual(at,-1)
        text=text.replace(before,after)
        return compare(await session.edit(at,before.length,after),value,mode)
      }
      try {
        const first=compare(await session.compile(text),321*12,"full")
        if(target.startsWith("macos-"))assert(first.bytes.length>65536)
        for(const [a,b,value] of [["r,g,b","g,r,b",312],["g,r,b","g,b,r",213],
                                   ["g,b,r","b, g, r",123],["b, g, r","r,g,b",321]]) {
          const changed=await replace(a,b,value*12,"patch")
          assert(changed.reused>=12)
        }
        await replace("r,g,b","r, g, b",321*12,"unchanged")
        await assert.rejects(session.edit(text.indexOf("r, g, b"),7,"r,r,b"),SyntaxError)
        compare(await session.repeat(),321*12,"full")
        await replace("r, g, b","b,g,r",123*12,"patch")

        // A field-count change can affect array stride and all following
        // base addresses, even when the instruction stream is identical.
        text="record Row(x,y);buffer rows[8]:Row;buffer tail[3];"+
          "readX(p:Row)=p.x;main={rows[7].x->42;tail[2]->3;print rows[7].x+tail[2];0;}"
        compare(await session.compile(text),45,"full")
        await replace("x,y","x,y,z",45,"full")
        await replace("x,y,z","z,y,x",45,"full")
        await replace("z,y,x","x,y",45,"full")

        // A large body needs more history than fits in the bounded
        // patch scratch space. It must re-emit, including the current UUID.
        text="record P(x,y);f(p:P)={v:=p.x;"+"v->(v^1)+1;".repeat(13200)+
          "v;}main={print f(P(1,2));0;}"
        compare(await session.compile(text),1,"full")
        await replace("x,y","y,x",26402,"full")
      } finally { await session.close() }
    }
  }
  console.log("ok ",patches,"multi-function layout patches,",unchanged,"unchanged layouts,",full,"full and fallback builds")
}
