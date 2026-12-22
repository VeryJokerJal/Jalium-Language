// Check each bit of the runtime result, including the sign of zero and
// the canonical quiet NaN. Inputs are raw IEEE bits, not decimal parses.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

export function verifyFloating({all,directCompile,seedCompile,execute}) {
  verifyFloatFrames({all,directCompile,seedCompile,execute})
  verifyFloatPacks({all,directCompile,seedCompile,execute})
  verifyFloatRanges({all,directCompile,seedCompile,execute})
  let words=0,programs=0,state=0x672bf01d
  const random=()=>{
    state^=state<<13;state^=state>>>17;state^=state<<5
    return state>>>0
  }
  for(const width of [32,64]) {
    const wide=width===64,t="f"+width
    const bits=new DataView(new ArrayBuffer(8)), want=[]
    const raw=n=>t+".fromBits(0x"+n.toString(16)+")"
    const encode=x=>{
      if(Number.isNaN(x))return wide?0x7ff8000000000000n:0x7fc00000n
      if(wide)bits.setFloat64(0,x)
      else bits.setFloat32(0,x)
      return wide?bits.getBigUint64(0):BigInt(bits.getUint32(0))
    }
    const decode=n=>{
      if(wide)bits.setBigUint64(0,n)
      else bits.setUint32(0,Number(n))
      return wide?bits.getFloat64(0):bits.getFloat32(0)
    }
    function record(x) {
      let n=encode(x)
      for(let i=0;i<width/8;i++,n>>=8n)want.push(Number(n&255n))
      words+=width/32
    }
    const inf=encode(Infinity),neg=encode(-0)
    const values=[0n,neg,1n,neg|1n,encode(1),encode(-1),encode(3),inf,inf|neg,
      inf-1n,inf+1n,inf|neg|17n,1n<<(wide?52n:23n),encode(0.5),encode(-2.5)]
    let src=`
      flag(b:bool)={b=>1;0;}
      word(v)={write v;write v>>8;write v>>16;write v>>24;0;}
      send(v:${t})={do word(bits(v));${wide?"do word(bits(v,1));":""}0;}
      pair(x:${t},y:${t})={
        do send(x+y);do send(x-y);do send(x*y);do send(x/y);
        do send(x*y+x);
        write flag(x==y);write flag(x!=y);
        write flag(x<y);write flag(x<=y);
        write flag(x>y);write flag(x>=y);
        0;
      }
      unsigned(n)=send(${t}.cast(n));
      signed(n:i32)=send(${t}.cast(n));
      main={`
    const check=(a,b)=>{
      src+="do pair("+raw(a)+","+raw(b)+");\n"
      const x=decode(a),y=decode(b)
      for(const v of [x+y,x-y,x*y,x/y,decode(encode(x*y))+x])record(v)
      for(const v of [x===y,x!==y,x<y,x<=y,x>y,x>=y])want.push(+v)
    }
    for(const [i,a] of values.entries()) {
      for(const b of [a,values[(i+3)%values.length],0n,inf,inf|neg|7n])check(a,b)
    }
    const next=()=>wide?(BigInt(random())<<32n)|BigInt(random()):BigInt(random())
    for(let i=0;i<32;i++)check(next(),next())
    for(const v of [0,1,0x1000001,0x7fffffff,0x80000000,0xffffffff]) {
      src+="do unsigned("+v+");do signed("+(v|0)+");"
      record(v);record(v|0)
    }
    src+="0;}"
    const expected=Buffer.from(want)
    for(const target of all)for(const release of [true,false]) {
      const label=target+" "+t+" release="+release
      const image=Buffer.from(directCompile(src,target,{release}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(src,target,{release}))),label+" seed")
      const r=target==="wasm32"?null:machine(target,image)()
      const [status,output]=r?[r.status,r.stdout]:execute(image)
      assert.equal(status,0,label)
      const mismatch=expected.findIndex((v,i)=>v!==output[i])
      assert.equal(mismatch,-1,label+" byte "+mismatch+" expected "+expected[mismatch]+" got "+output[mismatch])
      assert.equal(output.length,expected.length,label)
      ++programs
    }
  }
  console.log("ok ",words,"runtime floating result words and ordered comparisons in",programs,"images")
}

