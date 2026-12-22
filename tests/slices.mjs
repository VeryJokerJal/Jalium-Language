import { strict as assert } from "node:assert"
import { readFileSync as read, existsSync } from "node:fs"
import { openNativeSession } from "../tools/native-session.mjs"
import { openSession } from "../web/session.mjs"

const cases = [
  ["buffer b[8]; main={b[3]->4; v=b[2..6]; v[1]+v.size;}",8],
  ["buffer b[8]; main={v=b[3..3];v.size;}",0],
  ["buffer b[8]; buffer c[4]; main={b[5]->99;v=b[2..7];w=v[1..5];x=w;copy x into c; c[2]+x.size;}",103],
  ["buffer a[2];buffer b[8]; main={b[1:le32]->0x12345678;v=b[1..5];v[0:le32];}",305419896],
  ["buffer b[8]:u32; main={b[4]->9999;v=b[1..6];w=v[2..5];q=w[1];b[4]->0;q+w[2];}",null],
  ["buffer b[8]:u32;main={b[4]->9999;v=b[1..6];w=v[2..5];q=w[1];b[4]->0;q;}",9999],
  ["record R(x,y);buffer b[8]:R; main={b[3]->R(2,4);v=b[1..5];r=v[2];r.x+v[2].y;}",6],
  ["buffer b[8]; main={v=b[1..7];w=v;w[2]->3;0;}",null],
  ["buffer b[8];main={b[2..4]->3;0;}",null],
  ["buffer b[8]; main={v=b[2..3];b[6]->0;v.size;}",null],
  ["buffer b[8]; main={v=b[2..5]; w=v; s:=0; each i<w.size{x=w[i];s->s+x;} b[0]->s; b[0];}",0],
  ["buffer b[8]; main={v=b[2..5];w=v[0..v.size];copy w into b[3];b[6];}",0],
  ["buffer b[8]; main={v=b[1..3];write from v[0..v.size];v.size;}",2],
  ["buffer b[7];main={v:=b[1..3];v.size;}",null],
  ["buffer b[7];main={v=b[1..3];w=v[0..1];b[2]->3;w[0];}",null],
  ["buffer b[7];main={v=b[1..3];copy b into v;0;}",null],
  ["buffer b[7];main={v=b[1..3];read into v[0..1];}",null],
  ["buffer b[7];main={v=b[1..3];each i<2{write v[0];b[2]->1;}0;}",null],
  ["buffer b[7];f()={b[0]->2;1;}main={v=b[1..3];w=v[0..f()];w.size;}",null],
  ["buffer b[7];f()={b[0]->2;1;}main={v=b[1..3];copy v into b[f()];0;}",null],
  ["buffer b[7];main={v=b[1..3];w=v[0..2];copy w into b;w.size;}",null],
  ["buffer b[7];f()=b[0..3];main=0;",null],
  ["buffer b[7];main={v=b[1..3];v;}",null],
  ["buffer b[7];main={do b[1..3];0;}",null],
  ["buffer b[7];main={v=b[1..3];v[0..1]->0;0;}",null],
  ["buffer b[7];main={v=b[1..true];v.size;}",null],
  ["buffer b[7];main={v=b[1..];v.size;}",null],
  ["buffer b[7];main={v=b[2..3];each i<2{write v[0];}b[0]->3;b[0];}",3],
  ["buffer b[7];main={v=(b[2..5]);a=(v);w=a[1..3];w.size;}",2],
  ["record T(q);buffer b[7]:T; main={v=b[1..3];v[0].q->4;0;}",null],
  ["buffer b[7];main={v=b[1..7];q=v[6..6];w=q[0..0];w.size;}",0],
  ["buffer t[1];buffer b[7];main={v=b[1..3];t[0]->1;v.size;}",2],
  ["buffer b[7];main={v=b[1..3];a=v[0..v.size];b[0]->3;v.size;}",null],
  ["buffer b[7];main={x=0;v=b[0..1];w=v[0..1];when true{d=w;write d[0];}b[0]->3;b[0];}",3]
]
for (const n of [31,32]) {
  const owners = Array.from({length:n}, (_,i)=>"buffer a"+i+"[7];").join("")
  cases.push([owners + `main={a${n-1}[2]->42;v=a${n-1}[1..3];w=v;w[1];}`,42])
}
for (const n of [125,126]) {
  const locals = Array.from({length:n}, (_,i)=>"i"+i+"=0;").join("")
  cases.push(["buffer a[8];main={"+locals+"v=a[2..5];v.size;}", n===125 ? 3 : null])
}

const original = Buffer.from("abcdefgh")
const bytes = Buffer.from(Array.from({length:8},(_,i)=>32+i))
const dump = (data,calls) => Buffer.concat([data,Buffer.of(calls)])
const frame = data => {
  const size=Buffer.alloc(4)
  size.writeUInt32LE(data.length)
  return Buffer.concat([size,data])
}

