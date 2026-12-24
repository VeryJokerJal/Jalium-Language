// Reconstructed from the public R01–R17 descriptions. Expected answers are
// independent of both compilers. No program is allowed to print a partial
// answer silently, including on a failed assertion or arithmetic trap.
import {strict as assert} from "node:assert"
import {readFileSync} from "node:fs"
import {pathToFileURL} from "node:url"
import {machine} from "./isa/host.mjs"
import {verifyCommunityFrames} from "./community-dynamic.mjs"
import {verifyCommunityNumbers} from "./community-numbers.mjs"
import {openCompiler,targets} from "../web/compiler.mjs"
import {openSession} from "../web/session.mjs"
import {openNativeSession} from "../tools/native-session.mjs"

const read = file => readFileSync(new URL(file,import.meta.url))
const expected = JSON.parse(read("./community/expected.json"))
const extra = [
  // ABI variants, nested temporaries, catch, propagation and unwinding.
  ["mark(n)={print n;0;} d(a:i64,b:i64)?={defer mark(19);bits(a/b);} main={print d(7,0) catch e=>e;print d(i64(-9223372036854775808),-1) catch e=>e;print d(7,2) catch e=>e;0;}","19\n76\n19\n75\n19\n3\n",0],
  ["f(a:i64,b:i64)?=a/b; main={print f(7,0) catch e=>i64.cast(e);print f(7,-2) catch e=>i64.cast(e);0;}","76\n-3\n",0],
  ["record R(a,b,c,d,e,f,g);make(x:i64,y:i64)?=R(7,8,bits(x/y),1,2,3,4);main={k=make(7,0) catch e=>R(0,0,e,0,0,0,0);print k.c;0;}","76\n",0],
  ["record R(a,b,c,d,e,f,g);make(x:i64,y:i64)?=R(7,8,bits(x/y),1,2,3,4);main={k=make(7,2) catch e=>R(0,0,e,0,0,0,0);print k.c;0;}","3\n",0],
  ["step(a:i64,b:i64)?={q=a/b;r=a%b;print q;print r;0;} main={print step(7,-2) catch e=>e; print step(7,0) catch e=>e;print step(i64(-9223372036854775808),-1) catch e=>e;0;}","-3\n1\n0\n76\n75\n",0],
  ["pass(a:i64,b:i64)?=bits(a/b);main={print pass(7,0)?;0;}","",76],
  // In section 6.1 Jalium's inner bound stays at nine. Exercise both
  // that spelling and the decreasing bound used by the comparison.
  [read("./community/R07.jal").toString().replace("j < 9 - k", "j < 9"),"0\n1\n2\n3\n4\n5\n6\n7\n8\n9\n",0],
  ["record Pt(x,y);buffer ps[1]:Pt;main={ps[0]->Pt(3,4);print ps[0].x; print ps[0].y;ps[0].x->ps[0].x+1; print ps[0].x;0;}","3\n4\n4\n",0],
  ["main={a=i32(-7);print a;print a/i32(2);print bits(a/i32(2));0;}","-7\n-3\n4294967293\n",0],
  ["absw(n:i32) = { n < 0 => i32(0) - n; n }main={print absw(i32(-5));0;}","5\n",0],
  ["x:=1; inc()={x->x+1;0;}main [i = 0]={i==3=>x;do inc();print x;next i+1;}","2\n3\n4\n",4],
  ["mark(n)={print n;0;}fun()={defer mark(3);print 1;assert false;print 2;0;}main={do fun();print 8;0;}","1\n",57],
  ["value:=3;step()={value->value+1;value;}main={label done {each j<6 {each k<5 {k==2 and j==0=> jump done;do step();}}}print value;0;}","5\n",0],
  ["f()={print 5;i64.fromBits(read,read);}main={print bits(f());0;}","5\n7\n",0],
  ["buffer a[8];main={print bits(i64.fromBits(42,a[read:le32]));0;}","",null],
  ["main={a=~i32.cast(read);print a;print ~a;0;}","-8\n7\n",0],
  ["main={print i32.fromBits(0xffffffff);print i64.fromBits(0xffffffF9,0xffffffff);print u128.fromBits(1,2,3,4);0;}","-1\n-7\n316912650112397582603894390785\n",0],
  ["a=i32.fromBits(0x80000000);b=i64.fromBits(0,0x80000000); c:=i128.fromBits(0,0,0,0x80000000);main={print a;print b;print c;0;}","-2147483648\n-9223372036854775808\n-170141183460469231731687303715884105728\n",0],
  ["main={print i64.fromBits(read,read);0;}","8589934599\n",0],
  ["main={print ~i8(-1);print ~u8(0);print ~-3;print -i64.cast(read);0;}","0\n255\n2\n-7\n",0],
  ["f(a:i64,b:i64)?=bits(a%b);g(a:i64,b:i64)?=bits(a/b);main={print f(i64(-9223372036854775808),-1) catch e=>e;print g(i64(-9223372036854775808),-1) catch e=>e;print f(1,0) catch e=>e;print g(1,0) catch e=>e;0;}","75\n75\n76\n76\n",0],
  ["main={a=i64.fromBits(read,1);b=i64.fromBits(0,read);print a/b;print a%b;0;}","0\n4294967303\n",0],
  ["main={a=i64.fromBits(0,0x8000_0000);b=i64.cast(read)-8;print a/b;0;}","",null],
  ["main={a=i64.fromBits(0,0x8000_0000);b=i64.cast(read)-8;print a%b;0;}","",null],
  ["main={a=u64.fromBits(read,1);b=u64.fromBits(0,0);print a/b;0;}","",null],
  ["main={a=i64.fromBits(read,1);b=i64.fromBits(read,0);r=a%b;q=a/b;print q;print r;0;}","2147483651\n1\n",0],
  ["main={a=i64.fromBits(read,1);b=i64.fromBits(read,0);q=a/b;r=b%a;print q;print r;0;}","2147483651\n2\n",0],
  ["main={a:=i64.fromBits(read,1);b=i64.fromBits(read,0);a->a/b;r=a%b;print a;print r;0;}","2147483651\n1\n",0],
  ["buffer a[7];main={n=read;each i<n {x=a[i];y=a[i+1];when x>y {a[i]->y;a[i+1]->x;}}print 5;0;}","",null],
  ["buffer a[8];main={base=read;each i<0 {pos=base+i;x=a[pos];y=a[pos+1];when x>y {a[pos]->y;a[pos+1]->x;}}print 5;0;}","5\n",0],
  ["buffer a[8];main={base=read;each i<read {pos=base+i;x=a[pos];y=a[pos+1];when x>y {a[pos]->y;a[pos+1]->x;}}print 5;0;}","",null],
  ["buffer a[10]:u32;main={a[0]->2;a[1]->0xffff_ffff;a[2]->1;a[4]->9;n=read;each i<n {when a[i]<a[i+1] {t=a[i];a[i]->a[i+1];a[i+1]->t;}}each v in a {print v;}0;}","4294967295\n2\n1\n9\n0\n0\n0\n0\n0\n0\n",0],
  ["buffer a[10];main={a[0]->2;a[1]->7;a[4]->9;n=read;each i<n {x=a[i];y=a[i+1];when x>y {a[i]->y;a[i+1]->1;}}print a[3];print a[7];0;}","1\n1\n",0],
  ["main={assert true; assert read==7;print 1;assert read==0;print 2;0;}","1\n",57],
  ["main={print ~read;print ~3;print ~(3);print ~(-1);print -(-3);print ~u8(15);0;}","4294967288\n-4\n-4\n0\n3\n240\n",0],
  ["k=~(3);inv(a:i64)=~a;main={print k;print inv(-5);print i64(-9223372036854775808);print u64(18446744073709551615);print i128(-170141183460469231731687303715884105728);print u128(340282366920938463463374607431768211455);0;}","-4\n4\n-9223372036854775808\n18446744073709551615\n-170141183460469231731687303715884105728\n340282366920938463463374607431768211455\n",0],
  ["show(a:i32)={print a;print -a;0;}main={a=i32(-7);print a;print a/i32(2);print bits(a/i32(2));do show(-1);0;}","-7\n-3\n4294967293\n-1\n1\n",0],
  ["f(a:i128)={print a;print ~a;0;}main={do f(-170141183460469231731687303715884105728);do f(-4294967296);do f(4294967296);0;}","-170141183460469231731687303715884105728\n170141183460469231731687303715884105727\n-4294967296\n4294967295\n4294967296\n-4294967297\n",0],
  ["mark(x)={print x;0;}main={defer mark(9);label done {defer mark(4);label inside {defer mark(3);when read>1 {defer mark(2);jump done;}print 5;}print 6;}print 8;0;}","2\n3\n4\n8\n9\n",0],
  ["main={label found {each n<7 {n==3=>jump found;print n;}print 8;} print 9;0;}","0\n1\n2\n9\n",0],
  ["main={label out {when read==0{jump out;} assert true;read==2=>jump out;print 3;}print 4;0;}","4\n",0],
  ["main={label a {label b {jump b;print 2;}print 3;}label a {print 4;}0;}","3\n4\n",0],
  ["main={sum[i=0]={i==4=>i;label over {i%2==1 => jump over; print i;}next i+1;};print sum;0;}","0\n2\n4\n",0],
  ["g:=i64(-7);b:=true;flag()={g->g/2;b->false;0;}main={assert b;print g;do flag();assert !b;print g;0;}","-7\n-3\n",0],
  ["buffer ids[2]:u32; tick:=0;level:=i128(-88888888888888888888888);add(n)={tick->tick+n;level->level+1;0;}main={do add(read);print tick;print level;0;}","7\n-88888888888888888888887\n",0],
  ["add(a:u8,b:u8)=a+b;main={print add(200,100);0;}","",null],
  ["main={print u8(200)+%u8(100);print 0xffff_ffff+%1;0;}","44\n0\n",0],
  ["divide(x:i64,y:i64)={print x/y;print x%y;0;}main=divide(-i64.cast(read),i64.cast(read));","-3\n-1\n",0],
  ["raw:=7;a:=true;other:=i32(-8);writeBack(n)={raw->raw+n;a->!a;other->other+1;0;}main={do writeBack(read);assert !a;print raw;print other;0;}","14\n-7\n",0]
]
const invalid = [
  ["buffer b[1];main=read file;","expected into after read file"],
  ["buffer b[8];main={v=b;n=read file into b[0..8];v[0]+n;}","read-only view conflicts"],
  ["buffer b[1];main=read once;","expected into after read once"],
  ["buffer b[8];receive() pure=read once into b[0..8];main=receive();","pure computation"],
  ["buffer b[8];main={v=b;n=read once into v[0..8];n;}","read-only binding"],
  ["buffer b[8];main={v=b;n=read once into b[0..8];v[0]+n;}","read-only view conflicts"],
  ["main={print i64.fromBits(0);0;}","unexpected token"],
  ["main={print i32.fromBits(0,3);0;}","unexpected token"],
  ["main={print u64.fromBits(1,false);0;}","type mismatch"],
  ["main={print i64.fromBits(i32(0),1);0;}","type mismatch"],
  ["main={print i32.fromBits(1.0);0;}","type mismatch"],
  ["main={print -i32(-2147483648);0;}","integer overflow"],
  ["main={assert 1;0;}","type mismatch"],
  ["main={assert false 0;}","expected ;"],
  ["main={jump missing;0;}","enclosing label"],
  ["main={label done {print 1;} jump done;0;}","enclosing label"],
  ["main={label done {a={true=>jump done;0;};}0;}","same result"],
  ["main={label done {label done {jump done;}}0;}","duplicate name"],
  ["main={label stage {print stage;}0;}","enclosing label"],
  ["main={label stage {stage->1;}0;}","read-only binding"],
  ["k=2;main={k->5;0;}","read-only binding"],
  ["k:=false;main={k->1;0;}","type mismatch"],
  ["k:=1;k:=2;main=k;","duplicate name"],
  ["f()=0;k:=42;main=k;","mutable globals"],
  ["k:=read;main=0;","compile-time scalar"],
  ["buffer ps[4]:u32;main={ps[]->2;0;}","use list for append"],
  ["main={print ~true;0;}","type mismatch"],
  ["main={print ~f32.fromBits(1);0;}","type mismatch"],
  ["main={print u32(i32(-7)/i32(2));0;}","use u32.cast(x) for a checked conversion or bits(x)"],
  ["main={ print u32.cast(i32(-7)/i32(2));0;}","integer overflow"],
  ["k:=0;change() pure={k->1;0;}main={do change();k;}","pure computation"],
  ["k:=0;get() pure=k;main=get();","pure computation"]
]

