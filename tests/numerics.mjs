// Public numerical APIs exercised with independently generated inputs.
// Native images are executed by the ISA harness, not by a second solver.
import {strict as assert} from "node:assert"
import {readFileSync} from "node:fs"
import {machine} from "./isa/host.mjs"
import {packStandard,unpack} from "../tools/standard-package.mjs"

const stdlib=readFileSync(new URL("../stdlib/Std.jalpkg",import.meta.url))
const words=b=>b.length?b.toString().trim().split(/\s+/).map(Number):[]
const number=(lo,hi)=>{
  const a=Buffer.alloc(8)
  a.writeUInt32LE(lo);a.writeUInt32LE(hi,4)
  return a.readDoubleLE()
}
const literal=x=>{
  const a=Buffer.alloc(8);a.writeDoubleLE(x)
  return "f64.fromBits(0x"+a.readBigUInt64LE().toString(16)+")"
}
const assign=(name,a,type=literal)=>a.map((x,i)=>name+"["+i+"]->"+type(x)+";").join("")
const near=(x,y,t=1e-10)=>assert(Math.abs(x-y)<=t*Math.max(Math.abs(y),1),x+" vs "+y)

export function verifyNumerics({all,directCompile,seedCompile,execute}) {
  let programs=0
  const run=(source,validate,targets=["wasm32"],input=Buffer.alloc(0),modes=[true])=>{
    for(const target of targets)for(const release of modes) {
      const opts={stdlib,release}
      const image=Buffer.from(directCompile(source,target,opts))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(source,target,opts))),target+" seed mismatch")
      const native=target!=="wasm32"&&machine(target,image)(input)
      const [status,out]=native?[native.status,native.stdout]:execute(image,input)
      assert.equal(status,0,target+" "+out.toString().slice(-160))
      validate(words(out),target)
      programs++
    }
  }
  for(const source of [
    "use Std.Primes as P; main=P._prepare(1023);",
    "use Std.Primes._mark as mark;main=mark(1,10,5);",
    "use Std.Primes; main=_base[0];",
    "use Std.Primes; main=_composite[0];",
    "use Std.Memory as M;main={a=M._ini(8)?;M.get(a,0)?;}",
    "use Std.Memory._ini as create;use Std.Memory as M;main={a=create(8)?;M.get(a,0)?;}",
    "use Std.Polynomial as P;buffer a[3]:f64;buffer c[3]:f64;main=P.roots(edit a,edit a,c)?;"
  ])for(const compile of [directCompile,seedCompile].filter(Boolean))
    assert.throws(()=>compile(source,"check",{stdlib}),undefined,source)
  verifyPrimes(run,all)
  verifyArena(run,all)
  verifyInitializers({all,directCompile,seedCompile,execute})
  verifyPolynomial(run,all)
  verifyEquations(run,all)
  verifyComplexEquations(run,all)
  verifySolverInput({all,directCompile,seedCompile,execute})
  console.log("ok ",programs,"numerical images, prime ranks, allocator pressure and root residuals")
}

function verifySolverInput({all,directCompile,seedCompile,execute}) {
  const source=["formula","main"].map(name=>
    readFileSync(new URL("../examples/standard/solve/"+name+".jal",import.meta.url),"utf8"))
  // J0 reads one flat program with every buffer before the first
  // function. Keep declaration order and compare entire images.
  const lines=source.join("\n").split("\n")
  const flat=[...lines.filter(s=>s.startsWith("buffer ")),...lines.filter(s=>!s.startsWith("buffer "))].join("\n")
  const terms="3 1 2 0 1 0 2 -5 0 0\n2 1 1 1 -2 0 0"
  const cases=[
    ["?x +4=2",0,"x = -2\n"],
    [" \t2 = 4+ ?x\r\n",0,"x = -2\n"],
    ["3?rate_2 = ?rate_2 + 1",0,"rate_2 = 0.5\n"],
    ["?x+9007199254740993=9007199254740992",0,"x = -1\n"],
    ["?x=9007199254740993;?x=?x",0,"x = 9007199254740993\n"],
    ["?x=0.3-0.2-0.1",0,"x = 0\n"],
    ["0.1?x+0.2?x=0.3?x",0,"all values\n"],
    ["0.1?x+0.2?x=0.3?x+1e-32",0,"no solution\n"],
    ["?x/3+?x/7=10/21?x",0,"all values\n"],
    ["?x/3=1/7",0,"x = 0.428571428571429\n"],
    ["?x=-.0000001234567890123456789",0,"x = -1.234567890123456789e-7\n"],
    ["?x=(0.123456789012345678900)",0,"x = 0.1234567890123456789\n"],
    ["(?x/2-1/3)^2=0",0,"x = 0.666666666666667\nx = 0.666666666666667\n"],
    ["(.2?x-.3)^2=0",0,"x = 1.5\nx = 1.5\n"],
    ["1.25e-2?x=.25",0,"x = 20\n"],
    ["?x=1.e-25",0,"x = 1e-25\n"],
    ["?x=5/2*2",0,"x = 5\n"],
    ["-?x^2+1=0",0,"x = 1\nx = -1\n"],
    ["(-?x)^2=1",0,"x = -1\nx = 1\n"],
    ["(?x-2)(?x+1)=0",0,"x = 2\nx = -1\n"],
    ["(?x-3)^2/(3-1)=0",0,"x = 3\nx = 3\n"],
    ["?z^2+1=0",0,"z = i\nz = -i\n"],
    ["?z^2+2?z+5=0",0,"z = -1 + 2i\nz = -1 - 2i\n"],
    ["?x=?x",0,"all values\n"],["?t+1=?t",0,"no solution\n"],
    ["?x^500-?x^500+?x=8",0,"x = 8\n"],
    ["?b=?a+1;?a+?b=3",0,"b = 2, a = 1\n"],
    ["?x=1;?x=1",0,"x = 1\n"],
    ["?x=1;?x=2",0,"no solution\n"],
    ["?x+?y=1",0,"x = 1 - ?y\nfree ?y\n"],
    ["3?x-?y=2;6?x-2?y=4",0,"x = (2 + ?y)/3\nfree ?y\n"],
    ["?x-?y+0?z=3;?x-?y+?z=4",0,"x = 3 + ?y, z = 1\nfree ?y\n"],
    ["-?a+?b-2?c=3",0,"a = -3 + ?b - 2?c\nfree ?b, ?c\n"],
    ["0?x+?y=3;?x+2?y=10;?x=4",0,"x = 4, y = 3\n"],
    ["?x+?y=1;?x+?y=2",0,"no solution\n"],
    [".1?x+.3?y=.7;.3?x+.5?y=1.3",0,"x = 1, y = 2\n"],
    ["?x+?y+?z=1;?y+?z=3;?x-?z=2",0,"x = -2, y = 7, z = -4\n"],
    ["?x^2+?y^2=5\r\n?x?y=2\n",0,"x = 2, y = 1\nx = 1, y = 2\nx = -2, y = -1\nx = -1, y = -2\n"],
    ["?x=;",65],["?=4",65],["?1=0",65],["?x=?",65],["?x==3",65],
    ["?x^2",65],["?v^1.5=2",65],["?v^-1=2",65],["?v^2^3=2",65],
    ["?x=.",65],["?x=1e",65],["?x=1..2",65],["?x=2 3",65],["?x=0\0",65],
    ["(?x+1=4",65],["?x)=4",65],["?x=()",65],["?x/0=1",65],["2/?x=1",65],
    ["?x=2;extra",65],["?x=?x+1;?x=",65],["?x^2+?y=1",65],["?x=1;?x=2;?x=",65],
    ["1/(.3-.2-.1)=?x",65],["?x=0/0",65],["?x=1e280000",75],
    ["?x=1e-500",75],["?x=10^310",75],["?x^4097=1",75],["?x=1;?y=10^310",75],
    ["poly 2 1 0 1",0,[2,0,1,0,-1]],
    ["\tpoly\r\n3 -1.25e1 1 0 0\n",0,[1,12.5,0]],
    ["poly 0 1",0,[0]],
    ["auto 2 "+terms,0,[4,4,0,2,0,1,0,1,0,2,0,-2,0,-1,0,-1,0,-2,0]],
    ["auto 2 3 1 2 0 1 0 2 -10 0 0 3 1 1 0 3 0 1 -10 0 0",0,[1,2,0,1,0,3,0]],
    ["auto 2 2 1 2 0 1 0 2 1 1 1 1",0,[1,4,0,0,0,0,0]],
    ["auto 2 3 1 2 0 1 0 2 -2 0 0 2 1 1 1 -1 0 0",0,[2,4,0,1,0,1,0,-1,0,-1,0]],
    ["auto 2 3 1 2 0 1 0 2 -6 0 0 2 1 1 1 5 0 0",0,[4,4,0,2,1,-2,1,-2,1,2,1,-2,-1,2,-1,2,-1,-2,-1]],
    ["auto 2 3 1 2 0 1 0 2 -1 0 0 4 1 2 0 1 0 2 -4 1 0 3 0 0",0,[1,1,0,1,0,0,0]],
    ["auto 2 2 1 2 0 1 0 2 2 1 2 0 -1 0 2",0,[1,1,0,0,0,0,0]],
    ["auto 2 3 1 2 0 1 0 2 -1 0 0 3 1 2 0 -1 0 2 -1 0 0",0,[2,2,0,-1,0,0,0,1,0,0,0]],
    ["auto 2 2 1 2 0 1 0 0 2 1 1 1 -1 0 0",0,[2,2,0,0,1,0,-1,0,-1,0,1]],
    ["auto 2 3 1 1 0 1 0 1 -5 0 0 3 2 1 0 -1 0 1 -1 0 0",0,[1,1,0,2,0,3,0]],
    ["auto 2 2 1 0 2 1 0 0 2 1 2 0 -4 0 0",0,[4,4,0,-2,0,0,1,-2,0,0,-1,2,0,0,1,2,0,0,-1]],
    ["auto 1 3 1 2 -2 1 1 0",0,[1,2,0,1,0]],
    ["auto 2 2 1 1 0 -1 0 2 1 1 0 3",0,[1,3,0,0,0,0,0]],
    ["auto 2 2 1 1 0 -1 0 0 2 1 1 0 -1 0 0",0,[0,1,1]],
    ["auto 0",65],["auto 65",75],["auto 1 1 1 0",65],["auto 1 1 0 2",65],
    ["auto 1 1 1 257",75],["auto 2 1 1 16 0 1 1 0 17",75],
    ["auto 1 1 1 2 extra",65],["auto 2 1 1 1 0 2",65],
    ["system 2 2 1 3 1 "+terms,0,[1,2,1]],
    ["system 2 2 5 3 1 1 3 -3 -1 -1 -3 3 1\n"+terms,0,[4,2,1,1,2,-2,-1,-1,-2]],
    ["system 1 1 2 0 1 2 1 2 1 0",0,[0]],
    ["complex 1 1 1 0.1 1.2 2 1 2 1 0",0,[1,0,1]],
    ["complex 2 2 4 0.1 1.2 0 -1  0 -0.8 0 1  0 1 0 -1  0 0 0 0 "+
      "2 1 2 0 1 0 0  2 1 1 1 -1 0 0",0,[2,0,1,0,-1,0,-1,0,1]],
    ["complex 2 2 1 0.15 1.1 -0.1 -0.9  2 1 3 0 -1 0 1  2 1 1 1 -1 0 0",0,[1,0,1,0,-1]],
    ["complex 1 1 1 0 0  2 1 2 1 0",81],
    ["complex 1 1 1 0 1  2 1 2 1",65],
    ["complex 0 1 1",65],["complex 64 128 257",75],
    ["",65],["unknown",65],["poly 0 0",65],["poly 2 1 0",65],
    ["poly 2 1 0 1 trailing",65],["poly 1 1.0x 2",65],["poly 4097",75],
    ["system 2 2 0",65],["system 2 2 1 0 0 "+terms,81],
    ["system 1 1 1 2 2 1 2 1 0",80],["system 1 1 1 2 0",65],
    ["system 1 1 1 2 4097",75],["system 65 1 1",75],
    ["system 1 129 1",75],["system 1 1 257",75],["p".repeat(1153),75]
  ]
  let runs=0
  for(const target of all)for(const release of [false,true]) {
    const opts={stdlib,release}
    const image=Buffer.from(directCompile(source,target,opts))
    if(seedCompile)assert(image.equals(Buffer.from(seedCompile(flat,target,opts))),target+" input example")
    const run=target==="wasm32"?null:machine(target,image)
    for(const [src,status,expected=[]] of cases) {
      const input=Buffer.from(src)
      const native=run&&run(input,{maxSteps:10000000})
      const [code,out]=native?[native.status,native.stdout]:execute(image,input)
      const label=target+" "+release+" "+src.slice(0,76)
      assert.equal(code,status,label)
      if(typeof expected==="string")assert.equal(out.toString(),expected,label)
      else {
        const values=words(out)
        assert.equal(values.length,expected.length,label)
        for(let i=0;i<values.length;i++)near(values[i],expected[i])
      }
      runs++
    }
  }
  console.log("ok ",runs,"solver inputs, decimal values, multiple starts and failures")
}

