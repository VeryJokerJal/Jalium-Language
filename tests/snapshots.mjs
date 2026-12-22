import { strict as assert } from "node:assert"
import { readFileSync as read, existsSync } from "node:fs"
import { openNativeSession } from "../tools/native-session.mjs"
import { openSession } from "../web/session.mjs"
import { capMemory } from "./lists.mjs"

const probe=read("tests/snapshots.jal","utf8")
const cases=[
  ["buffer a[3];snapshot s[3];main noalloc={a[1]->42;s->copy a;a[1]->0;s[1];}",42],
  ["buffer a[3];snapshot s;main={a[1]->42;s->copy a;a[1]->0;s[1];}",42],
  ["buffer a[3];snapshot s;main noalloc={a[1]->42;s->copy a;a[1]->0;s[1];}",null],
  ["buffer a[3];snapshot s[2];main={a[1]->42;s->copy a[1..2];s->copy a else s[0];70;}",42],
  ["buffer a[3];snapshot s[2];main={a[1]->42;s->copy a[1..2];old=s;s->copy a else old[0];70;}",42],
  ["buffer a[3];snapshot s[3];main={s->copy a;old=s;s->copy a;old.size;}",null],
  ["buffer a[3];snapshot s[3];main={s->copy a;old=s;n=old.size;s->copy a;n;}",3],
  ["buffer a[2];buffer b[3];main={a->copy b else 42;70;}",42],
  ["buffer a[2];buffer b[3];main={b[1]->42;a->copy b[1..3];a[0];}",42],
  ["buffer a[2];buffer b[3];main={b->copy a else 42;70;}",42],
  ["list a;list b;main={b->copy a;42;}",42],
  ["list a;list b;main={a->copy b;42;}",42],
  ["list a;list b;main={a[]->42;b->copy a; a.size->0; b[0];}",42],
  ["list a;main={a[]->1;a[]->42;a[]->3;a->copy a[1..3];a[0];}",42],
  ["list a;main={a[]->42;a->copy a;a[0];}",42],
  ["list a;main={a[]->42;v=a[0..1];a->copy v;a[0];}",42],
  ["list a;main={a[]->42;v=a[0..1];a->copy v;v[0];}",null],
  ["list a;main={a[]->42;v=a;v->copy a;0;}",null],
  ["record R(x,y);buffer rows[3]:R;snapshot s[2]:R;main={rows[2]->R(2,40);s->copy rows[2..3];rows[2].x->10;s[0].x+s[0].y;}",42],
  ["record R(x,y);buffer rows[3]:R;snapshot s:R;save(v:[R])={s->copy v[1..v.size];s.size;}main={rows[2]->R(2,40);n=save(rows[1..3]);s[0].y+n+1;}",42],
  ["list a:u32;list b:u32;f(v:[u32])={b->copy v;b.size;}main={a[]->4;a[]->42;do f(a[1..2]);b[0];}",42],
  ["record R(x,y);list a:R;snapshot s:R;main={a[]->R(41,1);s->copy a;a[0].y->22;s[0].x+s[0].y;}",42],
  ["snapshot s[3];main={s[0]->42;0;}",null],
  ["snapshot s[4];main={s[0:le32]->42;0;}",null],
  ["snapshot s[3];main={s[]->42;0;}",null],
  ["snapshot s;main={s.size->0;0;}",null],
  ["snapshot s;main={read into s[0..0];}",null],
  ["snapshot s;list a;main={copy a into s;0;}",null],
  ["record R(x,y);snapshot s:R;main={s[0].x->1;0;}",null],
  ["snapshot s;buffer a[3]:u32;main={s->copy a;0;}",null],
  ["snapshot s;main={s->0;0;}",null],
  ["snapshot s;main={s->copy missing;0;}",null],
  ["snapshot s;main={s->copy s;42;}",42],
  ["snapshot s;main={s->copy s[0..0];42;}",42],
  ["snapshot(x)=x;main=snapshot(42);",42],
  ["snapshot s[3];main=s.limit;",3],
  ["snapshot s;list a;push()={a[]->42;0;} save()={s->copy a;0;}main noalloc=save();",null],
  ["list a;buffer b[2];main noalloc={b->copy a else 42;0;}",42],
  ["snapshot s[1];buffer b[2];main [n=0]={n==42=>42;s->copy b else next n+1;70;}",42]
]
const rows=Array.from({length:6},(_,i)=>[40+i,100+i])
const first=rows.slice(0,2)
const show=(saved=first,active=rows)=>[193,194,saved.length,...saved.flat(),active.length,...active.flat(),91,92]

// Each edit or reopen creates a distinct object in the oracle. A completion
// can clear only the object whose contents the save submitted.
function model(events) {
  let live, submitted, output=""
  for(const event of events) {
    const op=event[0]
    if(op==="=" || op==="*") {
      const text=event.slice(1)
      if(Buffer.byteLength(text)>4096)return [75,Buffer.from(output)]
      live={text,mark:op}
    } else if(op==="-") live=undefined
    else if(op==="?") output+=(live?live.mark+live.text:"closed")+"\n"
    else if(op===">") {
      if(submitted)output+="busy\n"
      else if(!live)output+="closed\n"
      else submitted={owner:live,text:live.text}
    } else if(op==="!" || op==="x") {
      if(!submitted)output+="idle\n"
      else if(op==="x")output+="failed\n"
      else {
        output+=">"+submitted.text+"\n"
        submitted.owner.mark="="
      }
      submitted=undefined
    } else return [65,Buffer.from(output)]
  }
  return [submitted?75:0,Buffer.from(output)]
}

