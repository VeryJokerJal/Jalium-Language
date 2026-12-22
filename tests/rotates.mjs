// Compare shifts and rotations against independent u32 arithmetic.
// A local, its complement, two different locals and two reads must
// retain their distinct source-level evaluation counts.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

const right=(x,k)=>Number(((BigInt(x)<<32n|BigInt(x))>>BigInt(k&31))&0xffffffffn)
const values=[0,1,3,17,255,256,0x80000000,0xffffffff,0xaaaa5555,0x2d079bef]
export function verifyRotates({compile,seedCompile,all,execute}){
  const expr=(name,k,r=false)=>r?`((${name} << ${32-k}) | (${name} >> ${k}))`
    :`((${name} >> ${k}) | (${name} << ${32-k}))`
  const pairs=Array.from({length:31},(_,i)=>[expr("x",i+1,!!(i&1)),x=>right(x,i+1)])
  pairs.push(
    [`${expr("x",12)} ^ ${expr("x",17)}`,x=>right(x,12)^right(x,17)],
    [`y & ${expr("x",1)}`,(x,y)=>y&right(x,1)],
    [`x | ${expr("y",9)}`,(x,y)=>x|right(y,9)],
    ["(x>>35)|(x<<61)",x=>right(x,3)],
    ["(x>>13)|(y<<19)",(x,y)=>x>>>13|y<<19],
    ["(x>>13)|(x<<18)",x=>x>>>13|x<<18],
    ["(x>>4)+(x<<28)",x=>right(x,4)],
    ["(x>>0)|(x<<32)",x=>x],
    ["(x>>31)^(x<<1)",x=>right(x,31)],
    [`x+%(y+%(x+%(y+%(x+%(y+%${expr("x",29)})))))`,(x,y)=>3*(x+y)+right(x,29)]
  )
  const source=`buffer data[8];
    ${pairs.map(([s],i)=>`f${i}(x,y)=${s};`).join("\n")}
    main={got=read into data[0..8];x=data[0:le32];y=data[4:le32];
      ${pairs.map(([s],i)=>`print f${i}(x,y);v${i}=${s};print v${i};`).join("\n")}
      last=(read>>3)|(read<<29);print last;0;}`
  for(const t of all)for(const release of [false,true]){
    const image=Buffer.from(compile(source,t,{release}))
    assert(image.equals(Buffer.from(seedCompile(source,t,{release}))),t+" rotate seed")
    const run=t==="wasm32"?null:machine(t,image)
    for(const x of values){
      const data=Buffer.alloc(10)
      const y=(x^0x5a92cca7)>>>0
      data.writeUInt32LE(x);data.writeUInt32LE(y,4)
      data[8]=72;data[9]=5
      const expected=pairs.map(([,fn])=>(String(fn(x,y)>>>0)+"\n").repeat(2)).join("")+((9|5<<29)>>>0)+"\n"
      const res=run?run(data):null
      const [status,out]=res?[res.status,res.stdout]:execute(image,data)
      assert.equal(status,0)
      assert.equal(out.toString(),expected,t+" "+x)
    }
  }
  console.log("ok  all 31 rotations, fused logical operands, stack depth and nonmatching shifts")
}
