// Short reads, partial frames and recoverable arithmetic. Each program
// is compiled by two independent front ends, using both build modes.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"
import {targets} from "../web/compiler.mjs"

function* variants(src,direct,seed,wasm) {
  for(const target of Object.keys(targets))for(const release of [false,true]) {
    const label=target+(release?" release":" dev")
    const image=Buffer.from(direct(src,target,{release}))
    const other=Buffer.from(seed(src,target,{release}))
    assert(image.equals(other),label+" different J0 and self-hosted images")
    if(target==="check"||target==="macos-system")continue
    const native=target!=="wasm32"
    const run=native?machine(target,image):(data=>{
      const [status,stdout]=wasm(image,data)
      return {status,stdout}
    })
    yield {run,target,release,native,label}
  }
}

// Force the values through runtime code, including a call in which the
// sign bit has a different position in each narrow integer argument.
function decimalLines(compilers) {
  const src=`buffer src[16];
showByte(a:i8,b:i16)={print a;print b;0;}
main={
    n=read into src[0..16];
    n!=16=>65;
    a=src[0:le32];
    b=src[4:le32];
    c=src[8:le32];
    d=src[12:le32];
    do showByte(-128,-32768);
    print i32.fromBits(a);
    print i64.fromBits(a,b);
    print u64.fromBits(a,b);
    print i128.fromBits(a,b,c,d);
    print u128.fromBits(a,b,c,d);
    0;
}`
  const values=new Set([0n,1n,-1n,-7n])
  // Crossing a decimal boundary may add a partial group. Preserve
  // interior zero groups even when the leading group is a single digit.
  for(let ten=1n;ten<=10n**38n;ten*=10n){
    for(const delta of [-1n,0n,1n]){
      values.add(ten+delta)
      values.add(-ten+delta)
    }
  }
  for(const n of [31n,32n,63n,64n,95n,96n,127n,128n]){
    for(const delta of [-1n,0n,1n]){
      values.add((1n<<n)+delta)
      values.add(-(1n<<n)+delta)
    }
  }
  let state=0x537b0a4c
  function next(){
    state=(Math.imul(state,1664525)+1013904223)>>>0
    return BigInt(state)
  }
  for(let i=0;i<96;i++)values.add(next()|(next()<<32n)|(next()<<64n)|(next()<<96n))
  let count=0
  for(const {run,target,native,label} of variants(src,...compilers)){
    for(const value of values){
      const data=Buffer.alloc(16)
      data.writeBigUInt64LE(BigInt.asUintN(64,value))
      data.writeBigUInt64LE(BigInt.asUintN(64,value>>64n),8)
      const numbers=[-128,-32768,BigInt.asIntN(32,value),BigInt.asIntN(64,value),
                     BigInt.asUintN(64,value),BigInt.asIntN(128,value),BigInt.asUintN(128,value)]
      const expected=numbers.join("\n")+"\n"
      const result=run(data,{profile:true})
      assert.equal(result.status,0,label)
      assert.equal(result.stdout.toString(),expected,label+" "+value)
      count++
      if(!native)continue
      assert.equal(result.transfers,1+numbers.length,label+" one write per line")
      assert(result.profile.peak<512,label+" bounded decimal stack")
      if(value!==-(1n<<127n))continue
      for(const chunk of [1,2,5,13]){
        const short=run(data,{chunk})
        assert.equal(short.status,0,label)
        assert.equal(short.stdout.toString(),expected,label)
        const writes=numbers.reduce((n,x)=>n+Math.ceil((String(x).length+1)/chunk),0)
        assert.equal(short.transfers,Math.ceil(data.length/chunk)+writes,label)
      }
      if(!target.startsWith("windows")){
        const retry=run(data,{interruptAt:[2,3,6,10]})
        assert.equal(retry.status,0,label)
        assert.equal(retry.stdout.toString(),expected,label)
      }
      const failure=run(data,{fault:"write"})
      assert.equal(failure.status,73,label)
      assert.equal(failure.stdout.length,0,label)
    }
  }
  console.log("ok ",count,"dynamic decimal cases, short writes, interruptions and output failure")
}

