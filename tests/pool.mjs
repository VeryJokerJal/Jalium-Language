import { strict as assert } from "node:assert"
import { readFileSync as read, existsSync } from "node:fs"
import { openNativeSession } from "../tools/native-session.mjs"
import { openSession } from "../web/session.mjs"

import { capMemory } from "./lists.mjs"

const probe=read("tests/pool.jal","utf8")
const cases=[
  "list a;main={a[]->42;a[0];}",
  "list a;list b;main={a[]->40;b[]->2;a[0]+b[0];}",
  "list a;list b;list c;list d;main={a[]->20;b[]->5;c[]->2;d[]->15;a[0]+b[0]+c[0]+d[0];}",
  "list values:u32;snapshot saved:u32;main={values[]->41;saved->copy values;values[0]->1;values[0]+saved[0];}",
  "record R(a,b);list rows:R;list extras:R;main={rows[]->R(1,2);extras[]->R(39,3);rows[0].a+rows[0].b+extras[0].a;}",
  Array.from({length:32},(_,i)=>"list a"+i+";").join("")+"main={"+
    Array.from({length:32},(_,i)=>"a"+i+"[]->"+(i===31?42:i)+";").join("")+"a31[0];}",
  "list a;list b;main={b[]->42;each i<200000{a[]->i;}b[0];}",
  "list a;list b;main={b[]->42;v=b;each i<200000{a[]->i;}v[0];}",
  "list a;list b;readB(v:[u8])={each i<200000{a[]->i;}v[0];}main={b[]->42;readB(b);}",
  "list a;list b;shift(edit v:[u8])={each i<200000{a[]->i;}v[0]->42;0;}main={b[]->12;do shift(edit b);b[0];}",
  "list a;list b:u32;shift(edit v:[u32])={each i<100000{a[]->i;}v[0]->42;0;}main={b[]->12;do shift(edit b);b[0];}",
  "list a;list b;list c;shift(edit v:[u8])={each i<60000{a[]->i;}v[0]->42;0;}main={c[]->12;when true{defer shift(edit c);each i<4000{b[]->i;}}c[0];}",
  "record R(x,y);list a;list b:R;shift(edit v:[R])={each i<200000{a[]->i;}v[0].y->42;0;}main={b[]->R(1,12);do shift(edit b);b[0].y;}",
  "record R(x,y);list a;list b:R;shift(edit v:[R])={each i<2000{a[]->i;}v[0]->R(2,42);0;}main={b[]->R(1,12);do shift(edit b);b[0].y;}",
  "record R(x,y);list a:R;list b:R;main={each i<20000{b[]->R(1,i+1);a[]->R(i,3);}a[19].x+b[22].y;}",
  "list a:u32;list b:u32;main={each i<40000{b[]->i+1;a[]->i;}copy b[0..10] into a[0];a[9]+b[31];}",
  "list a:u32;list b:u32;main={each i<40000{b[]->i+1;a[]->i;}copy b[0..10] into b[1];b[10]+b[31];}",
  "list a:u32;snapshot b:u32;main={each i<40000{a[]->i;}b->copy a;a[]->42;a[40000]+b[0];}",
  "snapshot a:u32;list b:u32;main={each i<40000{b[]->i;}a->copy b;a[42];}",
  "snapshot a:u32;list b:u32;f(v:[u32])={a->copy v;0;}main={each i<40000{b[]->i;}do f(b[2..10000]);a[40];}",
  "snapshot a;list b;buffer data[2];main={b[]->42;b[]->1;a->copy b;data->copy b;data[0];}",
  "list unused;list data;main={data[]->42;data[0];}",
  "list a;list b;main={a[]->42;b[]->1;stop a[0];}",
  "list a;list b;list c;main={b[]->42;c[]->42;a[]->1;b.size->0;b[]->c[0];b[0];}",
  "buffer p[15];list a;list b;buffer q[1];main={p[0]->1;b[]->p[0];a[]->42;q[0]->a[0];q[0];}",
  "list a;list b;grow()={each i<20000{a[]->i;}42;}main={b[]->grow();b[0];}",
  "list a;list b;main={each i<99999{b[]->i;a[]->i;}b[40]+a[2];}"
]
const limited=[
  ["list a;list b;main={b[]->42;each i<65536{a[]->i else {print a.size;print a[65526];print b[0];0;}}99;}","65527\n246\n42\n"],
  ["list a;list b;main={a[]->42;each i<65536{b[]->i else {print b.size;print b[65526];print a[0];0;}}99;}","65527\n246\n42\n"],
  ["list a;list b:u32;main={b[]->42;each i<65536{a[]->i else {print a.size;print a[65523];print b[0];0;}}99;}","65524\n243\n42\n"],
  ["buffer bytes[40000];snapshot saved;list work;main={bytes[0]->42;saved->copy bytes[0..7];work[]->10;saved->copy bytes else {print saved.size;print saved[0];print work[0];0;}99;}","7\n42\n10\n"],
  ["list first;list second;list third;main={first[]->1;third[]->42;each i<70000{second[]->i else {print first[0];print second.size;print third[0];0;}}99;}","1\n65522\n42\n"],
  ["buffer bytes[33000];snapshot saved;list work;main={work[]->42;bytes[20000]->13;saved->copy bytes[0..22000] else 73;print saved.size;print saved[20000];print work[0];0;}","22000\n13\n42\n"]
]

