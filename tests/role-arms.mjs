// Compare dynamic closed-role calls against the unfused Wasm evaluator
// and independent word arithmetic. Side effects and traps are observable.
import { strict as assert } from "node:assert"
import { machine } from "./isa/host.mjs"

const formulas=[
  ["a +% p", (a,p)=>a+p],
  ["a ^ p", (a,p)=>a^p],
  ["a *% p", (a,p)=>Math.imul(a,p)],
  ["(a ^ (a >> 5)) +% p", (a,p)=>(a^(a>>>5))+p],
  ["((a << 3) | (a >> 29)) ^ p", (a,p)=>(a<<3|a>>>29)^p],
  ["(a ^ 0xffffffff) +% p", (a,p)=>~a+p],
  ["(a >> p) | (p << a)", (a,p)=>a>>>p|p<<a],
  ["(a -% p) & 65535", (a,p)=>(a-p)&65535]
]

function choices(n) {
  const objects=formulas.slice(0,n).map(([expression],i)=>
    `object Task${i}(p) { apply(a) = ${expression}; }`)
  const types=Array.from({length:n},(_,i)=>"Task"+i)
  return [
    "buffer data[9];",...objects,
    "role Work = "+types.join(" | ")+";",
    "list jobs["+n+"]:Work;",
    "main={ size=read into data[0..9]; p=data[1:le32]; a=data[5:le32];",
    ...types.map(t=>"jobs[] -> Work("+t+"(p));"),
    "job=jobs[data[0]]; v=job.apply(a); data[1:le32]->v; write from data[1..5]; 0; }"
  ].join("\n")
}

