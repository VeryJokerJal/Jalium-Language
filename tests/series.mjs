// Closed forms are compared to an independent wide-integer definition.
// The ordinary development loop and seed compiler are checked as well.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

const u = v => Number(BigInt.asUintN(32,v))
const triangle = n => n*(n-1n)/2n
const xorRange = n => [0n,n-1n,1n,n][Number(n%4n)]

const rules = [
  ["s +% i", (a,n)=>a+triangle(n)],
  ["s -% i", (a,n)=>a-triangle(n)],
  ["s ^ i", (a,n)=>a^xorRange(n)],
  ["s +% i *% 7", (a,n)=>a+7n*triangle(n)],
  ["s -% i *% a", (a,n)=>a-a*triangle(n)],
  ["s +% a", (a,n)=>a+a*n],
  ["s -% a", (a,n)=>a-a*n],
  ["s ^ a", (a,n)=>n%2n?0n:a],
  ["s +% 1", (a,n)=>a+n],
  ["s -% 4095", (a,n)=>a-4095n*n],
  ["s +% i +% 19", (a,n)=>a+triangle(n)+19n*n],
  ["s -% i -% 29", (a,n)=>a-triangle(n)-29n*n]
]
const words = [0,1,2,3,4,5,11,32,127,513,65535,65536,65537,0x10001ff,0x7fffffff,0x80000000,0xfffffffe,0xffffffff]
const code = lines=>`buffer data[8];
  ${lines.map(([expr],i)=>`update${i}(n,a)={ s:=a; each i<n { s -> ${expr}; } s; }`).join("\n")}
  main={
    received=read into data[0..8];
    n=data[0:le32];
    a=data[4:le32];
    ${lines.map((_,i)=>`print update${i}(n,a);`).join("\n")}
    0;
  }`
function test({all,compile,seedCompile,execute},cases,inputs,closed) {
  const src=code(cases)
  for(const target of all) {
    for(const release of [false,true]) {
      const image=Buffer.from(compile(src,target,{release}))
      assert(image.equals(Buffer.from(seedCompile(src,target,{release}))),"series seed mismatch "+target)
      const run=target==="wasm32"?null:machine(target,image)
      for(const n of inputs) {
        if(!release&&n>513)continue
        const a=(n^0xf825d6d2)>>>0
        const expected=cases.map(([,fn])=>u(fn(BigInt(a),BigInt(n)))+"\n").join("")
        const data=Buffer.alloc(8)
        data.writeUInt32LE(n)
        data.writeUInt32LE(a,4)
        if(run) {
          const result=run(data,{chunk:3,maxSteps:2_000_000})
          assert.equal(result.status,0)
          assert.equal(result.stdout.toString(),expected,target+" "+n)
          if(closed&&release)assert(result.steps<12000,"loop not eliminated on "+target)
        } else {
          const [status,out]=execute(image,data)
          assert.equal(status,0)
          assert.equal(out.toString(),expected,target+" "+n)
        }
      }
    }
  }
}
export function verifySeries(suite) {
  test(suite,rules,words,true)
  bitRanges(suite)
  bitRangeDependencies(suite)
  // Mix a square sum with state-dependent and joined updates. Compare
  // each with the ordinary loop regardless of whether it was folded.
  const other=[
    ["s +% i *% i", (s,i)=>s+i*i],
    ["s +% i *% s", (s,i)=>s+i*s],
    ["s *% i +% 1", (s,i)=>s*i+1n],
    ["s ^ i +% 1", (s,i)=>s^(i+1n)],
    ["s +% s", s=>s+s],
    ["s ^ i; when i > 3 { s -> s -% i; } s -> s +% 1", (s,i)=>(s^i)-(i>3n?i:0n)+1n]
  ].map(([expr,run])=>[expr,(a,n)=>{
    for(let i=0n;i<n;i++)a=BigInt.asUintN(32,run(a,i))
    return a
  }])
  test(suite,other,[0,1,3,7,63,131],false)
  checkedLoops(suite)
  checkedLeaves(suite)
  polynomialLoops(suite)
  localProducts(suite)
  affineLoops(suite)
  registerLoops(suite)
  console.log("ok  u32 series, parity, scaled reductions and dependent-loop fallbacks on seven targets")
}

