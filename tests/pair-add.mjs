// A carry is useful only if both halves originate in the same sum.
// Exercise the leaf ABI, register forwarding and near misses where
// substituting ADC would lose a trap or use the wrong low word.
import { strict as assert } from "node:assert"
import { machine } from "./isa/host.mjs"

const mask=0xffff_ffffn
const cases=[
  ["a.lo+%l < l","1","a.lo+%l","a.hi+%h+%carry",true],
  ["a.lo+%l < a.lo","1","l+%a.lo","h+%a.hi+%carry",true],
  ["a.lo+%l < l","2","a.lo+%l","a.hi+%h+%carry",false],
  ["a.lo+%l < h","1","a.lo+%l","a.hi+%h+%carry",false],
  ["a.lo+%l < l","1","a.lo+%h","a.hi+%h+%carry",false],
  ["a.lo+%l < l","1","a.lo+%l","a.hi+h+carry",false]
]
const inputWords=[0,1,31,0x7fffffff,0x80000000,0xfffffffe,0xffffffff]

export function verifyPairAdd({all,directCompile,seedCompile,execute}) {
  let checked=0,fast=0
  for(const [condition,one,low,high,match] of cases) {
    const text=`record Pair(hi,lo); buffer b[16];
      sum(a:Pair,h,l) = { carry = { ${condition} => ${one}; 0; }; Pair(${high},${low}); }
      main = { n=read into b[0..16]; a=Pair(b[0:le32],b[4:le32]);
        h=b[8:le32]; l=b[12:le32];
        x=sum(a,h,l); y=sum(x,h,l&0xffff_ffff);
        print y.hi; print y.lo; 0; }`
    const independent=(hi,lo,h,l)=>{
      for(let i=0;i<2;i++){
        const right=condition.endsWith(" h")?h:condition.endsWith("a.lo")?lo:l
        const carry=((lo+l)&mask)<right?BigInt(one):0n
        const next=hi+h+carry
        if(!high.includes("%")&&next>mask)return [71,Buffer.alloc(0)]
        hi=next&mask
        lo=(lo+(low.endsWith("%h")?h:l))&mask
      }
      return [0,Buffer.from(hi+"\n"+lo+"\n")]
    }
    const wasm=directCompile(text,"wasm32",{release:false})
    const inputs=[]
    for(let k=0;k<49;k++) {
      const words=[inputWords[(k*5+1)%7],inputWords[k%7],inputWords[(k+2)%7],inputWords[Math.floor(k/7)]]
      const b=Buffer.alloc(16)
      words.forEach((word,i)=>b.writeUInt32LE(word,i*4))
      const reply=independent(...words.map(BigInt))
      if(reply[0]===0)assert.deepEqual(execute(wasm,b),reply)
      inputs.push([b,...reply])
    }
    for(const target of all.filter(t=>t.endsWith("arm64"))) for(const release of [false,true]){
      const image=Buffer.from(directCompile(text,target,{release}))
      assert.deepEqual(image,Buffer.from(seedCompile(text,target,{release})),target)
      if(target==="linux-arm64"&&release){
        const adc=Array.from({length:image.length>>>2},(_,i)=>image.readUInt32LE(4*i))
          .filter(w=>((w&0xffe0fc00)>>>0)===0x1a000000)
        assert.equal(adc.length>0,match,text)
        fast+=adc.length
      }
      const run=machine(target,image)
      for(const [b,status,out] of inputs) {
        const actual=run(b)
        assert.equal(actual.status,status,text)
        assert.deepEqual(actual.stdout,out,text)
        checked++
      }
    }
  }
  // A materialized record can feed a contiguous argument window.
  // Read it again after the call to exercise all original local stores.
  for(let width=2;width<=7;width++) {
    const fields=Array.from({length:width},(_,i)=>"n"+i)
    const values=fields.map((_,i)=>"x+%"+(17*i))
    const text=`record Item(${fields.join(",")}); buffer a[2]:Item;
      total(v:Item)=${fields.map(f=>"v."+f).join("+%")};
      main={x=read; a[0]->Item(${values.join(",")}); k=read; item=a[k];
        y=total(item); z=y; print z; print item.n0; print item.n${width-1}; 0;}`
    for(const target of all.filter(t=>t.endsWith("arm64")))for(const release of [false,true]){
      const image=Buffer.from(directCompile(text,target,{release}))
      assert.deepEqual(image,Buffer.from(seedCompile(text,target,{release})),target)
      const run=machine(target,image)
      for(const x of [0,1,255])for(const k of [0,1,2]){
        const actual=run(Buffer.of(x,k))
        const expected=k===2?"":k===1?"0\n0\n0\n":
          [x*width+17*width*(width-1)/2,x,x+17*(width-1),""].join("\n")
        assert.equal(actual.status,k===2?71:0,text)
        assert.equal(actual.stdout.toString(),expected,text)
        checked++
      }
    }
  }
  // Argument and result counts are independent. Exercise frames which
  // cannot use the private leaf convention, nested calls with earlier
  // arguments still live, and recovery from a failed checked call.
  for(const argc of [1,2,3,4,5,6,7])for(const width of [2,3,5,6,7]){
    const fields=Array.from({length:width},(_,i)=>"n"+i)
    const args=Array.from({length:argc},(_,i)=>"x"+i)
    const terms=args.map((p,i)=>p+"*%"+(i+3))
    const input=args.map((_,i)=>"x+%"+(5*i))
    const make=fields.map((_,i)=>"t+%"+(7*i))
    const src=`record Words(${fields.join(",")});
      calc(${args.join(",")})? = {
        x0==42=>fail 64;
        t:=${terms.join("+%")}; each i < x0 { t -> t+%i; }
        Words(${make.join(",")});
      }
      sum(a,v:Words,y)=a+%${fields.map(k=>"v."+k).join("+%")}+%y;
      exercise(x)?=sum(x+%123,calc(${input.join(",")})?,x+%2);
      main={x=read;print exercise(x) catch why=>why;0;}`
    for(const target of all.filter(t=>t.endsWith("arm64")))for(const release of [false,true]){
      const image=Buffer.from(directCompile(src,target,{release}))
      assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release})),target)
      const run=machine(target,image)
      for(const x of [0,1,42,255]){
        const actual=run(Buffer.of(x))
        const t=args.reduce((v,_,i)=>v+(x+5*i)*(i+3),x*(x-1)/2)
        const expected=x===42?64:2*x+125+width*t+7*width*(width-1)/2
        assert.equal(actual.status,0,src)
        assert.equal(actual.stdout.toString(),expected+"\n",src)
        ++checked
      }
    }
  }
  console.log("ok ",checked,"word-pair additions and record arguments including traps,",fast,"carry instructions")
}