function shortReads(compilers) {
  const samples=[
    ["buffer b[8];main={n=read once into b[0..8];write from b[0..n];n;}",true],
    ["buffer b[8];main={n=read once into b[0..8];n;}",false],
    ["buffer b[12];step(lo)={n=read once into b[lo..11];write from b[lo..lo+n];n;}main=step(3);",true],
    ["buffer pad[13];buffer b[12];step(lo)={n=read once into b[lo..11];write from b[lo..lo+n];n;}main=step(3);",true],
    ["buffer pad[13];buffer b[12];step(lo,hi)={n=read once into b[lo..hi];write from b[lo..lo+n];n;}main=step(3,11);",true]
  ]
  let cases=0
  for(const [src,output] of samples)for(const {run,native,target,label} of variants(src,...compilers)){
    for(const chunk of [1,2,3,8,48])for(const size of [0,1,3,9]){
      const data=Buffer.from("abcdefghi").subarray(0,size)
      const count=Math.min(chunk,size,native?8:1)
      const expected=data.subarray(0,output?count:0)
      const {status,stdout}=run(data,{chunk})
      assert.equal(status,count,label)
      assert.deepEqual(stdout,expected,label)
      if(native) {
        assert.equal(run(data,{fault:"read",chunk}).status,73,label)
        if(!target.startsWith("windows")){
          const retry=run(data,{chunk,interruptAt:[1,2]})
          assert.equal(retry.status,count,label)
          assert.deepEqual(retry.stdout,expected,label)
          assert.equal(retry.transfers,3+(output&&count?1:0),label)
        }else if(!size)assert.equal(run(data,{pipe:false}).status,0,label)
      }
      cases++
    }
  }
  const empty="buffer b[1];main=read once into b[1..1];"
  for(const {run,native,label} of variants(empty,...compilers)){
    const result=run(Buffer.from([1]),{fault:"read"})
    assert.equal(result.status,0,label)
    if(native)assert.equal(result.transfers,0,label)
  }
  const bad="buffer b[1];main=read once into b[read..1];"
  for(const {run,native,label} of variants(bad,...compilers)){
    if(native) {
      const result=run(Buffer.from([2]))
      assert.equal(result.status,71,label)
      assert.equal(result.transfers,1,label)
    }else assert.throws(()=>run(Buffer.from([2])),WebAssembly.RuntimeError,label)
  }
  console.log("ok ",cases,"short-read cases, interruptions, empty and invalid ranges")
}

// W2 carries the Linux write length and is also a possible scratch
// register when a bound has no immediate encoding. Pass the limit and
// a dynamic length through distinct registers across the range check.
function largeWrites(compilers) {
  let cases=0
  for(const capacity of [4096,4097,5003,65537]) {
    const src=`buffer input[4]; buffer payload[${capacity}];
      output(count)={ write from payload[0..count]; count&255; }
      main={ n=read into input[0..4]; payload[0]->65; payload[${capacity-1}]->90;
             output(input[0:le32]); }`
    for(const {run,native,target,label} of variants(src,...compilers)){
      for(const count of [0,1,3,capacity-1,capacity,capacity+1,0xffffffff]){
        const data=Buffer.alloc(4)
        data.writeUInt32LE(count)
        const name=label+" "+count+"/"+capacity
        if(count>capacity && !native)assert.throws(()=>run(data),WebAssembly.RuntimeError,name)
        else {
          const expected=Buffer.alloc(count<=capacity?count:0)
          if(expected.length)expected[0]=65
          if(count===capacity)expected[capacity-1]=90
          const r=run(data,{chunk:257})
          assert.equal(r.status,count<=capacity?count&255:71,name)
          assert.equal(r.stdout.length,expected.length,name)
          assert.deepEqual(r.stdout,expected,name)
          if(native&&count<=capacity){
            const fail=run(data,{fault:"write"})
            assert.equal(fail.status,count?73:0,name)
            assert.equal(fail.stdout.length,0,name)
            if(!target.startsWith("windows")){
              const again=run(data,{chunk:257,interruptAt:[2,3,5]})
              assert.equal(again.status,count&255,name)
              assert.deepEqual(again.stdout,expected,name)
            }
          }
        }
        ++cases
      }
    }
  }
  console.log("ok ",cases,"large output bounds, live lengths, empty writes and retries")
}

// The short-circuit exits may return any two codes. Use the count
// again after the checked addition, both with and without a leading
// buffer. A similar second guard that tests one must stay independent.
function readExits(compilers) {
  let cases=0
  for(const once of [false,true])for(const [pad,guard] of [[false,0],[true,0],[false,1]]){
    const src=`${pad?"buffer pad[13];":""}buffer data[11];main={
      first=read;
      n=read ${once?"once ":""}into data[first..9];
      n==0 and first==0=>31;
      n==${guard}=>89;
      end=first+n;
      print n;
      print end;
      write from data[first..end];
      0;
    }`
    for(const {run,target,native,label} of variants(src,...compilers)){
      for(const first of [0,1,7,8,9,10])for(const chunk of [1,3,13])for(const available of [0,1,5,10]){
        const body=Buffer.from("abcdefghij").subarray(0,available)
        const data=Buffer.concat([Buffer.from([first]),body])
        const name=[label,first,chunk,available,pad,guard,once].join(" ")
        if(first>9 && !native)assert.throws(()=>run(data),WebAssembly.RuntimeError,name)
        else {
          const n=Math.min(available,9-first,once?(native?chunk:1):9)
          const status=first>9?71:n===0&&first===0?31:n===guard?89:0
          const expected=status?Buffer.alloc(0):
            Buffer.concat([Buffer.from(n+"\n"+(first+n)+"\n"),body.subarray(0,n)])
          const result=run(data,{chunk})
          assert.equal(result.status,status,name)
          assert.deepEqual(result.stdout,expected,name)
          if(native && !target.startsWith("windows") && first<9) {
            const retry=run(data,{chunk,interruptAt:[2,3]})
            assert.equal(retry.status,status,name)
            assert.deepEqual(retry.stdout,expected,name)
          }
        }
        cases++
      }
    }
  }
  console.log("ok ",cases,"read exits, live byte counts, independent guards and interrupted advances")
}

