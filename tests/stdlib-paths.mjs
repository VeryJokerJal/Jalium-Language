import {strict as assert} from "node:assert"
import {compact,packStandard,unpack} from "../tools/standard-package.mjs"
import {standardHeader} from "../web/compiler.mjs"

// Hand-built frames bypass the packer's validation to test both compiler
// readers, including compatibility with the pre-directory Std1 format.
function frame(body, version=2) {
  let sum=0
  for (const byte of Buffer.from(body)) sum=(sum*31+byte)>>>0
  return Buffer.from(`Std${version}\n${sum}\n${body}`)
}
function record(path, code) {
  const body="{"+code+"}\n"
  return "module "+path+" "+Buffer.byteLength(body)+body
}
function source(path, ...lines) {
  return Buffer.from("module "+path+" {\n    "+lines.join("\n    ")+"\n}\n")
}

// Swapping two implementations of equal size must invalidate the image
// even when the edit itself only changes an unrelated literal.
function changePackage(raw,compile,execute) {
  const body="use Std;main={"+" ".repeat(1024)+"One.f()+0;}//"+".".repeat(256*1024)
  const enc=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b}
  const make=n=>frame(record("One","f()="+n+";"))
  const full=Buffer.concat([Buffer.from("b"),enc(body.length),Buffer.from(body)])
  const edit=Buffer.concat([Buffer.from("+"),enc(body.indexOf("0")),enc(1),enc(1),Buffer.from("1")])
  const parts=[Buffer.of(64)]
  const before=make(41),after=make(42)
  assert.equal(before.length,after.length)
  parts.push(standardHeader(before),full,standardHeader(after),edit,Buffer.of(81))
  const result=raw.run(parts)
  assert.equal(result.status,0)
  const bytes=Buffer.from(result.bytes)
  let start=0
  for(const [source,stdlib,answer] of [[body,before,41],[body.replace("0","1"),after,43]]) {
    assert.equal(bytes[start],64)
    const end=start+14+bytes.readUInt32LE(start+1)
    const image=bytes.subarray(start+14,end)
    assert.deepEqual(image,Buffer.from(compile(source,"wasm32",{stdlib})))
    assert.equal(execute(image)[0],answer)
    start=end
  }
  assert.equal(start,bytes.length)
}

