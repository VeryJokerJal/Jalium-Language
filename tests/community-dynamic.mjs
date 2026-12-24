// These exercise the same sources as the native performance runner.
// Generate frames after compilation. Check *every* byte using independent
// JS algorithms, including signed operands that cannot round trip as Number.
import {strict as assert} from "node:assert"
import {readFileSync} from "node:fs"
import {machine} from "./isa/host.mjs"
import {targets} from "../web/compiler.mjs"
import {checkFiniteRows} from "./community-rows.mjs"
import {verifyCommunityIO} from "./community-io.mjs"

const source=id=>readFileSync(new URL("../benchmarks/community/"+id+".jal",import.meta.url),"utf8")
function frame(id,signed) {
  let seed=0xb5b80921
  const next=()=>seed=(Math.imul(seed,1664525)+1013904223)>>>0
  if(id==="R07") {
    const data=Buffer.from(Array.from({length:2560},()=>next()>>>24))
    data.fill(255,0,10)
    const out=Buffer.from(data)
    for(let i=0;i<2560;i+=10)out.subarray(i,i+10).sort()
    return [data,out]
  }
  if(id==="R08") {
    // Keep the recursive development build affordable on an ISA simulator.
    const data=Buffer.alloc(256),out=Buffer.alloc(2048)
    for(let i=0;i<256;i++) {
      const n=i<11?i:0
      data[i]=n+11*(next()%22)
      let a=0,b=1,f=1
      for(let j=0;j<n+12;j++)[a,b]=[b,a+b]
      for(let j=2;j<=n;j++)f*=j
      out.writeUInt32LE(a,i*8)
      out.writeUInt32LE(f,i*8+4)
    }
    return [data,out]
  }
  const data=Buffer.alloc(4096),out=Buffer.alloc(4096)
  const hi=1n<<63n, word=1n<<32n
  const special=[[-hi,1n],[hi-1n,-1n],[-hi,-hi],[0n,-hi],[hi-1n,word],
                 [-7n,2n],[7n,-2n],[-7n,-2n],[word+1n,word],[-1n,1n],
                 [0n,-1n],[-hi+1n,-1n],[-7n,-1n],[hi-1n,-word]]
  const value=()=>(BigInt(next())<<32n)|BigInt(next())
  const as=n=>signed?BigInt.asIntN(64,n):BigInt.asUintN(64,n)
  const put=(b,n,at)=>b.writeBigUInt64LE(BigInt.asUintN(64,n),at)
  for(let i=0;i<256;i++) {
    const [a,b]=(special[i]??[value(),i%2?value():BigInt(next()%32767+1)]).map(as)
    put(data,a,16*i);put(data,b,16*i+8)
    put(out,a/b,16*i);put(out,a%b,16*i+8)
  }
  return [data,out]
}

// The zero-one principle for comparison networks covers every ordering
// of unsigned keys. Exhaust every binary input of all eligible widths,
// in both directions. The program sees one row at a time through stdin.
function checkShortRows(direct,seed) {
  let total=0
  for(let width=3;width<=12;width++)for(const down of [false,true]){
    const src=`buffer b[${width}];main [again=0]={
      n=read into b[0..b.size];n==0=>0;assert n==b.size;
      each k<${width-1} {
        each j<${width-1}-k {
          when b[j]${down?"<":">"}b[j+1] {
            t=b[j];b[j]->b[j+1];b[j+1]->t;
          }
        }
      }
      write from b[0..b.size];next 0;
    }`
    const opts={release:true}, target="linux-arm64"
    const image=Buffer.from(direct(src,target,opts))
    assert.deepEqual(image,Buffer.from(seed(src,target,opts)),src)
    const rows=1<<width,data=Buffer.alloc(width*rows),expected=Buffer.alloc(width*rows)
    for(let row=0;row<rows;row++) {
      let count=0
      for(let j=0;j<width;j++)if(row&(1<<j)){data[row*width+j]=255;count++}
      const first=row*width+(down?0:width-count)
      expected.fill(255,first,first+count)
    }
    const result=machine(target,image)(data)
    assert.equal(result.status,0,src)
    assert.deepEqual(result.stdout,expected,src)
    // Detect a silent fallback to repeated passes on a longer row.
    if(width>=8)assert(result.steps<rows*(width*width*2+100),src+" "+result.steps)
    total+=rows
  }
  console.log("ok ",total,"binary rows in ascending and descending order")
}