function verifyComplexEquations(run,all) {
  // In each term the first entry is its real coefficient. Every
  // remaining entry is one exponent, regardless of the row width.
  const cases=[
    {x:[0.2,1.1,0.1,-0.9],rows:[[[1,3,0],[-1,0,1]],[[1,1,1],[-1,0,0]]],want:[0,1,0,-1]},
    {x:[0,0,0,1,0,-1],rows:[[[1,1,1,1],[-2,0,0,0]],[[1,0,2,0],[1,0,0,0]],
      [[1,0,1,0],[1,0,0,1]]],want:[2,0,0,1,0,-1]},
    {x:[1,1,0,1],rows:[[[1,1,0],[1,0,1],[-3,0,0]]],want:[2,0,1,0]},
    {x:[0.1,-1.1],rows:[1e-270,1,1e160,-1e-80,3,7].map(v=>[[v,2],[v,0]]),want:[0,-1]},
    {x:[0,1],rows:[[[1,0xffffffff],[1,1]]],limit:0,want:[0,1]},
    {x:[1,0],rows:[[[1,1],[-3,0]],[[1,1],[-4,0]]],error:80},
    {x:[0.3,-0.7],rows:[[[1,6],[1,0]]],limit:1,error:80},
    {x:[0,0],rows:[[[1,2],[1,0]]],error:81},
    {x:[1e190,1e190],rows:[[[1,3],[1,0]]],error:75},
    {x:[0,Infinity],rows:[[[1,1]]],error:65}
  ]
  const header=`use Std.Equations as E;
    buffer z[8]:f64;buffer out[8]:f64;buffer w[132]:f64;
    buffer o[7]:u32;buffer c[16]:f64;buffer p[48]:u32;
    report(n,m,terms,limit)? noalloc={
      size=E.workspaceComplex(n,m)?;
      w[0]->123.0;w[size+1]->321.0;
      rc=E.solveComplex(edit z[0..n*2],edit w[1..size+1],o[0..m+1],c[0..terms],p[0..terms*n],1e-12,limit) catch e=>e+1000;
      w[0]!=123.0 or w[size+1]!=321.0=>fail 97;
      print size;print rc;
      each i<n*2 {print bits(z[i]);print bits(z[i],1);}
      0;
    }`
  const program=cases.map(({x,rows,limit=64})=>{
    const terms=rows.flat(),offsets=[0]
    for(const row of rows)offsets.push(offsets.at(-1)+row.length)
    return assign("z",x)+assign("o",offsets,String)+assign("c",terms.map(t=>t[0]))+
      assign("p",terms.flatMap(t=>t.slice(1)),String)+
      `do report(${x.length/2},${rows.length},${terms.length},${limit})?;`
  }).join("\n")
  run(header+"main noalloc={"+program+"0;}",w=>{
    for(const {x,rows,want,error,limit=64} of cases) {
      assert.equal(w.shift(),5*x.length+2*rows.length*(x.length+2))
      const code=w.shift(),v=x.map(()=>number(w.shift(),w.shift()))
      if(error){assert.equal(code,1000+error);assert.deepEqual(v,x)}
      else {assert(code<=limit);v.forEach((x,i)=>near(x,want[i]))}
    }
    assert.equal(w.length,0)
  },all)
  run(header+`main noalloc={
      print E.workspaceComplex(0,1) catch e=>e;
      print E.workspaceComplex(1,0xffffffff) catch e=>e;
      o[1]->2;c[0]->1.0;c[1]->1.0;p[0]->2;
      print E.solveComplex(edit z[0..1],edit w,o[0..2],c[0..2],p[0..2],1e-12,30) catch e=>e;
      print E.solveComplex(edit z[0..2],edit w[0..17],o[0..2],c[0..2],p[0..2],1e-12,30) catch e=>e;
      print E.solveComplex(edit z[0..2],edit w,o[0..2],c[0..2],p[0..1],1e-12,30) catch e=>e;
      print E.solveManyComplex(edit out,edit w,z[0..3],1,o[0..2],c[0..2],p[0..2],1e-12,1e-9,30) catch e=>e;
      print E.solveManyComplex(edit out[0..3],edit w,z,1,o[0..2],c[0..2],p[0..2],1e-12,1e-9,30) catch e=>e;
      print E.solveManyComplex(edit out,edit w,z,0xffffffff,o[0..2],c[0..2],p[0..2],1e-12,1e-9,30) catch e=>e;
      z[1]->1.0;z[3]->0.0-1.0;z[5]->1.05;
      n=E.solveManyComplex(edit out,edit w,z,1,o[0..2],c[0..2],p[0..2],1e-12,1e-9,30)?;
      print n;each i<n*2 {print bits(out[i]);print bits(out[i],1);}
      0;
    }`,w=>{
      assert.deepEqual(w.splice(0,9),[65,75,65,75,65,65,75,75,2])
      assert.deepEqual([0,1,2,3].map(()=>number(w.shift(),w.shift())),[0,1,0,-1])
    },all)
}