// A truncated record can never publish partial output. Completed
// frames preceding a failure remain visible even after coalescing.
function stream(compilers,src,[data,expected]) {
  const size=data.length
  const blocks=Buffer.concat([data,data,data])
  const out=Buffer.concat([expected,expected,expected])
  let cases=0
  let negatives=0
  for(let i=8;i<blocks.length;i+=16)if(blocks.readBigInt64LE(i)===-1n)negatives++
  for(const {run,native,label,release,target} of variants(src,...compilers)) {
    for(const chunk of (native?[633,4096,4224,8192,16385]:[1])) {
      const result=run(blocks,{chunk,profile:true})
      assert.equal(result.status,0,label)
      assert.deepEqual(result.stdout,out,label)
      if(native && release) {
        assert.equal(result.profile.divides64,3*256-(target.endsWith("-x64")?negatives:0),label)
        assert(result.steps<17000,label+" scalar fallback "+result.steps)
        if(target==="macos-arm64"||target==="linux-arm64"){
          assert.equal(result.profile.peak,0,label+" unnecessary frame")
          assert.equal(result.profile.stackStore+result.profile.stackLoad,0,label+" status spill")
        }
      }
      const tail=run(blocks.subarray(0,-1),{chunk})
      assert.equal(tail.status,65,label)
      assert.deepEqual(tail.stdout,out.subarray(0,size*2),label)
      cases+=2
      for(const pos of [0,size,2*size-16,3*size-16])for(const divisor of [0n,-1n]){
        const broken=Buffer.from(blocks)
        broken.writeBigInt64LE(-(1n<<63n),pos)
        broken.writeBigInt64LE(divisor,pos+8)
        const failed=run(broken,{chunk})
        assert.equal(failed.status,71,label)
        assert.deepEqual(failed.stdout,out.subarray(0,pos-pos%size),label)
        cases++
      }
    }
  }
  console.log("ok ",cases,"coalesced and split frames, distinct failures preserve previous results")
}

// A fallible record kernel can be lowered as a whole leaf only when
// nothing remains to be done after its loop. Observe errors separately
// from hard bounds traps, including the prefix committed before either.
function recordLeaves(compilers,src) {
  const kernel=src.slice(0,src.indexOf("main [")).replace("[8192]","[113]").replace("< 256","< 6")
  const main=`main={
    n=read into data[0..data.size];
    assert n==data.size;
    offset=read;
    code=process(offset) catch e=>e;
    write from data[0..data.size];
    code;
  }`
  const min=-(1n<<63n)
  let cases=0
  for(const [signed,after,ret] of [[true,false,0],[false,false,0],[true,false,9],[true,true,0]]) {
    const prefix=signed?kernel:kernel.replaceAll("i64.fromBits","u64.fromBits").replace("base + i * 16","i * 16 + base")
    const source=prefix.replace("    0;\n}",(after?"    print base;\n":"")+"    "+ret+";\n}")+main
    const sample=Buffer.from(Array.from({length:114},(_,i)=>i*53+23))
    for(const {run,native,target,label,release} of variants(source,...compilers)){
      for(const base of [0,1,17,18,97,98,99,255])for(const stop of [-1,0,2,5])for(const neg of [false,true]){
        if(neg && !signed)continue
        const data=Buffer.from(sample)
        data[113]=base
        if(stop>=0 && base+16*(stop+1)<=113){
          data.writeBigInt64LE(min,base+16*stop)
          data.writeBigInt64LE(neg?-1n:0n,base+16*stop+8)
        }
        // The ordinary -1 shortcut must store both results and
        // continue. The positive dividend is wider than one word.
        if(neg && stop<0 && base+16<=113){
          data.writeBigInt64LE(0x1234567890abcdefn,base)
          data.writeBigInt64LE(-1n,base+8)
        }
        const expected=Buffer.from(data.subarray(0,113))
        let status=ret
        for(let i=0;i<6;i++){
          const at=base+16*i
          if(at+16>113){status=71;break}
          const a=signed?data.readBigInt64LE(at):data.readBigUInt64LE(at)
          const b=signed?data.readBigInt64LE(at+8):data.readBigUInt64LE(at+8)
          if(b===0n){status=76;break}
          if(a===min && b===-1n){status=75;break}
          expected.writeBigUInt64LE(BigInt.asUintN(64,a/b),at)
          expected.writeBigUInt64LE(BigInt.asUintN(64,a%b),at+8)
        }
        const name=[label,signed,after,ret,base,stop,neg].join(" ")
        if(!native && status===71)assert.throws(()=>run(data),WebAssembly.RuntimeError,name)
        else {
          const result=run(data,{bufferBytes:113,profile:true})
          const output=status===71?Buffer.alloc(0):after && status===ret?
            Buffer.concat([Buffer.from(base+"\n"),expected]):expected
          assert.equal(result.status,status,name)
          assert.deepEqual(result.stdout,output,name)
          if(native)assert.deepEqual(result.buffers,expected,name)
          if(release && status===0 && !after && native){
            const p=result.profile
            if(target.endsWith("-arm64")){
              assert.equal(p.divides64,6,name)
              // Only the caller's byte read and Windows I/O use the stack.
              assert(p.peak<=32 && p.stackLoad<=25 && p.stackStore<=25,name)
            }else{
              // The -1 case uses checked NEG instead of IDIV. No frame
              // pointer, local slots or callee saves in the worker.
              const win=target.startsWith("windows-")
              assert.equal(p.divides64,neg?5:6,name)
              assert(p.peak<=(win?88:40) && p.stackLoad<=(win?44:32)
                && p.stackStore<=(win?77:41),name)
            }
          }
        }
        cases++
      }
    }
  }
  console.log("ok ",cases,"fallible record functions, catch codes, committed prefixes and trailing effects")
}

