// Compare vector prefixes, untouched tails and failing ranges with the
// scalar Wasm backend, including all bytes of observable floating results.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

export function verifyNumericStreams({all,directCompile,seedCompile,execute}) {
  const integer=`buffer a[256]:u32;buffer b[256]:u32;buffer z[256];buffer t[256];
    main={n=read;seed=read;
      each i<256 {a[i]->(i*%2166136261)^seed; b[i]->(i*%77663)+%seed;
          z[i]->a[i];t[i]->b[i];}
      s:=seed;each i<n {s->s+%u32.popcount(a[i]^b[i]);} print s;
      each i<n {s->s+u32.popcount(z[i]);} print s;
      each i<n {s->s+u32.popcount(t[i]&z[i]);} print s;
      each i<n {s->s+%u32.popcount(b[i]);} print s;
      each i in 3..n {s->s+%u32.popcount(z[i]);} print s;
      each i in 5..n {s->s+u32.popcount(a[i]);} print s;
      each i<n {s->s+u32.ctz(a[i]&b[i]);} print s;
      each i<n {s->s+%u32.clz(a[i]);} print s;
      each i<n {s->s+%a[b[i]&255];} print s;
      each i<n {s->s+%t[b[i]&127];} print s;
      each i<n {s->a[s&255];} print s;
      each i<n {s->z[s&127];} print s;
      each i<n {s->(s*%1664525+%1013904223)^z[s&255];} print s;
      each i<n {s->s*%seed+%123+%a[s&127];} print s;
      each i<n {s->s*%s+%123+%a[s&127];} print s;
      each i<n {z[i]->seed+%0;} each i<n {b[i]->0xfedcba98;}
      start=seed&1;
      each i in start..n {z[start+i]->0;}
      each i in start..n {b[i+start]->seed;}
      each i<256 {print b[i];}write z;0;}`
  // Nonzero starts, reversed operands, negative strides and wraparound.
  // The final two shapes are deliberately nonlinear scalar fallbacks.
  const ramps=`buffer a[256]:u32;
    digest()={s:=0;each j<256 {s->s*%31+%a[j];}print s;0;}
    main={n=read;seed=read;step=seed*%0x8000001f;start=seed&7;
      ${["i","i+%seed","seed+%i","i-%seed","seed-%i","i*%step","step*%i",
         "i*%step+%seed","seed+%(i*%step)","seed-%(step*%i)","step*%i-%seed",
         "0xf7a0fc50-%(i*%4591)","i*%i","seed-%(i*%i)"].map(expr=>
        "each i in start..n {a[i]->"+expr+";}do digest();").join("\n")}
      0;}`
  const floats=width=>{
    const t="f"+width
    const values=width===64?["7ff0000000000001","fff8000099999999","8000000000000000","7ff0000000000000","1","7fefffffffffffff"]:
      ["7f800001","ffc01234","80000000","7f800000","1","7f7fffff"]
    return `buffer x[256]:${t};buffer y[256]:${t};
      main={n=read;seed=read;a=${t}.cast(seed);${width===32?"b=f32.cast(1.25);":"b=1.25;"}
      each i<256 {x[i]->${t}.cast(i)-a; y[i]->a;}
      ${values.map((s,i)=>`x[${i+3}]->${t}.fromBits(0x${s});`).join("")}
      each i<n {y[i]->${t}.sqrt(x[i]*b+y[i]);}
      each i<n {x[i]->(x[i]*b+x[i])*b/a;}
      each i<256 {print bits(x[i]);print bits(y[i]);${width===64?"print bits(x[i],1);print bits(y[i],1);":""}}0;}`
  }
  const views=`buffer a[288]:u32;buffer b[288];
    words(edit dst:[u32],start,n,value)={each i in start..n {dst[i]->value;}0;}
    bytes(edit dst:[u8],start,n,value)={each i in start..n {dst[i]->value;}0;}
    main={n=read;start=read;
      each i<288 {a[i]->0x12345678;b[i]->112;}
      do words(edit a[7..262],start,n,0xfc123450);
      do bytes(edit b[3..258],start,n,0xab);
      each i<288 {print a[i];}write b;0;}`
  // A fixed view may lose its two address arguments only if every
  // caller agrees. Keep the small view and the mixed callers dynamic.
  // Check all words and surrounding sentinels, including empty ranges.
  const fixedViews=`buffer prefix[3];buffer a[255]:u32;buffer b[255];buffer c[17]:u32;
    stamp(edit dst:[u32])?={
      dst.size==0=>fail 75;
      dst[0]->0x76543210;81;
    }
    paint(edit dst:[u32],n)?={
      dst.size<2=>fail 75;
      n>dst.size=>fail 77;
      each i<n {dst[i]->0xabcdef01;}
      n;
    }
    dye(edit dst:[u8],n)={each i<n {dst[i]->0x1234;}dst.size;}
    get(src:[u32],i)=src[i]+%src.size;
    multiple(edit dst:[u32],v)?={
      dst.size==0=>fail 75;
      dst[0]->v;dst[0]+%dst.size;
    }
    tooSmall(src:[u32])?={src.size<18=>fail 77;src[17];}
    main={
      n=read;v=read;prefix[2]->83;c[0]->n;c[1]->n%255;
      print paint(edit a,c[0])?;print dye(edit b,n);
      print get(a,0);print get(a,c[1]);
      do stamp(edit a)?;print a[0];print stamp(edit a)?;print a[0];
      print paint(edit a,256) catch e=>e;
      print multiple(edit a,v)?;
      print multiple(edit c,n)?;
      print multiple(edit a[2..19],n)?;
      print multiple(edit c[0..0],v) catch e=>e;
      print tooSmall(c) catch e=>e;
      c[5]->v;print c[5];b[5]->0xabcdef;print b[5];
      write prefix;each i<255 {print a[i];}write b;
      each i<17 {print c[i];}0;
    }`
  const subscripts=`buffer a[270]:u32;buffer b[281]:f64;buffer raw[260];
    calc(edit dst:[u32],src:[f64],data:[u8],i,j)={
      old=dst[i];v=src[j+i];t=data[i];print old;print t;
      dst[j]->dst[i]+%t+%bits(v,1);
      dst[j]+%bits(src[i]);
    }
    main={i=read;j=read;
      each k<260 {a[k]->k*%0x11111111;b[k]->f64.cast(k)*0.125;raw[k]->k*%71;}
      print calc(edit a[5..260],b[17..272],raw[4..259],i,j);
      print a[5+j];0;}`
  const bits=`buffer a[9]:u32;buffer b[10]:u32;
    mark(start,stop,step) [j=start]={
      j>=stop=>0;
      a[j>>5]->a[j>>5]|(1<<(j&31));
      k=j>>5;
      b[k]->b[k]&(0xffffffff^(1<<(j&31)));
      next j+%step;
    }
    main={
      n=read;v=read;
      each i<10 {b[i]->0xffffffff;}
      do mark(0,n,3);do mark(v,n,1);do mark(n,n+1,5);
      a[n>>5]->a[n>>5]^(1<<(v&31));
      b[v>>5]->b[v>>5]&(1<<(n&31));
      a[n>>5]->b[n>>5]|(1<<(v&31));
      b[n>>5]->b[v>>5]^(1<<(v&31));
      each i<9 {print a[i];print b[i];}print b[9];0;
    }`
  const progression=`buffer pre[9];buffer a[7]:u32;buffer b[8]:u32;
    stride(first,end,step) [j=first]={
      j>=end=>j;
      a[j>>5]->a[j>>5]|(1<<(j&31));
      next j+%step;
    }
    through(first,end,step) [j=first]={
      j>end=>0;
      b[j>>5]->b[j>>5]|(1<<(j&31));
      next j+%step;
    }
    main={n=read;d=read;
      // Large wrapping strides can re-enter a word at a smaller bit.
      // The overflow cases must keep the final cursor and every OR.
      print stride(11,n,0xfffffffd);
      print stride(7,n,0x20000002);
      print stride(2,n,0x40000000);
      print stride(n,n,0);
      // Exiting a local recurrence must still assign its result.
      each k<3 {
        step=(k+1)*(d+1);
        finish [j=k]={
          j>=n=>j;
          a[j>>5]->a[j>>5]|(1<<(j&31));
          next j+%step;
        };
        print finish;
      }
      do through(n+1,n,0);
      do through(0,n,1);do through(17,n,d+1);
      do through(21,n,0xfffffff9);
      print stride(n,n,1);print stride(36,n,33);
      print stride(0,n,d+1);print stride(2,n,1);
      each i<7 {print a[i];print b[i];}print b[7];0;}`
  const pair=`buffer gap[3];buffer a[260]:u32;buffer b[260]:u32;
    load(data:[u32],k)=data[k]^data[k+%1];
    nested(data:[u32],k,j)=j+%(data[k]+%data[k+%1]);
    separate(x:[u32],y:[u32],k)=x[k]^y[k+%1];
    main={i=read;j=read;
      each k<260 {a[k]->k*%0x32101051;b[k]->k*%0x12489;}
      print load(a[3..259],i);
      print nested(a[1..257],i,j);
      print separate(a[1..257],b[3..259],i);
      0;}`
  const windows=`buffer gap[3];buffer a[290]:u32;buffer b[290]:u32;
    buffer x[290];buffer y[290];
    main={n=read;off=read;start=off&3;
      each i<290 {
        a[i]->(i*%0xfede1237)^off;b[i]->i*%881;
        x[i]->(i*%37)^off;y[i]->(i-%75)*%39;
      }
      each i in start..n {b[i]->a[off+%i]|a[3+i]|a[17+%i]|a[i+%13]|a[i];}
      each i in start..n {
        a[i]->b[i+off]|a[4+%i]|b[i]|a[6+i]|a[i+%7]|b[i+1]|b[i+%13]|a[2+i]|b[3+%i]|b[i+%5];
      }
      each i<n {a[i]->((b[i]+%a[i+off])^b[i+4])&a[i+%1];}
      each i in start..n {x[i]->((x[off+i]-%y[i])*%x[i+%2])^y[i+1];}
      each i<n {y[i]->((y[i]^x[i])|x[i])&y[i];}
      each i<290 {print a[i];print b[i];}write x;write y;
      back=0xffffffff;
      each i in 1..n {x[i]->x[i+%back]^y[i];}
      each i in 1..n {a[i]->a[back+%i]+%b[i];}
      each i<n {print a[i];}write x;0;}`
  const ranks=`buffer pad[3];buffer bitsIn[256]:u32;buffer rank[560]:u32;
    prefix(edit out:[u32],base,n,seed)={total:=seed;
      each i<n {
        at=(base+%i)<<1;v=~bitsIn[i];
        out[at]->total;out[at+%1]->v;total->total+%u32.popcount(v);
      }total;}
    plain(edit out:[u32],start,n)={total:=771;
      each i in start..n {
        at=i<<1;v=bitsIn[i];
        out[at]->total;out[at+%1]->v;total->total+%u32.popcount(v);
      }total;}
    main={n=read;off=read;
      each i<256 {bitsIn[i]->(i*%0x21ebd13)^0x11225;}
      each i<560 {rank[i]->0x1234ffff;}
      print prefix(edit rank[3..559],off,n,0xffffffe7);
      each i<560 {print rank[i];}
      print plain(edit rank[1..519],off,n);
      each i<560 {print rank[i];}0;}`
  const wordRanks=`buffer start[3];buffer input[257]:u32;buffer out[286]:u32;
    main={n=read;b=read;total:=0xfffffff2;
      each i<257 {input[i]->(i*%0x34567)^0x7654321;}
      each i<286 {out[i]->0x6f1211;}
      each i<n {out[i]->total;total->total+%u32.popcount(input[i]);}
      print total;each w in out {print w;}
      each i in 1..n {out[b+%i]->total;total->total+%u32.popcount(~input[i]);}
      print total;each w in out {print w;}
      each i in 8..n {out[i+%12]->total;total->total+%u32.popcount(input[i]);}
      print total;each w in out {print w;}
      // Aliasing, a mutable offset and a checked sum keep scalar order.
      each i<n {input[i+%1]->total;total->total+%u32.popcount(input[i]);}
      print total;each w in input {print w;}
      offset:=1;
      each i<7 {out[offset+%i]->offset;offset->offset+%u32.popcount(input[i]);}
      print offset;
      checked:=31;
      each i<n {out[i]->checked;checked->checked+u32.popcount(~input[i]);}
      print checked;each w in out {print w;}0;}`
  const quotients=`buffer b[257]:u32;buffer t[256]:u32;buffer bytes[256];
    direct(top,begin,end)={s:=0;each i in begin..end {s->s+top/b[i];}s;}
    lookup(top,begin,end)={s:=1;each i in begin..end {s->s+%t[((top/b[i])-%1)>>1];}s;}
    main={
      n=read;v=read;top=181+v;
      each i<256 {b[i]->1+(i&127);t[i]->(i*%0xfedcba79)^v;bytes[i]->i*%191;}
      print direct(top,v,n);print lookup(top,v,n);
      s:=0;
      each i<n {s->s+bytes[top/b[i]];}print s;
      each i<n {s->s+%t[(511/b[i])>>1];}print s;
      each i<n {s->s+%bytes[(top/b[i])-%1];}print s;
      each i<n {s->s+%s/b[i];}print s;0;
    }`
  let checks=verifyCastArrays({all,directCompile,seedCompile})+verifyBitRows({all,directCompile,seedCompile})
  checks+=verifyRecordWrites({all,directCompile,seedCompile,execute})
  checks+=verifySliceRecords({all,directCompile,seedCompile,execute})
  checks+=verifyWordCounters({all,directCompile,seedCompile,execute})
  checks+=verifyRankFolds({all,directCompile,seedCompile,execute})
  checks+=verifyWalks({all,directCompile,seedCompile,execute})
  checks+=verifyFloatSweeps({all,directCompile,seedCompile,execute})
  checks+=verifyBitSchedules({all,directCompile,seedCompile})
  // Exercise register leaves, computed operands, a non-contiguous mask
  // and a control-flow join. JavaScript shifts also use the low five bits.
  const fields=[
    ["part(x)", x=>(x>>>13)&0x3fff],
    ["~(x>>7)", x=>~(x>>>7)],
    ["((x+%7)>>12)&0x1fff", x=>((x+7)>>>12)&0x1fff],
    ["((x&0xff00)>>8)", x=>(x&0xff00)>>>8],
    ["(x>>3)&0x55aa", x=>(x>>>3)&0x55aa],
    ["(x&0x7fff)>>19", x=>(x&0x7fff)>>>19],
    ["y&31", x=>((x&1)?x>>>7:x)&31],
  ]
  for(let i=0;i<32;i++) {
    const j=(i*13+17)%32, mask=0xffffffff>>>i
    fields.push([`(x<<${i+32})>>${j}`, x=>(x<<(i+32))>>>j],
      [`(x>>${j+32})&${mask}`, x=>(x>>>(j+32))&mask],
      [`(x&${mask})>>${j}`, x=>(x&mask)>>>j])
  }
  const extract=`part(x) pure = (x>>13)&0x3fff;
    main={x=(read<<24)|(read<<16)|(read<<8)|read;
      y={(x&1)==0=>x; x>>7;};
      ${fields.map(([expr])=>"print 0|"+expr+";").join("\n")}
      0;}`
  for(const target of all.filter(t=>t.endsWith("arm64"))) {
    const image=Buffer.from(directCompile(extract,target,{release:true}))
    if(seedCompile)assert(image.equals(Buffer.from(seedCompile(extract,target,{release:true}))),target)
    const opcodes=[]
    for(let i=0;i+4<=image.length;i+=4)opcodes.push(image.readUInt32LE(i))
    assert(opcodes.some(w=>((w&0xfffffc00)>>>0)===0x530d6800),target+" UBFX #13,#14")
    assert(opcodes.some(w=>((w&0xffe0ffe0)>>>0)===0x2a2003e0),target+" MVN")
    const run=machine(target,image)
    for(const x of [0,1,2,31,32,0x80000000,0x7fffffff,0xffffffff,0x9e3779b9,0xa5a55a5a]) {
      const input=Buffer.alloc(4)
      input.writeUInt32BE(x)
      const r=run(input)
      assert.equal(r.status,0)
      assert.deepEqual(r.stdout.toString().trim().split("\n").map(Number),
        fields.map(([,value])=>value(x)>>>0),target+" bit fields "+x)
      checks+=fields.length
    }
  }
  // These loops share no knowledge of the source values with the
  // compiler. Include starts, tails, repeated reads, both kinds of
  // reduction, same-index writes, and expressions that must fall back.
  const rgb="((x&255)*77+((x>>8)&255)*150+((x>>16)&255)*29+128)>>8"
  const packed=`buffer a[256]:u32;buffer b[256]:u32;
    main={n=read;seed=read;start=seed&7;
      each i<256 {a[i]->(i*%0x9e3779b9)^seed;b[i]->(i+%seed)*%0x85ebca6b;}
      s:=0xfffffff0;
      each i<n {s->s+%((a[i]>>13)+%(a[i]>>17)+%(a[i]>>25));}print s;
      ${[rgb,"((x>>24)&255)*255+((x>>16)&255)*255+(x&255)*255",
        "(~(x>>13))+%(~(x<<3))+%(~(x>>5))","(x<<31)+%x+%x+%(~(x>>31))",
        "(x>>1)+%((x>>2)+%((x>>3)+%(x>>4)))","x+%(x<<7)+%x+%(x<<7)",
        "(x>>17)+%(x>>17)+%(~(x>>31))+%(~(x>>17))","~(x+%(x>>27))",
        "(~(x<<3))+%(x>>1)+%(~(x<<8))+%(x>>3)+%(~x)",
        "((x>>8)&255)*%157+%((x>>8)&255)*%99","((x>>24)+127)>>8",
        "(((x>>20)&1023)*%54+%((x>>10)&1023)*%183+%(x&1023)*%19)>>8",
        "(x<<35)+%(x>>32)+%((x>>13)&8191)","(x>>7)*%seed",
        "u32.ctz(x^(b[i]>>3))+%u32.clz(x|3)","u32.popcount(~(x>>34))",
        "(x>>3)+%u32.popcount(b[i]&seed)","(x>>7)^((x^seed)*%11)",
        "(x>>7)^s","(x>>9)^i","(x>>11)^(b[i]>>seed)",
        "((x>>12)+%seed)+%((x>>10)^31)+%((x>>4)*%17)+%((x>>16)|77)+%((x>>24)&3)"
      ].map(e=>"each i in start..n {x=a[i];s->s+%("+e+");}print s;").join("\n")}
      each i in start..n {x=a[i];a[i]->${rgb};}
      each i<256 {s->s*%31+%a[i];}print s;
      each i<n {b[i]->(a[i]<<16)+%u32.popcount(b[i]^(a[i]>>2));}
      each i<256 {s->s*%31+%b[i];}print s;
      each i<n {a[i]->u32.popcount((b[i]>>7)|a[i]);}
      each i<256 {s->s*%31+%a[i];}print s;
      0;}`
  for(const [source,vector] of [[integer,0x4e205863],[floats(64),0x6ee1fa10],[floats(32),0x6ea1fa10],
      [views,0x8b07026a],[fixedViews,0xaa0903ea],[subscripts,0x6b41087f],[bits,0x0a250084],[quotients,0x1ac308c3],
      [progression,0x1ac320e9],[pair,0x29401023],[ramps,0x4e1c1d20],
      [wordRanks,0x3c810540],[windows,0x4c9f2000],[ranks,0x4c9f8940],[packed,0x6f2f1414]]) {
    const reference=directCompile(source,"wasm32",{release:false})
    const sizes=[0,1,7,8,9,15,16,17,31,32,33,63,64,65,95,96,97,127,128,129,175,176,177,191,192,193,254,255]
    if(source===progression)sizes.push(12,13,14,36,37,98,99,111,112,223,224,225)
    const cases=sizes.map(n=>{
      const input=Buffer.of(n,n%3?13:0)
      if(source===subscripts&&input[0]+input[1]>=255||source===progression&&n>224||source===pair&&n===255) {
        assert.throws(()=>execute(reference,input),WebAssembly.RuntimeError)
        return [input,null]
      }
      return [input,execute(reference,input)]
    })
    for(const target of all) {
      const image=Buffer.from(directCompile(source,target,{release:true}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(source,target,{release:true}))),target)
      if(target.endsWith("arm64")){
        const word=Buffer.alloc(4); word.writeUInt32LE(vector)
        assert(image.includes(word),target+" missing vector body "+vector.toString(16))
        if(source===windows) {
          word.writeUInt32LE(0xad401604)
          assert(image.includes(word),target+" ten checked windows")
        }
        if(source===progression) {
          word.writeUInt32LE(0x6b050c00)
          assert(image.includes(word),target+" eight ordered bitmap hits")
        }
        if(source===packed) {
          word.writeUInt32LE(0x6f271410)
          assert(image.includes(word),target+" independent shifted sums")
        }
        if(source===packed&&target==="macos-arm64") {
          for(const op of [0x6e9e9414,0x6f383690,0x6f382694]) {
            word.writeUInt32LE(op)
            assert(image.includes(word),target+" missing packed word operation "+op.toString(16))
          }
        }
        if(source===ramps) {
          word.writeUInt32LE(0xac820540)
          assert(image.includes(word),target+" paired progression stores")
        }
        if(source===integer&&target==="macos-arm64") {
          word.writeUInt32LE(0x4e2058e7) // CNT V7.16B, V7.16B on the second cursor
          assert(image.includes(word),"independent upper half of the bit-count loop")
        }
      }
      const run=target==="wasm32"?null:machine(target,image)
      for(const [input,expected] of cases) {
        if(expected===null) {
          if(run)assert.equal(run(input).status,71,target+" view bounds")
          else assert.throws(()=>execute(image,input),WebAssembly.RuntimeError)
          checks++
          continue
        }
        const r=run?.(input)
        const actual=r?[r.status,r.stdout]:execute(image,input)
        const label=target+" "+input[0]+" "+vector.toString(16)
        assert.equal(actual[0],expected[0],label)
        assert.equal(Buffer.compare(actual[1],expected[1]),0,label+" mismatch at byte "+
          expected[1].findIndex((v,i)=>actual[1][i]!==v))
        checks++
      }
    }
  }
  // The first invalid index must trap before evaluating a failing RHS.
  // A failing RHS at a valid index still reports division by zero.
  for(const [action,bad] of [
    ["dst[i]->1;dst[i]",71],
    ["dst[i]->7/(i-%17);0",71],
    ["dst[i]->7/(i-%16);0",70],
    ["each j<i {dst[j]->i;}i",71]
  ]) {
    const src=`buffer a[17]:u32; test(edit dst:[u32],i)={${action};}
      main={x=read;do test(edit a,x);0;}`
    for(const target of all.filter(t=>t!=="wasm32")) {
      const image=Buffer.from(directCompile(src,target,{release:true}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(src,target,{release:true}))),target)
      const run=machine(target,image)
      const scalar=machine(target,Buffer.from(directCompile(src,target,{release:false})))
      for(const i of [0,1,7,8,15,16,17,18,255]) {
        const input=Buffer.of(i), expected=scalar(input).status
        if(i===(bad===70?16:18))assert.equal(expected,bad)
        if(i===17&&action.includes("i-%17"))assert.equal(expected,71)
        assert.equal(run(input).status,expected,target+" fixed view trap "+action+" "+i)
        checks++
      }
    }
  }
  const wide=`buffer a[1024]:u32;buffer b[1024]:u32;buffer z[1024];buffer t[1024];
    main={n=read*256+read;seed=read;
      each i<1024 {a[i]->(i*%2166136261)^seed; b[i]->(i*%77663)+%seed;
        z[i]->a[i];t[i]->b[i];}
      s:=seed;each i<n {s->s+%u32.popcount(a[i]^b[i]);} print s;
      each i<n {s->s+u32.popcount(z[i]);} print s;
      each i<n {s->s+u32.popcount(t[i]&z[i]);} print s;
      each i<n {s->s+%u32.popcount(b[i]);} print s;
      each i in 3..n {s->s+u32.popcount(b[i]|a[i]);} print s;0;}`
  const scalar=directCompile(wide,"wasm32",{release:false})
  for(const target of all.filter(t=>t.endsWith("x64"))) {
    const image=Buffer.from(directCompile(wide,target,{release:true}))
    if(seedCompile)assert(image.equals(Buffer.from(seedCompile(wide,target,{release:true}))),target)
    const run=machine(target,image)
    for(const n of [3,63,64,67,255,256,935,1024,1025]) {
      const input=Buffer.of(n>>8,n&255,217)
      const expected=n<=1024?execute(scalar,input):null
      const vectors=[n*4,n,n,n*4,(n-3)*4].filter(x=>x>=256&&n<=1024)
      for(const popcnt of [false,true]) {
        const r=run(input,{profile:true,popcnt})
        assert.equal(r.profile.cpuid??0,vectors.length,target+" dispatch "+n)
        assert.equal(r.profile.popcounts??0,popcnt?vectors.reduce((s,x)=>s+8*Math.floor(x/64),0):0)
        assert.equal(r.status,expected?expected[0]:71)
        if(expected)assert.deepEqual(r.stdout,expected[1])
        checks++
      }
    }
  }
  // A checked floating recurrence can retain several live pairs at
  // once. Compare every bit after the scalar tail, including exceptions.
  const recurrent=`buffer input[96]:f64;
    forward(src:[f64],lo,n,x:f64)? noalloc = {
      p:= -1.0;d:=0.0;bound:=0.0;
      each j in lo..n {
        f=src[j];
        bound->bound*0.75+f64.abs(f);
        d->d*x+p;p->p*x+f;
      }
      print bits(p);print bits(p,1);print bits(d);print bits(d,1);
      print bits(bound);print bits(bound,1);0;
    }
    reverse(src:[f64],lo,n,top,x:f64,y:f64)? noalloc = {
      p:=1.0;q:=0.0;d:=0.0;e:=0.0;bound:=0.0;
      each j in lo..n {
        f=src[top-1-j];
        bound->bound*0.5+f64.abs(f);
        dd=d*x-e*y+p;e->d*y+e*x+q;d->dd;
        pp=p*x-q*y+f;q->p*y+q*x;p->pp;
      }
      print bits(p);print bits(p,1);print bits(q);print bits(q,1);
      print bits(d);print bits(d,1);print bits(e);print bits(e,1);
      print bits(bound);print bits(bound,1);0;
    }
    step(src:[f64],n,first,delta,scale:f64)? noalloc = {
      i:=first;
      a:=1.0;b:=0.0;
      each j<n {
        i->i+%delta;
        f=src[i]*scale;
        b->b*0.5+a;a->a*0.5+f;
      }
      print i;
      print bits(a);print bits(a,1);print bits(b);print bits(b,1);0;
    }
    main={
      op=read; n=read;lo=read;end=read;bad=read;
      each j<96 {input[j]->f64.cast(j*17)*0.125-43.75;}
      when bad<96 {badValue={
        bad%4==0=>f64.fromBits(0xfff00000000000ab);
        bad%4==1=>f64.fromBits(0x8000000000000000);
        bad%4==2=>f64.fromBits(0xfff0000000000000);
        f64.fromBits(0x0000000000000001);
      };input[bad]->badValue;}
      op==0=>forward(input[2..90],lo,n,-0.875) catch err=>err;
      op==1=>reverse(input[2..90],lo,n,end,-0.375,0.5) catch err=>err;
      delta={op==2=>1;op==3=>0xffffffff;op==4=>2;0;};
      start={op==2=>lo-%1;end;};
      step(input[2..90],n,start,delta,-0.625) catch err=>err;
    }`
  {
    const scalar=directCompile(recurrent,"wasm32",{release:false})
    const cases=[]
    for(const op of [0,1,2,3,4,5]){
      for(const n of [0,1,2,3,4,5,7,15,16,17,31,64,87,88,89]){
        const end=op===4?1:88
        for(const bad of [255,4,5,6,7]){
          const input=Buffer.of(op,n,0,end,bad)
          let result=null
          try{result=execute(scalar,input)}catch(e){assert(e instanceof WebAssembly.RuntimeError)}
          cases.push([input,result])
        }
      }
    }
    for(const [op,n,lo,end] of [[0,88,3,0],[0,7,9,0],[1,25,4,26],[1,5,1,2],[1,20,2,93],[2,12,6,0],[3,22,0,21]]) {
      const input=Buffer.of(op,n,lo,end,255)
      let result=null
      try{result=execute(scalar,input)}catch(e){assert(e instanceof WebAssembly.RuntimeError)}
      cases.push([input,result])
    }
    for(const target of all.filter(t=>t.endsWith("arm64"))){
      const image=Buffer.from(directCompile(recurrent,target,{release:true}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(recurrent,target,{release:true}))),target+" recurrence seed")
      const marker=Buffer.from("df7868fc","hex")
      let prefixes=0
      for(let j=image.indexOf(marker);j>=0;j=image.indexOf(marker,j+4))prefixes++
      assert.equal(prefixes,3,target+" floating recurrences")
      const run=machine(target,image)
      for(const [input,expected] of cases) {
        const r=run(input),label=target+" recurrence "+input.toString("hex")
        if(expected)assert.deepEqual([r.status,r.stdout],expected,label)
        else assert.equal(r.status,71,label)
        checks++
      }
    }
  }
  // Reject a complete SIMD group before its first store, then run
  // through the original call so even the partial output is identical.
  for(const width of [32,64]) {
    const wide=width===64,t="f"+width,extra=wide?",1":""
    const invalid=wide?["bff0000000000000","7ff0000000000000","fff0000000000000",
      "7ff0000000001234","8000000000000000"]:["bf800000","7f800000","ff800000","7f801234","80000000"]
    const mask=wide?"0x7ff00000":"0x7f800000"
    const root=`buffer x[96]:${t};buffer y[96]:${t};
      checked(v:${t})? noalloc={
        v<${t}.cast(0) or (bits(v${extra})&${mask})==${mask}=>fail 65;
        ${t}.sqrt(v);
      }
      apply(n)? noalloc={
        each i<n {v=checked(x[i])?;y[i]->v;}
        0;
      }
      main={
        n=read;j=read;bad=read;
        each i<96 {x[i]->${t}.cast(i);y[i]->${t}.cast(779);}
        badValue={${invalid.map((bits,i)=>`bad==${i}=>${t}.fromBits(0x${bits});`).join("")}${t}.cast(9);};
        x[j]->badValue;
        print apply(n) catch e=>e;
        each i<96 {print bits(y[i]);${wide?"print bits(y[i],1);":""}}0;
      }`
    const ref=directCompile(root,"wasm32",{release:false})
    const inplace=root.replace("checked(x[i])?;y[i]->v",
      "checked(x[i]*"+t+".cast(2)+x[i])?;x[i]->v").replaceAll("bits(y[i]","bits(x[i]")
    const inplaceRef=directCompile(inplace,"wasm32",{release:false})
    const marker=Buffer.alloc(4)
    marker.writeUInt32LE(wide?0x7e70f800:0x6e30f800)
    for(const target of all.filter(t=>t.endsWith("arm64"))) {
      const image=Buffer.from(directCompile(root,target,{release:true}))
      assert(image.includes(marker),target+" missing checked root "+width)
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(root,target,{release:true}))),target)
      const other=root.replace("v<","v<=")
      assert(!Buffer.from(directCompile(other,target,{release:true})).includes(marker))
      const run=machine(target,image)
      for(const j of [0,1,7,8,9,15,16,17,31,32,47,63,64,79,80,94,95]) {
        for(let bad=0;bad<=invalid.length;bad++) {
          const input=Buffer.of(bad===5?j:96,j,bad)
          const r=run(input)
          assert.deepEqual([r.status,r.stdout],execute(ref,input),target+" checked root "+width+" "+input.toString("hex"))
          checks++
        }
      }
      const update=Buffer.from(directCompile(inplace,target,{release:true}))
      if(seedCompile)assert(update.equals(Buffer.from(seedCompile(inplace,target,{release:true}))),target)
      assert(update.includes(marker),target+" missing in-place checked root "+width)
      const inPlaceRun=machine(target,update)
      for(const j of [0,9,17,31,32,55,71,89]) {
        const input=Buffer.of(93,j,j%4)
        const r=inPlaceRun(input)
        assert.deepEqual([r.status,r.stdout],execute(inplaceRef,input),target+" checked in-place "+j)
        checks++
      }
    }
  }
  // A discarded load is still checked. Exercise fixed owners, two
  // differently sized subviews, u32 and byte addressing and a later
  // live load, including the first invalid subscript for each case.
  const hint=`buffer a[64]:u32;buffer b[80];
    probe(words:[u32],bytes:[u8],i,j)={
      do words[i];do bytes[j];words[0]+%bytes[0];
    }
    main={
      i=read;j=read;k=read;l=read;
      a[7]->4000;b[9]->73;
      do a[i];do b[j];
      print probe(a[7..55],b[9..74],k,l);0;
    }`
  const hintReference=directCompile(hint,"wasm32",{release:false})
  for(const target of all) {
    const image=Buffer.from(directCompile(hint,target,{release:true}))
    if(seedCompile)assert(image.equals(Buffer.from(seedCompile(hint,target,{release:true}))),target)
    const run=target==="wasm32"?null:machine(target,image)
    for(const [a,b,i,j,expected] of [[0,0,0,0,4],[63,79,47,64,4],[64,0,0,0,0],
        [0,80,0,0,1],[0,0,48,0,2],[0,0,0,65,3]]) {
      const input=Buffer.of(a,b,i,j)
      const r=run?.(input,{profile:true})
      if(expected===4) {
        const scalar=execute(hintReference,input)
        assert.deepEqual(r?[r.status,r.stdout]:execute(image,input),scalar)
      } else {
        assert.throws(()=>execute(hintReference,input),WebAssembly.RuntimeError)
        if(r)assert.equal(r.status,71,target+" discarded load bounds")
        else assert.throws(()=>execute(image,input),WebAssembly.RuntimeError)
      }
      if(target.endsWith("arm64"))assert.equal(r.profile.prefetches??0,expected,target+" hint count")
      checks++
    }
  }
  // Both masks read the same allocation. Only the reachable range
  // changes. A lookahead group must fit entirely in the remaining keys.
  for(const words of [false,true]){
    const length=words?4194304:16777216
    const src=`buffer table[${length}]${words?":u32":""};buffer keys[256]:u32;
      main={
        n=read;mode=read;sum:=read;
        each i<256 {
          k=(i*%0x9e3779b9)^sum;keys[i]->k;
          table[k&${length/2-1}]->i;
          table[k&${length-1}]->255-i;
        }
        when mode==0 {each i<n {sum->sum+%table[keys[i]&${length/2-1}];}}
        when mode!=0 {each i<n {sum->sum+%table[keys[i]&${length-1}];}}
        print sum;0;
      }`
    const ref=directCompile(src,"wasm32",{release:false})
    const inputs=[15,16,159,160,163,164,167,168,175,176,191,192,255].flatMap(n=>
      [0,1].map(mode=>Buffer.of(n,mode,n^19)))
    const reference=inputs.map(input=>execute(ref,input))
    for(const target of all.filter(t=>t.endsWith("arm64"))){
      const image=Buffer.from(directCompile(src,target,{release:true}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(src,target,{release:true}))),target)
      const run=machine(target,image)
      for(const [i,input] of inputs.entries()){
        const [n,mode]=input
        const actual=run(input,{profile:true})
        const label=target+" masked gather "+words+"/"+n+"/"+mode
        assert.deepEqual([actual.status,actual.stdout],reference[i],label)
        const step=target==="macos-arm64"?4:16
        const hits=target==="macos-arm64"&&!mode?0:Math.max(0,Math.floor((n-160)/step))*step
        assert.equal(actual.profile.prefetches??0,hits,label)
        checks++
      }
    }
  }
  // Interleaved ranks also work for arbitrary bitmaps. Include a
  // non-prime mapping, a guarded low-key arm, short views and late errors.
  const lookup=`buffer gap[3];buffer directory[71]:u32;buffer query[774]:u32;buffer out[774]:u32;
    answer(edit dst:[u32],d:[u32],points:[u32])={
      each i,n in points {
        bit=(n-%7)>>3;
        at=(bit>>5)<<1;
        value={
          n<23=>n+%700;
          d[at]+%u32.popcount(d[at+%1]&(0xffffffff>>((~bit)&31)));
        };
        dst[i]->value;
      }0;}
    main={n=read*256+read;mode=read;where=read;
      each i<71 {directory[i]->0xffffffff-%(i*%0x735bef23);}
      each i<774 {out[i]->234;ifill=(i*%1297)%8100;query[i]->ifill+32;}
      when mode==1 {query[1+where]->where&15;}
      when mode==2 {query[1+where]->0xffffffff;}
      when mode==3 {query[1+where]->7943;}
      skip={mode==4=>1;0;};
      do answer(edit out[3..3+n-skip],directory[3..68],query[1..1+n]);
      each i<774 {print out[i];}0;}`
  for(const target of all.filter(t=>t.endsWith("arm64"))) {
    const image=Buffer.from(directCompile(lookup,target,{release:true}))
    if(seedCompile)assert(image.equals(Buffer.from(seedCompile(lookup,target,{release:true}))),target)
    const run=machine(target,image)
    const slow=machine(target,Buffer.from(directCompile(lookup,target,{release:false})))
    for(const [n,mode,where] of [[0,0,0],[135,0,0],[136,0,0],[137,0,0],[231,0,0],[232,0,0],[233,0,0],[768,0,0],
        [768,1,0],[768,1,7],[768,1,250],[768,2,0],[768,2,5],[768,2,224],
        [768,2,231],[768,3,8],[768,4,2]]) {
      const input=Buffer.of(n>>>8,n,mode,where)
      const actual=run(input,{profile:true}),expected=slow(input)
      const label=target+" rank lookup "+[n,mode,where]
      assert.equal(actual.status,expected.status,label)
      assert(actual.stdout.equals(expected.stdout),label)
      if(mode<2&&n>=136)assert(actual.profile.prefetches>=8,label+" vector group")
      if(mode===4||n<136)assert.equal(actual.profile.prefetches??0,0,label+" short range")
      if(mode===1&&where===0)assert(actual.profile.prefetches>8,label+" restart after small key")
      checks++
    }
  }
  const invalid=`buffer a[192]:u32;
    fill(edit dst:[u32],n)={each i<n {dst[i]->0;}0;}
    main={n=read;do fill(edit a[18..136],n);0;}`
  assert.throws(()=>directCompile(ranks.replace("rank[3..559]","bitsIn[1..255]"),
    "macos-arm64",{release:true}),/view conflicts/)
  // An empty interval ignores a bad offset. Wrapping offsets can
  // become valid at the first index. Other faults must report the
  // same trap, including when a checked sum fails before an overrun.
  const rankEdges=`buffer words[69]:u32;buffer output[65]:u32;
    main={n=read;where=read;start=read;checked=read;
      each i<69 {words[i]->0xffffffff;}
      base={where==255=>0xffffffff;where;};
      total:=0xfffffff1;
      checked!=0=>{
        each i in start..n {output[i]->total;total->total+u32.popcount(words[i]);}
        print total;0;
      }
      each i in start..n {output[i+%base]->total;total->total+%u32.popcount(words[i]);}
      print total;each v in output {print v;}0;}`
  for(const target of all.filter(t=>t.endsWith("arm64"))) {
    const image=Buffer.from(directCompile(rankEdges,target,{release:true}))
    if(seedCompile)assert(image.equals(Buffer.from(seedCompile(rankEdges,target,{release:true}))),target)
    const run=machine(target,image)
    const scalar=machine(target,Buffer.from(directCompile(rankEdges,target,{release:false})))
    for(const args of [[0,255,0,0],[61,4,0,0],[62,4,0,0],[65,0,0,0],[66,0,0,0],
                       [66,255,1,0],[67,255,1,0],[64,255,0,0],[70,0,0,1],[70,0,66,1]]) {
      const data=Buffer.from(args),actual=run(data),expected=scalar(data)
      assert.equal(actual.status,expected.status,target+" inclusive rank boundary "+args)
      assert(actual.stdout.equals(expected.stdout),target+" shifted rank output "+args)
      checks++
    }
  }
  const shortRanks=ranks.replace("rank[3..559]","rank[3..100]")
  for(const target of all.filter(t=>t.endsWith("arm64"))) {
    const image=directCompile(invalid,target,{release:true})
    assert.equal(machine(target,Buffer.from(image))(Buffer.of(119)).status,71)
    const run=machine(target,Buffer.from(directCompile(shortRanks,target,{release:true})))
    assert.equal(run(Buffer.of(48,0)).status,0,target+" final pair fits")
    assert.equal(run(Buffer.of(49,0)).status,71,target+" truncated final pair")
    assert.equal(run(Buffer.of(46,3)).status,71,target+" shifted final pair")
    checks+=4
  }
  // A failed group must restart at its first element. A later zero
  // divisor must not hide an earlier bad lookup or a checked overflow.
  for(const [expr,init] of [["t[((top/b[i])-%1)>>1]",0],["bytes[top/b[i]]",0],["top/b[i]",4294967245]]) {
    const src=`buffer t[8]:u32;buffer bytes[16];buffer b[32]:u32;
      main={
        top=read;bad=read;zero=read;each j<32 {b[j]->16;}
        b[bad]->1;b[zero]->0;
        s:=${init};each i<32 {s->s+${expr};}print s;0;}`
    for(const target of all.filter(t=>t.endsWith("arm64"))) {
      const release=machine(target,Buffer.from(directCompile(src,target,{release:true})))
      const scalar=machine(target,Buffer.from(directCompile(src,target,{release:false})))
      for(const [a,b] of [[0,1],[1,0],[6,7],[7,6],[9,11],[11,9],[14,17],[31,28]]) {
        const input=Buffer.of(64,a,b)
        const expected=scalar(input)
        assert([70,71].includes(expected.status))
        assert.equal(release(input).status,expected.status,target+" trap order "+expr+" "+a+"/"+b)
        checks++
      }
    }
  }
  for(const body of [
    "s:=4294967295;each i<128{s->s+u32.popcount(a[i]);} print s;",
    "s:=4294967295;each i<128{s->s+u32.clz(a[i]);} print s;",
    "s:=4294967295;each i<128{s->s+((a[i]>>1)+%(a[i]>>4));}print s;",
    "s:=0;each i<128{v=a[i];s->s+%((~(v>>2))+(v<<3));}print s;",
    "s:=0;each i<129{v=a[i];s->s+%((v>>13)+%(~(v<<7)));}print s;",
    "s:=0;each i<128{v=a[i];s->s+%((v&255)*0xffffffff);}print s;",
    "each i<129{v=a[i];a[i]->((v&255)*77+((v>>8)&255)*150+((v>>16)&255)*29+128)>>8;}",
    "each i<129{a[i]->x;}",
    "each i<129{a[i]->x-%(i*%0x8000001f);}",
    "each i<128{a[i]->x-(i*%0x8000001f);}",
    "each i<128{a[i]->x+%(i*0x8000001f);}",
    "each i<128{a[i+x]->x;}",
    "each i<128{a[1+i]->x;}",
    "each i<128{a[i]->a[x+%i]|a[i];}",
    "each i<128{a[i]->a[i]+%a[i+1];}",
    "j=x<<5;a[j>>5]->a[j>>5]|(1<<(j&31));",
    "a[x]->a[x]&(0xffffffff^(1<<(x&31)));",
    "s:=0;each i<128{s->s+%a[a[i]&255];}print s;",
    "each i<129{f[i]->f64.sqrt(f[i]);}"
  ]) {
    const src="buffer a[128]:u32;buffer f[128]:f64;main={x=read;each k<128{a[k]->x;}"+body+"0;}"
    for(const target of all.filter(t=>t.endsWith("arm64")||t.endsWith("x64")&&body.includes("popcount"))) {
      const image=directCompile(src,target,{release:true})
      const r=machine(target,Buffer.from(image))(Buffer.of(255))
      assert.equal(r.status,71,body)
      checks++
    }
  }
  console.log("ok ",checks,"numeric streams, SIMD dispatch, remainders and traps")
}

