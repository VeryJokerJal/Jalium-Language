// Register and stack paths share the same transfer contracts. Exercise
// scalar and bulk reads with live values, EOF, partial reads and faults.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

export function verifyTransfers({all,compile,seedCompile,execute}) {
  bufferCalls({all,compile,seedCompile,execute})
  outputLoops({all,compile,seedCompile,execute})
  let runs=0
  for(const release of [false,true])for(const t of all) {
    const label=t+(release?" release":" dev")
    function prepare(source) {
      const image=Buffer.from(compile(source,t,{release}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(source,t,{release}))),label+" seed")
      const run=t==="wasm32"?null:machine(t,image)
      return (input,status,output=[],options={})=>{
        const bytes=Buffer.from(input)
        if(!run && options.fault)return
        ++runs
        if(!run && status===71){
          assert.throws(()=>execute(image,bytes),WebAssembly.RuntimeError,label)
          return
        }
        const result=run?run(bytes,{chunk:2,maxSteps:500000,...options}):null
        const [value,out]=run?[result.status,result.stdout]:execute(image,bytes)
        assert.equal(value,status,label+" "+source+" "+bytes.toString("hex"))
        assert.deepEqual(out,Buffer.from(output),label+" output")
        return result
      }
    }
    // Digits and LF share a transfer. Partial writes and interrupts
    // cannot discard a digit, duplicate a prefix or consume the next read.
    const decimal=prepare("emit(n)={print n;n;}main={"+
      "x=emit(read);print 4294967295;print 0;print x+read;0;}")
    for(const n of [0,9,10,99,100,255]){
      const want=Buffer.from([n,4294967295,0,n+130,""].join("\n"))
      const full=decimal([n,130],0,want,{chunk:64})
      if(full)assert.equal(full.transfers,6,label+" decimal writes")
      const short=decimal([n,130],0,want,{chunk:1})
      if(short)assert.equal(short.transfers,want.length+2)
      if(t.startsWith("linux")||t.startsWith("macos"))
        decimal([n,130],0,want,{chunk:2,interruptAt:[2,4,5,7,9]})
      decimal([n,130],73,[],{fault:"write"})
    }
    // The next read can reuse a matching initializer. Different ranges,
    // cleanup calls and other paths into a store must keep their order.
    const packet=prepare("buffer buf[8];main [n=read into buf[0..8]]={"+
      "n==0=>0;n!=8=>65;a=buf[0:le32];b=buf[4:le32];"+
      "buf[0:le32]->b;buf[4:le32]->a;write from buf[0..8];next read into buf[0..8];}")
    const blocks=Array.from({length:24},(_,i)=>(i*69+250)&255)
    const reversed=blocks.map((_,i)=>blocks[i^4])
    for(const chunk of [1,2,3,7,8,9,64]) {
      packet(blocks,0,reversed,{chunk})
      packet(blocks.slice(0,19),65,reversed.slice(0,16),{chunk})
    }
    packet([],0)
    for(const fault of ["read","write"])packet(blocks,73,[],{fault})
    if(t.startsWith("linux")||t.startsWith("macos"))
      packet(blocks,0,reversed,{chunk:3,interruptAt:[2,4,6,10,19,21]})
    // Requests with an exact header and payload may share a transfer
    // only when *both* truncated reads have the same observable result.
    const joined="buffer head[12];buffer body[256];main [got=read into head[0..12]]={"+
      "got==0=>0;got!=12=>65;read into body[0..256]!=256=>65;"+
      "write got;write head[11];write body[0];write body[255];next read into head[0..12];}"
    const records=Buffer.from(Array.from({length:536},(_,i)=>i*109+233))
    const expect=Buffer.from([0,268].flatMap(i=>[12,records[i+11],records[i+12],records[i+267]]))
    const record=prepare(joined)
    const long=record(records,0,expect,{chunk:1024})
    // Four scalar writes and one or two reads per record, plus EOF.
    if (long) assert.equal(long.transfers,release?11:13,label+" record reads")
    for (const chunk of [1,3,11,12,13,256,267,268])
      record(records,0,expect,{chunk})
    for (const n of [1,11,12,13,255,256,267]) {
      record(records.subarray(0,n),65)
      record(records.subarray(0,268+n),65,expect.subarray(0,4))
    }
    record([],0)
    record(records,73,[],{fault:"read"})
    record(records,73,[],{fault:"write"})
    if(t.startsWith("linux")||t.startsWith("macos")) {
      record(records,0,expect,{chunk:37,interruptAt:[1,2,4,8]})
      // The third single-byte write reports a transfer failure.
      record(records,73,expect.subarray(0,2),{chunk:37,interruptAt:[1,2,4,8,15]})
    }
    const split=prepare(joined.replace("!=256=>65","!=256=>66"))
    split(records.subarray(0,11),65)
    split(records.subarray(0,12),66)
    const separate=split(records,0,expect,{chunk:1024})
    if (separate) assert.equal(separate.transfers,13)
    // Do not fill a gap, consume bytes on the wrong side of an effect,
    // or change the handling of a partial body with a different guard.
    const gap=prepare(joined.replace("head[12]","head[16]"))
    const disjoint=gap(records,0,expect,{chunk:1024})
    if (disjoint) assert.equal(disjoint.transfers,13)
    prepare(joined.replace("read into body","write 99;read into body"))(records.subarray(0,15),65,[99])
    prepare(joined.replace("!=256=>65","!=251=>65"))(records,65)
    const shift=prepare("buffer buf[4];main [n=read into buf[0..2]]={"+
      "n==0=>0;write from buf[0..4];next read into buf[2..4];}")
    shift([1,2,3,4,5],0,[1,2,0,0,1,2,3,4,1,2,5,4])
    const pump=prepare("main [b=read]={b==256=>0;write b;next read;}")
    pump(blocks,0,blocks)
    pump([],0)
    const clean=prepare("trace(n)={write n;0;}main [b=read]={b==256=>0;"+
      "defer trace(b);next read;}")
    clean([4,0,7,255],0,[4,0,7,255])
    const choose=prepare("main [b=read]={b==256=>0;write b;b==42=>next 13;next read;}")
    choose([42,13,7,255],0,[42,13,13,7,255])
    // A successful earlier guard or range may prove a later bound.
    // Cover aliases, two different region sizes and paths around a
    // guard or assignment. Failure must precede the invalid I/O.
    const blob=Array.from({length:68},(_,i)=>(13*i+9)&255)
    const span=(guard,via="bytes=n<<2;")=>"buffer data[64];main={n:=read;"+
      guard+via+"got=read into data[0..bytes];write from data[0..bytes];got;}"
    const limited=span("n>16=>65;")
    const loose=span("n>17=>65;")
    for(const source of [limited,span("n>=17=>65;"),span("n>16=>65;","alias=n;bytes=alias<<2;")]){
      const f=prepare(source)
      f([0],0)
      f([16,...blob],64,blob.slice(0,64))
      f([17,...blob],65)
      f([255],65)
      f([2,20,30],2,[20,30,0,0,0,0,0,0])
    }
    for(const [source,count] of [
      [loose,17],[span("n>=18=>65;"),17],[span("n>16=>65;n->n+1;"),16],
      [span("when n<20 {n>16=>65;}"),20],
      [span("when n<20 {n->2;}"),20],
      [span("n>16=>65;when n==16 {n->17;}"),16],
      [span("n>16=>65;","bytes=n<<3;"),9],
      [span("n>16=>65;","bytes={n==16=>68;n<<2;};"),16]
    ]){
      const r=prepare(source)([count,...blob],71)
      if(r)assert.equal(r.transfers,1,label+" unchecked input length")
    }
    const ranges=(a,b)=>prepare("buffer a["+a+"];buffer b["+b+"];"+
      "main={n=read;got=read into a[0..n];write from b[0..n];got;}")
    const smaller=ranges(64,16)
    smaller([16,...blob],16,Array(16).fill(0))
    const short=smaller([17,...blob],71,[],{chunk:32})
    if(short)assert.equal(short.transfers,2,label+" shorter destination")
    const larger=ranges(16,64)
    larger([16,...blob],16,Array(16).fill(0))
    larger([17,...blob],71)
    if(release && t.startsWith("linux-"))
      assert(compile(limited,t,{release}).length<compile(loose,t,{release}).length,
        label+" redundant length check")
    const prefix="buffer pad[5137];buffer data[64];"
    // Fixed nonempty lengths need no initial zero test. An x64
    // immediate at 128 changes the branch distance on the EOF path.
    for(const limit of [1,127,128,255]) {
      const slice=prepare("buffer buf[385];main={n=read into buf[130.."+(130+limit)+"];"+
        "write from buf[130.."+(130+limit)+"];n;}")
      const bytes=Array.from({length:limit},(_,i)=>(i*33+27)&255)
      const cut=bytes.slice(0,-1)
      const opts={chunk:11,profile:true}
      slice(cut,cut.length,[...cut,0],opts)
      slice([],0,Array(limit).fill(0),opts)
      const complete=slice(bytes,limit,bytes,opts)
      if(release && complete && !t.startsWith("windows"))
        assert(complete.profile.regMoves<=(t.endsWith("arm64")?1:2),label+" fixed-range moves")
      if(t.startsWith("linux")||t.startsWith("macos"))
        slice(bytes,limit,bytes,{chunk:13,interruptAt:[1,3,4,5,9,12]})
    }
    const merged=prepare("buffer buf[8];main={n={read==1=>5;read into buf[0..8];};"+
      "write from buf[0..n];n;}")
    merged([1,2,3],5,[0,0,0,0,0])
    merged([0,2,3],2,[2,3],{chunk:1})
    const dynamic=prepare(prefix+"main={a=read;b=read;"+
      "k=7 + read into data[a..b];write from data[a..b];write read;k;}")
    dynamic([2,7,10,11,12,13,14,15],12,[10,11,12,13,14,15])
    dynamic([60,64,128,255],9,[128,255,0,0,0],{pipe:false})
    dynamic([64,64,42],7,[42])
    for(const pair of [[8,7],[64,65],[65,65],[255,0]]) {
      const r=dynamic(pair,71)
      if(r)assert.equal(r.transfers,2,label+" before the invalid transfer")
    }
    const zero=prepare(prefix+"main={n=read;got=read into data[0..n];write from data[0..n];got;}")
    zero([6,255,1,2],3,[255,1,2,0,0,0])
    zero([65],71)
    // Budget the hot prefix case across the three native calling conventions.
    // The observed bytes include ABI slots, the syscall buffers and returns.
    if(release && t!=="wasm32"){
      const r=zero([4,1,2,3,4],4,[1,2,3,4],{chunk:8,profile:true})
      const windows=t.startsWith("windows"), arm=t.endsWith("arm64")
      const traffic=arm?(windows?26:2):(windows?65:17)
      assert(r.profile.stackLoad+r.profile.stackStore<=traffic,label+" stack traffic")
      assert(r.profile.peak<=(arm?16:(windows?72:8)),label+" local frame")
      assert(r.profile.regMoves<=(arm?(windows?12:2):(windows?23:6)),label+" register moves")
      assert(r.steps<=(arm?(windows?73:46):(windows?86:52)),label+" I/O instruction budget")
    }
    const empty=zero([0],0)
    if(empty)assert.equal(empty.transfers,1,label+" no transfer for an empty range")
    const exact=prepare(prefix+"main={x=read into data[3..8];"+
      "y=read into data[8..10];write from data[2..8];write from data[8..10];x*8+y;}")
    exact([1,2,3,4,5,6],41,[0,1,2,3,4,5,6,0])
    for(const fault of ["read","write"])exact([1],73,[],{fault})
    // A retry must use the remaining span, including after partial I/O.
    // Test both the inline reader and the helper shared by several sites.
    if(t.startsWith("linux")||t.startsWith("macos")) {
      const options={interruptAt:[2,4,5,7,10,11],chunk:2}
      const interrupted=zero([6,1,2,3,4,5,6],6,[1,2,3,4,5,6],options)
      assert.equal(interrupted.transfers,13,label+" retries")
      const shared=exact([1,2,3,4,5,6,7],42,[0,1,2,3,4,5,6,7],options)
      assert.equal(shared.transfers,14,label+" shared retries")
    }
    const direct=prepare("buffer data[32];main={n=read;got=read into data[0..n];"+
      "write from data[0..n];got;}")
    direct([7,2,3,4,5,6,7,8],7,[2,3,4,5,6,7,8],{chunk:1})
    direct([9,2,3,4,5,6,7,8],7,[2,3,4,5,6,7,8,0,0],{chunk:3})
    direct([33],71)
    // Pin the second bound. Keep the first local live across the read,
    // including an empty interval and the case where the read is nested.
    const second=prepare(prefix+"main={a=read;n=read;"+
      "write from data[0..n];a + read into data[0..n];}")
    second([39,4,14,13,12],42,[0,0,0,0],{chunk:1})
    second([23,0],23)
    second([0,65],71)
    const same=prepare("buffer data[32];main [n=read, pass=0]={"+
      "pass==0=>next read into data[0..n],1;write from data[0..n];n;}")
    same([8,255,253,54],3,[255,253,54],{chunk:1})
    same([1],0)
    same([0],0)
    same([33],71)
    const join=prepare(prefix+"main={a=read;n=read;"+
      "a==0=>read into data[0..n];write from data[0..n];n;}")
    join([0,7,11,13,19],3,[],{chunk:1})
    join([1,3,11,13,19],3,[0,0,0])
    const nothing=prepare("buffer data[8];main={n=read into data[8..8];"+
      "write from data[2..2];n;}")
    const blank=nothing([],0)
    if(blank)assert.equal(blank.transfers,0,label+" empty constant range")
    // The high registers must also survive recursive calls, a shared
    // decimal writer and repeated transfers next to a spilled local.
    const survive=prepare("buffer data[32];fib(n)={n<2=>n;fib(n-1)+fib(n-2);}"+
      "main={a=read;b=read;c=read;d=read;e=read;f=read;g=read;h=read;"+
      "len=read into data[0..b];print fib(a);write from data[0..len];"+
      "write a;write b;write c;write d;write e;write f;write g;write h;0;}")
    const live=[7,4,255,65,0,43,207,8]
    survive([...live,34,35,36,37],0,[49,51,10,34,35,36,37,...live],{chunk:1})
    survive([...live,34],0,[49,51,10,34,...live])
    const scalar=prepare("main={x=(read + 7) * 2 + read;x==519=>42;x==774=>43;0;}")
    scalar([251,3],42)
    scalar([],0)
    scalar([252],43)
    const guard=prepare("main={read==5 and read==256=>42;write read;23;}")
    guard([5],42)
    guard([0,127],23,[127])
    guard([5,0,255],23,[255])
  }
  console.log("ok ",runs,"scalar and range transfers, register joins, empty slices and short reads")
}

