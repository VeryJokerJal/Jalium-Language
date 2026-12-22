import { strict as assert } from "node:assert"
import { readFileSync as read, existsSync } from "node:fs"
import { openNativeSession } from "../tools/native-session.mjs"
import { openSession } from "../web/session.mjs"

const probe=read("tests/defer.jal","utf8")
const cases=[
  ["buffer a[2];set(x)={a[0]->x;0;}f()={defer set(42);0;}main={do f();a[0];}",42],
  ["buffer a[2];set(x)={a[0]->x;0;}main={when true{defer set(42);}a[0];}",42],
  ["buffer a[2];set(x)={a[0]->x;0;}main={v={defer set(42);a[0];};a[0]+v;}",42],
  ["buffer a[2];set(x)={a[0]->x;0;}main={v={defer set(42);defer set(1);0;};a[0];}",42],
  ["buffer a[2];set(x)={a[0]->x;0;}main={each i<43{defer set(i);}a[0];}",42],
  ["buffer a[2];set(x)={a[0]->x;0;}f(n)={defer set(n);n==42=>0;next n+1;}main={do f(0);a[0];}",42],
  ["buffer a[2];set(x)={a[0]->x;0;}f(n)?={defer set(n);fail 65;}main=f(42) catch e => a[0];",42],
  ["buffer a[2];set(x)={a[0]->x;0;}f(n)?={fail 65;}g(n)?={defer set(n);f(n)?;}main=g(42) catch e => a[0];",42],
  ["buffer a[2];set(edit v:[u8])={v[0]->42;0;}main={when true{defer set(edit a);}a[0];}",42],
  ["buffer a[2];set(edit v:[u8])={v[0]->42;0;}main={defer set(edit a);a[0];}",null],
  ["buffer a[2];get(v:[u8])=v[0];main={defer get(a);a[0]->42;0;}",null],
  ["main={defer missing();0;}",null],
  ["f()?=42;main={defer f();0;}",null],
  ["main={defer f();42;}f()=0;",null],
  ["record R(a,b);buffer a[1];set(r:R)={a[0]->r.b;r;}main={when true{defer set(R(2,42));}a[0];}",42],
  ["record R(a,b);buffer data[2];set(n)={data[0]->n;R(n,n);}f()={defer set(41);R(0,1);}main={p=f();data[0]+p.b;}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={do note(4);defer note(2);log[0];}",4],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={when true{defer note(2);defer note(4);}log[0];}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={when false{defer note(1);}when true{defer note(2);when true{defer note(4);}}log[0];}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={n:=2;when true{defer note(n);n->4;defer note(n);}log[0];}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={v={defer note(2);true=>{defer note(4);0;}0;};log[0];}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={v={defer note(2);do note(4);log[0];};log[0]+v;}",46],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={v={defer note(2);each i<4{defer note(i);i==0=>42;}0;};v+log[0]-2;}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={v [i=4]={defer note(i);i==2=>log[0];next 2;};log[0]+v;}",46],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={v [i=4,b=0]={defer note(i);i==2=>log[0];next keep (i -> 2) + (b -> ?) else 0;};log[0]+v;}",46],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={v [i=0]={defer note(2);when i==0{defer note(4);true=>1;}0;};log[0];}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={when true{defer note(2);when false{defer note(3);}do note(4);}log[0];}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={defer note(1);when true{defer note(2);defer note(4);}log[0];}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={when true{defer note(2);defer note(4);}a=log;do a[0];log[0];}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={v=log;when true{defer note(2);}v[0];}",null],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={v=log;defer note(2);v[0]+42;}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={v=log;defer note(2);false=>0;v[0]+42;}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={when true{defer note(2);defer note(4);};log[0];}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={when true{defer note(2);defer note(4)}log[0];}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={defer note(1) 42;}",null],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={defer note(1)?;42;}",null],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={defer note(1) catch e => 0;42;}",null],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={defer note(true);42;}",null],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={defer note();42;}",null],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={defer note(1,2);42;}",null],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={defer 2+3;42;}",null],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={defer log[0];42;}",null],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={defer note;42;}",null],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={defer note(2);}",null],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={defer note(2);stop 42;}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}main={when true{defer note(1);;do note(4);}42;}",null],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}f()={defer note(2);defer note(4);42;}main={v=f();v+log[0]-42;}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}f()={defer note(2);true=>{defer note(4);0;}0;}main={do f();log[0];}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}f()?={defer note(2);true=>{defer note(4);fail 65;}0;}main=f() catch e => log[0];",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}f()?={defer note(4);fail 65;}g()?={defer note(2);do f()?;0;}main=g() catch e => log[0];",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}f()?={defer note(4);fail 65;}g()?={defer note(2);defer note(f()?);0;}main=g() catch e => log[0];",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}f()?={defer note(4);fail 65;}g()?={defer note(2);yes={do f()?;0;};yes;}main=g() catch e => log[0];",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}f()?={defer note(4);fail 65;}g()?={defer note(2);yes=f() catch e=>0;yes;}main={do g()?;log[0];}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}f()?={defer note(4);fail 65;}g()?={defer note(2);1+f()?;}main=g() catch e => log[0];",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}f(n)={defer note(n);n==2=>0;next n-2;}main={do f(4);log[0];}",42],
  ["buffer log[3];note(n)={log[0]->log[0]*10+n;0;}f(n)={defer note(n);n==4=>0;f(n+2);}main={do f(2);log[0];}",42],
  ["record R(x,y);buffer a[2];note(v:R)={a[0]->v.y;R(7,8);}main={v:=R(7,42);when true{defer note(v);v.y->9;}a[0];}",42],
  ["record R(x,y);buffer a[2];note(v:R)={a[0]->v.y;R(7,8);}main={v={defer note(R(1,42));R(0,0);};a[0];}",42],
  ["record R(x,y);buffer a[2];note(v:R)={a[0]->v.y;R(7,8);}f()={defer note(R(1,40));R(1,2);}main={p=f();a[0]+p.y;}",42],
  ["record R(x,y);buffer a[2];note(v:R)={a[0]->v.y;R(7,8);}f()?={defer note(R(1,40));R(1,2);}main={p=f()?;a[0]+p.y;}",42],
  ["record R(x,y);buffer a[2];note(v:R)={a[0]->v.y;R(7,8);}f()?={defer note(R(1,40));true=>fail 2;R(1,2);}main={v=f() catch e=>R(a[0],e);v.x+v.y;}",42],
  ["buffer a[2];out()={a[0]->42;true;}main={when true{defer out();}a[0];}",42],
  ["buffer a[2];out()={a[0]->42;true;}main={when true{defer out();defer out();}a[0];}",42],
  ["buffer a[2];module Clean{release(n)={a[0]->n;0;}}main={when true{defer Clean.release(42);}a[0];}",42],
  ["buffer a[2];module Clean[T]{release(n:T)={a[0]->n;0;}}use Clean[u32] as X;main={when true{defer X.release(42);}a[0];}",42],
  ["buffer a[2];release(edit v:[u8],n)={v[0]->n;0;}main={when true{defer release(edit a[1..2],42);}a[1];}",42],
  ["buffer a[2];release(edit v:[u8],n)={v[0]->n;0;}main={defer release(edit a,42);a[0]->1;0;}",null],
  ["buffer a[2];buffer b[2];release(edit v:[u8])={v[0]->42;0;}main={defer release(edit a);b[0]->3;a[1]->4;0;}",null],
  ["buffer a[2];list b[2];release(edit v:[u8])={v[0]->42;0;}main={defer release(edit a);b[]->3;a[1]->4;0;}",null],
  ["buffer a[2];list b[2];release(edit v:[u8])={v[0]->42;0;}main={when true{defer release(edit a);b[]->3;}a[0];}",42],
  ["buffer a[2];list b[2];release(v:[u8])=v[0];main={defer release(a);b[]->3;a[1]->4;0;}",null],
  ["buffer a[2];readA()=a[1];release(edit v:[u8])={v[0]->42;readA();}main={defer release(edit a);0;}",null],
  ["buffer a[2];readA()=a[1];release(edit v:[u8])={v[0]->42;0;}main={defer release(edit a);readA();}",null],
  ["buffer a[2];readA()=a[1];release(edit v:[u8])={v[0]->42;0;}main={when true{defer readA();defer release(edit a);}a[0];}",42],
  ["buffer a[2];readA()=a[1];release(edit v:[u8])={v[0]->42;0;}main={defer release(edit a);defer readA();0;}",null],
  ["buffer a[2];release(v:[u8])=v[0];main={defer release(a);defer release(a);42;}",42],
  ["buffer a[2];release(edit v:[u8])={v[0]->42;0;}main={defer release(edit a);defer release(edit a);0;}",null],
  ["buffer a[2];release(edit v:[u8])={v[0]->42;0;}f(edit p:[u8])={defer release(edit p);0;}main={do f(edit a);a[0];}",42],
  ["buffer a[2];release(edit v:[u8])={v[0]->42;0;}f(edit p:[u8])={defer release(edit p);p[0];}main=f(edit a);",null],
  ["buffer a[2];release(v:[u8])=v[0];f(edit p:[u8])={defer release(p);p[0]->42;0;}main=f(edit a);",null],
  ["buffer a[2];buffer b[2];release(v:[u8])=v[0];f(edit p:[u8],edit q:[u8])={defer release(p);q[0]->1;p[0]->42;0;}main=f(edit a,edit b);",null],
  ["buffer a[2];buffer b[2];release(edit v:[u8])={v[0]->42;0;}f(edit p:[u8],edit q:[u8])={defer release(edit p);defer release(edit q);0;}main={do f(edit a,edit b);b[0];}",42],
  ["buffer a[2];release(edit v:[u8])={v[0]->42;0;}main={old=a;when true{defer release(edit a);}old[0];}",null],
  ["buffer a[2];release(edit v:[u8])={v[0]->42;0;}main={each x in a{defer release(edit a);}42;}",null],
  ["list a;put(x)={a[]->x;0;}main noalloc={defer put(42);0;}",null],
  ["list a;put(x)={a[]->x;0;}f()={defer put(42);0;}main noalloc=f();",null],
  ["list a[2];put(x)={a[]->x;0;}f()={defer put(42);0;}main noalloc={do f();a[0];}",42],
  ["main={defer=42;defer;}",42],
  ["defer(x)=x;main=defer(42);",42]
]

