import { strict as assert } from "node:assert"
import { readFileSync as read, existsSync } from "node:fs"
import { openNativeSession } from "../tools/native-session.mjs"
import { openSession } from "../web/session.mjs"

const probe=read("tests/text.jal","utf8")
const cases=[
  ["main=\"*\"[0];",42],
  ["v=\"*\";main=v[0];",42],
  ["main={v=\"*\";v[0];}",42],
  ["f(v:[u8])=v[0];main=f(\"*\");",42],
  ["v=\"A\";main={print v;42;}",42],
  ["main=\"xx*\"[\"\\x02\"[0]];",42],
  ["main=\"abc\".size+39;",42],
  ["v=\"你好\";main=v.size+36;",42],
  ["v=\"a*\";n=v.size;main=n+40;",42],
  ["v=\"a*\";main={x=v[1..2];x[0];}",42],
  ["main={v=\"a*\"[1..2];v[0];}",42],
  ["main={v=\"a*\";x=v[1..2];x[0];}",42],
  ["main={v=\"*\";x=v;x[0];}",42],
  ["v=\"*\";main={x=v;x[0];}",42],
  ["v=\"*\";main={each x in v {true=>x;}0;}",42],
  ["main={s:=0;each i,x in \"!!\"{s->s+x;}s-24;}",42],
  ["module M{v=\"*\";f()=v[0];}main=M.f();",42],
  ["module M{v=\"*\";}main=M.v[0];",42],
  ["module M{v=\"*\";}main=M.v.size+41;",42],
  ["module M{v=\"*\";}f(x:[u8])=x[0];main=f(M.v);",42],
  ["v=\"*\";buffer a[v.size];main={copy v into a;a[0];}",42],
  ["buffer a[1];main={copy \"*\" into a;a[0];}",42],
  ["buffer a[1];main={copy \"x*\"[1..2] into a;a[0];}",42],
  ["list a;main={a->copy \"*\";a[0];}",42],
  ["snapshot a;main={a->copy \"*\";a[0];}",42],
  ["list b;snapshot a;main={b[]->0;a->copy \"*\";a[0]+b[0];}",42],
  ["buffer x[3];list a;list b;main={b[]->21;x[1]->20;a->copy \"\\x01\";x[1]+a[0]+b[0];}",42],
  ["f()=\"*\";main=f();",null],
  ["v=\"*\";main={v[0]->42;0;}",null],
  ["main={v:=\"*\";0;}",null],
  ["v=\"*\";main={read into v[0..1];}",null],
  ["v=\"*\";main={copy v into v;42;}",null],
  ["main={v=\"*\";v[0]->1;0;}",null],
  ["main={x=\"*\";x[0:le32];}",71],
  ["v=\"*\";main=v[1];",71],
  ["main=\"\"[0];",71],
  ["v=\"\";main=v.size+42;",42],
  ["f(v:[u8])=v.size;main=f(\"\")+42;",42],
  ["v=\"*\";main={x=v[1..1];print x;x.size+42;}",42],
  ["x=\"*\";main={y=\"*\";write x;write y;42;}",42],
  ["main={print \"*\".size;42;}",42],
  ["main={print \"x*\"[1..2];42;}",42],
  ["main={write from \"a*\"[1..2];42;}",42],
  ["module A{v=\"*\";}main={write from A.v[0..1];42;}",42],
  ["main=\"ax*\\0\"[0:le32]>>16;",42],
  ["main={q=\"\";each x in q{0==0=>0;}42;}",42],
  ["v=\"012\";main={each i in 0..v.size{write v[i];}42;}",42],
  ["f(edit v:[u8])={v[0]->42;0;}main=f(edit \"*\");",null],
  ["f(edit v:[u8])={v[0]->42;0;}s=\"x\";main=f(edit s);",null],
  ["a=\"x\";main={a->copy \"*\";0;}",null],
  ["a=\"\\x2a\";main=a[0];",42],
  ["v = \"a\\n*\\t\";main=v[2];",42],
  ["v=\"a1234\";main={s:=0;each i,b in v[1..5]{s->s+b-48;}s+32;}",42],
  ["v=\"\\x00\";module B{v=\"*\";get()=v[0];}main=B.get();",42],
  ["b=\"A\";module B{v=\"*\";}main={z=B.v;z[0];}",42],
  ["buffer a[5];main={copy \"a*\"[0..\"aa\".size] into a;a[1];}",42],
  ["v=\"*\";main={x=v; each i<10{do x[0];}x[0];}",42],
  ["s=\"012\";main={each i,v in s{v==50=>i+40;}0;}",42],
  ["main={write(\"a\");0;}",null],
  ["main={print (\"a\");0;}",null],
  ["main={write(1);0;}",null],
  ["main={print(1);0;}",null],
  ["main={print (21+21)*2;42;}",42],
  ["main={print (\"*\"[0])*2;42;}",42],
  ["record R(x);main={print (R(42)).x;42;}",42],
  ["main={write //word\n(\"a\") ;0;}",null],
  ["main={\"abc\"==\"abc\"=>42;0;}",42],
  ["main={\"\"==\"\"=>42;0;}",42],
  ["main={\"\"!=\"x\"=>42;0;}",42],
  ["main={\"abc\"!=\"abb\"=>42;0;}",42],
  ["main={\"abcde\"!=\"abcdf\"=>42;0;}",42],
  ["v=\"012345678901\";main={v[1..8]==\"1234567\"=>42;0;}",42],
  ["f(a:[u8],b:[u8])=a==b;main={f(\"hello\",\"hello\")=>42;0;}",42],
  ["buffer a[2];main={a[0]->42;a==\"*\\0\"=>42;0;}",42],
  ["buffer a[2]:u32;buffer b[2]:u32;main={a[0]->42;b[0]->42;a==b=>42;0;}",42],
  ["record R(n,ok:bool);list a:R;snapshot b:R;main={a[]->R(42,true);b->copy a;a==b=>42;0;}",42],
  ["list a;list b;main={a[]->42;b[]->42;a==b=>42;0;}",42],
  ["list a;list b;main={a[]->42;b[]->42;a==b and b==\"*\"=>42;0;}",42],
  ["list a;list b;main={a[]->42;b[]->42;a!=b or b==\"*\"=>42;0;}",42],
  ["buffer a[1];f()={a[0]->2;0;}main={a==a[f()..1]=>42;0;}",null],
  ["main={\"1\"==1=>42;0;}",null],
  ["main={1==\"1\"=>42;0;}",null],
  ["buffer a[1]:bool;main={a==\"\\0\"=>42;0;}",null],
  ["main={\"abc\"<\"def\"=>42;0;}",null],
  ["main={print \"abc\";write \"x\";42;}",42],
  ["main={v=\"abc\";write v;42;}",42],
  ["main={print \"hello // }\";42;}",42],
  ["text=\"abc\";main={write text[1..text.size];42;}",42],
  ["main={v=\"abc\";v==\"abc\"=>42;0;}",42],
  ["module T { s=\"word\"; n=s.size; check()=s.size; }main=T.check()*10+T.n-2;",42],
  ["v=\"xx\";module M {v=\"*\";get()=v[0];}main=M.get();",42],
  ["v=\"xx\";module M {v=\"*\";get()={v[0];}}main=M.get();",42],
  ["module M {v=\"*\";get()={v.size;}}main=M.get()+41;",42],
  ["module M {v=\"*\";get()={v[0];}}main=M.get();",42],
  ["main={v=\"*\";q=v[0..v.size];q==\"*\"=>42;0;}",42],
  ["recur(data:[u8])={data.size==1=>data[0];next data[1..data.size];}main=recur(\"123*\");",42],
  ["module A[T]{same(a:[T],b:[T])=a==b;}use A[u8] as B;main={B.same(\"a\",\"a\")=>42;0;}",42],
  ["buffer x[3]:bool;list flags:bool;main={each i<3{flags[]->false;}x==flags=>42;0;}",42],
  ["record R(x,y:bool);buffer a[2]:R;buffer b[2]:R;main={a[1].y->true;a!=b=>42;0;}",42],
  ["record R(x);buffer a[2]:R;buffer b[2]:u32;main={a!=b=>42;0;}",null],
  ["record R(x);record S(x);buffer a[2]:R;buffer b[2]:S;main={a==b=>42;0;}",null],
  ["buffer a[1];buffer b[1]:bool;main={a==b=>42;0;}",null],
  ["buffer a[1];buffer b[1]:u32;main={a==b=>42;0;}",null],
  ["buffer a[0xFF];f(edit v:[u8])={v[0]->42;0;}main={x=a;do f(edit a);x==a=>42;0;}",null],
  ["buffer a[3];buffer b[3];g()={a[0]->1;0;}main={a==b[g()..3]=>42;0;}",null],
  ["list a;list b;g()={a[]->1;0;}main={a==b[g()..0]=>42;0;}",null],
  ["list a;list b;g()={b[]->42;0;}main={a[]->42;a==b[g()..1]=>42;0;}",42],
  ["list a;list b;g()={each i<50000{a[]->42;}0;}main={b[]->42;b==a[g()..1]=>42;0;}",42],
  ["list a;list b;g()={each i<50000{a[]->42;}0;}main={b[]->42;z=b;b==a[g()..1] and z[0]==42=>42;0;}",42],
  ["main={x:=\"*\"[0];x->\"ab\"[0]-55;x;}",42],
  ["main={v=\"**\";x:=v[0];x->v[1];x;}",42],
  ["v=\"a\";main={v.size->0;42;}",null],
  ["main={x=\"a\";x.size->0;42;}",null],
  ["main={x=\"ab\"[1..2];x[0]->0;0;}",null],
  ["main={x=\"a\";do read into x[0..1];0;}",null],
  ["main={do read into \"a\"[0..1];0;}",null],
  ["main={copy \"a\" into \"b\";0;}",null],
  ["name=\"abc\";main={copy name into name;0;}",null],
  ["name=\"abc\";main={name[]->1;0;}",null],
  ["name=\"abc\";main={name->42;0;}",null],
  ["name=\"a\";main=name;",null],
  ["main=\"hello\";",null],
  ["main={print \"abc\".bad;0;}",null],
  ["main={v=\"\\z\";0;}",null],
  ["main={v=\"\\xgg\";0;}",null],
  ["main={v=\"x\n\";0;}",null],
  ["v=\"x\";n=v;main=0;",null],
  ["main={a=\"a\";b=\"b\";a+b;}",null],
  ["main={v=\"abc\";v[3];}",71],
  ["main={v=\"\";v[0:le32];}",71],
  ["main={write \"abc\"[0..4];0;}",71],
  ["main={write from \"abc\"[2..1];0;}",71],
  ["main={\"x\"[0..2]==\"x\"=>42;0;}",71],
  ["main={\"x\"==\"y\"[0..2]=>42;0;}",71]
]