function verifyPrimes(run,all) {
  const small=`use Std.Primes as P;
    main={print P.count(3);print P.count(0);print P.count(62);
          print P.between(3,11);print P.between(11,3);print P.count(997);0;}`
  run(small,w=>assert.deepEqual(w,[2,0,18,4,0,168]),all)
  // Eratosthenes with one byte per integer is independent of all the
  // rank, wheel and partial-sieve formulas used by the library.
  const max=0xffffffff,limit=9100000,flags=new Uint8Array(limit+1),primes=[]
  for(let i=2;i*i<=limit;i++)if(!flags[i])
    for(let j=i*i;j<=limit;j+=i)flags[j]=1
  const points=new Set([0,1,2,3,4,5,7,9,11,13,17,49,121,100003,limit])
  // Each wheel must restore the prime when its first multiplier is
  // one. Cover the ends of all three periods and both tile cutoffs.
  const wheelStops=[1023,8191,65535,524223,524287,4194239,4194303,9100000]
  const wheelPoints=[13,17,19,23,29,31,89,97,199,211,2047,2053]
  for(const p of [13,29,31,89,97,199,211,2053])
    for(const k of [30,210,2310,p])
      for(const delta of [-1,0,1])wheelPoints.push(p*k+delta)
  for(const n of [...wheelStops,...wheelPoints])points.add(n)
  // Exercise both sides of scratch-page reuse, a partial segment,
  // and the switch from short sieving to rolling progressions.
  const limits=[524287,524288,2097152,8388543,8388544,8388608]
  for(const n of limits){points.add(n);points.add(n|63)}
  for(let n=524288;n<limit;n+=524288)
    for(const d of [-2,-1,0,1,2])points.add(n+d)
  for(const n of [32,64,1024,8192,30030,65536,262144,1048576,2654208,8000000])
    for(let j=-3;j<=3;j++)points.add(n+j)
  for(let i=1;i<=128;i++)points.add((Math.imul(i,2654435761)>>>0) % limit)
  const mixedKeys=Array.from({length:811},(_,i)=>
    i===0?0:i===1?1:i===66?2:i===137?64:i===138?65:i===399?4095:65+(i*3373)%4030)
  for(const n of mixedKeys)points.add(n)
  const collisions=[4194304,8388608,4194304].flatMap(start=>
    Array.from({length:22},(_,i)=>start+((i*65483)&131071)))
  for(const n of collisions)points.add(n)
  const pi=new Map([[0,0],[1,0]])
  let total=0
  for(let n=2;n<=limit;n++) {
    if(!flags[n]){total++;if(n<=65535)primes.push(n)}
    if(points.has(n))pi.set(n,total)
  }
  const wheelChecks=wheelStops.flatMap(n=>[n,...wheelPoints.filter(x=>x<=n)])
  const wheels=Buffer.alloc(4*wheelChecks.length)
  wheelChecks.forEach((n,i)=>wheels.writeUInt32LE(n,4*i))
  run(`use Std.Primes as P;buffer q[4];
    main noalloc={
      ${wheelStops.map(n=>`
        do P.prepare(${n})?;
        each j<${1+wheelPoints.filter(v=>v<=n).length} {
          len=read into q[0..4];len!=4=>65;
          print P.count(q[0:le32]);
        }`).join("")}
      0;}`,w=>assert.deepEqual(w,wheelChecks.map(x=>pi.get(x))),["wasm32"],wheels,[false,true])
  const size=2*(Math.floor(limit/64)+1)
  const order=[...points,0,3,64,limit]
  const packedPoints=Buffer.alloc(4*order.length)
  order.forEach((n,i)=>packedPoints.writeUInt32LE(n,i*4))
  run(`use Std.Primes as P;
    buffer d[${size+4}]:u32;buffer input[${order.length}]:u32;
    buffer out[${order.length}]:u32;buffer word[4];
    main noalloc={
      d[1]->719;d[${size+2}]->973;
      print P.indexWords(0);print P.indexWords(63);print P.indexWords(64);
      print P.indexWords(0xffffffff);
      // Prime the large partial sieve and the page in cache slot zero.
      print P.count(${max});print P.count(33554432);print P.count(33554433);
      print P.buildIndex(edit d[2..${size+2}],${limit})?;
      print P.count(33600000);print P.count(100000000);
      print d[1];print d[${size+2}];
      each i<input.size {
        n=read into word[0..4];n!=4=>65;
        input[i]->word[0:le32];
      }
      print P.countManyIndexed(edit out,d[2..${size+2}],input)?;
      each i,x in input {
        print out[i];print P.countIndexed(d[2..${size+2}],x)?;
      }
      print P.count(${max});print P.between(3,100003);
      print P.countIndexed(d[2..${size+2}],${limit})?;
      ${limits.map(n=>`
        print P.buildIndex(edit d[2..${size+2}],${n})?;
        print P.countIndexed(d[2..${size+2}],${n})?;
        print P.countIndexed(d[2..${size+2}],${n|63})?;
        print P.countIndexed(d[2..${size+2}],${(n|63)+1}) catch e=>e;
      `).join("")}
      print d[1];print d[${size+2}];
      0;
    }`,w=>assert.deepEqual(w,[2,2,4,134217728,203280221,2063689,2063689,
        limit|63,2066324,5761455,719,973,order.length,
        ...order.flatMap(n=>[pi.get(n),pi.get(n)]),203280221,pi.get(100003)-1,pi.get(limit),
        ...limits.flatMap(n=>[n|63,pi.get(n),pi.get(n|63),75]),719,973]),
    ["wasm32"],packedPoints,[false,true])
  run(`use Std.Primes as P;
    buffer d[6]:u32;buffer input[2]:u32;buffer out[2]:u32;
    main noalloc={
      d[0]->7;out[0]->123;input[1]->192;
      print P.countIndexed(d,0) catch e=>e;
      print P.buildIndex(edit d,192) catch e=>e;
      print d[0];
      print P.buildIndex(edit d,128)?;
      print P.countIndexed(d,191)?;
      print P.countIndexed(d[0..4],1) catch e=>e;
      print P.countIndexed(d,192) catch e=>e;
      print P.countManyIndexed(edit out,d,input) catch e=>e;
      print out[0];
      print P.countManyIndexed(edit out[0..1],d,input) catch e=>e;
      print P.countManyIndexed(edit out,d,input[0..0])?;
      print P.buildIndex(edit d,0)?;
      print P.countIndexed(d,2)?;print P.countIndexed(d,63)?;
      print P.countIndexed(d,64) catch e=>e;
      0;
    }`,w=>assert.deepEqual(w,[65,75,7,191,43,75,75,75,123,75,0,63,1,18,75]),all)
  // Short directories can still service a long stream. A low key can
  // occur within the first group, at a restart, or after a full group.
  const query=Buffer.alloc(4*mixedKeys.length)
  mixedKeys.forEach((v,i)=>query.writeUInt32LE(v,4*i))
  run(`use Std.Primes as P;
    buffer pad[3];buffer d[135]:u32;buffer a[815]:u32;buffer result[818]:u32;buffer w[4];
    main noalloc={
      each i<811 {n=read into w[0..4];n!=4=>99;a[i+1]->w[0:le32];}
      print P.buildIndex(edit d[2..130],4095)?;
      result[2]->888;result[814]->999;
      print P.countManyIndexed(edit result[3..814],d[2..130],a[1..812])?;
      each i in 2..815 {print result[i];}
      a[811]->4096;result[3]->1234;
      print P.countManyIndexed(edit result[3..814],d[2..130],a[1..812]) catch e=>e;
      print result[3];0;
    }`,w=>assert.deepEqual(w,[4095,811,888,...mixedKeys.map(k=>pi.get(k)),999,75,1234]),all,query)
  // Count backwards from pi(2^32) with a separate segmented oracle.
  const first=max-524288,marks=new Uint8Array(max-first+1)
  for(const p of primes)for(let n=Math.ceil(first/p)*p;n<=max;n+=p)marks[n-first]=1
  const dense=Array.from({length:64},(_,i)=>max-((i*8129)&524287))
  const extra=new Set(dense)
  total=203280221
  for(let n=max;n>=first;n--) {
    if(extra.has(n)||n%4591===0||n<=first+2||n>=max-9||n===max-65535||
       (n&131071)<3||(n&131071)>=131069)pi.set(n,total)
    if(!marks[n-first])total--
  }
  const checks=[...pi,...[[10000000,664579],[100000000,5761455],[1000000000,50847534],
    [2147483647,105097565],[2147483648,105097565],[max,203280221]]]
  const input=Buffer.alloc(4*checks.length)
  checks.forEach(([n],i)=>input.writeUInt32LE(n,4*i))
  run(`use Std.Primes as P;buffer q[4];
    main [i=0]={
      i==${checks.length}=>0;
      count=read into q[0..4];count!=4=>65;
      print P.count(q[0:le32]);next i+1;
    }`,w=>assert.deepEqual(w,checks.map(x=>x[1])),["wasm32"],input,[false,true])
  // Force a scratch sieve between consecutive hits in one cached page.
  // Test both even page starts and odd page ends at the u32 ceiling.
  const page=max-131071
  run(`use Std.Primes as P;buffer a[4]:u32;buffer b[4]:u32;
    main={
      print P.count(${page});
      print P.count(${max});
      print P.between(3,100003);
      print P.count(${max-65535});
      ${assign("a",[page,max,max-1,page],String)}
      print P.countMany(edit b,a)?;
      each x in b { print x; }
      // A hit followed by a miss must recompute the entire output.
      a[2]->0;a[3]->2;
      print P.countMany(edit b,a)?;
      each x in b { print x; }
      ${assign("a",[first+2,first+1,first+1,first+2],String)}
      print P.countMany(edit b,a)?;
      print P.count(${max-9});
      print P.count(${page-1});
      print P.count(${page-2});
      print P.count(${page+1});
      print P.count(${max-2});
      0;
    }`,w=>assert.deepEqual(w,[pi.get(page),pi.get(max),pi.get(100003)-1,
      pi.get(max-65535),4,pi.get(page),pi.get(max),pi.get(max-1),pi.get(page),
      4,pi.get(page),pi.get(max),0,1,4,pi.get(max-9),pi.get(page-1),pi.get(page-2),
      pi.get(page+1),pi.get(max-2)]))
  // Two aligned ranges map to the same slot. Alternate them, then
  // seed four whole pages from a batch ending at UINT32_MAX.
  const packed=Buffer.alloc(4*collisions.length)
  collisions.forEach((n,i)=>packed.writeUInt32LE(n,i*4))
  run(`use Std.Primes as P;buffer q[4];buffer a[64]:u32;buffer b[64]:u32;
    main={
      each i<${collisions.length} {
        len=read into q[0..4];len!=4=>65;print P.count(q[0:le32]);
      }
      ${assign("a",dense,String)}
      each i<2 {
        print P.countMany(edit b,a)?;
        each r in b {print r;}
        print P.between(${page},${max});
        print P.between(3,100003);
        print P.count(${first+1});print P.count(${max-1});
      }
      0;}`,w=>assert.deepEqual(w,[...collisions.map(n=>pi.get(n)),
        ...Array.from({length:2},()=>[64,...dense.map(n=>pi.get(n)),pi.get(max)-pi.get(page-1),
          pi.get(100003)-1,pi.get(first+1),pi.get(max-1)]).flat()]),["wasm32"],packed,[false,true])
  const groups=[[max,max-1,first+1,max-65535,max,max-9],[65536,0,2,1,8192,64],
    [0,1,0,1,2,2],[2,2,2,2,2,2],[0,65536,max,1,0,max-1]]
  const b=groups.map(g=>assign("a",g,String)+`
      print P.countMany(edit b,a)?;
      each j<6 {print b[j];}`).join("\n")
  run(`use Std.Primes as P;buffer a[6]:u32;buffer b[6]:u32;
    main={${b}
      print P.between(${first+1},${max});
      print P.between(2,2);print P.between(4,4);print P.between(1,97);
      print P.countMany(edit b[0..5],a) catch e=>e;
      print P.countMany(edit b,a[0..0])?;
      print P.prepare(16777216) catch e=>e;
      print P.prepare(16777215)?;
      print P.count(8000000);print P.count(4294967295);
      0;}`,w=>assert.deepEqual(w,[...groups.flatMap(g=>[6,...g.map(x=>pi.get(x))]),
        pi.get(max)-pi.get(first),1,0,25,75,0,75,16777215,539777,203280221]))
}

