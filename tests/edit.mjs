import { strict as assert } from "node:assert"
import { readFileSync as read, existsSync } from "node:fs"
import { openNativeSession } from "../tools/native-session.mjs"
import { openSession } from "../web/session.mjs"

const probe=read("tests/edit.jal","utf8")
const cases=[
  ["buffer data[4];fill(edit v:[u8])={v[0]->42;0;}main={do fill(edit data);data[0];}",42],
  ["buffer data[4];fill(edit v:[u8])={v[0]->42;0;}main={do fill(edit data[2..3]);data[2];}",42],
  ["buffer data[4];fill(edit v:[u8])={v[0]->42;0;}main={do fill(data);data[0];}",null],
  ["buffer data[4];fill(v:[u8])={v[0]->42;0;}main={do fill(edit data);data[0];}",null],
  ["buffer data[4];fill(v:[u8])=v.size;main=fill(edit data);",null],
  ["buffer data[4];fill(edit v:[u8])={v[0]->42;0;}main={a=data;do fill(edit a);data[0];}",null],
  ["buffer data[4];fill(edit v:[u8])={v[0]->42;0;}main={a=data;do fill(edit data);a[0];}",null],
  ["buffer data[4];fill(edit v:[u8])={v[0]->42;0;}main={a=data;x=a[0];do fill(edit data);data[0];}",42],
  ["buffer data[4];fill(edit v:[u8])={v[0]->42;data[0];}main=fill(edit data);",null],
  ["buffer data[4];load()=data[0];fill(edit v:[u8])={v[0]->42;load();}main=fill(edit data);",null],
  ["buffer data[4];buffer b[2];load()=data[0];fill(edit v:[u8])={v[0]->42;load();}main={do fill(edit b);b[0];}",42],
  ["buffer a[3];buffer b[3];exchange(edit x:[u8],edit y:[u8])={x[0]->y[0];0;}main={b[1]->42;do exchange(edit a[1..2],edit b[1..2]);a[1];}",42],
  ["buffer a[3];buffer b[3];exchange(edit x:[u8],edit y:[u8])={x[0]->y[0];0;}main=exchange(edit a,edit a);",null],
  ["buffer a[3];exchange(edit x:[u8],y:[u8])={x[0]->y[0];0;}main=exchange(edit a,a);",null],
  ["buffer a[3];exchange(x:[u8],edit y:[u8])={y[0]->x[0];0;}main=exchange(a,edit a);",null],
  ["record P(a,b);buffer a[4]:P;editRow(edit d:[P])={d[0]->P(20,22);d[0].b->d[0].b+1;0;}main={do editRow(edit a[2..4]);a[2].a+a[2].b-1;}",42],
  ["buffer a[7];editRow(edit d:[u8])={d[1:le32]->0x2a020304;0;}main={do editRow(edit a[2..7]);a[6];}",42],
  ["list a:u32;fill(edit v:[u32])={v[1]->42;0;}main={each i<4{a[]->i;}do fill(edit a[2..4]);a[3];}",42],
  ["buffer a[4];set(edit v:[u8])={v[0]->42;0;}f(edit y:[u8])=set(edit y[1..2]);main={do f(edit a[1..3]);a[2];}",42],
  ["buffer a[4];set(edit v:[u8])={u=v;v[0]->42;u[0];}main=set(edit a);",null],
  ["buffer a[4];set(edit v:[u8])={u=v;n=u[0];v[0]->n+42;v[0];}main=set(edit a);",42],
  ["buffer a[4];set(edit v:[u8])={v[0]->42;0;}f(edit y:[u8])={v=y;do set(edit y);v[0];}main=f(edit a);",null],
  ["buffer a[4];set(edit v:[u8])={v[0]->42;0;}f(y:[u8])=set(edit y);main=f(a);",null],
  ["buffer a[4];fill(edit v:[u8])={v.size==0=>42;v[0]->42;next edit v[1..v.size];}main={do fill(edit a);a[3];}",42],
  ["buffer a[4];fill(edit v:[u8])={v.size==0=>42;next v[1..v.size];}main=fill(edit a);",null],
  ["buffer a[4];fill(edit v:[u8])={v.size==0=>42;next edit a;}main=fill(edit a);",null],
  ["buffer a[4];fill(edit v:[u8])={u=v;each i<3{v[i]->u[i];}42;}main=fill(edit a);",null],
  ["snapshot a[4];fill(edit v:[u8])={v[0]->42;0;}main=fill(edit a);",null],
  ["buffer a[4];fill(edit v:[u8])={v[0]->42;0;}main={do fill(edit a);a[0];}",42],
  ["edit(value)=value;main=edit(42);",42],
  ["f(edit)=edit;main=f(42);",42],
  ["buffer a[4];buffer b[9];f(edit y:[u8])={copy a[1..3] into y[1];0;}main={a[2]->42;do f(edit b[2..5]);b[4];}",42],
  ["buffer a[4];buffer b[9];f(x:[u8],edit y:[u8])={copy x[1..3] into y[1];0;}main={a[2]->42;do f(a,edit b[2..5]);b[4];}",42],
  ["record R(x,y);buffer a[4]:R;buffer b[9]:R;f(edit y:[R])={copy a[1..3] into y[1];0;}main={a[2]->R(9,42);do f(edit b[2..5]);b[4].y;}",42],
  ["record R(x,y);buffer a[4]:R;buffer b[9]:R;f(x:[R],edit y:[R])={copy x[1..3] into y[1];0;}main={a[2]->R(42,9);do f(a,edit b[2..5]);b[4].x;}",42],
  ["record R(x,y);buffer a[6]:R;f(edit x:[R])={copy x[0..3] into x[1];0;}main={a[2]->R(42,9);do f(edit a[1..5]);a[3].x;}",42],
  ["list a:u32;f(edit x:[u32])={q=x[1..3];copy q into x;0;}main={each i<5{a[]->40+i;}do f(edit a[1..5]);a[1];}",42],
  ["list a:u32;f(edit x:[u32])={q=x[1..3];copy q into x;q.size;}main={each i<5{a[]->40+i;}do f(edit a[1..5]);a[1];}",null],
  ["buffer a[8];f(edit v:[u8])={do read into v[0..v.size];42;}main=f(edit a[1..3]);",42],
  ["buffer a[8];f(edit v:[u8])={q=v;do read into v[0..2];q.size;}main=f(edit a[1..3]);",null],
  ["buffer a[8];f(edit v:[u8])={v[0]->42;v.size;}main=f(edit a[1..3]);",2],
  ["buffer d[7];snapshot x[7];f(edit v:[u8])={copy x into v;v[0];}main={d[0]->42;x->copy d;d[0]->0;f(edit d);}",42],
  ["buffer a[2];unit(edit in:[u8])=0;main={q=a;do unit(edit a);q[0];}",null],
  ["buffer a[2];writeTo(edit in:[u8])={in[0]->42;0;} apply()=writeTo(edit a);main={q=a;do apply();q[0];}",null],
  ["buffer a[2];f(edit x:[u8])={read into x[0..2];}g(edit y:[u8])=f(edit y);main=g(edit a);",0],
  ["buffer a[4];f(edit x:[u8])={x.size->0;0;}main=f(edit a);",null],
  ["buffer a[4];f(edit x:[u8])={x[]->0;0;}main=f(edit a);",null],
  ["buffer a[4];f(edit x:[u8])={x->copy a;0;}main=f(edit a);",null],
  ["buffer a[4];f(edit x:[u8])={s=x;s[0]->0;0;}main=f(edit a);",null],
  ["buffer a[4];f(edit x:[u8])={s=x[1..2];s[0]->0;0;}main=f(edit a);",null],
  ["buffer a[4];f(edit x:[u8])={s=x[1..2];x[2]->0;s.size;}main=f(edit a);",null],
  ["buffer a[4];f(edit x:[u8])={s=x[1..2];i=s.size;x[2]->41;i+x[2];}main=f(edit a);",42],
  ["buffer a[4];f(edit x:[u8])={each i<4{s=x;x[i]->s[i]+10;}x[2];}main=f(edit a);",10],
  ["buffer a[4];f(edit x:[u8])={s=x;each i<4{x[i]->s[i]+10;}x[2];}main=f(edit a);",null],
  ["buffer a[4];f(edit x:[u8])={s=x;each i<4{each j<2{x[i]->s[j]+10;}}x[2];}main=f(edit a);",null],
  ["buffer a[4];f(edit x:[u8])={s=x;each i<4{do s[i];}x[0]->42;x[0];}main=f(edit a);",42],
  ["buffer a[4];f(edit x:[u8])={s=x;do s[2];each i<4{x[i]->42;}x[2];}main=f(edit a);",42],
  ["buffer a[4];f(edit x:[u8])={s=x;each i<4{do x[1];}x[0]->42;s[1];}main=f(edit a);",null],
  ["buffer a[4];g(x:[u8],edit y:[u8])=0;f(edit v:[u8])=g(v,edit v);main=f(edit a);",null],
  ["buffer a[4];g(edit x:[u8],y:[u8])=0;f(edit v:[u8])=g(edit v,v);main=f(edit a);",null],
  ["buffer a[4];g(edit x:[u8],edit y:[u8])=0;f(edit v:[u8])=g(edit v[0..1],edit v[1..2]);main=f(edit a);",null],
  ["buffer a[4];g(edit x:[u8])={x[0]->42;1;}f(edit v:[u8])={v[1]->g(edit v);42;}main=f(edit a);",null],
  ["buffer a[4];g(edit x:[u8])={x[0]->42;1;}f(edit v:[u8])={q=v;do g(edit v);q[1];}main=f(edit a);",null],
  ["buffer a[4];readA()=a[0];f(edit x:[u8])={x[0]->3;readA();}main=f(edit a);",null],
  ["buffer a[4];h()=a[0];readA()=h();f(edit x:[u8])={x[0]->3;readA();}main=f(edit a);",null],
  ["buffer a[4];readA()=a[0];f(edit x:[u8],n)={x[0]->3;n;}main=f(edit a,readA());",null],
  ["buffer a[4];f(edit x:[u8],n)={x[0]->3;n;}main=f(edit a,a[1]);",null],
  ["buffer a[4];f(edit x:[u8],n)={x[0]->3;n;}main={n=a[1];f(edit a,n);}",0],
  ["buffer a[4];buffer b[4];g(edit x:[u8])={x[0]->42;1;}f(edit x:[u8],n)={x[0]->n;0;}main={do f(edit a,g(edit b));a[0]+b[0]-1;}",42],
  ["buffer a[4];buffer b[4];f(edit x:[u8],edit y:[u8])={q=x;y[0]->42;q[0]+y[0];}main=f(edit a,edit b);",42],
  ["buffer a[4];buffer b[4];f(edit x:[u8],edit y:[u8])={y.size==0=>42;next edit y,edit x;}main=f(edit a,edit b);",null],
  ["buffer a[4];buffer b[4];f(edit x:[u8],y:[u8])={y.size==0=>42;next edit x,x;}main=f(edit a,b);",null],
  ["buffer a[4];buffer b[4];f(edit x:[u8],y:[u8])={y.size==0=>42;next edit x,y[1..y.size];}main=f(edit a,b);",42],
  ["list a;readA()=a.size;f(edit x:[u8])=readA();main=f(edit a);",null],
  ["list a;f(edit x:[u8])={a[]->1;42;}main=f(edit a);",null],
  ["list a;f(edit x:[u8]) noalloc={x[0]->42;x[0];}main={a[]->41;f(edit a);}",42],
  ["list a;f(edit x:[u8])? noalloc={x.size==0=>fail 42;x[0];}main noalloc=f(edit a)?;",42],
  ["buffer a[4];module M { f(edit x:[u8])={x[2]->42;x[2];}}main=M.f(edit a);",42],
  ["buffer a[4];module M { f(edit x:[u8])={x[2]->42;x[2];}}main=M.f(a);",null],
  ["buffer a[4];g(edit x:[u8])={x[0]->42;0;}main={v=a[0..2];do g(edit v[0..1]);v[0];}",null],
  ["buffer a[4];f(edit x:[u8])=x.size;main=f(edit a[0]);",null],
  ["buffer a[4];f(edit x:[u8])=x.size;main=f(edit (a));",null],
  ["buffer a[4];f(edit x:[u8])=x.size;main=f(edit a[0..4]);",4],
  ["buffer a[4];f(edit x:u32)=x;main=f(1);",null],
  ["buffer a[4];f(edit x)=x;main=f(1);",null],
  ["buffer a[4];f(x)=x;main=f(edit a);",null],
  ["buffer a[4];f(edit x:[u8])=x.size;main=f(a[1..3]);",null],
  ["buffer a[4];f(edit x:[u32])=x.size;main=f(edit a[1..3]);",null],
  ["buffer a[4];f(edit x:[u8])=x.size;main={x=42;f(edit x);}",null],
  ["buffer a[4];f(edit x:[u8])=x.size;main=f(edit missing);",null],
  ["buffer a[4];f(edit x:[u8])=x.size;main=f(edit a[4..4]);",0],
  ["buffer a[1];f(edit x:[u8],n)={x[0]->n;x[0];}main=f(edit a,42);",42]
]

