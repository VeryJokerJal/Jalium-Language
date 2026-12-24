// Additional memory-boundary tests. Only in-memory requests and responses.
import { strict as assert } from "node:assert"
import { existsSync, readFileSync as read } from "node:fs"
import { joinSources, openCompiler, standardHeader } from "../web/compiler.mjs"
import { openSession, createSession } from "../web/session.mjs"
import { machine } from "./isa/host.mjs"
import { openNativeSession } from "../tools/native-session.mjs"

const MiB = 1024*1024
const max = 32*MiB-8
// Exercise both the contiguous Worker packet and the in-process spans.
// Keep the caller's arrays mutable. An edit can arrive before the first
// compilation has reached its transport.
async function frames(split) {
  const log = []
  const capture = parts => {
    log.push(Buffer.concat(parts))
    if (split) {
      assert.equal(parts.length, 3)
      assert.ok(parts[1].byteLength <= 13)
    }
    const reply = new Uint8Array(14)
    reply[0] = 64
    return reply
  }
  const transport = split ? {sendParts:capture} : {send:bytes=>capture([bytes])}
  transport.reset = () => {}
  const stdlib = Buffer.from("payload")
  const prefix = Buffer.from(standardHeader(stdlib))
  function packet(op, fields, text="") {
    const header = Buffer.alloc(1+fields.length*4)
    header[0] = op.charCodeAt(0)
    fields.forEach((v,i)=>header.writeUInt32LE(v,1+4*i))
    return Buffer.concat([header,Buffer.from(text)])
  }
  const standard = body => Buffer.concat([prefix,body])
  const session = createSession("wasm32",transport,{stdlib})
  try {
    const segment = Buffer.alloc(MiB,32)
    // This edit intentionally consumes the LF between two text chunks.
    // A real project edit has to stay within its file.
    const text = joinSources(["St",segment])
    const initial = session.compile(text)
    const insert = Buffer.alloc(MiB,32)
    insert[0] = 100
    const change = session.edit(2,MiB,insert)
    segment.fill(65)
    text.fill(65)
    insert.fill(66)
    await initial
    await change
    await session.repeat()
    await session.restart()
    assert.deepEqual(log.shift(),packet("b",[MiB+3],"St\n"+" ".repeat(MiB)))
    assert.deepEqual(log.shift(),standard(packet("+",[2,MiB,MiB],"d"+" ".repeat(MiB-1))))
    assert.deepEqual(log.shift(),packet("=",[]))
    assert.deepEqual(log.shift(),standard(packet("b",[MiB+3],"Std"+" ".repeat(MiB))))
    const unit = Buffer.from("main=answer;")
    const submitted = session.compile([unit,"answer=42;"])
    unit.fill(65)
    await submitted
    const body = "main=answer;\x1eanswer=42;"
    assert.deepEqual(log.shift(),Buffer.concat([Buffer.from("P2\n"),packet("b",[body.length],body)]))
    await assert.rejects(session.edit(12,1,""), /outside project file/)
    // Join a spelling over the opposite boundary, and form an integer
    // candidate by deleting a separator without replacing any bytes.
    for (const [source,at,count,add] of [
      [" ".repeat(100)+"ig",0,100," ".repeat(99)+"B"],
      [" ".repeat(100),0,100," ".repeat(66)+"Dec"+" ".repeat(31)],
      ["1".repeat(15)+" "+"_".repeat(17),15,1,""],
      ["StXd",2,1,""]
    ]) {
      await session.compile(source)
      await session.edit(at,count,add)
      assert.deepEqual(log.shift(),packet("b",[source.length],source))
      assert.deepEqual(log.shift(),standard(packet("+",[at,count,add.length],add)))
    }
    assert.equal(log.length,0)
  } finally { await session.close() }
}
await frames(false)
await frames(true)
console.log("ok  matching contiguous and split frames, import boundaries and queued snapshots")

const compiler = await WebAssembly.compile(read("bin/jalc.wasm"))
const compile = await openCompiler(compiler)
const factories = [["wasm32", options => openSession(compiler,"wasm32",options)]]
if (existsSync(process.platform==="win32"?"bin/jalc.exe":"bin/jalc"))
  factories.push(["native", options => openNativeSession("wasm32",options)])