function verifyArena(run,all) {
  const scratch=`use Std.Memory as M;
    buffer pool[145]:u32;
    exercise()? noalloc={
      do M.failAfter(0);
      each i<pool.size {pool[i]->0xffffffff;}
      print M.arenaMark(pool[2..142]) catch e=>e;
      do M.arenaReset(edit pool[2..142])?;
      a=M.arenaTake(edit pool[2..142],7)?;
      pool[2+a]->42;
      saved=M.arenaMark(pool[2..142])?;
      print saved;
      b=M.arenaTake(edit pool[2..142],132)?;
      print b;
      each i<132 {pool[2+b+i]->255;}
      print M.arenaTake(edit pool[2..142],1) catch e=>e;
      print M.arenaRewind(edit pool[2..142],140) catch e=>e;
      print M.arenaRewind(edit pool[2..142],saved)?;
      c=M.arenaTake(edit pool[2..142],132)?;
      each i<132 {pool[2+c+i]!=0=>fail 99;}
      print pool[1];print pool[2+a];print pool[142];
      print M.arenaTake(edit pool[2..142],0)?;
      print M.arenaTake(edit pool[0..0],0) catch e=>e;
      print M.arenaStart(edit pool[2..142],140) catch e=>e;
      print M.arenaMark(pool[2..142])?;print pool[2+a];
      print M.arenaStart(edit pool[2..142],139)?;
      each i in 3..142 {pool[i]!=0=>fail 99;}
      print pool[1];print pool[142];
      print M.arenaStart(edit pool[2..142],0)?;
      print M.arenaTake(edit pool[2..142],9)?;
      print M.arenaStart(edit pool[2..142],3)?;
      print M.arenaTake(edit pool[2..142],2)?;
      print M.arenaStart(edit pool[0..0],0) catch e=>e;
      print M.arenaReset(edit pool[2..142])?;
      print M.allocations();
      do M.allowAllocations();
      0;
    }
    main=exercise()?;`
  run(scratch,w=>assert.deepEqual(w,[75,7,8,77,75,7,0xffffffff,42,0xffffffff,140,75,
    77,139,42,1,0xffffffff,0xffffffff,1,1,1,4,75,0,0]),all)
  // Reuse the first descriptor across success, injected failure, a
  // failing read with automatic release, growth and an empty block.
  run(`use Std.Memory as M;
    visit(n,index)?={
      a=M.allocate(n)?;
      each i<n {M.get(a,i)?!=0=>fail 99;do M.put(a,i,11+i)?;}
      100*%M.liveBlocks()+%M.get(a,index)?;
    }
    resize()?={
      a=M.allocate(5)?;
      do M.put(a,4,37)?;
      view=M.slice(a,4,1)?;
      do M.failAfter(0);
      print M.grow(a,51) catch e=>e;
      do M.allowAllocations();
      print M.at(view,0)?;
      do M.grow(a,51)?;
      print M.at(view,0) catch e=>e;
      M.get(a,4)?+%M.get(a,50)?;
    }
    main={
      print visit(97,96)?;
      print visit(37,37) catch e=>e;
      print visit(0,0) catch e=>e;
      print visit(256839,0) catch e=>e;
      print M.liveBlocks();
      do M.failAfter(1);
      print visit(0xffffffff,0) catch e=>e;
      print visit(65,8)?;
      print visit(1,0) catch e=>e;
      do M.allowAllocations();
      print resize()?;
      print visit(100,99)?;
      print M.allocations();print M.releases();print M.liveBlocks();0;}`,
    w=>assert.deepEqual(w,[207,75,75,77,0,77,119,77,77,37,78,37,210,7,7,0]),all,
    Buffer.alloc(0),[false,true])
  // Shrink and grow a sole owner, including repeated stores, the last
  // free entry of its write log, a failed allocation and a raw text span.
  const owners=`use Std.Memory as M;
    use Std.Text as T;
    buffer src[1051];
    reuse(n,writes)?={
      a=M.allocate(n)?;
      each j<n {M.get(a,j)?!=0=>fail 90;}
      each j<writes {
        i={j==0=>n-1;j==1=>0;(j*137)%n;};
        do M.put(a,i,j+1)?;
        M.get(a,i)?!=j+1=>fail 91;
      }
      M.put(a,n,1) catch e=>e;
    }
    copied()?={
      a=M.allocate(1024)?;
      do M.put(a,1023,43)?;
      v=M.slice(a,1023,1)?;
      do M.failAfter(0);
      print M.grow(a,2048) catch e=>e;
      do M.allowAllocations();
      b=M.clone(a)?;
      snap=M.freeze(a)?;
      do M.put(b,1023,42)?;
      do M.grow(a,1051)?;
      print M.at(v,0) catch e=>e;
      do M.put(a,1023,44)?;
      M.readAt(snap,1023)?+M.get(b,1023)?+M.get(a,1023)?+M.get(a,1050)?;
    }
    textCopy()?={
      each j<src.size {src[j]->97;}
      src[1050]->98;
      s=T.replace(src,"b","c")?;
      M.readAt(s,0)?+M.readAt(s,1050)?;
    }`
  run(owners+`
    main={
      print reuse(1152,3)?;
      do M.failAfter(0);
      print reuse(1024,1) catch e=>e;
      do M.allowAllocations();
      print reuse(1024,0)?;
      print reuse(1152,63)?;
      print reuse(1088,64)?;
      print reuse(1024,65)?;
      print reuse(1152,4)?;
      print reuse(1023,2)?;
      print reuse(1024,2)?;
      print textCopy()?;
      print reuse(1051,4)?;
      print copied()?;
      print reuse(1051,0)?;
      print M.liveBlocks();print M.allocations();print M.releases();0;}`,
    w=>assert.deepEqual(w,[75,77,75,75,75,75,75,75,75,196,75,77,78,129,75,0,15,15]),all,
    Buffer.alloc(0),[false,true])
  run(owners+`
    main={
      print reuse(256774,1)?;
      print reuse(256839,5) catch e=>e;
      print reuse(1024,63)?;
      print reuse(256774,64)?;
      print reuse(256775,65)?;
      print reuse(256838,17)?;
      print reuse(256774,63)?;
      print reuse(256838,0)?;
      print M.liveBlocks();print M.allocations();print M.releases();0;}`,
    w=>assert.deepEqual(w,[75,77,75,75,75,75,75,75,0,7,7]),["wasm32"],Buffer.alloc(0),[false,true])
  run(owners+`
    writeRange(n,lo,hi,x)?={
      a=M.allocate(n)?;
      each j in lo..hi {do M.put(a,j,x^(j*%4591))?;}
      each j<n {
        word={j>=lo and j<hi=>x^(j*%4591);0;};
        M.get(a,j)?!=word=>fail 93;
      }
      M.get(a,hi-1)?;
    }
    fillOwner(n,value)?={
      a=M.allocate(n)?;
      each j<n {do M.put(a,j,value)?;}
      each j<n {M.get(a,j)?!=value=>fail 94;}
      M.get(a,n-1)?;
    }
    main={
      print writeRange(1039,3,1037,0xc8376bd5)?;
      print reuse(1051,1)?;
      print writeRange(115,6,100,17)?;
      print writeRange(1024,2,1025,18) catch e=>e;
      print reuse(1051,1)?;
      print fillOwner(1024,65537)?;
      print reuse(1024,0)?;
      print M.liveBlocks();print M.allocations();print M.releases();0;}`,
    w=>assert.deepEqual(w,[(0xc8376bd5^(1036*4591))>>>0,75,17^(99*4591),75,75,65537,75,0,7,7]),
    all,Buffer.alloc(0),[false,true])
  run(`use Std.Memory as M;
deep(n)?={
    a=M.allocate(1)?;
    do M.put(a,0,n)?;
    n==1=>M.liveBlocks();
    k=deep(n-1)?;
    M.get(a,0)?!=n=>fail 99;
    k;
}
reuse(n)?={
    a=M.allocate(n)?;
    each i<n { M.get(a,i)?!=0=>fail 99; do M.put(a,i,i+1)?; }
    n;
}
holes()?={
    a=M.allocate(4096)?;
    b=M.allocate(4096)?;
    c=M.allocate(4096)?;
    do M.put(a,0,42)?;
    do M.put(b,0,43)?;
    do M.put(c,0,44)?;
    do M.grow(a,5000)?;
    do M.grow(b,5000)?;
    hold=M.allocate(230000)?;
    // End now has only 4538 words available. Reuse two adjacent holes.
    r=reuse(7000)?;
    M.get(c,0)?!=44 or M.get(b,0)?!=43 or M.get(a,0)?!=42=>fail 98;
    r;
}
main={ print deep(1025) catch e=>e;print M.liveBlocks(); print deep(1024) catch e=>e;print M.liveBlocks();print holes() catch e=>e;
       print M.liveBlocks();print reuse(256838) catch e=>e; print reuse(256839) catch e=>e; print M.liveBlocks(); 0;}`,w=>assert.deepEqual(w,[77,0,1024,0,7000,0,256838,77,0]))
}