// Compact scalar-returning leaves may use only registers. These cases
// also cover parallel assignment, NaNs and inputs where the optimization
// must fall back to the normal word ABI.
function verifyFloatFrames({all,directCompile,seedCompile,execute}) {
  const tests=[
    ["orbit(a:f64,b:f64,n) [x=a,y=b,i=0]={"+
     "i==n=>i;xx=x*x;yy=y*y;xx+yy>9.0=>i;next xx-yy+a,x*y*2.0+b,i+1;}"+
     "main=orbit(f64.cast(read)/128.0-1.0,f64.cast(read)/128.0-1.0,read);",
     [[128,128,128],[128,128,0],[129,250,75],[0,12,75],[193,188,210],[195,11,255]]],
    ["flip(a:f64,b:f64,n) [x=a,y=b,i=0]={"+
     "i==n=>{x<y=>42;17;}next y,x,i+1;}main=flip(1.0,2.0,read);",
     [[0],[1],[2],[3],[9],[200]]],
    ["fold(a:f64,n) [x=a,i=0]={ i>=n=>i;x!=x=>19;next x/x-1.0,i+1;}"+
     "main=fold(f64.cast(read),read);",[[0,0],[1,1],[0,1],[2,2],[15,200]]],
    ["underflow(a:f64,n) [x=a,i=n]={x<0.0=>i;next x-1.0,i-1;}"+
     "main=underflow(1.0,read);",[[0],[1],[2],[3],[128]]],
    ["bad(a:f64,n) [x=a,i=n]={x>0.0=>11;next x+1.0,i+1;}"+
     "main=bad(0.0,read+%4294967294);",[[0],[1],[2],[3]]],
    ["observe(x:f64,y:f64)={a=x/y;bits(a,1);}main=observe(0.0,0.0)>>24;",[[]]],
    ["many(x:f64,y:f64,z:f64,n)={x*y>z=>n;7;}main=many(1.0,2.0,3.0,read);",[[0],[1]]],
    ["mix(x:f64,y:f64,n)={x>y=>n;bits(x);}" +
     "main=mix(f64.cast(read),1.0,42);",[[0],[1],[3]]]
  ]
  // Check parallel stores whose inputs overlap. Moving the last op
  // past an overwrite of either operand (or a snapshot) is unsafe.
  // A scalar add following an f64 computation can return directly.
  const grid=Array.from({length:61},(_,i)=>[i*97%256,i*145%256,i%7])
  for(const update of ["x+y,x-y","x/y,x*y","y,x*y","y-x,x","x+y,y",
                        "x*y+1.0,y*x+0.5","x*x-y*y,x*y+x","x+y,x+y"]){
    tests.push(["iter(a:f64,b:f64,n) [x=a,y=b,i=0]={"+
        "i==n=>{x!=x=>i+100;y!=y=>i+80;x<y=>i+n;x==y=>12;17;}"+
        "next "+update+",i+1;}"+
        "main=iter(f64.cast(read)-100.0,f64.cast(read)-100.0,read);",
        [...grid,[100,100,1],[100,100,2],[6,100,1],[0,100,5]]])
  }
  for(const op of ["+","-","+%","-%"]){
    tests.push(["plus(a:f64,x,y)={a<0.0=>0;x"+op+"y;}"+
                "main=plus(f64.cast(read),read+%4294967293,read)&255;",
                [[1,0,5],[1,3,9],[56,15,4],[0,2,1],[0,10,7]]])
  }
  // Every ordered/unordered predicate and each arm of the integer
  // gate. A failed gate must leave the old value, regardless of NZCV.
  const predicates=["==","!=","<","<=",">",">="]
  const guardStart=tests.length
  for(const cmp of predicates)for(const gate of predicates) {
    tests.push(["choose(x:f64,y:f64,k,n)={a:=k;when x/y"+cmp+"1.0 {"+
        "when a"+gate+"83 {a -> n;} } a;}"+
        "main=choose(f64.cast(read),f64.cast(read),read,read);",
        [0,1,2].flatMap(x=>[0,1,2].flatMap(y=>[0,83,172].map(k=>[x,y,k,37])))])
  }
  const guardEnd=tests.length
  // All 256 immediate encodings. Compare raw literals against an
  // independently computed run-time grid, with both signs.
  for(const sign of [-1,1])for(let exponent=-3;exponent<=4;exponent++){
    const factor=2**(exponent-4)
    const arms=Array.from({length:16},(_,i)=>{
      const bits=Buffer.alloc(8)
      bits.writeDoubleLE((16+i)*sign*factor)
      return "x==f64.fromBits(0x"+bits.readBigUInt64LE().toString(16)+")=>"+(i+1)+";"
    })
    const operand=sign===1?"f64.cast(read)":"(0.0-f64.cast(read))"
    tests.push(["grid(x:f64)={"+arms.join("")+"0;}main=grid("+operand+"*"+factor.toFixed(7)+");",
      Array.from({length:18},(_,i)=>[15+i])])
  }
  const immEnd=tests.length
  // A ninth temporary and the last available local are both live.
  // Use a nonconstant seed and both short and long iteration paths.
  const lanes=[0,1,2,3]
  const wide=tests.length
  tests.push([`
    run(cx:f64,cy:f64) = {
      a0:=48; a1:=48; a2:=48; a3:=48;
      p1=cx+0.03125; p2=p1+0.03125; p3=p2+0.03125;
      count [x0=cx,y0=cy,x1=p1,y1=cy,x2=p2,y2=cy,x3=p3,y3=cy,i=1] = {
        i==48 => 0;
        ${lanes.map(k=>`u${k}=x${k}*x${k}; v${k}=y${k}*y${k};`).join("\n")}
        ${lanes.map(k=>`when u${k}+v${k} > 3.0 {when a${k}==48 {a${k} -> i;}}`).join("\n")}
        next ${lanes.map(k=>`u${k}-v${k}+${k?"p"+k:"cx"},(x${k}+x${k})*y${k}+cy`).join(",")},i+1;
      };
      a0+a1+a2+a3;
    }
    main=run(f64.cast(read)/64.0-2.0,f64.cast(read)/64.0-2.0);`,
    [[0,0],[128,128],[91,150],[80,51],[127,127],[255,0],[10,19],[150,86]]])
  for(const op of ["+","-","+%","-%"]){
    tests.push(["fold(a:f64,x,y,z)={a<1.0=>0;x"+op+"y"+op+"2"+op+"z;}"+
      "main=fold(f64.cast(read),read+%4294967293,read,read)&255;",
      [[0,0,0,0],[1,0,8,4],[2,1,1,1],[3,5,1,2],[4,4,2,1],[5,10,2,1]]])
  }
  let checked=0
  for(const [index,[source,inputs]] of tests.entries()) {
    const reference=directCompile(source,"wasm32",{release:false})
    const expected=inputs.map(data=>{
      try {return execute(reference,data)[0]}
      catch(e){assert(e instanceof WebAssembly.RuntimeError);return 71}
    })
    for(const target of all) {
      const image=Buffer.from(directCompile(source,target,{release:true}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(source,target,{release:true}))),target+" frame "+index)
      const run=target!=="wasm32"?machine(target,image):null
      if(target==="linux-arm64"&&index>=guardStart&&index<immEnd) {
        const mask=index<guardEnd?0xffe00c10:0xffe01fe0
        const op=index<guardEnd?0x1e600400:0x1e601000
        let count=0
        for(let pos=0;pos+4<=image.length;pos+=4)
          if((image.readUInt32LE(pos)&mask)===op)count++
        assert.equal(count,index<guardEnd?1:16,"conditional compare or literal "+index)
      }
      for(const [k,input] of inputs.entries()) {
        const label=target+" frame "+index+" input "+input
        if(run) {
          const result=run(Buffer.from(input),{maxSteps:250000,profile:true})
          assert.equal(result.status,expected[k],label)
          if(index===wide&&target.endsWith("-arm64"))
            assert(result.steps<3800,label+" avoid floating spills: "+result.steps)
          if(index===0&&k===0&&target.endsWith("-arm64"))
            assert(result.steps<2200,label+" avoid word stack in recurrence: "+result.steps)
        } else if(expected[k]===71)assert.throws(()=>execute(image,input),WebAssembly.RuntimeError,label)
        else assert.equal(execute(image,input)[0],expected[k],label)
        checked++
      }
    }
  }
  console.log("ok ",checked,"floating frame inputs, simultaneous updates, guards and fallbacks")
}