// A surrounding I/O operation forces the caller off the scalar ABI. The
// inner loop should still carry state and the index in registers.
function registerLoops({all,compile,seedCompile,execute}) {
  const expressions=[
    ["(v ^ i) +% 11", (v,i)=>(v^i)+11],
    ["v *% 7 +% i", (v,i)=>Math.imul(v,7)+i],
    ["v *% 7 +% a", (v,i,a)=>Math.imul(v,7)+a],
    ["v *% i +% a", (v,i,a)=>Math.imul(v,i)+a],
    ["v *% i +% 5000", (v,i)=>Math.imul(v,i)+5000],
    ["(v ^ i) *% 73", (v,i)=>Math.imul(v^i,73)],
    ["v << i", (v,i)=>v<<i],
    ["v >> i", (v,i)=>v>>>i],
    ["v & i", (v,i)=>v&i],
    ["v | i", (v,i)=>v|i],
    ["(v ^ a) -% 11",(v,i,a)=>(v^a)-11],
    ["v ^ i; v -> v ^ a",(v,i,a)=>v^i^a],
    ["(v *% 7) -% 8191",v=>Math.imul(v,7)-8191]
  ]
  const fallbacks=[
    ["v +% i *% v",(v,i)=>v+Math.imul(i,v)],
    ["(v ^ i) +% v",(v,i)=>(v^i)+v],
    ["(v << a) ^ i",(v,i,a)=>(v<<a)^i],
    ["v ^ i; when i > 30 { v -> v -% a; } v -> v +% 2",(v,i,a)=>(v^i)-(i>30?a:0)+2],
    ["v +% 4097; v -> (v | 42) ^ i",(v,i)=>((v+4097)|42)^i]
  ]
  const targets=all
  for(const row of [...expressions,...fallbacks]) {
    const [expr,update]=row
    const text=`buffer data[4];
      main = {
        a = read;
        v := 0xd2f02aff;
        each i < read { v -> ${expr}; }
        data[0:le32] -> v;
        write from data[0..4];
        0;
      }`
    for(const target of targets) {
      const release={release:true}
      const image=Buffer.from(compile(text,target,release))
      assert(image.equals(Buffer.from(seedCompile(text,target,release))),"different lowering for "+expr)
      const run=target==="wasm32"?null:machine(target,image)
      const counts=[]
      for(const n of [0,1,2,32,255]) {
        const a=67,data=Buffer.of(a,n)
        let v=0xd2f02aff
        for(let i=0;i<n;i++)v=update(v,i,a)>>>0
        const result=run?run(data,{chunk:2,profile:true}):null
        const [status,out]=result?[result.status,result.stdout]:execute(image,data)
        assert.equal(status,0)
        assert.equal(out.length,4)
        assert.equal(out.readUInt32LE(),v,target+" "+expr+" for "+n)
        if(result)counts.push(result.profile.stackLoad+result.profile.stackStore)
      }
      if(run&&expressions.includes(row)){
        assert.equal(counts[1],counts.at(-1),target+" spilled "+expr)
      }
    }
  }
}

// For a>1 an independent geometric sum uses the modulus (a-1)*2^32
// before division. Keep the high bits until after this exact division.
function affineValue(value,count,mul,bias) {
  const x=BigInt(value),a=BigInt(mul),b=BigInt(bias),n=BigInt(count)
  if(n===0n)return value
  if(a===0n)return u(b)
  if(a===1n)return u(x+n*b)
  const modulus=(a-1n)<<32n
  let power=1n
  for(const bit of n.toString(2)) {
    power=power*power%modulus
    if(bit==="1")power=power*a%modulus
  }
  return u(x*power+b*((power-1n+modulus)/(a-1n)))
}

function affineLoops({all,compile,seedCompile,execute}) {
  const rules=[
    ["v *% a +% b"],["a *% v -% b",null,null,-1],
    ["v *% 7 +% b",7],["v *% a -% 4095",null,4095,-1],
    ["v *% 17 +% 23",17,23],["v *% 7 -% 13",7,13,-1],
    ["v *% 4294967295 +% 2147483648",0xffffffff,0x80000000],
    ["v *% a",null,0],["v *% 6",6,0],["v *% 0",0,0],["v *% 1",1,0],
    ["v *% 2 +% 3",2,3],["(v << 33) -% 21",2,21,-1],["(v << 31) +% b",0x80000000],
    ["v *% 65537 +% 1",65537,1],["v *% 2 -% b",2,null,-1],
    ["v *% 3 +% 4",3,4,1,"0"],["v *% 31 -% b",31,null,-1,"1"],
    ["v *% 123 +% 56",123,56,1,"4294967295"],
    ["v *% 12 +% b",12,null,1,"0x80000000"],
    ["v *% 0xffffffff -% 1",0xffffffff,1,-1,"0xfffffffe"],
    ["v *% a +% b",null,null,1,"0xffffffff"]
  ]
  const src=`buffer data[16];
    ${rules.map(([expr,,,,limit="n"],i)=>
      `f${i}(n,a,b,x)={v:=x;each i<${limit} {v->${expr};} v;}`).join("\n")}
    main={
      read into data[0..16]!=16=>65;
      n=data[0:le32];a=data[4:le32];b=data[8:le32];x=data[12:le32];
      ${rules.map((_,i)=>`print f${i}(n,a,b,x);`).join("\n")}0;
    }`
  const cases=[]
  for(const [j,n] of words.entries())for(const a of [0,1,2,7,4096,0x80000000,0xfffffffe,0xffffffff]) {
    const x=(0x9ab635d2^n)>>>0,b=words[(j+a)%words.length]
    const data=Buffer.alloc(16)
    for(const [k,v] of [n,a,b,x].entries())data.writeUInt32LE(v,k*4)
    const expected=rules.map(([,factor,bias,sign=1,limit])=>{
      const count=Number(limit??n),mul=factor??a,step=sign*(bias??b)
      const answer=affineValue(x,count,mul,step)
      if(count<1024){
        let v=x
        for(let i=0;i<count;i++)v=(Math.imul(v,mul)+step)>>>0
        assert.equal(answer,v)
      }
      return answer+"\n"
    }).join("")
    cases.push({data,expected,n,a})
  }
  const options={release:true}
  for(const target of all) {
    const image=Buffer.from(compile(src,target,options))
    assert(image.equals(Buffer.from(seedCompile(src,target,options))),target+" affine bootstrap")
    const run=target==="wasm32"?null:machine(target,image)
    for(const {data,expected,n,a} of cases) {
      const result=run?run(data,{maxSteps:120000}):null
      const [status,out]=result?[result.status,result.stdout]:execute(image,data)
      assert.equal(status,0)
      assert.equal(out.toString(),expected,target+" n="+n+" a="+a)
    }
  }
  // A dynamic bound can have an observable evaluation. A conditional
  // with a literal last arm is not a constant. The body must not run
  // when that bound is zero. Check the following read as well.
  const side=`f(n)={print n;n==0=>0;1000;}
     main={v:=read;each i<f(read) {v->v*%31+%5;} print v; print read; 0;}`
  const conditional=`main={v:=read;n={read==0=>0;1000;};each i<n {v->v*%31+%5;} print v;print read;0;}`
  const guards=`apply(n,a,b,x)?={v:=x;each i<n {v->v*a+%b;}v;}
    plus(n,a,b,x)?={v:=x;each i<n {v->v*%a+b;}v;}
    main={n=read;x=0xfffffffe;
      p=apply(n,2,7,x) catch e=>e; print p;
      q=plus(n,1,2,x) catch e=>e; print q;0;}`
  const state=`main={s:=read;each i<read {s->s*%s+%5;}
    each i<read {s->s*%3+%s;} each i<read {s->s*%i-%3;} print s;0;}`
  const nested=`main={s:=read;each i<7 {each j<16 {s->s*%3+%i;}}print s;0;}`
  for(const text of [side,conditional,guards,state,nested])for(const target of all) {
    const image=Buffer.from(compile(text,target,options))
    assert(image.equals(Buffer.from(seedCompile(text,target,options))),target+" fallback "+text)
    const run=target==="wasm32"?null:machine(target,image)
    const original=compile(text,"wasm32")
    for(const n of [0,1,3,29,255]) {
      const data=Buffer.of(n,n,241,73)
      const expected=execute(original,data)
      const actual=run?run(data,{maxSteps:120000}):null
      assert.deepEqual(actual?[actual.status,actual.stdout]:execute(image,data),expected,target+" "+text+" "+n)
    }
  }
  // The last local slot is valid for an index. An extra scratch
  // word for a bias must not push a valid program over the limit.
  for(const count of [123,124]) {
    const locals=Array.from({length:count},(_,i)=>"a"+i+"=read;").join("")
    const src=`main={${locals} v:=read; each i<a0 {v->v*%a${count-1}+%a1;} print v;print a0;print a1;0;}`
    const input=Buffer.from(Array.from({length:count+1},(_,i)=>i*57+3))
    const expected=execute(compile(src,"wasm32"),input)
    for(const target of all) {
      const image=Buffer.from(compile(src,target,options))
      assert(image.equals(Buffer.from(seedCompile(src,target,options))),target+" high index")
      const run=target==="wasm32"?null:machine(target,image)
      const result=run?run(input,{maxSteps:120000}):null
      assert.deepEqual(result?[result.status,result.stdout]:execute(image,input),expected)
    }
  }
  console.log("ok ",cases.length*rules.length*all.length,"affine loop answers, effect and overflow checks")
}

