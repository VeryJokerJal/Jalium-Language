// The reference uses integer ratios, independently of the library's
// base-ten long division and digit-pair square root.
import { strict as assert } from "node:assert"
import { targets } from "../web/compiler.mjs"
import { machine } from "./isa/host.mjs"

const ten = n => 10n ** BigInt(n)
function significant(a,b,p,root=false) {
  const sign = a<0n ? "-" : ""
  if (a<0n) a = -a
  if (!a) return "0"
  let e = String(a).length - String(b).length
  if (a*ten(Math.max(-e,0)) < b*ten(Math.max(e,0))) e--
  const places = p-1-(root ? Math.floor(e/2) : e)
  const shift = root ? 2*places : places
  a *= ten(Math.max(shift,0))
  b *= ten(Math.max(-shift,0))
  let q = a/b
  if (root) {
    let hi=ten(p)
    q=0n
    while (hi-q>1n) {
      const mid=(q+hi)/2n
      if (mid*mid*b<=a) q=mid
      else hi=mid
    }
  }
  const delta = root ? 4n*a-(2n*q+1n)**2n*b : 2n*a-(2n*q+1n)*b
  if (delta>0n || delta===0n && (q&1n)) q++
  const s=String(q).padStart(places+1,"0")
  if (places<=0) return sign+s+"0".repeat(-places)
  return sign+(s.slice(0,-places)+"."+s.slice(-places)).replace(/\.?0+$/,"")
}

const imports = "use Std.Memory; use Std.Convert; use Std.Math;"
const arithmetic = imports + `
buffer left[4096];
buffer right[4096];
buffer out[9000];
decimal(x:Decimal)? noalloc = {
    n=Convert.formatDecimalInto(edit out,x)?;
    write out[0..n]; 0;
}
integer(x:BigInt)? noalloc = {
    n=Convert.formatBigIntInto(edit out,x)?;
    write out[0..n]; 0;
}
integers(op,a:BigInt,b:BigInt,p)? = {
    op=='+' => { v=a+b; integer(v)?; }
    op=='-' => { v=a-b; integer(v)?; }
    op=='*' => { v=a*b; integer(v)?; }
    op=='/' => { v=a/b; integer(v)?; }
    op=='%' => { v=a%b; integer(v)?; }
    op=='^' => { v=Math.powBigInt(a,p)?; integer(v)?; }
    r=Math.sqrtBigInt(a)?;
    integer(r)?;
}
run()? = {
    op=read; p=read; m=read*256+read; n=read*256+read;
    read into left[0..m]!=m => fail 65;
    read into right[0..n]!=n => fail 65;
    op<'a' => {
        a=Convert.parseBigInt(left[0..m])?;
        b=Convert.parseBigInt(right[0..n])?;
        integers(op,a,b,p)?;
    }
    x=Convert.parseDecimal(left[0..m])?;
    y=Convert.parseDecimal(right[0..n])?;
    op=='d' => { v=Math.divide(x,y,p)?; decimal(v)?; }
    op=='e' => { v=x/y; decimal(v)?; }
    op=='s' => { v=Math.sqrtDecimal(x,p)?; decimal(v)?; }
    op=='t' => { v=Math.sqrtExact(x)?; decimal(v)?; }
    op=='r' => { v=Math.round(x,p)?; decimal(v)?; }
    op=='p' => { v=Math.powDecimal(x,p)?; decimal(v)?; }
    op=='m' => { v=x*y; decimal(v)?; }
    op=='a' => { v=x+y; decimal(v)?; }
    op=='b' => { v=x-y; decimal(v)?; }
    decimal(x)?;
}
main={
    code=run() catch err=>err;
    Memory.liveBlocks()!=0 => 99;
    code;
}`