// The last field exercises both the largest capture and the status
// above a full 127-word result in the caller.
export function wideCleanup(n,canFail) {
  const fields=Array.from({length:n},(_,i)=>"f"+i)
  const last=fields.at(-1)
  const values=fields.map((_,i)=>i===n-1?40:i)
  return "record R("+fields+");buffer log[2];note(v:R)={log[0]->v."+last+";v;}"+
    "f()"+(canFail?"?":"")+"={defer note(R("+values+"));"+(canFail?"true=>fail 2;":"")+
    "R("+fields.map(()=>2)+");}main={x=f()"+(canFail?" catch e=>R("+fields.map(()=>"e")+")":"")+
    ";x."+last+"+log[0];}"
}
for(const n of [1,2,3,4,7,16,32,63,64,125,126,127])for(const canFail of [false,true])
  cases.push([wideCleanup(n,canFail),42])

function trace(mode) {
  const exits=[
    [0,[12,11,10,12,1]], [0,[20,21,23,22,20,21,10,23,1]], [0,[30,31,39,32,10,39,1]],
    [66,[40,10,1]], [65,[51,52,50,10,1]], [67,[]], [0,[71,72,74,73,70,10,74,1]],
    [0,[80,65,81,10,65,1]]
  ]
  if(mode<exits.length)return exits[mode]
  const output=[]
  for(let i=0;i<mode-8;i++) {
    if(i===0)output.push(90)
    output.push(91,i)
  }
  return [0,[...output,10,92,1]]
}

