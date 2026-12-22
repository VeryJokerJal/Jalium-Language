// Compare to direct enumeration for small ranges and the position of
// the first matching value for ranges covering the entire u32 domain.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

const max=0xffffffff
const params="a,b,k,r,s0,q"
const tests=[
  // predicate, local update, use a zero-based range
  ["i%k==r","+1"],
  ["i%k!=r","-%9"],
  ["i%k==r","+%q",true],
  ["i%k!=r","-q",true],
  ["i%k==r","-1"],
  ["i%k==r","+q"],
  ["i%k!=r","-q"],
  ["hit(i,k,r)","+%1"],
  ["off(i,k)","-%2",true],
  ["skip(i)","+%3"],
  ["i%7==2","+%13"],
  ["(i & 31)==r","+q",true],
  ["i%16!=22","-5"],
  ["i%k==a","+%r"],
  ["i%11==r","+%1",true],
  ["select(i,r,k)","-5"]
]
const helpers=`
hit(n,k,r)=n%k==r;
off(x,d)=x%d!=3;
skip(z)=z%128!=3;
select(x,r,k)=x%k==r;
`
function example(rows) {
  return `buffer bytes[24]; ${helpers}
  ${rows.map(([test,op,zero],i)=>`
    f${i}(${params})?={
      s:=s0;
      each i ${zero?"< b":"in a..b"} { when ${test} {s->s${op};} }
      write 46;
      s;
    }`).join("\n")}
  main={
    got=read into bytes[0..24];
    ${params.split(",").map((v,i)=>`${v}=bytes[${i*4}:le32];`).join("")}
    ${rows.map((_,i)=>`v${i}=f${i}(${params}) catch err=>err; print v${i};`).join("")}
    0;
  }`
}

function reference([a,b,k,r,s0,q],rows) {
  return rows.map(([test,op,zero])=>{
    const m=test==="skip(i)"?128:test==="(i & 31)==r"?32:Number(test.match(/%(\d+)/)?.[1]??k)
    const key=test==="skip(i)"||test==="off(i,k)"?3:test.endsWith("==a")?a:
      Number(test.match(/=(\d+)/)?.[1]??r)
    const start=zero?0:a, span=Math.max(b-start,0)
    const offset=(key+m-start%m)%m
    let count=key>=m||offset>=span?0:1+Math.floor((span-offset-1)/m)
    if(span<=300) {
      let direct=0
      for(let i=start;i<b;++i)direct+=Number(i%m===key)
      assert.equal(count,direct)
    }
    if(test.includes("!=")||test==="skip(i)"||test==="off(i,k)")count=span-count
    const amount=op.endsWith("q")?q:op.endsWith("r")?r:Number(op.match(/\d+/)[0])
    const value=BigInt(s0)+BigInt(count)*BigInt(amount)*(op[0]==="+"?1n:-1n)
    if(!op.includes("%")&&(value<0n||value>max))return "75\n"
    return "."+BigInt.asUintN(32,value)+"\n"
  }).join("")
}
function pack(args) {
  const data=Buffer.alloc(args.length*4)
  args.forEach((v,i)=>data.writeUInt32LE(v,i*4))
  return data
}