// The test changes only the export list in memory. Production images
// still export just main. Measure linear storage separately from host RSS.
function exposeMemory(image) {
  const bytes=Buffer.from(image)
  let i=8
  function uleb(){
    let n=0,b=0
    for(;;b+=7) {
      const byte=bytes[i++]
      if(byte===undefined)throw Error('no export section')
      n|=(byte&127)<<b
      if(byte<128)return n
    }
  }
  for(;i<bytes.length;) {
    let start=i,type=bytes[i++],size=uleb(),end=i+size
    if(type===7) {
      if(bytes[i]!==1||size!==8)throw Error("unknown main export")
      return Buffer.concat([bytes.subarray(0,start),Buffer.of(7,size+9,2),
        bytes.subarray(i+1,end),Buffer.of(6),Buffer.from("memory"),Buffer.of(2,0),bytes.subarray(end)])
    }
    i=end
  }
  throw Error('missing exports')
}

function streamOracle(input) {
  let left=[],right=[],saved=[],at=0
  const bad=[65,Buffer.alloc(0)]
  while(at<input.length) {
    switch(String.fromCharCode(input[at++])) {
      case "A": left.push(input[at++]??0);break
      case "B": right.push(input[at++]??0);break
      case "C": saved=left.slice();break
      case "D": {
        const start=input[at++]??256
        if(start>right.length)return bad
        saved=right.slice(start)
        break
      }
      case "F": {
        const n=input[at++]??256
        for(let i=0;i<n;i++)left.push(i)
        right=right.map(v=>v^255)
        break
      }
      case "L": left=saved.slice();break
      case "R": right=saved.slice();break
      case "X": left=[];break
      case "Y": right=[];break
      case "W":
        if(input.length-at<right.length)return bad
        right=Array.from(input.subarray(at,at+right.length))
        at+=right.length
        break
      default: return bad
    }
  }
  return [0,Buffer.concat([left,saved,right].flatMap(xs=>[Buffer.from(xs.length+"\n"),Buffer.from(xs)]))]
}

function* streams() {
  yield* ["","A1B2D\0F\x7fL","B1B2WabD\0L","B1B2Wa","D\x01","W","A","B","F","B1!"]
  for(const n of [1,2,3,7,8,15,16,63,64,91,127,128,257,511,1023]) {
    yield "BaD\0"+"F\xff".repeat(n)+"CR"
    yield "F\x03"+"Bx".repeat(n)+"D\x01LYR"
  }
  let seed=873
  const random=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>10)%n
  for(let i=0;i<220;i++) {
    let text=""
    for(let j=0;j<i;j++) {
      const op="AABBCCDFLRYX"[random(12)]
      text+=op
      if("ABF".includes(op))text+=String.fromCharCode(random(256))
      if(op==="D")text+="\0"
    }
    yield text
  }
}