// Compare every destination byte after success and after the first trap.
// Place invalid input in different lanes of the first and subsequent blocks.
function verifyCastArrays({all,directCompile,seedCompile}) {
  let checks=0
  for(const wide of [false,true])for(const signed of [false,true])for(const toWord of [false,true]) {
    const fp=wide?"f64":"f32",int=signed?"i32":"u32"
    const from=toWord?fp:int,to=toWord?int:fp
    const inputLength=signed?89:97,outputLength=signed?97:89
    const lo=signed?-(2**31):0,hi=signed?2**31:2**32
    const samples=[-0,-0.875,lo-0.875,lo,lo-1,hi,hi-0.25,hi-256,Infinity,-Infinity,NaN]
    const bits=x=>{
      const buf=Buffer.alloc(8)
      if(wide)buf.writeDoubleLE(x)
      else buf.writeFloatLE(x)
      return buf.readBigUInt64LE().toString(16)
    }
    const word="j*%0x9e3779b9+%0xfffffff9"
    const init=toWord?fp+".cast(j)+"+fp+".cast(0.75)":signed?"i32.fromBits("+word+")":word
    const replace=toWord?samples.map((x,k)=>"when mode=="+k+" {src[at]->"+fp+
      ".fromBits(0x"+bits(x)+");}").join("\n"):""
    const src=`buffer dst[${outputLength}]:${to};buffer src[${inputLength}]:${from};
      main={start=read;n=read;at=read;mode=read;
        each j<${inputLength}{src[j]->${init};}
        ${replace}
        each i in start..n {dst[i]->${to}.cast(src[i]);}
        print ${to==="u32"?"dst[0]":"bits(dst[0])"};0;}`
    const cases=[0,1,3,7,8,9,15,16,17,31,32,33,63,64,65,88,89,90,96,97,255]
      .flatMap(n=>[0,3].map(start=>[start,n,0,255]))
    if(toWord)for(const j of [0,1,6,7,8,15,16,17,22,31,32,38,47,61,77,85]) {
      for(let k=0;k<samples.length;k++)cases.push([3,89,j+3,k])
    }
    const expected=cases.map(([start,n,at,mode])=>{
      const stride=wide&&!toWord?8:4
      const data=Buffer.alloc(outputLength*stride)
      let status=0
      for(let i=start;i<n;i++) {
        if(i>=89) {status=71;break}
        if(toWord) {
          const x=i===at&&mode<samples.length?samples[mode]:i+0.75
          const value=Math.trunc(wide?x:Math.fround(x))
          if(!(value>=lo&&value<hi)) {status=71;break}
          data.writeUInt32LE(value>>>0,i*4)
        } else {
          const u=(Math.imul(i,0x9e3779b9)+0xfffffff9)>>>0
          const x=signed?u|0:u
          if(wide)data.writeDoubleLE(x,i*8)
          else data.writeFloatLE(x,i*4)
        }
      }
      return {data,status}
    })
    for(const target of all.filter(t=>t.endsWith("arm64"))) {
      const label=target+" "+from+" -> "+to
      const image=Buffer.from(directCompile(src,target,{release:true}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(src,target,{release:true}))),label)
      const opcode=(toWord?0x4ea1b810:0x4e21d810)+(signed?0:0x20000000)+
        (wide?0x400000:0)+(wide&&!toWord?128:0)
      const marker=Buffer.alloc(4)
      marker.writeUInt32LE(opcode)
      assert(image.includes(marker),label+" missing NEON cast")
      const run=machine(target,image)
      cases.forEach((input,k)=>{
        const {data,status}=expected[k]
        const r=run(Buffer.from(input),{bufferBytes:data.length})
        assert.equal(r.status,status,label+" status "+input)
        assert.equal(Buffer.compare(r.buffers,data),0,label+" "+input+" byte "+
          data.findIndex((v,i)=>r.buffers[i]!==v))
        checks++
      })
    }
  }
  return checks
}

