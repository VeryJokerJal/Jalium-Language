// Large development entries may compose unary updates without changing
// their cached function bodies. Use the short entry as a scalar control.
import { strict as assert } from "node:assert"
import { openSession } from "../web/session.mjs"
import { openNativeSession } from "../tools/native-session.mjs"
import { machine } from "./isa/host.mjs"

function chain(op,amount,kind=0) {
  const functions=[],body=[]
  for(let i=0;i<72;++i){
    const n=typeof amount==="function"?amount(i):amount
    functions.push(i%2?`f${i}(v)=v${op}${n};`:`f${i}(v)={w:=v;w->w${op}${n};w;}`)
    if(kind===2)functions[i]=functions[i].replace("(v)=","(v) pure=")
    body.push(kind===0?`when true { t=f${i}(x); x->t; }`:kind===1?`t${i}=f${i}(x);x->t${i};`:
      `when true { x->f${i}(x); }`)
  }
  return functions.join("\n")+"\nmain={x:=read;write x;"+body.join("")+"print x;0;}"
}

export async function verifyLinearEntry({all,directCompile,execute,selfWasm,nativeCompiler}) {
  const pad=" ".repeat(1<<20)
  const baseline=chain("+",i=>1500+i)
  const cases=[
    baseline,
    baseline.replace("v+1501","v+1935"),
    // Change a leaf's observable effects, then remove them.
    baseline.replace("f1(v)=v+1501;","f1(v)={write 42;v+1501;}"),
    baseline.replace("when true","when false"),
    baseline.replace("x->t;","x->t;write x;"),
    baseline.replace("t=f0(x)","t=f0(170)"),
    chain("-",1,1),
    chain("*",i=>i===68?0:i%2+1),
    chain("*",i=>i===0?0:i%2+1,2),
    chain("+",i=>i===18?0xfffffff0:3),
    chain("+%",i=>0xffffffff-i,1),
    chain("-%",i=>0xffffffff-i),
    chain("*%",3,2),
    chain("&",i=>0xffffff00+(i|5)),
    chain("|",i=>i<<20,1),
    chain("^",i=>i*19),
    // Multiple runs and an observation between them.
    baseline.replace("}when true { t=f37","}print x;when true { t=f37"),
    baseline
  ]
  const inputs=[Buffer.of(0),Buffer.of(1),Buffer.of(78),Buffer.of(255),Buffer.alloc(0)]
  const expected=cases.map(src=>{
    const scalar=directCompile(src,"wasm32")
    return inputs.map(input=>{
      try{return execute(scalar,input)}
      catch(e){
        if(!(e instanceof WebAssembly.RuntimeError))throw e
        // All traps in this suite happen after the initial byte.
        return [71,Buffer.of(input[0]??0)]
      }
    })
  })
  let builds=0,completed=0,trapped=0
  const module=await WebAssembly.compile(selfWasm)
  const hosts=[target=>openSession(module,target)]
  if(nativeCompiler)hosts.push(openNativeSession)
  for(const target of all){
    const images=cases.map(src=>Buffer.from(directCompile(pad+src,target)))
    const normal=Buffer.from(directCompile(baseline,target))
    // Compare code within the aligned Mach-O file, not just page counts.
    const bytes=b=>target.startsWith("macos-")?b.readUInt32LE(216):b.length
    assert(bytes(images[0])<bytes(normal)/2,target+" lost compact arithmetic")
    for(const open of hosts){
      const session=await open(target)
      let prior=""
      try {
        for(const [j,src] of cases.entries()){
          let begin=0,tail=0
          if(j!==0) {
            while(begin<prior.length&&prior[begin]===src[begin])++begin
            while(begin+tail<Math.min(prior.length,src.length)&&prior.at(-1-tail)===src.at(-1-tail))++tail
          }
          const record=j===0?await session.compile(pad+src):
            await session.edit(pad.length+begin,prior.length-begin-tail,src.slice(begin,src.length-tail))
          prior=src
          const image=Buffer.from(record.bytes)
          assert(image.equals(images[j]),target+" entry edit "+j)
          ++builds
          const run=target==="wasm32"?null:machine(target,image)
          for(const [i,input] of inputs.entries()){
            const [status,out]=expected[j][i]
            if(run){
              const actual=run(input)
              assert.equal(actual.status,status,target+" status "+j)
              assert.deepEqual(actual.stdout,out,target+" output "+j)
            }else if(status===71)assert.throws(()=>execute(image,input),WebAssembly.RuntimeError)
            else assert.deepEqual(execute(image,input),[status,out])
            if(status===71)++trapped
            else ++completed
          }
        }
        await assert.rejects(session.edit(pad.length,1,"?"),SyntaxError)
        assert(Buffer.from((await session.repeat()).bytes).equals(images.at(-1)))
      } finally {await session.close()}
    }
  }
  console.log("ok ",builds,"linear entry builds,",completed,"results and",trapped,"checked failures")
}
