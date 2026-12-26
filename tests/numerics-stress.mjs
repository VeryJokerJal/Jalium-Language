// Extended native and Wasm checks. All inputs and executables are temporary.
// Run node tests/numerics-stress.mjs [--large] after bootstrapping the tools.
import assert from "node:assert/strict"
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {openCompiler,targets} from "../web/compiler.mjs"
import {wasmRunner} from "../web/wasm-transport.mjs"
import {runChild} from "./child.mjs"

const bytes=name=>readFileSync(new URL("../"+name,import.meta.url))
const compile=await openCompiler(bytes("bin/jalc.wasm"))
const stdlib=bytes("stdlib/Std.jalpkg")
const local=({darwin:"macos",linux:"linux",win32:"windows"})[process.platform]+"-"+process.arch
const words=b=>b.toString().trim().split(/\s+/).map(Number)
const equations=complex=>`use Std.Equations as E;
buffer x[128]:f64;buffer w[18000]:f64;buffer offsets[67]:u32;
buffer c[512]:f64;buffer p[32768]:u32;
buffer q[8];
word() noalloc={n=read into q[0..4];n!=4=>0xffffffff;q[0:le32];}
num() noalloc=(f64.cast(word())-2147483648.0)/1048576.0;
main noalloc [i=0]={
    n=word();n==0=>0;
    m=word();terms=word();
    width=${complex?"n*2":"n"};
    each k<width {x[k]->num();}
    each k<m+1 {offsets[k]->word();}
    each k<terms {c[k]->num();}
    each k<terms*n {p[k]->word();}
    size=E.workspace${complex?"Complex":""}(n,m)?;
    w[size]->1234.5;
    status=E.solve${complex?"Complex":""}(edit x[0..width],edit w[0..size],offsets[0..m+1],
        c[0..terms],p[0..terms*n],1e-12,48) catch e=>e+1000;
    w[size]!=1234.5=>99;
    print status;
    each k<width {print bits(x[k]);print bits(x[k],1);}
    next i+1;
}
`
const storage=`use Std.Memory as M;
step(q) pure = q*%1664525+%1013904223;
walk(seed,n)? = {
    q=step(seed);
    k=1+(q&511);
    a=M.allocate(k)?;
    each i<k {
        M.get(a,i)?!=0 => fail 90;
        do M.put(a,i,step(i^q))?;
    }
    snapshot=M.freeze(a)?;
    old=M.slice(a,0,k)?;
    l=k+1+((q>>10)&511);
    do M.grow(a,l)?;
    code=M.at(old,0) catch e=>e;
    code!=78=>fail 91;
    each i in k..l {
        M.get(a,i)?!=0=>fail 92;
        do M.put(a,i,step(i^q))?;
    }
    do M.put(a,0,seed)?;
    aval=M.get(a,0)?;
    cp=M.clone(a)?;
    do M.put(cp,0,step(q))?;
    nextValue={n==1=>0;walk(q,n-1)?;};
    M.length(a)!=l or M.sharedLength(snapshot)!=k or M.length(cp)!=l=>fail 93;
    each i<k {M.readAt(snapshot,i)?!=step(i^q)=>fail 94;}
    each i in 1..l {
        M.get(a,i)?!=step(i^q)=>fail 95;
        M.get(cp,i)?!=step(i^q)=>fail 96;
    }
    M.get(a,0)?!=aval or M.get(cp,0)?!=step(q)=>fail 97;
    nextValue+%k+%l;
}
main={
    s:=19;
    each pass<220 {
        when (pass&3)==2 {do M.failAfter((pass*31)&127);}
        count=4+(pass%72);
        r=walk(s,count) catch e=>e;
        do M.allowAllocations();
        M.liveBlocks()!=0=>98;
        print r;
        s->step(s);
    }
    print M.liveBlocks();print M.allocations();print M.releases();
    0;
}
`