// Check every written bit, even before a failed division or store.
// The table need not contain primes. An alias can change a later step.
function verifyBitRows({all,directCompile,seedCompile}){
  let checks=0
  for(const shared of [false,true]){
    const table=shared?"bits":"divisors"
    const source=`
      buffer bits[8192]:u32;
      buffer divisors[12]:u32;
      buffer q[65];
      single(first,high,start) noalloc [i=start]={
        i==12=>0;
        p=${table}[i];
        p*%p>high=>0;
        odd=(((first-%1)/p)+%1)|1;
        a=((odd*%p)-%first)>>1;
        bits[a>>5]->bits[a>>5]|(1<<(a&31));
        next i+%1;
      }
      pair(first,high,n,start) noalloc [i=start]={
        i==12=>0;
        p=${table}[i];
        p*%p>high=>0;
        p>=n=>single(first,high,i);
        odd=(((first-%1)/p)+%1)|1;
        a=((odd*%p)-%first)>>1;
        bits[a>>5]->bits[a>>5]|(1<<(a&31));
        b=a+%p;
        bits[b>>5]->bits[b>>5]|(1<<(b&31));
        next i+%1;
      }
      several(first,high,n,start) noalloc [i=start]={
        i==12=>0;
        p=${table}[i];
        p*%p>high=>0;
        p*%2>=n=>pair(first,high,n,i);
        odd=(((first-%1)/p)+%1)|1;
        a=((odd*%p)-%first)>>1;
        bits[a>>5]->bits[a>>5]|(1<<(a&31));
        b=a+%p;
        bits[b>>5]->bits[b>>5]|(1<<(b&31));
        c=a+%p*%2;
        bits[c>>5]->bits[c>>5]|(1<<(c&31));
        when p*%3<n {
          d=a+%p*%3;
          bits[d>>5]->bits[d>>5]|(1<<(d&31));
        }
        next i+%1;
      }
      main={
        k=read into q[0..65];
        k!=65=>65;
        each j<12 {${table}[j]->q[17+j*4:le32];}
        first=q[1:le32]; high=q[5:le32]; n=q[9:le32]; start=q[13:le32];
        q[0]==1=>single(first,high,start);
        q[0]==2=>pair(first,high,n,start);
        several(first,high,n,start);
      }`
    const cases=[]
    function add(width,first,n,values,high=0xffffffff,start=0){
      const input=Buffer.alloc(65)
      const dst=Buffer.alloc(32768)
      input[0]=width
      for(const [i,w] of [first,high,n,start,...values].entries())input.writeUInt32LE(w>>>0,1+4*i)
      if(shared)input.copy(dst,0,17)
      let status=0
      outer:for(let i=start;i!==12;i++){
        if(i>=12&&!shared||i>=8192){status=71;break}
        const p=shared?dst.readUInt32LE(4*i):values[i]
        if((Math.imul(p,p)>>>0)>high)break
        if(width===4&&(p*2>>>0)>=n)width=2
        if(width===2&&p>=n)width=1
        if(!p){status=70;break}
        const odd=(Math.floor(((first-1)>>>0)/p)+1)|1
        const a=(Math.imul(odd,p)-first)>>>1
        for(let j=0;j<width;j++){
          if(j===3&&(p*3>>>0)>=n)break
          const bit=(a+j*p)>>>0
          if(bit>=dst.length*8){status=71;break outer}
          dst[bit>>>3]|=1<<(bit&7)
        }
      }
      cases.push({input,status,dst})
    }
    const seq=[1,2,3,17,257,509,509,8192,12979,32647,65521,65536]
    for(const width of [1,2,4]){
      for(const first of [0,1,2,37,91,65537,0x80000000,0xfffffffe,0xffffffff]){
        for(const n of [0,34,1024,1536,131072,196608,196609])add(width,first,n,seq)
      }
      for(const p of [0,1,5,65535,65536,65537,0x7fffffff,0xffffffff]){
        const data=seq.slice()
        data[6]=p
        add(width,271,262144,data)
        add(width,4294967295,262144,data,62151)
      }
      for(const start of [0,3,11,12,8192])add(width,1,4096,[97,...seq.slice(1)],0xffffffff,start)
    }
    for(const target of all.filter(t=>t.endsWith("arm64"))){
      const code=Buffer.from(directCompile(source,target,{release:true}))
      if(seedCompile)assert(code.equals(Buffer.from(seedCompile(source,target,{release:true}))),target)
      const words=Array.from({length:code.length>>>2},(_,i)=>code.readUInt32LE(4*i))
      assert.equal(words.filter(w=>w===0x7a453042).length,3,target+" guarded bit rows")
      const run=machine(target,code)
      for(const {input,dst,status} of cases){
        const result=run(input,{bufferBytes:dst.length})
        const label=target+" "+shared+" "+input.toString("hex")
        assert.equal(result.status,status,label)
        assert.equal(Buffer.compare(result.buffers,dst),0,label+" byte "+dst.findIndex((v,i)=>v!==result.buffers[i]))
        checks++
      }
    }
  }
  return checks
}