function oracle(image) {
  let input,at,output
  const app = new WebAssembly.Instance(new WebAssembly.Module(image),{env:{
    read:()=>input[at++]??256, write:b=>output.push(b)
  }})
  let count=0
  const check=(op,a,b,p,expected)=>{
    a=String(a); b=String(b)
    input=Buffer.concat([Buffer.of(op.charCodeAt(0),p,a.length>>8,a.length,b.length>>8,b.length),Buffer.from(a+b)])
    output=[]; at=0
    const status=app.exports.main()
    assert.deepEqual([status,Buffer.from(output).toString()],
      typeof expected==="number" ? [expected,""] : [0,String(expected)], [op,a.slice(0,80),b.slice(0,80),p].join(" "))
    count++
  }
  for (const [a,b] of [
    [0n,-3n],[-7n,3n],[5n,-17n],[-100000n,-33n],
    [ten(2048)-1n,79n],[-(ten(256)+1n),ten(126)+17n]
  ]) {
    for (const [op,result] of Object.entries({"+":a+b,"-":a-b,"*":a*b,"/":a/b,"%":a%b}))
      check(op,a,b,0,result)
  }
  check("^",-13,1,189,(-13n)**189n)
  check("R",ten(100)-1n,1,0,ten(50)-1n)
  check("R",-1,1,0,65)
  check("e","-0.005","0.04",0,"-0.125")
  check("e","1",2n**300n,0,"0."+String(5n**300n).padStart(300,"0"))
  check("e","1","0",0,65)
  check("e","1","7",0,76)
  check("t","0.000009",1,0,"0.003")
  check("t","-1",1,0,65)
  check("t","3",1,0,76)
  check("a","-0.0012","1.01",0,"1.0088")
  check("b","0","0.0007",0,"-0.0007")
  check("m","-12e-3","0.3",0,"-0.0036")
  check("p","-1.25",1,3,"-1.953125")
  check("p","1e-1000",1,0,"1")
  check("x","+000.012300e+4",1,0,"123")
  check("x","-0.0000",1,0,"0")
  check("x","1e999999999999",1,0,77)
  for (const bad of ["",".","+.1","1.","e3","1e-","1.0.0","1_0"," 1","0x12","1 ","NaN","Infinity"])
    check("x",bad,1,0,65)
  for (const op of ["d","r","s"]) check(op,1,1,0,65)
  for (const [n,v] of [["9.95","10"],["1.25","1.2"],["-1.35","-1.4"],["1.25001","1.3"],["999","1000"]])
    check("r",n,1,2,v)
  for (const p of [1,2,8,19,43,112]) {
    for (const [a,b] of [[-1n,8n],[2n,3n],[27n,20n],[ten(76)+137n,991n],[-77n,ten(92)+4n]]) {
      check("d",a,b,p,significant(a,b,p))
    }
    for (const [a,k] of [[2n,0],[15625n,4],[18225n,4],[103n,87],[ten(129)-1n,0]]) {
      check("s",a+"e-"+k,1,p,significant(a,ten(k),p,true))
    }
  }
  return count
}

// Compare raw words, including signed zero. Hosts without DataView Float16
// still run the fixed f16 rounding tests below.
function floatRoundTrips(compile,stdlib) {
  let state=27501
  function randomWord() {
    state=(Math.imul(state,1664525)+1013904223)>>>0
    return state
  }
  const totals=[]
  for (const width of [16,32,64]) {
    const view=new DataView(new ArrayBuffer(8))
    if (!view["getFloat"+width]) continue
    const t="f"+width, T=t.toUpperCase()
    const source=imports+`
      buffer buf[1200];
      run()?={
        k=read into buf[0..100];
        x=Convert.parse${T}(buf[0..k])?;
        print bits(x);
        ${width===64?"print bits(x,1);":""}
        m=Convert.format${T}Into(edit buf,x)?;
        y=Convert.parse${T}(buf[0..m])?;
        bits(x)!=bits(y) => fail 1;
        ${width===64?"bits(x,1)!=bits(y,1) => fail 2;":""}
        when x>${t}.cast(0) {
          v=Math.sqrt${T}(x)?;
          print bits(v);
          ${width===64?"print bits(v,1);":""}
        }
        0;
      }
      main={do run()?; Memory.liveBlocks();}
    `
    const image=compile(source,"wasm32",{stdlib,release:true})
    let input,at,out
    const app=new WebAssembly.Instance(new WebAssembly.Module(image),{env:{
      read:()=>input[at++]??256, write:b=>out+=String.fromCharCode(b)
    }})
    function words() {
      const lo=width===16 ? view.getUint16(0,true) : view.getUint32(0,true)
      return lo+"\n"+(width===64 ? view.getUint32(4,true)+"\n" : "")
    }
    let checked=0
    const count=width===16 ? 65536 : width===32 ? 3000 : 600
    for (let i=0;i<count;i++) {
      view.setUint32(0,width===16?i:randomWord(),true)
      view.setUint32(4,randomWord(),true)
      const value=view["getFloat"+width](0,true)
      if (!Number.isFinite(value)) continue
      input=Buffer.from(Object.is(value,-0)?"-0":String(value))
      at=0; out=""
      let expected=words()
      if (value>0) {
        view["setFloat"+width](0,Math.sqrt(value),true)
        expected+=words()
      }
      assert.equal(app.exports.main(),0,t+" "+input)
      assert.equal(out,expected,t+" "+input)
      checked++
    }
    totals.push(t+" "+checked)
  }
  console.log("ok  finite float round trips and positive roots, "+totals.join(", "))
}

