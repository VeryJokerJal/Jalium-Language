// No filesystem, Node APIs or page controls. Reuse this module with a
// locally supplied jalc.wasm in a browser and in the Node worker tests.
import { openCompiler, targets } from "../web/compiler.mjs"
import { openByteProgram } from "../web/bytes.mjs"
import { wasmRunner } from "../web/wasm-transport.mjs"
import { openWorkerSession } from "../web/session.mjs"

function ensure(ok, label) {
  if (!ok) throw new Error(label)
}
function same(left, right) {
  return left.length===right.length && left.every((n,i)=>n===right[i])
}
function expectResult(bytes, code, expected, label) {
  const output=[]
  const app=new WebAssembly.Instance(new WebAssembly.Module(bytes),{
    env:{write:n=>output.push(n)}
  })
  ensure(app.exports.main()===code,label+" status")
  ensure(new TextDecoder().decode(Uint8Array.from(output))===expected,label+" output")
}

// A two-file session has the @ prefix, P2 LF, target byte and u32 length.
// Put the 'u' of use at the last byte of a block after joining two files.
async function verifyImports(session,target,compile) {
  const library = "module Cost {net(x)=x*2;tax(x)=x+3;}".padEnd(32768-9-2)
  const entry = "use Cost.net as price;main=price(21);"
  const at = library.length+1+entry.indexOf("net")
  const check = (reply,member,answer) => {
    const full=compile([library,entry.replace("net",member)],target)
    ensure(same(reply.bytes,full),target+" use "+member)
    if(target==="wasm32") expectResult(reply.bytes,answer,"","imported price")
  }
  check(await session.compile([library,entry]),"net",42)
  check(await session.edit(at,3,"tax"),"tax",24)
  let rejected=false
  try { await session.edit(at,3,"bad") } catch (e) { rejected=e instanceof SyntaxError }
  ensure(rejected,target+" missing import")
  check(await session.repeat(),"tax",24)
  check(await session.edit(at,3,"net"),"net",42)
}

