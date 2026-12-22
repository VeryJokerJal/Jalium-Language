// Compare arbitrary starting values, every SIMD lane and tails with
// scalar arithmetic, independently of the two compiler hosts.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

export function verifyByteScans({all,directCompile,seedCompile,execute}) {
  const targets=all.filter(n=>n.endsWith("-arm64"))
  let checked=0
  const scan=`buffer buf[640]; buffer start[8];
    summarize(src:[u8],key,initial)? = {
      bits:=16; n:=initial;
      each b in src {
        bits -> bits|b;
        when b==key {n->n+1;}
      }
      print bits; n;
    }
    main={
      header=read into start[0..8];
      n=read into buf[3..639];
      print summarize(buf[3..3+n],start[0:le32],start[4:le32]) catch code=>code;
      0;
    }`
  const ranges=`record Pair(begin,end);
    buffer data[192]; buffer ranges[192]:Pair;
    partition(edit dst:[Pair],src:[u8],key)? noalloc = {
      first:=0; count:=0;
      each i,c in src {
        when c==key {
          dst[count] -> Pair(first,i);
          first -> i+1;
          count -> count+1;
        }
      }
      dst[count] -> Pair(first,src.size);
      count+1;
    }
    main = {
      key=read; limit=read;
      n=read into data[0..192];
      k=partition(edit ranges[0..limit],data[0..n],key)?;
      each i<k { p=ranges[i]; write p.begin;write p.end; } 0;
    }`
  function build(src,target,match,needle) {
    const image=Buffer.from(directCompile(src,target,{release:true}))
    assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release:true})),target)
    assert.equal(image.includes(Buffer.from(needle,"hex")),match,target+" "+src)
    return machine(target,image)
  }
  for(const t of targets) {
    const run=build(scan,t,true,"638c206e")
    function check(bytes,key,seed=0) {
      const data=Buffer.alloc(8+bytes.length)
      data.writeUInt32LE(key)
      data.writeUInt32LE(seed,4)
      data.set(bytes,8)
      let bits=16,n=seed
      for(const b of bytes){
        bits|=b
        if(b===key)n++
      }
      const output=n>0xffffffff?"75\n":bits+"\n"+n+"\n"
      const actual=run(data)
      assert.equal(actual.status,0,t)
      assert.equal(actual.stdout.toString(),output,t+" "+bytes.length+" key="+key+" seed="+seed)
      if(bytes.length===511)assert(actual.steps<1900,t+" scalar scan "+actual.steps)
      ++checked
    }
    for(let lane=0;lane<32;lane++){
      const bytes=Buffer.alloc(32)
      bytes[lane]=128
      check(bytes,128)
    }
    for(const n of [0,1,2,15,16,17,31,32,33,65,127,511,635,636]){
      const bytes=Buffer.from(Array.from({length:n},(_,i)=>i%7?i%127:127))
      check(bytes,127)
      check(bytes,127,0xfffffffe)
      check(bytes,0,0xffffffff)
      if(n!==511)check(bytes,383)
      check(Buffer.alloc(n,255),255)
    }
    // Swapping the two buffers covers both non-overlap checks. A
    // successful split must preserve the prefix and every unused slot.
    for(const reverse of [false,true]) {
      const arranged=ranges.replace("buffer data[192]; buffer ranges[192]:Pair;",
        reverse?"buffer ranges[192]:Pair; buffer data[192];":"buffer data[192]; buffer ranges[192]:Pair;")
        .replace("k=partition(edit ranges[0..limit]",`
          each i<192 { ranges[i]->Pair(211,199); }
          k=partition(edit ranges[3..limit]`)
        .replace("each i<k", "each i<192")
      const run=build(arranged,t,true,"6314831a")
      for(let n=0;n<=58;n++)for(const mode of [0,1,2,3]){
        const key=45
        const data=Buffer.from(Array.from({length:n},(_,i)=>[42,key,i%3===0?key:33,i===n-1?key:0][mode]))
        const expected=Buffer.alloc(384)
        for(let p=0;p<192;p++)expected.set([211,199],p*2)
        let pos=6,first=0
        for(let i=0;i<=n;i++)if(i===n||data[i]===key){
          expected.set([first,i],pos)
          pos+=2
          first=i+1
        }
        const input=Buffer.concat([Buffer.of(key,pos/2),data])
        const answer=run(input)
        assert.equal(answer.status,0,t)
        assert.deepEqual(answer.stdout,expected,t)
        input[1]--
        assert.equal(run(input).status,71,t)
        checked+=2
      }
      // A trailing write to a different slot, an observable read before
      // the last store or no final pair cannot use speculative stores.
      for(const variant of [
        arranged.replace("dst[count] -> Pair(first,src.size);",""),
        arranged.replace("dst[count] -> Pair(first,src.size);","dst[count+1] -> Pair(first,src.size);"),
        arranged.replace("dst[count] -> Pair(first,src.size);","write dst[count].begin; dst[count] -> Pair(first,src.size);")
      ]) {
        assert.notEqual(arranged,variant)
        const run=build(variant,t,false,"6314831a")
        const oracle=directCompile(variant,"wasm32",{release:false})
        for(const data of [Buffer.of(3,120),Buffer.of(3,120,8,3,3,7),Buffer.of(3,120,1,1,1)]) {
          const {status,stdout}=run(data)
          assert.deepEqual([status,stdout],execute(oracle,data),t+" final slot")
          ++checked
        }
      }
    }
    // Give the vector loop at least 32 spare pairs. Exercise every
    // mask bit and every possible tail length in the second block.
    const blocked=build(ranges,t,true,"21bc224e")
    for(let bit=0;bit<32;bit++)for(const mode of [0,1,2,3,4]){
      const n=96+bit
      const bytes=Buffer.from(Array.from({length:n},(_,i)=>
        [0,1,(i&31)===bit,(i&31)!==bit,((i*73+bit)&15)<3][mode]?45:44))
      const expected=[]
      let first=0
      for(let i=0;i<=n;i++)if(i===n||bytes[i]===45){
        expected.push(first,i)
        first=i+1
      }
      const input=Buffer.concat([Buffer.of(45,192),bytes])
      const result=blocked(input)
      assert.equal(result.status,0,t)
      assert.deepEqual(result.stdout,Buffer.from(expected),t+" mask "+bit+" mode "+mode)
      input[1]=expected.length/2-1
      assert.equal(blocked(input).status,71,t)
      checked+=2
    }
    const split=build(ranges,t,true,"810d038b")
    for(const n of [0,1,15,16,17,32,127,192])for(const key of [0,1,5,8,255]){
      const bytes=Buffer.from(Array.from({length:n},(_,i)=>i%9?i%7:255))
      const want=[]
      let first=0
      for(const [i,c] of bytes.entries())if(c===key){want.push(first,i);first=i+1}
      want.push(first,n)
      const slots=want.length/2
      for(const limit of new Set([0,1,slots-1,slots,192])){
        const actual=split(Buffer.concat([Buffer.of(key,limit),bytes]))
        assert.equal(actual.status,limit<slots?71:0,t)
        assert.deepEqual(actual.stdout,limit<slots?Buffer.alloc(0):Buffer.from(want))
        ++checked
      }
    }
  }
  for(const src of [ranges.replace("Pair(first,i)","Pair(i,first)"),
                    ranges.replace("first -> i+1","first -> i+2"),
                    ranges.replace("count -> count+1","count -> count+2"),
                    ranges.replace("when c==key","when c!=key"),
                    ranges.replace("dst[count] -> Pair(first,i)","write c;dst[count] -> Pair(first,i)")]){
    assert.notEqual(src,ranges)
    const app=build(src,"linux-arm64",false,"810d038b")
    const reference=directCompile(src,"wasm32",{release:false})
    const input=Buffer.of(3,100,3,4,0,3,3,0,4,20,3)
    const out=app(input)
    assert.deepEqual([out.status,out.stdout],execute(reference,input),src)
    ++checked
  }
  checked+=verifySliceLoops({all,directCompile,seedCompile,execute})
  console.log("ok ",checked,"byte scans, all vector positions, partial vectors, range writes and fallbacks")
}