// Check the exact result and the failure path independently. A successful
// call writes a dot, including when its value is the error code itself.
function checkedLoops({all,compile,seedCompile,execute}) {
  const terms=[
    ["s + a", (n,a)=>n*a], ["a + s", (n,a)=>n*a],
    ["s - a", (n,a)=>-n*a], ["s + 1", n=>n], ["s - 4095", n=>-4095n*n],
    ["s + i", triangle], ["i + s", triangle], ["s - i", n=>-triangle(n)],
    ["s + i * a", (n,a)=>triangle(n)*a], ["s - a * i", (n,a)=>-triangle(n)*a],
    ["s + i * 42", n=>triangle(n)*42n], ["s - i * 65537", n=>-triangle(n)*65537n],
    ["s + i + 1", n=>triangle(n)+n], ["s - i - a", (n,a)=>-triangle(n)-n*a],
    ["s - (i + 1)", n=>-triangle(n)-n], ["s + (i + a)", (n,a)=>triangle(n)+n*a]
  ]
  const src=`buffer data[12];
    ${terms.map(([expr],j)=>`f${j}(n,a,x)?={s:=x;each i<n {s->${expr};}write 46;s;}`).join("\n")}
    main={
      read into data[0..12]!=12=>65;
      n=data[0:le32];a=data[4:le32];x=data[8:le32];
      ${terms.map((_,j)=>`v${j}=f${j}(n,a,x) catch e=>e;print v${j};`).join("\n")}0;
    }`
  const inputs=[]
  for(const n of [...words,92681,92682,92683])for(const a of [0,1,2,7,65536,0x80000000,0xffffffff]){
    for(const x of [0,75,0xfffffffe,0xffffffff]) {
      const data=Buffer.alloc(12)
      for(const [i,v] of [n,a,x].entries())data.writeUInt32LE(v,i*4)
      const expected=terms.map(([,value])=>{
        const sum=BigInt(x)+value(BigInt(n),BigInt(a))
        return sum<0n||sum>0xffffffffn?"75\n":"."+sum+"\n"
      }).join("")
      inputs.push({data,expected,n,a,x})
    }
  }
  const opts={release:true}
  const dev=compile(src,"wasm32")
  for(const target of all) {
    const image=Buffer.from(compile(src,target,opts))
    assert(image.equals(Buffer.from(seedCompile(src,target,opts))),"checked sums seed mismatch "+target)
    const run=target==="wasm32"?null:machine(target,image)
    for(const {data,expected,n,a,x} of inputs) {
      const result=run?run(data,{maxSteps:16000}):null
      const [status,out]=result?[result.status,result.stdout]:execute(image,data)
      assert.equal(status,0)
      assert.equal(out.toString(),expected,target+" n="+n+" a="+a+" x="+x)
      if(!run&&n<=513)assert.deepEqual(execute(dev,data),[status,out])
    }
  }
  // A literal count must keep run-time failure behavior even if the
  // product is known to overflow. Include the exact u32 triangle limit.
  const fixed=[
    [0, "s + 4294967295", 0n], [1, "s - i * a", 0n], [2, "s + 2147483648", 4294967296n],
    [16, "s + i + 3", 168n], [65536, "s - 65536", -4294967296n],
    [92682, "s + i", triangle(92682n)], [92683, "s - i", -triangle(92683n)],
    [4294967295, "s + 1", 4294967295n],
    [37, "s + i * a", a=>triangle(37n)*a], [37, "s - i - a", a=>-triangle(37n)-37n*a],
    [4294967295,"s + a", a=>4294967295n*a], [4294967295,"s + a * i", a=>triangle(4294967295n)*a]
  ]
  const literal=`buffer data[8];
    ${fixed.map(([n,expr],i)=>`f${i}(x,a)?={s:=x;each i<${n} {s->${expr};}write 46;s;}`).join("\n")}
    main={read into data[0..8]!=8=>65;x=data[0:le32];a=data[4:le32];
      ${fixed.map((_,i)=>`v${i}=f${i}(x,a) catch e=>e;print v${i};`).join("\n")}0;}`
  for(const target of all) {
    const image=Buffer.from(compile(literal,target,opts))
    assert(image.equals(Buffer.from(seedCompile(literal,target,opts))),target+" fixed checked")
    const run=target==="wasm32"?null:machine(target,image)
    for(const x of [0,1,0x7fffffff,0xfffffffe,0xffffffff])for(const a of [0,1,2,0x80000000,0xffffffff]) {
      const data=Buffer.alloc(8)
      data.writeUInt32LE(x);data.writeUInt32LE(a,4)
      const expected=fixed.map(([,,delta])=>{
        const v=BigInt(x)+(typeof delta==="function"?delta(BigInt(a)):delta)
        return v<0n||v>0xffffffffn?"75\n":"."+v+"\n"
      }).join("")
      const result=run?run(data,{maxSteps:16000}):null
      const [status,out]=result?[result.status,result.stdout]:execute(image,data)
      assert.equal(status,0)
      assert.equal(out.toString(),expected,target+" literal count "+x+" "+a)
    }
  }
  // Without a fallible frame an overflow traps and the next write must
  // not execute. Exercise both overflow in the term and in the sum.
  for(const expr of ["s + 1","s - i","s + i * 0xffffffff","s - u32.popcount(i)","s - u32.clz(i^0x40000000)"]) {
    const source=`main={s:=${expr==="s + 1"?"0xfffffffe":"0"};n=read;each i<n {s->${expr};}write 33;0;}`
    for(const target of all) {
      const image=Buffer.from(compile(source,target,opts))
      assert(image.equals(Buffer.from(seedCompile(source,target,opts))))
      for(const n of [0,1,2,3,255]) {
        const data=Buffer.of(n)
        const trap=n>=(expr==="s + i * 0xffffffff"?3:expr.includes("clz")?1:2)
        if(target==="wasm32"&&trap)assert.throws(()=>execute(image,data),WebAssembly.RuntimeError)
        else {
          const result=target==="wasm32"?null:machine(target,image)(data)
          assert.deepEqual(result?[result.status,result.stdout]:execute(image,data),
            trap?[71,Buffer.alloc(0)]:[0,Buffer.of(33)],target+" "+expr+" "+n)
        }
      }
    }
  }
  // A sign change, self-reference, zero-iteration effect or cleanup
  // cannot be folded as if it were a monotone sum.
  const fallback=[
    "s + s", "a - s", "s - (i - a)", "s - i + a", "s + i - a",
    "s + i *% a", "s + i * s", "s + i * i", "s + a; write i",
    "s + a; when i == 3 {s -> s - 2;}", "s + i; s -> s - i"
  ]
  for(const deferred of [false,true]) {
    const expressions=deferred?["s + a","s - i","s + i * a"]:fallback
    const src=`log(x)={write x;0;}
      ${expressions.map((term,i)=>`g${i}(n,x,a)?={s:=x;${deferred?"defer log(n);":""}
        each i<n {s->${term.endsWith("}")?term:term+";"}}write 46;s;}`).join("\n")}
      main={n=read;a=read;x=0xffffffff-%read;
        ${expressions.map((_,i)=>`v${i}=g${i}(n,x,a) catch e=>e;print v${i};`).join("\n")}
        write read;0;}`
    const original=compile(src,"wasm32")
    for(const target of all) {
      const image=Buffer.from(compile(src,target,opts))
      assert(image.equals(Buffer.from(seedCompile(src,target,opts))),target+" checked fallback")
      const run=target==="wasm32"?null:machine(target,image)
      for(const n of [0,1,2,6,31,255])for(const a of [0,1,41,255]) {
        const data=Buffer.of(n,a,17,2,0,3,11,35)
        const expected=execute(original,data)
        const result=run?run(data,{maxSteps:170000}):null
        assert.deepEqual(result?[result.status,result.stdout]:execute(image,data),expected)
      }
    }
  }
  console.log("ok ",(terms.length*inputs.length+fixed.length*25)*all.length,"checked sum answers and unhandled overflow traps")
}

