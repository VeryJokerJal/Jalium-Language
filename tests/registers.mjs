// Check scalar calling conventions against independent u32 arithmetic.
// The generated programs print complete words to avoid truncation by exit().
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"
import {runX64} from "./isa/x64.mjs"

// Capture the four condition bits actually consumed by emitted code.
// A zero effective count must leave the preceding CMP flags intact.
function shiftFlags() {
  for(const bits of [32,64])for(const useCL of [false,true]){
    const high=1n<<BigInt(bits-1)
    for(const [left,input,count,output,carry,zero,sign,overflow] of [
      [false,3n,4,0n,0,1,0],
      [false,high+1n,1,(high>>1n),1,0,0,1],
      [true,high,1,0n,1,1,0,1],
      [true,high>>1n,1,high,0,0,1,1],
      [false,9n,bits,9n,0,1,0,0],
      [true,1n,bits+1,2n,0,0,0,0]
    ]){
      const bytes=[
        0x39,0xd2, // cmp edx,edx
        ...(bits===64?[0x48]:[]),useCL?0xd3:0xc1,left?0xe0:0xe8,
        ...(useCL?[]:[count]),
        0x0f,0x92,0xc1,0x0f,0x94,0xc2,0x0f,0x98,0xc3,0x40,0x0f,0x90,0xc6,
        0x0f,0x05
      ]
      const ram=Uint8Array.from(bytes),r=Array(16).fill(0)
      r[0]=bits===64?input:Number(input)
      r[1]=count
      const m={ram,view:new DataView(ram.buffer),r,entry:0,base:0,start:0,
        limit:ram.length,maxSteps:10,syscall:()=>{m.done=true;return false}}
      assert.equal(runX64(m),7)
      assert.equal(BigInt.asUintN(bits,BigInt(r[0])),output)
      assert.deepEqual(r.slice(1,4),[carry,zero,sign])
      if(overflow!==undefined)assert.equal(r[6],overflow)
    }
  }
}

function fullWidthSlots() {
  for (const word of [0x0a39330000000032n, 0xfee12345ffffffffn, 0x7fffffffaabbccddn]) {
    const ram = new Uint8Array(256), view = new DataView(ram.buffer), r = Array(16).fill(0)
    const bytes = [
      0x41,0x58,                  // pop r8
      0x4c,0x89,0xc1,             // mov rcx,r8
      0x51,                       // push rcx
      0x41,0x8b,0xc0,             // mov eax,r8d
      0x43,0x8d,0x14,0xc0,        // lea edx,[r8+r8*8]
      0x0f,0x05
    ]
    ram.set(bytes)
    r[4]=160
    view.setBigUint64(160,word,true)
    const m={
      ram,view,r,entry:0,base:0,start:0,limit:bytes.length,maxSteps:10,
      load64:i=>view.getUint32(i,true)+2**32*view.getInt32(i+4,true),
      store64:(i,x)=>view.setBigUint64(i,BigInt(x),true),
      written:(i,n)=>{assert.equal(i,160);assert.equal(n,8)},
      syscall:()=>{m.done=true;return false}
    }
    assert.equal(runX64(m),6)
    assert.equal(r[4],160)
    assert.equal(view.getBigUint64(160,true),word)
    assert.equal(r[0],Number(BigInt.asUintN(32,word)))
    assert.equal(r[2],Number(BigInt.asUintN(32,word*9n)))
  }
}

const u = n => n >>> 0
// These arithmetic generators compare raw word operations against a
// modulo-2^32 oracle and profile the corresponding register instructions.
const ops = {
  "+%":(a,b)=>u(a+b), "-%":(a,b)=>u(a-b), "*%":(a,b)=>u(Math.imul(a,b)),
  "&":(a,b)=>u(a&b), "|":(a,b)=>u(a|b), "^":(a,b)=>u(a^b),
  "<<":(a,b)=>u(a<<b), ">>":(a,b)=>a>>>b
}
const vectors = [[0,0,0], [3,1,32], [42,7,255], [128,31,63], [255,255,1], [129,32,0]]

function constantPrefixes() {
  const values = [0,1,2,3,31,32,127,128,129,251,4095,4096,8191,8192,0x80000000,0xffffffff]
  const calculations = []
  let defs="",body=""
  for(const a of ["+%","-%","*%"]) for(const b of ["+%","-%","*%"]) {
    for(const [i,outer] of values.entries()) {
      const inner = values[(i*7+9)%values.length]
      const term = values[(i+1)%values.length]
      const last = ["+%","-%","*%","<<",">>","^"][i%6]
      const id="expr"+calculations.length
      defs+=id+"(v)="+outer+a+"("+inner+b+"((((v+31)&255)"+last+term+")+%5));\n"
      body+="print "+id+"(n);"
      calculations.push(n=>ops[a](outer,ops[b](inner,u(ops[last]((n+31)&255,term)+5))))
    }
  }
  // Keep non-affine and potentially trapping operations in source order.
  defs+="fall(v)=111-%(3*((v/3)+1));more(v)=9+(11*(v"+"^17".repeat(18)+"));"
  body+="print fall(n);print more(n);"
  calculations.push(n=>u(111-3*(Math.floor(n/3)+1)), n=>u(9+11*n))
  return [defs+"main={n=read;"+body+"0;}",[0,1,33,127,224,255].map(n=>[[n],calculations.map(f=>f(n))])]
}

function committedFields() {
  const text=`object Box(a,b,c,d,e) {
    left()=a;
    mid()=c;
    right()=e;
    set(n)?->{a->n,c->n+5,e->n*7;n==255=>fail 74;}
  }
  run(n)?={
    v:=n;
    obj:=Box(1,2,3,4,5);
    edit obj.set(n)?;
    v->(v^obj.mid())+142;
    v->v^obj.left();
    v->v^obj.right();
    edit obj.set(17)?;
    v->v*obj.mid();
    v->v-obj.left();
    v->v|obj.right();
    edit obj.set(2)?;
    v->v<<obj.left();
    v->v^obj.right();
    v;
  }
  main={v=run(read) catch e=>e;print v;0;}`
  return [text,[0,1,33,127,254,255].map(n=>{
    const v=(((n^(n+5))+142)^n)^(n*7)
    return [[n],[n===255?74:u((((v*22-17)|119)<<2)^14)]]
  })]
}