// Ordered bit updates can modify a later starting point or stride.
// Check the whole backing store, even after a failing row.
function verifyBitSchedules({all,directCompile,seedCompile}) {
  let checks=0
  for(const [pos,stepBase] of [[8,180],[180,8]]) {
    const source=`buffer a[192]:u32;buffer req[104];
      run(limit,lo,hi) noalloc = {
        each k in lo..hi {
          step=a[${stepBase}+%k];
          after [j=a[${pos}+%k]] = {
            j>=limit=>j;
            a[j>>5]->a[j>>5]|(1<<(j&31));
            next j+%step;
          };
          a[${pos}+%k]->after-%limit;
        }
        0;
      }
      main={got=read into req[0..104];got!=104=>65;
        each i<12 {
          a[${pos}+%i]->req[8+i*8:le32];
          a[${stepBase}+%i]->req[12+i*8:le32];
        }
        run(req[0:le32],req[4],req[5]);
      }`
    const cases=[]
    for(const limit of [0,1,7,8,9,33,206,511,1229,4096,6144,6145,6500]) {
      for(const [lo,hi] of [[0,0],[0,1],[0,3],[0,11],[3,12],[0,12],[1,13],[12,11],[13,14]]) {
        const dst=Buffer.alloc(192*4),input=Buffer.alloc(104)
        input.writeUInt32LE(limit,0)
        input[4]=lo
        input[5]=hi
        const set=(i,x)=>dst.writeUInt32LE(x>>>0,4*i)
        const get=i=>dst.readUInt32LE(4*i)
        const steps=[31,3,1,43,0xfffffff1,257,0x7fffffff,1024,0x10000000,0xffffffe0,89,0]
        for(let k=0;k<12;k++) {
          const start=[pos*32+35,32,7,102,29,77,1,215,31,74,4096,0xffffffff][k]
          input.writeUInt32LE(start,8+k*8)
          input.writeUInt32LE(steps[k],12+k*8)
          set(pos+k,start)
          set(stepBase+k,steps[k])
        }
        let status=0
        rows:for(let k=lo;k<hi;k++){
          if(k>=12){status=71;break}
          const step=get(stepBase+k)
          let j=get(pos+k)
          while(j<limit) {
            if(j>=6144){status=71;break rows}
            assert(step!==0)
            set(j>>>5,get(j>>>5)|(1<<(j&31)))
            j=(j+step)>>>0
          }
          set(pos+k,j-limit)
        }
        cases.push({input,dst,status})
      }
    }
    for(const target of all.filter(t=>t.endsWith("arm64"))) {
      const code=Buffer.from(directCompile(source,target,{release:true}))
      if(seedCompile)assert(code.equals(Buffer.from(seedCompile(source,target,{release:true}))),target)
      const marker=Buffer.of(0xbf,0x0c,0x04,0x72)
      assert(code.includes(marker),target+" variable bitmap strides")
      const run=machine(target,code)
      for(const {input,dst,status} of cases) {
        const actual=run(input,{bufferBytes:dst.length})
        const label=target+" "+pos+" "+input.subarray(0,6).toString("hex")
        assert.equal(actual.status,status,label)
        assert.equal(Buffer.compare(actual.buffers,dst),0,label+" first byte "+dst.findIndex((x,i)=>x!==actual.buffers[i]))
        checks++
      }
      for(const mutation of [
        source.replace("after-%limit","after-limit"),
        source.replace("j+%step","j+step"),
        source.replace("j>=limit","j>limit"),
        source.replace("|(1<<","^(1<<")
      ]) {
        const scalar=Buffer.from(directCompile(mutation,target,{release:true}))
        assert(!scalar.includes(marker),target+" schedule shape")
      }
    }
  }
  return checks
}

