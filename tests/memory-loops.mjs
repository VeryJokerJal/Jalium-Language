// Independent scalar results, including narrowed temporaries and all six
// unsigned predicates. The native instruction observers also check that
// the large cases actually stop making one traversal per query.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

export function verifyMemoryLoops({all,compile,seedCompile,execute}) {
  let runs=0
  function program(source,target,writableBytes,large=false) {
    const image=Buffer.from(compile(source,target,{release:true}))
    if(seedCompile)assert(image.equals(Buffer.from(seedCompile(source,target,{release:true}))),target+" "+source)
    // These small ELF images use a second PT_LOAD, never a dynamic mapping.
    if(writableBytes!==undefined&&target.startsWith("linux-")) {
      assert.equal(image.readUInt32LE(120),1)
      assert.equal(image.readUInt32LE(160),writableBytes,target+" retained or lost a buffer")
    }
    const run=target==="wasm32"?null:machine(target,image,{large})
    return (input,expected,status=0)=>{
      ++runs
      const label=target+" "+input.length+" "+source
      if(!run&&status===71) {
        assert.throws(()=>execute(image,input),WebAssembly.RuntimeError,label)
        return
      }
      const result=run?run(input,{chunk:173}):null
      const [code,output]=result?[result.status,result.stdout]:execute(image,input)
      assert.equal(code,status,label)
      assert.deepEqual(output,Buffer.from(expected),label)
      return result
    }
  }
  const n=2063
  const data=Buffer.from(Array.from({length:n},(_,i)=>(i*73+(i>>3)*41+17)&255))
  const seed=237
  const lengths=[0,1,15,16,17,31,32,63,64,65,127,128,129,n-1,n]
  const type=word=>word?":u32":""
  const low=(word,x)=>word?x>>>0:x&255
  for(const [word1,word2,op,mask] of [
    [true,true,"^",157],[true,true,"|",255],[true,true,"^",511],
    [false,false,"^",0],[false,true,"^",79],[true,false,"|",128]
  ]) {
    const source=`buffer a[${n}];buffer b[${n}]${type(word1)};buffer c[${n}]${type(word2)};
      main={k=read; m=read into a[0..a.size];
        each i<m {b[i] -> a[i] *% 0xfffffff5 +% k;}
        each j<m {c[j] -> ((b[j] ${op} ${mask}) *% 13) -% 19;}
        s:=k; each l<m {s -> s +% c[l];} print s;0;}`
    for(const target of all) {
      const run=program(source,target,n)
      for(const length of lengths) {
        const a=data.subarray(0,length)
        let total=seed
        for(const x of a) {
          const b=low(word1,Math.imul(x,-11)+seed)
          const y=op==="^"?b^mask:b|mask
          total=(total+low(word2,Math.imul(y,13)-19))>>>0
        }
        const r=run(Buffer.concat([Buffer.from([seed]),a]),total+"\n")
        if(length===n&&target.endsWith("arm64")&&word1===word2)
          assert(r.steps<n*5,target+" missed vectorized reduction")
      }
    }
  }

  // Extra readers outside the producer/consumer pair, a nonzero lower
  // bound, an in-place update, simultaneous sources and an uneven tail.
  const visible=`buffer a[${n}];buffer b[${n}];buffer w[${n}]:u32;
    main={m=read into a[0..a.size];each i<m {b[i]->(a[i]^91) +% 13;}
      each j<m {w[j]->b[j]*%7;}
      each i in 3..m {a[i]->(a[i] +% b[i]) *% 17;}
      s:=1;each i<m {s->s +% (w[i] ^ a[i]);}
      write from b[0..m];write from a[0..m];print s;0;}`
  const b=data.map(x=>(x^91)+13)
  const a=data.map((x,i)=>i<3?x:(x+b[i])*17)
  const expected=a.reduce((s,x,i)=>s+((b[i]*7)^x),1)
  for(const target of all)
    program(visible,target)(data,Buffer.concat([b,a,Buffer.from(expected+"\n")]))

  // A later view of a temporary is also an observable reader, even
  // when every direct load belongs to a single fusible reduction.
  const viewed=`buffer a[${n}];buffer b[${n}];
    main={m=read into a[0..a.size];each i<m {b[i]->(a[i]^91) +% 13;}
      s:=0;each j<m {s->s +% b[j];} v=b[5..8];print s;print v[1];0;}`
  for(const target of all)
    program(viewed,target,2*n)(data,b.reduce((s,x)=>s+x,0)+"\n"+b[6]+"\n")

  // A shorter temporary must still trap. The accumulator can itself be
  // a producer input, and checked overflow must survive a vector prefix.
  for(const target of all) {
    const source=`buffer a[${n}];buffer b[${n}]:u32;
      main={m=read into a[0..a.size];s:=42;
        each i<m { b[i] -> a[i] +% s; }
        each j<m { s -> s + b[j]; } print s;0;}`
    const total=data.reduce((s,x)=>s+x+42,42)
    program(source,target)(data,total+"\n")
    program(source.replace(`b[${n}]`,"b[1024]").replace("a[i] +% s","a[i] +% 42"),target)(data,"",71)
    const checked=source.replace("a[i] +% s","a[i] +% 1").replace("s:=42","s:=0xffff_ff00")
    program(checked,target)(data,"",71)
    const affine=source.replace("a[i] +% s","a[i] *% 0x80000003 -% 215").replace("s + b","s +% b")
    const sum=data.reduce((s,x)=>(s+Math.imul(x,0x80000003)-215)>>>0,42)
    program(affine,target)(data,sum+"\n")
  }

  const predicates={"==":(a,k)=>a===k,"!=":(a,k)=>a!==k,"<":(a,k)=>a<k,">":(a,k)=>a>k,
                    "<=":(a,k)=>a<=k,">=":(a,k)=>a>=k}
  const block=data.subarray(0,1031)
  const keys=Buffer.from(Array.from({length:64},(_,i)=>i<3?[0,255,0][i]:(i*83)&255))
  const query=(op,ord,changed=false)=>`buffer a[1031];buffer q[64];buffer counts[64]:u32;
    main={each batch<2 {
      m=read into q[0..q.size];n=read into a[0..a.size];
      each k<m {
        ${ord?"":"key=q[k];"} s:=0;
        each i<n {when a[i]${op}${ord?"k":"key"} {s->s${ord?"+%":"+"}1;}}
        counts[k]->s;
        ${changed?"a[k]->0;":""}
      }
      each k<m {print counts[k];}
    } 0;}`
  const skew=Buffer.alloc(1031,255)
  skew[511]=17  // Only the last lane of the second block differs.
  skew.fill(0,512,768)
  for(const [op,compare] of Object.entries(predicates)) {
    for(const [ord,changed] of [[false,false],[true,false],[false,true]]) {
      if(changed&&op!=="==")continue
      const input=Buffer.concat([keys,block,keys,skew])
      let answer=""
      for(const src of [Buffer.from(block),Buffer.from(skew)]){
        for(let i=0;i<keys.length;i++){
          const key=ord?i:keys[i]
          answer+=src.reduce((s,x)=>s+Number(compare(x,key)),0)+"\n"
          if(changed)src[i]=0
        }
      }
      for(const target of all) {
        const r=program(query(op,ord,changed),target)(input,answer)
        if(!changed&&r)
          assert(r.steps<40000,target+" "+op+" "+ord+" repeated scans: "+r.steps)
      }
    }
  }
  // Exercise both sides of each dispatch threshold, the direct print
  // path and out-of-byte-range ordinals (no indexing past bin 255).
  for(const target of all) {
    const source=`buffer a[1031];main={m=read;n=read into a[0..a.size];
      each k<m {s:=0;each i<n {when a[i]>=k {s->s+1;}} print s;}0;}`
    const run=program(source,target)
    for(const m of [47,48,259]) {
      const wide=m>256
      const test=wide?program(source.replace("m=read","m=259"),target):run
      for(const count of [1023,1024]) {
        const src=skew.subarray(0,count)
        const output=Array.from({length:m},(_,k)=>src.reduce((s,x)=>s+(x>=k),0)+"\n").join("")
        test(wide?src:Buffer.concat([Buffer.from([m]),src]),output)
      }
    }
    const outside=program(source.replace("n=read into a[0..a.size]","n=1032"),target)
    outside(Buffer.from([0]),"")
    outside(Buffer.from([48]),"",71)
    if(target!=="wasm32") {
      // With the whole arena in use, the extra 4 KiB cannot be reserved.
      const full=source.replace("a[1031]","a[1610612736]").replace("a.size","1031")
      const counts=Array.from({length:48},(_,k)=>skew.reduce((s,x)=>s+(x>=k),0)+"\n").join("")
      program(full,target,undefined,true)(Buffer.concat([Buffer.from([48]),skew]),counts)
    }
  }
  // Touch disjoint pages without populating a GiB in the JS observer.
  // Run the same images under all six ISA observers and the Wasm engine.
  for(const target of all) {
    for(const [src,expected] of [
      [`buffer pad[7];buffer a[1073741824];buffer b[4]:u32;
        main={pad[6]->12;a[0]->41;a[67108864]->17;a[536870912]->7;
        a[a.size-4:le32]->0x12345678;b[3]->0xdefaced;
        print pad[6];print a[0];print a[67108864];print a[536870912];
        print a[a.size-4:le32];print a[a.size-1];print b[3];0;}`,
       "12\n41\n17\n7\n305419896\n18\n233811181\n"],
      [`buffer a[1073741824];last(v:[u8])=v[v.size-1];
        main={a[a.size-1]->42;print last(a[536870912..a.size]);0;}`,"42\n"],
      [`buffer a[268435456]:u32;list l:u32;
        main={a[a.size-1]->42;l[]->a[a.size-1];print l[0];print l.limit;0;}`,
       "42\n16777216\n"],
      [`record Pair(x,y);buffer a[134217728]:Pair;
        main={a[a.size-1]->Pair(17,25);p=a[a.size-1];print p.x+p.y;0;}`,"42\n"],
      [`buffer a[1610612736];main={a[a.size-1]->42;print a[a.size-1];0;}`,"42\n"]
    ])program(src,target,undefined,true)(Buffer.alloc(0),expected)
    const end=program(`buffer a[1073741824];main={i=a.size-4+read;
      a[i:le32]->42;print a[i];0;}`,target,undefined,true)
    end(Buffer.of(0),"42\n")
    end(Buffer.of(1),"",71)

    const hist=(op,seed)=>`buffer a[4099];buffer table[257]:u32;
      main={start=read;n=read file into a[0..a.size];
      table[17]->${seed};table[256]->123;
      each i in start..n {table[a[i]]->table[a[i]] ${op} 1;}
      each k<table.size {print table[k];}0;}`
    for(const [op,seed] of [["+",33],["+%",4294967295]]) {
      const run=program(hist(op,seed),target)
      for(const length of [0,4,1030,1031,1032,4099]){
        const a=Buffer.alloc(length,17)
        data.copy(a,281)
        const counts=new Uint32Array(257)
        counts[17]=seed
        counts[256]=123
        for(const x of a.subarray(7))++counts[x]
        run(Buffer.concat([Buffer.of(7),a]),counts.join("\n")+"\n")
      }
    }
    program(hist("+",4294967295),target)(Buffer.alloc(4097,17),"",71)
    program(`buffer a[2048];buffer freq[256]:u32;main={
      each i<2049 {freq[a[i]]->freq[a[i]]+1;}0;}`,target)(Buffer.alloc(0),"",71)
  }
  console.log("ok  fused memory loops, SIMD tails and repeated byte queries",runs)
}