function arithmetic() {
  const rows = []
  for (const [symbol,op] of Object.entries(ops)) {
    const mix = (x,y,z) => op(op(op(x,y),z),y)
    rows.push(["((x"+symbol+"y)"+symbol+"z)"+symbol+"y", mix])
    rows.push(["(x"+symbol+"y)"+symbol+"x", (x,y)=>op(op(x,y),x)])
    rows.push(["(z"+symbol+"x)"+symbol+"x", (x,y,z)=>op(op(z,x),x)])
    for (const k of [0,1,2,3,5,7,9,31,32,127,128,4095,4096,8191,8192,0xffffffff]) {
      rows.push(["(x"+symbol+k+")-%127", x=>u(op(x,k)-127)])
    }
  }
  // Reach the exact end of the bounded scratch plan and fall back past it.
  for (const count of [15,16,17,32]) {
    let body = "x"
    for (let i=0; i<count; ++i) body = "("+body+(i%2?"+%y":"^z")+")"
    rows.push([body,(x,y,z)=>{
      for (let i=0; i<count; ++i) x = u(i%2 ? x+y : x^z)
      return x
    }])
  }
  let functions = "", calls = ""
  for (const [i,[expr]] of rows.entries()) {
    functions += "calc"+i+"(x,y,z)="+expr+";\n"
    calls += "print calc"+i+"(a,b,c);"
  }
  return [functions+"main={a=read;b=read;c=read;"+calls+"0;}",
    vectors.map(args=>[args,rows.map(([,f])=>f(...args))])]
}

function updates() {
  let functions = "", calls = ""
  for (const [i,sym] of Object.keys(ops).entries()) {
    functions += "mix"+i+"(x,y,z)={a:=x;a->(a"+sym+"y)*%7+%3;a->a"+sym+"z;"+
      "a->a"+sym+"y;a->a+%a;a->a^y;when a<20{a->a-%1;}a->a+%z;a->a^z;a;}\n"
    calls += "print mix"+i+"(a,b,c);"
  }
  return [functions+"main={a=read;b=read;c=read;"+calls+"0;}",
    vectors.map(([x,y,z])=>[[x,y,z],Object.values(ops).map(op=>{
      let a = op(op(u(Math.imul(op(x,y),7)+3),z),y)
      a = u((a+a)^y)
      if (a < 20) a = u(a-1)
      return u((a+z)^z)
    })])]
}

const loop = "acc(n,x)={n==0=>x;next n-%1,((x^n)*%7+%3)&255;}"
const fib = "fib(n)={n<2=>n;fib(n-%1)+%fib(n-%2);}"
const gcd = "gcd(a,b)={b==0=>a;next b,a%b;}"
const sum = "sum(a,b,c,d,e,f)=a+%b+%c+%d+%e+%f;"

function loops() {
  const source = loop + gcd + `
    inc(n,x)={n==0=>x;next n+%1,x*%3+%n;}
    sub(n,x)={n==0=>x;next n-2,x*%13-%17;}
    both(n,x)={n==0=>x;next n-1,x+%n+%n+%x;}
    larger(n,x)={n==0=>x;next n-4095,(x^n)*%7+%8191;}
    swap(n,x,y)={n==0=>x;next n-1,y,x+%y;}
    main={n=read;v=read;print acc(n,v);print inc(0-%n,v);print sub(2*n,v);
      print both(n,v);print larger(n*4095,v);print swap(n,v,n);
      print gcd(n,v);print gcd(v,n);0;}`
  return [source, [[0,0],[0,41],[1,0],[1,2],[6,23],[7,1],[33,255],[240,252],[255,127]].map(([n,v])=>{
    let a=v, b=v, c=v, d=v, e=v, x=v, y=n, j=v, k=n
    for (let t=n; t; --t) {
      a = ((a^t)*7+3)&255
      b = u(b*3-t)
      c = u(c*13-17)
      d = u(2*(d+t))
      e = u((e^(t*4095))*7+8191)
      const z = x
      x = y
      y = u(z+y)
    }
    while(k) [j,k] = [k,j%k]
    return [[n,v],[a,b,c,d,e,x,j,j]]
  })]
}

function packedRegisters() {
  let functions="", calls=""
  const formulas=[]
  for(const [i,k] of [0,1,2,3,5,7,9,11,127,128,4095,8191].entries()) {
    functions+="pack"+i+"(a,b,c,d)={x:=a;x->x*"+k+"+2;x->x^12;x->x&31;x->x^12;x->x>>4;"+
      "when x==0{x->b;}x;}\n"
    calls+="print pack"+i+"(x,y,z,4);"
    formulas.push((x,y)=>((((x*k+2)^12)&31)^12)>>>4||y)
    functions+="dst"+i+"(a,b,c,d)={x:=c;y:=d;x->a*"+k+"+b;y->a+x+d;x^y;}\n"
    calls+="print dst"+i+"(x,y,z,4);"
    formulas.push((a,b)=>u((a*k+b)^(a+a*k+b+4)))
  }
  // A later source can alias the eventual destination. An early write
  // into that register would lose the incoming word.
  functions+="old(a,b)={v:=a;v->b*5+v;v;}"+
    "alias(a,b)={v:=a;v->(v+b)*v;v;}"+
    "long(a,b)={v:=a;"+"v->v*%13+%7;".repeat(17)+"v^b;}"
  calls+="print old(x,y);print alias(x,y);print long(x,y);"
  formulas.push((x,y)=>u(x+5*y),(x,y)=>u((x+y)*x),(x,y)=>{
    for(let n=0;n<17;++n) x=u(x*13+7)
    return u(x^y)
  })
  return [functions+"main={x=read;y=read;z=read;"+calls+"0;}",
    vectors.map(args=>[args,formulas.map(f=>f(...args))])]
}

function rotations() {
  let functions = "", calls = ""
  const allOps = {...ops, "/":(a,b)=>u(a/b), "%":(a,b)=>a%b}
  const results = []
  for(const [i,[symbol,op]] of Object.entries(allOps).entries()) {
    // Evaluate only inputs which reach zero. Some recurrences have cycles.
    functions += "r"+i+"(a,b)={b==0=>a;next b,a"+symbol+"b;}\n"
    functions += "p"+i+"(a,b,c,d)={x:=a;y:=b;x->y,y->x"+symbol+"y;"+
      "y==0=>x+c;x^y^d;}\n"
    const rounds = new Set()
    for(const j of [0,1,2,3,7,31,32,128,255]) for(const k of [0,1,2,3,7,64,128,255]) {
      let a=j,b=k,n=0
      for(; b && n<31; ++n) [a,b]=[b,op(a,b)]
      if(!b&&!rounds.has(n)) {
        rounds.add(n)
        calls+="print r"+i+"("+j+","+k+");"
        results.push(a)
      }
    }
    for(const [a,b] of [[0,1],[3,2],[33,32],[0xffffffff,255],[106,4]]) {
      calls+="print p"+i+"("+a+","+b+",2,9);"
      const word = op(a,b)
      results.push(word===0?b+2:u(b^word^9))
    }
  }
  return [functions+"main={"+calls+"0;}",[[[],results]]]
}

