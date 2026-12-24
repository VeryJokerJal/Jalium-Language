// Compare the complete destination, including untouched bytes. Run two
// copies in the same frame and one through a callee with independent
// addresses. All six low bits of a dynamic length affect the tail.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

const code=`buffer data[521];
  shift(a,b,n)={ copy data[a..a+n] into data[b];0; }
  main={
    read into data[0..521]!=521=>65;
    a=read;b=read;n=read+256*read;
    copy data[a..a+n] into data[b];
    write from data[0..521];
    copy data[b..b+n] into data[a];
    write from data[0..521];
    do shift(a,b,n);
    write from data[0..521];
    0;
  }`
const src=Buffer.from(Array.from({length:521},(_,i)=>(i*197+(i>>2)+17)&255))

export function verifyMoves({all,compile,seedCompile,execute}){
  const pairs=[[0,0],[0,1],[1,0],[3,11],[11,3],[2,33],[33,2],[31,64],[64,31],[71,176],[176,71],
    [0,64],[64,0],[0,128],[128,0],[0,255],[255,0]]
  const tests=[]
  for(const n of [...Array.from({length:130},(_,i)=>i),191,192,193,254,255,256,257,344,345,346,512,520,521,522]){
    for(const [a,b] of pairs){
      const data=Buffer.from(src)
      const input=Buffer.concat([data,Buffer.of(a,b,n&255,n>>8)])
      const expected=[]
      if(n+Math.max(a,b)<=data.length){
        for(const [from,to] of [[a,b],[b,a],[a,b]]){
          data.copyWithin(to,from,from+n)
          expected.push(Buffer.from(data))
        }
      }
      tests.push([input,Buffer.concat(expected),a+" "+b+" "+n])
    }
  }
  let checked=0
  for(const target of all)for(const release of [false,true]){
    const image=Buffer.from(compile(code,target,{release}))
    const label=target+" "+release
    assert(image.equals(Buffer.from(seedCompile(code,target,{release}))),label+" seed")
    const run=target==="wasm32"?null:machine(target,image)
    let baseline
    for(const [input,expected,test] of tests){
      if(!expected.length){
        if(run){
          const r=run(input)
          assert.equal(r.status,71,label+" "+test)
          assert.equal(r.stdout.length,0)
        }else assert.throws(()=>execute(image,input),WebAssembly.RuntimeError)
      }else{
        const r=run?run(input):null
        const [status,out]=r?[r.status,r.stdout]:execute(image,input)
        assert.equal(status,0,label+" "+test)
        assert(out.equals(expected),label+" "+test)
        if(r&&target.endsWith("arm64")){
          if(test==="0 1 8")baseline=r.steps
          // Three moves, each adding eight 64-byte groups. Count
          // loop instructions separately from startup and system I/O.
          if(test==="0 1 520")assert(r.steps-baseline<=3*8*8,label+" remained scalar")
        }
      }
      checked++
    }
  }
  console.log("ok ",checked,"dynamic copies, overlap, adjacency, unaligned tails and out-of-range failures")
  // Whole-value replacement has no dynamic pointers on the stack. Check
  // both directions and a guard on each side of the destination.
  let fixed=0
  for(const n of [1,15,16,17,31,32,33,63,64,65,95,96,97,127,128,129,191,192,193,255,256,257,4099]){
    const program=`buffer src[${n}];buffer left[1];buffer dst[${n}];buffer right[1];
      main={left[0]->42;right[0]->163;read into src[0..${n}]!=${n}=>65;
        dst->copy src;src[0]->0;src->copy dst;
        write left[0];write from src[0..${n}];write from dst[0..${n}];write right[0];0;}`
    const input=Buffer.from(Array.from({length:n},(_,i)=>(i*43+17+(i>>4))&255))
    const expected=Buffer.concat([Buffer.of(42),input,input,Buffer.of(163)])
    for(const t of all)for(const release of [false,true]){
      const label=t+" "+release+" "+n
      const image=Buffer.from(compile(program,t,{release}))
      assert(image.equals(Buffer.from(seedCompile(program,t,{release}))),label+" seed")
      const r=t==="wasm32"?null:machine(t,image)(input)
      const [status,out]=r?[r.status,r.stdout]:execute(image,input)
      assert.equal(status,0,label)
      assert.deepEqual(out,expected,label)
      fixed++
    }
  }
  console.log("ok ",fixed,"fixed-length bidirectional copies")
  verifyPrefixes({all,compile,seedCompile,execute})
}