const bytes=(...items)=>Buffer.concat(items.map(item=>typeof item==="number"?Buffer.of(item):Buffer.from(item)))
const title=Buffer.from("Jalium"),greeting=Buffer.from("你好"),binary=bytes(0,255,";{}//\n")

function* messages() {
  yield [bytes(0),0,bytes("Jalium\n6\n",binary,greeting,10)]
  for(const [index,value] of [greeting,title,binary,"","Jal"].entries())
    yield [bytes(1,value),index+42,bytes()]
  yield [bytes(1,Buffer.alloc(1024)),0,bytes()]
  yield [bytes(1,Buffer.alloc(1025)),75,bytes()]
  yield [bytes(2),42,greeting]
  for(let lo=0;lo<=7;lo++)for(let hi=0;hi<=7;hi++)
    yield [bytes(3,lo,hi),lo<=hi && hi<=6?0:71,title.subarray(lo,hi)]
  yield [bytes(4,2,0,0,0),65,bytes()]
  for(const n of [0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,30,31,32,33,63,64,65,127,128,129,254,255]) {
    const value=Buffer.from(Array.from({length:n},(_,i)=>(n+i*7)%256))
    yield [bytes(4,n,value,value),0,bytes()]
    for(let i=0;i<n;i++) {
      const other=Buffer.from(value)
      other[i]^=255
      yield [bytes(4,n,value,other),1,bytes()]
    }
  }
  yield [bytes(5),42,bytes("ab")]
}