// Track remaining children iteratively, independently of the recursive example.
function paths(input) {
  const names=[],children=[],output=[]
  for(let i=0;i<input.length;i+=2) {
    const letter=input[i],count=input[i+1]
    if(letter<65||letter>90||count===undefined||count<48||count>57)return [65,output]
    if(names.length>=32)return [75,output]
    names.push(String.fromCharCode(letter))
    children.push(count-48)
    if(count===48) {
      output.push(...Buffer.from(names.join("/")+"\n"))
      do {
        names.pop()
        children.pop()
      } while(children.length && --children[children.length-1]===0)
    }
  }
  return [children.length?65:0,output]
}

function* forests() {
  yield* ["","A2B1C0D0E0","A2B0","A0Z","A0x0","B/","T:","Z9"+"D0".repeat(9),
    "B0".repeat(5000),"A0\x00Z0","C3A0B0C0"]
  for(const depth of [1,2,3,5,7,16,30,31,32,33,34,1000]) {
    yield "B1".repeat(depth-1)+"C0Z0"
    yield "A2".repeat(depth-1)+"X0"+"Y0".repeat(depth-1)
  }
  let state=0x71500d
  const random=n=>((state=(Math.imul(state,1664525)+1013904223)>>>0)>>>4)%n
  function node(depth) {
    const count=depth?random(4):0
    let result=String.fromCharCode(65+random(26))+count
    for(let i=0;i<count;++i)result+=node(depth-1)
    return result
  }
  for(let i=0;i<180;i++) {
    const input=node(random(8))+node(random(8))
    const pos=random(input.length)
    yield input
    yield input.slice(0,pos)
    yield input.slice(0,pos)+"!"+input.slice(pos+1)
  }
}

