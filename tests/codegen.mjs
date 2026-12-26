import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

// Compare against independent arithmetic, not merely against a second
// compiler or the Wasm lowering. Include high-bit words and shift counts.
const operands=[
  [0,0],[1,1],[127,128],[128,127],[255,256],[4096,31],[8191,32],
  [0x7fffffff,0x80000000],[0x80000000,33],[0xffffffff,0xfffffffe],
  [0x81234567,0x92345678],[0xabcdef01,0x80000000],[0,0xffffffff]
]
const operations=[
  ["+%",(a,b)=>a+b],["-%",(a,b)=>a-b],["*%",(a,b)=>Math.imul(a,b)],
  ["&",(a,b)=>a&b],["|",(a,b)=>a|b],["^",(a,b)=>a^b],
  ["<<",(a,b)=>a<<b],[">>",(a,b)=>a>>>b],
  ["==",(a,b)=>a===b],["!=",(a,b)=>a!==b],["<",(a,b)=>a<b],
  [">",(a,b)=>a>b],["<=",(a,b)=>a<=b],[">=",(a,b)=>a>=b]
]

// Both outcomes must keep call order, including skipped terms. Build a
// reference from a Boolean tree, independently of the Jalium lowering.
function guardCases() {
  const leaves=operations.filter(([,fn])=>typeof fn(2,3)==="boolean")
  let state=31804319, id=0
  function pick(n) {
    state=(Math.imul(state,1664525)+1013904223)>>>0
    return (state>>>8)%n
  }
  function term(depth) {
    if(!depth || pick(5)===0) {
      const tag=++id, kind=pick(8)
      if(kind===6)return {text:"false",eval:()=>false}
      if(kind===7)return {text:"true",eval:()=>true}
      const [op,fn]=leaves[kind],rhs=pick(7)
      const plain="(v "+op+" "+rhs+")"
      if(pick(2))return {text:plain,eval:v=>fn(v,rhs)}
      return {text:"seen("+plain+","+tag+")",eval(v,out){out.push(tag);return fn(v,rhs)}}
    }
    const a=term(depth-1), b=term(depth-1), both=pick(2)
    return {text:"("+a.text+(both?" and ":" or ")+b.text+")",eval:(v,out)=>
      both?a.eval(v,out)&&b.eval(v,out):a.eval(v,out)||b.eval(v,out)}
  }
  const nodes=Array.from({length:80},()=>{id=0;return term(5)})
  const lines=["seen(x:bool,tag)={write tag;x;}","main={v=read;"]
  for(const [i,node] of nodes.entries()) {
    const condition=node.text
    if(i%3===0)lines.push("when "+condition+" {write 255;}")
    if(i%3===1)lines.push("b"+i+"="+condition+";when b"+i+" {write 255;}")
    if(i%3===2)lines.push("x"+i+"={"+condition+"=>255;254;};write x"+i+";")
    lines.push("write 253;")
  }
  lines.push("42;}")
  return {source:lines.join("\n"),expected(v) {
    const out=[]
    for(const [i,node] of nodes.entries()) {
      if(node.eval(v,out))out.push(255)
      else if(i%3===2)out.push(254)
      out.push(253)
    }
    return Buffer.from(out)
  }}
}

// Two literal operations can occupy a single instruction in the compiler.
// Try every ordered operator pair with live outer values at different depths.
// Object edits, loads and subsequent projections must still run in order.
function packedOperations() {
  const values=[0,1,31,32,33,63,127,128,255,4095,4096,4097,8191,8192]
  const source=["object Word(k){get()=k;plus(n)->{k->k+n;}}"]
  const output=[],calls=[]
  const n=0xf12345ff
  for(const [left,first] of operations.slice(0,8))for(const [right,last] of operations.slice(0,8)) {
    for(let sample=0;sample<2;sample++) {
      const i=calls.length, name="combine"+i
      const a=values[(5*i)%values.length]
      const b=values[(i*9+5)%values.length]
      let expr="((n "+left+" "+a+") "+right+" "+b+")"
      let word=last(first(n,a)>>>0,b)>>>0
      for(let k=0;k<i%9;k++) {
        expr="n+%("+expr+")"
        word=(n+word)>>>0
      }
      source.push(name+"(n)={x:=Word(n);y:=Word(0);edit x.plus(1),y.plus(2);("+expr+")+%x.get();}")
      output.push((word+n+1)>>>0)
      calls.push("print "+name+"(v);")
    }
  }
  source.push("main={v=0xf1234500+read;"+calls.join("")+"42;}")
  return {source:source.join("\n"),expected:output.join("\n")+"\n"}
}