function runWasm(bytes,input) {
  let i=0
  const out=[]
  const app=new WebAssembly.Instance(new WebAssembly.Module(bytes),{env:{
    read:()=>input[i++]??256,write:byte=>out.push(byte&255)
  }})
  return [app.exports.main()>>>0,Buffer.from(out)]
}

// Edits can add/remove the last reference to any formatter while leaving
// the other callers untouched. Stale call addresses corrupt a later edit.
async function formatterEdits(selfWasm,nativeCompiler,direct) {
  const module=await WebAssembly.compile(selfWasm)
  const factories=[target=>openSession(module,target)]
  if(nativeCompiler)factories.push(openNativeSession)
  for(const create of factories)for(const target of Object.keys(targets)){
    if(target==="check"||target==="macos-system")continue
    const session=await create(target)
    let src="f()={print i64(-10000000000);0;}g()={print u128(999999999999999999999);0;}"+
            "main={do f();do g();print i16(-43);0;}"
    const verify=result=>assert.deepEqual(Buffer.from(result.bytes),Buffer.from(direct(src,target)),target+" "+src)
    try{
      verify(await session.compile(src))
      for(const [a,b] of [["-10000000000","-10000000001"],["-43","43"],["i16(43)","i64(-300)"],
                         ["u128(999999999999999999999)","i32(-1)"],["-1)","-102)"],
                         ["i64(-300)","i128(-170141183460469231731687303715884105728)"],
                         ["i64(-10000000001)","100"],["print i32(-102);",""],
                         ["-170141183460469231731687303715884105728","-1"],["i128(-1)","1"],["100","i8(-128)"]]){
        const at=src.indexOf(a)
        assert(at>=0)
        src=src.slice(0,at)+b+src.slice(at+a.length)
        verify(await session.edit(at,a.length,b))
        verify(await session.repeat())
      }
    }finally{await session.close()}
  }
}