// Sum of i^2, a*i and b with arbitrary runtime coefficients. Use
// exact division here, and the unoptimized development loop for the
// smaller counts. A dot distinguishes success with result 75 from failure.
function polynomialLoops({all,compile,seedCompile,execute}) {
  const forms=[
    ["s + i * i", (q,t,n)=>q],
    ["i * i + s", (q,t,n)=>q],
    ["s - i * i", (q,t,n)=>-q],
    ["s + (i * a + b)", (q,t,n,a,b)=>t*a+n*b],
    ["s + a * i + b", (q,t,n,a,b)=>t*a+n*b],
    ["a * i + b + s", (q,t,n,a,b)=>t*a+n*b],
    ["s + 3 + a * i", (q,t,n,a)=>3n*n+t*a],
    ["s - i * a - b", (q,t,n,a,b)=>-t*a-n*b],
    ["s - (b + a * i)", (q,t,n,a,b)=>-t*a-n*b],
    ["s + i * i + i * a + b", (q,t,n,a,b)=>q+t*a+n*b],
    ["s - (a * i + b + i * i)", (q,t,n,a,b)=>-t*a-n*b-q],
    ["s +% i *% i", q=>q],
    ["s -% i *% i -% b", (q,t,n,a,b)=>-q-n*b],
    ["s +% a *% i -% b", (q,t,n,a,b)=>t*a-n*b],
    ["s -% (i *% a -% b)", (q,t,n,a,b)=>-t*a+n*b],
    ["s +% i *% 16", (q,t)=>16n*t],
    ["s +% i *% 0x80000000 +% 4097", (q,t,n)=>0x80000000n*t+4097n*n],
    ["s +% i *% i +% a *% i +% b", (q,t,n,a,b)=>q+t*a+n*b],
    ["s -% (i *% i -% a *% i +% b)", (q,t,n,a,b)=>-q+t*a-n*b],
    ["s +% i +% b", (q,t,n,a,b)=>t+n*b]
  ]
  const source=`buffer data[16];
    ${forms.map(([expr],i)=>`f${i}(n,x,a,b)?={s:=x;each i<n {s->${expr};}write 46;s;}`).join("\n")}
    main={read into data[0..16]!=16=>65;
      n=data[0:le32];x=data[4:le32];a=data[8:le32];b=data[12:le32];
      ${forms.map((_,i)=>`v${i}=f${i}(n,x,a,b) catch e=>e;print v${i};`).join("\n")}0;}`
  const dev=compile(source,"wasm32")
  const inputs=[]
  for(const n of [...words,2343,2344,2345,92682,92683]) {
    const count=BigInt(n),t=triangle(count),q=t*(2n*count-1n)/3n
    const room=Number(0xffffffffn-q)
    const seeds=new Set([0,75,0xfffffffe,0xffffffff])
    if(room>=0)for(const x of [room,(room+1)>>>0,Number(q),(Number(q)-1)>>>0])seeds.add(x)
    for(const x of seeds)for(const [a,b] of [[0,0],[1,0],[0,1],[7,3],[0xffff,65537],
        [0xfffffffe,2],[0xffffffff,0xffffffff]]) {
      const data=Buffer.alloc(16)
      for(const [i,value] of [n,x,a,b].entries())data.writeUInt32LE(value,i*4)
      const answer=forms.map(([expr,fn])=>{
        const v=BigInt(x)+fn(q,t,count,BigInt(a),BigInt(b))
        return expr.includes("%")||v>=0n&&v<=0xffffffffn?"."+u(v)+"\n":"75\n"
      }).join("")
      if(n<=513)assert.deepEqual(execute(dev,data),[0,Buffer.from(answer)])
      inputs.push({data,answer})
    }
  }
  const options={release:true}
  for(const target of all) {
    const image=Buffer.from(compile(source,target,options))
    assert(image.equals(Buffer.from(seedCompile(source,target,options))),target+" polynomial bootstrap")
    const run=target==="wasm32"?null:machine(target,image)
    for(const {data,answer} of inputs) {
      const result=run?run(data,{maxSteps:12000,chunk:3}):null
      const [status,out]=result?[result.status,result.stdout]:execute(image,data)
      assert.equal(status,0)
      assert.equal(out.toString(),answer,target+" "+data.toString("hex"))
    }
  }
  // A single evaluation of the bound, even when n=0 or the guard
  // fails. An unhandled checked overflow stops before the final write.
  for(const [expr,square] of [["s + i * i",true],["s + i * 2 + 1",false]]) {
    const plain=`buffer buf[4];
      count(n)={write 88;n;}
      main={read into buf[0..4]!=4=>65;s:=0;
        each i<count(buf[0:le32]) {s->${expr};}
        write 33;print s;0;}`
    for(const target of all) {
      const image=Buffer.from(compile(plain,target,options))
      assert(image.equals(Buffer.from(seedCompile(plain,target,options))),target+" ordered bound")
      const run=target==="wasm32"?null:machine(target,image)
      for(const n of [0,1,2344,2345,65535,65536,0xffffffff]) {
        const data=Buffer.alloc(4);data.writeUInt32LE(n)
        const total=square?n*(n-1)*(2*n-1)/6:n*n
        const trap=total>0xffffffff
        if(!run&&trap)assert.throws(()=>execute(image,data),WebAssembly.RuntimeError)
        else {
          const result=run?run(data,{maxSteps:500}):null
          assert.deepEqual(result?[result.status,result.stdout]:execute(image,data),
            trap?[71,Buffer.of(88)]:[0,Buffer.from("X!"+total+"\n")],target+" "+expr+" "+n)
        }
      }
    }
  }
  // Cleanup and side effects must keep their original order. Mixed
  // signs under checked arithmetic can fail before cancellation.
  const cases=[
    "s + i * i - b","s - i * a + b","s + (a - b) + i * i",
    "s - (i * a - b)","b - (i * a - s)","s + i *% a + b",
    "s +% i * a +% b","s + i * a +% b","s + a * b + i",
    "s + i * s + a","s +% (i *% a +% s)","s +% (i << s) +% b",
    "s + i * i + s","s *% i +% b","s +% i *% i +% i *% i",
    "s + i * i;write i","s + a * i + b;write read","s + i * i;when i == 1 {s->b;}"
  ]
  const guarded=`log(x)={write x;0;}
    ${cases.map((expr,i)=>`f${i}(n,x,a,b)?={s:=x;each i<n {s->${expr}${expr.endsWith("}")?"":";"}}write 46;s;}`).join("\n")}
    clean(n,x,a,b)?={s:=x;defer log(n);each i<n {s->s+i*i+i*a+b;}s;}
    main={n=read;x=0xffffffff-%read;a=read;b=read;
      ${cases.map((_,i)=>`v${i}=f${i}(n,x,a,b) catch e=>e;print v${i};`).join("\n")}
      reply=clean(n,x,a,b) catch e=>e;print reply;write read;0;}`
  const reference=compile(guarded,"wasm32")
  for(const target of all) {
    const image=Buffer.from(compile(guarded,target,options))
    assert(image.equals(Buffer.from(seedCompile(guarded,target,options))),target+" polynomial fallbacks")
    const run=target==="wasm32"?null:machine(target,image)
    for(const n of [0,1,2,3,7,31,127])for(const a of [0,1,3,255]) {
      const input=Buffer.of(n,a,3,a,2,11,5,7,9,47)
      const expect=execute(reference,input)
      const actual=run?run(input,{maxSteps:300000}):null
      assert.deepEqual(actual?[actual.status,actual.stdout]:execute(image,input),expect,target+" "+input.toString("hex"))
    }
  }
  console.log("ok ",forms.length*inputs.length*all.length,"weighted and square sums, mixed signs and fallbacks")
}