function arithmetic() {
  const source=[
    "buffer input[8];",
    "ident(x)=x;",
    "bit(ok:bool)={ok=>1;0;}",
    "main={",
    "    read into input[0..8] != 8 => 65;",
    "    a=input[0:le32];b=input[4:le32];"
  ]
  const expected=[]
  const operandKinds=[
    ["a","b",(a,b)=>[a,b]],
    ["ident(a)","b",(a,b)=>[a,b]],
    ["a","ident(b)",(a,b)=>[a,b]],
    ["a","0xffffffff",a=>[a,0xffffffff]],
    ["a","0",a=>[a,0]],
    ["a","128",a=>[a,128]]
  ]
  for(const [op,fn] of operations)for(const [left,right,args] of operandKinds) {
    const expression=left+" "+op+" "+right
    const cmp=typeof fn(1,2)==="boolean"
    source.push("    print "+(cmp?"bit("+expression+")":expression)+";")
    expected.push((a,b)=>Number(fn(...args(a,b)))>>>0)
    if(cmp) {
      const result="value"+expected.length
      source.push("    "+result+" = { "+expression+" => 15; 22; };print "+result+";")
      expected.push((a,b)=>fn(...args(a,b))?15:22)
    }
  }
  source.push("    b==0=>42;print a/b;print a%b;print a/ident(b);print a%ident(b);42;",
              "}")
  return {source:source.join("\n"), expected:(a,b)=>{
    const rows=expected.map(f=>f(a,b))
    if(b)rows.push(Math.floor(a/b),a%b,Math.floor(a/b),a%b)
    return Buffer.from(rows.join("\n")+"\n")
  }}
}

function codeSize(target,bytes) {
  if(target.startsWith("linux"))return bytes.length-256
  return bytes.readUInt32LE(target.startsWith("macos")?216:400)
}

function constantStores() {
  const addresses=[0,1,3,4,126,127,128,253,254,255,256,257,4095,4096,4097,16380,16384,65535,65536,65537]
  const parts=["buffer a[65542];main={x=read;"]
  const output=[]
  for(const n of addresses) {
    parts.push("a["+n+":le32]->0x82abff01;write from a["+n+".."+(n+4)+"];"+
      "a["+n+":le32]->x;write from a["+n+".."+(n+4)+"];"+
      "a["+n+"]->0;write a["+n+"];a["+n+"]->x;write a["+n+"];"+
      "a["+n+"]->0x8180;write a["+n+"];")
    output.push(1,255,171,130,211,0,0,0,0,211,128)
  }
  parts.push("42;}")
  return {text:parts.join("\n"),output}
}

function fixedCopy(n) {
  return "buffer prefix[1];buffer src["+n+"];buffer pad[3];buffer dst["+n+"];buffer end[2];"+
    'main={prefix[0]->199;pad[2]->218;end[0]->234;'+
    'read into src[0..src.size]!=src.size=>65;dst->copy src;'+
    'write prefix[0];write pad[2];write from dst[0..dst.size];write end[0];42;}'
}

// Widths around short frame addresses and the signed pair offset. Read
// via a checked, nonzero index and compare every slot in declaration order.
function unpack(width) {
  const fields=Array.from({length:width},(_,i)=>"f"+i)
  const words=fields.map((_,i)=>(0xffffffff-i*65279)>>>0)
  const source="record Row("+fields.join(",")+");buffer rows[2]:Row;"+
    "main={rows[1]->Row("+words.join(",")+");v=rows[read];"+
    fields.map(name=>"print v."+name+";").join("")+"42;}"
  return {source,expected:words.join("\n")+"\n"}
}