function* templates(){
  const key="{{name}}"
  yield* ["","{{nam","{{name}","{{NAME}}",key,key+key,"{{"+key+"}}",key+"\0"+key,"你好，"+key+"！"]
  for(let n=0;n<100;n++) {
    const p="\0{中文}"+key+"}}\n"+key.slice(n%9)
    yield p.repeat(n)
  }
  for(let n=65528;n<=65537;n++)yield "x".repeat(n-key.length)+key
}

export async function verifyText({all,build,compile,execute,format,host,run,source,
                                  directCompile,seedCompile,selfWasm,nativeCompiler}) {
  let comparisons=0,native=0,responses=0,substitutions=0,patches=0
  for(const [text,expected] of cases) {
    if(expected===null) {
      let message
      assert.throws(()=>directCompile(text),e=>{message=e.message;return e instanceof SyntaxError},text)
      assert.throws(()=>seedCompile(text),e=>e instanceof SyntaxError && e.message===message,text)
    } else for(const release of [false,true]) {
      const image=build(text,"wasm32",{release})
      assert.deepEqual(image,Buffer.from(compile(text,"wasm32",{release})))
      if(expected===71)assert.throws(()=>execute(image),WebAssembly.RuntimeError)
      else assert.equal(execute(image)[0],expected,text)
    }
  }

  const example=source("substitute")
  const repeat="a=\"literal block!\";b=\"literal \\x62lock!\";main={write a;write b;0;}"
  const dead="unused()={msg=\"ignored literal\";write msg;0;}"
  for(const target of all)for(const release of [false,true]) {
    for(const [code,path] of [[probe,"bin/text"],[example,"bin/substitute"]]) {
      const image=build(code,target,{release})
      format(target,image)
      assert.deepEqual(image,Buffer.from(compile(code,target,{release})))
      if(target===host && release && existsSync(path))assert.deepEqual(image,read(path))
    }
    const image=build(repeat,target,{release})
    assert.deepEqual(image,Buffer.from(compile(repeat,target,{release})))
    assert(image.indexOf("literal block!")>=0)
    assert.equal(image.indexOf("literal block!"),image.lastIndexOf("literal block!"))
    const pruned=build(dead+repeat,target,{release})
    if(release)assert.deepEqual(pruned,image)
    else assert(pruned.includes("ignored literal"))
    assert.deepEqual(build('text="abc";main=text.size;',target,{release}),build("main=3;",target,{release}))
  }

  for(const release of [false,true]) {
    const image=build(probe,"wasm32",{release})
    let input,pos,output
    const app=new WebAssembly.Instance(new WebAssembly.Module(image),{env:{
      read:()=>input[pos++]??256,write:n=>output.push(n&255)
    }})
    for(const [data,status,out] of messages()) {
      input=data
      pos=0
      output=[]
      if(status===71)assert.throws(()=>app.exports.main(),WebAssembly.RuntimeError)
      else assert.equal(app.exports.main(),status)
      const want=status===71?bytes():out
      assert.deepEqual(Buffer.from(output),want)
      if(release && existsSync("bin/text") && (comparisons%31===0||data[0]!==4)) {
        assert.deepEqual(run("bin/text",input,status).stdout,want)
        native++
      }
      comparisons++
    }
    const renderer=build(example,"wasm32",{release})
    for(const text of templates()) {
      input=Buffer.from(text)
      const status=input.length>65536?75:0
      const want=Buffer.from(status?"":text.replaceAll("{{name}}","Jalium"))
      assert.deepEqual(execute(renderer,input),[status,want])
      if(release && existsSync("bin/substitute") && (substitutions%9===0||input.length>=65528)) {
        assert.deepEqual(run("bin/substitute",input,status).stdout,want)
        native++
      }
      substitutions++
    }
  }
  // Long direct output and a named byte view use the same data and
  // address pair. Repeated spellings must share one decoded payload.
  let literals=0
  for(const target of all)for(const release of [false,true]) {
    for(const [c,n] of [["x",3],["x",4],["x",12],["x",13],["x",14],["x",18],["x",19],["x",25],["!",17],["!",18],["!",19],["!",25],["!",26],["x",2048]]) {
      const payload=c.repeat(n)
      const direct='main={write "'+payload+'";0;}'
      const named='v="'+payload+'";main={write v;0;}'
      const image=build(direct,target,{release})
      assert.deepEqual(image,Buffer.from(compile(direct,target,{release})))
      const view=build(named,target,{release})
      if(target==="wasm32" ? (c==="!"?3:4)*n>=52 : n>=4)assert.deepEqual(image,view)
      else assert(image.length<=view.length, target+" "+c+n)
      if(n<64) {
        const hex="\\x"+c.charCodeAt(0).toString(16)
        const escaped='main={write "'+hex.repeat(n)+'";0;}'
        assert.deepEqual(build(escaped,target,{release}),image)
        assert.deepEqual(Buffer.from(compile(escaped,target,{release})),image)
      }
      if(target==="wasm32")assert.deepEqual(execute(image),[0,Buffer.from(payload)])
      if(n===2048 && !target.startsWith("macos"))assert(image.length<4096)
      literals++
    }
    const raw='main={write "今日\\x00'+ 'q'.repeat(40)+'";print "今日\\0'+'q'.repeat(40)+'";0;}'
    const data=bytes("今日",0,"q".repeat(40))
    const repeated=build(raw,target,{release})
    assert.deepEqual(repeated,Buffer.from(compile(raw,target,{release})))
    assert(repeated.includes(data))
    assert.equal(repeated.indexOf(data),repeated.lastIndexOf(data))
    if(target==="wasm32")assert.deepEqual(execute(repeated),[0,bytes(data,data,10)])
    literals++
  }
  for(const n of [0,1,3,4,5,7,8,15,16,17,63,64,127,128,255,4096,65535,65536,65537]) {
    const data="z".repeat(n)
    const code='text="'+data+'";main={write text;0;}'
    const image=build(code,"wasm32")
    assert.deepEqual(image,Buffer.from(compile(code)))
    assert.deepEqual(execute(image),[0,Buffer.from(data)])
  }
  const wasm=await WebAssembly.compile(selfWasm)
  for(const target of all) {
    const sessions=[await openSession(wasm,target)]
    if(nativeCompiler)sessions.push(openNativeSession(target))
    for(const session of sessions) {
      let text='title="ABC";get()=title[0];f()={x="ABC";x==title=>get();42;}main=f();'
      function check(result,value) {
        assert.deepEqual(Buffer.from(result.bytes),build(text,target))
        if(target==="wasm32")assert.equal(execute(result.bytes)[0],value)
        if(result.backend==="patch")patches++
        responses++
      }
      async function replace(from,to,value,backend) {
        const at=text.indexOf(from)
        assert(at>=0)
        const result=await session.edit(Buffer.byteLength(text.slice(0,at)),Buffer.byteLength(from),to)
        text=text.replace(from,()=>to)
        check(result,value)
        if(backend)assert.equal(result.backend,backend,target+' '+from.slice(0,36)+' to '+to.slice(0,36))
      }
      try {
        check(await session.compile(text),65)
        await replace('ABC','BCD',42)
        await replace('ABC','BCD',66)
        await replace('title[0]','title[2]',68)
        await replace('x==title','x!=title',42)
        await replace('x="BCD"','x="A"',68)
        await assert.rejects(replace('title[2]','title[true]'),/type mismatch/)
        check(await session.repeat(),68)
        await replace('title="BCD"','title="\u4e2d"',173)
        await replace("中","CDE",69)
        await replace('x="A"','x="CDE"',42)
        await replace('x!=title','x==title',69)
        text='main={v="*";v[0];}'
        check(await session.compile(text),42)
        await replace('v="*";v[0];','n=42;n;',42)
        await replace('n=42;n;','v="j";v[0];',106)
        await replace('"j"','"k"',107,"patch")

        // Equal encoded sizes can still change the data or the use graph.
        text='emit(x)={write "a very long string of data...";x+2;}f(x)=x+1;main=emit(f(5));'
        check(await session.compile(text),8)
        await replace("x+1","x+3",10,"patch")
        await replace("very","VERY",10,"patch")
        await replace("VERY","V\\x45RY",10,"unchanged")
        await replace("x+2","x+4",12,"patch")
        await replace("f(5)","f(6)",13,"patch")
        await replace("V\\x45RY","longer",13,"full")
        await replace("x+4","x+5",14,"patch")
        await replace("longer","short.",14,"patch")
        await replace("short.","中文",14,"patch")
        await replace("中文","这里",14,"patch")

        text='a(x)={v="X";x+v[0];}b(x)={v="Y";x+v[0];}main=b(a(0));'
        check(await session.compile(text),177)
        await replace('"Y"','"X"',176,"full")
        await replace('a(0)','a(1)',177,"patch")
        await replace('"X"','"Z"',179,"full")
        await replace('"X"','"W"',178,"patch")

        // Nested duplicates use scratch below the final live node.
        // Choose a payload spanning the 4 KiB hash boundary.
        const block="z".repeat(5000)
        text='f(x)={write "'+block+'";x+1;}g(x)={write "'+block+'";x+1;}main=g(f(4));'
        check(await session.compile(text),6)
        await replace('f(4)','f(5)',7,"patch")
        await replace('f(5)','f(6)',8,"patch")
        const other="a"+block.slice(1,-1)+"b"
        await replace(block,other,8,"full")
        await replace(other,"c"+block.slice(1,-1)+"d",8,"patch")
        await replace('f(6)','f(7)',9,"patch")

        text='s="*";main={write s;0;}'
        check(await session.compile(text),0)
        await replace("0;","1;",1,"patch")
      } finally {await session.close()}
    }
  }
  console.log("ok ",cases.length,"text and sequence programs,",comparisons,"messages,",substitutions,
              "template streams,",native,"native runs,",literals,"literal layouts,",responses,"incremental comparisons,",patches,"patches")
}
