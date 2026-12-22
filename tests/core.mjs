// Core operations used by the compiler are language features on every target.
import {strict as assert} from "node:assert"
import {readFileSync} from "node:fs"

// In the seed's base-31 hash, Aa and BB collide. alpha and
// alphaeby also share the low 14 bits. Compare both orders and a
// collision in the last two bytes of a maximum-length identifier.
const prefix = "q".repeat(125)
// Short spellings can share their first two bytes, a prefix or a
// direct-mapped row. Compare through the delimiter up to eight bytes.
const valid = [
  // A local can coexist with a module call of the same spelling.
  ["module T {a(x)=x*7; g(a)=a(6);}main=T.g(14);",42],
  ["main={a=4;b=true;b=>a*10+2;0;}",42],
  ["main={a=2;b=3;7 + a*4 + b*9;}",42],
  ["main="+"(".repeat(127)+"42"+")".repeat(127)+";",42],
  ["main={a=1;ab=2;abc=3;abcd=4;abcde=5;abcdef=6;abcdefg=7;abcdefgh=8;abcdefghi=9;"+
      "a+ab+abc+abcd+abcde+abcdef+abcdefg+abcdefgh+abcdefghi;}",45],
  ["main={store_x1=13;store_x2=4;store_x1+store_x2+store_x1;}",30],
  ["main={writer=42;write 'a';write 'b';writer;}",42,[],"ab"],
  ["main={alias=4;alias2=2;alias_2=0;alias*10+alias2+alias_2;}",42],
  ["main={Aa=6; BB=7; Aa*BB;}",42],
  ["main={alphaeby=17; alpha=25; alpha+alphaeby;}",42],
  ["main={alpha=17; alphaeby=25; alphaeby+alpha;}",42],
  ["main={name_Aa=4; name_BB=6; name_Aa*9+name_BB;}",42],
  ["main={" + prefix + "Aa=5; " + prefix + "BB=8; " + prefix + "BB*5+" + prefix + "Aa;}",45],
  ["//\r\n \t// ignored\nmain // x\n= { c:=84/2; // line\nc->c+%1; c-%1; } // eof",42],
  ["main={_A0=le\"*\"; _A0;}",42],
  ["main='A';",65],
  ["main='\\'';",39],
  ["main='\\\\';",92],
  ["main='\\xFF';",255],
  ["main={write \"\\x00\\xFF\";'\\0';}",0,[],Buffer.of(0,255)],
  ["main='\\t';",9],
  ["main=' ';",32],
  ["main=le\"copy\";",2037411683],
  ["main=be\"AB\";",16706],
  ["main=be\"\\xAB\\xCd\\0\\n\";",2882338826],
  ["main=le\"\\x00\\xFF\";",65280],
  ["main=le\"文\";",8885990],
  ["main=be\"😀\";",4036991104],
  ["le(n)=n+1;be(n)=n-1;main=le(be(42));",42],
  ["main={x:=read; x->x+1;x->x+41;x;}", 42, [0]],
  ["main={x:=read; x->x+%4294967295;x->x+%1;x;}", 7, [7]],
  ["main={x:=read; x->x-%2; x->x-%4095; x;}", 4294963199, [0]],
  ["main={x:=3; when false {x->x+1;} x->x+2; x;}", 5],
  ["main={x:=3; when true {x->x+1;} x->x+2; x;}", 6],
  ["main={x:=3; x->x+1; when false {x->x+3;} x;}", 4],
  ["main={x:=2; x->x+1; y=x; x->x+2; x+y;}", 8],
  ["main={x:=2; x->x+1; write x+45; x->x+2; x;}", 5, [], "0"],
  ["main={x:=0; each i<4{x->x+1;x->x+2;} x->x+30;x;}", 42],
  ["main={x:=42; y:=0; x->x-1; x->y, y->x; y->y+1; y;}", 42],
  ["main={x:=0;x->x+4095;x->x+1;x->x-4054;x;}", 42],
  ["main={x:=0;x->x+4294967295; x;}", 4294967295],
  ["buffer b[8];main={n=read into b[1..6];write from b[1..1+n];n;}", 3, [65,66,67], "ABC"],
  ["buffer b[3];main={n=read into b[0..3]; v=b; write from v[0..n];read;}", 99, [65,66,67,99], "ABC"],
  ["buffer b[3];main={n=read into b[3..3];write from b[3..3];read+n;}", 42, [42]],
  ["buffer b[8];main={n=read into b[read..read]; b[0]+n;}", 45, [0,3,42,10,20]],
  ["buffer b[9];main={n=read into b[0..9];write from b[0..n];n;}", 0, []],
  ["main=0x2A;", 42],
  ["main=0xffFF_ffff;", 4294967295],
  ["main=0b10_1010;", 42],
  ["main=0X20 + 0B1010;", 42],
  ["main=4_294_967_295;", 4294967295],
  ["buffer b[0x04];main={b[0:le32]->0x2a; b[0];}", 42],
  ["main={false and 1/0==0 => 1; 42;}", 42],
  ["main={true or 1/0==0 => 42; 0;}", 42],
  ["main={true or false and false => 1; 2;}", 1],
  ["main={(true or false) and false => 1; 2;}", 2],
  ["main={a=false and read==1; b=true or read==1; a or !b=>0; read;}", 42, [42]],
  ["main={3*4==12 and (1|2)==3 => 1;0;}", 1],
  ["buffer b[1];main={b[0]==0 and 2+4==6 and b[0]==0=>42;1;}", 42],
  ["inRange(x)=x>=2 and x<5;main={inRange(5) or inRange(3)=>42;1;}", 42],
  ["main={x:=true;x->x and true or false;x=>42;1;}", 42],
  ["main=inc(41); inc(n)=n+1;", 42],
  ["main=twice(inc(20)); twice(n)=n*2; inc(n)=n+1;", 42],
  ["main=inc(inc(40)); inc(n)=n+1;", 42],
  ["main=one()+one();one()=1;", 2],
  ["even(n)={n==0=>1;odd(n-1);}odd(n)={n==0=>0;even(n-1);}main=even(100);", 1],
  ["main={a=g(20);b=g(21);a+b;} g(x)=x+1;", 43],
  ["buffer b[5];main={b[1:le32]->305419896; b[1:le32];}", 305419896],
  ["buffer b[4];main={b[0:le32]->305419896; b[0]+b[1]*256;}", 22136],
  ["buffer b[7];main={b[3]->42; v=b; v[0:le32]>>24;}", 42],
  ["buffer x[10];main={x[read:le32]->read; x[read:le32]+1;}", 43, [3,42,3]],
  ["buffer b[8];main={b[4:le32]->4294967295; x=b[4:le32]; b[0:le32]->x; b[0:le32];}", 4294967295],
  ["halt(n)={stop n;} main={do halt(42);99;}", 42],
  ["main={false=>stop 42; 88;}", 88],
  ["main={true=>stop 0;42;}", 0],
  ["main={x={true=>stop 19; false;};x=>1;2;}", 19],
  ["main={x={false=>stop 19; false;};x=>1;2;}", 2],
  ["main={stop 21;}", 21],
  ["f(x)={x==0=>stop 77;next x-1;}main=f(10);", 77],
]