// A vector contains independent rows, including the overlapping final
// vector when the count is not divisible by its lane count. Check the
// complete memory image on a failing last row as well as the output.
function checkBatchedRows(direct,seed) {
  let checked=0,vectorized=0,x=0x735b0d19
  const next=()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return x>>>0}
  const hosts=Object.keys(targets).filter(t=>/-(arm64|x64)$/.test(t))
  function test(width,word,down,count,step=width,pad=3,guard=5) {
    const size=(count-1)*step+width+guard,io=word?"raw":"b"
    const bytes=size*(word?4:1)
    const src=`${pad?"buffer pad["+pad+"];":""}
      buffer b[${size}]${word?":u32;buffer raw["+bytes+"];":";"}
      main={
        n=read into ${io}[0..${io}.size];n!=${io}.size=>65;
        ${word?"each k<"+size+"{b[k]->raw[k*4:le32];}":""}
        each row<${count}{
          base=row*${step};
          each k<${width-1}{
            each j<${width-1}-k{
              pos=base+j;
              ${down?`when b[pos]<b[pos+1]{
                t=b[pos];b[pos]->b[pos+1];b[pos+1]->t;
              }`:`a=b[pos];c=b[pos+1];
              when a>c{b[pos]->c;b[pos+1]->a;}`}
            }
          }
        }
        ${word?"each k<"+size+"{raw[k*4:le32]->b[k];}":""}
        write from ${io}[0..${io}.size];0;
      }`
    const max=word?0xffffffff:255
    const values=Array.from({length:size},(_,i)=>i%11===0?max:i%7===0?0:next()%(max+1))
    const encode=()=>word?Buffer.concat(values.map(v=>{
      const b=Buffer.alloc(4);b.writeUInt32LE(v);return b
    })):Buffer.from(values)
    const data=encode()
    let status=0
    for(let i=0;i<count;i++){
      const at=i*step
      if(at+width<=size){
        const row=values.slice(at,at+width).sort(down?(a,b)=>b-a:(a,b)=>a-b)
        values.splice(at,width,...row)
      }else{
        // On the first pass only the successfully compared prefix may
        // change. In particular it must not be sorted to completion.
        for(let j=at;j+1<size;j++){
          const a=values[j],b=values[j+1]
          if(down?a<b:a>b){values[j]=b;values[j+1]=a}
        }
        status=71
        break
      }
    }
    const expected=encode()
    for(const host of hosts) {
      const opts={release:true},label=[host,width,word,down,count,step,pad,guard].join(" ")
      const image=Buffer.from(direct(src,host,opts))
      assert.deepEqual(image,Buffer.from(seed(src,host,opts)),label)
      const r=machine(host,image)(data,{profile:true,bufferBytes:status?bytes:0})
      assert.equal(r.status,status,label)
      assert.deepEqual(r.stdout,status?Buffer.alloc(0):expected,label)
      if(status)assert.deepEqual(r.buffers,expected,label)
      const lanes=host.endsWith("x64")?8:word?4:16
      const use=width>=3&&width<=12&&step===width&&guard>=0&&count>=2*lanes&&
        !(word&&host.endsWith("x64"))
      assert.equal(!!r.profile.vectorMinMax,use,label+" vector path")
      if(use){
        vectorized++
        if(!word&&width>=6&&width%2===0){
          if(host.endsWith("-arm64"))assert.equal(r.profile.laneTransfers||0,0,label+" lane I/O")
          if(width===10&&count===32)
            assert(r.steps<(host.endsWith("-arm64")?490:740),label+" row steps "+r.steps)
        }
      }
      checked++
    }
  }
  for(let width=3;width<=12;width++)for(const word of [false,true]) {
    test(width,word,false,32)
    test(width,word,true,33+(width*7)%15)
  }
  // Exact allocations and every possible overlapping final vector.
  for(const width of [6,8,10,12])for(let tail=0;tail<16;tail++){
    test(width,false,!!(tail&1),32+tail,width,tail%5,0)
  }
  for(const word of [false,true])for(const down of [false,true]){
    for(const count of [1,7,8,15,16,17,31,33,47])test(10,word,down,count,10,1,0)
    for(const step of [8,11])test(10,word,down,35,step)
    test(13,word,down,33)
    test(10,word,down,33,10,0,-1)
  }
  console.log("ok ",checked,"row programs,",vectorized,"vectorized, both orders, tails, overlaps and bounds")
}

