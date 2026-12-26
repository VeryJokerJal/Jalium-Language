// Nonzero immediates can go straight into UDIV and MSUB. Checked
// positive offsets can fail before the division. Wrapping offsets
// can become zero and must still take the original divide-by-zero exit.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

export function verifyDivision({all,directCompile,seedCompile}) {
  const numbers=[0,1,2,3,7,11,4095,0xffff,0x80000000,0xfffffff9,0xfffffffe,0xffffffff]
  let checked=0
  for(const target of all.filter(t=>t!=="wasm32")){
    const source=`buffer input[4]; main={
      n=read into input[0..4];x=input[0:le32];
      ${Array.from({length:32},(_,i)=>"print x/"+2**i+";print x%"+2**i+";").join("")}
      0;}`
    const opts={release:true}
    const image=Buffer.from(directCompile(source,target,opts))
    assert.deepEqual(image,Buffer.from(seedCompile(source,target,opts)),target)
    const run=machine(target,image)
    for(const x of numbers){
      const data=Buffer.alloc(4);data.writeUInt32LE(x)
      const result=run(data)
      assert.equal(result.status,0)
      const expect=Array.from({length:32},(_,i)=>[Math.floor(x/2**i),x%2**i]).flat()
      assert.deepEqual(result.stdout.toString().trim().split("\n").map(Number),expect,target+" "+x)
      checked+=64
    }
  }
  for(const op of ["%","/"])for(const [term,denom] of [
    ["3",()=>3],["65537",()=>65537],["4294967295",()=>0xffffffff],
    ["k",k=>k],["(k+7)",k=>k+7],["(k+%7)",k=>(k+7)>>>0],
    ["(k+%4096)",k=>(k+4096)>>>0],["(k+65537)",k=>k+65537]
  ]) {
    const src=`buffer data[8];
      check(x,k)={x${op}${term}==0=>4;17;}
      opposite(x,k)={x${op}${term}!=0=>8;16;}
      main={n=read into data[0..8]; x=data[0:le32]; k=data[4:le32];
        write check(x,k); write opposite(x,k); print x${op}${term};0;}`
    for(const target of all.filter(t=>t.endsWith("-arm64")))for(const release of [false,true]){
      const image=Buffer.from(directCompile(src,target,{release}))
      assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release})),target)
      const run=machine(target,image)
      for(let i=0;i<numbers.length;i++)for(let j=0;j<3;j++){
        const k=numbers[i],x=numbers[(i*3+j*5)%numbers.length]
        const bytes=Buffer.alloc(8)
        bytes.writeUInt32LE(x);bytes.writeUInt32LE(k,4)
        const {status,stdout}=run(bytes)
        const d=denom(k)
        const reason=d>0xffffffff?71:d===0?70:0
        const value=op==="%"?x%d:Math.floor(x/d)
        const expected=reason?Buffer.alloc(0):Buffer.concat([Buffer.of(value?17:4,value?8:16),Buffer.from(value+"\n")])
        assert.equal(status,reason,src+" "+x+" "+k)
        assert.deepEqual(stdout,expected,src+" "+x+" "+k)
        ++checked
      }
    }
  }
  console.log("ok ",checked,"division branches, checked offsets and zero divisors")
}