// Compare the full memory image against a scalar executable even on
// bounds failures. The vector region count distinguishes a single pass
// from a sequence of individually vectorized loops.
function verifyFloatSweeps({all,directCompile,seedCompile,execute}) {
  let checks=0
  for(const bits of [32,64])for(const mode of ["reuse","all","changed","other","spill","range","mixed"]) {
    const t="f"+bits,step=512/bits
    const values=bits===64?["7ff0000000000001","fff8000099999999","8000000000000000",
      "7ff0000000000000","fff0000000000000","1","7fefffffffffffff","3fe0000000000000"]:
      ["7f800001","ffc01234","80000000","7f800000","ff800000","1","7f7fffff","3f000000"]
    const size={a:72,b:72,c:64,d:72,e:72,f:72}
    const bytes=Object.values(size).reduce((a,b)=>a+b)*bits/8
    const owners=mode==="all"?"abcdef":"abbccb"
    const loops=Array.from({length:5},(_,j)=>{
      const x=owners[j]+"[i]",y=owners[j+1]+"[i]"
      const e=[x+"*k+h",x+"*"+x+"-k",t+".sqrt("+x+"*h)",x+"/k",x+"+h"][j]
      const n=mode==="changed"&&j===2?"m":"n"
      const val=mode==="other"&&j===1?x+"+d[i]":mode==="spill"?x+"*k+h-k":e
      const domain=mode==="mixed"&&j%2?"<"+n:" in "+(j===0||mode==="range"?"start":"0")+".."+n
      return "each i"+domain+" { "+y+"->"+val+"; }"
    }).join("\n")
    const src=Object.entries(size).map(([s,n])=>"buffer "+s+"["+n+"]:"+t+";").join("\n")+
      `main={n=read;m=read;start=read;seed=read;
        k=${t}.cast(seed);h=${t}.cast(3);
        each i<72 {a[i]->${t}.cast(i)-h;}
        ${values.map((v,j)=>"a["+(2+j)+"]->"+t+".fromBits(0x"+v+");").join("")}
        a[62]->${t}.fromBits(0x${values[0]});
        ${loops}
        ${Object.entries(size).map(([s,n])=>"each i<"+n+" {print bits("+s+"[i]);"+
            (bits===64?"print bits("+s+"[i],1);":"")+"}").join("\n")}
        0;}`
    const oracle=directCompile(src,"wasm32",{release:false})
    const inputs=[]
    for(let n=0;n<=74;n++) {
      if(n>2*step&&n<61&&n%7)continue
      inputs.push(Buffer.of(n,n%2?9:n,n%3?0:1,n%4?2:0))
      inputs.push(Buffer.of(n,n,0,n%3?13:0))
      if(mode==="range")inputs.push(Buffer.of(n,n,n%9,5))
    }
    for(const target of all.filter(t=>t.endsWith("arm64"))) {
      const fast=Buffer.from(directCompile(src,target,{release:true}))
      if(seedCompile)assert(fast.equals(Buffer.from(seedCompile(src,target,{release:true}))),target)
      const run=machine(target,fast),slow=machine(target,Buffer.from(directCompile(src,target,{release:false})))
      for(const data of inputs) {
        const label=[target,t,mode,...data].join(" ")
        const expected=slow(data,{bufferBytes:bytes})
        const r=run(data,{bufferBytes:bytes,profile:true})
        assert.equal(r.status,expected.status,label)
        assert.deepEqual(r.stdout,expected.stdout,label)
        assert.equal(Buffer.compare(r.buffers,expected.buffers),0,label+" byte "+
          expected.buffers.findIndex((x,i)=>x!==r.buffers[i]))
        if(!r.status&&target==="macos-arm64"){
          const [status,out]=execute(oracle,data)
          assert.equal(status,0,label)
          assert.deepEqual(r.stdout,out,label)
        }
        if((mode==="range"||(mode==="reuse"||mode==="all"||mode==="mixed")&&data[2]===0)&&
            !r.status&&data[0]-data[2]>=step)
          assert.equal(r.profile.floatRegions,1,label+" single pass")
        checks++
      }
    }
  }
  return checks
}