export function verifyExact({compile,check,invalid,stdlib,execute,code}) {
  floatRoundTrips(compile,stdlib)
  let count
  const source=code("compat/numbers.jal")
  const output="0.3\n0.125\n76\n0.66666667\n76\n1.4142136\n170141183460469231731687303715884105729\n"
  for (const release of [false,true]) {
    count=oracle(compile(arithmetic,"wasm32",{stdlib,release}))
    for (const name of Object.keys(targets)) {
      const image=compile(source,name,{stdlib,release})
      if (name==="wasm32") assert.deepEqual(execute(image),[0,output])
      else if (name!=="check" && name!=="macos-system") {
        const run=machine(name,Buffer.from(image))()
        assert.equal(run.status,0,name)
        assert.equal(run.stdout.toString(),output,name)
      }
    }
  }
  // Managed operands on either side, nested temporaries, spelling and
  // failure cleanup. A typed binary float cannot be silently rounded.
  check(imports+`
    run()?={
      a=BigInt(-0xffff_ffff_ffff_ffff_ffff_ffff_ffff_ffff);
      b=u128(340282366920938463463374607431768211455)+a;
      b!=0 => 1;
      c=BigInt(1)+i128(-170141183460469231731687303715884105728);
      c!=BigInt(-170141183460469231731687303715884105727) => 2;
      d=-c;
      d!=BigInt(170141183460469231731687303715884105727) => 3;
      e=Decimal(0.1)+0.20000000000000000000000000000000000001;
      e!=Decimal(0.30000000000000000000000000000000000001) => 4;
      product=(BigInt(4)+1)*(Decimal(0.2)+0.3);
      product!=Decimal(2.5) => 5;
      root=Math.sqrtDecimal(Decimal(2),8)?;
      root!=Decimal(1.4142136) => 6;
      f=Math.clampDecimal(product,root,e+3)?;
      g=Math.maxDecimal(f,root);
      h=Math.minDecimal(g,e);
      h!=e => 7;
      alias=h;
      alias!=e => 8;
      0;
    }
    main={print run()?; Memory.liveBlocks();}
  `,0,"0\n")
  invalid("main={x=Decimal(1);y=x+f32(0.5);0;}",/type mismatch/)
  invalid("main noalloc={x=BigInt(1);0;}",/noalloc/)
  invalid("main={x=Decimal(0.1);x.key;}",/ownership/)
  const large="9".repeat(4096)
  check(imports+`
    buffer out[4100];
    run()?={
      x=${large};
      y=x+1;
      n=Convert.formatBigIntInto(edit out,y)?;
      write out[0..n];
      0;
    }
    main={do run()?;Memory.liveBlocks();}
  `,0,"1"+"0".repeat(4096))
  const failures=imports+`
    attempt()?={
      a=Decimal(1.25);
      b=Math.divide(Decimal(2)+a,Decimal(3),45)?;
      c=Math.sqrtDecimal(b,15)?;
      d=Math.powDecimal(c,3)?;
      text=Convert.formatDecimal(d)?;
      Memory.readAt(text,0)?;
    }
    main={
      do Memory.failAfter(read);
      print attempt() catch err=>err;
      print Memory.allocations();
      Memory.liveBlocks();
    }`
  for (const release of [false,true]) {
    const image=compile(failures,"wasm32",{stdlib,release})
    // Determine the successful allocation count before failing each site.
    const [status,text]=execute(image,Buffer.of(255))
    const [first,allocations]=text.trim().split("\n").map(Number)
    assert.equal(status,0)
    assert.equal(first,49)
    assert(allocations>0 && allocations<255)
    for (let i=0;i<allocations;i++)
      assert.deepEqual(execute(image,Buffer.of(i)),[0,"77\n"+i+"\n"])
  }
  let functions="",calls=""
  for (const t of ["u8","i8","i16","u16","i32","u64","i64","u128","i128","f16","f32","f64"]) {
    const T=t.toUpperCase()
    functions+=`
      test${T}()?={
        a=${t}.cast(2);
        b=${t}.cast(5);
        power=Math.pow${T}(a,4)?;
        power!=${t}.cast(16) => fail 1;
        lo=Math.min${T}(a,b);
        hi=Math.max${T}(a,b);
        clipped=Math.clamp${T}(power,lo,hi)?;
        clipped!=b => fail 2;
        r=Math.sqrt${T}(power)?;
        r!=${t}.cast(4) => fail 3;
        0;
      }
    `
    calls+=`do test${T}()?;`
  }
  check(imports+functions+"main={"+calls+"Memory.liveBlocks();}",0)
  check(imports+`
    buffer tiny[2];
    toInt()?={ x=Decimal(1.01); Convert.decimalToU32(x)?; }
    run()?={
      x=Decimal(1.01);
      tiny[0]->42;
      print Convert.formatDecimalInto(edit tiny,x) catch e=>e;
      print tiny[0];
      print toInt() catch e=>e;
      print bits(Convert.parseU8("256") catch e=>u8.cast(e));
      print Convert.parseU32("4294967296") catch e=>e;
      text=Convert.formatDecimal(x)?;
      print Memory.readAt(text,1)?;
      0;
    }
    main={do run()?; Memory.liveBlocks();}
  `,0,"75\n42\n76\n75\n75\n46\n")
  for (const signed of [false,true]) {
    let body="", expected=""
    for (const w of [8,16,32,64,128]) {
      const t=(signed?"i":"u")+w, T=t.toUpperCase()
      const value=signed ? -(2n**BigInt(w-1)) : 2n**BigInt(w)-1n
      body+=`
        a${w}=Convert.parse${T}("${value}")?;
        b${w}=Convert.${t}ToDecimal(a${w})?;
        c${w}=Convert.decimalToBigInt(b${w})?;
        d${w}=Convert.bigIntTo${T}(c${w})?;
        n${w}=Convert.format${t==="u32"?"":T}Into(edit buf,d${w})?;
        write buf[0..n${w}]; write 10;
      `
      expected+=value+"\n"
    }
    check(imports+`buffer buf[128]; run()?={${body}0;} main={do run()?; Memory.liveBlocks();}`,0,expected)
  }
  check(imports+`
    buffer buf[1200];
    run()?={
      x=Convert.parseF64("0.1")?;
      d=Convert.f64ToDecimal(x)?;
      n=Convert.formatDecimalInto(edit buf,d)?;
      write buf[0..n]; write 10;
      z=Convert.decimalToF64(d)?;
      x!=z => fail 1;
      m=Convert.formatF64Into(edit buf,f64.fromBits(1))?;
      tiny=Convert.parseF64(buf[0..m])?;
      print bits(tiny);
      mid=Convert.parseF16("1.00048828125")?;
      print bits(mid);
      small=Convert.parseF32("-0.0")?;
      print bits(small);
      root=Math.sqrtF64(2.0)?;
      print bits(root); print bits(root,1);
      large=Math.sqrtU128(u128(340282366920938463463374607431768211455))?;
      count=Convert.formatU128Into(edit buf,large)?;
      write buf[0..count]; write 10;
      0;
    }
    main={do run()?; Memory.liveBlocks();}
  `,0,"0.1000000000000000055511151231257827021181583404541015625\n1\n15360\n2147483648\n1719614413\n1073127582\n18446744073709551615\n")
  console.log("ok  exact numbers, "+count+" cases per mode and cross-target example")
}