function recursive() {
  const source = fib + `
    fac(n)={n==0=>1;n*fac(n-1);}
    high(n)={n==4096=>n;n+high(n+1);}
    down(n)={n>0=>down(n-1)+1;0;}
    mid(n)={n==0=>7;n>5=>next n-1;mid(n-1)+n;}
    layered(n)={n==0=>3;layered(n-1)+n+layered(n-1)+1;}
    main={n=read;print fac(n);print fib(n);print high(4096-n);print down(n);
      print mid(n);print layered(n);0;}`
  return [source,[0,1,2,3,6,9,10].map(n=>{
    let f=1,a=0,b=1,h=4096,m=7,l=3
    for(let i=1;i<=n;++i) {
      f*=i
      const x=a
      a=b
      b=x+b
      h+=4096-i
      if(i<=5)m+=i
      l=l*2+i+1
    }
    return [[n],[f,a,h,n,m,l]]
  })]
}

function twoBranches() {
  const rows=Object.keys(ops)
  let defs="", body=""
  for(const [i,op] of rows.entries()) {
    const f="tree"+i
    defs+=f+"(n)={n<2=>"+(i%2?"n":"4294967291")+";"+f+"(n-2)"+op+f+"(n-1);}\n"
    body+="print "+f+"(n);"
  }
  const source=defs+`
    up(n)={n>=8=>n;up(n+2)-%up(n+1);}
    wide(n)={n>0=>n;wide(n+4096)+wide(n+8191);}
    past(n)={n>0=>n;past(n+8192)+past(n+3);}
    main={n=read;${body}print up(n);print wide(0);print past(0);0;}`
  const rising=n=>n>=8?n:u(rising(n+2)-rising(n+1))
  return [source,[0,1,2,3,4,6,7,10,11].map(n=>{
    const results=rows.map((op,i)=>{
      let a=i%2?0:0xfffffffb,b=i%2?1:0xfffffffb
      for(let k=0;k<n;k++) [a,b]=[b,ops[op](a,b)]
      return a
    })
    return [[n],[...results,rising(n),12287,8195]]
  })]
}

// The exit argument is EDI on Unix, ECX on Windows. Check a late read
// of the original input, variable shifts via CL, and shared call sites.
const finalCalls=[
  ["module A{mix(a,b)=(a+b)&255;}use A.mix;main=mix(read,read);",(a,b)=>a+b],
  ["main=shift(read,read);shift(a,b)=((a+1)<<b)&255;",(a,b)=>(a+1)<<b],
  ["f(a,b)=((a+7)^b)&255;main={v=read;f(v,read);}",(a,b)=>(a+7)^b],
  ["f(x)=((x*5+3)^x)&255;main=f(read);",a=>(a*5+3)^a],
  ["f(x)=(x+3)&255;main={x=read;x==0=>11;f(x);}",a=>a?a+3:11],
  ["f(x)=x+1;g(x)={x==0=>f(x);x;}main=f(g(read))&255;",a=>a?a+1:2],
  ["f(n)=(n+1)&255;g(x)={x==0=>f(1);x;}main=f(g(read));",a=>a?a+1:3],
  ["f(x)={x==0=>7;x<3=>9;x;}main=f(read);",a=>a===0?7:a<3?9:a],
  ["f(n)={n==0=>0;next n-1;}main=f(read);",()=>0],
  ["f(a,b)={a==0=>b;next a-1,(b+1)&255;}main=f(read,read);",(a,b)=>a+b],
  ["f(x)=x;main={write 42;f(read);}",a=>a,"*"]
]

function boundaries() {
  const source = sum + `
    spill(a,b,c,d,e,f,g)=a+b+c+d+e+f+g;
    pick(a,b)={a<b=>a+1;b*%3-%a;}
    inner(x)=x*7+1;
    outer(a,b)={k:=pick(a,b);k->k^b;pick(k+%2,a-%3);}
    direct(n)=sum(255,127,128,0,n,256);
    join(x,y)={v={x<y=>inner(x);inner(y);};pick(v,inner(x+1));}
    empty()=7;
    main={a=read;b=read;c=read;
      print sum(1,2,3,4,5,27);print spill(1,2,3,4,5,6,21);
      print direct(a);print outer(a,b);print join(a,b);
      print pick(pick(a,c),inner(b));print pick(empty(),empty()+a);
      print sum(a,b,c,c,b,a);print sum(0,0xffffffff,127,128,255,0);
      print sum(0xffffffff,0x80000000,0,1,126,127);0;}`
  const pick=(x,y)=>u(x<y?x+1:y*3-x), inner=x=>u(x*7+1)
  return [source,vectors.map(([a,b,c])=>[[a,b,c],[
    42,42,766+a,pick(u((pick(a,b)^b)+2),u(a-3)),
    pick(inner(Math.min(a,b)),inner(a+1)),pick(pick(a,c),inner(b)),
    pick(7,7+a),2*(a+b+c),509,u(0x80000000+253)
  ]])]
}

// Exhaust every ordering of the six possible return words. The first
// three slots overlap argument registers on x64. Include repeated reads,
// literals that replace still-live inputs, and a seventh stack parameter.
function* returnedFields() {
  function* permutations(list) {
    if (!list.length) { yield []; return }
    for (const x of list) for (const tail of permutations(list.filter(y=>y!==x))) yield [x,...tail]
  }
  const names=[..."abcdef"], values=[0,127,128,255,0x80000000,0xffffffff]
  const all=[...permutations(names)]
  all.push([..."feefba"],[..."aaaaaa"],["1","d","c","b","a","0"],
    ["17","e","a","f","f","f"],["f","b","0","d","a","2147483648"])
  for(let k=0;k<all.length;k+=120) {
    const chunk=all.slice(k,k+120), expected=[]
    let defs="record Pack(a,b,c,d,e,f); display(x:Pack)={print x.a;print x.b;print x.c;print x.d;print x.e;print x.f;0;}\n"
    let body=""
    for(const [i,order] of chunk.entries()) {
      const args=values.slice(i%6).concat(values.slice(0,i%6))
      const suffix=k===720 && i%2===1
      defs+="arrange"+i+"(a,b,c,d,e,f"+(suffix?",extra":"")+")=Pack("+order+");\n"
      body+="do display(arrange"+i+"("+args+(suffix?",777":"")+"));\n"
      expected.push(...order.map(x=>names.includes(x)?args[names.indexOf(x)]:Number(x)))
    }
    yield [defs+"main={"+body+"0;}",[[[],expected]]]
  }
}

// Mix register returns, wider stack returns and several status
// registers in a single expression before and after the threshold.
function mixedResults() {
  const source=`record Pair(a,b);
record Five(a,b,c,d,e);
record Six(a,b,c,d,e,f);
record Seven(a,b,c,d,e,f,g);
two(n)?={n==1=>fail 61;Pair(n,n+1);}
five(n)?={n==2=>fail 62;Five(n,n+1,n+2,n+3,n+4);}
six(n)?={n==3=>fail 63;Six(n,n+1,n+2,n+3,n+4,n+5);}
seven(n)?={n==4=>fail 64;Seven(n,n+1,n+2,n+3,n+4,n+5,n+6);}
mixed(n)?={
    x=two(n)?.b+five(n)?.e+six(n)?.f+seven(n)?.g;
    y=five(n)?;
    z=two(n)?;
    Pair(x,y.b+z.a);
}
check(n)={m=mixed(n) catch e=>Pair(e,500);m.a+m.b;}
main={print check(read);0;}`
  return [source,[0,1,2,3,4,5,17,255].map(n=>[[n],[n>0&&n<=4?560+n:n*6+17]])]
}