// A tiled pass may read fresh cursors from the destination, but only if
// that array is not also the table, and all active indices are in bounds.
function verifyWalks({all,directCompile,seedCompile,execute}) {
  let checks=0
  const marker=Buffer.from([0xe7,0x03,0x01,0xaa,0x08,0x05,0x00,0x71])
  for(const [shape,update,fast] of [
    ["words","table[v&255]",true],
    ["bytes","octets[v&255]",true],
    ["overlap","v+%table[v&63]",true],
    ["difference","v-%octets[v&127]",true],
    ["mix","(v*%1664525+%1013904223)^octets[v&255]",true],
    ["tiles","(v*%97+%25)+%table[v&255]",true],
    ["fixed","(v*%1664525+%1013904223)^octets[v&255]",true],
    ["subrange","table[v&127]",true],
    ["constant","(v*%29+%7)-%octets[v&127]",true],
    ["alias","table[v&63]",false],
    ["mask","table[v&511]",false],
    ["carry","v+table[v&127]",false],
    ["dependent","table[v&255]",false],
    ["offset","table[(v+%seed)&255]",false],
  ]) {
    const big=shape==="tiles"
    const len=big?2063:67,cap=len+6
    const dest=shape==="overlap"?"a":shape==="alias"?"table":"b"
    const domain=shape==="fixed"?"<48":shape==="subrange"?" in 4..63":" in start..n"
    const hops=shape==="dependent"?"j":shape==="constant"?"5":"h"
    const size=4*(256+cap+len)+256
    const src=`buffer table[256]:u32;
      buffer a[${cap}]:u32;buffer b[${len}]:u32;buffer octets[256];
      run(start,n,h,seed) = {
        each j${domain} {
          v:=a[j];
          each i<${hops} {v->${update};}
          ${dest}[j]->v;
        }
        0;
      }
      main={
        start=read; n=read+256*read; h=read; seed=read;
        each j<256 {table[j]->j*%0x7f4a7c15+%seed;octets[j]->j*%53+%seed;}
        each j<a.size {a[j]->(seed+%j)*%0x9e3779b9;}
        each j<b.size {b[j]->j^0xa5a5a5a5;}
        do run(start,n,h,seed);
        s:=seed;
        each j<a.size {s->s*%3+%a[j];}
        each j<b.size {s->s*%17+%b[j];}
        each j<256 {s->s*%31+%table[j];}
        print s;0;
      }`
    const oracle=directCompile(src,"wasm32",{release:false})
    const cases=[]
    const counts=big?[0,1,9,1023,1024,1025,1031,1032,1033,2047,2048,2049,2063,2064]:
      [0,1,2,6,7,8,9,15,16,17,23,24,31,32,33,47,48,49,63,64,65,66,67,68,69,73,74]
    for(const n of counts)for(const h of (big?[0,1,3]:[0,1,2,5,17]))
      for(const start of [0,n%7+2])
        cases.push(Buffer.of(start,n,n>>8,h,(n*73+h*19)&255))
    for(const target of all.filter(t=>t.endsWith("arm64"))) {
      const code=Buffer.from(directCompile(src,target,{release:true}))
      assert.equal(code.includes(marker),fast,target+" "+shape+" walk order")
      if(seedCompile)assert(code.equals(Buffer.from(seedCompile(src,target,{release:true}))),target)
      const run=machine(target,code),slow=machine(target,Buffer.from(directCompile(src,target,{release:false})))
      for(const data of cases) {
        const opts={bufferBytes:size,maxSteps:2500000}
        const expected=slow(data,opts),actual=run(data,opts)
        const label=[target,shape,...data].join(" ")
        assert.equal(actual.status,expected.status,label)
        assert.deepEqual(actual.stdout,expected.stdout,label)
        assert.equal(Buffer.compare(actual.buffers,expected.buffers),0,label)
        if(!actual.status&&target==="macos-arm64"){
          const [status,out]=execute(oracle,data)
          assert.equal(status,0,label)
          assert.deepEqual(actual.stdout,out,label)
        }
        checks++
      }
    }
  }
  const trigger=Buffer.from([0x88,0x00,0x03,0x6b])
  for(const [mode,width,fast] of [
    ["pointer",2,true],["bytes",4,true],["range",8,true],["many",11,true],
    ["multiply",6,true],["affine",9,true],["variable",2,true],
    ["repeat",2,false],["side",2,true],["bound",2,false],["mask",2,false],
    ["factor",2,false],["table",2,false],["diff",2,false],["offset",2,false]
  ]) {
    const ids=Array.from({length:width},(_,i)=>"v"+i)
    const loops=ids.map((id,i)=>{
      const target=mode==="repeat"?"v0":id
      const region=mode==="bytes"?"octets":mode==="table"&&i?"other":"links"
      const mask=mode==="mask"&&i?127:255
      const cell=region+"["+target+"&"+mask+"]"
      const factor=mode==="factor"&&i?65:97
      const op=["multiply","factor"].includes(mode)?"("+target+"*%"+factor+"+%7)^":
        mode==="affine"?"("+target+"*%5+%101)-%":mode==="bytes"?target+"+%":
        mode==="diff"?target+(i?"-%":"+%"):""
      const end=mode==="bound"&&i?"v0":mode==="side"&&i?"m":"n"
      const start=mode==="offset"&&i?"v0":"lo"
      const domain=["offset","variable","range"].includes(mode)?" in "+start+".."+end:"<"+end
      return "each k"+domain+" {"+target+"->"+op+cell+";}"
    }).join("\n")
    const source=`buffer links[256]:u32;buffer other[256]:u32;buffer octets[256];
      visit(seed,lo,n,m)={
        ${ids.map((id,i)=>id+":=(seed+%"+i+")&255;").join("\n")}
        ${loops}
        ${ids.map(id=>"print "+id+";").join("\n")}
        0;
      }
      main={
        each i<256 {links[i]->(i*%37+%23)&255; other[i]->i*%135; octets[i]->i*%7;}
        seed=read; lo=read; n=read; m=read; do visit(seed,lo,n,m);0;
      }`
    const oracle=directCompile(source,"wasm32",{release:false})
    for(const target of all.filter(t=>t.endsWith("arm64"))) {
      const binary=Buffer.from(directCompile(source,target,{release:true}))
      assert.equal(binary.includes(trigger),fast,target+" "+mode+" adjacent walks")
      if(seedCompile)assert(binary.equals(Buffer.from(seedCompile(source,target,{release:true}))),target)
      const run=machine(target,binary)
      for(const n of [0,1,2,3,7,8,31,64,127,255])for(const lo of [0,1,13,254]){
        const data=Buffer.of(53*n+lo,lo,n,lo===1?n:29)
        const [status,out]=execute(oracle,data)
        const result=run(data,{maxSteps:950000})
        assert.equal(result.status,status,target+" "+mode)
        assert.deepEqual(result.stdout,out,target+" "+mode+" "+n+" "+lo)
        checks++
      }
    }
  }
  return checks
}