// Multiples of 2^-20 are represented exactly on both sides. Every row
// has a dominant linear term and three nonlinear terms of degrees 2..4.
let state=569019
function random(n) {
  state^=state<<13;state^=state>>>17;state^=state<<5
  return Math.floor((state>>>0)*n/2**32)
}
const vector=(n,f)=>Array.from({length:n},(_,i)=>f(i))
const value=(row,x)=>row.reduce((v,[a,p])=>v+p.reduce((t,e,j)=>t*x[j]**e,a),0)
const encode=x=>{
  const k=x*2**20+2**31
  assert(Number.isInteger(k)&&k>=0&&k<2**32)
  return k
}
const cases=[],parts=[]
function add(n,goal,guess,rows,compareCoordinates) {
  const offsets=[0],terms=[]
  for(const row of rows) {
    row.push([-value(row,goal),Array(n).fill(0)])
    terms.push(...row)
    offsets.push(terms.length)
  }
  assert(n<=64&&rows.length<=66&&terms.length<=512)
  const fields=[n,rows.length,terms.length,...guess.map(encode),...offsets,
    ...terms.map(([a])=>encode(a)),...terms.flatMap(([,p])=>p)]
  const block=Buffer.alloc(fields.length*4)
  fields.forEach((v,i)=>block.writeUInt32LE(v,i*4))
  parts.push(block)
  cases.push({n,goal,rows,compareCoordinates})
}
for(const n of [1,2,3,4,5,6,8,10,12,16,24,32])for(let rep=0;rep<10;rep++){
  const goal=vector(n,()=> (random(25)-12)/8)
  const guess=goal.map(a=>a+(random(11)-5)/16)
  for(const m of new Set([Math.max(1,n-2),n,n+2])){
    const rows=vector(m,i=>{
      const row=[[5+random(4),vector(n,j=>Number(j===i%n))]]
      for(let t=0;t<3;t++){
        const p=Array(n).fill(0),degree=2+random(3)
        for(let r=0;r<degree;r++)p[random(n)]++
        row.push([[-2,-1,1,2][random(4)]/64,p])
      }
      return row
    })
    for(let i=m-1;i>0;i--){
      const k=random(i+1),row=rows[k]
      rows[k]=rows[i];rows[i]=row
    }
    add(n,goal,guess,rows,m>=n)
  }
  if(n<2||n>24)continue
  // For a wide, full-rank linear system the minimum-norm step is in
  // the row span. Choose delta=A^T*v to check that extra constraint.
  const m=Math.max(1,n-2)
  const a=vector(m,i=>vector(n,j=>j===i?2*n:random(3)-1))
  const v=vector(m,()=> (random(9)-4)/64)
  const target=guess.map((x,j)=>x+a.reduce((s,r,i)=>s+r[j]*v[i],0))
  add(n,target,guess,a.map(row=>row.flatMap((c,j)=>c?[[c,vector(n,k=>Number(k===j))]]:[])),true)
}
// Sparse products, shuffled pivots, a zero coefficient and odd and
// even term counts. Exercise both sides of the 4*n directory limit.
const polynomialSeed=state
for(const n of [5,6,7,8,15,16,31,32,33,47,64])for(let rep=0;rep<4;rep++){
  const goal=vector(n,()=> (random(25)-12)/8)
  const guess=goal.map(a=>a+(random(11)-5)/16)
  for(const m of [n-1,n,n+1]){
    const rows=vector(m,i=>{
      const col=j=>vector(n,k=>Number((i+j)%n===k))
      const p=col(1)
      p[(i+2)%n]+=2
      const row=[[6,col(0)],[rep%2?1/32:-1/32,p]]
      if(i>0||rep===1)row.push([rep===0?0:-1/16,col(3)])
      if(i===0&&rep===3)row.push([1/64,col(4)],[1/32,col(1)])
      return row
    })
    for(let i=m-1;i>0;i--){
      const k=random(i+1)
      ;[rows[i],rows[k]]=[rows[k],rows[i]]
    }
    add(n,goal,guess,rows,m>=n)
  }
}
state=polynomialSeed
parts.push(Buffer.alloc(4))
function checkSystems(output) {
  const data=words(output),buf=Buffer.alloc(8)
  let at=0,worst=0,delta=0
  for(const {n,goal,rows,compareCoordinates} of cases){
    const steps=data[at++]
    assert(steps<=48,"failed solve "+steps)
    const x=vector(n,()=>{
      buf.writeUInt32LE(data[at++],0);buf.writeUInt32LE(data[at++],4)
      return buf.readDoubleLE()
    })
    for(const row of rows){
      const scale=Math.max(...row.map(([a])=>Math.abs(a)))
      worst=Math.max(worst,Math.abs(value(row,x))/scale)
    }
    if(compareCoordinates)x.forEach((v,i)=>{delta=Math.max(delta,Math.abs(v-goal[i]))})
  }
  assert.equal(at,data.length)
  assert(worst<=1.1e-12&&delta<1e-9)
  console.log("ok ",cases.length,"systems, maximum scaled residual",worst,"maximum coordinate error",delta)
}
// Multiply a real quadratic vanishing at one chosen complex coordinate
// by a high power of a different variable. Add it to another such
// quadratic. This gives non-real targets without any complex input
// coefficients. The independent check uses repeated complex products.
const complexBlocks=[],complexCases=[]
for(const n of [1,2,3,5,8,12,16,24,32,64])for(let rep=0;rep<(n<=16?8:2);rep++) {
  const goal=vector(n,()=>[(random(9)-4)/8,(random(2)?1:-1)*(4+random(3))/8])
  const guess=goal.flat().map(x=>x+(random(9)-4)/128)
  const factor=(i,j,power,weight)=>{
    const [a,b]=goal[i]
    return [a*a+b*b,-2*a,1].map((c,e)=>
      [c*weight,vector(n,k=>(k===i?e:0)+(k===j?power:0))])
  }
  for(const m of new Set([Math.max(n-1,1),n,n+1])){
    const rows=vector(m,i=>[
      ...factor(i%n,0,0,1),
      ...factor((i+1)%n,i%n,1+random(11),(rep&1?1:-1)/16)
    ])
    for(let i=m-1;i>0;i--){
      const k=random(i+1)
      ;[rows[i],rows[k]]=[rows[k],rows[i]]
    }
    const terms=rows.flat(),offsets=vector(m+1,i=>6*i)
    const fields=[n,m,terms.length,...guess.map(encode),...offsets,
      ...terms.map(([a])=>encode(a)),...terms.flatMap(([,p])=>p)]
    const block=Buffer.alloc(4*fields.length)
    fields.forEach((x,i)=>block.writeUInt32LE(x,4*i))
    complexCases.push({n,m,goal,rows})
    complexBlocks.push(block)
  }
}
complexBlocks.push(Buffer.alloc(4))
state=polynomialSeed
function complexResidual(rows,z) {
  let worst=0
  for(const row of rows){
    let real=0,imag=0,scale=0
    for(const [a,p] of row){
      let u=a,v=0
      for(let j=0;j<z.length;j++)for(let k=0;k<p[j];k++){
        const [x,y]=z[j],next=u*x-v*y
        v=u*y+v*x;u=next
      }
      real+=u;imag+=v;scale=Math.max(scale,Math.abs(a))
    }
    worst=Math.max(worst,Math.abs(real)/scale,Math.abs(imag)/scale)
  }
  return worst
}
function checkComplexSystems(output) {
  const data=words(output),buf=Buffer.alloc(8)
  let at=0,worst=0,delta=0
  for(const {n,m,goal,rows} of complexCases) {
    const steps=data[at++]
    assert(steps<=48,"failed complex solve "+[n,m,steps])
    const z=vector(n,()=>vector(2,()=>{
      buf.writeUInt32LE(data[at++],0);buf.writeUInt32LE(data[at++],4)
      return buf.readDoubleLE()
    }))
    worst=Math.max(worst,complexResidual(rows,z))
    if(m>=n)z.forEach(([u,v],j)=>{delta=Math.max(delta,Math.hypot(u-goal[j][0],v-goal[j][1]))})
  }
  assert.equal(at,data.length)
  assert(worst<=1.1e-12&&delta<1e-9)
  console.log("ok ",complexCases.length,"complex systems, maximum scaled component",worst,"maximum coordinate error",delta)
}