// Check both immediate directions with distinct input registers, and
// self-dependent chains whose final destination aliases their input.
function shiftedOperands() {
  const cases=vectors.map(v=>[v,[]])
  let text="f(a,b)={out:=0;"
  for(const [x,y] of [["a","b"],["b","a"]])for(const op of ["+%","-%","^","|","&"])
    for(const dir of ["<<",">>"])for(const bits of [0,1,7,15,16,30,31,32,127,255]) {
      text+="out->"+x+op+"("+y+dir+bits+");print out;"
      for(const [[v,w],out] of cases) {
        const a=u(v*16843009),b=u(w*2799327957)
        out.push(ops[op](x==="a"?a:b,ops[dir](y==="a"?a:b,bits)))
      }
    }
  text+="0;}mix(x) pure={y=x^(x<<13);z=y+%(y>>17);z-%(z<<5);}"+
    "main={a=read*%16843009;b=read*%2799327957;do f(a,b);x:=a;"+
    "each i < 11 {x->mix(x);print x;}0;}"
  for(const [[v],out] of cases) {
    let x=u(v*16843009)
    for(let i=0;i<11;i++) {
      const y=u(x^(x<<13)),z=u(y+(y>>>17))
      x=u(z-(z<<5))
      out.push(x)
    }
  }
  return [text,cases]
}

// Guard operands can alias each other or occupy independent stack
// slots. The high words also distinguish logical from signed shifts.
function binaryGuards() {
  const cases=vectors.map(v=>[v,[]])
  const names=["a","b","c"]
  const relations={"==":(x,y)=>x===y,"!=":(x,y)=>x!==y,"<":(x,y)=>x<y,
    "<=":(x,y)=>x<=y,">":(x,y)=>x>y,">=":(x,y)=>x>=y}
  let text="test(a,b,c)={"
  for(const [op,compute] of Object.entries(ops)) for(const [symbol,cmp] of Object.entries(relations)) {
    for(const [x,y,z] of [[0,1,2],[0,0,1],[1,2,1],[2,1,1],[0,0,0]]) {
      text+="when ("+names[x]+op+names[y]+")"+symbol+names[z]+" {print 17;} print 11;"
      for(const [[v,w,t],out] of cases){
        const values=[u(v*16843009),u(w*2799327957),u(t*65537)]
        if(cmp(compute(values[x],values[y]),values[z]))out.push(17)
        out.push(11)
      }
    }
  }
  text+="0;}main={a=read*%16843009;b=read*%2799327957;c=read*%65537;test(a,b,c);}"
  return [text,cases]
}

const limits = [
  ["record R(a,b,c,d,e,f);arrange(a,b,c,d,e,f)=R(d,f,e,c,b,a);main=arrange(6,5,42,3,4,1).d;",42,[18,0,0,8],[15,8,16,5]],
  ["record T(a,b,c,d,e,f);f(x,y,z,u,v,w)=T(v,w,u,z,y,x);main=f(3,4,5,6,42,2).e;",4,[18,0,0,8],[17,8,16,7]],
  ["f(n)?={n==0=>fail 71;n+%1;}g(n)?=f(n)?+%f(n+%1)?;main=g(19)?+%1;",42,[49,80,160,8],[49,56,164,4]],
  [loop+"main=acc(100,42);",126,[508,0,0,1],[606,0,0,0]],
  [gcd+"main=gcd(1071,462);",21,[16,0,0,1],[26,0,0,8]],
  // XOR still exercises the original no-move recursive pair.
  [fib.replace("+%","^")+"main=fib(10);",1,[1327,144,3520,0],[1328,152,4240,89]],
  [fib+"main=fib(10);",55,[40,0,0,1],[44,8,16,3]],
  [sum+"main=sum(1,2,3,4,5,27);",42,[13,0,0,0],[14,0,0,1]]
]

// Keep non-adjacent late locals hot across a nested call. Every cold
// value also survives to the end, including offsets beyond LDUR's range.
function rankedLocals(width) {
  const fields=Array.from({length:width},(_,i)=>"v"+i)
  const mid=width>>1
  const declarations=fields.map((name,i)=>name+":=seed+%"+(i*74565)+";").join("")
  const fold=fields.map(name=>"h->h*%31+%"+name+";").join("")
  const src=`record Pair(left,right);
    inner(seed,m)={
      ${declarations}
      h:=seed;
      each j<m {
        v${mid}->v${mid}*%33+%j;
        v${width-1}->v${width-1}^v${mid};
        h->h+%v${width-1};
      }
      ${fold}
      Pair(h,v${mid});
    }
    main={
      n=read;seed=read*%0x01010101;
      ${declarations}
      h:=seed;
      each i<n {
        p=inner(h,i&7);
        v${mid}->v${mid}+%p.left;
        v${width-1}->v${width-1}^p.right;
        h->v${mid}+%v${width-1};
      }
      ${fold}
      print h;
      print v${mid};
      print v${width-1};
      0;
    }`
  const words=seed=>fields.map((_,i)=>u(seed+i*74565))
  const sum=(h,values)=>values.reduce((s,v)=>u(Math.imul(s,31)+v),h)
  const cases=[[0,0],[1,255],[7,129],[16,51],[37,253]].map(([n,byte])=>{
    let h=byte*0x01010101
    const a=words(h)
    for(let i=0;i<n;i++){
      const b=words(h)
      for(let j=0;j<(i&7);j++){
        b[mid]=u(Math.imul(b[mid],33)+j)
        b[width-1]=u(b[width-1]^b[mid])
        h=u(h+b[width-1])
      }
      a[mid]=u(a[mid]+sum(h,b))
      a[width-1]=u(a[width-1]^b[mid])
      h=u(a[mid]+a[width-1])
    }
    return [[n,byte],[sum(h,a),a[mid],a[width-1]]]
  })
  return [src,cases]
}

