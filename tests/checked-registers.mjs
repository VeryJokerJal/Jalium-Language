// Keep every intermediate checked. Include register pressure, a call in
// the middle of an expression and noncommutative operations after it.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

const limit=0xffffffffn
function word(v){
  if(v<0n||v>limit)throw new RangeError()
  return v
}
const formulas=[
  // A checked product may use a shifted or masked input, including
  // the exact boundary. A value arriving at a join may be much larger.
  ["(a&7)*4",a=>(a&7n)*4n],
  ["(a&0x3fffffff)*4",a=>(a&0x3fffffffn)*4n],
  ["(a&0x7fffffff)*4",a=>(a&0x7fffffffn)*4n],
  ["(a>>2)*4",a=>(a>>2n)*4n],
  ["(a>>1)*4",a=>(a>>1n)*4n],
  ["(a/17)*17",a=>(a/17n)*17n],
  ["(a%521)*8191",a=>(a%521n)*8191n],
  ["(a&0xfffff000)+4095",a=>(a&0xfffff000n)+4095n],
  ["(a&0xfffff001)+4095",a=>(a&0xfffff001n)+4095n],
  ["{v={b==0=>a;a&7;};v*4;}",(a,b)=>(b===0n?a:a&7n)*4n],
  ["{v={b==0=>a;a>>16;};v+2;}",(a,b)=>(b===0n?a:a>>16n)+2n],
  ["160-4*(((a+7)&15)+1)",(a)=>160n-4n*((word(a+7n)&15n)+1n)],
  ["(a&15)+4294967280",(a)=>(a&15n)+4294967280n],
  ["(a&15)+4294967281",(a)=>(a&15n)+4294967281n],
  ["15-(a&15)",(a)=>15n-(a&15n)],
  ["14-(a&15)",(a)=>14n-(a&15n)],
  ["65536*((a&65535)+1)",(a)=>65536n*((a&65535n)+1n)],
  ["0xffffffff-(65536*((a&65535)+1))",(a)=>limit-word(65536n*((a&65535n)+1n))],
  ["((a+1)&15)+1",(a)=>(word(a+1n)&15n)+1n],
  ["(a&0xffffffff)+1",(a)=>a+1n],
  ["a*b+c-d",(a,b,c,d)=>word(word(a*b)+c)-d],
  ["a-(b+c)*d",(a,b,c,d)=>a-word(word(b+c)*d)],
  ["a*(b+c*d)",(a,b,c,d)=>a*word(b+word(c*d))],
  ["a*2-1",(a)=>word(a*2n)-1n],
  ["(a+4095)-4095",(a)=>word(a+4095n)-4095n],
  ["(a-4096)+4096",(a)=>word(a-4096n)+4096n],
  ["a+16773120",(a)=>a+16773120n],
  ["a-4294967295",(a)=>a-limit],
  ["a*4294967295",(a)=>a*limit],
  ["a+b+(c+d+(e+f*(a*(c+d))))",(a,b,c,d,e,f)=>{
    const cd=word(c+d), tail=word(e+word(f*word(a*cd)))
    return word(a+b)+word(cd+tail)
  }],
  ["a+id(b*c)-id(d+e)",(a,b,c,d,e)=>word(a+word(b*c))-word(d+e)],
  ["a+id(b-c)*0",(a,b,c)=>a+word(b-c)*0n],
  ["a+b*(c+(d*(e+(f*(a+(c*d))))))",(a,b,c,d,e,f)=>{
    const inner=word(f*word(a+word(c*d)))
    return a+word(b*word(c+word(d*word(e+inner))))
  }]
]
// Powers of two discard exactly k high bits. Exercise the last
// representable product, the first overflow and the sign bit of the
// input, including recoverable failures across a call.
function verifyPowerProducts({all,compile,seedCompile,execute}){
  let count=0
  for(let k=1;k<32;k++)for(const fallible of [false,true]){
    const factor=2**k
    const edge=2**(32-k)
    const src=`buffer data[4];
      ${fallible?"scale(v)?=v*"+factor+";":""}
      main={
        n=read into data[0..4];
        v=data[0:le32];
        y=${fallible?"scale(v)?":"v*"+factor};
        data[0:le32]->y;
        write from data[0..4];
        0;
      }`
    for(const target of all){
      const label=target+" shift "+k+" fallible "+fallible
      const image=Buffer.from(compile(src,target,{release:true}))
      assert(image.equals(Buffer.from(seedCompile(src,target,{release:true}))),label+" seed")
      const run=target==="wasm32"?null:machine(target,image)
      for(const n of new Set([0,1,edge-1,edge,edge+1,0x80000000,0xffffffff])){
        const input=Buffer.alloc(4)
        input.writeUInt32LE(n)
        if(!run && !fallible && n>=edge)assert.throws(()=>execute(image,input),WebAssembly.RuntimeError,label)
        else {
          const result=run?run(input):null
          const [status,out]=run?[result.status,result.stdout]:execute(image,input)
          assert.equal(status,n<edge?0:fallible?75:71,label+" "+n)
          assert.equal(out.length,n<edge?4:0,label+" "+n)
          if(n<edge)assert.equal(out.readUInt32LE(),n*factor,label+" "+n)
        }
        count++
      }
    }
  }
  console.log("ok ",count,"checked power-of-two products and recoverable overflows")
}