// Exercise repeated searches in one instance, including switches
// between elimination, independent equations and continuation.
function checkPaths(large) {
  const source=[`use Std.Paths;
buffer z[32769]:f64;buffer report[3]:u32;buffer offsets[65]:u32;
buffer c[512]:f64;buffer p[32768]:u32;buffer q[4];
word() noalloc={n=read into q[0..4];n!=4=>0xffffffff;q[0:le32];}
num() noalloc=(f64.cast(word())-2147483648.0)/1048576.0;
main noalloc [i=0]={
    n=word();n==0=>0;
    cap=word();terms=word();
    each k<n+1 {offsets[k]->word();}
    each k<terms {c[k]->num();}
    each k<terms*n {p[k]->word();}
    report[2]->12123;z[cap]->1234.5;
    count=Paths.solve(edit z[0..cap],edit report[0..2],offsets[0..n+1],
        c[0..terms],p[0..terms*n]) catch e=>1000+e;
    z[cap]!=1234.5 or report[2]!=12123=>99;
    print count;
    when count<1000 {
        print report[0];print report[1];
        each j<count*2*n {print bits(z[j]);print bits(z[j],1);}
    }
    next i+1;
}`]
  const problems=[],fields=[]
  function add(rows,goals,cap,code=0) {
    const n=rows.length,terms=rows.flat(),offsets=[0]
    const bound=rows.reduce((p,row)=>p*Math.max(...row.map(([,e])=>e.reduce((a,b)=>a+b,0))),1)
    for(const row of rows)offsets.push(offsets.at(-1)+row.length)
    assert(n<=64&&terms.length<=512)
    problems.push({n,rows,goals,bound,code})
    fields.push(n,cap??2*n*bound,terms.length,...offsets,...terms.map(([a])=>encode(a)),...terms.flatMap(([,e])=>e))
  }
  const real=xs=>xs.map(x=>x.map(v=>[v,0]))
  const power=(n,j,d=1)=>vector(n,k=>k===j?d:0)
  const circle=[[[1,[2,0]],[1,[0,2]],[-5,[0,0]]],[[1,[1,1]],[-2,[0,0]]]]
  add(circle,real([[1,2],[2,1],[-1,-2],[-2,-1]]))
  add(circle,[],15,75)
  add([[[1,[17,0]]],[[1,[0,16]]]],[],0,75)
  add([[[1,[0]]]],[],2,65)
  add([[[1,[2,0]]],[[1,[1,0]],[-1,[0,1]]]],real([[0,0]]))
  add([[[1,[2,0]],[1,[0,0]]],[[1,[1,1]],[-1,[0,0]]]],[[[0,1],[0,-1]],[[0,-1],[0,1]]])
  // Keeping one denominator preserves the exact tangent at (1,3).
  add([[[1,[2,0]],[1,[0,2]],[-10,[0,0]]],[[1,[1,0]],[3,[0,1]],[-10,[0,0]]]],real([[1,3]]))
  const unit=[[1,[2,0]],[1,[0,2]]]
  add([[...unit,[-1,[0,0]]],[...unit,[-4,[1,0]],[3,[0,0]]]],real([[1,0]]))
  add([unit,[[1,[2,0]],[-1,[0,2]]]],real([[0,0]]))
  // (x+y-3)^2 = 0 and (x-y+1)^2 = 2 have double intersections.
  const s2=Math.SQRT1_2
  add([[...unit,[2,[1,1]],[-6,[1,0]],[-6,[0,1]],[9,[0,0]]],
       [...unit,[-2,[1,1]],[2,[1,0]],[-2,[0,1]],[-1,[0,0]]]],real([[1+s2,2-s2],[1-s2,2+s2]]))
  add([[[1,[1,1]]],[[1,[2,0]],[1,[0,2]],[-4,[0,0]]]],real([[0,2],[0,-2],[2,0],[-2,0]]))
  for(const n of large?[3,64]:[3]){
    const rows=[[[1,power(n,0,2)],[-1,power(n,n)]]]
    for(let i=1;i<n;i++)rows.push([[1,power(n,i)],[i%2?1:-1,power(n,0)],[-i,power(n,n)]])
    add(rows,real([-1,1].map(t=>vector(n,i=>i?i+(i%2?-t:t):t))))
  }
  // Dividing x(y-1) by x would lose (0,2).
  add([[[1,[1,1]],[-1,[1,0]]],[[1,[1,0]],[1,[0,1]],[-2,[0,0]]]],real([[0,2],[1,1]]))
  const line=[[1,[2,0]],[-1,[0,0]]]
  add([line,line],[])
  add([line,[[1,[2,0]],[-2,[0,0]]]],[])
  add([[[1,[0,2]],[-4,[0,0]]],line],real([[1,2],[1,-2],[-1,2],[-1,-2]]))
  const cycles=[[2,2],[3,2],[3,2,4],[3,3,3],[2,2,2,2,2]]
  if(large)cycles.push([4,4,4,4],[2,...Array(63).fill(1)])
  for(const ds of cycles){
    const n=ds.length,d=ds.reduce((a,b)=>a*b,1)
    const roots=vector(d-1,k=>vector(n,j=>{
      const a=2*Math.PI*k*ds.slice(0,j).reduce((a,b)=>a*b,1)/(d-1)
      return [Math.cos(a),Math.sin(a)]
    }))
    add(vector(n,j=>[[1,power(n,j,ds[j])],[-1,power(n,(j+1)%n)]]),[vector(n,()=>[0,0]),...roots])
  }
  // Expand products of z[i]-a with z[i]=x[i]+k*x[(i+1)%n].
  // Inverting that cyclic linear change gives every root independently.
  function tilted(n,k,values) {
    const rows=vector(n,i=>{
      let terms=new Map([[Array(n).fill(0).join(),1]])
      for(const a of values){
        const product=new Map()
        for(const [key,c] of terms)for(const [j,b] of [[i,1],[(i+1)%n,k],[n,-a]]){
          const p=key.split(",").map(Number)
          if(j<n)p[j]++
          product.set(p.join(),(product.get(p.join())??0)+c*b)
        }
        terms=product
      }
      return [...terms].filter(([,c])=>c!==0).map(([key,c])=>[c,key.split(",").map(Number)])
    })
    let goals=[[]]
    for(let j=0;j<n;j++)goals=goals.flatMap(v=>values.map(a=>[...v,a]))
    add(rows,real(goals.map(v=>vector(n,i=>
      v.reduce((s,_,j)=>s+v[(i+j)%n]*(-k)**j,0)/(1-(-k)**n)))))
  }
  tilted(2,.25,[-1,2])
  tilted(3,.5,[-2,1])
  if(large){
    tilted(3,.25,[-3,-1,2])
    tilted(2,.75,[-3,-2,-1,1,2,3])
  }
  add(circle,real([[1,2],[2,1],[-1,-2],[-2,-1]]))
  fields.push(0)
  const input=Buffer.alloc(fields.length*4)
  fields.forEach((x,i)=>input.writeUInt32LE(x,4*i))
  compare(source,input,output=>{
    const data=words(output),buf=Buffer.alloc(8)
    let at=0,total=0,worst=0,delta=0
    for(const {n,rows,goals,bound,code} of problems) {
      const count=data[at++]
      if(code){assert.equal(count,1000+code);continue}
      const attempts=data[at++],failed=data[at++]
      assert.equal(count,goals.length,JSON.stringify(rows).slice(0,140))
      assert(attempts<=2*bound&&attempts>0&&failed+count<=attempts)
      if(!count)assert.equal(failed,attempts)
      total+=count
      const remaining=goals.slice()
      for(let k=0;k<count;k++){
        const z=vector(n,()=>vector(2,()=>{
          buf.writeUInt32LE(data[at++]);buf.writeUInt32LE(data[at++],4)
          return buf.readDoubleLE()
        }))
        worst=Math.max(worst,complexResidual(rows,z))
        const distances=remaining.map(goal=>Math.max(...goal.map(([x,y],j)=>
          Math.hypot(z[j][0]-x,z[j][1]-y)/(1+Math.hypot(x,y)))))
        const best=Math.min(...distances)
        assert(best<1e-8,JSON.stringify(z))
        delta=Math.max(delta,best)
        remaining.splice(distances.indexOf(best),1)
      }
    }
    assert.equal(at,data.length)
    assert(worst<2e-10)
    console.log("ok ",problems.length,"automatic searches,",total,"distinct roots, residual",worst,"coordinate error",delta)
  })
}

