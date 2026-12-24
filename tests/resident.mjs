// These paths require dyld, real file offsets and libdispatch. The ISA
// observers cover the portable fallback through verifyMemoryLoops.
import {strict as assert} from "node:assert"
import {spawnSync} from "node:child_process"
import {mkdtempSync,readFileSync,writeFileSync,openSync,closeSync,rmSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"

export function verifyResident({compile,seedCompile,compact=false}) {
  if(process.platform!=="darwin"||process.arch!=="arm64")return
  const dir=mkdtempSync(join(tmpdir(),"jalium-resident-"))
  const input=join(dir,"stdin")
  let programs=0,runs=0
  function build(text,batch,reuse,publish,mapping,retire) {
    const executable=join(dir,"app"+(++programs))
    const args=[text,"macos-arm64",{release:true}]
    const bytes=Buffer.from(compile(...args))
    if(seedCompile)assert(bytes.equals(Buffer.from(seedCompile(...args))),text)
    // LDP W6,W7,[X9,#24] and CMP W5,W6 guard the range cache.
    if(batch!==undefined)assert.equal(bytes.includes(Buffer.from("261d4329bf00066b","hex")),batch,text)
    // LDR W1,[X9,X5,LSL #2] / UMADDL and the direct panel join.
    if(reuse!==undefined)assert.equal(bytes.includes(Buffer.from("217965b80618a19b","hex")),reuse,text)
    if(publish!==undefined)assert.equal(bytes.includes(Buffer.from("e80309aae603072a000540ad","hex")),publish,text)
    if(mapping!==undefined) {
      // PROT_READ plus MAP_SHARED, or writable private pages. Both
      // still use MAP_FIXED, fd 0 and the guarded mmap system call.
      const maps=prefix=>bytes.includes(Buffer.from(prefix+"040080d2b01880d2011000d4","hex"))
      assert.equal(maps("220080d2230280d2"),mapping==="shared",text)
      assert.equal(maps("620080d2430280d2"),mapping==="private",text)
      // In the bounded policy, a committed callback loads the advice
      // argument between the syscall number and SVC. Keep the usual
      // instruction sequence for all other cases.
      const advice=compact&&retire?"700980d2620080d2011000d4":"700980d2011000d4"
      assert.equal(bytes.includes(Buffer.from(advice,"hex")),mapping==="shared"&&!!batch,text)
    }
    if(retire!==undefined) {
      // The acquire/release loop and Darwin mprotect(PROT_NONE).
      assert.equal(bytes.includes(Buffer.from("e6fd5f88c6040011e6fd0788","hex")),retire,text)
      assert.equal(bytes.includes(Buffer.from("020080d2500980d2011000d4","hex")),retire,text)
      // The limited-admission loop belongs only to last-use batches.
      assert.equal(bytes.includes(Buffer.from("c5fd5fc8a6fc60d3df0c0071","hex")),compact&&retire,text)
      // Unwind the private table before restoring D14 and D15.
      assert.equal(bytes.includes(Buffer.from("ff434091ee3fc16c","hex")),compact,text)
    }
    writeFileSync(executable,bytes,{mode:0o700})
    return (data,output,status=0,pipe=false)=>{
      ++runs
      if(!pipe)writeFileSync(input,data)
      const fd=pipe?null:openSync(input,"r")
      try {
        const opts=pipe?{input:data}:{stdio:[fd,"pipe","pipe"]}
        const result=spawnSync(executable,[],{...opts,timeout:15000})
        if(result.error)throw result.error
        assert.equal(result.status,status,JSON.stringify([result.signal,result.stderr.toString(),text]))
        assert.equal(result.stdout.toString(),output,text)
        if(!pipe)assert(readFileSync(input).equals(data),"private writes leaked into the source")
      } finally {if(!pipe)closeSync(fd)}
    }
  }
  try {
    const size=1<<20
    const data=Buffer.alloc(size+1,17)
    for(let i=0;i<data.length;i+=991)data[i]=i&255
    // The last byte comes from a subsequent ordinary read. A short input
    // must leave the untouched end of the destination and its neighbors intact.
    const probe=build(`buffer a[1048576];buffer tail[1];
      main={tail[0]->123;a[a.size-1]->92;n=read file into a[0..a.size];
      print n;print a[0];print a[a.size-1];a[0]->72;print a[0];print tail[0];print read;0;}`)
    for(const pipe of [false,true])for(const n of [0,137,size-1,size,size+1]) {
      const expected=[Math.min(size,n),n?data[0]:0,n>=size?data[size-1]:92,72,123,n>size?data[size]:256]
      probe(data.subarray(0,n),expected.join("\n")+"\n",0,pipe)
    }
    const unaligned=build(`buffer a[1048576];main={
      print read;n=read file into a[0..a.size];print n;print a[0];print a[a.size-1];0;}`)
    unaligned(data,[data[0],size,data[1],data[size]].join("\n")+"\n")
    const file=text=>build(`buffer a[1048576];main={${text}0;}`,false,false,false,"private")
    const read=`n=read file into a[0..a.size];`
    // The second read is short. It must update the first byte without
    // touching the remaining bytes or trying to write through a RO map.
    const twice=Buffer.concat([data.subarray(0,size),Buffer.of(8)])
    file(`each j<2 {${read}print n;print a[0];print a[1];}`)(
      twice,[size,data[0],data[1],1,8,data[1]].join("\n")+"\n")
    file(`${read}m=read into a[0..1];print m;print a[0];`)(twice,"1\n8\n")
    file(`${read}m=read file into a[0..a.size];print m;print a[0];print a[1];`)(twice,"1\n8\n17\n")
    file(`${read}a[7:le32]->123;print a[7];`)(data,"123\n")
    const mapped=(helpers,body,kind)=>build(`buffer a[1048576];buffer z[2];${helpers}
      main={${read}${body}0;}`,false,false,false,kind)
    mapped("","copy z into a[12];print a[12];","private")(data,"0\n")
    mapped("update(edit v:[u8])={v[0]->67;0;}","do update(edit a[12..14]);print a[12];",
      "private")(data,"67\n")
    const independent=mapped("","m=read into z[0..2];print m;print a[1];print z[0];","shared")
    for(const pipe of [false,true])independent(twice,"1\n17\n8\n",0,pipe)
    // Accumulate into a nonzero table twice with different nonzero offsets.
    // Cross the serial/parallel threshold by one and preserve uneven tails.
    const count=build(`buffer a[1048576];buffer h[256]:u32;
      main={n=read file into a[0..a.size];h[17]->42;
        each i in 7..n {h[a[i]]->h[a[i]]+1;}
        each j in 17..n {h[a[j]]->h[a[j]]+%1;}
        each k<h.size {print h[k];}0;}`)
    for(const n of [1030,1031,524294,524295,524296,size-1,size]) {
      const expected=new Uint32Array(256)
      expected[17]=42
      for(const start of [7,17])for(const b of data.subarray(start,n))++expected[b]
      count(data.subarray(0,n),expected.join("\n")+"\n")
    }
    build(`buffer a[1048576];buffer h[256]:u32;main={
      n=read file into a[0..a.size];h[17]->0xffff_ffff;
      each i<n {h[a[i]]->h[a[i]]+1;}0;}`)(data,"",71)
    // The first range is tiny. The next spans a full job and an odd
    // tail. Force repeated 8-bit carries for zero, equal bytes and
    // distinct bytes, then exercise every pair in a full 256 x 256 grid.
    const payload=Buffer.alloc(8*size)
    payload.fill(0xee,2*size,3*size)
    // A last-byte mismatch must bypass the uniform fast path. Move
    // the mismatch between lanes so every extra zero counter wraps.
    for(let i=3;i<3*size;i+=64)payload[i+63-2*((i>>6)&7)]=91
    for(let i=3*size;i<4*size;i+=2)payload.writeUInt16LE(0x12fa,i)
    for(let i=4*size;i<payload.length;i+=2)payload.writeUInt16LE((i>>>1)&65535,i)
    const intervals=[3,4*size+4,payload.length]
    function counts(data,ends,seed=77) {
      const h=new Uint32Array(256)
      h[0]=seed
      let out="",lo=0
      for(const hi of ends) {
        for(const x of data.subarray(lo,hi))++h[x]
        out+=h.join("\n")+"\n"
        lo=hi
      }
      return out
    }
    const ranges=`buffer data[8388608];buffer ends[513]:u32;buffer h[256]:u32;
      main={n=read file into data[0..data.size];
        ends[0]->3;ends[1]->4194308;ends[2]->n;
        lo:=0;h[0]->77;
        each f<3 {hi=ends[f];hi<=lo or hi>n=>65;
          each i in lo..hi {h[data[i]]->h[data[i]]+1;}
          each k<256 {print h[k];}
          lo->hi;
        }0;}`
    const direct=build(ranges,true,false,false,"shared")
    direct(payload,counts(payload,intervals))
    direct(payload,counts(payload,intervals),0,true)
    direct(payload.subarray(0,1024),counts(payload,[3]),65)
    const wrap=ranges.replace("->77","->0xffff_ffff")
    build(wrap,true)(payload,"",71)
    // Overflow on the second interval cannot suppress the first output.
    build(ranges.replace("->77","->0xffff_fffc"),true)(
      payload,counts(payload,[3],0xfffffffc),71)
    build(wrap.replace("+1;","+%1;"),true)(payload,counts(payload,intervals,0xffff_ffff))
    // A changed endpoint must invalidate cached results. A write to
    // the source through a helper disqualifies the whole transformation.
    build(ranges.replace("lo->hi;","ends[1]->3145729;lo->hi;"),true)(
      payload,counts(payload,[3,3145729,payload.length]))
    const edit=ranges.replace("main={","edit()={data[4]->91;0;} main={")
      .replace("lo->hi;","do edit();lo->hi;")
    const modified=Buffer.from(payload)
    modified[4]=91
    build(edit,false,false,false,"private")(payload,counts(modified,intervals))
    // Packed, runtime-sized directories exercise the exact load form in
    // the archive planner. Late failures must preserve earlier output.
    const packed=ranges.replace("ends[513]:u32","ends[16384]")
      .replace("n=read","len=read into ends[0..ends.size];n=read")
      .replace("ends[0]->3;ends[1]->4194308;ends[2]->n;","total=ends[0:le32];")
      .replace("f<3","f<total").replace("hi=ends[f]","hi=ends[4*f+4:le32]")
    const batch=build(packed,true)
    for(const ends of [[],[size],[1,262144,524288],[size,size],[size,8388609],
      [5,size+5,2*size+17,3*size+19,4*size+63,8*size-1],
      Array.from({length:512},(_,i)=>(i+1)*16384),
      Array.from({length:513},(_,i)=>(i+1)*16000)]) {
      const header=Buffer.alloc(16384)
      header.writeUInt32LE(ends.length)
      ends.forEach((x,i)=>header.writeUInt32LE(x,4+i*4))
      const invalid=ends.findIndex((x,i)=>x<=(ends[i-1]||0)||x>payload.length)
      batch(Buffer.concat([header,payload]),counts(payload,invalid<0?ends:ends.slice(0,invalid)),invalid<0?0:65)
    }
    const unsafeEnd=Buffer.alloc(16384)
    unsafeEnd.writeUInt32LE(2)
    unsafeEnd.writeUInt32LE(payload.length-1,4)
    unsafeEnd.writeUInt32LE(payload.length+1,8)
    build(packed.replace("hi<=lo or hi>n=>65;",""),true)(
      Buffer.concat([unsafeEnd,payload]),counts(payload,[payload.length-1]),71)
    // Equal-length neighbors can share the pair projection. Compare
    // every published prefix against the original scalar recurrence.
    // Start at offset 3 and finish with a different-length singleton.
    const grouped=packed.replace("8388608","20971520")
    const peers=build(grouped,true,false,false,"shared")
    function group(n,m,how,run=peers,seed=77,status=0) {
      const header=Buffer.alloc(16384),data=Buffer.alloc(3+n*m+17)
      const stops=[3,...Array.from({length:m},(_,j)=>3+n*(j+1)),data.length]
      header.writeUInt32LE(stops.length)
      stops.forEach((x,i)=>header.writeUInt32LE(x,4+i*4))
      let x=91
      for(let j=0;j<m;j++) {
        const slice=data.subarray(3+n*j,3+n*(j+1))
        if(j===0||how==="random") {
          if(how!=="zero")for(let i=0;i<n;i++) {
            x=(Math.imul(x,1664525)+1013904223)>>>0
            slice[i]=x>>>24
          }
        } else {
          data.copy(slice,0,3,3+n)
          if(how==="sparse") {
            for(const i of [0,15,16,31,32,47,48,63,64,n-65,n-64,n-1])slice[i]^=j
            for(let i=j*37;i<n;i+=8191)slice[i]^=255
          }
          if(how==="bursts")slice.fill(j,4096,n-127)
          if(how==="zero")slice[n-1]=j
        }
      }
      run(Buffer.concat([header,data]),counts(data,status?stops.slice(0,2):stops,seed),status)
    }
    for(const [n,m,how] of [[262143,4,"same"],[262144,2,"same"],
      [262145,3,"sparse"],[262207,4,"sparse"],[262145,5,"random"],
      [262271,8,"bursts"],[4*size+19,3,"zero"],[4*size+262145,4,"sparse"],
      [4*size+262208,2,"random"]])group(n,m,how)
    // A peer's signed delta at bin 0 subtracts one. Verify that checked
    // overflow still traps when the second histogram becomes visible.
    const seeded=grouped.replace("->77","->0xfffb_fffc")
    group(262144,3,"zero",build(seeded,true),0xfffb_fffc,71)
    group(262144,3,"zero",build(seeded.replace("+1;","+%1;"),true),0xfffb_fffc)
    // A group may have distinct suffix lengths. Start with full runs,
    // then change one byte in every possible position of a 64-byte
    // block. A full 4 MiB job and one with an extra tail must never
    // share a stride. Include both orders and the large-job threshold.
    for(const sizes of [[size+16,size,size+255,size+3],
      [262144,262143,262399,262312,262400],
      [4*size,4*size+1,4*size+256,4*size+511],
      [4*size+255,4*size,4*size-1,4*size+2],
      [4*size+262400,4*size+262416,4*size+262655]]) {
      const header=Buffer.alloc(16384)
      header.writeUInt32LE(sizes.length)
      const stops=[]
      let end=0
      const blocks=sizes.map((n,k)=>{
        const bytes=Buffer.alloc(n,229)
        for(let base=0;base<n;base+=4*size) {
          for(let i=0;i<64&&base+128*i+64+i<n;++i)bytes[base+128*i+64+i]^=k+1
        }
        bytes.fill(17+k,n-(n%256))
        stops.push(end+=n)
        header.writeUInt32LE(end,4+4*k)
        return bytes
      })
      const input=Buffer.concat([header,...blocks])
      peers(input,counts(input.subarray(header.length),stops))
    }
    // Real diagonal keys collide with substituted zero pairs. Mix them
    // in the same vector, cross carries and leave unaligned residuals.
    const skew=Buffer.alloc(payload.length)
    for(let i=0;i<skew.length;i+=2) {
      if((i&16)!==0)skew.writeUInt16LE((224+((i>>1)&7))*257,i)
    }
    skew.fill(0,2*size,3*size)
    for(let i=3*size;i<4*size;i+=2)skew.writeUInt16LE(0xe705,i)
    skew[4*size-1]=0
    const staged=packed.replace("each i in lo..hi","each k<256 {h[k]->0;} each i in lo..hi")
      .replace("each k<256 {print",`s:=123;each j in lo..hi {s->s+%((data[j]^91)*%70001);}
        print s;each k<256 {print`)
    const project=build(staged,true,true,true)
    for(const stops of [[17,262160,524304,524305,skew.length],[1,4194306,skew.length],
        [4194304,skew.length],[13,27,175],[size,size]]) {
      const header=Buffer.alloc(16384)
      header.writeUInt32LE(stops.length)
      let lo=0,answer="",status=0
      for(const [f,hi] of stops.entries()) {
        header.writeUInt32LE(hi,4*f+4)
        if(hi<=lo){status=65;break}
        const freq=new Uint32Array(256)
        let s=123
        for(let i=lo;i<hi;++i){++freq[skew[i]];s=(s+(skew[i]^91)*70001)>>>0}
        answer+=s+"\n"+freq.join("\n")+"\n"
        lo=hi
      }
      project(Buffer.concat([header,skew]),answer,status)
    }
    // A leader owns jobs on both sides of a completion boundary.
    // Exercise both full mappings and short
    // inputs, keeping an unaligned shared boundary page accessible.
    const lifetime=packed.replace("8388608","33554432")
    const pages=build(lifetime,true,false,false,"shared",true)
    const stops=Array.from({length:30},(_,i)=>(i+1)*613)
    const ends=Buffer.alloc(16384)
    for(let i=0;i<5;i++)stops.push(stops.at(-1)+size+113)
    const end=32*size
    stops.push(end)
    ends.writeUInt32LE(stops.length)
    stops.forEach((x,i)=>ends.writeUInt32LE(x,4*i+4))
    const block=Buffer.alloc(end,17)
    for(let k=0;k<5;k++)block[stops[29+k]+k*223]=k
    const fileData=Buffer.concat([ends,block])
    pages(fileData,counts(block,stops))
    // A checksum sourced from the histogram may retire the pages too.
    // Any remaining use, even in a callee, must keep them readable.
    const checksummed=staged.replace("8388608","33554432")
    const short=Array.from({length:36},(_,i)=>(i+1)*32771)
    ends.writeUInt32LE(short.length)
    short.forEach((x,i)=>ends.writeUInt32LE(x,4*i+4))
    const payload2=Buffer.alloc(short.at(-1),65)
    const smaller=Buffer.concat([ends,payload2])
    const freq=new Uint32Array(256)
    freq[65]=32771
    const checksum=(123+Math.imul(32771,Math.imul(65^91,70001)))>>>0
    build(checksummed,true,true,true,"shared",true)(
      smaller,(checksum+"\n"+freq.join("\n")+"\n").repeat(short.length))
    const base=counts(payload2,short)
    pages(smaller,base,0,true)
    const keep=code=>build(code,true,false,false,"shared",false)
    const later=(expr,body=lifetime)=>body.replace("}0;}","}"+expr+"0;}")
    keep(later("print data[0];"))(smaller,base+"65\n")
    keep(later("write from data[91..92];"))(smaller,base+"A")
    keep(later("print data[13:le32];"))(smaller,base+"1094795585\n")
    keep(later("print fetch();").replace("main={","fetch()=data[0];main={"))(smaller,base+"65\n")
    // Bit 15 on a later scalar access reuses the previous subscript
    // check. Its backing buffer still participates in the lifetime.
    const tagged=later("print fetch(0);").replace("main={","fetch(i)={x=ends[i];x+data[i];}main={")
    keep(tagged)(smaller,base+"101\n")
    keep(lifetime.replace("lo->hi;","ends[4*f+4:le32]->hi;lo->hi;"))(smaller,base)
    keep(lifetime.replace("lo->hi;","lo->lo+1;lo->hi;"))(smaller,base)
    // Neither a mismatched first bound nor an empty interval can
    // invalidate the directory after its pages have been retired.
    build(lifetime.replace("lo:=0","lo:=3"),true,false,false,"shared",true)(
      smaller,counts(payload2.subarray(3),short.map(x=>x-3)))
    ends.writeUInt32LE(short[33],4*35)
    pages(Buffer.concat([ends,payload2]),counts(payload2,short.slice(0,34)),65)
    // Preserve the checked fault site, empty descending ranges and the
    // initial accumulator. Neither a changing endpoint nor an intervening
    // buffer write can reuse the earlier distribution.
    const sumSource=`buffer a[1048576];buffer h[256]:u32;main={
      n=read into a[0..a.size];lo:=7;each k<256 {h[k]->0;}
      each i in lo..n {h[a[i]]->h[a[i]]+1;}
      acc:=0xffff_ff00;each j in lo..n {acc->acc+a[j];}print acc;0;}`
    const checked=build(sumSource,false,true)
    checked(Buffer.alloc(6,1),"4294967040\n")
    checked(Buffer.alloc(262,1),"4294967295\n")
    checked(Buffer.alloc(263,1),"",71)
    checked(Buffer.alloc(size,255),"",71)
    for(const [edit,value] of [["lo->8;",1],["a[7]->9;",10],["h[1]->20;",2],
                               ["when n>7 {a[7]->3;}",4]]) {
      build(sumSource.replace("acc:=",edit+"acc:="),false,false)(
        Buffer.alloc(9,1),String(0xffffff00+value)+"\n")
    }
    build(sumSource.replace("k<256","k<255"),false,false)(Buffer.alloc(9,1),"4294967042\n")
    build(sumSource.replace("a[j]","(a[j]+0xffff_ffff)"),false,false)(Buffer.alloc(9,1),"",71)
    const implicit=sumSource.replaceAll(" in lo..n","<n").replace("acc+a[j]","acc+%a[j]")
    build(implicit,false,true)(Buffer.alloc(size,255),String((0xffffff00+size*255)>>>0)+"\n")
    // Four u32 lanes can each wrap inside a long byte reduction. A
    // non-aligned prefix and residual tail also exercise the batch join.
    for(const op of ["+%","+"]) {
      const n=67108864+513
      const sum=build(`buffer a[${n}];main={
        each i<a.size {a[i]->255;}
        s:=5;each i in 3..a.size {s->s${op}a[i];} print s;0;}`)
      sum(Buffer.alloc(0),op==="+"?"":((255*(n-3)+5)>>>0)+"\n",op==="+"?71:0)
    }
    console.log("ok  macOS mapped input, fused ranges, deltas, pair carries, projected and long byte sums",runs)
  } finally {rmSync(dir,{recursive:true,force:true})}
}
