// Extra cases for the same native release path as community R08.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"
import {targets} from "../web/compiler.mjs"

// Exercise scalar call evaluation with post-build keys, effects and traps.
// No one input shape or function name determines whether the fold is legal.
export function checkFiniteRows(direct,seed,wasm) {
  const hosts=Object.keys(targets).filter(t=>/-(arm64|x64)$/.test(t)||t==="wasm32")
  const data=Buffer.from(Array.from({length:256},(_,i)=>(113*i+29)&255))
  const helper="mix(n)={n==0=>0x80000005; (mix(n-1) *% 0x10abde77) ^ n;}"
  function mix(n) {
    let v=0x80000005
    for(let j=1;j<=n;j++)v=(Math.imul(v,0x10abde77)^j)>>>0
    return v
  }
  function encode(values,apply,step) {
    const out=Buffer.alloc(values.length*step)
    values.forEach((value,i)=>{
      const pair=apply(value,i)
      out.writeUInt32LE(pair[0],step*i)
      if(step===8)out.writeUInt32LE(pair[1],step*i+4)
    })
    return out
  }
  let checked=0,mapped=0
  function program(expr,body,key,step,second,cap=step*256,count=256) {
    return `buffer bytesIn[${count}];buffer result[${cap}];
      ${body}
      main={
        n=read into bytesIn[0..${count}]; n!=${count}=>65;
        each i<${count} {
          k=bytesIn[i]${key};
          result[i*${step}:le32]->${expr};
          ${step===8?"result[i*8+4:le32]->"+second+";":""}
        }
        write from result[0..result.size];
        0;
      }`
  }
  function verify(label,src,input,expected,table=null,status=0,stored=null,platforms=hosts) {
    for(const target of platforms) {
      const build={release:true},who=target+" "+label
      const image=Buffer.from(direct(src,target,build))
      assert.deepEqual(image,Buffer.from(seed(src,target,build)),who+" J0")
      if(target==="wasm32"){
        if(status)assert.throws(()=>wasm(image,input),WebAssembly.RuntimeError,who)
        else assert.deepEqual(wasm(image,input),[status,expected],who)
      }else{
        const result=machine(target,image)(input,{profile:true,bufferBytes:stored?.length??0})
        assert.equal(result.status,status,who)
        assert.deepEqual(result.stdout,expected,who)
        if(stored)assert.deepEqual(result.buffers,stored,who+" committed bytes")
        if(table){
          const step=expected.length/input.length,keys=table.length/step
          if(target.endsWith("-arm64")&&keys<=16&&input.length>=64){
            assert.equal(result.profile.interleavedStores,Math.ceil(input.length/16)*(step/4),who)
            // Constants stay in registers. Varying lanes keep the exact
            // per-key result bytes, including high bits, in column order.
            for(let col=0;col<step;col++){
              const lane=Buffer.alloc(16)
              for(let i=0;i<keys;i++)lane[i]=table[i*step+col]
              if(lane.subarray(0,keys).some(x=>x!==lane[0]))
                assert(image.includes(lane),who+" complete column "+col)
            }
          }else if(target.endsWith("-x64")&&src.includes("bytesIn[i]%"+keys+";")&&
              (keys&(keys-1))!==0){
            const width=2**Math.ceil(Math.log2(keys))
            const indexed=(width-1-keys)*step<=64
            const layout=indexed?Buffer.alloc((width-1)*step):table
            if(indexed)for(let i=0;i<keys;i++){
              table.copy(layout,Math.floor(i*width/keys)*step,i*step,(i+1)*step)
            }
            assert(image.includes(layout),who+" complete remainder table")
          }else assert(image.includes(table),who+" complete row table")
          assert(result.steps<6000,who+" bounded lookup")
          mapped++
        }
      }
      checked++
    }
  }
  for(const [mode,keys,reduced] of [["%9",9,x=>x%9],["&7",8,x=>x&7],[">>5",8,x=>x>>>5]]) {
    for(const step of [4,8]) {
      const src=program("mix(k)",helper,mode,step,"mix(k+12)")
      const pair=x=>[mix(x),mix(x+12)]
      const table=encode(Array.from({length:keys},(_,i)=>i),pair,step)
      verify(mode+" "+step,src,data,encode(data,x=>pair(reduced(x)),step),table)
    }
  }
  // Constant branches, a sparse mask and even the full byte domain
  // exercise the ends of the scratch table with non-recursive calls.
  const dyn="f(n)={n<90=>0x8000_0001+%n; (n<<23) ^ 0xf0f0_f0f0;}"
  const f=x=>(x<90?0x80000001+x:(x<<23)^0xf0f0f0f0)>>>0
  for(const [key,keys,at] of [["",256,x=>x],["&0x55",86,x=>x&85],["%37",37,x=>x%37]]){
    const pair=x=>[f(x),f(x+1)]
    const table=encode(Array.from({length:keys},(_,i)=>i),pair,8)
    verify(key+" branches",program("f(k)",dyn,key,8,"f(k+1)"),data,encode(data,x=>pair(at(x)),8),table)
  }
  // Check the mask and the two-nibble reduction for every small
  // divisor. Include aligned, overlapping last and short scalar groups.
  for(const divisor of [...Array.from({length:17},(_,i)=>i+1),23,30,31,32,33,47,63,64,65,119,127,128,129,239,247,255,256])for(const step of [4,8]){
    const counts=divisor<=17?[256,divisor+63]:[256]
    if(divisor===11)counts.push(16,63,255,257)
    for(const count of counts){
      const bytes=Buffer.concat([data,data]).subarray(0,count)
      const src=program("f(k)",dyn,"%"+divisor,step,"f(k+1)",count*step,count)
      const pair=x=>[f(x),f(x+1)]
      const table=encode(Array.from({length:divisor},(_,i)=>i),pair,step)
      verify("remainder "+divisor+" x "+step+" n="+count,src,bytes,
        encode(bytes,x=>pair(x%divisor),step),table)
    }
  }
  // Every byte value and every legal byte modulus, with both record
  // sizes and all padding transitions on the division-free x64 path.
  for(let divisor=1;divisor<=256;divisor++)for(const step of [4,8]){
    const src=program("f(k)",dyn,"%"+divisor,step,"f(k+1)")
    const pair=x=>[f(x),f(x+1)]
    const table=encode(Array.from({length:divisor},(_,i)=>i),pair,step)
    verify("all bytes %"+divisor+" x "+step,src,data,encode(data,x=>pair(x%divisor),step),
      table,0,null,["linux-x64"])
  }
  const alias=program("mix(k)",helper,"&7",4)
    .replace("buffer bytesIn[256];buffer result[1024];","buffer bytesIn[1024];")
    .replaceAll("result[","bytesIn[").replace("result.size","bytesIn.size")
  const record=Buffer.alloc(1024)
  data.copy(record)
  for(let i=0;i<data.length;i++)record.writeUInt32LE(mix(record[i]&7),4*i)
  verify("read after write",alias,data,record)
  // The final word is one byte short. Every earlier store, including
  // the first half of the last record, must have completed in order.
  const short=program("mix(k)",helper,"%7",8,"mix(k+7)",2047)
  const prefix=encode(data,x=>[mix(x%7),mix(x%7+7)],8).subarray(0,2044)
  verify("short destination",short,data,Buffer.alloc(0),null,71,
    Buffer.concat([data,prefix,Buffer.alloc(3)]))
  // A call that can observe or change state cannot become a lookup.
  const effect=program("change(k)","seq:=0; change(x)={seq->seq+1; x+seq;}","&3",4)
  verify("global effects",effect,data,encode(data,(x,i)=>[(x&3)+i+1],4))
  const output=program("touch(k)","touch(x)={when x==2 {write 'X';} x;}","%5",4)
  verify("conditional output",output,data,Buffer.concat([
    Buffer.from("X".repeat(data.filter(v=>v%5===2).length)),encode(data,x=>[x%5],4)]))
  const under=program("sub(k)","sub(x)={x<3=>x; 5-x;}","%9",4)
  const small=Buffer.from(data)
  for(let i=0;i<small.length;i++)small[i]=i%6
  verify("unreached underflow",under,small,encode(small,x=>[x<3?x:5-x],4))
  const bad=Buffer.from(small)
  bad[13]=7
  const before=Buffer.alloc(1024)
  encode(small.subarray(0,13),x=>[x<3?x:5-x],4).copy(before)
  verify("runtime underflow",under,bad,Buffer.alloc(0),null,71,Buffer.concat([bad,before]))
  const zero=program("ratio(k)","ratio(x)=91/(x-%7);","&7",4)
  verify("runtime zero divisor",zero,bad,Buffer.alloc(0),null,70)
  const deep=program("mix(k)",helper,"&63",4)
  verify("depth fallback",deep,data,encode(data,x=>[mix(x&63)],4))
  console.log("ok ",checked,"finite row cases,",mapped,"packed tables, effects, depth, bounds and traps")
}