// For A=2^k and C=2^-k the substitution x=C*z gives z^2+B*z+1.
// Exercise the double root and both adjacent representable values of
// |B| at every binary exponent, including subnormal coefficients.
const quadratics=`use Std.Polynomial as P;
buffer c[3]:f64;buffer re[2]:f64;buffer im[2]:f64;
main noalloc = {
    a:=f64.fromBits(0x0008000000000000);
    d:=f64.fromBits(0x7fe0000000000000);
    each i<2047 {
        c[0]->d; c[2]->a;
        each j<6 {
            b={ j<2=>2.0; j<4=>f64.fromBits(0x3fffffffffffffff); f64.fromBits(0x4000000000000001); };
            signed={ (j&1)==0=>b; 0.0-b; };
            c[1]->signed;
            count=P.roots(edit re,edit im,c)?;
            count!=2=>99;
            each t<count {
                print bits(re[t]);print bits(re[t],1);
                print bits(im[t]);print bits(im[t],1);
            }
        }
        when i<2046 { a->a*2.0;d->d*0.5; }
    }
    0;
}`
function checkQuadratics(output) {
  const data=words(output),buf=Buffer.alloc(8)
  let at=0,worst=0
  function next(){
    buf.writeUInt32LE(data[at++]);buf.writeUInt32LE(data[at++],4)
    return buf.readDoubleLE()
  }
  for(let k=-1023;k<=1023;k++){
    const c=2**(-k)
    for(const h of [1,1-Number.EPSILON/2,1+Number.EPSILON])for(const sign of [-1,1]){
      const roots=vector(2,()=>[next()/c,next()/c])
      const d=Math.sqrt(Math.abs((1-h)*(1+h)))
      const want=[-1,1].map(s=>h<1?[sign*h,s*d]:[sign*h+s*d,0])
      for(const [x,y] of want) {
        const i=roots.findIndex(([u,v])=>Math.hypot(u-x,v-y)<=(h===1?0:1e-15))
        assert(i>=0,JSON.stringify({k,h,sign,x,y,roots}))
        worst=Math.max(worst,Math.hypot(roots[i][0]-x,roots[i][1]-y))
        roots.splice(i,1)
      }
    }
  }
  assert.equal(at,data.length)
  console.log("ok ",at/8,"quadratics around a double root, maximum scaled error",worst)
}
const polynomials=`use Std.Polynomial as P;
buffer c[4097]:f64;buffer re[4096]:f64;buffer im[4096]:f64;
main noalloc [pass=0]={
    n=read+(read<<8);n==0=>0;
    shift=read;
    b:=1.0;
    when shift>24 {t=1<<(shift-24);b->f64.cast(t);}
    when shift<24 {t=1<<(24-shift);b->1.0/f64.cast(t);}
    scale:=1.0;
    each i<n+1 {c[i]->(f64.cast(read)-100.0)*scale;scale->scale*b;}
    k=P.roots(edit re,edit im,c[0..n+1])?;
    k!=n=>99;
    each i<k {
        print bits(re[i]);print bits(re[i],1);
        print bits(im[i]);print bits(im[i],1);
    }
    next pass+1;
}`
// Comparing only |P(z)| can miss a duplicated root. Also convolve
// all linear factors and compare the original coefficients.
const polys=vector(400,i=>{
  const n=3+i%30
  return [...vector(n,()=>random(201)-100),random(8)+1]
})
for(const n of [40,64,96,128,160,200,255,256,384,512,768,1024]){
  const c=vector(n,()=>random(201)-100)
  polys.push([...c,1+random(8)])
}
// Solve P(2^s x). Undo the exact variable scaling before checking the
// roots against P. Only use large exponents at low degree to avoid overflow.
const examples=polys.map(c=>[c,0])
if(process.argv.includes("--large")){
  for(const s of [-20,-8,-1,1,8,20])for(const c of polys.slice(0,400))examples.push([c,s])
  for(let i=0;i<12;i++)examples.push([[...vector(2048,()=>random(201)-100),random(8)+1],0])
  // Use independent seeds to keep the other stress cases unchanged.
  for(let state of [3,97,0x22415,0xb5d7b80a]){
    const c=vector(4096,()=>{
      state=(Math.imul(state,1664525)+1013904223)>>>0
      return (state>>>24)%100*2-99
    })
    examples.push([[...c,1],0])
  }
}
const coefficients=Buffer.from([...examples.flatMap(([c,s])=>
  [c.length-1,(c.length-1)>>>8,s+24,...c.map(v=>v+100)]),0,0])