function* saves() {
  yield* [[],["*草稿",">","*定稿","!","?"],["*old",">","-","!","?"],
          ["*old",">","-","*old","!","?"],["*old",">","x","?",">","!","?"],
          ["*old",">",">","!","!","?","x"],["*","?",">","!","?"],
          ["*old",">"],["*X","?" ,"z"],["*"+"A".repeat(4096),">","!","?"],
          ["*"+"B".repeat(4097),">","!"]]
  let state=117
  const commands=["-","?","?",">",">","!","!","x","*a","*b","=a","*草稿","*稿","*"]
  for(let n=1;n<=100;n++) {
    const events=[]
    for(let i=0;i<n*2;i++) {
      state=(Math.imul(state,1664525)+1013904223)>>>0
      events.push(commands[(state>>>8)%commands.length])
    }
    yield events
  }
}

export async function verifySnapshots({all,build,compile,execute,format,host,run,source,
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
  const save=source("save")
  for(const target of all)for(const release of [false,true]) {
    for(const [text,path] of [[probe,"bin/snapshots"],[save,"bin/save"]]) {
      const image=build(text,target,{release})
      format(target,image)
      assert.deepEqual(image,Buffer.from(compile(text,target,{release})))
      if(release && host===target && existsSync(path))assert.deepEqual(image,read(path))
    }
  }

  let runs=0,traps=0,streams=0,native=0,responses=0
  for(const release of [false,true]) {
    const growth=`buffer bytes[65520]; snapshot s;
main={bytes[7]->42; s->copy bytes[0..8]; bytes[7]->1;
      s->copy bytes[0..13] else { print s.size; print s[7]; 0; } 70;}`
    const image=build(growth,"wasm32",{release})
    assert.deepEqual(execute(image),[70,Buffer.alloc(0)])
    assert.deepEqual(execute(capMemory(image)),[0,Buffer.from("8\n42\n")])
    const deferred=build(save,"wasm32",{release})
    for(const events of saves()) {
      const input=Buffer.from(events.join("\n")+"\n")
      const expected=model(events)
      assert.deepEqual(execute(deferred,input),expected)
      if(release && existsSync("bin/save")) {
        assert.deepEqual(run("bin/save",input,expected[0]).stdout,expected[1])
        native++
      }
      streams++
    }
    let input,offset,output
    const app=new WebAssembly.Instance(new WebAssembly.Module(build(probe,"wasm32",{release})),
      {env:{read:()=>input[offset++]??256,write:x=>output.push(x&255)}})
    function invoke(request,expected) {
      input=request
      offset=0
      output=[]
      if(expected===null) {
        assert.throws(()=>app.exports.main(),WebAssembly.RuntimeError,request.join(","))
        assert.equal(output.length,0)
        invoke([99],show())
        traps++
      } else {
        assert.equal(app.exports.main(),0)
        assert.deepEqual(Buffer.from(output),Buffer.from(expected),request.join(","))
      }
    }
    function trial(request,expected) {
      invoke(request,expected)
      if(release && existsSync("bin/snapshots") && (request.length===1 || runs%7===0)) {
        const result=run("bin/snapshots",Buffer.from(request),expected===null?71:0)
        assert.deepEqual(result.stdout,Buffer.from(expected??""))
        native++
      }
      runs++
    }
    for (let start=0;start<8;start++)for(let end=0;end<8;end++) {
      const valid=start<=end && end<=6, fits=end-start<=4
      const selected=rows.slice(start,end)
      trial([0,start,end],!valid?null:fits?show(selected):[2,...show()])
      trial([1,start,end],valid && fits?show(selected):null)
      trial([2,start,end],!valid?null:fits?show(selected,selected):show())
      trial([3,start,end],valid?show(fits?selected:first):null)
      trial([4,start,end],valid?show(first,selected):null)
    }
    trial([5],rows.flat())
    trial([6],rows.flatMap((_,i)=>[i,255]))
    trial([7],[201,202,203,204,205,206,207])
    trial([8],null)
    trial([9],show(first.slice(1)))
    trial([10],show([]))
  }

  const wasm=await WebAssembly.compile(selfWasm)
  for(const target of all) {
    const sessions=[await openSession(wasm,target)]
    if(nativeCompiler)sessions.push(openNativeSession(target))
    for(const session of sessions) {
      let text="buffer data[2];snapshot old[2];take()={old->copy data;0;}main noalloc={data[0]->42;do take();data[0]->0;old[0];}"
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
        await assert.rejects(replace("old[2]","old"),/main -> take -> old -> copy may allocate/)
        check(await session.repeat(),42)
        await replace(" noalloc","",42)
        await replace("old[2]","old",42)
        await assert.rejects(replace("do take();","do take();old[0]->23;"),/snapshot contents/)
        check(await session.repeat(),42)
        await replace("snapshot","list",42)
        await replace("do take();","do take();old[0]->23;",23)
        await assert.rejects(replace("list","snapshot"),/snapshot contents/)
        check(await session.repeat(),23)
      } finally {await session.close()}
    }
  }
  console.log("ok ",cases.length,"snapshot programs,",runs,"snapshot checks,",traps,
    "traps with state rechecked,",streams,"save streams,",native,"native runs,",responses,"incremental comparisons")
}
