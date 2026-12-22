import { strict as assert } from "node:assert"
import { readFileSync as read, existsSync } from "node:fs"
import { openNativeSession } from "../tools/native-session.mjs"
import { openSession } from "../web/session.mjs"

const cases = [
  ["buffer src[3];f(data:[u8])={s:=0;each i<data.size{s->s+data[i];}s;}main={src[0]->1;src[2]->41;f(src);}",42],
  ["buffer src[3];main={x:=0;x->src[read];x;}",null],
  ["buffer src[3];main={x:=0;x->src[read into src[0..1]];x;}",null],
  ["buffer src[3];idx()=1;main={x:=0;x->src[idx()];x;}",null],
  ["buffer src[3];main={x:=1;y:=0;src[0]->2;src[1]->40;x->src[y],y->src[x];x+y;}",42],
  ["record R(a,b);buffer rows[2]:R;main={rows[0]->R(21,21);x:=R(1,2);x->rows[0];x.a+x.b;}",42],
  ["record R(a,b);buffer rows[2]:R;main={rows[0]->R(20,40);x:=R(1,2);x.a->rows[0].b;x.a+x.b;}",42],
  ["buffer bytes[8];main={v=bytes[2..4];x:=2;bytes[2]->2;x->x+v[0];x;}",null],
  ["buffer bytes[8];main={v=bytes[2..4];x:=2;x->x+v[0];bytes[2]->40;x+bytes[2];}",42],
  ["buffer bytes[8];main={x:=2;x->bytes;x;}",null],
  ["buffer bytes[8];main={x:=2;x->bytes[0..4];x;}",null],
  ["buffer b[7]; f(v:[u8])=v[0]+v.size; main={b[0]->35;f(b);}",42],
  ["buffer b[7]; f(v:[u8])=v[0]+v.size; main={b[1]->37;f(b[1..6]);}",42],
  ["buffer b[7]; f(v:[u8])=v[0]+v.size; main={b[1]->37;q=b[1..6];f(q);}",42],
  ["buffer b[7];f(data:[u8])={v=data;w=v[1..4];w.size+w[1];}main={b[3]->39;f(b[1..6]);}",42],
  ["buffer b[7];f(data:[u8])=data.size;g(data:[u8])=f(data[1..data.size]);main=g(b);",6],
  ["buffer b[7];f(data:[u8])=data.size;g(data:[u8])=f(data);main=g(b);",7],
  ["buffer b[3];buffer a[7]:u32; f(data:[u32])=data[1]+data.size; main={a[3]->38;f(a[2..6]);}",42],
  ["buffer b[3];record R(x,y);buffer a[7]:R; f(data:[R])={r=data[0];data[1].x+r.y+data.size;} main={a[2]->R(1,12);a[3]->R(26,27);f(a[2..6]);}",42],
  ["buffer b[3];record R(x,y);buffer a[7]:R; f(data:[R])=data[2]; main={a[3]->R(42,27);f(a[1..6]).x;}",42],
  ["buffer b[8];f(v:[u8])={v.size==0=>42;next v[1..v.size];}main=f(b);",42],
  ["buffer b[8];f(v:[u8],s)={v.size==0=>s;next v[1..v.size],s+v[0];}main={b[2]->19;b[3]->23;f(b,0);}",42],
  ["buffer b[3];buffer a[7]:u32;buffer dest[5]:u32; f(data:[u32])={copy data[1..3] into dest[1];0;}main={a[3]->42;do f(a[1..6]);dest[2];}",42],
  ["buffer b[3];buffer a[7];buffer dest[5]; f(data:[u8])={copy data[1..3] into dest[1];0;}main={a[3]->42;do f(a[1..6]);dest[2];}",42],
  ["buffer a[7];buffer b[7];f(v:[u8],w:[u8])=v[2]+w[3];main={a[2]->2;b[3]->40;f(a,b);}",42],
  ["buffer a[7];f(v:[u8])={a[0]->2;v[0];}main=f(a);",null],
  ["buffer a[7];f(v:[u8])={v[0]->2;0;}main=f(a);",null],
  ["buffer a[7];f(v:[u8])={v[0];}main=f(a[0]);",null],
  ["buffer a[7];f(v:[u32])=v.size;main=f(a);",null],
  ["buffer a[7];f(v:[u8],b)=v[0];g()={a[0]->2;0;}main=f(a,g());",null],
  ["buffer a[7];f(v:[u8])=v[0];g()={a[0]->42;0;}main=f(a[g()..7]);",42],
  ["f(v:[u8])=v[0];main=1;",1],
  ["buffer a[7];f(v:[u8])=v[0:le32];main={a[2:le32]->42;f(a[2..6]);}",42],
  ["buffer a[7];f(v:[u8])={write from v[1..3];0;}main= f(a);",0],
  ["buffer a[7];f(v:[u8])={v.size==0=>0;next a[0..0];}main=f(a);",0],
  ["buffer a[7];f(v:[u8])={x=v[1..5];y=x;z=y[1..4];z[0]+z.size;}main={a[2]->39;f(a);}",42],
  ["module G{record P(x,y);}buffer b[4]:G.P;f(v:[G.P])=v[0].x;main={b[2]->G.P(42,3);f(b[2..3]);}",42],
  ["buffer a[7];buffer b[7];f(v:[u8])={b[1]->2;v[0];}main={a[0]->42;f(a);}",42],
  ["buffer a[7];buffer b[7];f(v:[u8])={b[1]->2;v[0];}g(v:[u8])=f(v[1..v.size]);main=g(b);",null],
  ["buffer a[7];buffer b[7];f(v:[u8])={b[1]->2;v[0];}g(v:[u8])=f(v[1..v.size]);main={a[1]->42;g(a);}",42],
  ["buffer a[7];buffer b[7];g(v:[u8])={v.size==0=>0;b[0]->1;next b[0..0];}main=g(a);",null],
  ["buffer a[7];f(v:[u8],x)=v[0];main=f(a,read into a[0..2]);",null],
  ["buffer a[7];f(v:[u8],x)=v[0];g(v:[u8])=v.size;main={a[0]->42;f(a,g(a));}",42],
  ["buffer a[7];f(v:[u8],x)=v[0];g(v:[u8])=v.size;main=f(a,g(a)+read into a[0..2]);",null],
  ["buffer a[7];buffer b[7]; f(v:[u8],x)=v[0];g()={b[0]->2;0;}main={a[0]->42;f(a,g());}",42],
  ["buffer a[7];f(v:[u8],x)=v[0];main=f(a[2..7],read into a[0..2]);",null],
  ["buffer a[7];f(v:[u8])=v[0];main={v=a[2..7];a[0]->0;f(v);}",null],
  ["buffer a[7];f(v:[u8])=v[0];main={v=a[2..7];s=f(v);a[0]->42;s+a[0];}",42],
  ["buffer a[7];f(v:[u8])=v[0];main={v=a[2..7];s=f(v);a[0]->42;f(v);}",null],
  ["buffer b[8]:u32;f(v:[u32])=v[0];main={b[0]->42;f(b);}",42],
  ["buffer b[8]:u32;f(v:[u32])=v[0];main={a=b;b[0]->42;f(a);}",null],
  ["buffer b[8]:u32;f(v:[u32])=v[0:le32];main=f(b);",null],
  ["buffer b[8]:u32;f(v:[u32])={write from v[0..2];0;}main=f(b);",null],
  ["buffer b[8]:u32;f(v:[u32])={copy b into v;0;}main=f(b);",null],
  ["buffer b[8]:u32;f(v:[u32])={x=v;x[0]->1;0;}main=f(b);",null],
  ["buffer b[8]:u32;f(v:[u32])=v;main=f(b);",null],
  ["buffer b[8]:u32;f(v:[u32])=v[0..2];main=f(b);",null],
  ["buffer b[8]:u32;f(v:[u32])=v[0];main=f(b[0]);",null],
  ["buffer b[8]:u32;main=f(b);f(v:[u32])=v[0];",null],
  ["buffer b[8]:u32;f(v:[u32])=v[0];main=f();",null],
  ["buffer b[8]:u32;f(v:[u32])=v[0];main=f(b,b);",null],
  ["record C(x,y);record D(x,y);buffer b[8]:C; f(v:[D])=v[0].x;main=f(b);",null],
  ["record C(x,y);record D(x,y);buffer b[8]:C; f(v:[C])={v[0].x->42;0;}main=f(b);",null],
  ["record C(x,y);buffer b[8]:C;f(v:[C])=v[0];g(v:[C])=f(v[1..3]);main={b[2]->C(1,42);g(b[1..6]).y;}",42],
  ["record C(x,y);buffer b[8]:C;f(v:[C])={v.size==1=>v[0];next v[1..v.size];}main={b[7]->C(1,42);f(b).y;}",42],
  ["record C(x,y);buffer b[8]:C;f(v:[C],c:C,n)={n==0=>c.x+c.y+v.size;next v[1..v.size],v[0],n-1;}main={b[2]->C(1,36);f(b,C(0,0),3);}",42],
  ["buffer b[8];f(v:[u8])={n=v.size;next v[1..n],0;}main=f(b);",null],
  ["buffer a[8];f(v:[u8])={next v[0];}main=f(a);",null],
  ["buffer a[8];f(v:[u8])={x:=v;0;}main=f(a);",null],
  ["buffer a[8];f(v:[u8])={copy v into a;0;}main=f(a);",null],
  ["buffer a[8];buffer b[8];f(v:[u8])={copy v into a;0;}main={b[3]->42;do f(b[3..5]);a[0];}",42],
  ["buffer a[8];buffer b[8];f(v:[u8])={copy v into a[2];0;}main={b[3]->42;do f(b[1..6]);a[4];}",42],
  ["buffer a[8];module G{f(v:[u8])=v.size;}main=G.f(a);",8],
  ["buffer a[8];f(v:[u8])=v.size;main={x=f(a);a[0]->42;f(a)+x;}",16],
  ["record R(a,b);buffer p[7]:R;module G{record R(a,b);f(v:[R])=v.size;}main=G.f(p);",null],
  ["record R(a,b);buffer p[7]:R;module G{f(v:[R])=v.size;}main=G.f(p);",7],
  ["buffer junk[9];buffer dest[8]:u32;buffer a[8]:u32; f(v:[u32])={copy v[1..4] into dest[3];0;}main={a[3]->42;do f(a[1..6]);dest[4];}",42],
  ["buffer junk[9];buffer a[8]:u32;buffer dest[8]:u32; f(v:[u32])={copy v[1..4] into dest[3];0;}main={a[3]->42;do f(a[1..6]);dest[4];}",42],
  ["buffer a[8];f(v:[u8])=v[0];main={n=f(a[2..3]);x=f(a);n+x;}",0],
  ["buffer a[8];f(v:[u8])=v[0];main={a[2]->40;a[1]->2;v=a[1..3];f(v[1..2])+f(v);}",42],
  ["buffer a[8];f(v:[])=1;main=f(a);",null],
  ["buffer a[8];f(v:[u16])=1;main=f(a);",null],
  ["buffer a[8];f(v:[u32)=1;main=f(a);",null],
  ["buffer a[8]:[u32];main=0;",null],
  ["buffer a[8];f(v:u8)=v;main=f(a[0]);",null]
]

