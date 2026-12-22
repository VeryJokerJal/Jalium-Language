import { strict as assert } from "node:assert"
import { machine } from "./isa/host.mjs"
import { openSession } from "../web/session.mjs"
import { openNativeSession } from "../tools/native-session.mjs"
import { readFileSync } from "node:fs"

// Keep the oracle independent of the compiler's 16-bit digit accumulator.
export async function verifyNumbers({all,directCompile,seedCompile,execute,selfWasm,nativeCompiler}) {
  const valid=[],invalid=[]
  for(const width of [8,16,32,64,128])for(const signed of [false,true]) {
    const name=(signed?"i":"u")+width
    const limit=1n<<BigInt(width-Number(signed))
    const min=signed?-limit:0n,max=limit-1n
    const literal=n=>name==="u32"?String(n):name+"("+n+")"
    const samples=[min,0n,max,42n]
    if(width>=64)samples.push(0x12345678abcdef01n)
    if(signed)samples.push(-1n)
    for(const n of samples)valid.push([name,width,literal(n),BigInt.asUintN(width,n)])
    if(name!=="u32")invalid.push("main=bits("+literal(min-1n)+");","main=bits("+literal(max+1n)+");")
  }
  for(const [width,bits] of [[16,10],[32,23],[64,52]]) {
    const sign=1n<<BigInt(width-1),inf=sign-(1n<<BigInt(bits))
    for(const pattern of [0n,sign,1n,inf-1n,inf,inf|sign,inf+1n])
      valid.push(["f"+width,width,"f"+width+".fromBits(0x"+pattern.toString(16)+")",pattern])
    invalid.push("main=bits(f"+width+".fromBits("+(sign*2n)+"));")
  }
  valid.push(["u128",128,"u128(0x1234_5678_9abc_def0_ffff_ffff_1111_2222)",0x123456789abcdef0ffffffff11112222n])
  valid.push(["i64",64,"i64(-0b1"+"0".repeat(63)+")",1n<<63n])
  let definitions="",body="",output=""
  for(const [i,[name,width,literal,raw]] of valid.entries()){
    definitions+="k"+i+"="+literal+";send"+i+"(x:"+name+")=x;back"+i+"(x:"+name+")?=send"+i+"(x);\n"
    body+="v"+i+"=back"+i+"(k"+i+")?;"
    for(let j=0;j<Math.ceil(width/32);j++) {
      body+="print "+(name==="u32"?"v"+i:"bits(v"+i+","+j+")")+";"
      output+=(raw>>BigInt(32*j)&0xffffffffn)+"\n"
    }
  }
  const program=definitions+"main={"+body+"0;}"
  const programs=[
    [program,output,0],
    ["main=f16(42);f16(x)=x;","",42],
    ["main={v=7;u64(v);}u64(x)=42;","",42],
    ["buffer xs[2]:u128;readBack(v:[u128])=v[1];main={xs[1]->u128(0x2a000000000000000000000000);bits(readBack(xs),3);}","",42],
    ["use Std.Math;module A{n=u64(4294967338);}main=Math.max(bits(A.n),7);","",42],
    ["f(x:i64)?={bits(x)!=0=>fail 23;x;}main=bits(f(i64(-1)) catch e=>i64(42));","",42],
    ["f(x:i128)?={x;}main=bits(f(i128(-1))?,2)&42;","",42]
  ]
  const stdlib=readFileSync("stdlib/Std.jalpkg")
  for(const [src,out,status] of programs)for(const target of all)for(const release of [false,true]) {
    const image=Buffer.from(directCompile(src,target,{release,stdlib}))
    const label=target+" "+(release?"release":"dev")+" "+src.slice(0,75)
    assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release,stdlib})),label)
    if(target==="wasm32")assert.deepEqual(execute(image),[status,Buffer.from(out)],label)
    else {
      const run=machine(target,image)()
      assert.equal(run.status,status,label)
      assert.equal(run.stdout.toString(),out,label)
    }
  }
  invalid.push("main=bits(i64(1),2);","main=bits(f32(0));","main=bits(u64(0x1_0000_0000_));",
    "f(n:i64)=n;main=bits(f(u64(1)));","main=bits(u16(65535)+u16(1));","main=bits(i32(-1),1);",
    "main=bits(i128(-170141183460469231731687303715884105729));","main=bits(u128(340282366920938463463374607431768211456));")
  for(const src of invalid){
    let error
    for(const compile of [directCompile,seedCompile])assert.throws(()=>compile(src,"check"),e=>{
      assert(e instanceof SyntaxError,src)
      if(error)assert.equal(e.message,error,src)
      error=e.message
      return true
    },src)
  }
  for(const session of [await openSession(selfWasm),...(nativeCompiler?[openNativeSession()]:[])]) {
    let text="f(x:u64)=x;main=bits(f(u64(4294967296)),1);"
    try {
      const check=result=>assert.deepEqual(Buffer.from(result.bytes),Buffer.from(directCompile(text)))
      check(await session.compile(text))
      for(const [a,b] of [["4294967296","0xffff_ffff_ffff_ffff"],["0xffff_ffff_ffff_ffff","42"]]){
        const at=text.indexOf(a)
        text=text.replace(a,b)
        check(await session.edit(at,a.length,b))
      }
      check(await session.repeat())
    } finally {await session.close()}
  }
  // Adding or removing the final nonconstant operation must also add or
  // remove the relocated kernel and repair earlier pending call sites.
  for(const target of all) {
    for(const session of [await openSession(selfWasm,target),...(nativeCompiler?[openNativeSession(target)]:[])]) {
      let body="i128(42)"
      const prefix="keepValue(x)=x;other(x:f64)=x;f(x:i128)="
      const suffix=";main=bits(f(21));"
      function check(result) {
        const expected=Buffer.from(directCompile(prefix+body+suffix,target))
        assert(Buffer.from(result.bytes).equals(expected),target+" incremental "+body)
      }
      try {
        check(await session.compile(prefix+body+suffix))
        for(const replacement of ["x*2","x+21","i128.cast(other(42.0))","i128(42)"]){
          const remove=body.length
          body=replacement
          check(await session.edit(prefix.length,remove,body))
        }
        check(await session.repeat())
      } finally {await session.close()}
    }
  }
  console.log("ok ",valid.length,"fixed-width bit patterns, 13 parameter types,",invalid.length,"negative cases and incremental builds")
}