export function verifyRegisters({all, compile, seedCompile, execute}) {
  fullWidthSlots()
  shiftFlags()
  verifyCallRuns({all,compile,seedCompile})
  verifyConditionalBytes({all,compile,seedCompile,execute})
  verifyChoices({all,compile,seedCompile,execute})
  verifyTreeSums({all,compile,seedCompile,execute})
  verifyLinearSums({all,compile,seedCompile,execute})
  let runs=0, values=0
  const programs = [binaryGuards(),nestedRegisters(),shiftedOperands(),arithmetic(),constantPrefixes(),committedFields(),updates(),packedRegisters(),mixedResults(),...returnedFields(),loops(),rotations(),recursive(),twoBranches(),boundaries()]
  programs.push(...[9,39,93].map(rankedLocals))
  for(const release of [false,true]) for(const target of all) {
    const app = source => {
      const raw = Buffer.from(compile(source,target,{release}))
      assert.deepEqual(Buffer.from(seedCompile(source,target,{release})),raw)
      if(target==="wasm32") return input=>execute(raw,input)
      const run = machine(target,raw)
      return input=>{
        const {status,stdout}=run(input,{maxSteps:3000000})
        return [status,stdout]
      }
    }
    for(const [source,cases] of programs) {
      const run = app(source)
      for(const [input,expected] of cases) {
        const [code,out] = run(Buffer.from(input))
        const where = target+" "+(release?"release":"dev")+" "+source.slice(0,23)+" "+input
        assert.equal(code,0,where)
        assert.deepEqual(out.toString().trimEnd().split("\n").map(Number),expected,where)
        ++runs
        values+=expected.length
      }
    }
    for(const [source,answer,expected=""] of finalCalls) {
      const run=app(source)
      for(const input of vectors) {
        const [status,out]=run(Buffer.from(input))
        assert.equal(status,answer(...input)&255,target+" "+source+" "+input)
        assert.equal(out.toString(),expected)
        ++runs
      }
    }
    for(const op of ["/","%"]) {
      // A zero test on a different value must not elide either trap.
      const pair = app("p(a,b)={b==1=>a;next b,a"+op+"b;}main=p(42,read);")
      if(target==="wasm32") assert.throws(()=>pair(Buffer.of(0)),WebAssembly.RuntimeError)
      else assert.equal(pair(Buffer.of(0))[0],70)
      ++runs
      const run = app("f(a,b)=a"+op+"b;main=f(42,read);")
      assert.equal(run(Buffer.of(9))[0],op==="/"?4:6)
      if(target==="wasm32") assert.throws(()=>run(Buffer.of(0)),WebAssembly.RuntimeError)
      else assert.equal(run(Buffer.of(0))[0],70)
      runs+=2
    }
  }
  // With only two promoted locals on Windows ARM64 these temporaries
  // spill if the store is removed before inspecting its producer.
  // Exercise both edges, a caught failure and a live value on one edge.
  const forwarded=[
    ["main={x=read;a=x^52;b=(a+%x)^3;v=a^b;v!=0=>13;12;}",
      x=>((x^52)^(((x^52)+x)^3))?13:12,31,10],
    ["f(k)?={k==0=>fail 77;k==1=>fail 0xffffffff;k==2=>0;k+%255;}"+
     "outer(a,b)=(a+%b)^a;main={x=read;a=x^327;b=(a+%x)^420;c=(b+%x)^194;"+
     "v=outer(x,f(x) catch code=>code);v==0=>13;12;}",x=>x===2?13:12,53,32],
    ["main={x=read;a=x^52;b=(a+%x)^3;v=a^b;v==0=>13;v&255;}",
      x=>(((x^52)^(((x^52)+x)^3))||13)&255]
  ]
  for(const [src,answer,maxSteps,maxTraffic] of forwarded){
    const host="windows-arm64",opts={release:true}
    const image=Buffer.from(compile(src,host,opts))
    assert.deepEqual(image,Buffer.from(seedCompile(src,host,opts)))
    const run=machine(host,image)
    for(let x=0;x<256;x++){
      const r=run(Buffer.of(x),{profile:true})
      assert.equal(r.status,answer(x),src+" "+x)
      if(maxSteps){
        assert(r.steps<=maxSteps,src+" "+r.steps+" instructions")
        assert(r.profile.stackLoad+r.profile.stackStore<=maxTraffic,src+" spilled value")
      }
    }
  }
  // Six arguments still leave room for one local. The guard can
  // read the seventh word directly, even next to checked operators.
  const seventh=`record R(a,b,c,d);buffer q[2]:R;
run(x)={x==0=>9;ans [i=0]={v=q[i];v.a*%v.a>x=>v.d;next i+%1;};ans;}
main={x=read;q[0]->R(1,2,3,4);q[1]->R(17,8,13,42);run(x);}`
  const slotRun=machine("linux-arm64",Buffer.from(compile(seventh,"linux-arm64",{release:true})))
  for(const key of [0,1,16,255]){
    const {status,steps,profile}=slotRun(Buffer.of(key),{profile:true})
    assert.equal(status,key===0?9:42)
    assert(steps<=60&&profile.peak<=16&&profile.stackLoad+profile.stackStore<=2)
  }
  for(const t of all.filter(t=>t.endsWith("arm64")))for(const release of [false,true]){
    for(const [op,x,y,code] of [["+",0xffffffff,1,71],["-",1,2,71],["+",8,5,42],["-",18,5,42]]){
      const src="g(a,b,c,d,e,f)={v=d+%e+%f; (a"+op+"b)==c=>v;0;}"+
        "main={k=read;g("+x+","+y+",13,10,12,k);}"
      const image=Buffer.from(compile(src,t,{release}))
      assert.deepEqual(image,Buffer.from(seedCompile(src,t,{release})))
      assert.equal(machine(t,image)(Buffer.of(20)).status,code,src)
    }
  }
  const hot="scramble(x) pure={y=x^(x<<13);z=y^(y>>17);z^(z<<5);}main={x:=read;each i < 100 {x->scramble(x);}x;}"
  const shifted=machine("linux-arm64",Buffer.from(compile(hot,"linux-arm64",{release:true})))
  for(const [x,code] of [[1,247],[255,236]]) {
    const {status,steps,profile}=shifted(Buffer.of(x),{profile:true})
    assert.equal(status,code)
    assert(steps<=720&&profile.regMoves<=2,"shifted updates "+steps+" / "+profile.regMoves)
  }
  for(const t of ["linux-arm64","linux-x64"]) {
    for(const [body,status,expected] of [
      ["{write 'k';x^(x<<3);}",0,"k9\n"],
      ["{y=x^(x<<3);x^(y>>1);}",0,"5\n"],
      ["x+(x<<31);",0,"2147483649\n"],
      ["{y=x^(x<<3);y+(y<<31)+0xffffffff;}",71,""]
    ]) {
      const src="f(x)="+body+"main={x=read;y=f(x);print y;0;}"
      const image=Buffer.from(compile(src,t,{release:true}))
      assert.deepEqual(image,Buffer.from(seedCompile(src,t,{release:true})))
      const r=machine(t,image)(Buffer.of(1))
      assert.equal(r.status,status,src)
      assert.equal(r.stdout.toString(),expected,src)
    }
  }
  // Dynamic Linux instruction counts include process entry and exit.
  // Peak is byte displacement from the entry SP. Traffic counts both
  // reads and writes, including the x64 CALL and RET return address.
  for(const [source,result,arm,x] of limits) for(const arch of ["arm64","x64"]) {
    const target="linux-"+arch
    const image=Buffer.from(compile(source,target,{release:true}))
    const run=machine(target,image)
    const {status,steps,profile:p}=run(undefined,{profile:true})
    const [length,peak,traffic,moves]=arch==="x64"?x:arm
    assert.equal(status,result)
    const label = target+" "+source
    assert(steps<=length,label+" steps "+steps)
    assert(p.peak<=peak,label+" peak "+p.peak)
    assert(p.stackStore+p.stackLoad<=traffic,label+" stack bytes "+(p.stackStore+p.stackLoad))
    assert(p.regMoves<=moves,label+" MOV "+p.regMoves)
    assert.equal(run().steps,steps,label)
  }
  // Unconditional promotion in declaration order costs 13,708 stack
  // bytes here, or 15,848 on Windows with its two saved locals.
  const [ranked]=rankedLocals(9)
  const armTargets=all.filter(t=>t.endsWith("-arm64"))
  for(const target of armTargets) {
    const image=Buffer.from(compile(ranked,target,{release:true}))
    const {status,profile}=machine(target,image)(Buffer.of(37,253),{profile:true})
    assert.equal(status,0)
    const bytes=profile.stackLoad+profile.stackStore
    assert(bytes<=(target==="windows-arm64"?14000:8200),target+" ranked locals "+bytes)
  }
  console.log("ok ",runs,"calling convention runs,",values,"complete u32 comparisons,",limits.length*2+armTargets.length,"register and stack profiles")
}

