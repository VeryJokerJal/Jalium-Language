// Compare both bounded history and checkpoint lowering against a full
// sequence oracle. It also models the priority of checked operations.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

const max=0xffffffff
const divide=Buffer.from("a208c11a2594021b","hex") // UDIV, MSUB on ARM64
const history=Buffer.from("e0e7074fe00300ad","hex") // MOVI, STP Q0, Q0 on ARM64
function walk({list=false,words=false,size=256,op="+%",before=false,start=false,recover=false,spill=0}={}) {
  const update=op?`s->s ${op} v;`:""
  return `
    buffer bytes[276]; ${list?"list":"buffer"} nodes[${size}]${words?":u32":""};
    traverse(x,seed,a,b)${recover?"?":""}={
      ${Array.from({length:spill},(_,i)=>`pad${i}=seed+%${i};`).join("")}
      v:=x; s:=seed;
      each i ${start?"in a..b":"< b"} {
        ${before?update:""}
        v->nodes[v];
        ${before?"":update}
      }
      print v; s;
    }
    main={
      read into bytes[0..276]!=276=>65;
      each j < ${list?"bytes[16:le32]":Math.min(256,size)} { nodes[${list?"":"j"}] -> bytes[j+20]; }
      ${size>256?"nodes[256] -> 9;":""}
      write 33;
      s=traverse(bytes[0:le32],bytes[4:le32],bytes[8:le32],bytes[12:le32])${recover?" catch err=>err":""};
      print s;
      0;
    }`
}

function packet(x,seed,a,b,n=256,period=17,tail=3) {
  const data=Buffer.alloc(276)
  for(const [i,z] of [x,seed,a,b,n].entries())data.writeUInt32LE(z,4*i)
  for(let i=0;i<256;i++)data[20+i]=(i+1<period+tail?i+1:tail)
  return data
}

function oracle(o,data) {
  const n=o.list?data.readUInt32LE(16):o.size??256
  let v=data.readUInt32LE(0),s=data.readUInt32LE(4)
  const a=o.start?data.readUInt32LE(8):0, b=data.readUInt32LE(12)
  const op=o.op??"+%",seen=new Map,values=[]
  // First determine the exact sequence, including a chain leading
  // into the first repeated node. Evaluate failures in source order.
  function apply(k,copies) {
    switch(op) {
      case "+": if(k*copies>max-s)return false
      case "+%":s=(s+k*copies)>>>0;break
      case "-": if(k*copies>s)return false
      case "-%":s=(s-k*copies)>>>0;break
      case "^":if(copies%2)s=(s^k)>>>0;break
      case "|":s=(s|k)>>>0;break
      case "&":s=(s&k)>>>0;break
    }
    return true
  }
  const overflow=o.recover?[0,"!75\n"]:[71,"!"]
  let left=Math.max(0,b-a)
  while(left>0&&!seen.has(v)){
    seen.set(v,values.length)
    if(o.before&&!apply(v,1))return overflow
    if(v>=n)return [71,"!"]
    let k=v
    v=v===256?9:data[20+v]
    values.push([o.before?k:v,v])
    if(!o.before&&!apply(v,1))return overflow
    --left
  }
  if(left){
    const period=values.slice(seen.get(v)),repeat=Math.floor(left/period.length)
    if(repeat)for(const [k] of period)if(!apply(k,repeat))return overflow
    for(const [k,y] of period.slice(0,left%period.length)){
      if(!apply(k,1))return overflow
      v=y
    }
  }
  return [0,"!"+v+"\n"+s+"\n"]
}