export function verifyRoleArms({all,directCompile,seedCompile,execute}) {
  let trials=0,selected=0
  function check(text,cases,expectSelection=false) {
    const wasm=directCompile(text,"wasm32",{release:false})
    for (const [input,status,expected] of cases) {
      if(status===0)assert.deepEqual(execute(wasm,input),[status,Buffer.from(expected)])
    }
    for(const target of all.filter(t=>t.endsWith("arm64")))for(const release of [false,true]){
      const image=Buffer.from(directCompile(text,target,{release}))
      const seed=Buffer.from(seedCompile(text,target,{release}))
      assert.deepEqual(image,seed,target)
      if(expectSelection&&release&&target==="linux-arm64"){
        // A two or more way selection ends with CSEL W0,W0,Wm,LO.
        const found=Array.from({length:image.length>>>2},(_,i)=>image.readUInt32LE(4*i))
          .some(w=>((w&0xffe0ffff)>>>0)===0x1a803000)
        assert(found,"no predicated choice in "+text)
        ++selected
      }
      const run=machine(target,image)
      for(const [input,status,expected] of cases) {
        const r=run(input,{chunk:9})
        assert.equal(r.status,status,target+" "+text)
        assert.deepEqual(r.stdout,Buffer.from(expected),target)
        ++trials
      }
    }
  }
  for(let n=2;n<=8;n++) {
    const cases=[]
    for(let k=0;k<n;k++) for(const a of [0,1,32,0x80000000,0xfffffffe,0xffffffff,0x654321ab])
      for(const p of [0,5,31,32,0xffffffff]) {
        const input=Buffer.alloc(9),output=Buffer.alloc(4)
        input[0]=k
        input.writeUInt32LE(p,1)
        input.writeUInt32LE(a,5)
        output.writeUInt32LE(formulas[k][1](a,p)>>>0)
        cases.push([input,0,output])
      }
    cases.push([Buffer.of(n,0,0,0,0,0,0,0,0),71,[]])
    check(choices(n),cases,true)
  }
  // Exercise each kind of packed immediate and a non-encodable
  // multiplier. Use slots at both edges of the role, including the
  // final default. All arithmetic in the methods is explicitly wrapping.
  for(const methods of [[
    ["(a +% 4096) & 255",a=>(a+4096)&255],
    ["(a -% 123) | 15",a=>(a-123)|15],
    ["(a *% 9) ^ 31",a=>Math.imul(a,9)^31],
    ["(a << 7) >> 3",a=>(a<<7)>>>3],
    ["(a *% 8) +% 35",a=>Math.imul(a,8)+35],
    ["(a *% 0) -% 5",()=>-5],
    ["(a ^ 0xff0000ff) +% p",(a,p)=>(a^0xff0000ff)+p],
    ["p -% ((a +% 2) << 4)",(a,p)=>p-((a+2)<<4)]
  ],[
    ["(a *% 7) | 3",a=>Math.imul(a,7)|3],
    ["(a *% 17) & 273",a=>Math.imul(a,17)&273]
  ]]){
    let text=choices(methods.length)
    const inputs=[]
    for(const [k,[expr,ref]] of methods.entries()){
      text=text.replace("apply(a) = "+formulas[k][0]+";","apply(a) = "+expr+";")
      for(const v of [0,1,0xffffffff,0x80000001,0x7490ef32])for(const p of [1,0x87fff102]){
        const input=Buffer.alloc(9),out=Buffer.alloc(4)
        input[0]=k;input.writeUInt32LE(p,1);input.writeUInt32LE(v,5)
        out.writeUInt32LE(ref(v,p)>>>0)
        inputs.push([input,0,out])
      }
    }
    check(text,inputs,methods.length===8)
  }
  const build=(expression,extra="")=>`
    object A(p){apply(v)=v+%p;}
    object B(p,s){apply(v)=${expression};}
    role Task=A|B;
    list jobs[3]:Task;
    main={ jobs[]->Task(A(42));jobs[]->Task(B(2,0));${extra}
           j=jobs[read]; print j.apply(0xffffffff);0; }`
  for(const [method,status,out] of [
    ["v+p",71,""],["v/s",70,""],
    ["v-%p",0,"4294967293\n"],["s",0,"0\n"],["v>>31",0,"1\n"]
  ])check(build(method),[[Buffer.of(0),0,"41\n"],[Buffer.of(1),status,out]])
  // Six ordinary helper calls can have any u32 selector. Values past
  // the last explicit tag must always reach the default arm.
  const arms=Array.from({length:6},(_,i)=>"v"+i+"(x)=x*%x+%"+(i+1)+";")
  const conditions=Array.from({length:5},(_,i)=>"k=="+i+"=>v"+i+"(x);")
  const six="buffer packet[4];"+arms.join("")+"choose(x,k)={"+conditions.join("")+
    "v5(x);}main={n=read into packet[0..4];print choose(91,packet[0:le32]);0;}"
  const probes=[0,1,2,3,4,5,6,7,8,32,255,0x7fffffff,0x80000000,0xfffffffe,0xffffffff]
  check(six,probes.map(k=>{
    const data=Buffer.alloc(4)
    data.writeUInt32LE(k)
    return [data,0,(91*91+1+Math.min(k,5))+"\n"]
  }),true)
  const image=Buffer.from(directCompile(six,"linux-arm64",{release:true}))
  assert(image.includes(Buffer.from("8228447a4030801a","hex")),"shared comparison for tags 2 and 3")
  // Object actions cannot perform I/O. The same call-and-return
  // shape is possible in a hand-written selector, where they can.
  const effect="one(x)=x+%1;two(x)={write 'B';x+%2;}"+
    "choose(x,k)={k==0=>one(x);two(x);}main={print choose(3,read);0;}"
  check(effect,[[Buffer.of(0),0,"4\n"],[Buffer.of(1),0,"B5\n"]])
  check(build("s","jobs.size->1;"),[[Buffer.of(0),0,"41\n"],[Buffer.of(1),71,""]])
  check(build("s","jobs.size->0;"),[[Buffer.of(0),71,""]])

  // Each run reads its tag selection, starting word and field payload
  // after compilation. Also use a nonzero high accumulator and a low
  // limb close enough to wrap on the very first iterations.
  let inline=0, runs=0
  const pair=`record Pair(hi,lo);`
  const add=`
    plus(a:Pair,h,l) = {
      carry={ a.lo+%l<l=>1;0; };
      Pair(a.hi+%h+%carry,a.lo+%l);
    }`
  const signature=bytes=>Array.from({length:bytes.length>>>2},(_,i)=>bytes.readUInt32LE(4*i))
    .findIndex((op,i,words)=>(op&0xffe0fc00)>>>0===0xf8607800 &&
      (words[i+1]&0xffffffe0)>>>0===0xd360fc00+32*(op&31) &&
      ((op&31)===(op>>>16&31) || (words[i+2]&0xffffffe0)>>>0===0x2a0003e0))
  function compareLoop(src,inputs,plan,reference){
    const ref=directCompile(src,"wasm32",{release:false})
    const cases=inputs.map(buf=>{
      let want
      try {want=execute(ref,buf)}
      catch(e){if(!(e instanceof WebAssembly.RuntimeError))throw e; want=[71,Buffer.alloc(0)]}
      if(reference)assert.deepEqual(want,reference(buf))
      return [buf,want]
    })
    for(const target of all.filter(t=>t.endsWith("arm64")))for(const release of [false,true]){
      const image=Buffer.from(directCompile(src,target,{release}))
      assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release})),target+" "+src)
      const pairAt=signature(image)
      const planned=pairAt>=0
      if(planned && src===stream(6)) {
        const payload=image.readUInt32LE(4*pairAt)&31
        const body=image.subarray(4*(pairAt+2),4*(pairAt+24))
        const words=Array.from({length:body.length>>>2},(_,i)=>body.readUInt32LE(4*i))
        assert.equal((words[0]&0xffe0fc1f)>>>0,0x1b007c02,target+" issue independent multiply first")
        assert(words.includes(0xf260001f+32*payload),target+" test packed tag")
      }
      if(plan!==undefined && target==="linux-arm64")assert.equal(planned,plan&&release,src)
      if(planned)inline++
      const run=machine(target,image)
      for(const [input,[status,out]] of cases){
        const actual=run(input,{chunk:3})
        assert.equal(actual.status,status,target+" "+input.toString("hex")+" "+src)
        assert.deepEqual(actual.stdout,out,target+" "+src)
        runs++
      }
    }
  }
  const seeds=[]
  for(const n of [0,1,7,31,255])for(const p of [0,1,0x80000000,0xffffffff,0xdec0ded1])
    for(const x of [0,5,0xfffffffe,0x91a34dd9]){
      const buf=Buffer.alloc(9)
      buf[0]=n;buf.writeUInt32LE(p,1);buf.writeUInt32LE(x,5)
      seeds.push(buf)
    }
  const stream=(n,method="",extra="",cap=8)=>{
    const tasks=Array.from({length:n},(_,i)=>"Task"+i)
    return `buffer data[9];${pair}
      ${tasks.map((t,i)=>"object "+t+"(p) {apply(a)="+(i===1&&method?method:formulas[i][0])+";}").join("\n")}
      role Work=${tasks.join("|")};
      list jobs[8]:Work;${add}
      sum(x,n)={
        v:=x; answer:=Pair(0x81fe1029,0xfffffffa);
        each i<n {
          job=jobs[((v>>16)^v^i)&7];
          y=job.apply(v);v->y;
          value=plus(answer,0,v&255);
          answer->value;
          ${extra}
        }
        print v;print answer.hi;print answer.lo;0;
      }
      main={
        count=read into data[0..9];
        p=data[1:le32];
        ${Array.from({length:8},(_,i)=>"jobs[]->Work("+tasks[i%n]+"(p+%"+i%n+"));").join("")}
        jobs.size->${cap};
        sum(data[5:le32],data[0]);
      }`
  }
  for(const width of [2,3,4,5,6,7,8]){
    compareLoop(stream(width),seeds,width<=6,buf=>{
      let x=buf.readUInt32LE(5),total=0x81fe1029fffffffan
      for(let i=0;i<buf[0];i++){
        const k=(((x>>>16)^x^i)&7)%width
        x=formulas[k][1](x,(buf.readUInt32LE(1)+k)>>>0)>>>0
        total+=BigInt(x&255)
      }
      return [0,Buffer.from([x,total>>32n,total&0xffffffffn].join("\n")+"\n")]
    })
  }
  compareLoop(stream(4,"","",0),seeds,true)
  compareLoop(stream(4,"","",3),seeds,true)
  compareLoop(stream(4,"a+p"),seeds,false)
  compareLoop(stream(4,"","write y;"),seeds,false)
  compareLoop(stream(4,"","jobs.size->0;"),seeds,false)
  compareLoop(stream(4,"","v->v^value.hi;"),seeds,undefined)
  // Checkpoint comparisons use the complete state and the phase of
  // the index. Exercise both halves of the sum through carry, borrow
  // and wrapping, also at a nonzero start and beyond a whole period.
  const loop=stream(2,"a^(p<<1)").replace("a +% p","a ^ p")
    .replace("buffer data[9]","buffer data[16]").replace("into data[0..9]","into data[0..16]")
    .replace("sum(x,n)","sum(x,n,start)").replace("each i<n","each i in start..n")
    .replace("sum(data[5:le32],data[0])","sum(data[4:le32],data[8:le32],data[12:le32])")
    .replace("p=data[1:le32]","p=data[0:le32]")
    .replace("plus(answer,0,v&255)","plus(answer,0x789abcde,v)")
  const wideInputs=[]
  for(const [a,b] of [[0,0],[0,31],[0,32],[0,63],[0,64],[0,65],[0,129],
      [32,4321],[33,4311],[120,99],[201,230],[250,4097],[0xffffff80,0xffffffff]]){
    for(const [p,x] of [[0,0],[1,0xfffffffc],[0x80012345,0x7ffedcba],[0xffffffff,7]]){
      const input=Buffer.alloc(16)
      const words=[p,x,b,a]
      words.forEach((v,i)=>input.writeUInt32LE(v,4*i))
      wideInputs.push(input)
    }
  }
  // MOV W0,#32, STP XZR,XZR, SUBS W0,W0,#1, B.NE
  const init=Buffer.from("00048052ff7fbfa900040071c1ffff54","hex")
  const extended=Buffer.from("00108052ff7fbfa900040071c1ffff54","hex") // 128 pairs
  let accelerated=0, fallbacks=0, compared=0
  function cycles(src,enabled,inputs=wideInputs,small=false,extend=0){
    const ref=directCompile(src,"wasm32",{release:false})
    const cases=inputs.map(input=>{
      try {return [input,...execute(ref,input)]}
      catch(e){if(!(e instanceof WebAssembly.RuntimeError))throw e;return [input,71,Buffer.alloc(0)]}
    })
    for(const target of all.filter(t=>t.endsWith("arm64"))){
      const image=Buffer.from(directCompile(src,target,{release:true}))
      assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release:true})),target+" "+src)
      assert.equal(image.includes(init),enabled&&!extend,target+" "+src)
      assert.equal(image.includes(extended),enabled&&!!extend,target+" "+src)
      if(extend)assert(image.includes(Buffer.from("ff032091","hex")),target+" missing 2 KiB restore")
      const compact=Buffer.from("007c1a53e40f208b","hex") // LSR #26, ADD UXTB #3
      assert.equal(image.includes(compact),enabled&&small)
      if(extend){
        // Xlo += UXT{B,H,W}(Wn), then take the carry at a checkpoint
        // or at a partial exit. Require this path in the actual body.
        const ops=Array.from({length:image.length>>>2},(_,i)=>image.readUInt32LE(4*i))
        assert(ops.some(w=>(w&0xffe0fc00)>>>0===extend && (w&31)===(w>>>5&31)),src)
      }
      const run=machine(target,image)
      for(const [input,status,out] of cases){
        const r=run(input)
        assert.equal(r.status,status,target+" "+input.toString("hex")+" "+src)
        assert.deepEqual(r.stdout,out,target+" "+src)
        ++compared
      }
      if(enabled)++accelerated
      else ++fallbacks
    }
  }
  const add32=loop.replace("answer:=Pair(0x81fe1029,0xfffffffa)","answer:=0xffffffe1")
    .replace("value=plus(answer,0x789abcde,v);","answer->answer+%(v&255);").replace("answer->value;","")
    .replace("print answer.hi;print answer.lo;","print answer;")
  const noSum=loop.replace("value=plus(answer,0x789abcde,v);","").replace("answer->value;","")
  cycles(loop,true)
  for(const term of ["v","v&255","v&65535","v&127"]){
    const zeroHigh=loop.replace("0x789abcde,v)","0,"+term+")")
    const kind=term==="v&255"?0x8b200000:term==="v&65535"?0x8b202000:0x8b204000
    cycles(zeroHigh,true,wideInputs,false,kind)
  }
  cycles(add32,true)
  const packedAdd=add32.replace("answer+%(v&255)","answer+%v")
  assert.notEqual(packedAdd,add32)
  cycles(packedAdd,true)
  cycles(packedAdd.replace("answer+%v","answer+%i"),false)
  cycles(packedAdd.replace("answer+%v","answer+%v+%1"),false)
  cycles(packedAdd.replace("answer+%v","answer+%v;answer->answer+%v"),false)
  cycles(packedAdd.replace("v^i","answer^v^i"),false)
  cycles(noSum,true,wideInputs,true)
  for(const op of ["-%","^","&","|"]){
    const compact=op==="&"||op==="|"
    for(const source of [packedAdd,add32])
      cycles(source.replace("answer+%","answer"+op),true,wideInputs,compact)
  }
  cycles(loop.replace("a ^ p","a +% p").replace("a^(p<<1)","a +% p"),true)
  cycles(loop.replace("((v>>16)^v^i)&7","((i&63)^v)&7"),true)
  cycles(loop.replace("0x789abcde,v)","0x789abcde,v&3)"),true)
  cycles(loop.replace("jobs.size->8","jobs.size->7"),true)
  for(const src of [
    loop.replace("v^i","v^(i>>7)"),
    loop.replace("v^i","v^answer.hi^i"),
    loop.replace("v^i","v^(i/13)"),
    loop.replace("0x789abcde,v)","0x789abcde,i)"),
    // The method scratch must never alias a pending store address.
    loop.replace("v->y;","v->y; data[i&3]->v;").replace("print v;","write from data[0..4];print v;"),
    loop.replace("v->y;","v->y; jobs.size->7;"),
    loop.replace("a ^ p","a+p"),
    loop.replace("a.lo+%l<l","a.lo+%l<=l"),
    loop.replace("a.hi+%h+%carry","a.hi+%a.hi+%carry"),
    loop.replace("answer->value;","answer->value; v->v^value.hi;"),
    loop.replace("v:=x;","other:=x;v:=x;").replace("v->y;","v->y^other;other->other+%y;")
  ])cycles(src,false,wideInputs.filter((_,i)=>i%4===1))
  // 2^32-1 iterations with a known input-dependent period. The step
  // budget rules out accidentally timing a scalar run. Compute both
  // limbs independently, including the product of the low-word delta.
  const huge=loop.replace("a^(p<<1)","a ^ p").replaceAll("Task1(p+%1)","Task1(p+%0)")
  let jumped=0
  for(const target of all.filter(t=>t.endsWith("arm64"))){
    const image=Buffer.from(directCompile(huge,target,{release:true}))
    assert.deepEqual(image,Buffer.from(seedCompile(huge,target,{release:true})))
    const run=machine(target,image)
    for(const start of [0,1,127,0x80000001,0xffff0001,0xfffffffe])
      for(const x of [0,0x80000001,0xffffffff])
        for(const p of [0,0xffff0000,0xffffffff]){
          const buf=Buffer.alloc(16)
          buf.writeUInt32LE(p)
          buf.writeUInt32LE(x,4)
          buf.writeUInt32LE(0xffffffff,8)
          buf.writeUInt32LE(start,12)
          const n=BigInt(0xffffffff-start),other=(x^p)>>>0
          const low=BigInt(x)*(n/2n)+BigInt(other)*((n+1n)/2n)
          const total=BigInt.asUintN(64,0x81fe1029fffffffan+n*0x789abcde00000000n+low)
          const r=run(buf,{maxSteps:50000,chunk:4})
          assert.equal(r.status,0,target)
          assert.deepEqual(r.stdout,Buffer.from([n&1n?other:x,total>>32n,total&0xffffffffn].join("\n")+"\n"))
          ++jumped
        }
  }
  // The high word wraps on the first checkpoint. The largest
  // supported phase accumulates 65536 full words before a carry.
  const delayed=huge.replace("0x789abcde,v)","0,v)")
    .replace("0x81fe1029,0xfffffffa","0xffffffff,0xfffffffa")
  for(const target of all.filter(t=>t.endsWith("arm64"))){
    for(const phase of [32,65536]){
      const text=phase===32?delayed:delayed.replace("v^i","v^(i&65535)")
      const image=Buffer.from(directCompile(text,target,{release:true}))
      assert.deepEqual(image,Buffer.from(seedCompile(text,target,{release:true})))
      assert(image.includes(extended))
      const run=machine(target,image)
      for(const start of phase===32?[0,31,0xffffff9f,0xfffffffe]:[0xfffdffff]){
        const buf=Buffer.alloc(16,255)
        buf.writeUInt32LE(0)
        buf.writeUInt32LE(start,12)
        const n=BigInt(0xffffffff-start)
        const total=BigInt.asUintN(64,0xfffffffffffffffAn+n*0xffffffffn)
        const r=run(buf,{maxSteps:7000000})
        assert.equal(r.status,0,target)
        assert.deepEqual(r.stdout,Buffer.from([0xffffffff,total>>32n,total&0xffffffffn].join("\n")+"\n"))
        ++jumped
      }
    }
  }
  // Use a 32-step cycle whose XOR is nonzero. Two-step cycles
  // alone miss the odd-repetition path when sampling every 32 steps.
  const periodic=packedAdd.replace("a ^ p","((a<<5)|(a>>1))&63")
    .replace("a^(p<<1)","(a*%p+%3)&127")
  const path=[11]
  for(let i=0;i<63;i++){
    const v=path[i]
    path.push((v^i)&1?(v*2+3)&127:((v<<5)|(v>>>1))&63)
  }
  const tail=path[63]
  assert.equal((tail^63)&1?(tail*2+3)&127:((tail<<5)|(tail>>>1))&63,path[32])
  assert.equal(path.slice(32).reduce((a,b)=>a^b),64)
  for(const op of ["+%","-%","^","&","|"]){
    const src=periodic.replace("answer+%","answer"+op)
    for(const target of all.filter(t=>t.endsWith("arm64"))){
      const image=Buffer.from(directCompile(src,target,{release:true}))
      assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release:true})))
      assert(image.includes(init),target+" "+src)
      const run=machine(target,image)
      for(const n of [511,512,513,0x7fffffff,0xffffffbf,0xffffffdf,0xffffffff]){
        const buf=Buffer.alloc(16)
        buf.writeUInt32LE(1);buf.writeUInt32LE(11,4);buf.writeUInt32LE(n,8)
        let sum=0xffffffe1n
        const fold=(v,reps)=>{
          const x=BigInt(v)
          if(op==="+%")sum+=x*BigInt(reps)
          if(op==="-%")sum-=x*BigInt(reps)
          if(op==="^"&&(reps&1))sum^=x
          if(op==="&"&&reps)sum&=x
          if(op==="|"&&reps)sum|=x
        }
        for(let i=1;i<32;i++)fold(path[i],1)
        for(let i=32;i<64;i++)fold(path[i],Math.floor((n-i)/32)+1)
        const r=run(buf,{maxSteps:75000,chunk:3})
        assert.equal(r.status,0,target+" "+op)
        assert.deepEqual(r.stdout,Buffer.from([path[32+n%32],BigInt.asUintN(32,sum)].join("\n")+"\n"),target+" "+op+n)
        ++jumped
      }
    }
  }
  // At each checkpoint there are 128 distinct possible states but
  // just 32 slots. Repeated evictions, a nonzero starting index and a
  // partial final period must give exactly the scalar sum. An odd
  // stride visits all 4096 residues once in every full period.
  const evict=huge.replaceAll("a ^ p","(a +% p)&4095")
  for(const target of all.filter(t=>t.endsWith("arm64"))){
    const image=Buffer.from(directCompile(evict,target,{release:true}))
    assert.deepEqual(image,Buffer.from(seedCompile(evict,target,{release:true})))
    assert(image.includes(init))
    const run=machine(target,image)
    for(const start of [0,95,0x7fff0000,0xff0000ff])for(const p of [1,127,32769]){
      const input=Buffer.alloc(16),x=0xf0de3985,limit=0xfffffffd
      input.writeUInt32LE(p)
      input.writeUInt32LE(x,4)
      input.writeUInt32LE(limit,8)
      input.writeUInt32LE(start,12)
      const n=limit-start
      let sum=BigInt(n>>>12)*4095n*2048n
      for(let i=1;i<=(n&4095);++i)sum+=BigInt((x+i*p)&4095)
      const expected=BigInt.asUintN(64,0x81fe1029fffffffan+BigInt(n)*0x789abcde00000000n+sum)
      const last=(x+p*(n&4095))&4095
      const r=run(input,{maxSteps:10_000_000})
      assert.equal(r.status,0,target)
      assert.deepEqual(r.stdout,Buffer.from([last,expected>>32n,expected&0xffffffffn].join("\n")+"\n"))
      ++jumped
    }
  }
  console.log("ok ",jumped,"wide ranges,",compared,"cycle comparisons,",accelerated,"checkpoint plans,",fallbacks,"fallbacks")
  // Both halves of a record can contain all ones. The list's header
  // may be misaligned. The first byte controls the iteration count.
  const pairs=`buffer pad[3];buffer result[16];list items[4]:Pair;`
  const fields=`${pair}${pairs}${add} main={
    got=read into result[0..9];
    x=result[1:le32]; y=result[5:le32];
    items[]->Pair(x,y);items[]->Pair(y,x);items[]->Pair(y,y);items[]->Pair(x,x);
    n=result[0];
    each j<n { a=items[j];result[j]->a.lo;result[j+%4]->a.hi;
      result[j+%8]->a.lo>>24;result[j+%12]->a.hi>>24; }
    write from result[0..16];0;}`
  compareLoop(fields,seeds.concat([2,3,4,5].map(n=>Buffer.of(n,1,0,0,255,255,255,255,255))),true)
  console.log("ok ",runs,"list and role loop executions,",inline,"indexed record plans")
  console.log("ok ",trials,"dynamic role calls, list bounds and inactive traps,",selected,"predicated choices")
}