const ids=n=>Array.from({length:n},(_,i)=>"v"+i)
for(const n of [31,32,33]) {
  const globals=ids(Math.min(n,32)).map((_,i)=>"buffer x"+i+"[1];").join("")
  const params=ids(n).map(v=>"edit "+v+":[u8]").join(",")
  const args=ids(n).map((_,i)=>"edit x"+i).join(",")
  const assign="set("+params+")={v"+(n-1)+"[0]->42;0;}"
  const entry=n===33?"0;":"{do set("+args+");x"+(n-1)+"[0];}"
  cases.push([globals+assign+"main="+entry,n===33?null:42])
}

const widths=[1,2,3,4,7,16,31,32,63,64,65,95,125,126,127]
function wide(n) {
  return "record R("+ids(n).join(",")+");buffer rows[3]:R;"+
         "put(edit r:[R])={r[0]->R("+ids(n).map((_,i)=>41+n-i).join(",")+");0;}"+
         "main={do put(edit rows[2..3]);rows[2].v"+(n-1)+";}"
}

const sequence=(n,first)=>Array.from({length:n},(_,i)=>first+i)
const original=Buffer.from([77,...sequence(12,20),6,...sequence(6,10).flatMap(i=>[i,i+100]),8,...sequence(8,60),78])
function oracle([mode,start,end,pos,...tail]) {
  const next=Buffer.from(original)
  const bytes=next.subarray(1,13),rows=next.subarray(14,26),words=next.subarray(27,35)
  let prefix=[]
  if(mode===0 || mode===1 || mode===5) {
    if(start>end || end>(mode===5?4:mode===1?7:6) || pos+end-start>(mode===5?4:7))return null
    if(mode===0)bytes.set(sequence(end-start,101+start),2+pos)
    if(mode===1)bytes.copyWithin(3+pos,3+start,3+end)
    if(mode===5)rows.set(sequence(end-start,52+start).flatMap(i=>[i,i+100]),2*(1+pos))
  } else if(mode===2) {
    if(start>3)return null
    bytes.writeUInt32LE(0x2a0314fb,3+start)
  } else if(mode===3) {
    if(start>=3)return null
    rows.set([135,90],2*(2+start))
  } else if(mode===4) {
    if(start>=4)return null
    words[2+start]=254
  } else if(mode===6) {
    if(start>end || end>6)return null
    const available=pos===undefined?[]:[pos,...tail].slice(0,end-start)
    bytes.set(available,3+start)
    prefix=[available.length]
  } else if(mode===7) {
    if(start>end || end>12)return null
    for(let i=start;i<end;++i)bytes[i]++
  } else {
    assert.equal(mode,8)
    if(start>end || end>12)return null
    if(start<end)bytes[start]=222
    prefix=[start===end?65:74]
  }
  return Buffer.from([...prefix,...next])
}