function verifyInitializers({all,directCompile,seedCompile,execute}) {
  // Keep the original package format and byte positions while hiding the
  // optional contract. An unrecognized package must keep eager zeroing.
  const modules=unpack(stdlib).map(b=>Buffer.from(b))
  const memory=modules.find(b=>b.includes("_ini(size)?"))
  assert(memory)
  memory.write("_alt",memory.indexOf("_ini(size)?"))
  const compatible=packStandard(modules).bytes
  const prefix=`use Std.Memory as M;
    display(a:u64,b:i128)={print a;print b;0;}
    poison(n)?={
      a=M.allocate(n)?;
      do M.put(a,0,17)?;
      each j<n {do M.put(a,j,0xdeadbeef)?;}
      0;
    }`
  const complete=prefix+`
    fill(n,x)?={
      a=M.allocate(n)?;
      each j<n {do M.put(a,j,x^(j*%4591))?;}
      each j<n {M.get(a,j)?!=(x^(j*%4591))=>fail 92;}
      M.length(a);
    }
    constant()?={
      a=M.allocate(113)?;
      each i<113 {do M.put(a,i,317)?;}
      M.get(a,112)?;
    }
    main={
      do display(4294967297,-12345);
      do poison(1095)?;
      print fill(1095,0xc8376bd5)?;
      print fill(0,0)?;
      do M.failAfter(1);
      print fill(258,23)?;
      print fill(2048,41) catch e=>e;
      do M.allowAllocations();
      print constant()?;
      print M.allocations();print M.releases();print M.liveBlocks();0;
    }`
  const partial=prefix+`
    shortened(n,m)?={
      a=M.allocate(n)?;
      each j<m {do M.put(a,j,j^7)?;}
      M.get(a,n-1)?;
    }
    shifted(n)?={
      a=M.allocate(n)?;
      each j in 1..n {do M.put(a,j,j)?;}
      M.get(a,0)?;
    }
    observed(n)?={
      a=M.allocate(n)?;
      each j<n {do M.put(a,j,M.get(a,j)?+%5)?;}
      M.get(a,0)?;
    }
    checked(n,k)?={
      a=M.allocate(n)?;
      each j<n {do M.put(a,j,k+j)?;}
      M.get(a,n-1)?;
    }
    other(j,k,x)?={
      a=M.allocate(8)?;
      b=M.allocate(8)?;
      do M.put(a,j,x)?;
      print M.get(a,k)?;
      do M.put(a,j,x)?;
      print M.get(b,j)?;
      do M.put(a,j,x)?;
      do M.put(a,j,x+%1)?;
      M.get(a,j)?;
    }
    main={
      do poison(1071)?;print shortened(1071,1011)?;
      do poison(200)?;print shifted(200)?;
      do poison(1071)?;print observed(1071)?;
      do poison(256)?;print checked(256,3)?;
      print checked(256,0xfffffffe) catch e=>e;
      print shortened(1024,1025) catch e=>e;
      print other(1,2,550)?;
      print other(2,8,65537) catch e=>e;
      print M.allocations();print M.releases();print M.liveBlocks();0;
    }`
  const readBack=prefix+`
    readWord(n,j,x)?={
      a=M.allocate(n)?;
      do M.put(a,j,x)?;
      answer=M.get(a,j)?;
      answer;
    }
    main={
      print readWord(1024,1023,0xffffffff)?;
      print readWord(8,8,15) catch e=>e;
      print readWord(3,0,705)?;
      print M.allocations();print M.releases();print M.liveBlocks();0;
    }`
  let checks=0
  for(const [source,expected] of [[complete,[4294967297,-12345,1095,0,258,77,317,5,5,0]],
    [partial,[0,0,5,258,75,75,0,0,551,75,14,14,0]],
    [readBack,[0xffffffff,75,705,3,3,0]]]) {
    for(const target of all) {
      const images=[]
      for(const lib of [stdlib,compatible]) {
        const opts={release:true,stdlib:lib}
        const image=Buffer.from(directCompile(source,target,opts))
        if(seedCompile)assert(image.equals(Buffer.from(seedCompile(source,target,opts))),target+" owner seed")
        const native=target!=="wasm32"&&machine(target,image)(Buffer.alloc(0))
        const [status,out]=native?[native.status,native.stdout]:execute(image,"")
        assert.equal(status,0,target)
        assert.deepEqual(words(out),expected,target)
        images.push(image)
        checks++
      }
      assert.equal(images[0].equals(images[1]),source===partial||target==="wasm32",
        target+" optional total initialization")
    }
  }
  console.log("ok ",checks,"total initialization, read after write, interruptions and fallback packages")
}