// Rank reducers over an arbitrary bitmap, with or without a checked
// header. Exercise the scalar restart, the upper limit and an optional
// independent read ahead. Compare status and output even on failure.
function verifyRankFolds({all,directCompile,seedCompile,execute}) {
  let checks=0
  const marker=Buffer.from([0x24,0x59,0xa0,0xf8])
  for(const [mode,shift,bias,fold,fast] of [
    ["biased",6,1,"+%",true],["bits",5,3,"^",true],
    ["raw",5,0,"-%",true],["plain",7,6,"^",true],
    ["full",11,1,"+%",true],["hint",11,9,"-%",true],
    ["reversed",6,1,"+%",false],["effect",6,1,"^",false],
    ["error",6,1,"+%",false],["mask",6,1,"+%",false],
    ["add",6,1,"+",false],["guard",6,1,"+%",false],
    ["offset",6,1,"+%",false],["hint-range",11,1,"^",false]
  ]) {
    const checked=mode!=="raw"&&mode!=="plain",suffix=checked?"?":""
    const full=shift===11,words=full?4194304:512
    const top=full?0xffffffff:(words/2<<shift)-1,align=(1<<shift)-1
    const key=bias?"(n-%"+bias+")":"n"
    const bit=shift===5?key:"("+key+">>"+(shift-5)+")"
    const hint=mode.startsWith("hint")?`when i+%17<limit {
          nextKey=qs[i+%17];
          when nextKey>=4 {do bits[((nextKey-%2)>>${mode==="hint"?shift:10})<<1];}
        }`:""
    const src=`buffer bits[${words}]:u32;buffer qs[385]:u32;
      lookup(n)${suffix} noalloc={
        ${checked?`high=bits[0];(high&${align})!=${align}=>fail 68;
          (high>>${shift})>=(bits.size>>1) or n>high=>fail 79;
          n<${bias+1}=>0;`:""}
        ${mode==="effect"?"bits[1]->n;":""}
        ${mode==="error"?"n==128=>fail 72;":""}
        at=(${key}>>${shift})<<1;
        ${checked?`at${mode==="guard"?"!=":"=="}0=>n+%31;`:""}
        bits[at]${mode==="reversed"?"-%":"+%"}u32.popcount(bits[at+%${mode==="offset"?2:1}]&
          (0xffffffff>>((~${bit})&${mode==="mask"?15:31})));
      }
      reduce(lo,limit,seed)${suffix} noalloc={
        acc:=seed;
        each i in lo..limit {
          ${hint}
          answer=lookup(qs[i])${suffix};
          acc->acc${fold}answer;
        }
        acc;
      }
      main={
        lo=read;n=read+read*256;mode=read;where=read;
        each i<512 {bits[i]->(i+%19)*%0x85ebca6b;}
        each j<385 {qs[j]->${align+1+bias}+(j*7253)%${(201<<shift)};}
        bits[0]->${top};
        when mode==1 {qs[where]->0;}
        when mode==2 {qs[where]->${top}-%1;}
        when mode==3 {qs[where]->0xffffffff;}
        when mode==4 {bits[0]->${top-2};}
        when mode==5 {bits[0]->${top}+%${align+1};}
        when mode==6 {qs[where]->128;}
        when mode==7 {bits[0]->${top}-%${align+1};qs[where]->${top};}
        print reduce(lo,n,0xf70b5623)${suffix};
        print bits[1];0;
      }`
    const oracle=directCompile(src,"wasm32",{release:true})
    const cases=[]
    for(const n of [0,3,99,131,132,133,135,136,137,142,239,367,384,385,386,512])
      for(const lo of [0,7])cases.push(Buffer.of(lo,n,n>>8,0,0))
    for(const mode of [1,2,3,4,5,6,7])for(const where of [0,1,2,3,7,15,63,127,128,131,239,254])
      cases.push(Buffer.of(0,129,1,mode,where))
    for(const target of all.filter(t=>t.endsWith("arm64"))) {
      const code=Buffer.from(directCompile(src,target,{release:true}))
      assert.equal(code.includes(marker),fast,target+" "+mode+" fold selection")
      if(seedCompile)assert(code.equals(Buffer.from(seedCompile(src,target,{release:true}))),target)
      const run=machine(target,code),slow=machine(target,Buffer.from(directCompile(src,target,{release:false})))
      for(const data of cases) {
        const expected=slow(data),actual=run(data,{profile:true})
        const label=[target,"rank",mode,...data].join(" ")
        assert.equal(actual.status,expected.status,label)
        assert.deepEqual(actual.stdout,expected.stdout,label)
        const len=data[1]+256*data[2]-data[0]
        if(fast&&data[3]===0&&len>=132&&data[1]+256*data[2]<=385)
          assert(actual.profile.prefetches>=4,label+" missing prefetch")
        if(!hint&&(!fast||len<132))assert.equal(actual.profile.prefetches??0,0,label+" unexpected prefetch")
        if(!actual.status&&target==="macos-arm64"&&!full){
          const [status,out]=execute(oracle,data)
          assert.equal(status,0,label)
          assert.deepEqual(actual.stdout,out,label)
        }
        checks++
      }
    }
  }
  return checks
}