// Equality must return at the first differing byte, even if continuing
// would run out of bounds. Also test a final call absorbed into main,
// which exits the process instead of returning through the link register.
function verifySliceLoops({all,directCompile,seedCompile,execute}) {
  let cases=0
  const variants=all.filter(t=>t.endsWith("-arm64"))
  function check(src,needle,match,inputs,oracle) {
    const ref=directCompile(src,"wasm32",{release:false})
    const apps=variants.map(target=>{
      const image=Buffer.from(directCompile(src,target,{release:true}))
      assert(image.equals(Buffer.from(seedCompile(src,target,{release:true}))),target+" seed "+src)
      assert.equal(image.includes(Buffer.from(needle,"hex")),match,target+" "+src)
      return machine(target,image)
    })
    for(const data of inputs){
      const [status,text]=oracle(data)
      if(status===71)assert.throws(()=>execute(ref,data),WebAssembly.RuntimeError)
      else assert.deepEqual(execute(ref,data),[status,Buffer.from(text)],src)
      for(const run of apps){
        const result=run(data,{maxSteps:10000})
        assert.equal(result.status,status,src+" "+data.subarray(0,12).toString("hex"))
        assert.equal(result.stdout.toString(),text,src)
        ++cases
      }
    }
  }
  const samples=[]
  function sample(i,j,n,mutation=-1) {
    const data=Buffer.alloc(12+2*67)
    data.writeUInt32LE(i); data.writeUInt32LE(j,4);data.writeUInt32LE(n,8)
    for(let k=0;k<67;k++){
      data[12+k]=data[79+k]=((k%9)*227+119)&255
    }
    if(mutation>=0)data[79+mutation]^=0x80
    samples.push(data)
  }
  for(let n=0;n<=67;n++){
    sample(0,0,n)
    sample(0,0,n,n)
    if(n>0)sample(0,0,n,n-1)
    sample(1,10,n)
  }
  for(const n of [0,1,4,12,67,68,255,0xffffffff]) {
    for(const [i,j] of [[0,0],[0,20],[3,1],[65,65],[65,64],[66,66],[67,0],[0,67],[255,255],[0xffffffff,1]])
      sample(i,j,n)
    sample(63,63,n,65)
  }
  for(const [plus,second,tail] of [["+","b",false],["+%","a",true],["+%","b",true],["+","a",false]]){
    const src=`buffer pad[3]; buffer h[12]; buffer a[67]; buffer b[67];
      compare(i,j,n)={each k<n {a[i${plus}k]!=${second}[j${plus}k]=>9;}23;}
      main={do read into h[0..12];do read into a[0..67];do read into b[0..67];
      i=h[0:le32];j=h[4:le32];n=h[8:le32];
      ${tail?"compare(i,j,n);":"print compare(i,j,n);0;"}}`
    check(src,"874440b8",true,samples,data=>{
      const i=data.readUInt32LE(),j=data.readUInt32LE(4),n=data.readUInt32LE(8)
      let value=23
      for(let k=0;k<n;k++){
        if(i+k>=67||j+k>=67)return [71,""]
        if(data[12+i+k]!==data[(second==="b"?79:12)+j+k]){value=9;break}
      }
      return tail?[value,""]:[0,value+"\n"]
    })
  }
  const updates=[
    ["^",(a,b)=>a^b],["|",(a,b)=>a|b],["&",(a,b)=>a&b],
    ["+%",(a,b)=>a+b],["-%",(a,b)=>a-b],["*%",Math.imul],
    ["<<",(a,b)=>a<<b],[">>",(a,b)=>a>>>b]
  ]
  for(const [op,calc] of updates)for(const plus of ["+","+%"]) {
    const src=`buffer h[12]; buffer a[67];
      fold(i,n,x)={v:=x;each k<n {v->(v${op}a[i${plus}k])*%100003;}v;}
      main={do read into h[0..12];do read into a[0..67];
        print fold(h[0:le32],h[8:le32],h[4:le32]);0;}`
    check(src,"637c061b",true,samples.filter((_,k)=>k%3===0),data=>{
      const i=data.readUInt32LE(),n=data.readUInt32LE(8)
      let v=data.readUInt32LE(4)
      for(let k=0;k<n;k++){
        if(i+k>=67)return [71,""]
        v=Math.imul(calc(v,data[12+i+k]),100003)>>>0
      }
      return [0,v+"\n"]
    })
  }
  // Purely structural near matches. Keep observable writes, changes
  // to the recurrence, different extents and recoverable overflow.
  for(const [extra,length] of [["write a[k];",67],["",66]]) {
    const src=`buffer a[67];buffer b[${length}];
      same(i,j,n)={each k<n {${extra}a[i+k]!=b[j+k]=>9;}23;}
      main={print same(1,2,read);0;}`
    check(src,"874440b8",false,[0,1,2,15,60].map(n=>Buffer.of(n)),
      d=>[0,(extra?"\0".repeat(d[0]):"")+"23\n"])
  }
  for(const change of ["v->(v^a[i+k])*100003;","write 'x';v->(v^a[i+k])*%100003;",
                        "v->(v^a[i+k])*%100003;v->v+%1;"]){
    const src=`buffer a[67];fold(i,n,x)?={v:=x;each k<n {${change}}v;}
      main={print fold(1,read,1) catch why=>why;0;}`
    check(src,"637c061b",false,[0,1,2,3,32].map(n=>Buffer.of(n)),d=>{
      let v=1
      for(let k=0;k<d[0];k++){
        if(!change.includes("*%")&&v>Math.floor(0xffffffff/100003)){v=75;break}
        v=(Math.imul(v,100003)+(change.includes("+%1")?1:0))>>>0
      }
      return [0,(change.includes("write")?"x".repeat(d[0]):"")+v+"\n"]
    })
  }
  // Count over byte and word arrays. Check all scalar tails, reversed
  // intervals, widened byte comparisons, overflow priority and aliasing.
  const comparisons=[
    ["==",(a,b)=>a===b],["!=",(a,b)=>a!==b],["<",(a,b)=>a<b],
    [">",(a,b)=>a>b],["<=",(a,b)=>a<=b],[">=",(a,b)=>a>=b]
  ]
  const records=[]
  function countInput(lo,hi,key,v) {
    const d=Buffer.alloc(16)
    for(const [i,x] of [lo,hi,key,v].entries())d.writeUInt32LE(x>>>0,4*i)
    records.push(d)
  }
  for(let i=0;i<=75;++i){
    const key=[0,1,3,4,55,255,256,0x55555555,0xffffffff,0xaaaaaaaa][i%10]
    countInput(0,i,key,i*57)
    countInput(75-i,75,key,i%3===0?0xffffffff:0xfffffff8)
  }
  for(const [lo,hi] of [[0,76],[10,99],[74,76],[75,76],[76,76],[76,2],
        [0xffffffff,0xffffffff],[99,0xfffffffe],[0,0xffffffff],[75,0xffffffff]]) {
    for(const v of [0,0xffffffff])countInput(lo,hi,0,v)
  }
  for(const word of [false,true])for(const [op,compare] of comparisons){
    for(const mode of ["wrap","checked","return","constant","alias","two","io"]){
      if(["constant","alias","two","io"].includes(mode)&&op!=="==")continue
      const init=word?"(j%7)*%0x55555555":"(j%7)*37"
      const constant=word?0xaaaaaaaa:74
      const key=mode==="alias"?"count":mode==="constant"?constant:"key"
      const maybe=mode==="return"?"?":""
      const add=mode==="return"||mode==="checked"?"+":"+%"
      const step=mode==="two"?2:1
      const print=mode==="io"?"write 'x';":""
      const src=`buffer data[16];buffer a[75]${word?":u32":""};
        matches(start,end,key,initial)${maybe}={count:=initial;
        each k in start..end{${print}when a[k]${op}${key}{count->count${add}${step};}}count;}
        main={n=read into data[0..16];each j<75{a[j]->${init};}
        print matches(data[0:le32],data[4:le32],data[8:le32],data[12:le32])${maybe?" catch why=>why":""};0;}`
      const fast=!["alias","two","io"].includes(mode)
      check(src,"21b8b14e2700261e",fast,records,d=>{
        let count=d.readUInt32LE(12),out=""
        const stop=d.readUInt32LE(4)
        for(let k=d.readUInt32LE();k<stop;k++){
          if(print)out+="x"
          if(k>=75)return [71,out]
          const value=word?Math.imul(k%7,0x55555555)>>>0:(k%7)*37
          if(compare(value,mode==="alias"?count:mode==="constant"?constant:d.readUInt32LE(8))){
            if(add==="+"&&count===0xffffffff)return maybe?[0,"75\n"]:[71,out]
            count=(count+step)>>>0
          }
        }
        return [0,out+count+"\n"]
      })
    }
  }
  return cases
}