// Use the highest owner bit and both ends of the parameter slot range.
for (const count of [61,62,63,64]) {
  const params = Array.from({length:count},(_,i)=>"p"+i+":[u8]").join(",")
  const args = Array.from({length:count},(_,i)=>i===0?"first":"last").join(",")
  const fn = "readEnds("+params+")=p0[0]+p"+(count-1)+"[1];"
  cases.push(["buffer first[2];buffer last[2];"+fn+
    "main={first[0]->11;last[1]->31;readEnds("+args+");}",count<64?42:null])
}
for(const count of [31,32]) {
  const owners = Array.from({length:count}, (_,i)=>"buffer a"+i+"[7];").join("")
  const last = "a" + (count-1)
  const call = `main={${last}[1]->42;value(${last}[1..4]);}`
  cases.push([owners+"value(v:[u8])=v[0];"+call,42])
  cases.push([owners+`value(v:[u8])={${last}[0]->0;v[0];}`+call,null])
}

const original = Buffer.from(Array.from({length:32},(_,i)=>100+i%4))
const data = Buffer.from([31,32,33,34,35,36,37,38])
const entry = i=>[i,17+i,31-i]
const probe=read("tests/view-arguments.jal","utf8")
const local=existsSync("bin/view-arguments")

export async function verifyViewArguments({all,build,compile,execute,format,host,run,
                                          directCompile,seedCompile,selfWasm,nativeCompiler}) {
  for (const [text,expected] of cases) {
    if (expected===null) {
      let message
      assert.throws(()=>directCompile(text),e=>{message=e.message;return e instanceof SyntaxError},text)
      assert.throws(()=>seedCompile(text),e=>e instanceof SyntaxError && e.message===message,text)
    } else for (const release of [false,true]) {
      const image=build(text,"wasm32",{release})
      assert.deepEqual(image,Buffer.from(compile(text,"wasm32",{release})))
      assert.equal(execute(image)[0],expected,text)
    }
  }
  for (const target of all) for (const release of [false,true]) {
    const image=build(probe,target,{release})
    format(target,image)
    assert.deepEqual(image,Buffer.from(compile(probe,target,{release})))
    if (release) {
      assert.deepEqual(image,build(probe.replace(/^buffer unused.*$/m,""),target,{release}))
      if (local && host===target) assert.deepEqual(image,read("bin/view-arguments"))
    }
  }

  let runs=0,native=0,traps=0,responses=0
  for (const release of [false,true]) {
    let input,offset,output
    const app=new WebAssembly.Instance(new WebAssembly.Module(build(probe,"wasm32",{release})),
      {env:{read:()=>input[offset++]??256,write:x=>output.push(x&255)}})
    function invoke(request,expected) {
      input=request
      offset=0
      output=[]
      if(expected===null) {
        assert.throws(()=>app.exports.main(),WebAssembly.RuntimeError)
        assert.equal(output.length,0)
        invoke([9],original)
        traps++
      } else {
        assert.equal(app.exports.main(),0)
        assert.deepEqual(Buffer.from(output),Buffer.from(expected),request.join(","))
      }
    }
    function trial(request,expected) {
      invoke(request,expected)
      if (release && local && (request[0]!==0 || runs%31===0)) {
        const result=run("bin/view-arguments",Buffer.from(request),expected===null?71:0)
        assert.deepEqual(result.stdout,Buffer.from(expected??""))
        native++
      }
      runs++
    }
    for(let a=0;a<=6;a++) for(let b=0;b<=6;b++) for(let dst=0;dst<=9;dst++) {
      const valid=a<=b && b<=5 && dst+b-a<=8
      const result=Buffer.from(original)
      if(valid) for(let i=a;i<b;i++)result.set(entry(i+2),4*(dst+i-a))
      trial([0,a,b,dst],valid?result:null)
    }
    for(let i=0;i<=9;i++) {
      const result=Buffer.from(original)
      if(i<=3)for(let j=0;j<5;j++)result[4*(i+j)+3]=2+j
      trial([1,i],i<=3?result:null)
      for(let j=0;j<=5;j++)trial([3,i,j],i<=j && j<=4?data.subarray(2+i,2+j):null)
      trial([4,i],i<2?data.readUInt32LE(2+i)+"\n":null)
      trial([5,i],i<4?entry(i+3):null)
      trial([6,i],i<5?[19+i]:null)
      trial([7,i],i<3?(0x80000004+i)+"\n":null)
    }
    trial([2],"208\n")
    for(const mode of [8,10,11,12])trial([mode],null)
    trial([13],"173\n194\n")
  }

  const wasm=await WebAssembly.compile(selfWasm)
  for (const target of all) {
    const sessions=[await openSession(wasm,target)]
    if(nativeCompiler) sessions.push(openNativeSession(target))
    for (const session of sessions) {
      let text="record P(x,y);buffer a[8]:P;buffer b[8]:P;f(v:[P])=v[1].x;main={a[3]->P(40,2);f(a[2..6]);}"
      function check(result,value) {
        assert.deepEqual(Buffer.from(result.bytes),build(text,target))
        if(target==="wasm32")assert.equal(execute(result.bytes)[0],value)
        responses++
      }
      try {
        check(await session.compile(text),40)
        for(const [from,to,value] of [["x,y","y,x",2],["v[1].x","v[1].y",40],["2..6","1..6",0],["v[1]","v[2]",40]]) {
          const at=text.indexOf(from)
          assert(at>=0)
          text=text.replace(from,to)
          check(await session.edit(at,from.length,to),value)
        }
        await assert.rejects(session.edit(text.indexOf(":[P]")+2,1,"u32"),SyntaxError)
        check(await session.repeat(),40)
        const body="v[2].y;"
        const start=text.indexOf(body)
        const replacement="{b[1]->P(5,8);v[2].y;}"
        text=text.replace(body,replacement)
        check(await session.edit(start,body.length,replacement),40)
        await assert.rejects(session.edit(text.indexOf("b[1]"),1,"a"),/conflicts/)
        check(await session.repeat(),40)
      } finally {await session.close()}
    }
  }
  console.log("ok ",cases.length,"view argument programs,",runs,"transfers and reads,",traps,
              "traps with intact destination,",native,"native runs,",responses,"incremental comparisons")
}