export function verifyWalks({all,compile,seedCompile,execute}) {
  const small=[packet(0,max,0,0),packet(0,10,2,1),packet(1,12,0,1),packet(2,37,0,7),
    packet(0,0,0,33),packet(1,max-30,1,51),packet(3,2,0,77),packet(17,0,0,201,56,39),
    packet(29,5,2,13,31),packet(0,4,1,10,0),packet(max,0,1,1),packet(max,max,1,2)]
  const huge=[packet(0,0,0,max,256,1,0),packet(0,max,0,max,256,2,0),
    packet(0,0,0,max,256,255,1),packet(0,2047,0,max,256,35,221),
    packet(256,129,0,max),packet(257,129,0,max),
    packet(0,0xfffffff0,0,max,256,1,255),packet(0,0x80000001,0,max,256,256,0),
    packet(0,0x7fff0001,0,0x800000c1,256,192,64),packet(0,126,0,255,256,256,0),
    packet(0,3,0,256,256,256,0),packet(0,5,0,257,256,256,0),
    packet(3,max,16,0x80000000,32,9,8),packet(4,0,max-1023,max,48,12,17),
    packet(0,0,0,333333,256,1,1),packet(0,0,0,2468345,256,61,0),
    packet(0,1,0,max,128,7,17),packet(32,91,0,max,128,51,111)]
  let x=177013
  for(let i=0;i<19;i++){
    const random=()=>x=(Math.imul(x,1664525)+1013904223)>>>0
    const data=packet(random()>>>24,random(),random()>>>5,random(),1+(random()>>>24))
    for(let j=20;j<data.length;j++)data[j]=random()>>>24
    huge.push(data)
  }
  const positive=[{}, {spill:77,op:"^"}, {spill:108,op:"+",start:true,recover:true,before:true}, {op:""}, {op:"-%",before:true}, {op:"^",start:true}, {op:"&"},
    {op:"|"}, {op:"|",before:true}, {op:"&",before:true}, {op:"+%",before:true},
    {op:"-%"}, {op:"^",before:true}, {size:255,op:"+%"}, {size:257,op:"-%"}, {list:true,op:"-%"},
    {words:true,op:"|",start:true,before:true}, {words:true,op:"-%"}, {size:32,op:"+"},
    {op:"-",before:true}, {op:"+",recover:true}, {op:"-",recover:true,start:true},
    {op:"+",recover:true,before:true}, {list:true,words:true,op:"^"},
    {list:true,words:true,op:"-%",start:true}, {list:true,words:true,op:"",start:true},
    {list:true,words:true,op:"+",before:true,recover:true,start:true}]
  let cases=0,traps=0,recovered=0,large=0
  for(const o of positive) {
    const src=walk(o)
    for(const target of all)for(const release of [true,false]){
      const bin=Buffer.from(compile(src,target,{release}))
      const label=target+" "+JSON.stringify(o)
      assert.deepEqual(bin,Buffer.from(seedCompile(src,target,{release})),label+" seed")
      if(target.endsWith("-arm64")){
        assert.equal(bin.includes(divide),release,label+" lowering")
        const eligible=!o.list&&!o.words&&(o.size??256)===256&&!["+","-"].includes(o.op)
        assert.equal(bin.includes(history),release&&eligible,label+" bounded history")
      }
      const run=target==="wasm32"?null:machine(target,bin)
      for(const data of release?small.concat(huge):small) {
        const [status,out]=oracle(o,data)
        const key=label+" "+data.subarray(0,20).toString("hex")
        if(run){
          const r=run(data,{chunk:17,maxSteps:280000})
          assert.equal(r.status,status,key)
          assert.equal(r.stdout.toString(),out,key)
        }else{
          let r
          try{r=execute(bin,data)}
          catch(error){if(!(error instanceof WebAssembly.RuntimeError)||status!==71)throw error}
          if(r){
            assert.equal(r[0],status,key)
            assert.equal(r[1].toString(),out,key)
          }
        }
        if(status)traps++
        if(out==="!75\n")recovered++
        if(huge.includes(data))large++
        cases++
      }
    }
  }
  const original=walk({start:true})
  const variants=[
    original.replace("in a..b","< 17"),
    original.replace("v->nodes[v];","v->nodes[i&255];"),
    original.replace("v->nodes[v];","nodes[v]->v;v->nodes[v];"),
    original.replace("v->nodes[v];","v->nodes[v];write v;"),
    original.replace("s +% v","s +% i"),
    original.replace("s +% v","s +% s"),
    original.replace("s +% v","s +% nodes[v]"),
    original.replace("s +% v","s *% v"),
    original.replace("v->nodes[v];","v->nodes[s&255];"),
    original.replace("s->s +% v;","v->v +% s;")]
  let rejected=0
  for(const text of variants)for(const target of all.filter(t=>t.endsWith("-arm64"))){
    const bin=Buffer.from(compile(text,target,{release:true}))
    assert(!bin.includes(divide),target+" unproven walk "+text)
    const run=machine(target,bin),dev=machine(target,Buffer.from(compile(text,target)))
    for(const data of small.slice(0,7)) {
      const a=run(data),b=dev(data)
      assert.equal(a.status,b.status)
      assert.deepEqual(a.stdout,b.stdout)
      ++rejected
    }
  }
  assert(traps&&recovered&&large)
  console.log("ok ",cases,"table walks,",large,"large requests,",traps,"traps,",recovered,"caught,",rejected,"fallbacks")
}