export async function verifyCommunity({directCompile,seedCompile,selfWasm,nativeCompiler}) {
  const input=Buffer.from([7,2])
  const sources=new Map()
  for(let i=1;i<=17;i++) {
    const id="R"+String(i).padStart(2,"0")
    const src=read("./community/"+id+".jal").toString()
    sources.set(id,src)
    assert(expected[id],id)
  }
  function reject(src,message,target="check",release=false) {
    let error
    for(const compile of [directCompile,seedCompile]) {
      assert.throws(()=>compile(src,target,{release}),e=>{
        assert(e instanceof SyntaxError,src)
        assert(e.message.includes(message),src+" "+e.message)
        if(error)assert.equal(e.message,error,src)
        error=e.message
        return true
      },src)
    }
  }
  function run(id,src,stdout,status,diagnostic,stdin) {
    for(const target of Object.keys(targets))for(const release of [false,true]) {
      const label=[id,target,release?"release":"dev"].join(" ")
      if(diagnostic) {reject(src,diagnostic,target,release);continue}
      const image=Buffer.from(directCompile(src,target,{release}))
      assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release})),label)
      if(target==="check"||target==="macos-system")continue
      if(target==="wasm32") {
        if(status===null)assert.throws(()=>runWasm(image,stdin),WebAssembly.RuntimeError,label)
        else assert.deepEqual(runWasm(image,stdin),[status,Buffer.from(stdout)],label)
      }else{
        const result=machine(target,image)(stdin)
        assert.equal(result.status,status??71,label)
        assert.equal(result.stdout.toString(),stdout,label)
      }
    }
  }
  for(const [id,src] of sources) {
    const {stdout,status,diagnostic}=expected[id]
    run(id,src,stdout,status,diagnostic,Buffer.alloc(0))
  }
  for(const [src,out,status] of extra)run(src.slice(0,42),src,out,status,null,input)
  for(const [src,diagnostic] of invalid)reject(src,diagnostic)
  // Fallible record results cross the short-return register boundary
  // and the short branch limit on x64. A partial payload is not usable.
  for(const n of [5,6,33]) {
    const fields=Array.from({length:n},(_,i)=>"n"+i)
    const args=Array(n-1).fill(1).join(",")
    const src=`record Set(${fields.join(",")});
      fill(a:i64,b:i64)?=Set(${args},bits(a/b));
      main={p=fill(9,0) catch e=>Set(${args},e); print p.n${n-1};0;}`
    run("recovered record "+n,src,"76\n",0,null,input)
    const neg=src.replace("fill(9,0)","fill(-9223372036854775808,-1)")
    run("overflow record "+n,neg,"75\n",0,null,input)
    run("negative divisor record "+n,src.replace("fill(9,0)","fill(-9,-1)"),"9\n",0,null,input)
  }
  verifyCommunityNumbers(run)
  await formatterEdits(selfWasm,nativeCompiler,directCompile)
  verifyCommunityFrames(directCompile,seedCompile,runWasm)
  // Keep the function body unchanged while editing the global prefix. A
  // stale entry frame would silently restore an earlier initializer.
  for(const session of [await openSession(selfWasm),...(nativeCompiler?[openNativeSession()]:[])]) {
    try {
      let text=sources.get("R09")
      const match=result=>assert.deepEqual(Buffer.from(result.bytes),Buffer.from(directCompile(text)),text)
      match(await session.compile(text))
      for(const [a,b] of [["42","5"],["5","900"],["900","42"]]) {
        const from=text.indexOf(a)
        text=text.replace(a,b)
        match(await session.edit(from,a.length,b))
      }
      for(const id of ["R13","R15","R01","R09"]) {
        text=sources.get(id)
        match(await session.compile(text))
        match(await session.repeat())
      }
    }finally{await session.close()}
  }
  console.log("ok  community 17/17, "+extra.length+" boundary programs, "+invalid.length+" diagnostics, dev/release, incremental edits")
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url) {
  const selfWasm=read("../bin/jalc.wasm")
  await verifyCommunity({selfWasm,directCompile:await openCompiler(selfWasm),
    seedCompile:await openCompiler(read("../bin/j0.wasm"),read("../bin/jalc.j0"))})
}