export async function verifyPaths({compile, check, invalid, execute, stdlib, code, sessions, worker, raw}) {
  changePackage(raw,compile,execute)
  // Ignore unused I/O and text on either side of two live functions.
  // The helper is used transitively. All application frames stay callable.
  const dead=name=>name+'()={write "not in the image"; 7;}'
  const wide=frame(record("Choice",dead("before")+'get()=helper();'+dead("gap")+'helper()=42;'+dead("after")))
  const narrow=frame(record("Choice",'get()=helper();helper()=42;'))
  const select="use Std;main=Choice.get();"
  for(const target of ["wasm32","linux-x64","linux-arm64","macos-x64","macos-arm64","windows-x64","windows-arm64"]){
    const app=Buffer.from(compile(select,target,{stdlib:wide}))
    assert(!app.includes("not in the image"),target)
    if(target==="wasm32"){
      assert.deepEqual(app,Buffer.from(compile(select,target,{stdlib:narrow})))
      assert.equal(new WebAssembly.Instance(new WebAssembly.Module(app)).exports.main(),42)
    }
  }
  const calculate='main={v=Convert.parseU32("21")?;print Math.max(v,42);do Console.writeLine("ok");0;}'
  const all="use Std;"
  for (const group of [all,"use Std.*;","use ::Std;","use ::Std.*;",all+all,all+"use Std.IO;use Std.Math;"]) {
    check([group,calculate],0,"42\nok\n")
    check([calculate,group],0,"42\nok\n")
  }
  check('use Std;main={v:=0;each i in 0..Math.max(7,3){v->v+i;}v+21;}',42)
  check('use Std;module App { run()=Math // source\n . max(42,0); }main=App.run();',42)
  // The body scanner may run after an early Std2 directory. A late
  // directive, a shorter source and the seed scanner are independent controls.
  const padding="//"+".".repeat(8192)+"\n"
  const direct=`main={
    total:=0;
    each i in 0..Math // braces, quotes and names in comments stay inert " } Missing.foo
      . max(5,7) { total->total+i; }
    do Console.writeU32(total);
    write le"!";
    write '\\n';
    total+21;
  }`
  for(const release of [false,true]){
    const build=(unit,pkg=stdlib)=>compile(unit,"wasm32",{stdlib:pkg,release})
    const expected=build(all+direct)
    assert.deepEqual(execute(expected),[42,"21!\n"])
    assert.deepEqual(build(all+padding+direct),expected)
    assert.deepEqual(build(padding+direct+all),expected)
    const custom=frame(record("Other.little","inc(x)=x+%1;")+
      record("Other.unit","ok(x)=x+%1;")+record("Other.alpha","f(x)=x+%1;"))
    const body="module App {use unit;go()={x=39;n=little.inc(x);ok(alpha.f(n));}}main=App.go();"
    const result=build(all+padding+body,custom)
    assert.deepEqual(execute(result),[42,""])
    assert.deepEqual(build(body+all,custom),result)
    const wide="main={ n=0x100000000000000000000000000000000; n==0x100000000000000000000000000000000 => 42;0;}"
    assert.deepEqual(build(all+padding+wide),build(all+wide))
  }
  invalid(all+padding+"main={\n v:=1;\n v->v+1;\n Missing.f(v);}",/line 5/)
  check('use Std;use Math as M;main=M.max(42,1);',42)
  check('use Std;use Math;main=max(min(2,5),42);',42)
  check('use Std.Math . *;main=max(min(42,88),2);',42)
  check('use Std.IO.Console.*;main={do writeLine("hi");0;}',0,"hi\n")
  check('use Std.Text.*;main=length("ok")?+40;',42)
  check('module Std {value=42;}use Std;main=value;',42)
  check('module Std {value=42;}use Std.*;main=value;',42)
  check('module Std {Math=40;}use ::Std;use Std as Local;main=Math.max(1,Local.Math)+2;',42)
  check('use Std;main={Math=42;Math;}',42)
  invalid("use Std;main=max(3,5);",/unknown name|type mismatch/)
  invalid("use Std;main=BadLibrary.name();",/unknown name|type mismatch/)
  invalid("use Std.IO;main=Math.max(3,5);",/unknown name|type mismatch/)
  invalid("use Std.Math.*;max(x)=x;main=0;",/duplicate/)
  invalid("use Std.Math.* as M;main=0;",/expected ;/)
  invalid("use Std.Math*;main=0;",/expected ;/)
  invalid("use Std.Math.max.*;main=0;",/member/)
  invalid("use Std.IO.* main=0;",/expected ;/)
  invalid("use Std.IO as M;main=0;",/expected ;/)
  invalid("use Std.Unknown.*;main=0;",/library/)
  const main=code("path/main.jal"), use=code("path/imports.jal")
  for (const files of [[main,use],[use,main],[main,use,use]]) check(files,0,"说明.txt\n")
  for (const group of ["use Std;", "use Std.IO.Path;use Std.IO.Console;", "use Std . IO . *;", "use ::Std.IO;"]) {
    check([main,group],0,"说明.txt\n")
  }
  const consoleImport="use Std.IO.Console;"
  check(consoleImport+main.replace("Path.","P.")+"use Std . IO // namespace\n . Path as P;",0,"说明.txt\n")
  check(consoleImport+main.replace("Path.","")+"use ::Std.IO.Path.fileName;",0,"说明.txt\n")
  invalid(main,/unknown name|type mismatch/)
  invalid(use+"main=fileNameStart(\"a\")?;",/type mismatch/)
  invalid(use+"main=Text.length(\"x\")?;",/type mismatch|unknown name/)
  invalid("use Std.IO.Path;use Std.IO.Console as Path;main=0;",/duplicate/)
  invalid(use+"use Std.IO.Console as Path;main=Path.fileNameStart(\"x\")?;",/duplicate/)
  invalid("use Std.IO.Path.unknown;main=0;",/member/)
  invalid("use Std.Path;main=0;",/library/)
  for (const path of ["Std","Std.*","::Std","Std.IO","Std.IO.*","Std.Math.*","Std.IO.Path","Std.Other.File","::Std.One.Two.Three.Leaf"]) {
    const statement="use "+path+";main=0;"
    invalid(statement,/missing Std package/,{})
    invalid(statement,/incompatible Std package/,{stdlib:frame("module Math {}\n",3)})
    invalid(statement,/damaged Std package/,{stdlib:Buffer.from("truncated")})
  }
  check("module Std { Path=42; } use Std.Path;use Std.IO.Path as P;main=Path+P.fileNameStart(\"x\")?;",42)
  check(use+`buffer dst[4];
    part(x:[u8])? noalloc = Path.fileNameInto(edit dst,x)?;
    main={
        do part("x/好")?;
        print part("too-long") catch e=>e;
        write dst[0..3];
        print part("/")?;
        print part("")?;
        print part("a/b/")?;
        print part("a\\x00b") catch e=>e;
        print part("\\xff/b") catch e=>e;
        print part("x\\\\y")?;
        0;
    }`,0,"75\n好0\n0\n0\n65\n65\n3\n")
  const a=source("One.Two.Three.Leaf","answer() = 20;")
  const b=source("Other.Leaf","answer() = 22;")
  const c=source("One.Two","use Other.Leaf;","value() = Leaf.answer();")
  const spare=source("Extra","unused() = 7;")
  const roots=["Std.One.Two","Std.One.Two.Three.Leaf"]
  const {bytes,catalogue}=packStandard([a,c,b,spare],roots)
  assert.deepEqual(Object.keys(catalogue.modules),[roots[1],roots[0],"Std.Other.Leaf"])
  assert.deepEqual(bytes,packStandard([a,c,b,spare],roots.slice().reverse()).bytes)
  // The compact, installable sources must preserve import closure,
  // declaration names, line numbers and the insides of literals.
  const packed=packStandard([a,c,b,spare].map(compact),roots)
  const modules=unpack(packed.bytes)
  assert.deepEqual(modules,[a,c,b].map(compact))
  assert.deepEqual(Object.keys(packed.catalogue.modules),Object.keys(catalogue.modules))
  for(const [key,m] of Object.entries(packed.catalogue.modules)){
    assert.deepEqual(m.dependencies,catalogue.modules[key].dependencies)
    assert.deepEqual(m.functions,catalogue.modules[key].functions)
  }
  const literal=Buffer.from('module Literal {\n    text() = {\n        // discarded\n        write "a = b; { } // c";\n        42;\n    }\n}\n')
  const small=compact(literal)
  assert.equal(small.toString().split("\n").length,literal.toString().split("\n").length)
  assert(small.includes('write "a = b; { } // c";'))
  assert.deepEqual(compact(small),small)
  const compare=Buffer.from(`module Logic {
    same(x,y) = {
        // This comment must preserve the line number.
        x == y and x >= y and x <= y and !(x != y);
    }
    text() = {
        write "x == y; x >= y; x <= y; x != y";
        0;
    }
}
`)
  const comp=compact(compare)
  assert(comp.includes("x==y and x>=y and x<=y and !(x!=y);"))
  assert(comp.includes('"x == y; x >= y; x <= y; x != y"'))
  assert.deepEqual(compact(comp),comp)
  const src="use Std.One.Two.Three.Leaf as A; use Std.Other.Leaf as B; use Std.One.Two; main=A.answer()+Two.value()+B.answer()-22;"
  for (const release of [false,true]) {
    const build=(text,pkg)=>compile(text,"wasm32",{stdlib:pkg,release})
    for(const logic of [compare,comp]) {
      const pkg=packStandard([logic]).bytes
      assert.equal(execute(build("use Std.Logic; main={Logic.same(7,7) and !Logic.same(7,8)=>42;1;}",pkg))[0],42)
    }
    assert.equal(execute(build(src,bytes))[0],42)
    assert.equal(execute(build(src,packed.bytes))[0],42)
    for (const group of ["use Std.One;", "use Std.One.*;", "use Std.One.Two;", "use Std.One.Two.Three;use Std.One.Two as Two;"]) {
      assert.equal(execute(build(group+"main=Leaf.answer()+Two.value();",bytes))[0],42)
    }
    assert.equal(execute(build("use Std.One.Two.*;main=Leaf.answer()+value();",bytes))[0],42)
    assert.equal(execute(build("use Std;main=Two.value();",bytes))[0],22)
    assert.equal(execute(build("use Std.Other;main=Leaf.answer();",bytes))[0],22)
    const privateBody=frame(record("One","_hidden=42;answer()=_hidden;"))
    for (const opening of ["use Std.One.*;", "use Std;use One.*;", "use Std;use One;",
                           "use Std.One as O;use O.*;", "use Std.One as O;use O;"]) {
      assert.equal(execute(build(opening+"main=answer();",privateBody))[0],42)
      assert.equal(execute(build(opening+"_hidden=1;main=answer()+_hidden;",privateBody))[0],43)
      invalid(opening+"main=_hidden;",/unknown name|type mismatch/,{stdlib:privateBody,release})
    }
    assert.equal(execute(build("module Local{_v=42;}use Local.*;main=_v;",privateBody))[0],42)
    assert.equal(execute(build("use Std.Math; main=Math.answer();",frame("module Math { answer()=42; }\n",1)))[0],42)
    assert.equal(execute(build("use Std.IO.Console;main=Console.value();",frame("module Console { value()=42; }\n",1)))[0],42)
    // Unused source may contain an unsupported declaration. Its length
    // must be checked but its tokens must never reach the parser.
    const lazy=frame(record("Unused","broken = ;")+record("One.Two","value() = 42;"))
    assert.equal(execute(build("use Std.One.Two;main=Two.value();",lazy))[0],42)
    const local='module X {Unused=41;} main={Unused=1;X.Unused+Unused;}'
    assert.equal(execute(build(all+local,lazy))[0],42)
    assert.deepEqual(build(all+'// Unused.m()\n main=Two.value();',lazy),build('use Std.One.Two;main=Two.value();',lazy))
    assert.equal(execute(build(all+'main={write "Unused.m()";42;}',lazy))[0],42)
    assert.deepEqual(build(all+"main=42;",stdlib),build("main=42;",stdlib))
    const dynamic="main=Math.max(read,42);"
    assert.deepEqual(build(all+dynamic,stdlib),build("use Std.Math;"+dynamic,stdlib))
    assert.deepEqual(build("use Std.Math.*;main=max(read,42);",stdlib),build(all+dynamic,stdlib))
    if (release) assert.deepEqual(build("main=42;",stdlib),build(use+"main=42;",stdlib))
  }
  invalid("use Std.One.Two.Three.Leaf;use Std.Other.Leaf;main=0;",/duplicate/,{stdlib:bytes})
  invalid("use Std;main=Leaf.answer();",/duplicate/,{stdlib:bytes})
  invalid("use Std.One.Two as T;main=Leaf.answer();",/unknown name|type mismatch/,{stdlib:bytes})
  const hidden=frame(record("A.One","use B.Two;f()=Two.x();")+record("B.Two","x()=1;"))
  invalid("use Std.A;main=One.f()+Two.x();",/unknown name|type mismatch/,{stdlib:hidden})
  invalid("use Std.A.One.*;main=f()+Two.x();",/unknown name|type mismatch/,{stdlib:hidden})
  for (const body of [
    record("One.Two","use Missing;"),
    record("One.Two","use Other.Leaf;")+record("Other.Leaf","use One.Two;"),
    record("One.Two","")+record("One.Two",""),
    "module One.Two 100{}\n", "module One.Two 0{}\n"
  ]) invalid("use Std.One.Two;main=0;",/damaged Std package/,{stdlib:frame(body)})
  assert.throws(()=>packStandard([a,a]),/Duplicate module/)
  assert.throws(()=>packStandard([c]),/Missing dependency/)
  assert.throws(()=>packStandard([source("A","use B;"),source("B","use A;")]),/Cyclic/)
  assert.throws(()=>packStandard([source("A","B() = 1;"),source("A.B","x() = 2;")]),/Ambiguous/)
  assert.throws(()=>packStandard([source("A..B","x() = 2;")]),/Invalid module path/)
  for (const open of sessions) {
    const session=await open()
    try {
      const text=use+"main=Path.fileNameStart(\"a/b\")?;"
      const first=await session.compile(text)
      assert.deepEqual(Buffer.from(first.bytes),Buffer.from(compile(text)))
      const changed=await session.edit(text.indexOf("a/b"),3,"abc")
      assert.equal(execute(changed.bytes)[0],0)
      assert.deepEqual(Buffer.from((await session.restart()).bytes),Buffer.from(changed.bytes))
      await assert.rejects(session.compile("use Std.IO.Unknown;main=0;"),/library/)
      assert.deepEqual(Buffer.from((await session.compile(text)).bytes),Buffer.from(first.bytes))
    } finally { await session.close() }
  }
  // A whole-module scan may skip the ordinary body between the opening
  // brace and a qualifier. Insert the first qualifier in a cached span,
  // change its line count, remove it, then grow and shrink the source.
  const spans={stdlib:frame(record("One","inc()=1;")+record("Two","inc()=2;"))}
  const head=all+padding+"//"+" ".repeat(256*1024)+"\n"+
    "score(x)={v:=x;\n"+"v->v+%1;\n".repeat(80)+"v+%"
  const tail=" ".repeat(680)+";}\ntotal(x)={x+3;}\nmain=total(score(7));"
  for (const open of [...sessions,worker]) {
    const session=await open(spans)
    try {
      let value="0".padEnd(12)
      const source=()=>head+value+tail
      const verify=(result,answer)=>{
        assert.deepEqual(Buffer.from(result.bytes),Buffer.from(compile(source(),"wasm32",spans)))
        assert.deepEqual(execute(result.bytes),[answer,""])
      }
      verify(await session.compile(source()),90)
      for(const [expr,answer] of [["One.inc()",91],["Two.inc()",92],["0\n",90],
                                  ["0",90],["Two.inc()+One.inc()",93],["1",91]]) {
        const replacement=expr.padEnd(12)
        const changed=await session.edit(head.length,value.length,replacement)
        value=replacement
        verify(changed,answer)
        verify(await session.repeat(),answer)
      }
      const last=source().indexOf("x+3")
      const line=source().slice(0,last).split("\n").length
      await assert.rejects(session.edit(last,3,"'zz"),new RegExp("line "+line+"\\b"))
      verify(await session.repeat(),91)
    } finally { await session.close() }
  }
  // A compressed function may change only a call correction. Its old
  // callee and replacement have identical sizes and Wasm indices once
  // unused library bodies disappear, so a body-only patch would be stale.
  const deltaPackage=frame(record("Choice",["aa","bb","cc"].map((name,i)=>
    name+"(x)={v:=x;v->(v^15)+%21;v^"+(i+1)+";}").join("")))
  const steps="v->(v^13)+%11;".repeat(150)
  const initial="use Std;first(x,d)={v:=Choice.aa(x);"+steps+"v;}"+
    "second(x,d)={v:=Choice.bb(x);"+steps+"v;}main=second(15,3)&255;\n//"+" ".repeat(1048576)
  for (const open of [...sessions,worker]) {
    const options={stdlib:deltaPackage}
    const session=await open(options)
    try {
      let src=initial
      assert.equal(execute((await session.compile(src)).bytes)[0],235)
      for (const [from,to,expected] of [["bb","cc",118],["cc","bb",235]]) {
        const next=await session.edit(src.indexOf(from),2,to)
        src=src.replace(from,to)
        assert.deepEqual(Buffer.from(next.bytes),Buffer.from(compile(src,"wasm32",options)))
        assert.equal(execute(next.bytes)[0],expected)
      }
    } finally { await session.close() }
  }
  // Two modules with identical bodies except for their constants must
  // not reuse each other's results when the import or package changes.
  const using="use Std.Feature.One as X; main=X.n();"
  for (const version of [41,51]) {
    const {bytes}=packStandard([source("Feature.One",`n() = ${version};`),
      source("Feature.Two",`n() = ${version+1};`)])
    const options={stdlib:bytes}
    for (const open of [...sessions,worker]) {
      const session=await open(options)
      try {
        assert.equal(execute((await session.compile(using)).bytes)[0],version)
        const switched=await session.edit(using.indexOf("One"),3,"Two")
        assert.deepEqual(Buffer.from(switched.bytes),
          Buffer.from(compile(using.replace("One","Two"),"wasm32",options)))
        assert.equal(execute((await session.restart()).bytes)[0],version+1)
        const patched="use Std;main=One.n()+3;"
        await session.compile(patched)
        const onlyValue=await session.edit(patched.indexOf("3"),1,"4")
        assert.equal(onlyValue.backend,"patch")
        assert.equal(execute(onlyValue.bytes)[0],version+4)
        const grouped="use Std;main=One.n();"
        assert.equal(execute((await session.compile(grouped)).bytes)[0],version)
        const next=await session.edit(grouped.indexOf("One"),3,"Two")
        assert.deepEqual(Buffer.from(next.bytes),Buffer.from(compile(grouped.replace("One","Two"),"wasm32",options)))
        assert.equal(execute(next.bytes)[0],version+1)
        await assert.rejects(session.edit(grouped.indexOf("One"),3,"Bad"),/unknown name|type mismatch/)
        assert.equal(execute((await session.restart()).bytes)[0],version+1)
        const selective=await session.edit(4,3,"Std.Feature")
        assert.equal(execute(selective.bytes)[0],version+1)
      } finally { await session.close() }
    }
  }
  console.log("ok  Std2 whole imports, paths, dependency closure, old packages, invalid records, UTF-8 and sessions")
}