// Fixed destinations can only need a forward move. In a mixed function,
// either operation may be the first one emitted. A later general call
// still has to handle high, overlapping destinations in reverse order.
function verifyPrefixes({all,compile,seedCompile,execute}) {
  const prefix="copy data[a..end] into data;"
  const back="copy data[0..258] into data[1];"
  let checked=0
  for(const order of [[prefix],[prefix,prefix],[prefix,back,prefix,back],[back,prefix,back]]) {
    const program=`buffer data[521]; main={
      read into data[0..521]!=521=>65;
      a=read+read*256; end=read+read*256; ${order.join("")}
      write from data[0..521]; 0;
    }`
    for(const target of all) {
      const label=target+" "+order.join(" ")
      const image=Buffer.from(compile(program,target,{release:true}))
      assert.deepEqual(image,Buffer.from(seedCompile(program,target,{release:true})),label+" seed")
      const run=target==="wasm32"?null:machine(target,image)
      if(target.endsWith("arm64")) {
        const reverse=Buffer.from("60057fad","hex") // LDP Q0,Q1,[X11,#-32]
        assert.equal(image.includes(reverse),order.includes(back),label+" reverse path")
      }
      const cases=[[0,521],[0,0],[521,521],[520,521],[70,70],[65535,3],[7,2],[5,522],[0,65535]]
      for(let n=0;n<130;n++)cases.push([13,13+n])
      for(const [a,end] of cases){
        const input=Buffer.concat([src,Buffer.of(a,a>>>8,end,end>>>8)])
        const expected=Buffer.from(src)
        let status=0
        for(const op of order) {
          if(op===back)expected.copyWithin(1,0,258)
          else if(a>end||end>521){status=71;break}
          else expected.copyWithin(0,a,end)
        }
        if(run) {
          const r=run(input,{bufferBytes:521,chunk:37})
          assert.equal(r.status,status,label+" "+a+" "+end)
          assert.deepEqual(r.buffers,expected,label)
          assert.deepEqual(r.stdout,status?Buffer.alloc(0):expected,label)
        }else if(status)assert.throws(()=>execute(image,input),WebAssembly.RuntimeError)
        else assert.deepEqual(execute(image,input),[0,expected],label)
        checked++
      }
    }
  }
  // Two different capacities, 12-byte elements, nonzero bases and a
  // callee with parameters in place of the caller's local variables.
  for(const same of [false,true]) {
    const dst=same?"a":"b"
    const program=`record Row(x,y,z);
      buffer first[3]; buffer a[23]:Row; buffer b[18]:Row; buffer last[1];
      shift(lo,hi)={copy a[lo..hi] into ${dst};0;}
      main={
        first[2]->129;last[0]->183;
        each i<23 {a[i]->Row(i+5,i+37,i+124);}
        do shift(read,read);
        write first[2];
        each j<${same?23:18} {v=${dst}[j];write v.x;write v.y;write v.z;}
        write last[0];0;
      }`
    for(const target of all) {
      const image=Buffer.from(compile(program,target,{release:true}))
      assert.deepEqual(image,Buffer.from(seedCompile(program,target,{release:true})),target)
      const run=target==="wasm32"?null:machine(target,image)
      for(const [a,b] of [[3,21],[0,0],[23,23],[3,22],[1,23],[5,12],[22,23],[0,23],[0,24],[7,6]]) {
        const input=Buffer.of(a,b)
        const fault=a>b||b>23||(!same&&b-a>18)
        const bytes=[129]
        for(let j=0;j<(same?23:18);j++){
          const i=j<b-a?a+j:j
          bytes.push(...(j<b-a||same?[i+5,i+37,i+124]:[0,0,0]))
        }
        bytes.push(183)
        const expected=Buffer.from(bytes)
        if(run){
          const r=run(input)
          assert.equal(r.status,fault?71:0,target+" "+a+" "+b)
          assert.deepEqual(r.stdout,fault?Buffer.alloc(0):expected,target)
        }else if(fault)assert.throws(()=>execute(image,input),WebAssembly.RuntimeError)
        else assert.deepEqual(execute(image,input),[0,expected])
        checked++
      }
    }
  }
  console.log("ok ",checked,"prefix copies, mixed move directions, checked record counts")
}