// Decode the sections, including the nested code lengths, independently.
// Reject redundant continuation bytes even if the Wasm engine accepts them.
function inspectWasm(bytes) {
  let at=8
  function number() {
    let value=0, shift=0
    do {
      assert(at<bytes.length && shift<35)
      const b=bytes[at++]
      value+=(b&127)*2**shift
      if(b<128) {
        assert(!shift || b!==0,"redundant length or index byte")
        return value
      }
      shift+=7
    }while(true)
  }
  const types=new Set(), declarations=[], bodies=[]
  while(at<bytes.length) {
    const tag=bytes[at++], size=number(), end=at+size
    assert(end<=bytes.length)
    if(tag===1) {
      const count=number()
      for(let i=0;i<count;i++) {
        assert.equal(bytes[at++],0x60)
        const input=number()
        for(let j=0;j<input;j++)assert.equal(bytes[at++],0x7f)
        const output=number()
        for(let j=0;j<output;j++)assert.equal(bytes[at++],0x7f)
        types.add(input+"/"+output)
      }
      assert.equal(types.size,count,"duplicate Wasm signature")
    }else if(tag===3) {
      const count=number()
      for(let i=0;i<count;i++)declarations.push(number())
    }else if(tag===10) {
      const count=number()
      for(let i=0;i<count;i++) {
        const n=number()
        bodies.push(bytes.subarray(at,at+n))
        at+=n
      }
    }else at=end
    assert.equal(at,end)
  }
  assert.equal(bodies.length,declarations.length)
  return {types,declarations,bodies}
}

function wasmSelection(compile,seedCompile) {
  let images=0
  const definitions=[],calls=[]
  for(let i=1;i<=127;i++) {
    const args=Array.from({length:i},(_,j)=>"p"+j)
    // Keep the differing arities observable even after projection folding.
    definitions.push("f"+i+"("+args.join(",")+")={p0==0xffffffff=>0;p"+(i-1)+";}")
    calls.push("do f"+i+"("+args.map((_,j)=>j).join(",")+");")
  }
  const graph=definitions.join("\n")+"main={write 65;"+calls.join("")+"42;}"
  for(const release of [false,true]) {
    function check(source,expected,input=[],output=[]) {
      const bytes=Buffer.from(compile(source,"wasm32",{release}))
      assert.deepEqual(bytes,Buffer.from(seedCompile(source,"wasm32",{release})))
      const result=inspectWasm(bytes)
      const written=[]
      let p=0
      const env={write:v=>written.push(v&255),read:()=>input[p++]??256,tcp:()=>-1}
      const app=new WebAssembly.Instance(new WebAssembly.Module(bytes),{env})
      assert.equal(app.exports.main()>>>0,expected)
      assert.deepEqual(written,output)
      assert.equal(p,input.length)
      images++
      return {...result,bytes}
    }
    // 2,081,000 bytes of JIR before the last function. The Wasm frame
    // chain crosses the native dispatch table and the old image base.
    // Keep a real call and an import on the far side of the boundary.
    const huge="big(x)={x==0=>{"+"do read;".repeat(208100)+
      "1;}x;}end(x)={x+%1;}main={write 83;end(big(41));}"
    check(huge,42,[],[83])
    if(!release) {
      assert.throws(()=>seedCompile(huge,"linux-arm64"),/compiler limit exceeded/)
      const beyond="main={"+"do 1;".repeat(263000)+"42;}"
      assert.throws(()=>seedCompile(beyond,"wasm32"),/compiler limit exceeded/)
    }
    const packed=packedOperations()
    check(packed.source,42,[255],[...Buffer.from(packed.expected)])
    const tiny=check("main=42;",42)
    assert.equal(tiny.bytes.length,37)
    assert.deepEqual(tiny.declarations,[0])
    assert.equal(tiny.bodies[0].toString("hex"),"00412a0b")
    const tee=check("main={x=read;x+%x;}",42,[21])
    assert.equal(tee.types.size,1)
    assert.equal(tee.bodies[0].toString("hex"),"01017f1000220020006a0b")
    const eq=check("main={read==0=>42;1;}",42,[0])
    assert(eq.bodies[0].includes(Buffer.from([0x10,0,0x45,4])))
    const load=check("buffer xs[2];id(x)=x;main={xs[0]->42;id(xs[0]);}",42)
    if(!release)assert.equal(load.bodies[0].toString("hex"),"0020000b")
    else assert.equal(load.bodies.length,1)
    assert(load.bodies.at(-1).includes(Buffer.from([0x3a,0,0,0x41,0,0x2d,0,0])))
    const dynamic=check("list left;list right;one(x)={x==0=>1;x;}five(a,b,c,d,e)=a+b+c+d+e;"+
      "main={left[]->one(2);right[]->five(1,2,3,4,5);left[0]+right[0];}",17)
    assert.deepEqual(dynamic.declarations,[1,2,1,2,0])
    const tcp=check("four(a,b,c,d)=a+b+c+d;main={do tcp.close(1);four(1,2,3,4);}",10)
    assert.deepEqual(tcp.declarations,[1,0])
    const wide=check(graph,42,[],[65])
    assert.equal(wide.types.size,129)
    assert.equal(wide.declarations[126],128)
    assert.equal(wide.declarations[127],0)
    // Exercise payloads immediately around both one- and two-byte lengths.
    for(const count of [40,41,42,5459,5460,5461]) {
      const dead="main={false=>{"+"do read;".repeat(count)+"1;}42;}"
      check(dead,42)
    }
  }
  console.log("ok ",images,"Wasm encodings, 129 distinct signatures and minimal section lengths")
}