function residual(c,x,y) {
  const r=Math.hypot(x,y),invert=r>1
  // Avoid overflow at large roots by evaluating z^-n P(z) at 1/z.
  if(invert){x=x/r/r;y=-y/r/r}
  let a=0,b=0,scale=0
  for(let i=0;i<c.length;i++){
    const ci=c[invert?i:c.length-1-i]
    const t=a*x-b*y+ci
    b=a*y+b*x;a=t
    scale=scale*(invert?1/r:r)+Math.abs(ci)
  }
  return Math.hypot(a,b)/(scale||1)
}
// For high degrees, convolving hundreds of factors is itself ill
// conditioned. Compare the product with P at points on the unit circle.
function productError(c,roots){
  let worst=0
  for(let j=0;j<32;j++){
    const x=Math.cos(j*Math.PI/32),y=Math.sin(j*Math.PI/32)
    let a=c.at(-1),b=0,p=a,q=0
    for(let i=0;i<roots.length;i++){
      const [u,v]=roots[i]
      const t=a*(x-u)-b*(y-v)
      b=a*(y-v)+b*(x-u);a=t
      const z=p*x-q*y+c[roots.length-1-i]
      q=p*y+q*x;p=z
    }
    worst=Math.max(worst,Math.hypot(a-p,b-q)/c.reduce((sum,v)=>sum+Math.abs(v),0))
  }
  return worst
}
function checkRoots(output) {
  const data=words(output),buf=Buffer.alloc(8)
  let at=0,worst=0,error=0
  function next() {
    buf.writeUInt32LE(data[at++]);buf.writeUInt32LE(data[at++],4)
    return buf.readDoubleLE()
  }
  for(const [c,s] of examples){
    const roots=vector(c.length-1,()=>[next()*2**s,next()*2**s])
    for(const [x,y] of roots)worst=Math.max(worst,residual(c,x,y))
    if(roots.length>32){
      error=Math.max(error,productError(c,roots))
      continue
    }
    let product=[[c.at(-1),0]]
    for(const [x,y] of roots){
      const p=vector(product.length+1,()=>[0,0])
      product.forEach(([u,v],i)=>{
        p[i][0]-=u*x-v*y;p[i][1]-=v*x+u*y
        p[i+1][0]+=u;p[i+1][1]+=v
      })
      product=p
    }
    const norm=Math.max(...c.map(Math.abs))
    product.forEach(([u,v],i)=>{error=Math.max(error,Math.hypot(u-c[i],v)/norm)})
  }
  assert.equal(at,data.length)
  assert(worst<1e-11&&error<1e-7)
  console.log("ok ",examples.length,"polynomials, maximum scaled residual",worst,"reconstruction error",error)
}
function checkStorage(output) {
  const step=x=>(Math.imul(x,1664525)+1013904223)>>>0
  const expected=[]
  let seed=19,total=0,failed=0
  for(let pass=0;pass<220;pass++){
    const n=4+pass%72,budget=(pass&3)===2?(pass*31)&127:4*n
    let q=seed,sum=0
    for(let j=0;j<n;j++){
      q=step(q)
      sum+=2*(1+(q&511))+1+((q>>>10)&511)
    }
    if(budget<4*n)failed++
    expected.push(budget<4*n?77:sum)
    total+=Math.min(4*n,budget)
    seed=step(seed)
  }
  assert.deepEqual(words(output),[...expected,0,total,total])
  console.log("ok ",total,"allocations and releases,",failed,"injected failures, no live blocks")
}

