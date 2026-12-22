// No fetch or storage inside the timing loop. Supply the exact byte
// source and equal-length edits used by tools/measure.py --suite.
import {openCompiler} from "../web/compiler.mjs"
import {openWorkerSession} from "../web/session.mjs"

function verify(bytes, expected, answer, target) {
  if (bytes.length !== expected.length) throw new Error("Image size differs from full build")
  for (let i=0;i<bytes.length;i++) {
    if (bytes[i] !== expected[i]) throw new Error("Image differs at byte "+i)
  }
  if(target!=="wasm32")return
  let input=0, text=""
  const env={read:()=>input++===0?7:256,write:n=>{text+=String.fromCharCode(n&255)}}
  const app=new WebAssembly.Instance(new WebAssembly.Module(bytes),{env})
  if (app.exports.main()!==0 || text!==String(answer>>>0)+"\n") {
    throw new Error("Incorrect result for "+answer)
  }
}

// The reference images were produced and executed before creating this
// worker. Compare outside timing without transferring all images again.
async function matchReference(bytes, hashes, index) {
  const digest=await globalThis.crypto.subtle.digest("SHA-256",bytes)
  const actual=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("")
  if(actual!==hashes[index])throw new Error("Native reference mismatch at image "+index)
}

function stats(times, limit, raw) {
  const sorted=times.slice().sort((a,b)=>a-b)
  const trials=times.length
  const ms=n=>Number(n.toFixed(3))
  return {...(raw ? {samples:times} : {}),trials, accepted:times.filter(t=>t<limit).length, limit,
    first:ms(times[0]),p95:ms(sorted[Math.ceil(trials*0.95)-1]),max:ms(sorted[trials-1])}
}

export async function measureWorker(machine, source, plan, onProgress) {
  const module=await WebAssembly.compile(machine)
  const compile=await openCompiler(module)
  const {target="wasm32",reference}=plan
  if(!plan.local.length || plan.local.length!==plan.public.length ||
     (reference && reference.length!==1+2*plan.local.length))throw new Error("Invalid benchmark plan")
  if(target!=="wasm32"&&!reference)throw new Error("Cross compilation requires native reference images")
  // Report only verified images, outside all timed intervals. Count
  // each of the three phases once and update at most 100 times per phase.
  const runs=plan.local.length
  const stride=Math.ceil(runs/100)
  const progress=(kind,i,base)=>{
    if(onProgress && (i===runs || i%stride===0)) onProgress(kind,base+i,runs*3)
  }
  progress("full",0,0)
  const expected=compile(source,target)
  let index=0
  if(reference)await matchReference(expected,reference,index++)
  const session=await openWorkerSession(module,target)
  const results={target,source:source.length,bytes:expected.length}
  try {
    const full=[]
    for(let i=0;i<plan.local.length;i++) {
      const start=performance.now()
      const image=await session.compile(source)
      full.push(performance.now()-start)
      if(image.reused!==0 || image.backend!=="full") throw new Error("Full build reused code")
      verify(image.bytes,expected,plan.initial,target)
      progress("full",i+1,0)
    }
    results.full=stats(full,100,plan.raw)
    for(const kind of ["local","public"]) {
      const base=kind==="local"?runs:2*runs
      progress(kind,0,base)
      const current=Uint8Array.from(source),times=[]
      let minReuse=Infinity,patches=0
      const first=await session.compile(source)
      verify(first.bytes,expected,plan.initial,target)
      for(const [offset,replacement,answer] of plan[kind]) {
        const data=new TextEncoder().encode(replacement)
        current.set(data,offset)
        const start=performance.now()
        const result=await session.edit(offset,data.length,data)
        times.push(performance.now()-start)
        minReuse=Math.min(minReuse,result.reused)
        if(result.backend==="patch") patches++
        // Fresh instance and execution are deliberately outside timing.
        verify(result.bytes,compile(current,target),answer,target)
        if(reference)await matchReference(result.bytes,reference,index++)
        progress(kind,times.length,base)
      }
      results[kind]={...stats(times,kind==="public"?100:10,plan.raw),minReuse,patches}
    }
    if(reference) {
      results.nativeMatches=index
      if(plan.raw)results.image_sha256=reference[0]
    }
    return results
  } finally {await session.close()}
}