// Read mixed-width arguments only after checking every individual
// address. Cover the last pair offset, unaligned loads, spills and
// the fallback when a later argument would read out of bounds.
function bufferCalls({all,compile,seedCompile,execute}) {
  const input=Buffer.alloc(16400)
  for(let i=0;i<input.length;i++)input[i]=i*173+17
  const layouts=[
    [[0,4]], [[252,4],[256,4]], [[5,4],[9,4],[13,4]],
    [[1,1],[7,4],[3,1],[7,4]], [[0,4],[4,4],[2,4],[8191,1],[16385,4]],
    [[8,4],[12,4],[16,4],[20,4],[256,4],[260,4]],
    [[1,1],[2,1],[3,1],[4,1],[5,1],[6,1],[7,1]]
  ]
  const declarations=[],calls=[],answers=[]
  for(const [i,row] of layouts.entries()){
    const args=row.map((_,j)=>"x"+j)
    const loads=row.map(([at,w])=>"data["+at+(w===4?":le32":"")+"]")
    const formula=args.reduce((a,b)=>"("+a+"*%31+%"+b+")")
    declarations.push(`f${i}(${args})=${formula};`)
    calls.push(`print f${i}(${loads});`)
    const values=row.map(([at,w])=>input.readUIntLE(at,w))
    answers.push(values.reduce((a,b)=>(Math.imul(a,31)+b)>>>0))
  }
  const source=`buffer data[${input.length}];${declarations.join("\n")}
    main={read into data[0..${input.length}]!=${input.length}=>65;${calls.join("\n")}0;}`
  const bad=`buffer data[8];g(x,y)?=x+y;
    main={v=g(data[0:le32],data[5:le32]) catch err=>err;write v;0;}`
  const checked=`buffer data[12];
    combine(x,n,a)?={s:=x;each i<n {s->s+a;}s;}
    main [got=read into data[0..12]]={
      got==0=>0;got!=12=>65;
      v=combine(data[0:le32],data[4:le32],data[8:le32]) catch err=>err;
      data[0:le32]->v;write from data[0..4];next read into data[0..12];
    }`
  const cases=[[3,4,6],[7,0x80000000,2],[0xffffffff,1,1],[65535,3,3],
               [0x80000000,0x7fffffff,1],[0x80000001,0x7fffffff,1]]
  const bytes=values=>{
    const result=Buffer.alloc(values.length*4)
    values.forEach((v,i)=>result.writeUInt32LE(v,4*i))
    return result
  }
  for(const t of all){
    const make=src=>{
      const opts={release:true}
      const image=Buffer.from(compile(src,t,opts))
      assert(image.equals(Buffer.from(seedCompile(src,t,opts))),t+" fixed args")
      return image
    }
    const run=(image,bytes)=>{
      if(t!=="wasm32")return machine(t,image)(bytes,{chunk:65536,profile:true})
      const [status,stdout]=execute(image,bytes)
      return {status,stdout}
    }
    const out=run(make(source),input)
    assert.equal(out.status,0)
    assert.equal(out.stdout.toString(),answers.join("\n")+"\n")
    const fault=make(bad)
    if(t==="wasm32")assert.throws(()=>run(fault,[]),WebAssembly.RuntimeError)
    else {
      const r=run(fault,[])
      assert.equal(r.status,71)
      assert.equal(r.stdout.length,0)
    }
    const image=make(checked)
    const r=run(image,bytes(cases.flat()))
    assert.equal(r.status,0)
    assert.deepEqual(r.stdout,bytes([27,75,75,65544,0xffffffff,75]))
    if(t.endsWith("-arm64")){
      assert.equal(r.profile.longMadds,cases.length)
      if(!t.startsWith("windows-"))assert.equal(r.profile.stackStore+r.profile.stackLoad,0)
    }
    if(t.endsWith("-x64")&&!t.startsWith("windows-"))
      assert(r.profile.stackStore+r.profile.stackLoad<=144,"excess argument spills on "+t)
    for(const len of [1,7,11,13,23]){
      const partial=run(image,bytes(cases.flat()).subarray(0,len))
      assert.equal(partial.status,65)
      assert.deepEqual(partial.stdout,len<12?Buffer.alloc(0):bytes([27]))
    }
    const other=make(checked.replace("catch err=>err","catch err=>err+1"))
    assert.deepEqual(run(other,bytes(cases.flat())).stdout,bytes([27,76,76,65544,0xffffffff,76]))
  }
  console.log("ok  buffer arguments, checked return selection and short-input boundaries on seven targets")
}

