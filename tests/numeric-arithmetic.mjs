// Arithmetic must agree before and after folding, including calls that
// return a multiword value under a pending operand or cleanup action.
import { strict as assert } from "node:assert"
import { machine } from "./isa/host.mjs"

// Derive the expected common type from mathematical intervals. A guarded
// answer pins the exact result type, so a wider-than-necessary result also
// fails this test. Both operand orders must agree.
function verifyPromotions(compilers) {
  const integers=new Map()
  for(const w of [8,16,32,64,128]){
    const limit=1n<<BigInt(w)
    integers.set("u"+w,[0n,limit-1n])
    integers.set("i"+w,[-limit/2n,limit/2n-1n])
  }
  const precision=new Map([["f16",11n],["f32",24n],["f64",53n]])
  const names=[...integers.keys(),...precision.keys()]
  function common(a,b) {
    if(precision.has(a)&&precision.has(b))return precision.get(a)>precision.get(b)?a:b
    if(precision.has(b))return common(b,a)
    if(precision.has(a))return integers.get(b)[1]<(1n<<precision.get(a))?a:null
    const [al,ah]=integers.get(a),[bl,bh]=integers.get(b)
    for(const [name,[low,high]] of integers)
      if(low<=al&&low<=bl&&high>=ah&&high>=bh)return name
    return null
  }
  let accepted=0
  for(const a of names)for(const b of names) {
    const type=common(a,b)
    const program=`plus(x:${a},y:${b},reference:${type??"u32"})={false=>reference;x+y;}main=0;`
    for(const compile of compilers) {
      if(type)assert.doesNotThrow(()=>compile(program,"check"),program)
      else assert.throws(()=>compile(program,"check"),/type mismatch/,program)
    }
    if(type)accepted++
  }
  console.log("ok ",accepted,"exact common types,",names.length**2-accepted,"lossy combinations rejected")
}