// Compare a factored release with a separate, iterative oracle. The
// program itself still contains both recursive calls and no memo table.
function verifyTreeSums({all,compile,seedCompile,execute}) {
  let runs=0
  for(const [lt,limit,a,b,base,wrap,inputs] of [
    ["<",2,1,2,null,false,[0,1,2,3,7,8,9,13,19]],
    ["<=",4,3,5,7,false,[0,4,5,8,19,20,21,31,43]],
    ["<",3,3,2,0xfffffffd,true,[0,2,3,5,11,12,13,20,36]],
    ["<",2,1,1,0x10000000,false,[0,1,2,3,4,5,8,10]],
    ["<",10,7,7,null,true,[0,9,10,30,31,32,80,128]],
    ["<",3,2,1,0x7fffffff,false,[2,3,4,9,10,20]],
    ["<",4,1,3,0x80000000,true,[0,2,4,12,13,19,25]]
  ]) {
    const delta=wrap?"-%":"-", add=wrap?"+%":"+"
    const source="branch(n)={n"+lt+limit+"=>"+(base??"n")+";branch(n"+delta+a+")"+
      add+"branch(n"+delta+b+");}main={print branch(read);0;}"
    const values=[]
    for(let i=0;i<=Math.max(...inputs);i++) {
      const v=(lt==="<"?i<limit:i<=limit)?(base??i):values[i-a]+values[i-b]
      values.push(wrap?v>>>0:v)
    }
    for(const target of all) {
      const label=target+" "+source
      const image=Buffer.from(compile(source,target,{release:true}))
      assert(image.equals(Buffer.from(seedCompile(source,target,{release:true}))),label+" seed")
      const run=target==="wasm32"?null:machine(target,image)
      for(const n of inputs) {
        const data=Buffer.of(n),value=values[n],trap=value>0xffffffff
        if(!run&&trap)assert.throws(()=>execute(image,data),WebAssembly.RuntimeError,label)
        else {
          const r=run?run(data,{maxSteps:500000}):null
          const [code,out]=r?[r.status,r.stdout]:execute(image,data)
          assert.equal(code,trap?71:0,label+" "+n)
          assert.equal(out.toString(),trap?"":value+"\n",label+" "+n)
        }
        ++runs
      }
    }
  }
  // A side effect in either branch, or an unproven lower bound, makes
  // regrouping unsafe. Check both the output order and the first trap.
  for(const target of all)for(const [body,input,code,trace] of [
    ["f(n)={n<2=>{write n+48;n;}f(n-1)+f(n-2);}",8,21,"1011010110110101101011011010110110"],
    ["f(n)={n<1=>n;f(n-1)+f(n-2);}",8,71,""]
  ]) {
    const src=body+"main=f(read);",data=Buffer.of(input)
    const image=Buffer.from(compile(src,target,{release:true}))
    assert(image.equals(Buffer.from(seedCompile(src,target,{release:true}))))
    if(target==="wasm32") {
      if(code===71)assert.throws(()=>execute(image,data),WebAssembly.RuntimeError)
      else assert.deepEqual(execute(image,data),[code,Buffer.from(trace)])
    } else {
      const r=machine(target,image)(data)
      assert.equal(r.status,code)
      assert.equal(r.stdout.toString(),trace)
    }
    ++runs
  }
  console.log("ok ",runs,"decreasing recursive sums, unequal steps, wrapping, effects and traps")
}

// Compaction cannot move a later overflow ahead of an observable
// call. Load the stored record again to check field and stack order.
function verifyCallRuns({all,compile,seedCompile}) {
  let runs=0, loops=0, copies=0
  for(const width of [4,5,10,11,12,31])for(const variant of ["effect","leaf","wrap","gap","other"]){
    const fields=Array.from({length:width+2},(_,i)=>"c"+i)
    const args=fields.slice(1,-1).map((_,i)=>{
      const fn=variant==="other" && i===3?"g":"f"
      const n=variant==="gap" && i===2?7:i
      return fn+"(a"+(i?(variant==="wrap"?"+%":"+")+n:"")+")"
    })
    const src=`record Row(${fields.join(",")});
      buffer rows[3]:Row;
      g(v)=v^0xab;
      f(v)={${variant==="leaf"?"(v<<4)^v;":"write v; (v*%5)+%read;"}}
      main={a=0xffffffe0+%read;idx=read;
        rows[idx]->Row(a^3,${args.join(",")},a+%7);
        rows[0]->rows[idx];
        row=rows[0];${fields.map(k=>"print row."+k+";").join("")}0;}`
    for(const target of all.filter(t=>t.endsWith("arm64"))) {
      const images=[false,true].map(release=>{
        const image=Buffer.from(compile(src,target,{release}))
        assert(image.equals(Buffer.from(seedCompile(src,target,{release}))),target+" "+src)
        return image
      })
      const [ref,run]=images.map(image=>machine(target,image))
      const has=code=>{
        const insn=Buffer.alloc(4)
        insn.writeUInt32LE(code)
        return images[1].includes(insn)
      }
      const loop=[0,3,11].some(r=>has(0x29be07e0+r))
      assert.equal(loop,width>=5 && !["gap","other"].includes(variant),src)
      if(loop)++loops
      if(width+2>=12){
        assert(has(0x29bf0121) && has(0x28c10520),src)
        ++copies
      }
      for(const n of [0,1,11,26,27,28,29,30,31,32,255])for(const index of [1,2,3]){
        const input=Buffer.of(n,index,...fields.map((_,i)=>(i+1)*17))
        const expected=ref(input),actual=run(input)
        const label=target+" "+input.toString("hex")+" "+src
        assert.equal(actual.status,expected.status,label)
        assert.deepEqual(actual.stdout,expected.stdout,label)
        if(variant==="effect" && index<3 && n<32 && width>32-n){
          assert.equal(actual.status,71,label)
          assert.deepEqual(actual.stdout,Buffer.from(fields.slice(0,32-n).map((_,i)=>224+n+i)),label)
        }
        ++runs
      }
    }
  }
  console.log("ok ",runs,"ordered ARM64 call sequences,",loops,"compacted runs,",copies,"wide record transfers")
}