export const invalidCore = [
  ["main={1 == 0 // trailing\r\n// gap\n>\n0\n;}", "line 1: type mismatch"],
  ["main=true\n  + // sum\n  false\n;", "line 2: type mismatch"],
  ["main="+"(".repeat(128)+"42"+")".repeat(128)+";", "nesting limit exceeded"],
  ["main={z=read;z // still a scalar\n .field;}", "expected module name before ."],
  ["main='文';","expected a single byte"],
  ["main='ab';","expected a single byte"],
  ["main='\\x4';","expected a single byte"],
  ["main='\\xgG';","expected a single byte"],
  ["main='';","expected a single byte"],
  ["main='\n';","expected a single byte"],
  ["main='x","expected a single byte"],
  ["main=be\"\";","expected one to four bytes"],
  ["main=le\"abcde\";","expected one to four bytes"],
  ["main=le\"unfinished;","expected one to four bytes"],
  ["main=be\"\\xZ0\";","expected one to four bytes"],
  ["buffer b[4];main={v=b;read into v[0..1];}", "read-only binding"],
  ["buffer b[4];main={v=b;n=read into b[0..3];v[0];}", "conflict"],
  ["buffer b[4];main={write from b[0. .1];0;}", "expected .."],
  ["buffer b[4];main=read into b[0];", "expected .."],
  ["main={a=1;read into a[0..1];}", "expected buffer"],
  ["buffer b[4];main={write from b[false..0];0;}", "type mismatch"],
  ["main=0x;", "invalid digit"],
  ["main=0b;", "invalid digit"],
  ["main=0b2;", "invalid digit"],
  ["main=0b102;", "invalid digit"],
  ["main=0xG0;", "invalid digit"],
  ["main=0x_f;", "invalid digit"],
  ["main=0xff_;", "invalid digit"],
  ["main=1__0;", "invalid digit"],
  ["main=5_;", "invalid digit"],
  ["main=45t;", "invalid digit"],
  ["main=0X123zz;", "invalid digit"],
  ["main=0x100000000;", "exceeds u32"],
  ["main=0b100000000000000000000000000000000;", "exceeds u32"],
  ["main={1 and true=>1;0;}", "type mismatch"],
  ["main={false or 1=>1;0;}", "type mismatch"],
  ["main=missing(1);", "unknown name"],
  ["main=f(1)+f();f(n)=n;", "argument count"],
  ["main=take(2);take(x,y)=x+y;", "argument count"],
  ["main=flag(3);flag(i)=i==1;", "inconsistent answer"],
  ["main=f(4);rule f(x)=x;", "duplicate name"],
  ["main=x; x()=3;", "unknown name"],
  ["a()=b(1);\nmain=a();\n", "line 1: unknown name"],
  ["buffer b[3];main=b[0:le32];", "at least 4"],
  ["buffer b[4];main=b[0:le33];", "expected le32"],
  ["buffer b[5];main={v=b;v[0:le32]->1;0;}", "read-only"],
  ["buffer b[4];main={v=b;b[0:le32]->4;v[0];}", "conflict"],
  ["main={stop true;}", "type mismatch"],
  ["main={stop 1;2;}", "statement after final answer"],
]