export async function verifyEdits({all,build,compile,execute,format,host,run,source,
                                      directCompile,seedCompile,selfWasm,nativeCompiler}) {
  for(const [text,expected] of cases) {
    if(expected===null) {
      let message
      assert.throws(()=>directCompile(text),e=>{message=e.message;return e instanceof SyntaxError},text)
      assert.throws(()=>seedCompile(text),e=>e instanceof SyntaxError && e.message===message,text)
    } else for(const release of [false,true]) {
      const image=build(text,"wasm32",{release})
      assert.deepEqual(image,Buffer.from(compile(text,"wasm32",{release})))
      assert.equal(execute(image)[0],expected,text)
    }
  }
  for(const width of widths) {
    const text=wide(width)
    for(const target of all) {
      const image=build(text,target,{release:true})
      format(target,image)
      assert.deepEqual(image,Buffer.from(compile(text,target,{release:true})))
      if(target==="wasm32")assert.equal(execute(image)[0],42)
    }
  }

  let streams=0,traps=0,native=0,rotations=0,responses=0
  for(const [name,text] of [["edit",probe],["rotate",source("rotate")]]) {
    for(const target of all)for(const release of [false,true]) {
      const image=build(text,target,{release})
      format(target,image)
      assert.deepEqual(image,Buffer.from(compile(text,target,{release})))
      if(host===target && release && existsSync("bin/"+name))assert.deepEqual(image,read("bin/"+name))
    }
  }

  for(const release of [false,true]) {
    const rotate=build(source("rotate"),"wasm32",{release})
    for(const count of [-1,0,1,2,3,15,64,255])for(const n of [0,1,2,3,17,255,256,4095,4096,4097]) {
      if(count<0 && n>0)continue
      const data=Buffer.from(sequence(n,0).map(i=>(i*31+7)&255))
      const request=count<0?Buffer.alloc(0):Buffer.from([count,...data])
      const k=n>0?count%n:0
      const status=count<0?65:n>4096?75:0
      const expected=status?Buffer.alloc(0):Buffer.concat([data.subarray(k),data.subarray(0,k)])
      assert.deepEqual(execute(rotate,request),[status,expected])
      if(release && existsSync("bin/rotate")) {
        assert.deepEqual(run("bin/rotate",request,status).stdout,expected)
        native++
      }
      rotations++
    }
    let input,offset,output
    const app=new WebAssembly.Instance(new WebAssembly.Module(build(probe,"wasm32",{release})),
      {env:{read:()=>input[offset++]??256,write:x=>output.push(x&255)}})
    function invoke(request) {
      input=request
      offset=0
      output=[]
      assert.equal(app.exports.main(),0,request.join(","))
      return Buffer.from(output)
    }
    function trial(request) {
      const expected=oracle(request)
      if(expected===null) {
        assert.throws(()=>invoke(request),WebAssembly.RuntimeError,request.join(","))
        assert.deepEqual(output,[],request.join(","))
        assert.deepEqual(invoke([99]),original,request.join(","))
        traps++
      } else assert.deepEqual(invoke(request),expected,request.join(","))
      if(release && existsSync("bin/edit") && streams%57===0) {
        const result=run("bin/edit",Buffer.from(request),expected===null?71:0)
        assert.deepEqual(result.stdout,expected??Buffer.alloc(0))
        native++
      }
      streams++
    }
    const points=[...sequence(9,0),255]
    for(const mode of [0,1,5])for(const start of points)for(const end of points)for(const pos of points)
      trial([mode,start,end,pos])
    for(const mode of [2,3,4])for(const i of points)trial([mode,i])
    for(const start of points)for(const end of points)for(const tail of [[],[1],[0,253,255,19,42,90,233]])
      trial([6,start,end,...tail])
    for(const mode of [7,8])for(const start of [...sequence(14,0),255])for(const end of [...sequence(14,0),255])
      trial([mode,start,end])
  }

  const wasm=await WebAssembly.compile(selfWasm)
  for(const target of all) {
    const sessions=[await openSession(wasm,target)]
    if(nativeCompiler)sessions.push(openNativeSession(target))
    for(const session of sessions) {
      let text="buffer a[4];buffer b[4];lookup()=b[0];via()=lookup();put(edit v:[u8])={v[0]->42;via();}main={do put(edit a);a[0];}"
      function check(result,value) {
        assert.deepEqual(Buffer.from(result.bytes),build(text,target))
        if(target==="wasm32")assert.equal(execute(result.bytes)[0],value)
        responses++
      }
      async function replace(from,to,value) {
        const at=text.indexOf(from)
        assert(at>=0)
        const result=await session.edit(at,from.length,to)
        text=text.replace(from,to)
        check(result,value)
      }
      try {
        check(await session.compile(text),42)
        await assert.rejects(replace("b[0]","a[0]"),/conflicts/)
        check(await session.repeat(),42)
        await replace("42","91",91)
        await assert.rejects(replace("edit a","a"),/match edit/)
        check(await session.repeat(),91)
        await assert.rejects(replace("edit v","v"),/read-only|writable/)
        check(await session.repeat(),91)
        await assert.rejects(replace("edit a","edit b"),/conflicts/)
        check(await session.repeat(),91)
        await replace("b[0]","0",91)
        await replace("edit a","edit b",0)
        await replace(";a[0];",";b[0];",91)
        await assert.rejects(replace("lookup()=0","lookup()=b[1]"),/conflicts/)
        check(await session.repeat(),91)
        await replace("edit b","edit b[1..4]",0)
        await replace(";b[0];",";b[1];",91)
        await assert.rejects(replace("do put(edit b[1..4]);b[1]","old=b;do put(edit b[1..4]);old[1]"),/conflicts/)
        check(await session.repeat(),91)
      } finally {await session.close()}
    }
  }
  console.log("ok ",cases.length,"edit programs,",widths.length,"record widths,",streams,
              "edit streams,",traps,"unchanged states after traps,",rotations,"rotations,",native,
              "native runs,",responses,"incremental comparisons")
}