// Alternate sizes within and beyond the write log's range. Check every
// acquired word before updating it, including previously hidden suffixes.
function checkReuse(large) {
  const source=`use Std.Memory as M;
    buffer input[4];
    word()={n=read into input[0..4];n!=4=>0;input[0:le32];}
    step(x) pure=x*%1664525+%1013904223;
    visit(n,writes,seed,mode)?={
      a=M.allocate(n)?;
      M.length(a)!=n=>fail 89;
      each i<n {M.get(a,i)?!=0=>fail 90;}
      q:=seed;
      sum:=0;
      each j<writes {
        q->step(q);
        k={j==0=>n-1;j==1=>0;(seed&7)==0=>seed%n;q%n;};
        old=M.get(a,k)?;
        do M.put(a,k,q)?;
        current=M.get(a,k)?;
        sum->sum+%old+%current;
      }
      when mode==1 {
        b=M.freeze(a)?;
        cp=M.clone(a)?;
        do M.put(cp,n-1,57)?;
        do M.grow(a,n+37)?;
        each i<n {M.get(a,i)?!=M.readAt(b,i)?=>fail 94;}
        M.get(a,n+36)?!=0 or M.get(cp,n-1)?!=57=>fail 95;
      }
      when mode==2 {
        do M.failAfter(0);
        status=M.grow(a,n+1) catch e=>e;
        do M.allowAllocations();
        status!=77=>fail 96;
        do M.put(a,n-1,123)?;
      }
      sum;
    }
    main [pass=0]={
      n=word();
      n==0=>{print M.allocations();print M.releases();0;}
      writes=word();seed=word();mode=word();
      print visit(n,writes,seed,mode)?;
      M.liveBlocks()!=0=>97;
      next pass+1;
    }`
  const sizes=[1,1023,1024,1025,4096,16384,256773,256774,256775,256838]
  const lengths=[0,1,2,17,62,63,64,65,500]
  const input=[],expected=[]
  let total=0,tested=0
  for(let i=0;i<(large?1536:192);i++){
    const n=i%5===4?sizes[random(sizes.length)]:i%17===1?4096:1024+random(large?255751:16000)
    const writes=lengths[random(lengths.length)],seed=random(2**32)
    const mode=i%13===0&&n<60000?1:i%7===3?2:0
    total+=mode===1?4:1
    tested+=n
    const entries=new Map()
    let q=seed,sum=0
    for(let j=0;j<writes;j++){
      q=(Math.imul(q,1664525)+1013904223)>>>0
      const k=j===0?n-1:j===1?0:(seed&7)===0?seed%n:q%n
      sum=(sum+(entries.get(k)??0)+q)>>>0
      entries.set(k,q)
    }
    expected.push(sum)
    input.push(n,writes,seed,mode)
  }
  input.push(0)
  const data=Buffer.alloc(input.length*4)
  input.forEach((x,i)=>data.writeUInt32LE(x,4*i))
  compare(source,data,out=>assert.deepEqual(words(out),[...expected,total,total]))
  console.log("ok ",total,"owner allocations,",tested,"words checked for stale data")
}