// Enumerate each repeated element, rotation and run length. The
// instruction decoder has no access to these reference masks.
function logicalImmediates(compile,seedCompile) {
  const masks=[]
  for(const width of [2,4,8,16,32])for(let n=1;n<width;n++)for(let start=0;start<width;start++) {
    let mask=0
    for(let bit=0;bit<32;bit++)if((bit+width-start)%width<n)mask|=1<<bit
    masks.push(mask>>>0)
  }
  assert.equal(new Set(masks).size,1302)
  const source=["buffer raw[4];main={read into raw[0..4]!=4=>65;x=raw[0:le32];"]
  for(const n of masks)source.push("print x & "+n+";print x | "+n+";print x ^ "+n+";")
  const amounts=[4096,8192,0xfff000,0xfffff000,0xfffff001,0xffffffff,4097,0x118011]
  for(const n of amounts)source.push("print x +% "+n+";print x -% "+n+";print x ^ "+n+";")
  source.push("42;}")
  const text=source.join("\n")
  for(const release of [false,true]) {
    const bytes=Buffer.from(compile(text,"linux-arm64",{release}))
    assert.deepEqual(bytes,Buffer.from(seedCompile(text,"linux-arm64",{release})))
    const counts=[0,0,0]
    for(let pos=256;pos<bytes.length;pos+=4) {
      const word=bytes.readUInt32LE(pos)
      if((word&0x9fc00000)===0x12000000 && (word>>>5&31)!==31)counts[word>>>29&3]++
    }
    for(const count of counts)assert(count>=masks.length,"materialized a representable mask")
    const simulate=machine("linux-arm64",bytes)
    for(const x of [0,0x9b5812fc,0xffffffff]) {
      const expected=[]
      for(const n of masks)expected.push((x&n)>>>0,(x|n)>>>0,(x^n)>>>0)
      for(const n of amounts)expected.push((x+n)>>>0,(x-n)>>>0,(x^n)>>>0)
      const input=Buffer.alloc(4)
      input.writeUInt32LE(x)
      const result=simulate(input)
      assert.equal(result.status,42)
      assert.equal(result.stdout.toString(),expected.join("\n")+"\n")
    }
  }
  console.log("ok ",masks.length,"ARM64 logical immediates for AND, ORR and EOR in both modes")
}