// Keep aliased inputs intact through the whole expression. Test the
// pending and standalone product paths, a branch before the expression,
// future reads of all operands, a delayed overflow and nonzero depth.
function localProducts({all,compile,seedCompile,execute}) {
  const expressions=[
    "a +% b *% c", "a -% b *% c", "b *% c +% a", "b *% c -% a",
    "a -% a *% a", "a +% a *% b", "a +% b *% a", "a -% b *% b",
    "(a ^ b) +% a *% c", "(a << b) -% b *% a",
    "b ^ (c +% a *% b)", "a +% b *% (c +% b)", "a *% (b -% a *% c)",
    "a +% a *% c", "a -% b *% a",
    "a +% b *% c", "a +% (b *% c +% c *% a)",
    "a + b *% c", "a +% b * c", "a - b *% c", "a -% b * c",
    "b *% c + a", "b * c +% a"
  ]
  const init="a:=data[0:le32];b:=data[4:le32];c:=data[8:le32];"
  const cases=[]
  for(const a of [0,1,75,0x80000000,0xffffffff])for(const b of [0,a,2,65536,0xffffffff])
    for(const c of [0,1,3,0xfffffffe,65536]) {
      const data=Buffer.alloc(12)
      for(const [i,value] of [a,b,c].entries())data.writeUInt32LE(value,i*4)
      cases.push(data)
    }
  const code=(expr,i)=> (i===13?"when b==0 { b->a; }":i===14?"when a==b { c->b; }":i===15?"when c>2 { a->c; }":"")+`${"abc"[i%3]} -> ${expr};print a;print b;print c;`
  // Keep the first three slots assigned in main as well as in functions,
  // since the two backends use different homes across real calls.
  const seq=expressions.slice(0,17).map(code).join("\n")
  const src=`buffer data[12];
    ${expressions.map((expr,i)=>`f${i}()?={${init}${code(expr,i)}0;}`).join("\n")}
    main={read into data[0..12]!=12=>65;${init}${seq}
      ${expressions.map((_,i)=>`v${i}=f${i}() catch err=>err;print v${i};`).join("\n")}0;}`
  const dev=compile(src,"wasm32"),options={release:true}
  const answers=cases.map(input=>execute(dev,input))
  for(const target of all) {
    const image=Buffer.from(compile(src,target,options))
    assert(image.equals(Buffer.from(seedCompile(src,target,options))),target+" local product bootstrap")
    const run=target==="wasm32"?null:machine(target,image)
    for(const [i,data] of cases.entries()){
      const result=run?run(data,{maxSteps:90000}):null
      assert.deepEqual(result?[result.status,result.stdout]:execute(image,data),answers[i],target+" "+data.toString("hex"))
    }
  }
  console.log("ok ",cases.length*all.length*(expressions.length+17),"local products, aliases and guarded operands")
}