// A numeric iteration can have a valid prefix before the first
// out-of-bounds byte. Slice iteration checks both bounds up front.
function outputLoops({all,compile,seedCompile,execute}) {
  const bytes=Buffer.from(Array.from({length:65},(_,i)=>(i*167+39)&255))
  const init="buffer data[65];main={n=read into data[0..65];"
  const end="0;}"
  const echo=init+"each b in data[0..n] {write b;}"+end
  let cases=0
  for(const target of all) {
    const native=target!=="wasm32"
    const prepare=(source,release=true)=>{
      const options={release}
      const image=Buffer.from(compile(source,target,options))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(source,target,options))),target+" output seed")
      const run=native?machine(target,image):null
      return (input,want,status=0,opts={})=>{
        const tag=target+" "+source+" "+input.subarray(65).toString("hex")
        ++cases
        if(!run && status===71) {
          assert.throws(()=>execute(image,input),WebAssembly.RuntimeError,tag)
          return
        }
        const r=run?run(input,{chunk:128,maxSteps:60000,...opts}):null
        const [code,out]=r?[r.status,r.stdout]:execute(image,input)
        assert.equal(code,status,tag)
        assert.deepEqual(out,Buffer.from(want),tag)
        return r
      }
    }
    const direct=prepare(echo),plain=prepare(echo,false)
    if(native) {
      const explicit=init+"write from data[0..n];"+end
      const image=src=>Buffer.from(compile(src,target,{release:true}))
      assert.deepEqual(image(echo),image(explicit),target+" no residual loop frame")
    }
    for(const n of [0,1,2,5,31,64,65]) {
      const part=bytes.subarray(0,n)
      const r=direct(part,part),p=plain(part,part)
      if(native) {
        assert.equal(r.transfers,(n?1:0)+(n===65||!n?1:2),target+" single span")
        assert.equal(p.transfers,n+(n===65||!n?1:2),target+" scalar development")
        if(n===65)assert(r.steps*3<p.steps,target+" output loop steps")
        direct(part,n?[]:part,n?73:0,{fault:"write"})
      }
      for(const chunk of [1,2,3,7,16,64])direct(part,part,0,{chunk})
    }
    if(native && !target.startsWith("windows"))
      direct(bytes,bytes,0,{chunk:8,interruptAt:[1,2,7,13,14,18,22]})
    const numeric=prepare(init+"each i in read..read {write data[i];}"+end)
    const zero=prepare(init+"each i<read {write data[i];}"+end)
    const checked=prepare(init+"each i,b in data[read..read] {write b;}"+end)
    const slice=prepare(init+"v=data[1..64];each b in v[read..read] {write b;}"+end)
    const observed=prepare("buffer data[65];show(v:[u8])={each b in v {write b;}0;}"+
      "main={n=read into data[0..65];show(data[read..read]);}")
    for(const lo of [0,1,2,30,62,63,64,65,66,127,255])for(const hi of [0,1,3,31,62,63,64,65,66,130,255]) {
      const input=Buffer.concat([bytes,Buffer.of(lo,hi)])
      const part=bytes.subarray(lo,hi)
      const bad=lo>hi||hi>bytes.length
      const options={chunk:1+((lo+hi)%17)}
      numeric(input,part,hi>lo&&hi>65?71:0,options)
      zero(input,bytes.subarray(0,lo),lo>65?71:0,options)
      checked(input,bad?[]:part,bad?71:0,options)
      observed(input,bad?[]:part,bad?71:0,options)
      slice(input,bad||hi>63?[]:bytes.subarray(1+lo,1+hi),bad||hi>63?71:0,options)
    }
    for(const [body,from,to] of [
      ["each b in data {write b;}",0,65],["each i,b in data {write b;}",0,65],
      ["each i<65 {write data[i];}",0,65],["each i in 2..63 {write data[i];}",2,63],
      ["each i in 2..65 {write data[i];}",2,65],["each i in 80..79 {write data[i];}",80,79],
      ["each i<0 {write data[i];}",0,0],["each i in 3..67 {write data[i];}",3,67],
      ["v=data[1..63];each b in v {write b;}",1,63]
    ]){
      const r=prepare(init+body+end)(bytes,bytes.subarray(from,to),to>65&&to>from?71:0)
      if(native && from<to)assert.equal(r.transfers,2)
    }
    // Read counts prove a later bound only if no path replaces it.
    const via=(size,reader,extra="")=>prepare("buffer source[65];buffer out["+size+"];main={n:="+
      reader+";"+extra+"each b in out[0..n] {write b;}0;}")
    const read="read into source[0..65]"
    via(64,read)(bytes,[],71)
    via(65,read)(bytes,Buffer.alloc(65))
    via(65,read,"n->n+1;")(bytes,[],71)
    via(65,"{read==0=>66;"+read+";}")(Buffer.of(0),[],71)
    via(65,"{read==0=>66;"+read+";}")(Buffer.of(3,7,9),[0,0])
    const back=prepare("buffer data[65];main [n=read into data[0..65]]={"+
      "each b in data[0..n] {write b;}n==66=>1;next 66;}")
    back(bytes,bytes,71)
    const huge=prepare("buffer data[65];buffer bounds[8];main={n=read into data[0..65];"+
      "m=read into bounds[0..8];each i in bounds[0:le32]..bounds[4:le32] {write data[i];}0;}")
    for(const [start,end] of [[0,0xffffffff],[64,0xffffffff],[81,0xffffffff],[0xffffffff,0xffffffff],[0xffffffff,1]]) {
      const limits=Buffer.alloc(8)
      limits.writeUInt32LE(start);limits.writeUInt32LE(end,4)
      huge(Buffer.concat([bytes,limits]),bytes.subarray(start,end),end>start&&end>65?71:0)
    }
    const held=prepare("list a[6];snapshot b[6];main={a[]->read;a[]->read;"+
      "b->copy a;a[]->read;each x in b{write x;}each x in a{write x;}0;}")
    held(Buffer.of(3,4,5),[3,4,3,4,5])
    const count=prepare("buffer data[65];edge(x)={write x;x;}main={n=read into data[0..65];"+
      "each i in edge(read)..edge(read) {write data[i];} write read;0;}")
    count(Buffer.concat([bytes,Buffer.of(4,7,50)]),[4,7,...bytes.subarray(4,7),50])
    count(Buffer.concat([bytes,Buffer.of(8,6,50)]),[8,6,50])
    count(Buffer.concat([bytes,Buffer.of(63,67,50)]),[63,67,...bytes.subarray(63)],71)
    // Do not collapse index output, other memory, transforms, nesting
    // with additional effects, or an element wider than a byte.
    for(const [body,want] of [
      ["each i,b in data {write i;}",bytes.map((_,i)=>i)],
      ["each b in data {write b+%1;}",bytes.map(x=>x+1)],
      ["each i<65 {write data[0];}",Buffer.alloc(65,bytes[0])],
      ["each b in data {write b;write 7;}",[...bytes].flatMap(x=>[x,7])],
      ["each i<2 {each b in data {write b;}write i;}",[...bytes,0,...bytes,1]],
      ["each i<3 {write data[read];}",[bytes[2],bytes[1],bytes[0]]]
    ])prepare(init+body+end)(Buffer.concat([bytes,Buffer.of(2,1,0)]),want)
    prepare("buffer words[3]:u32;main={words[1]->0x12345678;each w in words {write w;}0;}")(bytes,[0,120,0])
  }
  console.log("ok ",cases,"byte output loops, short transfers, ordered numeric bounds and slice traps")
}