// Exercise the guarded remainder loop and its scalar retry after a
// successful prefix. Model every read and the lifetime counters in JS.
function checkScatter(large) {
  const source=`use Std.Memory as M;
    buffer req[20];
    one(n,writes,d,seed,first)? = {
        a=M.allocate(n)?;
        each i<n {M.get(a,i)?!=0=>fail 99;}
        each i<first {do M.put(a,i,i+%1)?;}
        sum:=seed;
        q:=seed;
        each i<writes {
            q->q*%1664525+%1013904223;
            j=(q^(q>>13))%d;
            old=M.get(a,j)?;
            current=M.put(a,j,q)?;
            sum->sum+%old+%current;
        }
        sum+%M.get(a,0)?+%M.get(a,n-1)?;
    }
    main [pass=0] = {
        bytes=read into req[0..20];
        bytes==0=>{print M.allocations();print M.releases();0;}
        bytes!=20=>89;
        print one(req[0:le32],req[4:le32],req[8:le32],req[12:le32],req[16:le32]) catch e=>e;
        M.liveBlocks()!=0=>98;
        next pass+1;
    }`
  const sizes=[1,4,16,1023,1024,1025,4093,256772,256773,256774,256775,256837,256838,256839]
  const counts=[0,1,2,3,7,15,16,32,61,62,63,64,65,66,199,513]
  const input=[],expected=[]
  let count=0,checked=0
  for(let caseNo=0;caseNo<(large?1536:192);caseNo++){
    const n=caseNo%4===0?sizes[(caseNo/4)%sizes.length]:1024+random(16384)
    const writes=counts[random(counts.length)],seed=random(2**32)
    const d=[0,1,n,(n+1),n+191,0xffffffff,n,7,n][random(9)]
    const first=Math.min(n,counts[random(counts.length)])
    input.push(n,writes,d,seed,first)
    if(n>256838){expected.push(77);continue}
    count++
    checked+=n
    const a=new Uint32Array(n)
    for(let i=0;i<first;i++)a[i]=i+1
    let sum=seed,q=seed,err=0
    for(let i=0;i<writes;i++){
      q=(Math.imul(q,1664525)+1013904223)>>>0
      if(!d){err=76;break}
      const j=((q^(q>>>13))>>>0)%d
      if(j>=n){err=75;break}
      sum=(sum+a[j]+q)>>>0
      a[j]=q
    }
    expected.push(err||((sum+a[0]+a[n-1])>>>0))
  }
  const data=Buffer.alloc(input.length*4)
  input.forEach((x,i)=>data.writeUInt32LE(x,4*i))
  compare(source,data,out=>assert.deepEqual(words(out),[...expected,count,count]))
  console.log("ok ",expected.length,"scatter lifetimes,",checked,"initial zero words including failed prefixes")
}