// Mark the failure path separately. A successful answer of 75 must not
// look like a caught overflow. Keep an unrelated value live in the caller
// through every call, including failures with several operands pending.
function checkedLeaves({all,compile,seedCompile,execute}) {
  const forms=[
    ["a*b+c",(a,b,c)=>a*b+c],
    ["c+a*b",(a,b,c)=>c+a*b],
    ["(c+a)*b",(a,b,c,check)=>check(c+a,sum=>sum*b)],
    ["c-a*b",(a,b,c)=>c-a*b],
    ["(a*b+c)-a",(a,b,c,check)=>check(a*b+c,sum=>sum-a)],
    ["a *% b + c",(a,b,c)=>(a*b&0xffffffffn)+c],
    ["a * b +% c",(a,b,c,check)=>check(a*b,v=>(v+c)&0xffffffffn)],
    ["a*(b+c)",(a,b,c,check)=>check(b+c,sum=>a*sum)],
    ["a+(b+(c+(a+(b*c))))",(a,b,c)=>2n*a+b+c+b*c],
    ["a+(b+(c+(a+(b+(c*a)))))",(a,b,c)=>2n*(a+b)+c+c*a],
    ["d+(e*f)",(a,b,c)=>c+a*b,"a,b,c,c,a,b"],
    ["d+(e*f)+g",(a,b,c)=>c+a*b+1n,"a,b,c,c,a,b,1"],
    ["{s:=c;each i<a {s->s+b;}s;}",(a,b,c)=>c+a*b],
    ["{s:=c;each i<a {s->s-b;}s;}",(a,b,c)=>c-a*b],
    ["{a==1=>b; a*b+c;}",(a,b,c)=>a===1n?b:a*b+c],
    ["{s:=a*b+c;write 46;s;}",(a,b,c)=>a*b+c,"a,b,c","."]
  ]
  const params=args=>"abcdefg".slice(0,args.split(",").length).split("").join(",")
  const src=`buffer data[12];
    mark(err)={write 33;err;}
    ${forms.map(([expr,,args="a,b,c"],i)=>
      `leaf${i}(${params(args)})?=${expr}${expr.startsWith("{")?"":";"}`).join("\n")}
    main={
      read into data[0..12]!=12=>65;
      a=data[0:le32];b=data[4:le32];c=data[8:le32];
      saved=(c^b)+%137;
      ${forms.map(([,,args="a,b,c"],i)=>`print saved ^ (leaf${i}(${args}) catch err=>mark(err));`).join("\n")}
      print saved; 0;
    }`
  const max=0xffffffffn
  const check=(x,next)=>x<0n||x>max?max+1n:next?next(x):x
  const cases=[]
  for(const a of [0,1,2,3,15,65535,65536,0x80000000,0xffffffff])
    for(const b of [0,1,2,5,65537,0x80000000,0xffffffff]) {
      const room=Number(max-BigInt(a)*BigInt(b))
      for(const c of new Set([0,75,0xffffffff,room>=0?room:1,room>=0?(room+1)>>>0:7])) {
        const data=Buffer.alloc(12)
        data.writeUInt32LE(a);data.writeUInt32LE(b,4);data.writeUInt32LE(c,8)
        const saved=((c^b)+137)>>>0
        const out=forms.map(([,evaluate,,success=""])=>{
          const value=check(evaluate(BigInt(a),BigInt(b),BigInt(c),check))
          return (value>max?"!":success)+String(((value>max?75:Number(value))^saved)>>>0)+"\n"
        }).join("")+saved+"\n"
        cases.push({data,out})
      }
    }
  for(const target of all) {
    const opts={release:true},img=Buffer.from(compile(src,target,opts))
    assert(img.equals(Buffer.from(seedCompile(src,target,opts))),target+" checked leaves")
    const run=target==="wasm32"?null:machine(target,img)
    for(const {data,out} of cases){
      const result=run?run(data,{maxSteps:48000,chunk:5,profile:true}):null
      const [status,reply]=result?[result.status,result.stdout]:execute(img,data)
      if(target.endsWith("-arm64"))assert(result.profile.longMadds>0,"no UMADDL on "+target)
      assert.equal(status,0)
      assert.equal(reply.toString(),out,target+" checked leaves "+data.toString("hex"))
    }
  }
  console.log("ok ",forms.length*cases.length*all.length,"checked leaf answers and overflow returns")
}