// Three and four independent bit statistics also apply to raw file
// bytes. Compare with the scalar compiler even when an access fails.
// Measure the actual vector traffic to distinguish four complete scans
// from a single traversal with several independent accumulators.
function verifyWordCounters({all,directCompile,seedCompile,execute}) {
  let checks=0
  const modes=["words","le","scaled","packed","mixed","plain","three","pair","single",
               "different","overlap","repeated","checked","offset","wrap","mutate","ranges"]
  for(const mode of modes) {
    const le=["le","scaled","packed","mixed","single","offset","wrap","ranges"].includes(mode)
    const batches=["words","le","scaled","mixed","three","different","overlap","ranges"].includes(mode)
    const single=modes.indexOf(mode)<=modes.indexOf("single")
    const first=mode==="ranges"?"0":"lo"
    const upper=mode==="overlap"?"a":"n"
    const address=(j)=>{
      if(!le)return mode==="different"&&j%2?"other[i]":"words[i]"
      if(mode==="offset")return "raw[i<<2+%1:le32]"
      if(mode==="wrap")return "raw[i*%8:le32]"
      const key=mode==="mixed"?["i*%4","i<<2","i*4","i<<2"][j]:mode==="scaled"?"i*4":"i<<2"
      return "raw["+key+":le32]"
    }
    const state=["a","b","c","d"]
    const ops=mode==="pair"?[3,2]:mode==="three"?[2,1,0]:mode==="single"?[2]:
              mode==="repeated"?[1,1,2,3]:[0,3,1,2]
    const term=(op,j)=>{
      const z=batches||mode==="plain"?address(j):"v"
      const value=op===0?z:["","u32.popcount","u32.clz","u32.ctz"][op]+"("+z+")"
      const x=state[j]
      return x+"->"+x+(mode==="checked"&&j===1?"+":"+%")+value+";"
    }
    const scans=batches?ops.map((op,j)=>{
      const begin=j&&mode==="ranges"?"lo":first
      return "each i in "+begin+".."+upper+" {"+term(op,j)+"}"
    }).join("\n"):`each i in lo..n {
        ${mode==="plain"?"":"v="+address(0)+";"}
        ${ops.map(term).join("")}
        ${mode==="mutate"?"words[i]->a;":""}
    }`
    const src=`buffer pad[3];buffer raw[1055];buffer words[263]:u32;buffer other[263]:u32;
      run(lo,n,seed)={
        a:=${mode==="overlap"?"n":"seed"};b:=~seed;c:=seed*%13;d:=seed^0x55555555;
        ${scans}
        print pad[0]; print a;print b;print c;print d;0;
      }
      main={
        lo=read;n=read+read*256;seed=read;
        pad[0]->seed; each j<263 {
          u=(j+%seed)*%0x9e3779b9;
          v={j%5==0=>0;j%5==1=>1<<(j&31);j%5==2=>0xffffffff;u^(u>>12);};
          words[j]->v;other[j]->~v;raw[j<<2:le32]->v;
        }
        run(lo,n,seed);
      }`
    const reference=directCompile(src,"wasm32",{release:false})
    const cases=[]
    for(const count of [0,1,8,15,16,17,25,31,32,33,63,64,65,95,127,128,129,239,255,256,257,262,263,264,265])
      for(const lo of [0,1,7,17]) cases.push(Buffer.of(lo,count,count>>8,(count*37+lo*17)&255))
    for(const target of all.filter(t=>t.endsWith("arm64"))) {
      const image=Buffer.from(directCompile(src,target,{release:true}))
      if(seedCompile)assert(image.equals(Buffer.from(seedCompile(src,target,{release:true}))),target)
      const run=machine(target,image),slow=machine(target,Buffer.from(directCompile(src,target,{release:false})))
      for(const data of cases) {
        const label=[target,mode,...data].join(" ")
        const expected=slow(data,{bufferBytes:3162}),actual=run(data,{bufferBytes:3162,profile:true})
        assert.equal(actual.status,expected.status,label)
        assert.deepEqual(actual.stdout,expected.stdout,label)
        assert(actual.buffers.equals(expected.buffers),label+" modified memory")
        const count=data[1]+256*data[2],length=Math.max(0,count-data[0])
        if(single&&count<=263&&length>=16)
          assert.equal(actual.profile.vectorLoadBytes??0,64*Math.floor(length/16),label+" vector reads")
        if(target==="macos-arm64"&&!actual.status){
          const [status,out]=execute(reference,data)
          assert.equal(status,0,label)
          assert.deepEqual(actual.stdout,out,label)
        }
        checks++
      }
    }
  }
  return checks
}

function verifySliceRecords({all,directCompile,seedCompile,execute}) {
  // Keep slice origins, lengths and indices live. Vary the record
  // stride independently of its length. Compare all result bits,
  // including payloads of raw floating words and output before a trap.
  let src=`buffer data[37]:u32;buffer values[38]:f64;
    word(x)={write x;write x>>8;write x>>16;write x>>24;0;}
    pair(x:f64)={do word(bits(x));do word(bits(x,1));0;}
  `
  const dispatch=[]
  for(const type of ["u32","f64"]) {
    const values=type==="f64",name=values?"values":"data",send=values?"pair":"word"
    for(const [step,n] of [[0,3],[1,2],[1,4],[2,2],[2,3],[3,3],[4,4],[4,2],[8,8],[16,3]]) {
      const label="read"+dispatch.length
      src+=`${label}(a:[${type}],i)={`
      const key=step===1?"i":`i*${step}`
      for(let j=0;j<n;j++)src+=`v${j}=a[${step===0?j+1:key+(j?"+"+j:"")}];`
      for(let j=n-1;j>=0;j--)src+=`do ${send}(v${j});`
      src+="0;}\n"
      dispatch.push(`op==${dispatch.length}=>${label}(${name}[lo..hi],index);`)
    }
  }
  src+=`observed(a:[u32],i)={x=a[i];do word(x);y=a[i+1];word(y);}
    main={
      op=read;lo=read;hi=read;
      index=read|(read<<8)|(read<<16)|(read<<24);
      each k<37 {
        a=(k+%1)*%0x8b52eef3;data[k]->a;
        hiword={k==1=>0x80000000;(k&1)==0=>0x7ff00000;a^k;};
        values[k]->f64.fromBits(a,hiword);
      }
      write 43;
      ${dispatch.join("\n")}
      observed(data[lo..hi],index);
    }`
  const oracle=directCompile(src,"wasm32",{release:false})
  const cases=[]
  for(let op=0;op<=dispatch.length;op++)
    for(const [lo,hi] of [[0,37],[1,37],[2,4],[3,6],[0,1],[7,7],[4,12],[8,36]])
      for(const i of [0,1,2,3,6,7,8,14,15,16,30,31,32,35,0x40000000,0x80000001,0xffffffff])
        cases.push(Buffer.of(op,lo,hi,i,i>>>8,i>>>16,i>>>24))
  let checks=0
  for(const target of all.filter(t=>t.endsWith("arm64"))) {
    const code=Buffer.from(directCompile(src,target,{release:true}))
    if(seedCompile)assert(code.equals(Buffer.from(seedCompile(src,target,{release:true}))),target+" slice record seed")
    const run=machine(target,code),slow=machine(target,Buffer.from(directCompile(src,target,{release:false})))
    // The eight-double record needs a single bounds check with a
    // 64-byte stride. Also require the two-word stride.
    for(const shift of [3,6]){
      const op=Buffer.alloc(4)
      op.writeUInt32LE(0x6b41007f+shift*1024)
      assert(code.includes(op),target+" missing slice read shift "+shift)
    }
    for(const data of cases) {
      const expected=slow(data),actual=run(data)
      const label=target+" slice "+data.toString("hex")
      assert.equal(actual.status,expected.status,label)
      assert(actual.stdout.equals(expected.stdout),label)
      if(!actual.status)assert.deepEqual(execute(oracle,data),[0,actual.stdout],label)
      else assert.equal(actual.status,71,label)
      checks++
    }
  }
  return checks
}

function verifyRecordWrites({all,directCompile,seedCompile,execute}) {
  // A late trap must leave the already committed words and both
  // sentinels intact. Include recoverable arithmetic, forwarded indices,
  // constants and floating values with noncanonical payloads.
  let source=`buffer a[37]:u32;buffer b[37]:f64;
    buffer msg[8];`
  const dispatch=[]
  for(const wide of [false,true]){
    const type=wide?"f64":"u32",name=wide?"b":"a"
    for(const count of [2,3,4,8,9])for(const checked of [true,false]){
      const id=dispatch.length,addition=checked?"+":"+%"
      source+=`put${id}(edit data:[${type}],start,k)?={
        i=start+%k;`
      for(let j=0;j<count;j++){
        const word=`(k+%${j})*%0x9e3779b9`
        source+=`v${j}=${wide?"f64.fromBits("+word+",0x7ff00000)":word};`
      }
      for(let j=0;j<count;j++){
        const key=j?"i"+addition+j:"i"
        const value=j%3===2?(wide?"-0.0":"0xffffffff"):"v"+j
        source+=`data[${key}]->${value};`
      }
      source+="i;}\n"
      dispatch.push(`op==${id}=>put${id}(edit ${name}[lo..hi],start,k) catch e=>e;`)
    }
  }
  source+=`main={
    each i<37 {a[i]->i+13;b[i]->f64.cast(47-i);}
    read into msg[0..8]!=8=>65;
    op=msg[0];lo=msg[1];hi=msg[2];k=msg[3];start=msg[4:le32];
    result={${dispatch.join("\n")}65;};
    print result;
    print a[lo];print bits(b[lo]);print bits(b[lo],1);
    0;
  }`
  const reference=directCompile(source,"wasm32",{release:false})
  const cases=[]
  const large=process.argv.includes("--large")
  for(let op=0;op<dispatch.length;op++)for(let k of large?[0,17]:[op*3])
    for(const [lo,hi] of large?[[0,37],[4,12],[3,6],[1,2],[2,2]]:[[2,15]]) {
      const n=hi-lo
      const width=[2,3,4,8,9][(op>>1)%5]
      const offsets=large?[0,1,2,3,n-9,n-8,n-7,n-4,n-3,n-2,n-1,n,0xfffffffe,0xffffffff]:
        [0,n-width,n-width+1,n-1,n,0xffffffff,0x80000001]
      for(const i of new Set(offsets)){
        const b=Buffer.of(op,lo,hi,k,0,0,0,0)
        b.writeUInt32LE((i-k)>>>0,4)
        cases.push(b)
      }
    }
  let checks=0
  for(const target of all.filter(t=>t.endsWith("arm64"))) {
    const image=Buffer.from(directCompile(source,target,{release:true}))
    if(seedCompile)assert(image.equals(Buffer.from(seedCompile(source,target,{release:true}))),target+" record stores seed")
    assert(image.includes(Buffer.from([1,48,129,26])),target+" record range selection")
    const run=machine(target,image),slow=machine(target,Buffer.from(directCompile(source,target,{release:false})))
    for(const data of cases) {
      const opts={bufferBytes:37*12+8}
      const r=run(data,opts),expected=slow(data,opts)
      const label=target+" write "+data.toString("hex")
      assert.equal(r.status,expected.status,label)
      assert(r.stdout.equals(expected.stdout),label)
      assert(r.buffers.equals(expected.buffers),label+" partial store")
      if(r.status===0)assert.deepEqual(execute(reference,data),[0,r.stdout],label)
      else assert.equal(r.status,71,label)
      checks++
    }
  }
  return checks
}