function check(result, reference, answer, backend, expected=[]) {
  const output=[]
  const bytes = Buffer.from(result.bytes)
  assert.equal(bytes.length, reference.length)
  assert.ok(bytes.equals(reference), "incremental bytes differ from full build")
  if (backend) assert.equal(result.backend, backend)
  const instance=new WebAssembly.Instance(new WebAssembly.Module(bytes),{env:{
    read(){ throw new Error("unexpected input") },
    write(b){
      if(output.length>=expected.length)throw new Error("unexpected output")
      output.push(b)
    }
  }})
  assert.equal(instance.exports.main(), answer)
  assert.deepEqual(output,expected)
}
const image = text=>Buffer.from(compile(text))
// Force byte instructions rather than a single literal data segment. Each
// output has two JIR instructions, so 629000 and 629500 bracket 6 MiB.
const outputBlock=n=>'write 120;'.repeat(n)
function program(size, a, b) {
  // A large function between two edited ones. Both its own length and
  // the containing code section length need four LEB bytes.
  return 'start()='+a+';large()={false=>{'+outputBlock(size)+'0;}start();}'+
         'end()='+b+';main=large()+end();'
}

// This chain has >6 MiB of unpacked instructions and only 2 MiB of
// source slack for labels. Half of each compact expression changes,
// but two adjacent short changes fit in one word. Target a native ABI
// so Wasm LOOP markers cannot change the packing threshold.
async function packedChanges(host) {
  const target="linux-arm64"
  const session=await (host==="native"?openNativeSession(target):openSession(compiler,target))
  try {
    const words=640, count=512
    const code=["object Cell(k){get()=k;mask(m)->{k->k^m;}"+
                "add(a:Cell,n)->{k->a.get()+n;}}"]
    const starts=[], heads=[]
    let pos=code[0].length
    for(let i=0;i<count;i++) {
      const mask=100+i%117, term=120+i%121
      const prior=i?"c"+(i-1)+"(x)":"x"
      const header="c"+i+"(x)={v:=Cell("+prior+");w:=Cell(0);"
      const actions="edit v.mask("+mask+") as nextValue,w.add(nextValue,"+term+");"+
        "edit w.mask("+mask+") as nextValue,v.add(nextValue,"+term+");"
      starts.push(pos+header.length+"edit v.mask(".length)
      heads.push(mask)
      const part=header+actions.repeat(words/2)+"v.get();}"
      code.push(part)
      pos+=part.length
    }
    code.push("main=c"+(count-1)+"(7)&255;//")
    const text=code.join("")
    assert(text.length<24*MiB)
    const src=Buffer.alloc(24*MiB,32)
    src.write(text)
    function expected() {
      let x=7
      for(let i=0;i<count;i++)for(let j=0;j<words;j++)
        x=(x^(j===0?heads[i]:100+i%117))+120+i%121
      return x&255
    }
    function verify(record) {
      const data=Buffer.from(record.bytes)
      assert(data.equals(Buffer.from(compile(src,target))),"dense delta differs from full build")
      const result=machine(target,data)(Buffer.alloc(0))
      assert.equal(result.status,expected())
      assert.equal(result.stdout.length,0)
    }
    verify(await session.compile(src))
    for(const i of [1,2,count-1]) {
      const change=String(++heads[i])
      src.write(change,starts[i])
      const next=await session.edit(starts[i],3,change)
      verify(next)
      const again=await session.repeat()
      assert.equal(again.backend,"repeat")
      assert(Buffer.from(again.bytes).equals(Buffer.from(next.bytes)))
    }
  } finally {await session.close()}
  console.log("ok ",host,"dense checked expressions, reference and dependent edits")
}

