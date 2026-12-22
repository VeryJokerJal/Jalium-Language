// The split formula deliberately wraps above 2^31 in one variant.
// Independent execution must agree at that boundary, on each tail,
// after a counting overflow, and on the last in-bounds row.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

function program({field="n",list=false,checked=false,count=false,clear=false}={}) {
  const pair=field!==""
  const mul=checked?"*":"*%",plus=checked?"+":"+%"
  const value=pair?"Pair("+ (field==="n"?"i+%909,original":"original,i+%909") +")":"original"
  return `record Wide(hi,lo);record Pair(key,n);
    buffer data[273];buffer total[2]:Wide;
    ${list?"list":"buffer"} slots[63]:${pair?"Pair":"u32"};
    addPair(a:Wide,h,l)={
      carry={a.lo+%l<l=>1;0;};
      Wide(a.hi+%h+%carry,a.lo+%l);
    }
    add(h,l)={r=addPair(total[1],h,l); total[1]->r;0;}
    square(x)={
      a=x>>16;b=x&65535;
      middle=2${mul}a${mul}b${plus}((b${mul}b)>>16);
      do add(a${mul}a${plus}(middle>>16),x*%x);0;
    }
    run(start,end,prior)={
      used:=prior;
      each j in start..end {
        n=slots[j]${pair?"."+field:""};
        when n!=0 {
          ${count?"used->used"+plus+"1;":""}
          do square(n);
          ${clear?"slots[j]->"+(pair?"Pair(0,0)":"0")+";":""}
        }
      }
      used;
    }
    main={
      read into data[0..273]!=273=>65;
      total[1]->Wide(data[12:le32],data[16:le32]);
      each i<63 { original=data[20+i*4:le32]; slots[${list?"":"i"}]->${value}; }
      write 33;
      print run(data[0:le32],data[4:le32],data[8:le32]);
      answer=total[1]; print answer.hi;print answer.lo;
      each j<63 { r=slots[j]; ${pair?"print r.key; print r.n;":"print r;"} }
      0;
    }`
}
function sample(a,b,prior=0,at=64,big=0xffffffff) {
  const data=Buffer.alloc(273)
  for(const [i,x] of [a,b,prior,0xfedcba98,0xffffffee].entries())data.writeUInt32LE(x>>>0,i*4)
  let seed=0x63144159
  for(let i=0;i<63;i++) {
    seed=(Math.imul(1664525,seed)+1013904223)>>>0
    const value=i===at?big:i%5===0?0:i%7===0?0x7fffffff:seed&0x7fffffff
    data.writeUInt32LE(value,20+i*4)
  }
  return data
}

export function verifySquareScans({all,directCompile,seedCompile,execute}) {
  const inputs=[[0,0],[1,3],[0,4],[1,6],[3,11],[0,9],[0,33],[3,63],[0,63],[3,64],
    [64,64],[80,0],[0xffffffff,15],[64,65],[63,0xffffffff],[0,62,0xfffffffb],
    [0,17,0xfffffff2],[4,12,0xffffffff],[1,51,1,11,0x80000000],
    [1,51,1,40,0x8000ffff],[4,63,0,19,0xc0000002],[3,20,0,16]].map(x=>sample(...x))
  let runs=0,traps=0,fast=0
  function check(text,input=inputs,enabled=true) {
    const wasm=directCompile(text,"wasm32")
    const baseline=input.map(data=>{
      try{return [data,execute(wasm,data)]}
      catch(e){if(!(e instanceof WebAssembly.RuntimeError))throw e;return [data,null]}
    })
    for(const target of all.filter(t=>t.endsWith("-arm64"))){
      const image=Buffer.from(directCompile(text,target,{release:true}))
      assert(image.equals(seedCompile(text,target,{release:true})),target+" square seed")
      const wide=[0,1].some(i=>image.includes(Buffer.from([3+32*i,0x80,0xa0+i,0x6e])))
      assert.equal(wide,enabled,target+" "+text)
      if(wide)++fast
      const run=machine(target,image),dev=machine(target,Buffer.from(directCompile(text,target)))
      for(const [data,answer] of baseline){
        const opts={bufferBytes:273+16+4+63*8,maxSteps:800000,chunk:11}
        const expected=dev(data,opts),actual=run(data,opts)
        const key=target+" "+data.subarray(0,20).toString("hex")
        assert.equal(actual.status,expected.status,key)
        assert(actual.buffers.equals(expected.buffers),key+" entire output")
        assert(actual.stdout.equals(expected.stdout),key+" observable order")
        if(answer){
          assert.equal(actual.status,answer[0],key)
          assert(actual.stdout.equals(answer[1]),key+" wasm")
        }else{assert.equal(actual.status,71,key);++traps}
        ++runs
      }
    }
  }
  for(const field of ["","key","n"])for(const checked of [true,false]){
    check(program({field,checked,list:true}))
    check(program({field,checked,clear:true,count:true}))
    check(program({field,checked,clear:false,count:true}))
    check(program({field,checked,clear:true,count:false}))
  }
  const src=program({field:"n",count:true,clear:true})
  for(const [before,after] of [["2*%a","3*%a"],["x*%x","x*%a"],["a.lo+%l<l","a.lo+%l<h"],
      ["do square(n);","write 39;do square(n);"],["Pair(0,0)","Pair(0,1)"],
      ["used+%1","used+%2"],["slots[j].n","slots[j+%1].n"]])
    check(src.replace(before,after),inputs.slice(5,9),false)
  assert(fast>0&&traps>0)
  console.log("ok ",runs,"square reductions,",fast,"widened loops,",traps,"traps")
}