// Independent per-bit counts and congruence classes. In particular the
// input 0 contributes all 32 bits to each zero-count operation.
function bitTotal(n,mask,combine,which) {
  const high=BigInt(n),key=BigInt(mask)
  let answer=0n
  for(let bit=1n;bit<=0x80000000n;bit*=2n) {
    const period=bit*2n
    if(which==="clz") {
      const base=key&-bit
      if(high>base)answer+=high-base<bit?high-base:bit
    } else if(which==="ctz") {
      answer+=(high+period-1n-key%period)/period
    } else {
      let set=(high/period)*bit
      if(high%period>bit)set+=high%period-bit
      if(combine==="&"&&!(key&bit))set=0n
      if(combine==="|"&&(key&bit))set=high
      if(combine==="^"&&(key&bit))set=high-set
      answer+=which?set:set*bit
    }
  }
  return answer
}
function bitRanges({all,compile,seedCompile,execute}){
  const shapes=[
    ["", "popcount"],["","clz"],["","ctz"],
    ["^","popcount"],["^","clz"],["^","ctz"],
    ["&","popcount"],["|","popcount"],["^",""],["&",""],["|",""],
    ["^","ctz",0x80000000],["&","",255],["|","popcount",0xff0000],
    ["^","clz",0],["^","",0xffffffff]
  ]
  let checked=0
  for(const range of [false,true]) {
    const formulas=[]
    for(const [j,[op,which,constant]] of shapes.entries()){
      const key=String(constant??"key")
      const term=!op?"i":j%2?"i"+op+key:key+op+"i"
      const value=which?"u32."+which+"("+term+")":"("+term+")"
      for(const sign of ["+%","-%","+","-"]){
        const expr=sign.startsWith("+")&&j%3===1?value+sign+"s":"s"+sign+value
        formulas.push({op,which,constant,sign,expr})
      }
    }
    const functions=formulas.map(({expr},i)=>
      "term"+i+"(seed,key,start,n)?={s:=seed; each i"+(range?" in start..n":"<n")+
      "{s->"+expr+";}write 46;s;}").join("\n")
    const calls=formulas.map((_,i)=>"print term"+i+"(a,k,l,n) catch err=>err;").join("\n")
    const src="buffer req[16];"+functions+"\nmain={read into req[0..16]!=16=>65;"+
        "a=req[0:le32];k=req[4:le32];l=req[8:le32];n=req[12:le32];"+calls+"0;}"
    const inputs=[]
    const max=0xffffffff
    const mark=[0,1,2,3,4,5,8,9,15,16,17,31,32,33,63,64,65,127,255,513,65535,65536,65537,
       0x01020305,0x7ffffffd,0x7fffffff,0x80000000,0x80000001,0xc0000000,0xc0000057,0xfffffff0,max-1,max]
    const starts=(i,n)=>range?[0,1,n,n<max?n+1:max,n?n-1:0,n>>>1,n&1?(n-1)>>>0:mark[(i*7+5)%mark.length]]:[0]
    for(const [i,n] of mark.entries())for(const [j,k] of [0,1,max,0x80000000,0x517cc1b7,n,n>>>1].entries()){
      const a=[0,max,75,0x80000000,0x12345678,n,k][(i+j)%7]
      const l=starts(i,n)[j%starts(i,n).length]
      const data=Buffer.alloc(16)
      ;[a,k,l,n].forEach((v,b)=>data.writeUInt32LE(v,4*b))
      const want=formulas.map(({op,which,constant,sign})=>{
        const key=op?constant??k:0
        const total=l>=n?0n:bitTotal(n,key,op,which)-bitTotal(l,key,op,which)
        const value=BigInt(a)+(sign.startsWith("+")?total:-total)
        return sign.includes("%")||value>=0n&&value<=0xffffffffn?"."+u(value)+"\n":"75\n"
      })
      inputs.push({data,want,steps:Math.max(0,n-l)})
    }
    for(const target of all)for(const release of [false,true]){
      const image=Buffer.from(compile(src,target,{release}))
      assert(image.equals(Buffer.from(seedCompile(src,target,{release}))),"bit ranges seed "+target)
      const run=target==="wasm32"?null:machine(target,image)
      for(const {data,want,steps} of inputs) {
        if(!release&&steps>64)continue
        const result=run?run(data,{maxSteps:650000}):null
        const [status,reply]=result?[result.status,result.stdout]:execute(image,data)
        assert.equal(status,0)
        if(reply.toString()!==want.join("")){
          const values=reply.toString().split("\n")
          const i=want.findIndex((v,j)=>v!==values[j]+"\n")
          assert.fail([target,range,release,data.toString("hex"),formulas[i]?.expr,want[i],values[i]].join(" "))
        }
        checked+=want.length
      }
    }
  }
  console.log("ok ",checked,"checked and wrapping bit sums including full-width ranges")
}