// Alternate large and small live entries over the same symbolic object
// updates. Code, labels, literals and the saved entry use adjacent ranges.
async function previewSizes(open,t,compile) {
  const options={stdlib:read("stdlib/Std.jalpkg")}
  const session=await open(t,options)
  try {
    const types=read("examples/reel.jal","utf8").split("main noalloc")[0]
    let prior=null,small=0,large=0
    for(const [count,term,extra=0] of [[12,149],[6200,149],[6200,405],[6800,405],
                                      [12,405],[12,405,1],[12,405],[12,149]]) {
      let source="use Std;"+types
      const values=[0,7]
      for (let i=0;i<39;i++) {
        const start=i?"step"+(i-1)+"(x)?":"x"
        source+="step"+i+"(x)?={v:="+start+";r:=Reel(100,15,4,3,15);"
        for(let j=0;j<24;j++) {
          const add=i===12&&j===14?term:149
          source+="edit r.resize(((v+13)&15)+1)?;v->(v^r.count())+"+add+
                  ";v->v^r.first();v->v^r.available();"
          for(const k of [0,1]) {
            const n=((values[k]+13)&15)+1
            values[k]=((values[k]^n)+add)^(160-4*n)^(60-3*n)
          }
        }
        source+="v;}"
      }
      // Include the 1024-byte index and the 12-byte literal header.
      const message="y".repeat(32*1024-1024-12+extra)
      source+='main={n=read;when n==0 {write "'+message+'";'+"write 10;".repeat(count)+
              '}print Math.max(1,step38(n)?);0;}//'+" ".repeat(MiB)
      let current
      if(prior===null)current=await session.compile(source)
      else {
        let i=0,k=0
        const common=Math.min(prior.length,source.length)
        while(i<common && prior[i]===source[i])++i
        while(i+k<common && prior[prior.length-1-k]===source[source.length-1-k])++k
        current=await session.edit(i,prior.length-k-i,source.slice(i,source.length-k))
      }
      prior=source
      const data=Buffer.from(current.bytes)
      assert(data.equals(Buffer.from(compile(source,t,options))),t+" preview workspace")
      if(!small)small=data.length
      if(count===6200)large=data.length
      if(count===6800)assert(data.length>large+10000,t+" expected large-frame fallback")
      if(extra)assert(data.length>small+10000,t+" expected literal fallback")
      if(count===12&&!extra)assert(data.length<small+1024,t+" compact entry was lost")
      const wasm=t==="wasm32"?new WebAssembly.Module(data):null
      const run=wasm?null:machine(t,data)
      for(const k of [0,1]){
        const input=k?7:0
        const expected=(input?"":message+"\n".repeat(count))+values[k]+"\n"
        if(wasm){
          const out=[]
          const app=new WebAssembly.Instance(wasm,{env:{read:()=>input,write:b=>out.push(b&255)}})
          assert.equal(app.exports.main(),0)
          assert(Buffer.from(out).equals(Buffer.from(expected)),t+" preview output")
        }else{
          const result=run(Buffer.of(input),{maxSteps:3000000})
          assert.equal(result.status,0)
          assert(result.stdout.equals(Buffer.from(expected)),t+" preview output")
        }
      }
    }
  } finally {await session.close()}
}