export async function verifyDefer({all,build,compile,execute,format,host,run,source,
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
  assert.throws(()=>directCompile("list q;put(n)={q[]->n;0;}main noalloc={defer put(42);0;}"),
                /noalloc path main -> put -> q\[\] may allocate/)
  let streams=0,native=0,responses=0
  for(const [text,path,oracle,inputs] of [
    [probe,"bin/defer",bytes=>trace(bytes[0]??256),Array.from({length:257},(_,i)=>i===256?[]:[i])],
    [source("paths"),"bin/paths",paths,forests()]
  ]) {
    const data=Array.from(inputs,value=>Buffer.from(value))
    for(const target of all)for(const release of [false,true]) {
      const image=build(text,target,{release})
      format(target,image)
      assert.deepEqual(image,Buffer.from(compile(text,target,{release})))
      if(target===host && release && existsSync(path))assert.deepEqual(image,read(path))
      if(target!=="wasm32")continue
      let input,pos,output
      const module=new WebAssembly.Module(image)
      const instance=new WebAssembly.Instance(module,{env:{
        read:()=>input[pos++]??256,write:v=>output.push(v&255)
      }})
      function trial(bytes,checkNative=false) {
        input=bytes
        pos=0
        output=[]
        const [status,values]=oracle(input)
        assert.equal(instance.exports.main()>>>0,status)
        assert.deepEqual(output,values)
        if(checkNative && release && existsSync(path)) {
          assert.deepEqual(run(path,input,status).stdout,Buffer.from(values))
          native++
        }
        streams++
        return status
      }
      for(const [i,bytes] of data.entries()) {
        const status=trial(bytes,i<35||i%29===0||i===data.length-1)
        // Reuse exactly the same memory, even after a partially read tree.
        if(status && path==="bin/paths")trial(Buffer.from("Z0"))
      }
    }
  }

  const wasm=await WebAssembly.compile(selfWasm)
  for(const target of all) {
    const sessions=[await openSession(wasm,target)]
    if(nativeCompiler)sessions.push(openNativeSession(target))
    for(const session of sessions) {
      let text="buffer log[2];note(v)={log[0]->log[0]*10+v;0;}f()={defer note(2);defer note(4);0;}main={do f();log[0];}"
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
        await replace("note(4)","note(5)",52)
        await replace("defer note(2);","",5)
        await replace("defer note(5);","defer note(2);when true{defer note(4);}",42)
        await assert.rejects(replace("note(v)","note(v)?"),/defer needs/)
        check(await session.repeat(),42)
        await assert.rejects(replace("note(4)","gone(4)"),/defer needs/)
        check(await session.repeat(),42)
        await replace("true","false",2)
        await replace("defer note(2);","do note(2);",2)
        await replace("false","true",24)
        text="buffer a[2];set(edit v:[u8])={v[0]->42;0;}main={when true{defer set(edit a);}a[0];}"
        check(await session.compile(text),42)
        await assert.rejects(replace("{when true{defer set(edit a);}a[0];}","{defer set(edit a);a[0];}"),SyntaxError)
        check(await session.repeat(),42)
        await replace("42","27",27)
      } finally {await session.close()}
    }
  }
  console.log("ok ",cases.length,"defer programs,",streams,"cleanup and traversal streams,",native,
              "native runs,",responses,"incremental comparisons")
}