const directory=mkdtempSync(join(tmpdir(),"jal-numeric-"))
let id=0
function program(image){
  const path=join(directory,"case"+(++id)+(process.platform==="win32"?".exe":""))
  writeFileSync(path,image,{mode:0o755})
  return input=>runChild(path,[],input)
}
function compare(source,input,check) {
  let reference
  for(const target of ["wasm32",local])for(const release of [false,true]){
    if(!targets[target])continue
    const image=compile(source,target,{release,stdlib})
    const result=target==="wasm32"?wasmRunner(new WebAssembly.Module(image)).run([input]):program(image)(input)
    assert.equal(result.status,0,target+" release="+release)
    const output=Buffer.from(result.bytes??result.stdout)
    if(reference)assert.deepEqual(output,reference,target+" output mismatch")
    else {check(output);reference=output}
  }
}
// The last bit crosses 2^32. Exercise an unaligned starting offset
// and check both the wrapped sum and the exact fault boundary.
function large(bits) {
  const count=2**32/bits
  const src=`buffer a[${count+3}]${bits===32?":u32":""};
    main={n=${count}+read;each i<a.size{a[i]->0xffffffff;}
      s:=13;each i in 3..n {s->s+%u32.popcount(a[i]);}print s;
      t:=0;each i in 3..n-1 {t->t+u32.popcount(a[i]);}print t;
      u:=0;each i in 3..n {u->u+u32.popcount(a[i]);}print u;0;}`
  const run=program(compile(src,local,{release:true}))
  for(const extra of [2,3]){
    const r=run(Buffer.of(extra))
    const expected=[(13+bits*(extra-3))>>>0,2**32+bits*(extra-4)]
    if(extra===2)expected.push(2**32-bits)
    assert.equal(r.status,extra===3?71:0)
    assert.deepEqual(words(r.stdout),expected)
  }
  console.log("ok ",bits,"bit elements, 512 MiB payload, checked carry and wraparound")
}
try {
  compare(equations(false),Buffer.concat(parts),checkSystems)
  compare(equations(true),Buffer.concat(complexBlocks),checkComplexSystems)
  checkPaths(process.argv.includes("--large"))
  compare(quadratics,Buffer.alloc(0),checkQuadratics)
  compare(polynomials,coefficients,checkRoots)
  compare(storage,Buffer.alloc(0),checkStorage)
  checkReuse(process.argv.includes("--large"))
  checkScatter(process.argv.includes("--large"))
  console.log("ok  development and release",targets[local]?"Wasm and "+local:"Wasm only")
  if(process.argv.includes("--large")){
    assert(targets[local],"native host required for --large")
    large(8);large(32)
  }
} finally {
  rmSync(directory,{recursive:true,force:true})
}
