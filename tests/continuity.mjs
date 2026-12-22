// Exercise interruption, queued changes and a long, uninterrupted edit
// history. The reference compiler gets a new zeroed instance for every edit.
import {strict as assert} from "node:assert"
import {openSession, openWorkerSession} from "../web/session.mjs"
import {openNativeSession} from "../tools/native-session.mjs"

async function interrupt(session, compile) {
  const initial = "main=42;"
  const stable = compile(initial)
  const check = (reply, mode, result=stable) => {
    assert.equal(reply.backend,mode)
    assert.deepEqual(Uint8Array.from(reply.bytes),Uint8Array.from(result))
  }
  await assert.rejects(session.restart(), /Compile a source/)
  await assert.rejects(session.compile(initial,{signal:{}}),TypeError)
  const prior = new AbortController()
  const reason = new Error("superseded")
  prior.abort(reason)
  await assert.rejects(session.compile(initial,{signal:prior.signal}), err=>err===reason)
  await assert.rejects(session.repeat(),/Compile a source/)
  check(await session.compile(initial),"full")
  await assert.rejects(session.repeat({signal:prior.signal}), err=>err===reason)
  check(await session.repeat(),"repeat")

  // Abort only the middle queued request. Later offsets still refer to
  // the first successful edit, even if the discarded one inserted bytes.
  const waiting = new AbortController()
  const one = session.edit(5,2,"45")
  const cancelled = session.edit(5,2,"12345",{signal:waiting.signal})
  const two = session.edit(6,1,"2")
  waiting.abort()
  await assert.rejects(cancelled,{name:"AbortError"})
  check(await one,"patch",compile("main=45;"))
  check(await two,"patch")

  // This microtask runs after the transport consumes its packet and before
  // the response commits. In both cases the old source must survive.
  for (const run of [
    signal=>session.edit(5,2,"46",{signal}),
    signal=>session.edit(5,2,"12345",{signal}),
    signal=>session.compile("main=777;",{signal}),
    signal=>session.repeat({signal})
  ]) {
    const controller = new AbortController()
    const request = run(controller.signal)
    queueMicrotask(()=>controller.abort(reason))
    const following = session.repeat()
    await assert.rejects(request,err=>err===reason)
    check(await following,"full")
    check(await session.repeat(),"repeat")
  }
  check(await session.restart(),"full")
  await assert.rejects(session.edit(5,2,"false"),SyntaxError)
  check(await session.restart(),"full")
  // A cancelled full build has no authority to replace the committed
  // source. The next edit can be applied immediately without a repeat.
  const change = new AbortController()
  const lost = session.compile("main=100000;",{signal:change.signal})
  queueMicrotask(()=>change.abort())
  await assert.rejects(lost,{name:"AbortError"})
  check(await session.edit(6,1,"7"),"full",compile("main=47;"))
}

async function continuous(session, compile, count) {
  let first=true, number=1000, text="0000"
  const prefix="Ordering the two fields: "
  const format=()=> "record Row("+(first?"a,b":"b,a")+");left(row:Row)=row.a;"+
    'banner()={write "'+prefix+text+'";0;}compute(x)=x+'+number+
    ';main={do banner();compute(left(Row(5,11)));}'
  let source = format()
  const initial = await session.compile(source)
  assert.deepEqual(Buffer.from(initial.bytes),Buffer.from(compile(source)))
  const stats = {full:0,patch:0,unchanged:0}
  for (let i=1;i<=count;i++) {
    const before = source
    let from,to
    if (i%11===0) {
      from=first?"a,b":"b,a"
      first=!first
      to=first?"a,b":"b,a"
    } else if (i%3===0) {
      from=prefix+text
      text=i%39===0 ? "扩展-"+i : String(i).padStart(4,"0")
      to=prefix+text
    } else {
      from="x+"+number
      number=1000+i
      to="x+"+number
    }
    source=format()
    assert.notEqual(before,source)
    const at=before.indexOf(from)
    assert(at>=0)
    const result=await session.edit(Buffer.byteLength(before.slice(0,at)),Buffer.byteLength(from),to)
    stats[result.backend]++
    const reference=compile(source)
    assert(Buffer.from(result.bytes).equals(Buffer.from(reference)), "stale result at edit "+i)
    const out=[]
    const instance=new WebAssembly.Instance(new WebAssembly.Module(result.bytes),{
      env:{write:n=>out.push(n)}
    })
    assert.equal(instance.exports.main(),number+(first?5:11))
    assert.equal(Buffer.from(out).toString(),prefix+text)
  }
  assert(stats.patch>0)
  assert.equal(stats.full+stats.patch,count)
  return stats
}

export async function verifyContinuity({selfWasm,nativeCompiler,directCompile,count=1000}) {
  const module=await WebAssembly.compile(selfWasm)
  const cases=[["wasm",()=>openSession(module)],["worker",()=>openWorkerSession(module)]]
  if(nativeCompiler)cases.push(["native",()=>openNativeSession()])
  for(const [name,create] of cases) {
    const session = await create()
    try {
      await interrupt(session,directCompile)
      const stats=await continuous(session,directCompile,count)
      console.log("ok ",name,"cancellation, recovery, restart and",count,"consecutive edits",stats)
    } finally {await session.close()}
    await assert.rejects(session.restart(), /closed/)
  }
}