// Compare the touched RAM even when the program traps. In a short
// destination the low word of a value may be observable before its high
// word faults. A speculative full-width store would lose that prefix.
function shiftedRecords(compilers) {
  let cases=0
  for(const [step,out,suffix,high] of [[16,0,false,false],[24,0,true,false],
      [24,16,false,false],[1,0,true,false],[16,0,false,true]]) {
    const term="i*"+step
    const a=suffix?term+"+base":"base+"+term
    const field=n=>n?"pos+"+n:"pos"
    const src=`buffer b[128];main={
      n=read into b[0..b.size];assert n==b.size;
      base=${high?"0xffff_ffff-read":"read"};
      each i<4 {
        pos=${a};
        x=i64.fromBits(b[pos:le32],b[pos+4:le32]);
        y=i64.fromBits(b[pos+8:le32],b[pos+12:le32]);
        q=x/y;r=x%y;
        b[${field(out)}:le32]->bits(q);
        b[${field(out+4)}:le32]->bits(q,1);
        b[${field(out+8)}:le32]->bits(r);
        b[${field(out+12)}:le32]->bits(r,1);
      }
      0;
    }`
    for(const {run,native,label,release} of variants(src,...compilers)){
      if(!native)continue
      for(const first of [0,1,3,8,21,32,47,64,65,75,84,93,100,109,112,113,119,120,128,255]){
        const data=Buffer.from(Array.from({length:129},(_,i)=>i*229+123))
        data[128]=first
        const expected=Buffer.from(data.subarray(0,128))
        let status=0
        rows:for(let i=0;i<4;i++){
          const pos=(high?0xffffffff-first:first)+i*step
          if(pos+16>128){status=71;break}
          const x=expected.readBigInt64LE(pos),y=expected.readBigInt64LE(pos+8)
          if(!y||(x===-(1n<<63n)&&y===-1n)){status=71;break}
          const bytes=Buffer.alloc(16)
          bytes.writeBigInt64LE(x/y)
          bytes.writeBigInt64LE(x%y,8)
          for(let j=0;j<16;j+=4){
            const p=pos+out+j
            if(p+4>128){status=71;break rows}
            bytes.copy(expected,p,j,j+4)
          }
        }
        const r=run(data,{bufferBytes:128,profile:true})
        const name=[label,step,out,suffix,high,first].join(" ")
        assert.equal(r.status,status,name)
        assert.deepEqual(r.buffers,expected,name)
        if(release && status===0 && out===0 && step>1)
          assert.equal(r.profile.divides64,4,name)
        cases++
      }
    }
  }
  console.log("ok ",cases,"shifted record streams, unaligned access and partial stores")
}

export function verifyCommunityIO(direct,seed,wasm,src,frame) {
  const compilers=[direct,seed,wasm]
  decimalLines(compilers)
  shortReads(compilers)
  largeWrites(compilers)
  readExits(compilers)
  shiftedRecords(compilers)
  recordLeaves(compilers,src)
  stream(compilers,src,frame)
}