export function verifyCheckedRegisters({all,compile,seedCompile,execute}){
  verifyPowerProducts({all,compile,seedCompile,execute})
  verifyLoopGuards({all,compile,seedCompile,execute})
  const samples=[[0,0,0,0,0,0],[2,3,5,7,11,13],[12,2,3,1,0,0],[1,1,1,1,1,1],
    [65535,65537,0,0,1,1],[65536,65536,0,1,1,1],[0xffffffff,1,1,1,0,0],
    [0xffffffff,0,0,1,0,3],[0,0xffffffff,0xffffffff,0,0,0],
    ...[1,2,4095,4096,0x7fffffff,0x80000000,0xfffff000,0xfffffffe].map(v=>[v,1,2,1,1,1])]
  let count=0
  for(const [expr,calc] of formulas){
    const source=`buffer x[24];
    id(z)={z==0=>0;z;}
    calc(a,b,c,d,e,f)=${expr};
    main={
      got=read into x[0..24];
      x[0:le32]->calc(x[0:le32],x[4:le32],x[8:le32],x[12:le32],x[16:le32],x[20:le32]);
      write from x[0..4];0;
    }`
    for(const release of [false,true])for(const target of all) {
      const label=`${target} ${expr} ${release?"release":"dev"}`
      const image=Buffer.from(compile(source,target,{release}))
      assert(image.equals(Buffer.from(seedCompile(source,target,{release}))),label+" seed mismatch")
      const run=target==="wasm32"?null:machine(target,image)
      for(const values of samples){
        const data=Buffer.alloc(24)
        values.forEach((n,i)=>data.writeUInt32LE(n,i*4))
        let want
        try {want=Number(word(calc(...values.map(BigInt))))}
        catch(e){if(!(e instanceof RangeError))throw e}
        if(want===undefined) {
          if(!run) assert.throws(()=>execute(image,data),WebAssembly.RuntimeError,label)
          else {
            const {status,stdout}=run(data)
            assert.equal(status,71,label+" "+values)
            assert.equal(stdout.length,0,label)
          }
        } else {
          const r=run?run(data):null
          const [status,out]=r?[r.status,r.stdout]:execute(image,data)
          assert.equal(status,0,label+" "+values)
          assert.equal(out.length,4,label)
          assert.equal(out.readUInt32LE(),want,label+" "+values)
        }
        count++
      }
    }
  }

  // Return the failure code across the small-result ABI and the wider
  // stack ABI, including branches needing more than an 8-bit displacement.
  const calls=[
    ["f(x)?={y={x==0=>0xffffffff;x&7;}; y+1;}main=f(read)?;",[0,1],[75,2]],
    ["f(x)?=15-(x&15);main=f(read)?;",[0,15],[15,0]],
    ["f(x)?=14-(x&15);main=f(read)?;",[0,15],[14,75]],
    ["f(x)?=(x&15)+4294967281;main=f(read)?;",[0,15],[4294967281,75]],
    ["tail(x)?={v=x-1;v+1;}step(x)?=tail(x)?+1;main=step(read)?;", [0,1], [75,2]],
    ["f(x)?=x+(x*(x+(x*(x+(x*(x+(x*x)))))));main=f(read)?;",[1,255],[5,75]],
    ["f(x)?=x*2+1;main=f(read)?;",[0,20],[1,41]],
    ["f(x)?=x*4294967295;main=f(read)?;",[0,1,2],[0,0xffffffff,75]],
    ["f(x)?=(x+4294967294)+1;main=f(read)?;",[0,1,2],[0xffffffff,75,75]],
    ["f(x)?=x+(x-2);main=f(read)?;",[1,2,3],[75,2,4]],
    ["f(x)?=1-((x+4294967295)&1);main=f(read)?;",[0,1],[0,75]]
  ]
  // Consume a returned receiver before another call. The first checked
  // instruction in the caller needs a failure epilogue, which also uses
  // scratch space. The third operand can live outside the receiver.
  const point="object Point(a,b,c){set(x)?->{x==0=>fail 29;b->x;}aa()=a;bb()=b;cc()=c;}"
  for(const [op,k] of [["+",7],["-",7],["+",4095],["-",4096]])for(const end of ["p.cc()","x"]){
    const args=[0,1,3,6,12,17,240,249,255]
    const base=op==="+"?0xffffff00:0
    const program=point+`f(x)?={s:=x|${base};p:=Point(9,7,5);edit p.set(x&15)?;
      s->(s^p.bb())${op}${k};s->s^p.aa();s->s^${end};x^s;}main=f(read)?;`
    calls.push([program,args,args.map(x=>{
      const field=x&15
      if(!field)return 29
      const v=(((base|x)^field)>>>0)+(op==="+"?k:-k)
      return v<0||v>0xffffffff?75:(x^v^9^(end==="x"?x:5))>>>0
    })])
  }
  calls.push([point+`f(x)?={s:=x|0xffffff00;p:=Point(9,7,5);edit p.set(4)?;
    s->(s^p.bb())+7;s->s^p.aa();s->s^p.cc();x^s;}main=f(read)?;`,
    [0,1,249,253,254,255],[0xffffff07,0xffffff01,75,75,75,75]])
  // Both kinds of shared Wasm exits also occur inside structured
  // branches. On a failing call, unwind past the live left operand.
  calls.push([
    "part(x)?={x==2=>fail 41;x==3=>fail 42;x;}"+
    "f(x)?={s:=5;each i<3{when i==1{a=s+part(x)?;b=a+part(x^1)?;s->b;}s->s-1;}s;}"+
    "main=f(read)?;",[0,1,2,3,4],[3,3,41,42,11]
  ],[
    "test(x)?={x==0=>fail 37;x;}"+
    "f(x)?={v:=x;each i<2{when i==1{each j<2{a=v-test(i)?;v->a;v->v-1;}}}test(v)?;}"+
    "main=f(read)?;",[0,1,2,3,4,5,46],[75,75,75,75,37,1,42]
  ],[
    "record R(a,b,c);part(x)?={x==0=>fail 28;x;}"+
    "f(x)?=R(5,part(x)?,part(x^1)?);main=f(read)?.c;",[0,1,2,43],[28,28,3,42]
  ],[
    "part(x)?={x==0=>fail 38;x;}"+
    "f(x)?={a=part(x)?;b=part(x^1)?;a^b;}main=f(read)?;",[0,1,2],[38,38,1]
  ],[
    "f(x)?={z={x>3=>x*0xffffffff;(x+1)*2;};z-3;}main=f(read)?;",
    [0,1,2,3,4,255],[75,1,3,5,75,75]
  ])
  for(const width of [1,2,5,6,14,32,33,63]){
    const fields=Array.from({length:width},(_,i)=>"p"+i)
    const values=fields.map((_,i)=>i===width-1?"(x-1)*2+2":String(i))
    calls.push([`record R(${fields});
      make(x)?=R(${values});
      main=make(read)?.p${width-1};`,[0,1,21],[75,2,42]])
  }
  for(const [program,inputs,answers] of calls) for(const target of all) for(const release of [false,true]){
    const label=target+" "+program
    const image=Buffer.from(compile(program,target,{release}))
    assert(image.equals(Buffer.from(seedCompile(program,target,{release}))),label+" seed")
    const run=target==="wasm32"?null:machine(target,image)
    for (const [i,v] of inputs.entries()){
      const data=Buffer.of(v)
      const value=run?run(data).status:execute(image,data)[0]
      const expected=run&&!target.startsWith("windows")?answers[i]&255:answers[i]
      assert.equal(value,expected,label+" "+v)
      count++
    }
  }
  console.log("ok ",count,"checked expressions, immediate operands, spills and unsigned high products")
}

