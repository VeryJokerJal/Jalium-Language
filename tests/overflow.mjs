// Check source semantics independently of the compiler's JIR and folding.
import { strict as assert } from "node:assert"
import { machine } from "./isa/host.mjs"

export function verifyOverflow({ all, directCompile, seedCompile }) {
  const invalid = [
    "x=4294967295 +\n 1; main=x;",
    "main=0 -\n 1;",
    "main=(65536 *\n 65536) * 0;",
    "f()?= -\n 1;main=f()?;",
    "x= -\n u32.cast(1);main=x;",
    "main={v:=0;v->1 -\n (1+1);v;}"
  ]
  for (const source of invalid) for (const compile of [directCompile, seedCompile]) {
    assert.throws(() => compile("// leading line\n"+source,"check"), /line 2: integer overflow/,source)
  }

  const cases = [
    // Merging adjacent u32 updates is safe only when successful
    // completion proves that no intermediate value could have failed.
    ["f(a)={x:=a;x->x+40;x->x+2;x;}main=f(read);",[1],43],
    ["f(a)={x:=a;x->x-2;x->x-4;x;}main=f(read);",[48],42],
    ["f(a)={x:=a;x->x*2;x->x*3;x;}main=f(read);",[7],42],
    ["main={x:=read;x->x+0xfffffffe;x->x+2;x;}",[0],null],
    ["main={x:=read;x->x*0x10000;x->x*0x10000;x;}",[1],null],
    ["main={x:=read;x->x*0x10000;x->x*0x10000;x;}",[0],0],
    ["main={x:=read;x->x*0xffffffff;x->x*0;x;}",[2],null],
    ["main={x:=read;x->x+0xffffffff;x->x-0xffffffff;x;}",[1],null],
    ["main={x:=read;x->x+0xffffffff;x->x+%1;x;}",[1],null],
    ["main={x:=read;x->x+%0xffffffff;x->x+1;x;}",[1],1],
    ["main={x:=read;y:=read;x->x*3;y->y*2;x->x*5;x+y;}",[2,6],42],
    ["main={x:=read;x->x+23;write x;x->x+2;x;}",[42],67,"A"],
    ["main={x:=read;x->x+1;y=read;x->x+y;x->x+1;x;}",[4,36],42],
    ["f(a)?={x:=a;x->x*0x40000000;x->x*2;x;}main=f(read) catch e=>e;",[2],75],
    ["f(a)?={x:=a;x->x-7;x->x-6;x;}main=f(read) catch e=>e;",[12],75],
    ["f(a)?={x:=a;x->x+0x80000000;x->x+1;x;}main=f(0x7fffffff) catch e=>e;",[],75],
    ["log(x)={write x;0;}f(a)?={x:=a;x->x+1;defer log(65);x->x+2;x->x+3;x;}main=f(0xfffffffc) catch e=>e;",[],75,"A"],
    ["main={x:=read;when read==0 {x->x+17;}when true {x->x+4;}x;}",[38,1],42],
    ["main={x:=read;when read==0 {x->x+17;}when true {x->x+4;}x;}",[21,0],42],
    ["main={x:=read;x->x+1;when false {x->x+40;}x->x+2;x;}",[39],42],
    ["main={x:=read;y:=0;when true {y->x+2;x->y;}x+y;}",[19],42],
    ["main={x:=read;when true {y=x+1;x->y;}when true {y=x+2;x->y;}x;}",[39],42],
    ["f(a)={x:=a;x->x+4;x->x+3;x;}main={x:=read;when true {v=f(x);x->v;}when true {v=f(x);x->v;}x;}",[28],42],
    ["f(a)={x:=a;x->x+2;x->x+1;x;}g(a)?=f(a);main=g(0xfffffffe) catch e=>e;",[],null],
    ["main={x:=read;each i<3 {when true {x->x+1;}x->x+2;}x;}",[33],42],
    ["main={x:=read;when true {x->x*0xffffffff;}when true {x->x*0;}x;}",[2],null],
    ["main={x:=read;when true {x->x+0xffffffff;}when true {x->x+1;}x;}",[0],null],
    ["skip=false and 0-1==0;main={!skip=>42;1;}", [],42],
    ["main=read+%4294967295-%1*%4294967295;",[42],42],
    ["main={x:=read;x->x+4294967295;x->x-4294967295;x;}",[1],null],
    ["main={s:=4294967295;each i<read{s->s+1;}s;}",[1],null],
    ["main={do (read+4294967295)*0;42;}",[1],null],
    ["main={fit ?n-1==4294967295=>n;42;}",[],42],
    ["main={x:=42;y:=3;keep (x->4294967295+1)+(y->?) else x;0;}",[],42],
    ["f(x)?=-x;main=f(read) catch e=>e;",[1],75],
    ["f(x)?=x*0xffffffff;main=f(read) catch e=>e;",[0],0],
    ["f(x)?=x*read;main=f(0xffffffff) catch e=>e;",[0],0],
    ["f(x)?=x+1;main=f(4294967295)?;",[],75],
    ["f(x)?=x+1;main=f(read) catch e=>0;",[41],42],
    ["f(x)?=x;main=f(read-1) catch e=>42;",[0],null],
    ["f(x)?=x;g(x)?=f(x-1) catch e=>42;main=g(read) catch e=>e;",[0],75],
    ["f(x)=x-1;g(x)?=f(x);main=g(read) catch e=>e;",[0],null],
    ["buffer a[2];f(x)?={a[1]->x-1;0;}main={a[0]->4;a[1]->2;do f(read) catch e=>e;a[0]*10+a[1];}",[0],42],
    ["show(n)={write n;0;}f(x)?={defer show(65);defer show(66);x-1;}main=f(read) catch e=>e;",[0],75,"BA"],
    ["show(n)={write n;0;}f(x)={defer show(65);x-1;}main=f(read);",[0],null],
    ["arg(n)={write n;read;}sum(a,b,c)=a+b+c;f()?=sum(arg(65),arg(66)-1,arg(67));main=f() catch e=>e;",[1,0,1],75,"AB"]
  ]
  for (const [op,a,b,result] of [
    ["+",4294967294,1,4294967295],["+",4294967295,1,null],
    ["-",0,0,0],["-",0,1,null],["*",65535,65537,4294967295],
    ["*",65536,65536,null],["*",4294967295,4294967295,null]
  ]) {
    for (const channel of ["","?"]) {
      const suffix = channel ? " catch e=>e" : ""
      cases.push(["f(x,y)"+channel+"=x"+op+"y;main=f("+a+","+b+")"+suffix+";",[],
        channel && result===null ? 75 : result])
    }
  }
  let count=0
  for (const [src,input,want,output=""] of cases) for (const target of all) for (const release of [false,true]) {
    const label=target+" "+(release?"release ":"dev ")+src
    const image=Buffer.from(directCompile(src,target,{release}))
    assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release})),label)
    if (target==="wasm32") {
      const out=[]
      let at=0
      const app=new WebAssembly.Instance(new WebAssembly.Module(image),{env:{
        read:()=>input[at++]??256,write:b=>out.push(b&255)
      }})
      if (want===null) assert.throws(()=>app.exports.main(), WebAssembly.RuntimeError,label)
      else assert.equal(app.exports.main()>>>0,want,label)
      assert.equal(Buffer.from(out).toString(),output,label)
    } else {
      const run=machine(target,image)(Buffer.from(input))
      assert.equal(run.status,want===null?71:target.startsWith("windows")?want:want&255,label)
      assert.equal(run.stdout.toString(),output,label)
    }
    count++
  }
  console.log("ok ",count,"checked arithmetic runs, failure propagation, cleanup and traps")
}
