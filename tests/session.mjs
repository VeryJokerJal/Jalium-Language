import { strict as assert } from "node:assert"
import { openSession } from "../web/session.mjs"
import { openNativeSession } from "../tools/native-session.mjs"

function similarBodies() {
  const lib="module Counters {"+
    "object Counter(a,b,c,d,e){ get()=a; set(v)? -> { v==0=>fail 37; a -> v; } }"+
    "low(a,b,c,d,e,f,g)?={g==0=>fail 41;a+b;}"+
    "high(a,b,c,d,e,f,g)?={g==0=>fail 42;a+c;}"+
    "} use Counters;"
  const run=(name,callee,mask,term)=>{
    let body=name+"(n)?={x:="+callee+"(n,1,2,3,4,5,6)?;w:=Counter(0,1,2,3,4);"
    for(let i=0;i<16;i++) {
      const shift=i===3 ? mask : 21
      const plus=i===4 ? term : 100
      body+="edit w.set(((x +% "+shift+") & 15) +% 1)?;x -> (x ^ w.get()) +% "+plus+";"
    }
    return body+"x;}"
  }
  return lib+run("one","low",170,210)+run("two","high",171,311)+
    run("three","low",170,210)+run("four","low",172,410)+
    "main=one(1)?+two(2)?+three(3)?+four(4)?;"
}

const basic = `// 参数以 UTF-8 字节定位
base(x) = x + 3;
plus(x) = {
    x + 5;
}
main = plus(base(2));
`