// A sum of independent first-hit calls may use packed double lanes.
// Compare every output byte and exit status to the development Wasm,
// including branches that must keep separate calls and their effects.
function verifyFloatPacks({all,directCompile,seedCompile,execute}) {
  const cases=[]
  const add=(body,n,packed=true,changes=s=>s)=>{
    const names=Array.from({length:n},(_,i)=>i?"p"+i:"a")
    const prefix=names.slice(1).map((name,i)=>name+"="+names[i]+"+0.25;").join("")
    const calls=names.map(x=>"hit("+x+",b)").join("+")
    const src=body+" batch(a:f64,b:f64)={"+prefix+calls+";}"+
      " main={s=batch((f64.cast(read)-128.0)/16.0,(f64.cast(read)-128.0)/16.0);"+
      "write s;write s>>8;write s>>16;write s>>24;0;}"
    cases.push([changes(src),packed])
  }
  const seed="hit(a:f64,b:f64) [x=a,i=0]={i==28=>i;x/b>1.0=>i;next x+0.25,i+1;}"
  for(const n of [4,8]){
    add(seed.replace("i==28=>i;x/b","i==28 or x/b"),n)
    add(seed.replace("x=a,i=0","x=a,y=b,i=0").replace("i==28=>i;x/b","i==28 or x*x+y*y")
      .replace("next x+0.25","next x*x-y*y+a,2.0*x*y+b"),n)
    for(const cmp of ["==","!=","<","<=",">",">="])
      add(seed.replace("/b>","/b"+cmp),n)
    add(seed.replace("i=0","i=5").replace("==28",">=33").replace("i+1","i+%1"),n)
    add(seed.replace("i==28","i==1").replace("x+0.25","x-b"),n)
    add(seed.replace("x/b>1.0","x>=b").replace("x+0.25","b-x"),n)
    add(seed.replace("x/b>1.0","x*b!=0.0").replace("x+0.25","x/0.0"),n)
    add(seed.replace("x+0.25","x+0.125").replace("x/b","x+b"),n,true,
      s=>s.replaceAll(",b)",",a)").replaceAll("hit(p1,a)","hit(a,a)"))
    add("hit(a:f64,b:f64) [x=a,y=b,i=1]={i==70=>i;xx=x*x; yy=y*y;"+
        "xx+yy>4.0=>i; next xx-yy+a,(x+x)*y+b,i+1;}",n)
  }
  add(seed,4,true,s=>s.replaceAll(",b:f64","").replaceAll(",b)",")").replace("x/b","x")
    .replace(",(f64.cast(read)-128.0)/16.0",""))
  add(seed,8,true,s=>s.replaceAll(",b:f64",",b:f64,c:f64").replaceAll(",b)",",b,b)")
    .replace("x/b","(x/b)*c").replace("/16.0);","/16.0,1.5);"))
  // Check both sums near the largest encodable bound without forcing
  // thousands of iterations in the cross-target instruction simulator.
  for(const bound of [4095,4096]){
    const init=bound-4
    add(seed.replace("i=0","i="+init).replace("i==28","i=="+bound),8,bound===4095,
        s=>s.replaceAll("+hit(","+%hit("))
  }
  add(seed.replace("x/b","x*(b-a)"),8,true,s=>s.replace("hit(p4,b)","hit(p4,p3)"))
  add(seed.replace("x/b","x/(b-a)").replace("0.25","0.375"),4,true,
      s=>s.replace("hit(p1,b)","hit(p1,p2)").replace("hit(p2,b)","hit(p2,p1)"))
  // Changing the bound, step or result invalidates the countdown proof.
  for(const body of [
    seed.replace("i+1","i+2"),
    seed.replace("i=0","i=28"),
    seed.replace("i==28","i>=29").replace("i=0","i=31"),
    seed.replace("1.0=>i","1.0=>3"),
    seed.replace("1.0=>i","1.0=>i+1"),
    seed.replace("i==28","write i;i==28"),
    seed.replace("next x","x<0.0=>i;next x"),
    seed.replace("x+0.25","x+f64.cast(read)"),
    seed.replace("1.0=>i;","1.0=>{write 93;i;}"),
  ])add(body,4,false)
  for(const n of [2,3,5,6,7,9,10])add(seed,n,false)
  add(seed,4,false,s=>s.replace("+hit(p2", "-%hit(p2"))
  add(seed,8,false,s=>s.replace("p1=a","write 19;p1=a"))
  add(seed,4,false,s=>s.replace("hit(a,b)+","hit(a,b)+1+"))
  add(seed,4,false,s=>"other(x:f64,b:f64)={x>b=>3;7;}"+s.replace("+hit(p1,b)","+other(p1,b)"))
  let total=0,accepted=0
  const samples=[[128,128],[127,128],[129,128],[40,89],[0,0],[255,255],[129,130],
    [126,140],[131,131],[132,125],[48,160],[64,144],[112,124],[128,144],
    ...Array.from({length:14},(_,i)=>[i*179%256,i*71%256])]
  for(const [idx,[src,packed]] of cases.entries()){
    const dev=directCompile(src,"wasm32",{release:false})
    const expected=samples.map(input=>execute(dev,input))
    for(const target of all){
      const label=target+" floating batch "+idx
      const image=Buffer.from(directCompile(src,target,{release:true}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(src,target,{release:true}))),label+" seed")
      if(target.endsWith("-arm64")){
        const found=image.includes(Buffer.from([0x3f,0x0d,0x04,0x4e])) // DUP V31.4S, W9
        assert.equal(found,packed,label+" pack selection")
        accepted+=Number(found)
      }
      const run=target==="wasm32"?null:machine(target,image)
      for(const [i,input] of samples.entries()){
        const result=run?run(Buffer.from(input),{maxSteps:500000}):null
        const [status,bytes]=result?[result.status,result.stdout]:execute(image,input)
        assert.equal(status,expected[i][0],label+" status "+input)
        assert.deepEqual(bytes,expected[i][1],label+" bytes "+input)
        ++total
      }
    }
  }
  console.log("ok ",total,"packed float and fallback inputs,",accepted,"ARM64 vector images")
}