// Exercise a purchase, a shared constraint, a different unknown in
// an inverse update, linked proposals and checks over three participants.
async function verifyObjectPrograms(session,target,compile,encoder,examples) {
  for(const [key,search,replace,first,last] of [
    ["checkout","Wallet(20)","Wallet(25)",[0,"8\n20\n42\n5\n3\n8\n"],[41,"13\n25\n0\n1\n"]],
    ["budget","spare < 5","spare < 4",[0,"6\n10\n41\n42\n10\n94\n6\n"],[42,"6\n10\n41\n0\n4\n"]],
    ["reel","clip.trim(76)","clip.trim(77)",[0,"12\n24\n15\n36\n128\n52\n112\n12\n24\n"],[0,"12\n24\n15\n36\n128\n51\n112\n12\n24\n"]],
    ["capacity","cache.resize(9, 6)","cache.resize(8, 6)",[0,"50\n60\n43\n51\n43\n57\n"],[0,"50\n60\n48\n51\n48\n52\n"]],
    ["pickup","bill.due()","bill.due()-1",[0,"3\n12\n43\n3\n0\n12\n0\n3\n0\n"],[0,"3\n12\n43\n3\n0\n12\n0\n3\n1\n"]],
    ["pipeline","> 10 => fail 44","> 15 => fail 44",[0,"85\n75\n44\n80\n90\n85\n15\n"],[42,"85\n75\n0\n90\n"]],
    ["clip","ticks -> ?","start -> ?",[0,"12\n15\n128\n6\n41\n112\n8\n6\n"],[0,"12\n15\n128\n4\n41\n112\n8\n4\n"]],
    ["settlement","balance() > 10","balance() > 9",
      [0,"43\n60\n30\n9\n44\n60\n30\n9\n0\n50\n39\n10\n"],
      [0,"43\n60\n30\n9\n44\n60\n30\n9\n44\n60\n30\n9\n"]]
  ]) {
    const text=examples[key]
    const pos=text.indexOf(search)
    ensure(pos>=0,key+" edit point")
    const after=text.replace(search,replace)
    const a=await session.compile(text)
    const b=await session.edit(encoder.encode(text.slice(0,pos)).length,search.length,replace)
    for(const [src,image,expected] of [[text,a.bytes,first],[after,b.bytes,last]]) {
      const label=target+" "+key
      ensure(same(image,compile(src,target)),label+" session")
      if(target==="wasm32") {
        expectResult(image,...expected,label+" dev")
        expectResult(compile(src,target,{release:true}),...expected,label+" release")
      }
    }
  }
}
// Compile a byte-for-byte oracle with a block size that never aligns with
// the bridge's 32 KiB. Exercise split inputs and both exact and short EOF.
function verifyByteStream(compile) {
  const copy = compile("buffer buf[511];main[n=read into buf[0..511]]={"+
    "write from buf[0..n];n<511=>0;next read into buf[0..511];}")
  const module = new WebAssembly.Module(copy)
  const engine = wasmRunner(module)
  const fallback = openByteProgram(module)
  ensure(!fallback.batched, "range read must retain its own length")
  const step = "x->(x+1000001)^73;"
  const src = "main [b=read]={b==256=>0;x:=b;"+step.repeat(128)+"print x;next read;}"
  const image = compile(src,"wasm32",{release:true})
  const batch = openByteProgram(new WebAssembly.Module(image))
  ensure(batch.batched,"independent decimal rows")
  const answers = Array.from({length:256},(_,x)=>{
    for(let i=0;i<128;i++)x=(x+1000001)^73
    return x+"\n"
  })
  // Equal-sized batches change every byte. Neither a later run nor the
  // caller mutating its own result may affect another response.
  const first = batch.run(new Uint8Array(256))
  const second = batch.run(new Uint8Array(256).fill(255))
  ensure(!first.status && !second.status && same(second.bytes,
    new TextEncoder().encode(answers[255].repeat(256))), "fresh batch of equal length")
  second.bytes.fill(0)
  ensure(same(first.bytes,new TextEncoder().encode(answers[0].repeat(256))), "batch output ownership")
  if (typeof SharedArrayBuffer === "function" && typeof structuredClone === "function") {
    const shared = new SharedArrayBuffer(4097*10)
    const input = new Uint8Array(shared,0,4097).fill(42)
    const output = new Uint8Array(structuredClone(shared))
    ensure(input.buffer !== output.buffer,"shared memory wrappers")
    const result = batch.run(input,output)
    ensure(!result.status && same(result.bytes,new TextEncoder().encode(answers[42].repeat(4097))),
      "overlap after cloning shared storage")
  }
  for (const n of [0,1,3,4,5,255,256,257,4095,4096,4097,8195]) {
    const input = Uint8Array.from({length:n},(_,i)=>(i*173+(i>>8))&255)
    const expected = new TextEncoder().encode(Array.from(input,b=>answers[b]).join(""))
    const destination = new Uint8Array(expected.length+8).fill(255)
    destination.set(input)
    const out = batch.run(destination.subarray(0,n),destination.subarray(1))
    ensure(!out.status && same(out.bytes,expected) && destination[expected.length+1]===255,
      "batch expansion, alias and tail "+n)
    const copied = fallback.run(input)
    ensure(!copied.status && same(copied.bytes,input),"batch fallback "+n)
  }
  for (const n of [0, 1, 32767, 32768, 32769, 65535, 65536, 65537, 98112, 1]) {
    const source = Uint8Array.from({length:n}, (_, i) => (i * 13 + (i >>> 8)) & 255)
    const parts = [source.subarray(0,1),source.subarray(1,32767),
      new Uint8Array(),source.subarray(32767,65536),source.subarray(65536)]
    const {status, bytes} = engine.run(parts)
    ensure(!status && same(bytes, source), "stream boundary " + n)
    ensure(bytes.byteLength === bytes.buffer.byteLength, "extra bytes in transferred buffer")
  }
  // A failure may leave unread input and unflushed output. Neither may
  // survive into the next invocation on the same host stream.
  const trap = compile("main={v=read;write v;7/v;}")
  const failing = wasmRunner(new WebAssembly.Module(trap))
  let failed = false
  try { failing.run([Uint8Array.of(0,99)]) } catch (e) { failed = e instanceof WebAssembly.RuntimeError }
  const recovered = failing.run([Uint8Array.of(7)])
  ensure(failed && recovered.status === 1 && same(recovered.bytes, Uint8Array.of(7)), "stream reset")
}

export async function verifyWebWorker(machine,examples) {
  const module = machine instanceof WebAssembly.Module ? machine : await WebAssembly.compile(machine)
  const compile = await openCompiler(module)
  verifyByteStream(compile)
  const encoder = new TextEncoder()
  const sample = 'f(x)={write "可编辑的字符串";x+32;}main=f(10);'
  const changed = sample.replace("32","33")
  const offset = encoder.encode(sample.slice(0,sample.indexOf("32"))).length
  const results = {}
  for (const target of Object.keys(targets)) {
    const session = await openWorkerSession(module,target)
    try {
      const initial = await session.compile(sample)
      const edited = await session.edit(offset,2,"33")
      ensure(same(initial.bytes,compile(sample,target)),target+" initial")
      ensure(same(edited.bytes,compile(changed,target)),target+" edit")
      ensure(edited.backend === (target==="check"?"full":"patch"),target+" mode")
      if(target==="wasm32") {
        const data=[]
        const instance=new WebAssembly.Instance(new WebAssembly.Module(edited.bytes),{
          env:{write:n=>data.push(n)}
        })
        ensure(instance.exports.main()===43,"edited function result")
        ensure(new TextDecoder().decode(Uint8Array.from(data))==="可编辑的字符串","edited output")
      }
      const stopped=new AbortController()
      const job=session.edit(offset,2,"44",{signal:stopped.signal})
      queueMicrotask(()=>stopped.abort())
      let cancelled = false
      try { await job } catch (error) { cancelled=error.name==="AbortError" }
      ensure(cancelled, target+" cancellation")
      const again=await session.repeat()
      ensure(again.backend==="full" && same(edited.bytes,again.bytes),target+" recovery")
      await verifyImports(session,target,compile)
      if(examples)await verifyObjectPrograms(session,target,compile,encoder,examples)
      results[target]=edited.bytes.length
    } finally { await session.close() }
  }
  return results
}