function x64MemoryTests(target,release,compile,prepare) {
  // High u32 constants can use the signed byte encoding only
  // when the sign-extended value reproduces every bit.
  const limits=[1,126,127,128,255,256,0x7fffffff,0x80000000,0xffffff7f,0xffffff80,0xffffffff]
  const tests=operations.slice(8)
  const cases=limits.flatMap(limit=>tests.map(([op,check])=>({op,check,limit})))
  const body=cases.map(({op,limit},i)=>`when n${op}${limit} {write ${i+1};}`).join("")
  const src="buffer arg[4];test(n)={"+body+"42;}"+
    "main={read into arg[0..4]!=4=>65;test(arg[0:le32]);}"
  const check=prepare(src)
  const image=Buffer.from(compile(src,target,{release}))
  for(const limit of limits) {
    const imm=Buffer.alloc(4);imm.writeUInt32LE(limit)
    const small=((limit+128)>>>0)<256
    const expected=Buffer.from([small?0x83:0x81,0x7d,16,...imm.subarray(0,small?1:4)])
    assert(image.includes(expected),target+" direct local compare "+limit)
  }
  const values=new Set(limits.flatMap(k=>[k-1,k,k+1].map(x=>x>>>0)))
  for(const v of values) {
    const input=Buffer.alloc(4);input.writeUInt32LE(v)
    check(input,42,cases.flatMap(({check,limit},i)=>check(v,limit)?[i+1]:[]))
  }
  // Compare known and dynamic buffer reads, including nonaligned
  // words and values too wide for a byte comparison. A trap must
  // take place before any observable action in the branch.
  for(const offset of [0,17,128,4097]){
    const prefix=offset?"buffer before["+offset+"];":""
    const thresholds=[0,127,128,255,256,0xffffff80,0xffffffff]
    const ops=[]
    for(const addr of ["i","0","3"]) for(const width of [4,1]) for(const k of thresholds) {
      const which=(ops.length+k)%tests.length
      const [operator,condition]=tests[which]
      ops.push({addr,width,k,operator,condition})
    }
    const body=ops.map(({addr,width,k,operator},i)=>
      `when block[${addr}${width===4?":le32":""}]${operator}${k} {write ${i+1};}`).join("")
    const source=prefix+"buffer block[24];run(i)={"+body+
      "42;}main={read into block[0..24]!=24=>65;run(read);}"
    const call=prepare(source)
    const app=Buffer.from(compile(source,target,{release}))
    if(!offset){
      assert(app.includes(Buffer.from([0x41,0x80,0x3c,7])),target+" indexed byte CMP")
      assert(app.includes(Buffer.from([0x41,0x81,0x3c,7])),target+" indexed word CMP")
      assert(app.includes(Buffer.from([0x41,0x80,0x3f])),target+" fixed byte CMP")
    }
    for(const i of [0,1,3,9,17,20,21,23,24,255]) {
      for(const value of thresholds){
        const b=Buffer.alloc(25,0x80)
        b.writeUInt32LE(value,Math.min(20,i))
        b[24]=i
        if(i>20){call(b,71);continue}
        call(b,42,ops.flatMap(({addr,width,k,condition},j)=>{
          const from=addr==="i"?i:Number(addr)
          const v=width===4?b.readUInt32LE(from):b[from]
          return condition(v,k)?[j+1]:[]
        }))
      }
    }
  }
  // A separate call before the update forces a store to be visible.
  // Without it the input can flow into the first update in EAX. Keep
  // chained shifts, repeated aliases and large words in the sample set.
  const versions=[
    ["57",57],["128",128],["n",null]
  ]
  const inputPairs=[[0,0],[1,32],[0xffffffff,1],[0x80000000,31],[37,0xffffffff],
                    [65537,65533],[0xc3db7635,0x267ae7ee],[0x01234567,0x87654321]]
  for(const [rhs,literal] of versions) for(const spill of [false,true]) {
    const exprs=operations.slice(0,8)
    const updates=exprs.map(([op],i)=>
      `calc${i}(x,n)={s:=x;${spill?"write 6;":""}s->s${op}${rhs};write 7;s;}`).join("")
    const steps=exprs.map((_,i)=>`arg[0:le32]->calc${i}(x,n);write from arg[0..4];`).join("")
    const src="buffer arg[8];"+updates+
      "linked(x,n)={a:=x;a->a^n;a->a+%x;write 8;b:=a;b->b^b;write 9;a+%b;}"+
      "main={read into arg[0..8]!=8=>65;x=arg[0:le32];n=arg[4:le32];"+
      steps+"arg[0:le32]->linked(x,n);write from arg[0..4];42;}"
    const check=prepare(src)
    if(spill&&release&&literal===57) {
      const image=Buffer.from(compile(src,target,{release}))
      assert(image.includes(Buffer.from([0x83,0x75,0xf8,57])),target+" stack XOR")
      assert(image.includes(Buffer.from([0xc1,0x65,0xf8,25])),target+" stack SHL")
    }
    for(const [x,n] of inputPairs){
      const b=Buffer.alloc(8)
      b.writeUInt32LE(x)
      b.writeUInt32LE(n,4)
      const expected=[]
      const word=v=>{expected.push(v&255,v>>>8&255,v>>>16&255,v>>>24)}
      for(const [,op] of exprs) {
        if(spill)expected.push(6)
        expected.push(7)
        word(op(x,literal??n))
      }
      expected.push(8,9)
      word((x^n)+x)
      check(b,42,expected)
    }
  }
}