// The range transformation has to cope with empty and descending
// bounds, every scalar remainder, and unsigned counts near overflow.
function verifyFloatRanges({all,directCompile,seedCompile,execute}) {
  const basic=`hit(a:f64,b:f64) [x=a,i=1]={i==13=>i;x/b>1.0=>i;next x+0.125,i+1;}
run(begin,end,init,b:f64)={
    value := init;
    each k in begin..end {
        c = f64.cast(k)/8.0*1.5-2.0;
        v = hit(c,b);
        value -> value+v;
    }
    value;
}
main={s=run(read,read,read,(f64.cast(read)-128.0)/32.0);write s;write s>>8;write s>>16;write s>>24;0;}`
  const cases=[]
  const add=(s,packed=true)=>cases.push([s,packed])
  const map=expr=>basic.replace("f64.cast(k)/8.0*1.5-2.0",expr)
  for(const cmp of ["==","!=","<","<=",">",">="])add(basic.replace("x/b>","x/b"+cmp))
  for(const expr of ["f64.cast(k)","f64.cast(k)/3.0","f64.cast(k)/0.0",
    "f64.cast(k)/(-2.0)+2.25","f64.cast(k)/0.5-0.125","f64.cast(k)*0.1-0.3",
    "f64.cast(k)/4096.0+0.005","f64.cast(k)*0.0/0.0"])add(map(expr))
  // A single OR may share the exact same return as the counter.
  // Pass the mapped coordinate directly, including a one-argument call.
  const direct=basic.replace("c = f64.cast(k)/8.0*1.5-2.0;","")
    .replace("hit(c,b)","hit(f64.cast(k)/8.0*1.5-2.0,b)")
  const joint=direct.replace("i==13=>i;x/b","i==13 or x/b")
  for(const op of ["==","!=","<","<=",">",">="]){
    add(joint.replace("x/b>","x/b"+op))
    add(joint.replace("x/b>1.0", "x*x+b*b"+op+"2.0").replace("x+0.125","x*x-b*b+a"))
  }
  add(joint.replace("i==13","i>=13").replace("i+1","i+%1"))
  add(joint.replace("init;","0xffff_ffff-init;"))
  add(joint.replace("hit(a:f64,b:f64)","hit(a:f64)").replace("x/b","x")
    .replace("hit(f64.cast(k)/8.0*1.5-2.0,b)","hit(f64.cast(k))").replace("value+v","value+%v"))
  const shared=joint.replace("x=a,i=1","x=a,y=b,i=1").replace("x/b>1.0","x*x+y*y>4.0")
    .replace("next x+0.125","next x*x-y*y+a,2.0*x*y+b")
  add(shared)
  add(shared.replace("x*x-y*y","x*x-x*y"))
  add(shared.replace("x*x-y*y","y*y-x*x"))
  add(shared.replace("x*x+y*y","x*x-y*y").replace("next x*x-y*y","next x*x+y*y"))
  add(shared.replace("x*x+y*y","x/a+y/b").replace("next x*x-y*y","next x/a-y/b"))
  add(shared.replace("x*x+y*y>4.0","4.0<x*x+y*y"))
  add(shared.replace("x*x+y*y>4.0","x*x+y*y>4.0 or x<0.0"),false)
  add(shared.replace("i==13 or","i!=13 or"),false)
  add(shared.replace("i==13 or","i==14=>i;i==13 and"),false)
  add(shared.replace("=>i;next","=>i+1;next"),false)
  add(shared.replace("-2.0,b)","-2.0,f64.cast(k))"),false)
  add(shared.replace("value -> value+v;","write v;value->value+v;"),false)
  const large=basic.replace("begin..end","0xffff_ff00+begin..0xffff_ff00+end")
  add(large)
  add(basic.replace("init;","0xffff_ffff-init;"))
  add(basic.replace("init;","0xffff_ffff-init;").replace("value+v","value+%v"))
  add(basic.replace("hit(a:f64,b:f64)","hit(a:f64)").replace("x/b","x").replace("hit(c,b)","hit(c)"))
  add(basic.replace("x=a,i=1","x=a,y=b,i=1").replace("x/b>1.0","xx=x*x;yy=y*y;xx+yy>4.0")
    .replace("next x+0.125","next xx-yy+a,2.0*x*y+b"))
  // Five varying values plus the inputs & literals need the 4-wide
  // form. Reuse each unchanged value, with one updated coordinate.
  add(basic.replace("x=a,i=1","x=a,y=b,z=a,s=b,t=a,i=1")
    .replace("x/b>1.0","x+y+z+s+t>1.0").replace("next x+0.125","next x+0.125,y,z,s,t"))
  add(basic.replace("value+v","value-%v"),false)
  add(basic.replace("v = hit(c,b);","write k; v = hit(c,b);"),false)
  add(basic.replace("i==13","write i; i==13"),false)
  add(basic.replace("x+0.125","x+f64.cast(read)"),false)
  add(basic.replace("f64.cast(k)/8.0","f64.cast(k)/b"),false)
  add(basic.replace("hit(c,b)","hit(c,c)"),false)
  add(basic.replace("i+1","i+2").replace("i==13","i>=13"),false)
  add(basic.replace("=>i;next","=>3;next"),false)
  add(basic.replace("value+v","value+v+k"),false)
  add(basic.replace("=>i;next","=>i+%i;next"),false)
  const inputs=[[0,0,0,0],[45,1,6,200],[234,255,126,127],[0,1,40,128],[19,19,2,129],
    ...Array.from({length:34},(_,i)=>[i,i*2,i*7%256,[0,27,127,128,129,251,255][i%7]])]
  let total=0,plans=0
  for(const [idx,[src,packed]] of cases.entries()){
    const dev=directCompile(src,"wasm32",{release:false})
    const runWasm=(code,input)=>{
      try {return execute(code,input)}
      catch(e){
        assert(e instanceof WebAssembly.RuntimeError && src.includes("0xffff_ffff-init") && src.includes("value+v"))
        return [71,Buffer.alloc(0)]
      }
    }
    const expected=inputs.map(input=>runWasm(dev,input))
    for(const target of all){
      const label=target+" floating range "+idx
      const image=Buffer.from(directCompile(src,target,{release:true}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(src,target,{release:true}))),label+" seed")
      if(target.endsWith("-arm64")){
        const found=image.includes(Buffer.from([0x3f,0x0d,0x04,0x4e]))
        assert.equal(found,packed,label+" pack selection")
        plans+=Number(found)
      }
      const run=target==="wasm32"?null:machine(target,image)
      for(const [i,input] of inputs.entries()){
        const result=run?run(Buffer.from(input),{maxSteps:1500000}):null
        const [status,bytes]=result?[result.status,result.stdout]:runWasm(image,input)
        assert.equal(status,expected[i][0],label+" status "+input)
        assert.deepEqual(bytes,expected[i][1],label+" bytes "+input)
        ++total
      }
    }
  }
  console.log("ok ",total,"floating range and scalar tail inputs,",plans,"ARM64 vector images")
}