export function verifyArithmetic({all, directCompile, seedCompile, execute}) {
  verifyPromotions([directCompile,seedCompile])
  let functions="", lines="", expected="", serial=0
  const invalid=[]
  function word(expr, value) {
    lines+="print "+expr+";\n"
    expected+=BigInt.asUintN(32,BigInt(value))+"\n"
  }
  function value(expr,n,width) {
    const raw=BigInt.asUintN(width,n)
    for(let i=0;i*32<width;i++) word(`bits(${expr},${i})`,raw>>BigInt(32*i))
  }
  for(const width of [8,16,32,64,128]) for(const signed of [true,false]) {
    const type=(signed?"i":"u")+width
    const bound=1n<<BigInt(width-Number(signed)), max=bound-1n, min=signed?-bound:0n
    const literal=x=>type==="u32"?"u32.cast("+x+")":type+"("+x+")"
    for(const [op,a,b,answer] of [
      ["+",max-1n,1n,max],["-",min+1n,1n,min],["*",max/3n,3n,max/3n*3n],
      ["+%",max,1n,min],["-%",min,1n,max],["*%",max,3n,max*3n],
      ["/",signed?min:max,3n,(signed?min:max)/3n],["%",signed?min:max,3n,(signed?min:max)%3n],
      ["<<",1n,BigInt(width-1),1n<<BigInt(width-1)],[">>",signed?min:max,1n,(signed?min:max)>>1n],
      ["^",max,1n,max^1n]
    ]) {
      const name="calc"+serial++
      functions+=`${name}(x:${type},y:${type})=x${op}y;\n`
      value(`${name}(${a},${b})`,answer,width)
      value(literal(a)+op+literal(b),answer,width)
    }
    for(const [op,a,b,code] of [
      ["+",max,1n,75],["-",min,1n,75],["*",max,2n,75],
      ["/",max,0n,76],["%",max,0n,76],
      ...(signed?[["/",min,-1n,75],["*",min,-1n,75]]:[])
    ]) {
      const name="bad"+serial++
      functions+=`${name}(x:${type},y:${type})?=bits(x${op}y);\n`
      word(`${name}(${a},${b}) catch e=>e`,code)
      if(type!=="u32" || code!==76)invalid.push(["main=bits("+literal(a)+op+literal(b)+");",code===75?/integer overflow/:/zero divisor/])
    }
  }
  functions+=`
    mixed(a:i32,b:u32)=a+b;
    precise(a:i32,b:f64)=a+b;
    widen(a:i64)=a;
    toByte(a:i128)?=u8.cast(a);
    base=i128(-170141183460469231731687303715884105728);
    quot=base/3;
    tiny=f16.cast(5.9604644775390625e-8);
    negzero=-0.0;
    plus(a:f16,b:f16)=a+b;
    times(a:f32,b:f32)=a*b;
    ratio(a:f64,b:f64)=a/b;
    choose(x:f64,y:f64)={x!=x=>7;x==y=>9;x<y=>1;0;}
  `
  value("mixed(-1,4294967295)",4294967294n,64)
  value("mixed(-1,0)",-1n,64)
  value("precise(1,0.5)",0x3ff8000000000000n,64)
  value("widen(i8(-128))",-128n,64)
  value("quot",-(1n<<127n)/3n,128)
  value("toByte(256) catch e=>u8(42)",42n,8)
  value("2147483648",2147483648n,64)
  value("-9223372036854775809",-9223372036854775809n,128)
  value("f32.cast(16777217)",0x4b800000n,32)
  value("negzero",1n<<63n,64)
  value("tiny",1n,16)
  value("f16.cast(1.00048828125)",0x3c00n,16)
  value("f16.cast(1.00048828125000000000000000000000001)",0x3c01n,16)
  value("plus(1.0,0.00048828125)",0x3c00n,16)
  value("plus(f16.fromBits(0x3c01),0.00048828125)",0x3c02n,16)
  value("plus(65504.0,65504.0)",0x7c00n,16)
  value("times(0.5,f32.fromBits(1))",0n,32)
  value("times(-0.0,2.0)",0x80000000n,32)
  value("times(0.0,f32.fromBits(0x7f800000))",0x7fc00000n,32)
  value("ratio(1.0,-0.0)",0xfff0000000000000n,64)
  value("ratio(1.0,3.0)",0x3fd5555555555555n,64)
  value("ratio(0.0,0.0)",0x7ff8000000000000n,64)
  value("5e-324",1n,64)
  value("0.1+0.2",0x3fd3333333333334n,64)
  value("i32.cast(-42.875)",-42n,32)
  value("f64.cast(i64(9007199254740993))",0x4340000000000000n,64)
  // Compare the literal divisor path with an independent IEEE
  // division. Include the two normal exponent boundaries, a single-bit
  // mantissa change, exact half-way underflow, signed zero and NaN.
  for(const width of [32,64]){
    const wide = width===64
    const sig = wide?52n:23n
    const sign = 1n<<BigInt(width-1)
    const min = 1n<<sig
    const inf = sign-min
    const unit = (wide?1023n:127n)<<sig
    const nan = inf+(min>>1n)
    const data = Buffer.alloc(8)
    const num = bits=>{
      data.writeBigUInt64LE(bits)
      return wide ? data.readDoubleLE() : data.readFloatLE()
    }
    const typed = v=>"f"+width+".fromBits(0x"+v.toString(16)+")"
    for(const y of [0n,1n,min,unit-min,unit,unit+min,unit+min+1n,
                     inf-2n*min,inf-min,inf,sign,sign+unit+min,sign+min]){
      const name = "divisor"+(serial++)
      functions+=name+"(x:f"+width+")=x/"+typed(y)+";\n"
      for(const x of [0n,sign,1n,3n,sign+1n,min-1n,min,min+1n,unit+1n,
                       sign+unit,inf-1n,inf,inf+sign,inf+1n,nan+7n]){
        const quotient=num(x)/num(y)
        if(wide)data.writeDoubleLE(quotient)
        else data.writeFloatLE(quotient)
        const raw=wide?data.readBigUInt64LE():BigInt(data.readUInt32LE())
        value(name+"("+typed(x)+")",Number.isNaN(quotient)?nan:raw,width)
      }
    }
  }
  word("choose(negzero,0.0)",9)
  word("choose(ratio(0.0,0.0),0.0)",7)
  word("choose(-2.0,-1.0)",1)
  for(const expr of ["i64(1)+1.0","i128(1)+u128(2)","f32.fromBits(0)+i32(0)",
    "u64(1)+f64.fromBits(0)","1.0%2.0","1.0<<1","i32(1)+true"])
    invalid.push(["main=bits("+expr+");",/type mismatch/])
  invalid.push(["main=bits(170141183460469231731687303715884105728);",/out of range/],
    ["main=bits(i32.cast(1.0\/0.0));",/integer overflow/],
    ["f(v:u8)=v;main=bits(f(256));",/out of range/],
    ["a=i128(1);b=a\/0;main=0;",/zero divisor/],
    ["f(x:f32)=x;main=bits(f(16777217));",/out of range/],
    ["f(x:f64)=x;main=bits(f(9007199254740993));",/out of range/],
    ["main={x=0-u32.cast(1);bits(x);}",/integer overflow/],
    ["main={x=2147483647;y=x+1;bits(y);}",/integer overflow/],
    ["main=bits(-i8(-128));",/integer overflow/])
  for(const [src,pattern] of invalid)for(const compile of [directCompile,seedCompile]){
    assert.throws(()=>compile(src,"check"),pattern,src)
  }
  const programs=[
    [functions+"main={"+lines+"0;}",0,expected],
    ["x=-1;f(n:i32)=n;main={a=43;bits(f(a)+x);}",42,""],
    ["main={n=2147483648;bits(n,1);}",0,""],
    ["main={n=4294967295;v=n+1;bits(v,1);}",1,""],
    ["main={a=1;b=2;n=a-b;bits(n)&42;}",42,""],
    ["f(x:f32)=x;main=bits(f(16777218))&255;",1,""],
    ["buffer a[1]:i128; main={x:=i64(0);x->i8(-1);a[0]->x;bits(a[0],3)&42;}",42,""],
    ["f(x)?=1+42/x;main=f(0) catch e=>e;",76,""],
    ["f(x)?=6+42%x;main=f(5) catch e=>e;",8,""],
    ["f(x:i64)?=bits(i64(1)+i64(42)/x);main=f(0) catch e=>e;",76,""],
    ["f(a:i128)=a+1;main=bits(f(170141183460469231731687303715884105727));",null,""],
    ["show(x)={write x;0;}f(a:i64)?={defer show(65);defer show(66);a/0;}main=bits(f(1) catch e=>i64(42));",42,"BA"],
    ["f(a:i64)?=a+1;main=bits(f(9223372036854775807) catch e=>i64(42));",42,""],
    ["f(x:u64,y:u64)=x*y;main=bits(f(4294967296,4294967296));",null,""],
  ]
  for(const [src,status,out] of programs)for(const target of all)for(const release of [false,true]){
    const bytes=Buffer.from(directCompile(src,target,{release}))
    const label=target+" "+release+" "+src.slice(0,45)
    assert.deepEqual(bytes,Buffer.from(seedCompile(src,target,{release})),label)
    if(target==="wasm32"){
      if(status===null)assert.throws(()=>execute(bytes),WebAssembly.RuntimeError,label)
      else assert.deepEqual(execute(bytes),[status,Buffer.from(out)],label)
    }else{
      const result=machine(target,bytes)()
      assert.equal(result.status,status??71,label)
      assert.equal(result.stdout.toString(),out,label)
    }
  }
  console.log("ok ",expected.trim().split("\n").length,"numeric results,",invalid.length,"diagnostics, seven targets in both modes")
}