// Compare skipped loop prefixes, checked writes, repeated guards and
// invariant rejection to the development evaluator. A native trap also
// has to preserve the original failure status and the empty output.
function verifyLoopGuards({all,compile,seedCompile,execute}){
  const zeroDivisor=new Map()
  const mayDivideByZero=(source,predicate)=>{
    zeroDivisor.set(source,predicate)
    return source
  }
  const cases=[
    "f(n,a) [i=5]={n<4=>1;n%2==0 or n%3==0=>0;i*i>n=>1;n%i==0 or n%(i+2)==0=>0;next i+6;}",
    "f(n,a) [i=1]={n<3=>4;n%7==0 and n%5==0=>11;i*i>=n=>i;n%i!=0=>i;next i+3;}",
    "f(n,a) [i=2]={a==0 or n/a>5=>1;n==0=>0;i>n or i>32=>i;next i+2;}",
    "f(n,a) [i=1]={n+a>70=>a;i>23=>i;next i+3;}",
    "f(n,a) [i=2]={n==0=>i;i*i>n=>i;i>256=>i;n%(i+4095)==0=>41;next i+9;}",
    // Reassigning the divisor or skipping the square invalidates the
    // bound. A true short-circuit must not skip an earlier failure.
    mayDivideByZero("f(n,a) [i=7]={i==7 and a!=7=>next a;i*i>n=>i;n%i==0=>4;n/(i+3);}",data=>data.readUInt32LE(4)===0),
    "f(n,a) [i=a]={i==0=>0;n%(i+1)==0=>3;i>10=>i;next i+1;}",
    mayDivideByZero("f(n,a) [i=1]={i==1 and a!=1 and n>4=>next a;i*i>n=>i;n%i==0=>1;2;}",data=>data.readUInt32LE(4)===0),
    "f(n,a)={when a==0 {n*n==4=>1;}n+1;}",
    "f(n,a)={when a==0 {n*n==4=>1;}a%(n+1);}",
    "f(n,a) [i=1]={i>7=>i;n==0=>i;n%i==0 and i>3=>n;next i+1;}",
    mayDivideByZero("f(n,a) [i=1]={i>3=>i;a/(i-1)==n=>1;next i+1;}",()=>true),
    "f(n,a) [i=1]={n==0=>i;a>i and i<10=>next i+5;n*(i+a);}",
    "f(n,a) [i=1]={n<2=>0;i==6=>i;n%i==1=>i;next i+1;}",
    "f(n,a) [i=0]={i==2=>7;i==1=>n+a;next i+1;}",
    "f(n,a) [i=4]={i==a=>n;i==0=>0;next i-1;}",
    "f(n,a) [i=1]={n<3=>a;n!=0 and a%3==2=>13;i>31=>i;next i+1;}"
  ]
  for(const op of [">",">=","<","<=","==","!="]){
    cases.push("f(n,a)={n*n"+op+"a=>n;a;}")
    cases.push("f(n,a)={a*n"+op+"n=>a;n;}")
  }
  for(const op of ["+","-","*"])for(const rhs of ["a","n","4095","4096","0xfff000"]){
    cases.push("f(n,a)={t:=n;t->t"+op+rhs+";t;}")
  }
  const values=[0,1,2,3,4,5,6,7,9,17,25,29,31,43,97,101,239,255,256,257,4095,4096,
    65534,65535,65536,65537,8000009,0x7fffffff,0x80000000,0xfffffffe,0xffffffff]
  const samples=values.flatMap((x,i)=>[[x,values[(13*i+4)%values.length]],[x,0],[x,0xffffffff]])
  let count=0,traps=0
  for(const [k,body] of cases.entries()){
    const src="buffer p[8];"+body+
      "main={got=read into p[0..8];p[0:le32]->f(p[0:le32],p[4:le32]);write from p[0..4];0;}"
    const dev=compile(src,"wasm32",{release:false})
    const inputs=samples.map(([n,a])=>{
      const data=Buffer.alloc(8)
      data.writeUInt32LE(n,0)
      data.writeUInt32LE(a,4)
      return data
    })
    const expected=inputs.map(data=>{
      try{return execute(dev,data)}
      catch(e){
        assert(e instanceof WebAssembly.RuntimeError)
        return [zeroDivisor.get(body)?.(data)?70:71,Buffer.alloc(0)]
      }
    })
    for(const target of all){
      const label=target+" loop facts "+k
      const image=Buffer.from(compile(src,target,{release:true}))
      assert(image.equals(Buffer.from(seedCompile(src,target,{release:true}))),label+" seed")
      const run=target==="wasm32"?null:machine(target,image)
      for(const [i,data] of inputs.entries()){
        const [status,out]=expected[i],where=label+" "+samples[i]
        if(status)traps++
        if(run){
          const result=run(data,{maxSteps:1000000,profile:k===0})
          assert.equal(result.status,status,where+" status")
          assert.deepEqual(result.stdout,out,where+" stdout")
          if(k===0&&target.endsWith("-arm64")&&samples[i][0]===8000009){
            assert(result.steps<6500,where+" invariant header")
            assert(result.profile.regMoves<20,where+" do not copy each operand")
          }
        }else if(status)assert.throws(()=>execute(image,data),WebAssembly.RuntimeError,where)
        else assert.deepEqual(execute(image,data),expected[i],where)
        ++count
      }
    }
  }
  console.log("ok ",count,"loop guards and checked updates,",traps,"trap cases")
}