// A false conditional append cannot touch the user's bytes, even
// with an invalid offset. Keep live values all the way to the return
// to make any write to a real stack slot observable.
function verifyConditionalBytes({all,compile,seedCompile,execute}) {
  let checks=0,fast=0,traps=0,ordinary=0
  const base=`buffer pre[3];buffer buf[6];buffer after[2];
    append(a,b,c)?={
      flags=a;pos:=b;other=c;r=a+%c;t=b+%c;
      when TEST {buf[pos]->45;pos->pos STEP;}
      write from pre[0..3];write from buf[0..6];write from after[0..2];
      print r;print t;print other;pos;
    }
    main={pre[2]->43;after[0]->48;each i<6{buf[i]->65+i;}
      a=read;b=read;c=read;print append(a,b,c)?;0;}`
  for(const left of ["==","!="]) for(const right of ["==","!=",""]) {
    const test="(flags&8)"+left+"0"+(right?" and other"+right+"0":"")
    for(const step of ["+%1","+1","+%2"])for(const padded of [true,false]){
      let src=base.replace("TEST",test).replace("STEP",step)
      if(!padded)src=src.replace("t=b+%c;","").replace("print t;","")
      const oracle=compile(src,"wasm32",{release:false})
      for(const target of all.filter(x=>x.endsWith("-arm64"))) {
        const image=Buffer.from(compile(src,target,{release:true}))
        assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release:true})),target+" "+src)
        const run=machine(target,image)
        // Pin the full-width pointer select. No write is permitted in
        // another live slot when the frame has no spare alignment bytes.
        let found=false
        for(let i=0;i+4<=image.length;i+=4)
          if(((image.readUInt32LE(i)&0xffffefff)>>>0)===0x9a8600a5)found=true
        if(found)++fast
        else ++ordinary
        if(!padded||step==="+%2")assert(!found,target+" "+src)
        else if(step==="+%1")assert(found,target+" "+src)
        for(const a of [0,1,8,255])for(const b of [0,3,5,6,7,255])for(const c of [0,1,255]){
          const input=Buffer.from([a,b,c])
          const result=run(input)
          const label=target+" "+[a,b,c]+" "+src
          if(result.status===71){
            assert.throws(()=>execute(oracle,input),WebAssembly.RuntimeError,label)
            assert.equal(result.stdout.length,0,label)
            ++traps
          }else assert.deepEqual([result.status,result.stdout],execute(oracle,input),label)
          ++checks
        }
      }
    }
  }
  assert(fast>=18&&ordinary>=54&&traps>0)
  console.log("ok ",checks,"conditional byte stores,",fast,"predicated,",ordinary,"fallbacks,",traps,"traps")
}

// Check each selection at both outcomes. A second incoming edge,
// checked subtraction and observable effects must keep their control flow.
function verifyChoices({all,compile,seedCompile,execute}) {
  let runs=0,negations=0,traps=0
  function compare(src,cases,negative=false) {
    const ref=compile(src,"wasm32",{release:false})
    for(const t of all.filter(t=>t.endsWith("-arm64"))) {
      const code=Buffer.from(compile(src,t,{release:true}))
      assert.deepEqual(code,Buffer.from(seedCompile(src,t,{release:true})),t+" "+src)
      if(negative) {
        let found=false
        for(let i=0;i+4<=code.length;i+=4)
          if(((code.readUInt32LE(i)&0xffe00c00)>>>0)===0x5a800400)found=true
        assert(found,t+" missing CSNEG "+src)
        ++negations
      }
      const dev=machine(t,Buffer.from(compile(src,t,{release:false})))
      const run=machine(t,code)
      for(const args of cases) {
        const input=Buffer.from(args)
        const {status,stdout:out}=dev(input)
        if(status===71)assert.throws(()=>execute(ref,input),WebAssembly.RuntimeError)
        else assert.deepEqual(execute(ref,input),[status,out])
        const result=run(input)
        assert.equal(result.status,status,t+" "+args+" "+src)
        assert.deepEqual(result.stdout,out,t+" "+args+" "+src)
        if(status===71)++traps
        ++runs
      }
    }
  }
  const cases=[0,1,2,128,255].flatMap(a=>[0,1,2,127,255].map(b=>[a,b]))
  for(const cmp of ["==","!=","<",">","<=",">="]){
    const src=`pick(x,y)={s={x ${cmp} y=>1;0;}; v={s==1=>0-%y;y;};v;}
      main={a=read;b=read;x=a*%0x01010101;y=b*%0x80000001;
        u={x ${cmp} y=>0;1;};print u;
        v={a ${cmp} b=>y;x;};print v;
        f={a+%b ${cmp} 128=>y;17;};print f;
        w={0 ${cmp} b=>0xffffffff;y;};print w;
        print pick(x,y);0;}`
    compare(src,cases,true)
  }
  for(const cond of ["a!=0 and b!=0","a==0 or b==0","a!=b"]) {
    compare(`main={a=read;b=read;
      result={${cond}=>1;0;}; print result;
      z={${cond}=>{write 92;a;}b;}; print z;
      t={${cond}=>0-b;b;};print t;0;}`,cases)
  }
  // Pending arguments, unaligned bases, non-encodable displacements,
  // empty views and both kinds of failure in a nested call.
  for(const pad of [0,3,65539]) {
    const src=`${pad?"buffer padding["+pad+"];":""}
      buffer a[12]; buffer b[32];
      take(n,src:[u8],dst:[u8],last)={
        print n; write from src[0..src.size]; write from dst[0..dst.size];last;
      }
      main={
        each i<12 {a[i]->65+i;}
        each i<32 {b[i]->33+i;}
        start=read;end=read;limit=read;
        print take(9,a[start..end],b[end..limit],23);0;
      }`
    compare(src,[0,1,12,13,255].flatMap(a=>[0,2,12,13,255].flatMap(b=>[1,12,32,33].map(c=>[a,b,c]))))
  }
  assert(negations>0 && traps>0)
  // A copy after a shift, an inlined transform or a checked sum
  // can skip its temporary only if the binding dies on every path.
  for(const input of ["step(value)","value^(value<<13)","value+7","value*3"]) {
    for(const tail of ["","when b!=0{print x;}","each j<(b&3){when j==1{print x;}}"]) {
      compare(`step(x)={y=x^(x<<13);z=y^(y>>17);z^(z<<5);}
        main={a=read;b=read;value:=a*%0x01010101;
        each i<3 {
          x=${input};
          value->x;
          value->value+%b;
          ${tail}
        }
        print value;0;}`,cases)
    }
  }
  // The value from the call is live in W3. It must still be saved
  // if a later path observes the binding, including the loop backedge.
  for(const op of ["+%","-%","*%","&","|","^","<<",">>","+","-","*"]) {
    for(const tail of ["","when b!=0{print v;}","each j<(b&3){when j==1{print v;}}"]) {
      compare(`id(n)?={n==129=>fail 27;n;}
        f(a,b)?={
          x:=a*%0x80000001;
          v=id(b)?;
          x->x${op}v;
          ${tail}
          x;
        }
        main={a=read;b=read;print f(a,b)?;0;}`,cases)
    }
  }
  for(const upper of ["b","12","13","end"]) {
    compare(`buffer buf[12];usePart(v:[u8])=v.size;
      main={a=read;b=read;
        start={a>5=>a;0;};end={b>5=>13;12;};
        print usePart(buf[start..${upper}]);
        print usePart(buf[0..${upper}]);print a;print b;0;}`,cases)
  }
  console.log("ok ",runs,"ARM64 selections and view arguments,",negations,"conditional negations,",traps,"traps")
}