export function verifyCodegen({all,compile,seedCompile}) {
  wasmSelection(compile,seedCompile)
  logicalImmediates(compile,seedCompile)
  const projections=[
    ["record P(a,b,c,d,e);buffer skip[3];buffer rows[7]:P;"+
     "main={skip[2]->5;rows[3]->P(4,5,6,7,42);each p in rows{p.e!=0=>p.e;}0;}",[]],
    ["record P(a,b,c,d);buffer items[3]:P;buffer other[4]:P;"+
     "add(n,k)=n+k;main={items[1]->P(0,7,0,0);other[2]->P(3,0,6,0);total:=0;"+
     "each a in items{each b in other{v=add(a.b,0)*b.c;total->total+v;}}total;}",[]],
    ["record P(a,b,c,d,e);buffer rows[3]:P;"+
     "main={rows[2]->P(3,4,5,6,7);each i,p in rows{i==2=>1+(2+(3+(4+(5+(6+(7+(7+p.e)))))));}0;}",[]],
    ["record P(a,b,c);buffer rows[3]:P;sum(x:P)=x.a+x.b+x.c;"+
     "main={rows[1]->P(12,13,17);each i,p in rows{i==1=>sum(p);}0;}",[]],
    ["record P(a,b,c,d);buffer rows[3]:P;"+
     "main={rows[0]->P(1,2,3,14);each p in rows{p.d==14=>p.d+p.d+p.d;}0;}",[]],
    ["record P(a,b,c,d);buffer rows[2]:P;"+
     "main={n:=0;each p in rows{n->n+21;}n;}",[]],
    ["buffer ints[8192]:u32;main={ints[0]->42;each v in ints{v!=0=>v;}0;}",[]],
    ["buffer octets[8193];main={octets[1]->42;each v in octets{v!=0=>v;}0;}",[]],
    ["buffer octets[33];main={octets[1]->42;each i,v in octets{v!=0=>octets[read];}0;}",[1]]
  ]
  const arithmeticCase=arithmetic(), guards=guardCases()
  let images=0, runs=0, transfers=0
  for(const target of all.filter(t=>t!=="wasm32"))for(const release of [false,true]) {
    const prepare=text=>{
      const bytes=Buffer.from(compile(text,target,{release}))
      assert.deepEqual(bytes,Buffer.from(seedCompile(text,target,{release})),target)
      if(target.startsWith("macos")){
        const end=32+bytes.readUInt32LE(20)
        const start=bytes.readUInt32LE(224)
        assert.equal(start,(end+63)&~63)
        assert.equal(bytes.readUInt32LE(208),start)
        assert.equal(bytes.readUInt32LE(end-88),start)
        assert(bytes.subarray(end,start).every(b=>!b))
      }
      images++
      const simulate=machine(target,bytes)
      return (input=[],status=42,stdout=Buffer.alloc(0),options={})=>{
        const result=simulate(Buffer.from(input),options)
        const message=target+" "+text.slice(0,48)
        assert.equal(result.status,status,message)
        assert.deepEqual(result.stdout,Buffer.from(stdout),message)
        assert.equal(result.stderr.length,0)
        runs++
        return {steps:result.steps, length:codeSize(target,bytes), transfers:result.transfers,
          stackWritten:result.stackWritten}
      }
    }
    if(target.endsWith("x64")) x64MemoryTests(target,release,compile,prepare)
    // The complete Linux payload is one value, one syscall number and
    // one syscall. A frame, redundant jump or stack round trip fails here.
    for(const n of [0,42,255]) {
      const result=prepare("main="+n+";")([],n)
      const win=target==="windows-x64"
      assert(result.steps<=(win?4:3),target)
      assert(result.length<=(win?19:12),target)
    }
    const deep="rotate(n,a,b,c,d,e,f,g)={saved=n;saved==0=>a;rotate(saved-1,b,c,d,e,f,g,a);}"+
      "main=rotate(70000,42,2,3,4,5,6,7);"
    const cleaned="mark(n)={write n;0;}descend(n)={defer mark(n);n==0=>42;descend(n-1);}"+
      "main=descend(4);"
    prepare(cleaned)([],42,[0,1,2,3,4])
    if(release) {
      const chain=prepare(deep)()
      assert(chain.stackWritten<=320,target+" repeated tail calls grew the stack")
      if(target.endsWith("x64"))for(const [ones,zeros,span] of [[12,1,127],[10,4,128]]) {
        const body="write 65;".repeat(ones)+"write 0;".repeat(zeros)
        const text="f(n)={when n!=0{"+body+"}42;}main=f(read);"
        const run=prepare(text)
        run([0])
        run([1],42,Buffer.concat([Buffer.alloc(ones,65),Buffer.alloc(zeros)]))
        const bytes=Buffer.from(compile(text,target,{release}))
        // CMP dword [rbp+16],0. Keep the 127/128 branch boundary
        // independent of the number of bytes in the preceding compare.
        const expected=[0x83,0x7d,16,0,...(span===127?[0x74,127]:[0x0f,0x84,128,0,0,0])]
        assert(bytes.includes(Buffer.from(expected)),target+" branch span "+span)
        if(!target.startsWith("linux")) {
          const mac=target.startsWith("macos")
          const end=(mac?bytes.readUInt32LE(224):512)+codeSize(target,bytes)
          const padded=mac?Math.ceil(end/4096)*4096:bytes.readUInt32LE(452)
          assert(bytes.subarray(end,padded).every(value=>value===0),target+" text padding")
        }
      }
    }
    const simple=prepare("run(a,b)={a<b=>b+%7;a-%b;}main=run(2,35);")()
    assert(simple.steps<=25,target)
    for(const [source,input] of projections)prepare(source)(input)
    prepare(projections.at(-1)[0])([33],71)
    const stores=constantStores()
    prepare(stores.text)([211],42,stores.output)
    for(const ref of ["4","1:le32","0xffffffff","0xfffffffe:le32"]) {
      prepare("buffer t[4];main={t["+ref+"]->1;42;}")([],71)
    }
    const runGuards=prepare(guards.source)
    for(const v of [0,1,2,3,4,5,6,7,255])runGuards([v],42,guards.expected(v))
    const short=prepare("main={n=read;(n==0 or 42/n==42) and read==7=>42;read;}")
    short([0,7])
    short([1,7])
    short([2,42])
    const skipped=prepare('main={false and read==0=>stop 72;true or 1/0==0=>read;0;}')
    skipped([42])
    if(release) {
      const dead="unused()={print 98;read;}main={false=>unused();42;}"
      assert.deepEqual(compile(dead,target,{release}),compile("main=42;",target,{release}))
    }
    const arithmeticRun=prepare(arithmeticCase.source)
    for(const [a,b] of operands) {
      const buffer=Buffer.alloc(8)
      buffer.writeUInt32LE(a)
      buffer.writeUInt32LE(b,4)
      arithmeticRun(buffer,42,arithmeticCase.expected(a,b))
    }
    for(const width of [2,3,4,15,16,17,63,64,65,66,126,127]) {
      const {source,expected}=unpack(width)
      const sim=prepare(source)
      sim([1],42,expected)
      sim([2],71)
    }
    const decimal=prepare("main={print 0;print 10;print 0xffffffff;42;}")
    const numbers="0\n10\n4294967295\n"
    const io=decimal([],42,numbers)
    if(release)assert.equal(io.transfers,3,target+" decimal line batching")
    decimal([],42,numbers,{chunk:1})
    decimal([],73,"",{fault:"write",maxSteps:100000})
    const data=Buffer.from([0,65,192,254,255,48,9,10,66,99])
    const mixed=prepare("buffer a[10];main={"+
      "l=read into a[1..5];r=read into a[5..9];"+
      "write from a[1..5];print l;write from a[5..9];print r;"+
      'print "same payload";write "same payload";write read;write read;42;}')
    const output=Buffer.concat([data.subarray(0,4),Buffer.from("4\n"),data.subarray(4,8),
      Buffer.from("4\nsame payload\nsame payload"),data.subarray(8)])
    for(const chunk of [1,3,1024])mixed(data,42,output,{chunk})
    for(const fault of ["read","write"])mixed([],73,"",{fault,maxSteps:100000})
    const byteIO=prepare("main={x=read;y=read;write x;write y;42;}")
    byteIO([0x80,0xff],42,[0x80,0xff])
    byteIO([],42,[0,0])
    for(const fault of ["read","write"])byteIO([1,2],73,"",{fault,maxSteps:100000})
    const effects=prepare("f(n)={write n;1;}main={defer f(65);read==7=>69;42;}")
    effects([7],69,"A")
    effects([0],42,"A")
    const bounds=prepare("buffer a[5];main={n=read;a[n]->42;do a[n:le32];a[n];}")
    bounds([1])
    bounds([2],71)
    bounds([5],71)
    const div=prepare("main={n=read;k=read;do 42/n;42%k;}")
    div([0,1],70)
    div([1,0],70)
    div([1,43])
    const packed=packedOperations()
    prepare(packed.source)([255],42,packed.expected)
    // A scalar call followed by literal arithmetic can stay in W3. The
    // second call checks a live outer value below the arithmetic chain.
    const callee="f(n)={n==0=>3;n;}"
    function afterCall(count) {
      let expr="f(read)"
      for(let i=0;i<count;i++)expr="(("+expr+"^1)+%1)"
      return prepare(callee+"main=41+"+expr+";")([1])
    }
    const single=afterCall(1), long=afterCall(17)
    if(target.endsWith("-arm64")) {
      assert(long.steps-single.steps<=32,target+" register arithmetic after call")
      assert(long.length-single.length<=128,target+" extra spill code after call")
    }
    const quotient=prepare(callee+"main={d=read;f(read)/d+1;}")
    quotient([2,82])
    quotient([0,82],70)
    const branch=prepare(callee+"main={f(read)==3=>42;41;}")
    branch([0])
    branch([2],41)
    // Check joins with an untaken branch and a call result.
    const join=prepare("f(n)={n==0=>1;99;}main={x=read;v={x==0=>f(x);x-1;};40+v+1;}")
    join([0])
    join([2])
    for(const n of [1,2,3,4,7,8,15,16,17,31,32,33,47,48,63,64,65,95,96,127,128,129,255,256,257,4095,4096,4097,16384]) {
      const data=Buffer.from(Array.from({length:n},(_,i)=>(i*173+29)&255))
      const want=Buffer.concat([Buffer.of(199,218),data,Buffer.of(234)])
      prepare(fixedCopy(n))(data,42,want,{chunk:17})
      transfers++
    }
  }
  console.log("ok ",images,"native code images,",runs,"instruction runs,",transfers,"exact-width transfers")
}