export async function verifySlices({all,build,compile,execute,source,format,host,run,
                                    directCompile,seedCompile,selfWasm,nativeCompiler}) {
  for (const [text,expected] of cases) {
    if (expected===null) {
      let message
      assert.throws(()=>directCompile(text),e=>{message=e.message;return e instanceof SyntaxError},text)
      assert.throws(()=>seedCompile(text),e=>e instanceof SyntaxError && e.message===message,text)
    } else for (const release of [false,true]) {
      const image=build(text,"wasm32",{release})
      assert.deepEqual(image, Buffer.from(compile(text,"wasm32",{release})))
      assert.equal(execute(image)[0],expected,text)
    }
  }

  const probe=read("tests/slices.jal","utf8")
  const batch=source("slices")
  const programs = [[probe,"bin/slice-checks"],[batch,"bin/slices"]]
  for (const [text,file] of programs) for (const target of all) {
    for (const release of [false,true]) {
      const image=build(text,target,{release})
      format(target,image)
      assert.deepEqual(image,Buffer.from(compile(text,target,{release})))
      if (release && target===host && existsSync(file)) assert.deepEqual(image,read(file))
    }
  }
  let trials=0, trapped=0, native=0, batches=0, responses=0
  for (const release of [false,true]) {
    const batchesImage=build(batch,"wasm32",{release})
    const full=Buffer.alloc(65532,254)
    const sample=Buffer.from("Jalium 编程")
    const inputs=[
      [Buffer.alloc(0),0,""],
      [Buffer.concat([frame(sample), frame(Buffer.alloc(0)), frame(bytes)]),0,Buffer.concat([sample,bytes])],
      [frame(full),0,full],
      [Buffer.concat([frame(full),Buffer.of(1)]),65,""],
      [Buffer.of(255,255,255,255),65,""],
      [Buffer.concat([frame(bytes),Buffer.of(1,0)]),65,bytes]
    ]
    for(let i=1;i<4+sample.length;i++) inputs.push([frame(sample).subarray(0,i),65,""])
    for(const [input,status,out] of inputs) {
      assert.deepEqual(execute(batchesImage,input),[status,Buffer.from(out)])
      if(release && existsSync("bin/slices")) {
        assert.deepEqual(run("bin/slices",input,status).stdout,Buffer.from(out))
        native++
      }
      batches++
    }

    let input, offset, output
    const app=new WebAssembly.Instance(new WebAssembly.Module(build(probe,"wasm32",{release})),
      {env:{read:()=>input[offset++]??256,write:x=>output.push(x&255)}})
    function invoke(data,expected) {
      input=data
      offset=0
      output=[]
      if(expected===null) {
        assert.throws(()=>app.exports.main(),WebAssembly.RuntimeError)
        assert.equal(output.length,0)
      } else {
        assert.equal(app.exports.main(),0)
        assert.deepEqual(Buffer.from(output),Buffer.from(expected),data.join(","))
      }
    }
    function trial(data,expected,ticks) {
      invoke(data,expected)
      if(expected===null) {
        // No reinitialization. A failed transfer preserves the full destination.
        // The call count checks evaluation order even on the failing path.
        invoke([9],dump(original,ticks))
        trapped++
      }
      if(release && (data[0]>1 || trials%1009===0) && existsSync("bin/slice-checks")) {
        assert.deepEqual(run("bin/slice-checks",Buffer.from(data),expected===null?71:0).stdout,
                         Buffer.from(expected??""))
        native++
      }
      trials++
    }

    for(let a=0;a<=9;a++) for(let b=0;b<=9;b++) {
      const outer=a<=b && b<=8
      for(let lo=0;lo<=9;lo++) for(let hi=0;hi<=9;hi++) {
        const inner=outer && lo<=hi && hi<=b-a
        for(const dst of [0,3,8,9]) {
          const valid=inner && dst+hi-lo<=8
          const result=Buffer.from(original)
          if(valid) bytes.copy(result,dst,a+lo,a+hi)
          trial([0,a,b,lo,hi,dst],valid?dump(result,5):null,outer?5:2)
        }
        const valid=inner && hi-lo<=7
        const result=Buffer.from(original)
        if(valid) bytes.copy(result,1,a+lo,a+hi)
        trial([1,a,b,lo,hi],valid?dump(result,4):null,outer?4:2)
      }
    }
    for(let i=0;i<=7;i++) {
      for(let j=0;j<=7;j++) trial([2,i,j],i<=j && j<=5 ? bytes.subarray(i+2,j+2) : null,2)
      trial([3,i],i<=1?bytes.readUInt32LE(1+i)+"\n":null,1)
      trial([4,i],i<5?[34+i]:null,1)
      trial([5,i],i<4?[2+i,253-i]:null,1)
      trial([6,i],i<4?65542+i*3+"\n":null,1)
    }
    for(const mode of [7,8,10,11,13])trial([mode],null,0)
    trial([12],[0,1,2,3,3,4,5,6],0)
    trial([14],"65548\n",0)
  }

  const wasm=await WebAssembly.compile(selfWasm)
  for(const target of all) {
    const sessions=[await openSession(wasm,target)]
    if(nativeCompiler) sessions.push(openNativeSession(target))
    for(const session of sessions) {
      let text="buffer a[9]:u32; main={a[3]->42;v=a[2..7];w=v[1..4];w[0]+w.size;}"
      function verify(result,expected) {
        assert.deepEqual(Buffer.from(result.bytes),build(text,target))
        if(target==="wasm32")assert.equal(execute(result.bytes)[0],expected)
        responses++
      }
      try {
        verify(await session.compile(text),45)
        for(const [from,to,value] of [["1..4","0..4",4],["w[0]","w[1]",46],["2..7","1..7",4],["w[1]","w[2]",46]]) {
          const at=text.indexOf(from)
          assert(at>=0)
          text=text.replace(from,to)
          verify(await session.edit(at,from.length,to),value)
        }
        await assert.rejects(session.edit(text.indexOf("w[2]"),0,"a[0]->0;"),/conflicts/)
        verify(await session.repeat(),46)
      } finally {await session.close()}
    }
  }
  console.log("ok ",cases.length,"slice cases,",trials,"range checks,",trapped,
              "traps with destination and offset counts rechecked,",batches,"batches,",native,"native runs,",responses,"incremental results")
}