export function verifyResidues({all,compile,seedCompile,execute}) {
  const small=[],wide=[]
  let state=0x13be0a7d
  const random=()=>state=(Math.imul(state,1664525)+1013904223)>>>0
  for(const k of [1,2,3,7,16,31,255,256,65535,65536,0x80000000,max]){
    for(const r of [0,1,k-1,k,max]){
      small.push([random()%130,random()%280,k,r,random(),random()])
      wide.push([0,max,k,r,0,1],[max-3,max,k,r,max-1,3],
        [random(),random(),k,r,random(),random()])
    }
  }
  let checked=0
  for(const release of [true,false])for(const target of all) {
    const src=example(tests)
    const image=Buffer.from(compile(src,target,{release}))
    assert(image.equals(seedCompile(src,target,{release})),target+" residue seed")
    const run=target==="wasm32"?null:machine(target,image)
    for(const args of (release?[...small,...wide]:small)) {
      const data=pack(args),expected=reference(args,tests)
      const actual=run?run(data,{chunk:5,maxSteps:release?9500:500000}):null
      const [status,out]=actual?[actual.status,actual.stdout]:execute(image,data)
      assert.equal(status,0,target+" residue exit "+args)
      assert.equal(out.toString(),expected,target+" residue result "+args)
      checked+=tests.length
    }
  }

  // Empty ranges do not evaluate a divisor. Traps preserve earlier
  // output and distinguish a zero divisor from an unchecked overflow.
  const programs=[
    "main={a=read;b=read;k=read;s:=0;write 65;each i in a..b {when i%k==4{s->s+%1;}}print s;0;}",
    "main={a=read;b=read;k=read;s:=0;write 65;each i<b {when i%k!=4{s->s+1;}}print s;0;}",
    "main={a=read;b=read;k=read;s:=4294967295;write 65;each i in a..b {when i%k==0{s->s+1;}}print s;0;}"
  ]
  let rejected=0,compared=0
  const controls=[
    // Locals used on both sides of the aggregate and non-residue masks.
    "s:=read;each i<read {when i%3==s{s->s+%1;}}print s;",
    "s:=read;each i<read {when i%s==0{s->s+%1;}}print s;",
    "s:=read;each i<read {when i%2==0{s->s+%i;}}print s;",
    "s:=read;each i<read {when i%3!=1{s->s+%s;}}print s;",
    "s:=read;each i<read {when (i & 10)==8{s->s+%3;}}print s;",
    "s:=read;each i<read {when (i & 0xffffffff)==1{s->s+%3;}}print s;",
    "s:=read;each i<read {when observed(i){s->s+%1;}}print s;",
    "s:=read;each i<read {when hit(i,read+1,1){s->s+%1;}}print s;",
    "s:=read;each i<read {when i%5==1{write i;s->s+%1;}}print s;",
    // Direct lower and upper bound effects must run exactly once, in order.
    "s:=read;each i in bound(read)..bound(read) {when hit(i,7,3){s->s+1;}}print s;",
    "s:=read;each i<read {each j in i..70 {when j%3==1 {s->s+%1;}}}print s;"
  ]
  const fallback=helpers+`observed(n)={write n;n%4==1;}bound(n)={write n;n;}
    main={${controls.map(x=>`when true {${x}}`).join("")}write read;0;}`
  for(const [id,src] of [...programs,fallback].entries())for(const target of all){
    const image=Buffer.from(compile(src,target,{release:true}))
    assert(image.equals(seedCompile(src,target,{release:true})))
    const run=target==="wasm32"?null:machine(target,image)
    const ordinary=compile(src,"wasm32")
    const samples=id===programs.length?[1,3,5,7,37,85].map(n=>Buffer.alloc(180,n)):
      [[0,0,0],[3,2,0],[0,2,0],[2,9,3],[1,2,3],[0,255,7]].map(a=>Buffer.from(a))
    for(const data of samples) {
      let expected
      try{expected=execute(ordinary,data)}
      catch(error){assert(error instanceof WebAssembly.RuntimeError)}
      if(expected) {
        const res=run?run(data):null
        assert.deepEqual(res?[res.status,res.stdout]:execute(image,data),expected,target+" control "+id)
        ++compared
      } else {
        assert(id<programs.length)
        if(run){
          const res=run(data)
          assert.equal(res.status,data[2]===0?70:71)
          assert.deepEqual(res.stdout,Buffer.of(65))
        }else assert.throws(()=>execute(image,data),WebAssembly.RuntimeError)
        ++rejected
      }
    }
  }
  const errors=`record Result(one,two);
    pair(a,b,k,h)?={
      s:=0;
      each i in a..b {when i%k==0 {s->s+1;}}
      each i in a..b {when i%h==1 {s->s+2;}}
      Result(s,s+1);
    }
    log(v)={write v;0;}
    cleanup(a,b,k)?={
      defer log(78);
      s:=0;
      each i in a..b {when i%k!=1{s->s+1;}}
      s;
    }
    main={a=read;b=read;k=read;h=read;
      p=pair(a,b,k,h) catch e=>Result(e,0);
      print p.one;print p.two;
      print cleanup(a,b,k) catch e=>e;
      0;}`
  const control=compile(errors,"wasm32")
  for(const target of all){
    const image=Buffer.from(compile(errors,target,{release:true}))
    assert(image.equals(seedCompile(errors,target,{release:true})),target+" error chain")
    const run=target==="wasm32"?null:machine(target,image)
    for(const field of [[0,0],[1,0],[0,7],[1,9],[2,3],[255,255]]){
      for(const interval of [[0,0],[5,2],[0,1],[1,129],[13,255]]) {
        const data=Buffer.from(interval.concat(field))
        const expect=execute(control,data)
        const result=run?run(data):null
        assert.deepEqual(result?[result.status,result.stdout]:execute(image,data),expect,target+" error chain "+data.toString("hex"))
        ++compared
      }
    }
  }
  console.log("ok ",checked,"residue sums,",compared,"controls and",rejected,"ordered traps")
}
