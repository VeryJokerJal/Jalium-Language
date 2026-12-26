// Check each bit of the runtime result, including the sign of zero and
// the canonical quiet NaN. Inputs are raw IEEE bits, not decimal parses.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

export function verifyFloating({all,directCompile,seedCompile,execute}) {
  verifyFloatWords({all,directCompile,seedCompile,execute})
  verifyScaledCasts({all,directCompile,seedCompile,execute})
  verifyCheckedFloatCasts({all,directCompile,seedCompile,execute})
  verifyBitCounts({all,directCompile,seedCompile,execute})
  verifyFloatFrames({all,directCompile,seedCompile,execute})
  verifyFloatLeaves({all,directCompile,seedCompile,execute})
  verifyScalarFloatRuns({all,directCompile,seedCompile,execute})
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
      tap(x:${t})={write 97;x;}
      pair(x:${t},y:${t})={
        do send(x+y);do send(x-y);do send(x*y);do send(x/y);
        do send(x*y+x);do send(${t}.sqrt(x));
        write flag(x==y);write flag(x!=y);
        write flag(x<y);write flag(x<=y);
        write flag(x>y);write flag(x>=y);
        do send(${t}.abs(x));write flag(${t}.isFinite(x));
        write flag(${t}.isFinite(tap(y)));do send(${t}.abs(tap(y)));
        write flag(${t}.isFinite(x/y));
        0;
      }
      unsigned(n)=send(${t}.cast(n));
      signed(n:i32)=send(${t}.cast(n));
      main={`
    const check=(a,b)=>{
      src+="do pair("+raw(a)+","+raw(b)+");\n"
      const x=decode(a),y=decode(b)
      for(const v of [x+y,x-y,x*y,x/y,decode(encode(x*y))+x,Math.sqrt(x)])record(v)
      for(const v of [x===y,x!==y,x<y,x<=y,x>y,x>=y])want.push(+v)
      // Absolute value clears just the sign. Check the full payload
      // of signaling NaNs before any JS float conversion can quiet it.
      const abs=n=>{
        for(let i=0,bits=n&~neg;i<width/8;i++,bits>>=8n)want.push(Number(bits&255n))
        words+=width/32
      }
      abs(a)
      want.push(+Number.isFinite(x),97,+Number.isFinite(y),97)
      abs(b)
      want.push(+Number.isFinite(decode(encode(x/y))))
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

// Reassemble actual input without numerical conversion. Signaling NaNs,
// NaN payloads and both signs of zero must survive the round trip.
function verifyFloatWords({all,directCompile,seedCompile,execute}) {
  const src=`
    buffer data[8];
    saved=f64.fromBits(0x07654321,0x7ff12345);
    sign=f32.fromBits(0x80000000);
    tiny=f64.fromBits(1);
    raw(x:f64)={print bits(x);print bits(x,1);0;}
    main={
      n=read into data[0..8];
      n!=8=>65;
      x=f64.fromBits(data[0:le32],data[4:le32]);
      y=f32.fromBits(data[4:le32]);
      do raw(x);print bits(y);
      do raw(f64.fromBits(read,read));
      print bits(f32.fromBits(read+%1));
      do raw(f64.fromBits(0 // raw words
                        ,bits(y)));
      do raw(saved);print bits(sign);do raw(tiny);
      do raw(f64.fromBits(0xffffffffffffffff // raw literal
                        ));
      0;
    }`
  const words=[0,1,0x80000000,0xffffffff,0x800fffff,0x00100000,0x7f800000,
               0xff800001,0x7ff00000,0x7ff00001,0xfff8abcd,0xfff12345]
  let checks=0
  for(const target of all)for(const release of [false,true]) {
    const image=Buffer.from(directCompile(src,target,{release}))
    if(seedCompile)assert(image.equals(Buffer.from(seedCompile(src,target,{release}))),target+" float words seed")
    const run=target==="wasm32"?null:machine(target,image)
    for(const hi of words)for(const lo of [0,1,0x88888888,0xffffffff]){
      const input=Buffer.alloc(11)
      input.writeUInt32LE(lo);input.writeUInt32LE(hi,4);input.set([7,42,239],8)
      const r=run?.(input)
      const [status,out]=r?[r.status,r.stdout]:execute(image,input)
      const label=target+" float words "+[release,lo,hi]
      assert.equal(status,0,label)
      const want=[lo,hi,hi,7,42,240,0,hi,0x07654321,0x7ff12345,0x80000000,1,0,0xffffffff,0xffffffff]
      assert.equal(out.toString(),want.join("\n")+"\n",label)
      checks++
    }
  }
  for(const expr of ["f64.fromBits(read)","f64.fromBits(0,read,1)","f32.fromBits(true)",
                     "f32.fromBits(read,2)","f64.fromBits(read,1.0)","f16.fromBits(read)",
                     "f64.fromBits(0x1_00000000,0)","f32.fromBits(0x1_00000000)"]){
    for(const compile of [directCompile,seedCompile].filter(Boolean))
      assert.throws(()=>compile("main=bits("+expr+");","check"),/type mismatch|unexpected token|out of range/,expr)
  }
  console.log("ok ",checks,"raw floating bit round trips")
}

// Rounding an integer to binary32 before exact power-of-two scaling
// must match a fixed-point conversion, including ties and signed limits.
function verifyScaledCasts({all,directCompile,seedCompile,execute}) {
  const samples=[0,1,3,0x1000001,0x1000003,0x7fffffbf,0x7fffffff,
                 0x80000000,0x80000041,0xfeffffff,0xfffffffd,0xffffffff]
  let checks=0
  for(const wide of [true,false]) {
    const type=wide?"f64":"f32",bytes=wide?8:4
    const round=wide?x=>x:Math.fround
    const raw=x=>{
      const b=Buffer.alloc(bytes)
      if(wide)b.writeDoubleLE(x)
      else b.writeFloatLE(x)
      return b
    }
    const literal=x=>{
      const b=raw(x)
      return type+".fromBits(0x"+(wide?b.readBigUInt64LE():b.readUInt32LE()).toString(16)+")"
    }
    const output=[]
    let src="word(w)={write w;write w>>8;write w>>16;write w>>24;0;}"+
      "send(f:"+type+")={do word(bits(f));"+(wide?"do word(bits(f,1));":"")+"0;}"+
      "main={x=(read<<24)|(read<<16)|(read<<8)|read;"
    const add=(expression,fn)=>{src+="do send("+expression+");\n";output.push(fn)}
    for(const signed of [false,true]) {
      const cast=type+".cast("+(signed?"i32.fromBits(x)":"x")+")"
      const input=x=>round(signed?x|0:x)
      for(let bits=1;bits<=32;bits++) {
        const factor=2**-bits
        const scaled=cast+(bits%2?"*"+literal(factor):"/"+literal(1/factor))
        add(scaled,x=>round(input(x)*factor))
      }
      for(const factor of [2**-33,-(2**-16),2**-9*(1+2**(wide?-52:-23)),2**9,0]) {
        add(cast+"*"+literal(factor),x=>round(input(x)*factor))
      }
      const part=cast+"*"+literal(2**-23)
      add(literal(1.25)+"-"+part,x=>round(1.25-round(input(x)*2**-23)))
      add(literal(1.25)+"+("+literal(3)+"+"+part+")",
          x=>round(1.25+round(3+round(input(x)*2**-23))))
      if(!signed)add(type+".sqrt("+part+")",x=>round(Math.sqrt(input(x)*2**-23)))
    }
    src+="0;}"
    for(const target of all)for(const release of [false,true]) {
      const label=target+" "+type+" scaled release="+release
      const image=Buffer.from(directCompile(src,target,{release}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(src,target,{release}))),label+" seed")
      if(release&&target.endsWith("arm64")) {
        const found=new Set()
        for(let p=0;p+4<=image.length;p+=4) {
          const op=image.readUInt32LE(p)
          if((op&0xffbe8000)===0x1e028000&&!!(op&0x400000)===wide)
            found.add((op>>>10)&127)
        }
        assert.equal(found.size,64,label+" fixed point instruction count")
      }
      const run=target==="wasm32"?null:machine(target,image)
      for(const x of samples) {
        const input=Buffer.alloc(4)
        input.writeUInt32BE(x)
        const r=run?.(input)
        const [status,out]=r?[r.status,r.stdout]:execute(image,input)
        assert.equal(status,0,label)
        const want=Buffer.concat(output.map(f=>raw(f(x))))
        assert.equal(out.length,want.length,label)
        const mismatch=want.findIndex((v,i)=>out[i]!==v)
        assert.equal(mismatch,-1,label+" input "+x+" at result "+Math.floor(mismatch/bytes))
        checks+=output.length
      }
    }
  }
  console.log("ok ",checks,"scaled casts, signed limits and rounding")
}

function verifyCheckedFloatCasts({all,directCompile,seedCompile,execute}) {
  let cases=0,programs=0
  for(const wide of [false,true]){
    const type=wide?"f64":"f32"
    const buf=Buffer.alloc(8)
    const raw=x=>{
      if(wide)buf.writeDoubleLE(x)
      else buf.writeFloatLE(x)
      return wide?buf.readBigUInt64LE():BigInt(buf.readUInt32LE())
    }
    const data=new Set([0n,1n,raw(-0),raw(-0)|1n,raw(Infinity)|1n,raw(-Infinity)|123n,
      ...[0.5,-0.5,-42.875,42.875,75,Number.MAX_VALUE,Infinity,-Infinity,NaN].map(raw)])
    for(const x of [-1,-2147483649,-2147483648,2147483647,2147483648,4294967295,4294967296]){
      for(let i=-3n;i<=3n;i++)data.add(raw(x)+i)
    }
    let src=`
      mark(b)={write b;0;}
      unsigned(x:${type})?={defer mark(65);defer mark(66);
        v=u32.cast(x);print v;0;}
      signed(x:${type})?={v=i32.cast(x);print bits(v);0;}
      both(x:${type})={print unsigned(x) catch e=>e;print signed(x) catch e=>e;0;}
      main={`
    let expected=""
    for(const bits of data){
      src+="do both("+type+".fromBits(0x"+bits.toString(16)+"));\n"
      buf.writeBigUInt64LE(bits)
      const v=Math.trunc(wide?buf.readDoubleLE():buf.readFloatLE())
      expected+=v>=0&&v<2**32?(v>>>0)+"\nBA0\n":"BA75\n"
      expected+=v>=-(2**31)&&v<2**31?(v>>>0)+"\n0\n":"75\n"
    }
    src+="0;}"
    for(const target of all)for(const release of [false,true]){
      const label=target+" "+type+" release="+release
      const image=Buffer.from(directCompile(src,target,{release}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(src,target,{release}))),label+" seed")
      const r=target==="wasm32"?null:machine(target,image)()
      const [status,output]=r?[r.status,r.stdout]:execute(image)
      assert.equal(status,0,label)
      assert.equal(output.toString(),expected,label)
      cases+=2*data.size
      programs++
    }
  }
  for(const target of all)for(const release of [false,true]){
    const src="main={x=f64.cast(read);u32.cast(x-300.0);}"
    const image=Buffer.from(directCompile(src,target,{release}))
    if(seedCompile)assert(image.equals(Buffer.from(seedCompile(src,target,{release}))),target+" trap seed")
    if(target==="wasm32")assert.throws(()=>execute(image),WebAssembly.RuntimeError)
    else assert.equal(machine(target,image)().status,71,target)
  }
  console.log("ok ",cases,"float-to-word conversions, overflow and defer order in",programs,"images")
}

// A two-word result uses a different convention from a scalar flag.
// Nested calls leave older operands alive while a leaf borrows W11..W16.
function verifyFloatLeaves({all,directCompile,seedCompile,execute}) {
  const patterns=["0","8000000000000000","1","8000000000000001","fffffffffffff",
    "3ff0000000000000","bff0000000000001","7fefffffffffffff","7ff0000000000000",
    "fff0000000000000","7ff8000000000123","fff0000000000432"]
  const raw=i=>"f64.fromBits(0x"+patterns[i%patterns.length]+")"
  const source=`
    choose(x:f64,y:f64)={x>y=>x;y;}
    f(x:f64,y:f64)={q:=x*y;when q<0.0{q->y-x;}q;}
    triple(x:f64,y:f64,z:f64)=(x+y)*(x-z)/(z+y*x);
    shift(a:f64,k)=a-f64.cast(k);
    squared(x:f64)?={x<0.0=>fail 75;f64.sqrt(x);}
    send(v:f64)={print bits(v);print bits(v,1);0;}
    run(x:f64,y:f64,z:f64)={
     do send(choose(x,y));
     do send(choose((x+y)*z,f(y,z)));
     do send(f(x,y));
     do send(shift(y,bits(x,1)));
     do send(triple(x,y,z));
     do send(triple(z*y,choose(x,y),f(y,x)));
     v=squared(x) catch code=>f64.cast(code);
     do send(v);
     do send(triple(y,z,x)+f(z,x)+x);
     0;
    }
    main={
      ${patterns.map((_,i)=>"do run("+[raw(i),raw(i+1),raw(i+5)].join(",")+");").join("\n")}
      0;
    }`
  const [code,ref]=execute(directCompile(source,"wasm32",{release:false}),"")
  assert.equal(code,0)
  let cases=0
  for(const target of all)for(const release of [false,true]) {
    const image=Buffer.from(directCompile(source,target,{release}))
    const label=target+" floating returns "+release
    if(seedCompile)assert(image.equals(Buffer.from(seedCompile(source,target,{release}))),label)
    if(release&&target.endsWith("arm64")){
      // In triple the first pair is passed in W16 and W15.
      assert(image.includes(Buffer.from("0002271ee01d0c4e","hex")),label+" missing register pair")
    }
    const result=target==="wasm32"?null:machine(target,image)()
    const actual=result?[result.status,result.stdout]:execute(image,"")
    assert.equal(actual[0],0,label)
    assert.equal(actual[1].compare(ref),0,label)
    cases+=patterns.length*8
  }
  console.log("ok ",cases,"two-word floating returns, nested callers and exceptional values")
}

// Exercise arithmetic runs with reassignments, raw bit observations,
// a control-flow join and a block larger than the register budget.
// A non-optimising Wasm image supplies the word-for-word reference.
function verifyScalarFloatRuns({all,directCompile,seedCompile,execute}) {
  let programs=0
  for(const width of [32,64]){
    const t="f"+width
    const low=width===32?23n:52n
    const inf=width===32?0x7f800000n:0x7ff0000000000000n
    const neg=1n<<BigInt(width-1)
    const one=(inf-(1n<<low))/2n
    const values=[0n,neg,1n,neg+1n,(1n<<low)-1n,1n<<low,one,one+1n,
      one-1n,neg+one,inf-1n,inf,neg+inf,inf+7n,neg+inf+1n,inf+(1n<<(low-1n))+0x71n]
    const raw=n=>t+".fromBits(0x"+n.toString(16)+")"
    // Force multiple register batches and both halves of a compact
    // four-byte frame. Every value stays live through the last update.
    const extra=Array.from({length:width===64?54:24},(_,i)=>"w"+i+"=x+y*"+raw(one+BigInt(i))+";")
    const observe=extra.map((_,i)=>"do send(w"+i+");")
    const reload=width===64?"do send(w0*w53+w11*w32-w28/w31);do send(w49-w7+w24*w39);":""
    let source=`
      word(v)={write v;write v>>8;write v>>16;write v>>24;0;}
      send(x:${t})={do word(bits(x));${width===64?"do word(bits(x,1));":""}0;}
      flag(b:bool)={b=>1;0;}
      probe(x:${t},y:${t},a:${t},b:${t},t)={
        u:=x*a-y*b;v:=x*b+y*a;
        r=${t}.sqrt(u*u+v*v);d=${t}.sqrt(${t}.sqrt(r))/r;
        q=(u+v)*(a-b)/(x*y);
        u->(x+y)*(u-v)+${raw(one-(1n<<low))};
        v->(x-y)*(v+u)-${raw(one)};
        nextX=${t}.sqrt(v-u);
        when t!=0 {u->u+a;v->u*${raw(one+(1n<<low))};r2=x+y+u;do send(r2);}
        z=(b*a+u*v)-(v*a+x*y);f=${t}.sqrt(x)*${t}.sqrt(a);g=x*a+f;
        do send(a);do send(b);do send(x);do send(y);
        do send(u);do send(v);do send(r);do send(d);
        do send(q);do send(nextX);do send(z);do send(f);do send(g);
        k=(bits(a)^bits(y))+%t;
        do send(x+(y*${t}.cast(k))*b);
        do send(x-${t}.cast(i32.fromBits(k))*a);
        do send((x+${t}.cast(k)*${raw(one-(7n<<low))})*y);
        do send(${t}.cast(k)-${t}.cast(i32.fromBits(k)));
        write flag(x*a>${t}.cast(k)*y);
        write flag(${t}.cast(k)/(a+b)<=x-${t}.cast(i32.fromBits(k)));
        write flag(x*a>v*b);write flag(y*b+f<=g);write flag(x+a==v-b);
        write flag(u+x!=y*a);write flag(v*y<x*b);write flag(a*a+b*b>=x*y);
        0;
      }
      many(x:${t},y:${t})={${extra.join("")}${reload}${observe.join("")}0;}
      main={`
    for(let i=0;i<values.length*3;i++){
      const nums=[i,i*3+5,i*7+1,i+Math.floor(i/values.length)]
      source+="do probe("+nums.map(j=>raw(values[j%values.length])).join(",")+","+(i&1)+");\n"
    }
    source+="do many("+raw(one+1n)+","+raw(one-1n)+");0;}"
    const ref=execute(directCompile(source,"wasm32",{release:false}))
    assert.equal(ref[0],0)
    for(const target of all) {
      const image=Buffer.from(directCompile(source,target,{release:true}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(source,target,{release:true}))),target+" "+t+" seed")
      if(width===64&&target.endsWith("-arm64")){
        const op=Buffer.alloc(4)
        let flush=false
        for(let r=9;r<=31;r++){
          op.writeUInt32LE(0x1e602000+r*65568) // FCMP Dn,Dn before exporting a dirty pair.
          if(image.includes(op))flush=true
        }
        assert(flush,target+" missing register-resident f64 block")
        let distant=0
        for(let i=0;i+8<=image.length;i+=4){
          if(image.readUInt32LE(i)===0xd10403aa&&
              (image.readUInt32LE(i+4)&0xffa00fe0)>>>0===0xfc000140)distant++
        }
        assert(distant>=2,target+" missing double transfers beyond 256 bytes")
      }
      const result=target==="wasm32"?null:machine(target,image)()
      const actual=result?[result.status,result.stdout]:execute(image)
      assert.deepEqual(actual,ref,target+" "+t+" arithmetic run")
      programs++
    }
  }
  console.log("ok ",programs,"scalar floating expressions, local pairs, branch joins and raw word checks")
}

function verifyBitCounts({all,directCompile,seedCompile,execute}) {
  const values=[0,1,0xffffffff,0xaaaaaaaa,0x12345678]
  for(let i=0;i<32;i++)values.push(2**i,2**i-1,0xffffffff-2**i)
  const source=`buffer input[4];
    main={each i<${values.length} {
      n=read into input[0..4]; n!=4=>91;
      x=input[0:le32];
      write u32.clz(x);write u32.ctz(x);write u32.popcount(x);
      write u32.popcount(x^0xffffffff)+u32.popcount(x);
    }0;}`
  const input=Buffer.alloc(values.length*4)
  const expected=Buffer.from(values.flatMap((v,i)=>{
    input.writeUInt32LE(v,i*4)
    return [Math.clz32(v),v?31-Math.clz32(v&-v):32,v.toString(2).replaceAll("0","").length,32]
  }))
  for(const target of all)for(const release of [true,false]) {
    const image=Buffer.from(directCompile(source,target,{release}))
    if(seedCompile)assert.deepEqual(image,Buffer.from(seedCompile(source,target,{release})))
    const r=target==="wasm32"?null:machine(target,image)(input,{popcnt:false})
    assert.deepEqual(r?[r.status,r.stdout]:execute(image,input),[0,expected],target)
  }
  for(const expr of ["u32.clz(true)","f32.sqrt(1.0,2.0)","u32.ctz(f64.cast(1))","f64.sqrt(f32.cast(1.0))",
      "f32.abs(f64.cast(1))","f64.abs(false)","f64.isFinite(f32.cast(2))","f32.isFinite(1.0,2.0)",
      "f64.isFiniteX(1.0)","f32.absolute(0.5)"])
    for(const build of [directCompile,seedCompile].filter(Boolean))
      assert.throws(()=>build("main={do "+expr+";0;}","wasm32"),SyntaxError)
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
        const matches=[]
        for(let pos=0;pos+4<=image.length;pos+=4){
          const w=image.readUInt32LE(pos)
          if((w&mask)===op)matches.push(w)
        }
        if(index<guardEnd)assert.equal(matches.length,1,"conditional compare "+index)
        else {
          // The leaf reserves D9..D31. The caller can encode its
          // multiplier too, using an independent expression register.
          const row=index-guardEnd,exponent=(row&7)-3
          const decode=w=>{
            const imm=w>>>13&255
            return (imm&128?-1:1)*(1+(imm&15)/16)*2**((imm>>>4&3)+(imm&64?-3:1))
          }
          const factor=2**(exponent-4)
          assert.deepEqual(matches.filter(w=>(w&31)>=9).map(decode),
            Array.from({length:16},(_,j)=>(row<8?-1:1)*(16+j)*factor),"grid "+index)
          // Positive integer inputs use the exact fixed-point
          // conversion instead of materializing a fractional scale.
          const fixed=row>=8&&factor<1
          assert.deepEqual(matches.filter(w=>(w&31)<9).map(decode),
            !fixed&&factor>=0.125?[factor]:[],"multiplier "+index)
          if(fixed) {
            const code=0x1e430000+((60+exponent)<<10)
            let count=0
            for(let pos=0;pos+4<=image.length;pos+=4)
              if((image.readUInt32LE(pos)&0xfffffc00)===code)count++
            assert.equal(count,1,"grid fixed-point multiplier "+index)
          }
        }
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