// R07/R08/R15 all read from a variable cursor to a fixed end. Exercise
// nonzero buffer bases, shared transfers and function parameters as well
// as the pinned entry locals used in those programs.
function checkTailRanges(directCompile,seedCompile,runWasm) {
  const prefix="buffer pad[4];buffer b[9];"
  const once="n=read into b[lo..8];write from b[lo..8];"
  const programs=[
    ["entry",prefix+"main={lo=read;"+once+"n;}"],
    ["call",prefix+"pass(lo)={"+once+"n;}main=pass(read);"],
    ["shared",prefix+"main={lo=read;"+once+"m=read into b[lo..8];write from b[lo..8];n+m;}"],
    ["write",prefix+"main={lo=read;write from b[lo..8];0;}"],
    ["empty",prefix+"main={lo=read;n=read into b[lo..0];write from b[lo..0];n;}"]
  ]
  let tests=0
  for(const [kind,src] of programs)for(const release of [false,true]) {
    for(const target of Object.keys(targets)) {
      const label=[kind,target,release?"release":"dev"].join(" ")
      const image=Buffer.from(directCompile(src,target,{release}))
      assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release})),label)
      if(target==="check"||target==="macos-system")continue
      const run=target==="wasm32"?null:machine(target,image)
      for(const start of [0,1,3,7,8,9,255])for(const size of [0,3,9,17]) {
        const input=Buffer.from([start,...Array.from({length:size},(_,i)=>97+i)])
        const end=kind==="empty"?0:8
        const expected=Buffer.alloc(Math.max(0,end-start))
        const result=[]
        let n=0
        for(let i=0;i<(kind==="shared"?2:1);i++) {
          if(kind!=="write")n+=input.copy(expected,0,n+1)
          result.push(Buffer.from(expected))
        }
        const out=Buffer.concat(result)
        if(run) {
          const r=run(input,{chunk:1+size%3})
          assert.equal(r.status,start>end?71:n,label)
          assert.deepEqual(r.stdout,start>end?Buffer.alloc(0):out,label)
          if(size===9 && start<=end) {
            const bad=run(input,{chunk:2,fault:"write"})
            assert.equal(bad.status,start===end?0:73,label)
            assert.equal(bad.stdout.length,0,label)
          }
        }else if(start>end)assert.throws(()=>runWasm(image,input),WebAssembly.RuntimeError,label)
        else assert.deepEqual(runWasm(image,input),[n,out],label)
        tests++
      }
    }
  }
  console.log("ok ",tests,"fixed-end intervals, short transfers, empty ranges, traps and write faults")
}

// A read or write outside the computation must keep its position.
// Neither accesses a local, so it need not disable an independent loop.
function checkFrameControls(direct,seed){
  let runs=0
  for(const id of ["R07","R08","R15"]){
    const [data,answer]=frame(id,true)
    const src=source(id).replace("    each ", "    write 1;read!=1=>65;\n    each ")
      .replace("    write from ", "    write 2;read!=2=>65;\n    write from ")
    for(const target of Object.keys(targets).filter(t=>/-(arm64|x64)$/.test(t))){
      const label=id+" "+target+" separate reads"
      const image=Buffer.from(direct(src,target,{release:true}))
      assert(image.equals(Buffer.from(seed(src,target,{release:true}))),label)
      const run=machine(target,image)
      for(const [commands,code,bytes] of [
        [[0],65,[1]],[[1,0],65,[1,2]],[[1,2],0,[1,2,...answer]]
      ]){
        const r=run(Buffer.concat([data,Buffer.from(commands)]),{profile:true,chunk:1024})
        assert.equal(r.status,code,label)
        assert.deepEqual(r.stdout,Buffer.from(bytes),label)
        if(commands[0]===1){
          if(id==="R07")assert(r.profile.vectorMinMax>0,label)
          if(id==="R08")assert(r.steps<6000,label)
          if(id==="R15")assert(r.steps<8000,label)
        }
        runs++
      }
    }
  }
  console.log("ok ",runs,"scalar commands around independent row and division loops")
}