export async function verifyPool({all,build,compile,execute,format,host,run,
                                  directCompile,selfWasm,nativeCompiler}) {
  let comparisons=0,native=0,responses=0
  const pages=[]
  for(const release of [false,true]) {
    for(const [i,code] of cases.entries()) {
      const image=build(code,"wasm32",{release})
      assert.deepEqual(image,Buffer.from(compile(code,"wasm32",{release})))
      assert.equal(execute(image)[0],42)
      const {main,memory}=new WebAssembly.Instance(new WebAssembly.Module(exposeMemory(image))).exports
      assert.equal(memory.buffer.byteLength,65536)
      assert.equal(main(),42)
      if(i<6) {
        assert.equal(memory.buffer.byteLength,65536)
        if(release)pages.push([image.length,memory.buffer.byteLength])
      }
    }
    for(const [code,expected] of limited) {
      const image=build(code,"wasm32",{release})
      assert.deepEqual(image,Buffer.from(compile(code,"wasm32",{release})))
      assert.deepEqual(execute(capMemory(image)),[0,Buffer.from(expected)])
    }
    const images={}
    for(const target of all) {
      const image=build(probe,target,{release})
      format(target,image)
      assert.deepEqual(image,Buffer.from(compile(probe,target,{release})))
      if(target===host && release && existsSync("bin/pool"))assert.deepEqual(image,read("bin/pool"))
      images[target]=image
    }
    let input,pos,output
    const {main,memory}=new WebAssembly.Instance(new WebAssembly.Module(exposeMemory(images.wasm32)),{
      env:{read:()=>input[pos++]??256,write:n=>output.push(n&255)}
    }).exports
    for(const stream of streams()) {
      input=Buffer.from(stream,"latin1")
      pos=0
      output=[]
      const expected=streamOracle(input)
      assert.deepEqual([main()>>>0,Buffer.from(output)],expected)
      assert(memory.buffer.byteLength<=16*65536)
      if(release && existsSync("bin/pool") && (comparisons%13===0 || stream.length<8)) {
        assert.deepEqual(run("bin/pool",input,expected[0]).stdout,expected[1])
        native++
      }
      comparisons++
    }
  }
  // Pruning a dead owner must not renumber the dynamic portion of a view.
  const one="list a;main={a[]->42;a[0];}"
  const runOne=code=>Buffer.from(directCompile(code,"wasm32",{release:true}))
  const moved="list a;list discarded;main={a[]->42;a[0];}"
  assert.deepEqual(runOne(moved),runOne("list discarded;"+one))
  const capacity="list discarded;list a;main={print a.limit;0;}"
  assert.deepEqual(execute(runOne(capacity)),execute(directCompile(capacity)))
  const wasm=await WebAssembly.compile(selfWasm)
  for(const target of ["wasm32"]) {
    const sessions=[await openSession(wasm,target)]
    if(nativeCompiler)sessions.push(openNativeSession(target))
    for(const session of sessions) {
      let text="list a;list b;take(v:[u8])=v[0];main={b[]->41;a[]->1;take(b)+a[0];}"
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
        await replace("41","40",41)
        await replace("a[]->1","a[]->2",42)
        await replace("list a;","list a[4];",42)
        await replace("40","36",38)
        await replace("a[4]","a",38)
        await replace("take(b)+a[0]","take(b)+a[0]+4",42)
        await replace("v[0]","v[0]+1",43)
        await replace("list b;","list spare;list b;",43)
        await replace("36","35",42)
        await assert.rejects(replace("a[]->2;","a[]->true;"),/type mismatch/)
        check(await session.repeat(),42)
        await replace("list spare;","",42)
        await replace("take(b)+a[0]+4","stop 42",42)
        await replace("stop 42","stop take(b)",36)
      } finally {await session.close()}
    }
  }
  console.log("ok ",cases.length,"packed list programs,",limited.length,"memory limits,",comparisons,
              "growth streams,",native,"native runs,",responses,"incremental comparisons, image and linear bytes",JSON.stringify(pages))
}