// Values used as both accumulator and mask, a mutable mask, or a call
// in the loop must retain the ordinary iteration order. Record bound
// evaluation and the value seen at each call in the byte stream.
function bitRangeDependencies({all,compile,seedCompile,execute}) {
  const src=`bound(n)={write 42;n;}
    seen(n)={write n&255;n;}
    main={
      n=read; lo=read; k=read;
      a:=k;each i<n {a->a+%u32.popcount(i^a);} print a;
      b:=k;each i in lo..n {b->b-%(b|i);} print b;
      c:=0;d:=k;each i<n {c->c+%u32.clz(i^d);d->d+%c;} print c;print d;
      e:=0;each i<n {key=seen(e);e->e+%u32.ctz(i^key);} print e;
      f:=0;each i in bound(lo)..bound(n) {f->f+%u32.clz(i^k);} print f;
      g:=0;each i<bound(n) {g->g+%u32.popcount(i&i);} print g;
      t:=0;each i<n {t->t+%u32.ctz(i&k);} print t;
      v:=0;each i<n {v->v+%u32.clz(i|k);} print v;
      0;
    }`
  const inputs=[Buffer.of(0,0,77),Buffer.of(1,2,13),Buffer.of(59,1,0),
      Buffer.of(127,33,255),Buffer.of(255,0,7)]
  const dev=compile(src,"wasm32")
  const expected=inputs.map(input=>execute(dev,input))
  for(const [status,out] of expected) {
    assert.equal(status,0)
    assert.equal(out.toString("latin1").split("\n").slice(-5,-3).join("").replace(/[0-9]/g,""),"***")
  }
  for(const target of all) {
    const options={release:true}
    const image=Buffer.from(compile(src,target,options))
    assert(image.equals(Buffer.from(seedCompile(src,target,options))),"bit dependencies seed "+target)
    const run=target==="wasm32"?null:machine(target,image)
    for(const [i,data] of inputs.entries()) {
      const result=run?run(data,{maxSteps:400000}):null
      assert.deepEqual(result?[result.status,result.stdout]:execute(image,data),expected[i],target+" bit dependencies")
    }
  }
}