for (const [host,create] of factories) {
  const open=host==="native"?openNativeSession:(t,options)=>openSession(compiler,t,options)
  for (const target of ["wasm32","macos-arm64"]) await previewSizes(open,target,compile)
  console.log("ok ",host,"whole imports, compact labels, live entry and literal limits")
  await packedChanges(host)
  // The package travels in a separate prefix and must not shrink the user's
  // source window. A rejected edit must restore both the source and imports.
  const options = {stdlib:read("stdlib/Std.jalpkg")}
  const standard = await create(options)
  try {
    const source = read("examples/standard/core/imports.jal","utf8")+"main=Math.max(42,1);//"
    const expected = value=>Buffer.from(compile(source.replace("42",value),"wasm32",options))
    const huge = Buffer.alloc(max,32)
    huge.write(source)
    check(await standard.compile(huge),expected("42"),42,"full")
    const changed=expected("43")
    check(await standard.edit(source.indexOf("42"),2,"43"),changed,43,"patch")
    await assert.rejects(standard.edit(max,0," "),RangeError)
    check(await standard.repeat(),changed,43,"repeat")
    await assert.rejects(standard.edit(0,1,"?"),SyntaxError)
    check(await standard.repeat(),changed,43,"full")
    console.log("ok ",host,"one Std group, exact session window, one-byte overflow and recovery")
  } finally {await standard.close()}
  const session = await create()
  try {
    // The cost of this chain is spread over short unary functions.
    // Introducing a visible effect, even halfway through the chain,
    // must discard the compact image before the next request.
    const pieces=Array.from({length:30},(_,i)=>{
      const update=Array.from({length:16+i},(_,j)=>"s->(s^"+(i+j+1)+")+%"+(17+i+j)+";").join("")
      return "link"+i+"(x)={s:="+(i?"link"+(i-1)+"(x)":"x")+";"+(i===15?"do 1;":"")+update+"s;}"
    })
    const chain=pieces.join("\n")+"main=link29(83);\n//"+" ".repeat(MiB)
    const pivot=chain.indexOf("do 1;")
    const observed=chain.replace("do 1;","write 33;")
    const compact=image(chain), ordinary=image(observed)
    assert(compact.length*2<ordinary.length, "short functions should compact together")
    let total=83
    for(let i=0;i<30;i++)for(let j=0;j<16+i;j++)total=((total^(i+j+1))+17+i+j)>>>0
    check(await session.compile(chain),compact,total)
    for(let i=0;i<2;i++){
      check(await session.edit(pivot,5,"write 33;"),ordinary,total,null,[33])
      await assert.rejects(session.edit(pivot,9,"?"),SyntaxError)
      check(await session.repeat(),ordinary,total,null,[33])
      check(await session.edit(pivot,9,"do 1;"),compact,total)
    }
    console.log("ok ",host,"short unary chain, effect fallback and recovery")
    const prefix = Buffer.from("main=42;//")
    const huge = Buffer.alloc(max, 32)
    huge.set(prefix)
    check(await session.compile(huge),image("main=42;"),42,"full")
    check(await session.edit(5,2,"45"),image("main=45;"),45,"patch")
    await assert.rejects(session.edit(8,0," "), RangeError)
    await assert.rejects(session.compile(new Uint8Array(max+1)), RangeError)
    check(await session.repeat(),image("main=45;"),45,"repeat")
    check(await session.edit(prefix.length, max-prefix.length, ""),image("main=45;"),45)

    if (host==="wasm32") {
      // A release build relocates the entry call and both branch
      // directions after it is finished reading the oversized source.
      const code="buffer items[4];pick(x)={x<4=>x+1;x;}"+
        'main={v:=0;each i<16{picked=pick(i);v->v+picked;}write "ok";v;}//'
      const padded=Buffer.alloc(max,32)
      padded.write(code)
      for(const release of [false,true])for (const target of ["macos-arm64","linux-x64","wasm32"]){
        const normal=Buffer.from(compile(code,target,{release}))
        assert(normal.equals(compile(padded,target,{release})),target+" wide input")
      }
      assert.throws(()=>image(new Uint8Array(max+1)),RangeError)
    }
    // Moving either way over the normal source limit relocates both
    // directories. No body from the displaced directory can be reused.
    const normal = 26*MiB-8
    // The library is physically last and parsed first. Growing its body
    // must relocate the project directory as well as the instruction base.
    const client="use X;main=f();"
    const library="module X{f()=42;}"
    huge.write(client+"//")
    for (const size of [normal,max-1]) {
      const first=huge.subarray(0,size-library.length-1)
      const ref=image([client,library])
      check(await session.compile([first,library]),ref,42)
      const offset=library.indexOf("42")
      check(await session.editFile(1,offset,2,"127"),image([client,library.replace("42","127")]),127)
      if(size===max-1) await assert.rejects(session.editFile(0,0,0," "),RangeError)
      check(await session.editFile(1,offset,3,"42"),ref,42)
    }
    const edge = Buffer.alloc(normal,32)
    edge.set(Buffer.from('first(x)=x+1;main=first(41);//'))
    const normalRef = image("first(x)=x+1;main=first(41);")
    check(await session.compile(edge),normalRef,42,"full")
    for (const extra of [1,...[1,2,3,4].map(n=>n*5*MiB/4+1),6*MiB]) {
      check(await session.edit(normal,0,Buffer.alloc(extra,32)),normalRef,42,"full")
      check(await session.repeat(),normalRef,42,"repeat")
      check(await session.edit(normal,extra,""),normalRef,42,"full")
    }
    // A matching literal starts with no correction. A single word of
    // growth or shrinkage must keep the following functions reusable.
    {
      const body=name=>name+"(x)={v:=x;"+"v -> (v ^ 121) + 149;".repeat(64)+"v;}\n"
      let src=["one","two","three","four","five","six"].map(body).join("")+
        "main=one(7)+two(5)+six(3);"
      const at=src.indexOf("149",body("one").length)
      const expected=(x,first=149)=>{
        for(let i=0;i<64;i++) x=(x^121)+(i ? 149 : first)
        return x
      }
      await session.compile(src)
      for (const value of [405,149,405]) {
        src=src.slice(0,at)+value+src.slice(at+3)
        const changed=await session.edit(at,3,String(value))
        assert.equal(changed.reused,changed.functions-1)
        check(changed,image(src),expected(7)+expected(5,value)+expected(3),"patch")
      }
    }
    // Exercise more corrections than can fit into a reference's one-byte
    // count. Editing the reference itself must leave all other frames alone.
    const delta = (name, arg, count) => name+"(x)={v:=x;" +
      ("v -> (v ^ "+arg+") + "+(arg+1)+";").repeat(count) + "v;}"
    for (const n of [253,512,3073]) {
      const sample = (a,b,c) => delta("one",a,n)+delta("two",b,n)+delta("three",c,n)+
        "main=one(7)+two(5)+three(3);"
      function calculate(x, a, head=a) {
        for(let i=0;i<n;i++) x=(x^(i ? a : head))+a+1
        return x
      }
      let src=sample(21,33,45)
      const heads=[21,33,45]
      const answer=()=>calculate(7,21,heads[0])+calculate(5,33,heads[1])+calculate(3,45,heads[2])
      check(await session.compile(src),image(src),answer(),"full")
      for (const [index,after] of [[1,34],[0,22],[2,49]]) {
        const value=heads[index]
        heads[index]=after
        const at=src.indexOf("^ "+value)+2
        src=src.slice(0,at)+after+src.slice(at+2)
        const result=await session.edit(at,2,String(after))
        const full=image(src)
        check(result,full,answer())
      }
    }

    // A chain of dependent proposals collapses to one pair of arithmetic
    // steps per edit. During parsing it can touch the following functions
    // and labels. Exercise both the saved region and the safe fallback
    // after exceeding the previous directory's scratch area.
    for (const pairs of [64,1300]) {
      const actions="edit v.flip(1) as part,w.addTo(part,17);"+
        "edit w.flip(2) as part,v.addTo(part,21);"
      const make=n=>"object Acc(k){value()=k;flip(m)->{k->k^m;}"+
        "addTo(base:Acc,n)->{k->base.value()+n;}}"+
        "work(x)={v:=Acc(x);w:=Acc(0);"+actions.repeat(pairs).replace("part,17","part,"+n)+
        "v.value();}tail(x)=x+8;main=tail(work(7));"
      function answer(n) {
        let x=7
        for(let i=0;i<pairs;i++) x=((((x^1)+(i?17:n))^2)+21)>>>0
        return (x+8)|0
      }
      const initial=make(17)
      check(await session.compile(initial),image(initial),answer(17),"full")
      const offset=initial.indexOf("part,17")+5
      for(const n of [18,19,17]) {
        const changed=await session.edit(offset,2,String(n))
        check(changed,image(make(n)),answer(n),pairs===64?"patch":"full")
        check(await session.repeat(),image(make(n)),answer(n),"repeat")
      }
    }
    // Cross the point where labels switch from instruction slack to
    // source slack. Repeatedly edit the same and adjacent functions.
    for (const count of [629000,629500]) {
      let source=program(count,31,11)
      let ref=image(source)
      assert(ref.length >= 2*MiB)
      check(await session.compile(source),ref,42,"full")
      for (const [a,b,from] of [[32,11,"start"],[33,11,"start"],[33,12,"end"],[31,12,"start"],[31,11,"end"]]) {
        const at=source.indexOf(from+"()=")+from.length+3
        source=program(count,a,b)
        ref=image(source)
        check(await session.edit(at,2,String(from==="start"?a:b)),ref,a+b,"patch")
      }
      if(count===629500) {
        // Requesting a source whose tail overlaps the required table
        // must fail cleanly, without losing the previous valid source.
        const padding=Buffer.alloc(15*MiB,32)
        await assert.rejects(session.edit(source.length,0,padding),/compiler limit/)
        check(await session.repeat(),ref,42,"full")
      }
    }
    // An unrelated large body must not disable simultaneous edits to
    // functions on both sides of it or alter the code section prefix.
    const spread=fields=>"record Pair("+fields+");first(p:Pair)=p.x;big()={false=>{"+
      outputBlock(630000)+"0;}1;}last(p:Pair)=p.y;main=first(Pair(4,7))+last(Pair(8,13))+big();"
    check(await session.compile(spread("x,y")),image(spread("x,y")),18,"full")
    for(const fields of ["y,x","x,y","y,x","x,y"]) {
      check(await session.edit(12,3,fields),image(spread(fields)),fields==="x,y"?18:16,"patch")
    }
    // Two address entries per output, beyond the 196,604-byte name
    // and relocation window. A full rebuild must preserve the old labels.
    const overflow=n=>'v="abc";f(x)={false=>{'+('write v;'.repeat(12300))+'0;}x;}main=f('+n+');'
    check(await session.compile(overflow(41)),image(overflow(41)),41,"full")
    for(const n of [42,43]) {
      const source=overflow(n)
      check(await session.edit(source.length-4,2,String(n)),image(source),n,"full")
    }
    console.log("ok ",host,"32 MiB session boundary, dense deltas, both label placements, large code shifts, proposal compaction, sparse edits, text table exhaustion and recovery")
  } finally {await session.close()}
}