export function verifyCommunityFrames(directCompile,seedCompile,runWasm) {
  checkFrameControls(directCompile,seedCompile)
  checkFiniteRows(directCompile,seedCompile,runWasm)
  checkShortRows(directCompile,seedCompile)
  checkBatchedRows(directCompile,seedCompile)
  checkTailRanges(directCompile,seedCompile,runWasm)
  verifyCommunityIO(directCompile,seedCompile,runWasm,source("R15-stream"),frame("R15",true))
  const division=source("R15")
  const variants=[
    ["R07",source("R07")],["R08",source("R08")],["R15",division],
    ["R15",division.replaceAll("i64.fromBits","u64.fromBits"),false],
    ["R15",division.replace("q = a / b;\n        r = a % b;","r = a % b;\n        q = a / b;")]
  ]
  for(const [id,src,signed=true] of variants) {
    for(const target of Object.keys(targets)) {
      for(const release of [false,true]) {
        const label=[id,signed?"signed":"unsigned",target,release?"release":"dev"].join(" ")
        const image=Buffer.from(directCompile(src,target,{release}))
        assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release})),label)
        if(target==="check"||target==="macos-system")continue
        const [data,expected]=frame(id,signed)
        const native=target!=="wasm32"?machine(target,image):null
        const execute=input=>{
          if(!native)return runWasm(image,input)
          const run=native(input,{chunk:137,profile:true})
          if(id==="R08"&&release&&run.status===0){
            assert(run.steps<6000,label+" bounded recursion with runtime inputs")
          }
          if(id==="R15"&&release&&run.status===0) {
            let divides=256
            if(signed&&target.endsWith("-x64"))for(let i=8;i<input.length;i+=16)
              if(input.readBigInt64LE(i)===-1n)divides--
            assert.equal(run.profile.divides64,divides,label+" exactly one divide or checked negate per pair")
          }
          return [run.status,run.stdout]
        }
        assert.deepEqual(execute(data),[0,expected],label)
        assert.deepEqual(execute(data.subarray(1)),[65,Buffer.alloc(0)],label+" truncated")
        if(id!=="R15")continue
        for(const overflow of signed?[false,true]:[false]) {
          const broken=Buffer.from(data)
          broken.writeBigInt64LE(overflow?-(1n<<63n):1n,4080)
          broken.writeBigInt64LE(overflow?-1n:0n,4088)
          if(!native)assert.throws(()=>execute(broken),WebAssembly.RuntimeError,label)
          else assert.deepEqual(execute(broken),[71,Buffer.alloc(0)],label)
        }
      }
    }
  }
  // An invalid tail must update the valid prefix before reporting the
  // first failing read. The optimized pass must also keep bytes outside
  // the requested range intact.
  const fault=`buffer b[8]; main={
    b[0]->4; b[1]->7; b[2]->8; b[3]->9;
    b[4]->5; b[5]->2; b[6]->3; b[7]->1;
    base=read;
    each i<read {
      pos=base+i; x=b[pos]; y=b[pos+1];
      when x>y { b[pos]->y; b[pos+1]->x; }
    }
    0;
  }`
  for(const target of Object.keys(targets).filter(t=>/-(arm64|x64)$/.test(t))) {
    for(const release of [false,true]) {
      const run=machine(target,Buffer.from(directCompile(fault,target,{release})))
      for(const [start,count,status,bytes] of [
        [1,7,71,[4,7,8,5,2,3,1,9]],[1,6,0,[4,7,8,5,2,3,1,9]],
        [255,0,0,[4,7,8,9,5,2,3,1]],[255,1,71,[4,7,8,9,5,2,3,1]]
      ]) {
        const result=run(Buffer.from([start,count]),{bufferBytes:8})
        assert.equal(result.status,status,target)
        assert.deepEqual(result.buffers,Buffer.from(bytes),target)
      }
    }
  }
  // Vary the stride, operand order, destinations and number of results.
  // Load fields in the opposite order to their arithmetic uses. The
  // remainder overwrites a source field, and a failed later record must
  // keep all earlier writes. Compare RAM as well as stdout and status.
  for(const both of [true,false]) {
    const src=`buffer b[96];main={
      size=read into b[0..96];assert size==96;
      each i<4 {
        pos=i*24;
        d=i64.fromBits(b[pos+8:le32],b[pos+12:le32]);
        a=i64.fromBits(b[pos:le32],b[pos+4:le32]);
        q=a/d; ${both?"r=a%d;":""}
        ${both?"b[pos+8:le32]->bits(r);b[pos+12:le32]->bits(r,1);":""}
        b[pos+16:le32]->bits(q);b[pos+20:le32]->bits(q,1);
      }
      write from b[0..96];0;
    }`
    for(const target of Object.keys(targets).filter(t=>/-(arm64|x64)$/.test(t))) {
      for(const release of [false,true]) {
        const image=Buffer.from(directCompile(src,target,{release}))
        assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release})),target)
        const run=machine(target,image)
        for(const divisor of [13n,0n,-1n]) {
          const data=Buffer.alloc(96,0xcf)
          const records=[[-97n,7n],[1n<<62n,-3n],[-(1n<<63n),divisor],[124n,23n]]
          records.forEach(([a,b],i)=>{
            data.writeBigInt64LE(a,24*i);data.writeBigInt64LE(b,24*i+8)
          })
          const stop=divisor===13n?4:2
          const expected=Buffer.from(data)
          for(let i=0;i<stop;i++) {
            const [a,b]=records[i]
            if(both)expected.writeBigInt64LE(a%b,24*i+8)
            expected.writeBigInt64LE(a/b,24*i+16)
          }
          const result=run(data,{bufferBytes:96})
          assert.equal(result.status,stop===4?0:71,target)
          assert.deepEqual(result.stdout,stop===4?expected:Buffer.alloc(0),target)
          assert.deepEqual(result.buffers,expected,target)
        }
      }
    }
  }
  console.log("ok  community dynamic R07/R08/R15, 256 inputs per frame, short reads, signed and unsigned, partial writes")
}