// Generate mixed arithmetic trees, including both orders of a multiply
// under a subtraction and operands beyond the ARM64 register window.
function nestedRegisters() {
  const symbols=Object.keys(ops)
  let seed=0x98347a17
  function draw(n) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    return (seed>>>8)%n
  }
  function combine(a,b,symbol) {
    return ["("+a[0]+symbol+b[0]+")",v=>ops[symbol](a[1](v),b[1](v))]
  }
  const vars=["x","y","z"].map((name,i)=>[name,v=>v[i]])
  const leaves=vars.slice()
  for(const n of [0,1,31,32,33,0x80000000,0xffffffff,0xcccccccd,0x49d8])
    leaves.push([String(n),()=>n])
  const expressions=[]
  for(const sign of ["+%","-%"]){
    for(const [a,b,c] of [vars,[vars[1],vars[1],vars[0]]]){
      const x=combine(a,b,"^"),y=combine(b,c,"+%")
      expressions.push(combine(x,combine(a,b,"*%"),sign),combine(x,combine(y,c,"*%"),sign),
        combine(combine(a,b,"*%"),combine(c,a,"*%"),sign))
    }
  }
  for(let i=0;i<128;i++){
    let expr=vars[i%3]
    for(let j=0;j<3+i%9;j++) {
      const arg=draw(2)?vars[draw(3)]:leaves[draw(leaves.length)]
      const op=symbols[draw(symbols.length)]
      expr=draw(3)?combine(arg,expr,op):combine(expr,arg,op)
    }
    expressions.push(expr)
  }
  const text=expressions.map(([expr],i)=>"f"+i+"(x,y,z)="+expr+";").join("")+
    "main={x=read*%0x1010101;y=read*%0xbaddeed;z=read*%0x80000005;"+
    expressions.map((_,i)=>"print f"+i+"(x,y,z);").join("")+"0;}"
  const cases=vectors.map(args=>{
    const [x,y,z]=args
    const v=[u(Math.imul(x,0x1010101)),u(Math.imul(y,0xbaddeed)),u(Math.imul(z,0x80000005))]
    return [args,expressions.map(([,fn])=>fn(v))]
  })
  return [text,cases]
}

// Use a complete four-entry BigInt matrix as an independent oracle
// for the two-register modular update and the checked loop. Saturate
// only the reference at the first value above UINT_MAX.
function verifyLinearSums({all,compile,seedCompile,execute}) {
  const cap=1n<<32n,mask=cap-1n
  function ref(n,limit,a,b,c,wrap) {
    const reduce=v=>wrap?v&mask:v>=cap?cap:v
    if(n<limit)return BigInt(c??n)
    let step=Math.min(a,b),k=1+Math.floor((n-limit)/step)
    let y=BigInt(c??(n-k*step))
    if(a===b)return k>=32?(wrap||!y?0n:cap):reduce(y<<BigInt(k))
    let x=c===null?y-BigInt(step):y
    let p=0n,q=1n,r=1n,s=1n
    while(k){
      if(k%2===1)[x,y]=[reduce(p*x+q*y),reduce(r*x+s*y)]
      const product=[reduce(p*p+q*r),reduce(p*q+q*s),reduce(r*p+s*r),reduce(r*q+s*s)]
      p=product[0];q=product[1];r=product[2];s=product[3]
      k=Math.floor(k/2)
    }
    return y
  }
  let runs=0,traps=0
  for(const [a,b,limit,c] of [
    [1,2,2,null],[2,1,9,null],[4,8,8,null],[14,7,33,11],[1,2,2,0],
    [5,10,19,0x80000000],[3,3,3,null],[1,1,1,1],[9,9,10,null],
    [0x1fffffff,0x3ffffffe,0x3fffffff,null], [2,1,0xfffffffe,null],
    [0x80000000,0x80000000,0xffffffff,null],[0x7fffffff,0xfffffffe,0xffffffff,1]
  ])for(const wrap of [false,true]){
    const add=wrap?"+%":"+",sub=a>b?"-%":"-"
    const cond=a%2===0?"n<="+(limit-1):"n<"+limit
    const src=`buffer data[4];
      branch(n)={${cond}=>${c??"n"};branch(n${sub}${a})${add}branch(n${sub}${b});}
      main={len=read into data[0..4]; print branch(data[0:le32]);0;}`
    for(const t of all) {
      const image=Buffer.from(compile(src,t,{release:true}))
      assert.deepEqual(image,Buffer.from(seedCompile(src,t,{release:true})),t+" "+src)
      const run=t==="wasm32"?null:machine(t,image)
      const inputs=new Set([0,1,2,3,30,31,32,33,46,47,48,49,63,64,65,
        0x7fffffff,0x80000000,0xfffffffe,0xffffffff,limit-1,limit,(limit+1)>>>0])
      for(let i=0;i<16;i++){
        inputs.add(Math.imul(0x9e3779b9,i+17)>>>0)
        inputs.add((limit+i*Math.min(a,b)+i%a)>>>0)
      }
      for(const n of inputs){
        const v=ref(n,limit,a,b,c,wrap)
        const input=Buffer.alloc(4)
        input.writeUInt32LE(n)
        const label=t+" "+n+" "+src
        if(v===cap)++traps
        if(!run&&v===cap)assert.throws(()=>execute(image,input),WebAssembly.RuntimeError,label)
        else {
          const actual=run?run(input,{maxSteps:5000}):null
          const [status,out]=actual?[actual.status,actual.stdout]:execute(image,input)
          assert.equal(status,v===cap?71:0,label)
          assert.equal(out.toString(),v===cap?"":v+"\n",label)
        }
        ++runs
      }
    }
  }
  console.log("ok ",runs,"full-width recursive sums,",traps,"checked traps and bounded iterations")
}