function verifyEquations(run,all) {
  // Each term is [coefficient, x degree, y degree, ...].
  const circle=[[1,2,0],[1,0,2],[-5,0,0]],line=[[1,1,0],[-1,0,1]]
  const coupled=[
    [[1,2,0,0],[1,0,1,1],[-7,0,0,0]],
    [[1,0,3,0],[1,1,0,1],[-11,0,0,0]],
    [[1,0,0,2],[1,1,1,0],[-11,0,0,0]]
  ]
  const systems=[
    {x:[2,1],rows:[circle,line],want:[Math.sqrt(2.5),Math.sqrt(2.5)]},
    {x:[2,0],rows:[circle],want:[Math.sqrt(5),0]},
    {x:[0,0],rows:[[[1,1,0],[1,0,1],[-4,0,0]]],want:[2,2]},
    {x:[0,1],rows:[[[1,1,1],[-6,0,0]],[[1,0,1],[-2,0,0]]],want:[3,2]},
    {x:[0.9,1.9,2.9],rows:coupled,want:[1,2,3]},
    {x:[1.1,2.1,3.1],rows:[...coupled,[[1,1,0,0],[1,0,1,0],[1,0,0,1],[-6,0,0,0]]],want:[1,2,3]},
    {x:[0.5,1,1,1],rows:[[[1,2,0,0,0],[1,0,2,0,0],[-5,0,0,0,0]],
      [[1,0,0,3,0],[1,0,0,0,3],[-16,0,0,0,0]]],want:[1,2,2,2]},
    {x:[1,1],rows:[[[1,3,0],[-8,0,0]],[[1,0,4],[-81,0,0]]],want:[2,3]},
    {x:[1,-1],rows:[[[1,0,1],[1,0,0]],[[1,1,0],[-1,0,0]]],want:[1,-1],limit:0},
    {x:[0,0],rows:[[[1,0,1],[-3,0,0]],[[1,1,0],[-2,0,0]],[[1,1,0],[1,0,1],[-5,0,0]]],want:[2,3]},
    {x:[0,0,0],rows:[[[1,1,0,0],[1,0,1,0],[-3,0,0,0]],[[1,0,1,0],[1,0,0,1],[-3,0,0,0]]],want:[1,2,1]},
    {x:[0,0,0],rows:[[[1,1,0,0],[-1,0,0,0]],[[1,1,0,0],[1e-9,0,1,0],[-1.000000002,0,0,0]]],want:[1,2,0],t:1e-6},
    {x:[1,1],rows:[[[1e250,2,0],[-4e250,0,0]],[[1e-290,0,1],[-5e-290,0,0]]],want:[2,5]},
    {x:[0.1],rows:[[[1,4],[-1,0]]],want:[1]},
    {x:[0,0],rows:[circle,line],error:81},
    {x:[2,1],rows:[circle,line],limit:1,error:80},
    {x:[2],rows:[[[1,1],[-3,0]],[[1,1],[-4,0]]],error:80},
    {x:[3],rows:[[[0,2]]],error:65},
    {x:[Infinity],rows:[[[1,2]]],error:65},
    {x:[NaN],rows:[[[1,2]]],error:65},
    {x:[3],rows:[[[Infinity,2]]],error:65},
    {x:[3],rows:[[[1,2]]],tolerance:0,error:65},
    {x:[1e250],rows:[[[1,2]]],error:75},
  ]
  const header=`use Std.Equations as E;
    buffer x[4]:f64;buffer w[128]:f64;buffer offsets[6]:u32;
    buffer c[16]:f64;buffer p[64]:u32;
    report(n,m,terms,tol:f64,limit)={
      status=E.solve(edit x[0..n],edit w,offsets[0..m+1],c[0..terms],p[0..terms*n],tol,limit) catch e=>e+1000;
      print status;
      each i<n {print bits(x[i]);print bits(x[i],1);}
      0;
    }`
  const init=({x,rows})=>{
    const terms=rows.flat(),offsets=[0]
    for(const row of rows)offsets.push(offsets.at(-1)+row.length)
    return assign("x",x)+assign("offsets",offsets,String)+assign("c",terms.map(t=>t[0]))+
      assign("p",terms.flatMap(t=>t.slice(1)),String)
  }
  for(const [cases,targets] of [[systems.slice(0,5),all],[systems.slice(5),["wasm32"]]]) {
    const body=cases.map(s=>init(s)+`do report(${s.x.length},${s.rows.length},${s.rows.flat().length},${literal(s.tolerance??1e-12)},${s.limit??64});`).join("\n")
    run(header+"main={"+body+"0;}",w=>{
      for(const s of cases) {
        const status=w.shift(),actual=s.x.map(()=>number(w.shift(),w.shift()))
        if(s.error) {
          assert.equal(status,1000+s.error,JSON.stringify(s))
          assert.deepEqual(actual,s.x,"failed solve changed x")
        } else {
          assert(status<1000&&status<=(s.limit??64),JSON.stringify({s,status,actual}))
          s.want.forEach((v,i)=>near(actual[i],v,s.t))
          for(const row of s.rows){
            const scale=Math.max(...row.map(t=>Math.abs(t[0])))
            near(row.reduce((v,[a,...p])=>v+p.reduce((t,e,i)=>t*actual[i]**e,a/scale),0),0,1e-11)
          }
        }
      }
      assert.equal(w.length,0)
    },targets)
  }
  const call="E.solve(edit x[0..2],edit w,offsets[0..3],c[0..5],p[0..10],1e-12,60)"
  const errors=["w[0..3]","p[0..9]","offsets[0..1]","c[0..4]"].map((s,i)=>
    "print "+call.replace(["edit w","p[0..10]","offsets[0..3]","c[0..5]"][i],(i===0?"edit ":"")+s)+" catch e=>e;").join("")
  run(header+`main={
    ${init(systems[0])}
    print E.workspace(0,2) catch e=>e;print E.workspace(4294967295,2) catch e=>e;
    ${errors}
    offsets[1]->0;print ${call} catch e=>e;
    offsets[1]->7;print ${call} catch e=>e;
    offsets[1]->3;offsets[0]->1;print ${call} catch e=>e;
    0;}`,w=>assert.deepEqual(w,[65,75,75,65,65,65,65,65,65]))
  const many=`use Std.Equations as E;
    buffer starts[12]:f64;buffer roots[12]:f64;buffer w[32]:f64;
    buffer o[3]:u32;buffer c[4]:f64;buffer p[8]:u32;
    main={
      ${assign("starts",[1,1,1,-1,-1,1,-1,-1,2,2,0,0])}
      ${assign("o",[0,2,4],String)}${assign("p",[2,0,0,0,0,2,0,0],String)}${assign("c",[1,-4,1,-9])}
      print E.solveMany(edit roots,edit w,starts,2,o,c,p,1e-12,1e-9,60)?;
      each i<8 {print bits(roots[i]);print bits(roots[i],1);}
      print E.solveMany(edit roots[0..6],edit w,starts,2,o,c,p,1e-12,1e-9,60) catch e=>e;
      print E.solveMany(edit roots,edit w,starts,2,o,c,p,1e-12,-1.0,60) catch e=>e;
      0;
    }`
  run(many,w=>{
    assert.equal(w.shift(),4)
    for(const x of [2,3,2,-3,-2,3,-2,-3])near(number(w.shift(),w.shift()),x)
    assert.deepEqual(w,[75,65])
  })
  // A failed start, two convergent starts and a duplicate share one
  // column directory. The row permutation forces swaps at every step.
  run(`use Std.Equations as E;
    buffer starts[24]:f64;buffer roots[24]:f64;buffer w[79]:f64;
    buffer o[7]:u32;buffer c[12]:f64;buffer p[72]:u32;
    main={
      each i<6 {
        o[i]->2*i;c[2*i]->1.0;c[2*i+1]-> -4.0;p[12*i+((i+1)%6)]->2;
        starts[i+6]->0.0078125;starts[i+12]-> -1.0;starts[i+18]->3.0;
      }
      o[6]->12;w[78]->37.0;
      print E.solveMany(edit roots,edit w[0..78],starts,6,o,c,p,1e-12,1e-9,64)?;
      each i<12 {print bits(roots[i]);print bits(roots[i],1);}
      w[78]!=37.0=>99;
      0;
    }`,w=>{
      assert.equal(w.shift(),2)
      for(let i=0;i<12;i++)near(number(w.shift(),w.shift()),i<6?2:-2)
      assert.equal(w.length,0)
    },all)
  // Every equation depends on all six variables but each monomial
  // has just one factor. The last constant gives an odd column count.
  // Exercise the minimum, one short of the optional table and the full
  // table. No scratch word past the supplied end may be touched.
  run(`use Std.Equations as E;
    buffer x[6]:f64;buffer w[92]:f64;
    buffer o[7]:u32;buffer c[49]:f64;buffer p[294]:u32;
    test(n)?={
      each i<6 {x[i]->1.125;}
      w[n]->42.0;
      a=E.solve(edit x,edit w[0..n],o,c,p,1e-12,32)?;
      w[n]!=42.0=>fail 91;
      each i<6 {f64.abs(x[i]-1.0)>1e-11=>fail 92;print bits(x[i]);print bits(x[i],1);}
      a;
    }
    main={
      each i<6 {
        k=i*8;o[i]->k;
        c[k]->1.0;p[k*6+i]->2;
        each j<6 {c[k+j+1]->0.125;p[(k+j+1)*6+j]->1;}
        c[k+7]-> -1.75;
      }
      o[6]->49;
      print E.workspaceForTerms(6,6,5) catch e=>e;
      print E.workspaceForTerms(6,6,0xffffffff) catch e=>e;
      print E.workspaceForTerms(2,2,99)?;
      print E.workspaceForTerms(6,6,24)?;
      print E.workspaceForTerms(6,6,48)?;
      size=E.workspaceForTerms(6,6,49)?;print size;
      print test(E.workspace(6,6)?)?;
      print test(size-1)?;print test(size)?;
      0;
    }`,w=>{
      assert.deepEqual(w.splice(0,6),[65,75,18,78,90,91])
      const first=w.splice(0,13)
      assert(first[12]>0&&first[12]<=32)
      for(let i=0;i<6;i++)near(number(first[2*i],first[2*i+1]),1)
      assert.deepEqual(w,[...first,...first])
    },all)
  // A permutation matrix forces all six pivot orders. The ring takes
  // both the linear-time path and the path requiring row exchanges.
  run(`use Std.Equations as E;
    buffer x[6]:f64;buffer w[79]:f64;
    buffer o[7]:u32;buffer c[18]:f64;buffer p[108]:u32;
    main={
      print E.workspaceForTerms(3,3,128)?;
      each k<6 {
        each i<3 {
          j=(k%3+i*(1+k/3))%3;
          x[i]->0.0;o[i]->2*i;
          v=1<<j;
          c[2*i]->1.0;
          c[2*i+1]->0.0-f64.cast(v);
          p[6*i+j]->1;
        }
        o[3]->6;w[30]->23.0;
        print E.solve(edit x[0..3],edit w[0..30],o[0..4],c[0..6],p[0..18],1e-14,1)?;
        w[30]!=23.0=>98;
        each i<3 {
          v=1<<i;
          x[i]!=f64.cast(v)=>99;
          p[6*i]->0;p[6*i+1]->0;p[6*i+2]->0;
        }
      }
      each i<6 {
        t=3*i;o[i]->t;
        p[6*t+i]->1;p[6*(t+1)+(i+1)%6]->1;
        c[t]->1.0;c[t+1]->0.5;c[t+2]-> -1.5;
      }
      o[6]->18;
      each k<2 {
        when k!=0 {c[15]->0.125;c[16]->1.0;c[17]-> -1.125;}
        each i<6 {x[i]->0.0;}
        w[78]->29.0;
        print E.solve(edit x,edit w[0..78],o,c,p,1e-12,2)?;
        w[78]!=29.0=>97;
        each i<6 {f64.abs(x[i]-1.0)>1e-12=>96;}
      }
      0;
    }`,w=>assert.deepEqual(w,[30,1,1,1,1,1,1,1,1]),all)
  // Column 254 is the last byte-sized index. Column 255 needs the
  // generic evaluator. Test both encodings of a single factor and
  // distinguish them from a constant with two absent columns.
  run(`use Std.Equations as E;
    buffer x[256]:f64;buffer w[1540]:f64;
    buffer rows[2]:u32;buffer c[2]:f64;buffer p[512]:u32;
    main={
      rows[1]->2;c[0]->1.0;c[1]-> -4.0;x[0]->7.0;
      each n in 255..257 {
        p[n-1]->2;x[n-1]->1.0;
        do E.solve(edit x[0..n],edit w,rows,c,p[0..2*n],1e-12,16)?;
        print bits(x[n-1]);print bits(x[n-1],1);
        x[0]!=7.0=>99;
        p[n-1]->1;x[n-1]->0.0;
        do E.solve(edit x[0..n],edit w,rows,c,p[0..2*n],1e-12,16)?;
        print bits(x[n-1]);print bits(x[n-1],1);
        x[0]!=7.0=>99;
        p[n-1]->0;
      }
      0;
    }`,w=>{
      assert.equal(w.length,8)
      for(const i of [0,4]){
        near(number(w[i],w[i+1]),2)
        near(number(w[i+2],w[i+3]),4)
      }
    },all)
}

