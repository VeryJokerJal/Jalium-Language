// Every visited leaf writes its index, including leaves that evaluate to
// false. Check the entire trace, as well as the branch result.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

function expressions(seed, count) {
  const pick=n=>{
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    return (seed>>>8)%n
  }
  const make=depth=>{
    if(depth===0||pick(7)===0) {
      if(pick(10)===0){
        const value=pick(2)===1
        return {code:String(value),test:()=>value}
      }
      const bit=pick(8)
      return {code:`(touch(n,${bit})!=0)`,test:(x,log)=>{
        log.push(bit)
        return !!(x&(1<<bit))
      }}
    }
    const l=make(depth-1), r=make(depth-1)
    const op=pick(4)===0?"==":pick(2)?"and":"or"
    const invert=pick(6)===0
    return {code:`${invert?"!":""}(${l.code} ${op} ${r.code})`,test:(x,log)=>{
      const a=l.test(x,log)
      const result=op==="=="?a===r.test(x,log):op==="and"?a&&r.test(x,log):a||r.test(x,log)
      return invert?!result:result
    }}
  }
  return Array.from({length:count},(_,i)=>make(2+i%4))
}

export function verifyConditions({all,compile,seedCompile,execute},count=32) {
  let checked=0
  for(const [i,{code,test}] of expressions(0x81a0301,count).entries()) {
    const body=i%3===0?`b=${code}; b`:code
    const src=`touch(x,j)={write j;x&(1<<j);}
      main={n=read;${body}=>29;31;}`
    const samples=Array.from({length:16},(_,j)=>{
      const x=j===0?0:j===1?255:(i*141+j*79)&255
      const log=[]
      return [Buffer.of(x),test(x,log)?29:31,Buffer.from(log)]
    })
    for(const t of all)for(const release of [false,true]){
      const image=Buffer.from(compile(src,t,{release}))
      const label=t+" "+release+" "+src
      assert.deepEqual(image,Buffer.from(seedCompile(src,t,{release})),label)
      const run=t==="wasm32"?b=>{
        const [status,stdout]=execute(image,b)
        return {status,stdout}
      }:machine(t,image)
      for(const [data,status,expected] of samples) {
        const r=run(data)
        assert.equal(r.status,status,label+" input "+data[0])
        assert.deepEqual(r.stdout,expected,label+" input "+data[0])
        checked++
      }
    }
  }
  console.log("ok ",checked,"short-circuit results and exact side-effect traces")
}