export async function verifySessions({ all, nativeCompiler, selfWasm, directCompile, execute, compilerSource }) {
  const module = await WebAssembly.compile(selfWasm)
  const factories = [target => openSession(module, target)]
  if (nativeCompiler) factories.push(openNativeSession)
  let builds = 0, patched = 0
  for (const create of factories) {
    for (const target of [...all, "check"]) {
      const session = await create(target)
      let source
      const check = (record, value) => {
        const expected = directCompile(source, target)
        assert.deepEqual(Buffer.from(record.bytes), Buffer.from(expected), target + " " + source.slice(0, 130))
        if (target === "wasm32" && value !== undefined) assert.equal(execute(record.bytes)[0], value)
        ++builds
        if (record.backend === "patch") ++patched
        return record
      }
      async function fresh(text, value) {
        source = Buffer.from(text)
        const record = check(await session.compile(source), value)
        assert.equal(record.reused, 0)
        assert.equal(record.backend, "full")
        return record
      }
      async function edit(from, to, value) {
        const offset = source.indexOf(from)
        assert.notEqual(offset, -1, from)
        const n = Buffer.byteLength(from)
        source = Buffer.concat([source.subarray(0, offset), Buffer.from(to), source.subarray(offset + n)])
        return check(await session.edit(offset, n, to), value)
      }
      async function fail(from, to, pattern) {
        const offset = source.indexOf(from)
        assert.notEqual(offset, -1)
        const n = Buffer.byteLength(from)
        const invalid = Buffer.concat([source.subarray(0, offset), Buffer.from(to), source.subarray(offset + n)])
        let message
        assert.throws(() => directCompile(invalid, target), error => {
          message = error.message
          return error instanceof SyntaxError && pattern.test(message)
        })
        await assert.rejects(session.edit(offset, n, to), error => error instanceof SyntaxError && error.message === message)
        assert.equal(check(await session.repeat()).backend, "full")
      }
      try {
        await assert.rejects(session.repeat(), /Compile a source/)
        await fresh("valueOne(x)=x+1;valueTwo(x)=x+2;"+
                    "useOne(x)=valueOne(x);main=useOne(valueTwo(39));",42)
        await edit("=valueOne(x);", "=valueTwo(x);",43)
        await edit("=valueTwo(x);", "=valueOne(x);",42)
        await edit("valueOne(x)=", "valueOne(x) = ",42)
        check(await session.repeat(),42)
        await fresh("buffer data[10];fetch(x)=data[x+3];"+
          "process(n)=fetch(n);main={data[4]->27;data[5]->39;process(1);}",27)
        await edit("x+3", "4+x",39)
        await edit("4+x", "4^x",39)
        await edit("4^x", "x+3",27)
        await edit("x+3", "x+%4",39)
        await edit("x+%4", "x+3",27)
        const first = await fresh(basic, 10)
        assert.equal(first.functions, 3)
        const small = await edit("5;", "9;", 14)
        assert.equal(small.reused, 2)
        assert.equal(small.backend, target === "check" ? "full" : "patch")
        assert.equal(check(await session.repeat(), 14).reused, 3)
        const spaces = await edit("x + 9", "x +\n\t9", 14)
        assert.equal(spaces.reused, 2)
        assert.equal(spaces.backend, target === "check" ? "full" : "unchanged")
        await fail("base(2)", "oops", /line 7: unknown name/)
        await fail("plus(x)", "plus(x, y)", /wrong argument count/)
        await fail("x + 3", "x == 3", /type mismatch/)
        await fail("x + 3", "x\0 + 3", /invalid source byte/)
        await assert.rejects(session.edit(-1, 0, "x"), RangeError)
        await assert.rejects(session.edit(source.length, 1, ""), RangeError)
        await assert.rejects(session.edit(2.5, 1, ""), RangeError)
        const width = await edit("9;", "128;", 133)
        if (target === "wasm32") assert.equal(width.backend, "full")
        await edit("128;", "1;", 6)
        await edit("x + 3", "x * 10 + 2", 23)
        await edit("x * 10 + 2", "x + 3", 6)
        await edit("main = ", "extra() = 21; main = ", 6)
        await edit("base(2)", "extra()", 22)
        await fail("extra() = 21; ", " ", /unknown name/)
        await fresh("main = twice(3); twice(x) = x + x;", 6)
        await edit("3)", "7)", 14)
        await edit("x + x", "x * 4", 28)
        await fresh("show(x)={print x;x;}main={a=show(9);b=show(71);c=a+1;d=b+2;print c+d;0;}",0)
        await edit("71","93",0)
        await edit("print x;","write x;",0)
        await edit("print c+d;","write c+d;",0)
        check(await session.repeat(),0)
        await edit("write c+d;","print c+d;",0)
        await edit("write x;","print x;",0)
        await edit("b+2","b+5",0)
        await fresh("main = { print f(3); 0; } f(x) = x + 1;", 0)
        await edit("1;", "9;", 0)
        await edit("print f(3);", "do f(3);", 0)
        await edit("do f(3);", "print f(6);", 0)
        await fresh("buffer data[8]; f(x) = { data[0] -> x; data[0]; } main = f(17);", 17)
        await edit("17", "9", 9)
        await edit("[8]", "[12]", 9)
        await edit("data[0] -> x", "data[0] -> x + 5", 14)
        await fresh("rule sum(a,b) = a + b; f(x) = { fit sum(x,?y) == 20 => y; 0; } main = f(4);", 16)
        await edit("20", "23", 19)
        await edit("a + b", "a ^ b", 19)
        await edit("4);", "5);", 18)
        await fresh("a() = { v := 1; v -> v + 1; v; } b() = 22; main = a() + b();", 24)
        await edit("v -> v + 1;", "v -> v + 65535; v -> v - 65534;", 24)
        await edit("22;", "32;", 34)
        await fresh("test(n) = { n == 0 => 8; stop n; } main = test(0);", 8)
        await edit("test(0)", "test(9)", 9)
        await fresh("main = { print \"中文\"; 9; }", 9)
        await edit("中文", "新文字", 9)
        // Head IMUL, in-place IMUL and non-zero LEA displacement.
        // The x64 compare may switch between sign-extended byte and
        // full word. A literal above 255 must not narrow a byte read.
        await fresh("buffer cells[16];test(i,n)={write 7;n>127=>41;"+
          "cells[i]>127=>42;cells[3:le32]>127=>43;44;}"+
          "main={cells[3:le32]->128;test(3,128);}",41)
        await edit("n>127","n>128",42)
        await edit("i]>127","i]>128",43)
        await edit("32]>127","32]>128",44)
        await edit("i]>128","i]>256",44)
        await edit("32]>128","32]>4294967295",44)
        await edit("i]>256","i]>127",42)
        await edit("n>128","n>127",41)
        await fresh("f(x,n)={s:=x;s->s^127;write 7;s->s+%n;write 8;s;}main=f(100,15);",42)
        await edit("^127","^128",243)
        await edit("s+%n","s-%n",213)
        await edit("^128","^127",12)
        // Moving either subscript independently must disable shared
        // addressing. A later matching subscript may recover it.
        await fresh("buffer pad[5];buffer data[32];"+
          "step(p,x)={data[p*4:le32]->data[p*4:le32]^x;0;}"+
          "main={data[4:le32]->7;data[5]->9;do step(1,45);data[4];}",42)
        await edit("data[p*4:le32]^","data[p*5:le32]^",36)
        await edit("data[p*4:le32]->","data[p*5:le32]->",7)
        await edit("data[p*5:le32]->","data[p*4:le32]->",36)
        await edit("data[p*5:le32]^","data[p*4:le32]^",42)
        await edit("32]^x","32]^127",120)
        await edit("32]^127","32]^128",135)
        await edit("32]^128","32]^x",42)
        // Crossing the signed-byte boundary must keep each x64 frame
        // patchable, without changing the release encoding policy.
        await fresh("head(n)=n*127;step(n)={x:=n;x->x*126;x;}sum(n)=n+125;"+
          "main=head(2)+step(3)+sum(5);",762)
        for (const [from,to,answer] of [["*127","*131",770],["*126","*129",779],
          ["+125","+130",784],["*131","*127",776]]) {
          const result=await edit(from,to,answer)
          if (target.endsWith("-x64")) assert.equal(result.backend,"patch",target+" "+from)
        }
        // A power of two may become a shift and change the code size.
        await edit("*127","*128",778)
        await edit("*128","*127",776)
        // Change the register class of a function while its callers
        // remain textually unchanged. Also cross immediate boundaries
        // where only interior instruction widths and REX bytes move.
        await fresh("f(a,b,c,d,e,f0)=a+b+c+d+e+f0;main=f(1,2,3,4,5,6);",21)
        await edit("a+b+c+d+e+f0","f0+e+d+c+b+a",21)
        await edit("e+d+c","e*d+c",32)
        await edit("f0+e*d+c+b+a","{z:=a;z->z+f0;z+e*d+c+b;}",32)
        await edit("{z:=a;z->z+f0;z+e*d+c+b;}","a+e*d+f0+c+b",32)
        await edit("e*d","e+d",21)
        await fresh("sum(n)={n==0=>1;n+sum(n-1);}main=sum(6);",22)
        await edit("n==0","n==1",21)
        await edit("n==1","n==0",22)
        await edit("n+sum(n-1)","sum(n-1)+n",22)
        await edit("n==0=>1;sum(n-1)+n","n!=0=>sum(n-1)+n;1",22)
        await edit("sum(n-1)+n;1","sum(n-1)+n;0",21)
        await edit("n!=0","n>0",21)
        await fresh("acc(n,x)={n==0=>x;next n-1,x*7+3;}main=acc(2,1);",73)
        await edit("x*7+3","x*7+n",64)
        await edit("x*7+n","x*7+x",64)
        await edit("x*7+x","x*7-3",25)
        await edit("n-1","n-2",4)
        await edit("x*7-3","x*7+4095",4102)
        await edit("4095","4096",4103)
        await edit("4096","8192",8199)
        await fresh("g(a,b)={b==0=>a;next b,a%b;}main=g(1071,462);",21)
        await edit("a%b","a/b",231)
        await edit("a/b","a%b",21)
        await edit("1071","0",462)
        await edit("462","0",0)

        // A status result alone does not allocate parameter metadata.
        // Keep independent fallible bodies across both success and failure.
        await fresh("a(x)?={x==5=>fail 17;x+1;}b(x)?=a(x)?+2;c(x)?=b(x)?+3;main=c(7)?;",13)
        const update=await edit("x+1","x+4",16)
        assert.equal(update.reused,3,target+" fallible peers")
        assert.equal(update.backend,target==="check"?"full":"patch")
        assert.equal((await edit("c(7)","c(5)",17)).reused,3)
        await edit("fail 17","fail 18",18)
        await fail("b(x)?=","b(x)=",/use catch|declare the caller/)
        await edit("c(5)","c(9)",18)

        // Both observation and free pure calls may be inlined. The
        // signature and body widths stay fixed when the result changes.
        await fresh("object Pair(l,r){get()=l;}choose(a,b) pure=a;"+
          "value(x)=choose(Pair(x,3).get(),8);main=value(4);",4)
        await edit("get()=l","get()=r",3)
        await edit("pure=a","pure=b",8)
        await edit("get()=r","get()=l",8)
        await edit("pure=b","pure=a",4)
        await fail("get()=l","get()=read",/pure|side effect|object/)

        // A fixed scalar receiver can have a policy and still be
        // independent of a record whose fields are permuted.
        await fresh("record Row(a,b);object Pair(l,r){edit{keep l+r else fail 17;}"+
          "set(n)?->{keep l->n,r->?;}get()=r;}"+
          "first(x)?={v:=Pair(x,8);edit v.set(2)?;v.get();}"+
          "nextValue(x)?=first(x)?+1;field(p:Row)=p.a;"+
          "main=nextValue(field(Row(5,7)))?;",12)
        const layout=await edit("a,b","b,a",14)
        assert(layout.reused>=2,target+" scalar receiver with an edit policy")
        await edit("l+r","l*r",29)
        await edit("b,a","a,b",21)

        // A later local, including one introduced after the edit, changes
        // the outgoing frame. Recompile the paired receiver and status.
        await fresh("object Boxed(a,b){set(n)?->{a->n;n>30=>fail 62;b->a+1;}value()=a+b;}"+
          "f(n)?={v:=Boxed(1,2);edit v.set(n)?;v.value();}main=f(20)?;",41)
        await edit("v.value();","k=1;v.value()+k;",42)
        await edit("20","31",62)
        await edit("k=1;v.value()+k;","v.value();",62)
        await edit("31","21",43)
        await edit("set(n)?;","set(n) catch e=>e+1;",43)
        await edit("21","35",63)
        await edit("set(n) catch e=>e+1;","set(n)?;",62)

        // The first large frame is the reference. The second changes a
        // call and immediates, the third is identical, the fourth has
        // two compact changes. Compare every byte with a fresh build.
        // The caller may retain both its receiver and a scalar across
        // a verified leaf. Changing that leaf invalidates the call site.
        if (target.endsWith("-arm64")) {
          await fresh(`object Reel(start,frames,ticks,stride,free) {
            edit {keep free+frames*stride else fail 52;keep start+frames*ticks else fail 51;}
            first()=start;count()=frames;available()=free;
            resize(n)?->{keep frames->n,start->?,free->?;}
          }
          probe(x)?={
            v:=x;
            clip:=Reel(100,15,4,3,15);
            edit clip.resize(((v+%3)&15)+1)?;
            v->(v^clip.count())+%17;
            v->v^clip.first();v->v^clip.available();
            edit clip.resize(((v+%9)&15)+1)?;
            v->(v^clip.count())+%7;
            v;
          }
          main=probe(5)?;`)
          await edit("fail 52", "fail 65536")
          await edit("fail 65536", "fail 52")
          await edit("+%17", "+17")
          await edit("edit clip.resize(((v+%9)", "when x>2{v->v+%3;}edit clip.resize(((v+%9)")
          await edit("when x>2{v->v+%3;}", "")
          await edit("v;\n          }", "v^clip.first();\n          }")
          await edit("v^clip.first();\n          }", "v;\n          }")
          await edit("+17", "+%17")
          check(await session.repeat())
        }
        if(target.endsWith("-arm64")){
          const steps=Array.from({length:24},(_,i)=>
            `edit a.resize(((v+${i+10})&15)+1)?;
             v->(v^a.count())+${i+101};v->v^a.first();v->v^a.available();`)
          await fresh(`object Reel(start,frames,ticks,stride,free){
            edit {keep free+frames*stride else fail 52;keep start+frames*ticks else fail 51;}
            first()=start;count()=frames;available()=free;
            resize(n)?->{keep frames->n,start->?,free->?;}
          }
          transform(x)?={v:=x;a:=Reel(100,15,4,3,15);${steps.join("\n")}v;}
          main=transform(read)?;`)
          await edit("+110;", "+217;")
          await edit("+217;", "+317;")
          await edit("+317;", "+110;")
          await edit("100,15,4,3,15", "100,15,4,3,0")
          await edit("100,15,4,3,0", "100,15,4,3,15")
          await edit("fail 52","fail 65536")
          await edit("fail 65536","fail 52")
          await edit("&15)+1", "&31)+1")
          await edit("&31)+1", "&15)+1")
          check(await session.repeat())
          // Replaying a body starts with a cold proof cache. A previous
          // method with another affine relation must have no influence.
          const edits=(name,bias)=>`${name}(x)?={
            v:=x;a:=Reel(100,15,4,3,15);
            ${Array.from({length:22},(_,i)=>`edit a.trim(${bias}-4*(((v+%${i+2})&7)+1))?;
              v->(v^a.count())+%${i+100};v->v^a.first();v->v^a.available();`).join("\n")}
            v;
          }`
          await fresh(`object Reel(start,frames,ticks,stride,free){
            edit {keep free+frames*stride else fail 52;keep start+frames*ticks else fail 51;}
            first()=start;count()=frames;available()=free;
            trim(at)?->{keep start->at,frames->?,free->?;}
          }`+edits("first",160)+edits("second",156)+"main=second(first(read)?)?;")
          await edit("Reel(100,15,4,3,15)", "Reel(104,14,4,3,18)")
          await edit("Reel(104,14,4,3,18)", "Reel(100,15,4,3,15)")
          await edit("trim(156-4", "trim(152-4")
          await edit("trim(152-4", "trim(156-4")
          check(await session.repeat())
        }
        await fresh("test(x)={x<10 and (x!=3 or x==11) and x>2=>42;9;}main=test(6);",42)
        await edit("x!=3","x!=6",9)
        await edit("x==11","x==6",42)
        await edit("x<10","x<3",9)
        await edit("x<3","x<10",42)
        await edit("x==6","x==11",9)
        await edit("x!=6","x!=3",42)
        check(await session.repeat())
        await fresh(similarBodies())
        await edit("+% 311;", "+% 121;")
        const adjusted = await edit("+% 121;", "+% 312;")
        if(target!=="check") assert.equal(adjusted.backend,"patch",target)
        assert.equal(check(await session.repeat()).backend,"repeat")
        await edit("+% 171)", "+% 172)")
        await edit("+% 312;", "+% 4095;")
        await edit("+% 4095;", "+% 4294967295;")
        await edit("+% 4294967295;", "+% 313;")
        await edit("two(n)?={x:=high", "two(n)?={x:=low")
        await edit("two(n)?={x:=low", "two(n)?={x:=high")
        // Multiple edits to the reference must not leak into its
        // unchanged copies. Revisit both delta and full emission paths.
        for (const [from, to] of [[210, 211], [211, 212], [212, 210], [210, 211]]) {
          const updated = await edit("+% " + from + ";", "+% " + to + ";")
          if (target !== "check") assert.equal(updated.backend, "patch", target)
        }
        await edit("+% 410;", "+% 413;")
        await edit("four(4)?;", "four(4)? + 3;")
        await edit("four(4)? + 3;", "four(4)?;")
        await edit("+% 413;", "+% 410;")
        // Changing the shape must still rebuild dependent frames.
        await edit("one(n)?={x:=", "one(n)?={n==7=>fail 91;x:=")
        await edit("n==7=>fail 91;", "")
        await edit("+% 410;", "+% 411;")
        await edit("+% 211;", "+% 210;")
        await fail("use Counters;", "use Missing;", /library module/)
        await edit("+% 411;", "+% 412;")
        await edit("use Counters;", "use Counters.Counter;use Counters.low;use Counters.high;")
        await edit("high(n,1", "high(n,8")
        await edit("high(n,8", "high(n,1")

        // Four compact corrections take exactly as much space as three.
        // The last record switches between a pair and a single in place.
        const edits = (name,bias) => name+"(x)={v:=pre(x);"+
          [101+bias,102+bias,103+bias,104].map(n=>"v->v+"+n+";").join("")+
          "v->v+77;".repeat(180)+"v;}"
        const shared="pre(x)={x==0=>2;x;}"+edits("left",0)+edits("right",12)+"main=left(7)^right(3);"
        const total=n=>(7+101+102+103+104+180*77)^(3+113+114+115+n+180*77)
        await fresh(shared,total(104))
        for (const [before,after] of [[104,360],[360,104],[104,361],[361,104]]) {
          const adjusted=await edit("v->v+115;v->v+"+before+";","v->v+115;v->v+"+after+";",total(after))
          if (target!=="check") assert.equal(adjusted.backend,"patch",target+" packed corrections")
        }
        check(await session.repeat(),total(104))
        // A small frame with a call can still use the stack ABI. The
        // second body differs in over 128 operands, the third in none.
        // The last literal in the reference is over 510 instructions in.
        const chain=(name,bias)=>name+"(n)={s:=start(n);"+
          Array.from({length:100},(_,i)=>
            `s->(s^${i+100+bias})+${i+400+bias};`).join("")+"s;}"
        await fresh("start(x)={x==0=>2;x;}"+chain("first",0)+chain("other",130)+
          chain("last",0)+"main=first(1)^other(3)^last(1);")
        for (const [from,to] of [[499,500],[629,630],[500,501],[501,499],[630,629]]) {
          const changed=await edit("+"+from+";", "+"+to+";")
          if(target!=="check"){
            assert.equal(changed.backend,"patch",target+" sparse edit "+to)
            assert(changed.reused>=3,target+" sparse reuse "+to)
          }
        }
        check(await session.repeat())
        // A branch changes the template's control flow. Old copies must
        // detach and keep producing their pre-edit results.
        await edit("first(n)={s:=","first(n)={n==1=>4;s:=")
        await edit("n==1=>4;s:=","s:=")
        // A local can live in a saved register across a nested call.
        // Patching an immediate must reconstruct the same slot mapping.
        await fresh("bump(n)={n==0=>0;n+1;}f(n)={x:=n;b=x+%3;c=x+%4;d=x+%5;"+
          "when x>0{x->x+%6;}x+%b+%c+%d+%bump(n);}main=f(2);",29)
        for (const [from,to,value] of [[6,9,32],[9,6,29]]){
          const changed=await edit("x+%"+from+";", "x+%"+to+";",value)
          if(target.endsWith("-arm64"))assert.equal(changed.backend,"patch",target+" promoted slot")
        }
        check(await session.repeat(),29)
        // A composite receiver with a policy still depends on Row.
        await fresh("record Row(a,b);object Box(p:Row,k){edit{k>100=>fail 17;}"+
          "peek()=p.a;inc()?->{k->k+1;}}f(x)?={v:=Box(Row(x,8),1);edit v.inc()?;v.peek();}main=f(6)?;",6)
        await edit("a,b","b,a",8)
        await edit("b,a","a,b",6)
        await fresh("main = 1;", 1)
        const [a, b] = await Promise.all([session.edit(7, 1, "4"), session.edit(7, 1, "6")])
        source = Buffer.from("main = 4;")
        check(a, 4)
        source = Buffer.from("main = 6;")
        check(b, 6)
        if (target === "wasm32") {
          // Make the shared reference straddle the directory's 49,151
          // spelling offsets. If its corrections cannot fit, reparse the
          // suffix without leaking the modified value to the other copies.
          const prefix=Array.from({length:6141},(_,i)=>
            "c"+i+"(a,b,c,d,e,f,g,h)=a+b+c+d+e+f+g+h;")
          for (const count of [6140,6141]) {
            await fresh(prefix.slice(0,count).join("")+similarBodies())
            const result=await edit("+% 210;", "+% 211;")
            assert.equal(result.backend,count===6140 ? "patch" : "full")
            await edit("+% 410;", "+% 414;")
            await edit("+% 211;", "+% 210;")
            check(await session.repeat())
          }
          await fresh(compilerSource)
          // Shift every later source offset without relying on comment text.
          await edit("module Layout {", "module Layout  {")
          await edit("write 48 + n % 10;", "write 49 + n % 10;")
        }
      } finally {
        await session.close()
      }
      await assert.rejects(session.compile("main = 1;"), /closed/)
    }
  }
  assert(patched > 0)
  console.log("ok ", builds, "session results match fresh builds,", patched, "backend patches,", factories.length, "hosts")
}