function verifyPolynomial(run,all) {
  const header=`use Std.Polynomial as P;
    buffer c[130]:f64;buffer re[129]:f64;buffer im[129]:f64;
    roots(len)={
      n=P.roots(edit re,edit im,c[0..len]) catch e=>e+1000;
      print n;
      n>=1000=>0;
      each i<n {
        print bits(re[i]);print bits(re[i],1);
        print bits(im[i]);print bits(im[i],1);
      }
      0;
    }`
  const fixed=[
    {c:[],err:65},{c:[0,0,0],err:65},{c:[NaN,1],err:65},{c:[1,-Infinity],err:65},
    {c:[3,0,0],want:[]},{c:[0,0,3],want:[0,0]},{c:[5,-2,0],want:[2.5]},
    {c:[0,0,-6,11,-6,1,0],want:[0,0,1,2,3]},
    {c:[1,-2,1],want:[1,1]},{c:[9,12,4],want:[-1.5,-1.5]},
    {c:[1,0,1],want:[[0,1],[0,-1]]},
    {c:[1,1e16,1],want:[-1e-16,-1e16]},
    {c:[1,-2,1+Number.EPSILON],want:[[1,2**-26],[1,-(2**-26)]]},
    {c:[1,-2,1-Number.EPSILON/2],want:[1+2**-26.5,1-2**-26.5]},
    {c:[-1e308,1.5e308,1e308],want:[-2,.5]},
    {c:Array(3).fill(Number.MIN_VALUE),want:[[-.5,Math.sqrt(.75)],[-.5,-Math.sqrt(.75)]]},
    {c:[1e-300,0,1e300],want:[[0,1e-300],[0,-1e-300]]},
    {c:[1e300,0,1e-300],want:[[0,1e300],[0,-1e300]]},
    {c:[1e-308,1e308,1],err:75},{c:[1e308,1e-300],err:75},
    {c:[-6e306,11e306,-6e306,1e306],want:[1,2,3]},
    {c:[-6e-310,11e-310,-6e-310,1e-310],want:[1,2,3]},
    {c:[-1,3,-3,1],want:[1,1,1]},
    {c:[1,0,2,0,1],want:[[0,1],[0,-1],[0,1],[0,-1]],tol:1e-6},
    {c:[-1e-300,0,0,1e300],radius:1e-200},{c:[1e300,0,0,1e-300],radius:1e200},
    // A large real root used to corrupt the lower coefficients
    // during deflation. Exercise both scalings of the same equation.
    ...[1,256,1/256].map(s=>({c:[-13,60,87,93,-92,95,-58,7,-24,73,32,3,-39,40,
      -35,91,-40,-77,-40,-56,23,-40,-4,31,-76,35,5].map((v,i)=>v*s**i)})),
    // A small imaginary roundoff on a simple real root must not
    // cause a second deflation of its absent conjugate.
    {c:[-77,23,57,59,35,5,-67,92,36,19,-50,-7,98,-99,-99,88,-12,1]},
    {c:[-1,...Array(127).fill(0),1],radius:1}
  ]
  const check=(cases,targets)=>{
    const text=cases.map(({c})=>assign("c",c)+"do roots("+c.length+");").join("\n")
    run(header+"main={"+text+"0;}",w=>{
      for(const {c,want,err,radius,tol=1e-11} of cases) {
        const n=w.shift()
        if(err){assert.equal(n,1000+err);continue}
        assert.equal(n,want?.length??c.length-1,JSON.stringify(c))
        const roots=Array.from({length:n},()=>[number(w.shift(),w.shift()),number(w.shift(),w.shift())])
        for(const [x,y] of roots) {
          assert(Number.isFinite(x)&&Number.isFinite(y))
          if(radius)near(Math.hypot(x,y)/radius,1)
          if(radius===1||!radius&&want===undefined) {
            // Scale before Horner evaluation so a common subnormal
            // coefficient cannot round away every imaginary term.
            const scale=Math.max(...c.map(Math.abs))
            let p=0,q=0,bound=0
            for(let j=n;j>=0;j--){
              ;[p,q]=[p*x-q*y+c[j]/scale,p*y+q*x]
              bound=bound*Math.hypot(x,y)+Math.abs(c[j]/scale)
            }
            assert(Number.isFinite(bound)&&bound>0&&Math.hypot(p,q)<=5e-12*bound,
              JSON.stringify({c,x,y,p,q,bound}))
          }
        }
        if(want)for(const pair of want){
          const [x,y]=Array.isArray(pair)?pair:[pair,0]
          const i=roots.findIndex(([a,b])=>Math.hypot(x-a,y-b)<=tol*Math.hypot(x,y))
          assert(i>=0,JSON.stringify({c,x,y,roots}))
          roots.splice(i,1)
        }
        if(!want) {
          // Reconstruct the monic polynomial, catching repeated copies
          // of a single valid root even if every residual is tiny.
          let product=[[1,0]]
          for(const [x,y] of roots){
            const next=Array.from({length:product.length+1},()=>[0,0])
            product.forEach(([a,b],i)=>{
              next[i][0]-=a*x-b*y;next[i][1]-=a*y+b*x
              next[i+1][0]+=a;next[i+1][1]+=b
            })
            product=next
          }
          if(radius) {
            const phases=new Set(roots.map(([a,b])=>{
              const t=n*Math.atan2(b,a)/Math.PI
              assert(Math.abs(t-Math.round(t))*Math.PI/n<2e-14,"binomial phase")
              return (Math.round(t)+2*n)%(2*n)
            }))
            assert.equal(phases.size,n)
            for(const k of phases)assert.equal(k%2,(c[0]<0)!==(c[n]<0)?0:1)
          } else {
            const scale=Math.max(...c.map(Math.abs))/Math.abs(c[n])
            product.forEach(([a,b],i)=>assert(Math.hypot(a-c[i]/c[n],b)<=2e-7*scale))
          }
        }
      }
      assert.equal(w.length,0)
    },targets)
  }
  check(fixed.slice(6,14),all)
  check(fixed)
  // The exact product of the leading and constant coefficients is
  // one. Forming it via two rounded square roots can split a double
  // root or hide the effect of a one-ulp change to the linear term.
  check([-1023,-899,899,1023].flatMap(k=>{
    const a=2**k,c=2**-k,h=1+Number.EPSILON,d=Math.sqrt((h-1)*(h+1))
    return [
      {c:[c,2,a],want:[-c,-c],tol:0},
      {c:[c,2*h,a],want:[(-h-d)*c,(-h+d)*c],tol:1e-15}
    ]
  }),all)
  check([
    {c:[2**-319,Number.MIN_VALUE,2**-319],want:[[-(2**-756),1],[-(2**-756),-1]],tol:0},
    {c:[Number.MIN_VALUE,0,2**1022],want:[[0,2**-1048],[0,-(2**-1048)]],tol:0},
    {c:[Number.MIN_VALUE,2,1],want:[-2,-Number.MIN_VALUE],tol:0},
    {c:[-Number.MIN_VALUE,2,-1],want:[2,Number.MIN_VALUE],tol:0},
    {c:[-Number.MIN_VALUE,2,1],err:75},
    {c:[2**1022,0,Number.MIN_VALUE],err:75},
    {c:[Number.NaN,2,1],err:65},{c:[3,Infinity,1],err:65},{c:[3,0,-Infinity],err:65}
  ])
  // Separately test the powers-of-two reduction, odd Newton steps
  // and phase anchors. Taking logs first avoids overflow in c0/cn.
  const big=Number.MAX_VALUE,tiny=Number.MIN_VALUE
  check([[3,big,tiny],[6,tiny,-big],[7,64,7],[12,1e-200,-1e-20],
         [53,2**75,3],[97,7,-1],[127,tiny,tiny],[128,-big,tiny],[129,1,3]]
    .map(([n,a,b])=>({c:[a,...Array(n-1).fill(0),b],
      radius:Math.exp((Math.log(Math.abs(a))-Math.log(Math.abs(b)))/n)})))
  const fromRoots=want=>{
    let c=[1]
    for(const r of want)c=[...c,0].map((x,i)=>(c[i-1]??0)-r*x)
    return {c,want}
  }
  // Residuals alone cannot distinguish a repeated root from an
  // inaccurate cloud around it. Check every coordinate and multiplicity.
  const repeated32=fromRoots(Array(32).fill(1))
  const split=repeated32.c.slice()
  split[0]=1-2**-53
  const rho=2**(-53/32)
  const ring=Array.from({length:32},(_,k)=>{
    const angle=Math.PI*k/16
    return [1+rho*Math.cos(angle),rho*Math.sin(angle)]
  })
  const conjugates=(x,y,n,extra=[])=>{
    const {c:initial,want}=fromRoots(extra)
    // Build the integer multiple of the polynomial exactly. Rounding
    // intermediate coefficients here would change the multiplicities.
    const r=BigInt(16*x),s=BigInt(16*y)
    let c=initial.map(BigInt)
    for(let j=0;j<n;j++){
      const next=Array(c.length+2).fill(0n)
      for(let k=0;k<c.length;k++){
        next[k]+=(r*r+s*s)*c[k]
        next[k+1]-=32n*r*c[k]
        next[k+2]+=256n*c[k]
      }
      c=next
    }
    const exact=c.map(v=>{
      assert.equal(BigInt(Number(v)),v)
      return Number(v)/256**n
    })
    return {c:exact,want:[...want,...Array.from({length:n},()=>[[x,y],[x,-y]]).flat()],tol:0}
  }
  check([{...repeated32,tol:0},{c:split,want:ring},
         conjugates(1,2,7,[3])],all)
  const high=fromRoots(Array(54).fill(0.25)).c
  high[35]-=2**-43
  const hinge=fromRoots([...Array(51).fill(8),2,-5]).c
  hinge[35]-=2**46
  check([{c:high},{c:hinge},
         {...fromRoots(Array(33).fill(2**29)),tol:0},
         {...fromRoots(Array(29).fill(-(2**-36))),tol:0},
         conjugates(-26,4,7,Array(8).fill(4)),
         conjugates(-6,1/16,4),conjugates(1.5,0.25,5,Array(10).fill(3))])
  const repeated=fromRoots([1,1,1,1,2,2,2,2])
  const sparse=[
    {...repeated,tol:0},
    fromRoots([1,2,1e300]),fromRoots([1e-300,1,1e300]),
    fromRoots([1,1+2**-20,2,3]),
    {c:[1,0,1,0,1]}, {c:[9,0,0,0,-10,0,0,0,1]},
    fromRoots([-5,-2,-2,-2,2,2,2,5]),
    fromRoots(Array.from({length:17},(_,i)=>i+1))
  ]
  check(sparse.slice(0,3),all)
  check(sparse)
  let state=731
  const gen=()=>((state=Math.imul(state,1664525)+1013904223)>>>0)%81-40
  for(const degree of [3,4,5,8,12,16,24,32]) {
    const batch=Array.from({length:12},()=>({c:[gen()||1,...Array.from({length:degree-1},gen),1+Math.abs(gen())%8]}))
    check(batch)
  }
  run(header+`main={c[0]-> -6.0;c[1]->11.0;c[2]-> -6.0;c[3]->1.0;
    print P.roots(edit re[0..2],edit im,c[0..4]) catch e=>e;
    print P.roots(edit re,edit im[0..2],c[0..4]) catch e=>e;
    v=P.evaluate(c[0..4],4.0); d=P.derivative(c[0..4],4.0);
    print bits(v);print bits(v,1);print bits(d);print bits(d,1);0;}`,
    ([a,b,l,h,ll,hh])=>assert.deepEqual([a,b,number(l,h),number(ll,hh)],[75,75,6,11]))
}