// The source window is length-delimited. Zeros are invalid even in a
// comment. Test all alignments, the 16-byte boundary and the last byte.
function sourceBytes({compile,seedCompile}) {
  const bytes=Buffer.from("main=42;//高位字节、标点 _!+\x01")
  for(const cc of [compile,seedCompile]){
    for(let n=32;n<48;n++){
      const data=Buffer.alloc(n,0xff)
      bytes.copy(data)
      assert.equal(cc(data,"check").length,0)
      for(const i of [n-1,n-16,8,n-17]){
        const tmp=data[i]
        data[i]=0
        assert.throws(()=>cc(data,"check"),/invalid source byte/,"zero at "+i+" of "+n)
        data[i]=tmp
      }
    }
    for(let n=0;n<16;n++){
      const data=Buffer.alloc(n,32)
      if(n)data[n-1]=0
      assert.throws(()=>cc(data,"check"),n?/invalid source byte/:/expected main/)
    }
  }
}

export function verifyCore({all, build, compile, execute, format, directCompile, seedCompile}) {
  sourceBytes({compile:directCompile,seedCompile})
  // The compact operator bitmap must agree for every JIR byte, including
  // nonoperators whose low five bits collide with a valid operation.
  const core=readFileSync("compiler/self/00-core.jal","utf8")
  const classifier=core.slice(core.indexOf("simpleOperator(op) ="),core.indexOf("opcode(offset) ="))
  const scan=classifier+"main={each op < 256 {when simpleOperator(op){write op;}} 0;}"
  const operators=Buffer.from([1,2,3,4,5,6,37,38,42,43,45,47,60,62,94,124])
  for(const compiler of [directCompile,seedCompile])
    assert.deepEqual(execute(compiler(scan,"wasm32")),[0,operators])
  for (const [source, status, input=[], output=""] of valid) {
    for (const target of all) {
      const bytes = build(source, target)
      format(target, bytes)
      assert.deepEqual(bytes, Buffer.from(compile(source, target)), target + " " + source)
      if (target === "wasm32") assert.deepEqual(execute(bytes, input), [status, Buffer.from(output)], source)
    }
  }
  for (const source of [
    "buffer b[4];main=read into b[2..1];",
    "buffer b[4];main={write from b[0..5];0;}",
    "buffer b[4];main=read into b[4294967295..0];",
    "buffer b[4];main=b[1:le32];",
    "buffer b[8];main={b[5:le32]->0;0;}",
    "buffer b[8];main=b[4294967295:le32];"
  ]) assert.throws(() => execute(build(source, "wasm32")), WebAssembly.RuntimeError)
  for (const target of all) {
    const summary = build("main={x:=read;x->x+%42;x;}", target)
    const expanded = build("main={x:=read;" + "x->x+%50000;x->x-%49999;".repeat(42) + "x;}", target)
    assert.deepEqual(summary, expanded, "adjacent update folding on " + target)
  }
  const escaped = Array.from({length:256}, (_,i) => "\\x" + i.toString(16).padStart(2,"0"))
  const stream = "main={write \"" + escaped.join("") + "\";0;}"
  const chars = "main={" + escaped.map(x => "write '" + x + "';").join("") + "0;}"
  const expected = Buffer.from(Array.from({length:256},(_,i) => i))
  for (const target of all) {
    const stringBytes = build(stream, target)
    const singles = build(chars, target)
    const bound = 'text="' + escaped.join("") + '";main={write text;0;}'
    assert.deepEqual(stringBytes, build(bound, target))
    assert.deepEqual(stringBytes, Buffer.from(compile(stream, target)))
    assert.deepEqual(singles, Buffer.from(compile(chars, target)))
    assert(stringBytes.includes(expected))
    assert(stringBytes.length < singles.length)
    if (target === "wasm32") for (const image of [stringBytes, singles])
      assert.deepEqual(execute(image),[0,expected])
  }
  const exits = "main={a=probe(read);a+1;} probe(n)={n==0=>stop 65; n;}"
  let input = 0
  const mod = new WebAssembly.Module(build(exits, "wasm32"))
  const instance = new WebAssembly.Instance(mod, {env:{read:()=>input}})
  assert.equal(instance.exports.main(), 65)
  input = 41
  assert.equal(instance.exports.main(), 42)
  console.log("ok ", valid.length, "core programs compared on all targets and executed on Wasm")
}
