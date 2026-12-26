// Independent wrapping arithmetic and scalar reference paths. Test the
// complete output, including the visible part of an interrupted write.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

export function verifyNumericReductions({all,directCompile,seedCompile,execute}) {
  const arms=all.filter(t=>t.endsWith("arm64"))
  const native=all.filter(t=>t!=="wasm32")
  let checks=0
  function image(source,target,marker) {
    const code=Buffer.from(directCompile(source,target,{release:true}))
    if(seedCompile)assert(code.equals(Buffer.from(seedCompile(source,target,{release:true}))),target+" seed")
    if(marker) {
      const word=Buffer.alloc(4)
      word.writeUInt32LE(marker)
      assert(code.includes(word),target+" missing "+marker.toString(16))
    }
    return machine(target,code)
  }
  const constants=[0,1,2,3,7,31,32,33,259,4591,65535,65536,65537,
    0x7fffffff,0x80000000,0x80000001,0xfffffffe,0xffffffff,0x9e3779b9]
  const scale=`mix(x,y,k)={a:=x;b:=y;
    ${constants.map(c=>`
      a->a*%${c}+%b;print a;
      b->a+%b*%${c};print b;
      print k^((a+%b)-%x*%${c});
      print x-%b*%${c};`).join("")}
    0;}
    main={x=(read<<24)|(read<<16)|(read<<8)|read;y=(read<<24)|(read<<16)|(read<<8)|read;
      do mix(x,y,0xd1c57a39);0;}`
  for(const target of arms) {
    const run=image(scale,target)
    for(const x of constants)for(const y of [0,1,0x80000000,0xffffffff,0x783567a1]) {
      const input=Buffer.alloc(8)
      input.writeUInt32BE(x)
      input.writeUInt32BE(y,4)
      let a=x,b=y
      const expected=[]
      for(const c of constants) {
        a=(Math.imul(a,c)+b)>>>0
        b=(a+Math.imul(b,c))>>>0
        expected.push(a,b,(0xd1c57a39^((a+b)-Math.imul(x,c)))>>>0,(x-Math.imul(b,c))>>>0)
      }
      const r=run(input)
      assert.equal(r.status,0)
      assert.deepEqual(r.stdout.toString().trim().split("\n").map(Number),expected,target+" multiply-add "+x+","+y)
      checks+=expected.length
    }
  }
  // A conditional input must leave the unselected computation untouched.
  // Check both outcomes, arbitrary starts and every tail length.
  for(const byte of [false,true])for(const shape of ["direct","local","choice"]) {
    const data=byte?"":"u32"
    const coefficients=[31,0x80000000,17,0x9e3779b9,0xffffffff,6,1,0]
    const source=`buffer gap[3];buffer a[193]${data?":"+data:""};
      main={start=read;end=read;choose=read!=0;seed=read;
        each j<193 {a[j]->j*%0x9e3779b9+%seed;}
        h:=0xf5700001+%seed;
        ${coefficients.map(k=>{
          const input=shape==="direct"?"":shape==="local"?"x=a[i];":"x={choose=>a[i];(i^seed)*%7;};"
          return `each i in start..end {${input}h->h*%${k}+%${input?"x":"a[i]"};} print h;`
        }).join("\n")}
        0;}`
    for(const target of arms) {
      const run=image(source,target,0x4eb59611)
      for(const start of [0,3,17])for(const n of [0,1,15,16,17,32,64,193,194,255,
          ...Array.from({length:16},(_,i)=>start+48+i)])for(const flag of [0,1]) {
        const input=Buffer.of(start,n,flag,197)
        const r=run(input)
        const invalid=n>193&&(shape!=="choice"||flag===1)
        const label=target+" "+shape+" "+[byte,start,n,flag]
        assert.equal(r.status,invalid?71:0,label)
        if(!invalid) {
          const expected=[]
          let h=0xf5700001+197
          for(const k of coefficients) {
            for(let i=start;i<n;i++) {
              const v=(Math.imul(i,0x9e3779b9)+197)>>>0
              const x=shape==="choice"&&!flag?(i^197)*7:byte?v&255:v
              h=(Math.imul(h,k)+x)>>>0
            }
            expected.push(h)
          }
          assert.deepEqual(r.stdout.toString().trim().split("\n").map(Number),expected,label)
        }
        checks++
      }
    }
  }

  // Independent wrapping sums of the same fixed byte stream. Keep the
  // individual results visible so an incorrect permutation cannot cancel.
  if(all.includes("macos-arm64")) {
    const target="macos-arm64",width=521
    const steps=["s->s+%a[i];","p->p+%u32.popcount(a[i]);","q->q+%a[i]*a[i];"]
    const sweep=(kind,stop="n",origin="")=>"each i "+(origin?"in "+origin+"..":"<")+stop+" {"+steps[kind]+"}"
    const triple=steps.join("")
    const forms=[
      [sweep(0)+sweep(1)+sweep(2),"spq"],
      [sweep(2)+sweep(0)+sweep(1),"spq"],
      [sweep(1)+"q:=seed;"+sweep(2),"pq","sp"],
      [sweep(2)+"s:=seed;"+sweep(0)+sweep(1),"spq","pq"],
      [sweep(2),"q"],
      ["each i in start..n {"+triple+"}","spq",null,true],
      ["each i in start..n {v=a[i];"+triple.replaceAll("a[i]","v")+"}","spq",null,true],
      ["each i in start..n {v=a[i];p->p+%u32.popcount(v);q->q+%v*%v;}","pq",null,true]
    ]
    const header=`buffer gap[3];buffer a[${width}];
      main={start=read;n=(read<<8)|read;seed=0xffffffc0+%read;
        each i<a.size {a[i]->seed+%i*%131;}`
    const outputs="print s;print p;print q;0;}"
    for(const [body,updates,initial,interval] of forms) {
      const source=header+Array.from(initial||"spq",name=>name+":=seed;").join("")+body+outputs
      const run=image(source,target,0x6e809414)
      for(const start of interval?[0,3,114]:[0]) {
        for(const n of [0,1,127,128,129,255,256,257,511,512,520,521,522,777,
            ...Array.from({length:128},(_,j)=>start+128+j)]) {
          const low=n&63,input=Buffer.of(start,n>>8,n,low)
          const result=run(input),label=body+" "+[start,n]
          assert.equal(result.status,n>width?71:0,label)
          if(!result.status) {
            const seed=0xffffffc0+low
            let s=seed,p=seed,q=seed
            for(let i=start;i<n;i++) {
              const byte=(seed+i*131)&255
              if(updates.includes("s"))s+=byte
              if(updates.includes("p"))p+=byte.toString(2).replaceAll("0","").length
              if(updates.includes("q"))q+=byte*byte
            }
            assert.deepEqual(result.stdout.toString().trim().split("\n").map(Number),[s>>>0,p>>>0,q>>>0],label)
          }
          checks++
        }
      }
    }
    const other="buffer b[521];"
    for(const body of [
      sweep(2,"n","start")+sweep(0,"m")+sweep(1,"m"),
      sweep(0)+sweep(1,"s"),
      sweep(1)+sweep(2,"n").replaceAll("a[","b["),
      sweep(1)+"q:=p;"+sweep(2),
      sweep(1)+sweep(0)+sweep(2,"m"),
      sweep(0)+sweep(1).replace("p->p","s->s"),
      "each i<n {v=a[i];s->s+%v;q->q+%v*v;p->p+%s;}",
      "each i<n {v=a[i];q->q+%v*v;p->p+u32.popcount(v);}"
    ]) {
      const source=other+header+"m=(read<<8)|read;s:=7;p:=seed;"+(body.includes("q:=")?"":"q:=13;")+body+outputs
      const run=image(source,target)
      const reference=machine(target,Buffer.from(directCompile(source,target,{release:false})))
      for(const [start,n,m] of [[0,0,0],[0,1,0],[0,128,128],[0,255,251],[0,255,259],
          [0,397,397],[9,277,277],[0,521,522],[0,522,521],[7,2,3]]) {
        const input=Buffer.of(start,n>>8,n,29,m>>8,m)
        const r=run(input),scalar=reference(input),label=body+" "+[start,n,m]
        assert.equal(r.status,scalar.status,label)
        assert.equal(Buffer.compare(r.stdout,scalar.stdout),0,label)
        checks++
      }
    }
    const carry=`buffer gap[3];buffer a[66753];
      main={n=read into a[0..a.size];s:=0xffffffed;p:=9;q:=5;
        ${sweep(2)+sweep(1)+sweep(0)}${outputs}`
    const large=image(carry,target,0x6e809414)
    for(const n of [66048,66051,66052,66176,66753]) {
      const r=large(Buffer.alloc(n,255))
      assert.equal(r.status,0)
      assert.deepEqual(r.stdout.toString().trim().split("\n").map(Number),
        [(0xffffffed+255*n)>>>0,9+8*n,(5+65025*n)>>>0])
      checks++
    }
  }

  // Prefix counts behind a bitmap or in another owner. Unaligned
  // offsets, wrapping rows, zero quotients and zero divisors may
  // invalidate any lane. The scalar first failure must win.
  const rankSource=`buffer pad[3];buffer den[59]:u32;
    buffer words[149]:u32;buffer heads[49]:u32;
    narrow(n,lo,hi,row)={
      sum:=0xfffffff2;
      each i in lo..hi {
        bit=((n/den[i])-%1)>>1;
        block=row+%(bit>>5);
        low=words[block]&(0xffffffff>>((~bit)&31));
        sum->sum+%words[block+%103]+%u32.popcount(low);
      }
      sum;
    }
    inverted(n,lo,hi)={
      sum:=0xffffffff;
      each i in lo..hi {
        bit=((n/den[i])-%1)>>1;
        block=bit>>5;
        low=(~words[block])&(0xffffffff>>((~bit)&31));
        sum->sum+%heads[block]+%u32.popcount(low);
      }
      sum;
    }
    main={lo=read;hi=read;mode=read;pos=read;seed=read;choose=read;
      each i<59 {den[i]->2+((411*i+seed)&127);}
      each i<149 {words[i]->0xf6ac1239-%i*%0x373fa925;}
      each i<49 {heads[i]->0xe53ec54b+%i*%0xcc9b16ab;}
      when mode==1 or mode==3 {den[pos]->0;}
      when mode==2 or mode==4 {den[pos]->10000;}
      when mode==3 {den[pos+1]->10000;}
      when mode==4 {den[pos+1]->0;}
      row={mode==5=>0xffffffff;mode==6=>170;mode==7=>35;5;};
      n=3871+seed;
      when choose==0 {print narrow(n,lo,hi,row);}
      when choose==1 {print inverted(n,lo,hi);}
      0;
    }`
  for(const target of arms) {
    const run=image(rankSource,target,0x7a4a3022)
    const scalar=machine(target,Buffer.from(directCompile(rankSource,target,{release:false})))
    for(const [lo,hi] of [[0,0],[9,5],[0,4],[0,5],[1,9],[3,14],[7,42],[0,59],[3,60]])
      for(const mode of [0,1,2,3,4,5,6,7])for(const choose of [0,1])
        for(const pos of [0,1,2,3,4,5,7,8,17,25,41,57]) {
          const input=Buffer.of(lo,hi,mode,pos,(pos*37+hi*5+lo)&255,choose)
          const expected=scalar(input),actual=run(input)
          const label=target+" divisor ranks "+[...input]
          assert.equal(actual.status,expected.status,label)
          assert.deepEqual(actual.stdout,expected.stdout,label)
          checks++
        }
    for(const mutation of [
      rankSource.replaceAll("n/den[i]","sum/den[i]"),
      rankSource.replaceAll("-%1)>>1","-1)>>1"),
      rankSource.replaceAll("+%u32.popcount(low)","+u32.popcount(low)"),
      rankSource.replaceAll("(~bit)&31","(~bit)&15")
    ]) {
      const bytes=Buffer.from(directCompile(mutation,target,{release:true}))
      assert(!bytes.includes(Buffer.of(0x22,0x30,0x4a,0x7a)),target+" unproven rank loop")
    }
  }

  // No prime data. Use different tag and rank widths, an unaligned
  // owner, a sliced destination and a mid-group tag or threshold miss.
  const pages=`buffer dst[199]:u32;buffer gap[3];buffer tag[19]:u32;
    buffer prefix[135]:u32;buffer map[135]:u32;buffer src[199]:u32;
    apply(edit out:[u32],keys:[u32])={
      each i,key in keys {
        page=key>>9;
        key<8192 or tag[3+%(page&15)]!=page=>false;
        at=7+%((key>>6)&127);
        v=prefix[at]+%u32.popcount(map[at]&~(~(key&1)<<(key>>1)));
        out[i]->v;
      }
      true;
    }
    main={n=read;mode=read;where=read;skip=read;
      each j<16 {tag[j+3]->j+16;}
      each j<135 {prefix[j]->0xfffffff3+%j*%65539;map[j]->j*%0x0785ab19;}
      each j<199 {dst[j]->0xabcdef98;src[j]->8192+((j*4051)&8191);}
      when mode==1 {src[where+2]->where;}
      when mode==2 {src[where+2]->src[where+2]+8192;}
      when mode==3 {src[where+2]->8192+where;}
      ok=apply(edit dst[1..n+1-skip],src[2..n+2]);
      ok=>0;18;
    }`
  const paired=pages.replace("buffer map[135]:u32;","buffer map[135]:u32;buffer pairs[263]:u32;")
    .replace("at=7+%((key>>6)&127);","at=7+%(((key>>6)&127)<<1);")
    .replace("prefix[at]","pairs[at]").replace("map[at]","pairs[at+%1]")
    .replace("each j<199",`each j<128 {pairs[7+j*2]->prefix[7+j];pairs[8+j*2]->map[7+j];}
      each j<199`)
  // Arbitrary unsigned thresholds need the register form of CCMP.
  // A nonconstant loop exit must still observe the same key and cursor.
  for(const target of arms)for(const [cutoff,source] of [
    [8192,pages],
    [8192,paired],
    [8579,paired.replace("key<8192","key<8579").replace("true;","keys.size>3;")],
    [8579,pages.replace("key<8192","key<8579").replace("true;","keys.size>3;")]
  ]) {
    const packed=source.includes("buffer pairs")
    const run=image(source,target,packed?0xf86178e2:0x7a440000)
    const scalar=machine(target,Buffer.from(directCompile(source,target,{release:false})))
    for(const n of [0,1,3,4,5,8,9,16,63,64,127,193])for(const mode of [0,1,2,3]) {
      for(const where of [0,1,2,3,4,7,9,15,27,31,45,63,64,126,188,192])for(const skip of n?[0,1]:[0]) {
        const input=Buffer.of(n,mode,where,skip),options={bufferBytes:199*4}
        const expected=scalar(input,options),actual=run(input,options)
        const label=target+" tagged bitmap "+[packed,cutoff,n,mode,where,skip]
        assert.equal(actual.status,expected.status,label)
        assert.equal(Buffer.compare(actual.buffers,expected.buffers),0,label)
        checks++
      }
    }
  }

  for(const target of arms)for(const mutation of [
    paired.replace("pairs[263]","pairs[262]"),
    paired.replace("pairs[at+%1]","map[at+%1]"),
    paired.replace("pairs[at+%1]","pairs[at+%2]"),
    paired.replace("&127)<<1","&127)<<2")
  ]) {
    const code=Buffer.from(directCompile(mutation,target,{release:true}))
    assert(!code.includes(Buffer.of(0xe2,0x78,0x61,0xf8)),target+" unproven pair extent")
  }

  // Interleaved fixed records with a visible local index, shifted
  // masks and an unaligned owner. Use Wasm as an independent oracle.
  const fields=`buffer gap[3];buffer data[71]:u32;buffer other[71]:u32;
    live(x)={at=7+%(((x>>2)&31)<<1);
      a=data[at]+%data[at+%1];
      print at;
      a;
    }
    dead(x)={at=7+%(((x>>29)&7)<<1);
      data[at]^data[at+%1];
    }
    masks(a,b,x,y)={
      print x&~(~(a&17)<<(b>>38));
      print y+%(x&~(~(a&0x80000001)<<(a>>3)));
      print y+%(x&~(~(a&0x80000001)<<(a>>0)));
      print a^((b+%(y&~(~(x&0)<<(a>>31)))));
      print x+%(y+%(a+%(b&~(~(x&2147483647)<<(y>>2)))));
      0;
    }
    main={x=(read<<24)|(read<<16)|(read<<8)|read;
      each i<71 {data[i]->0xf732ec31+%i*%0x1234567;other[i]->~data[i];}
      print live(x);print dead(x);
      print data[7+%((x>>3)&63)];
      do masks(x,(x*%31337),~x,x+%31);0;}`
  for(const [s,fuse] of [
    [fields,true],
    [fields.replaceAll("data[at+%1]","other[at+%1]"),false],
    [fields.replaceAll("data[at+%1]","data[at+%2]"),false],
    [fields.replaceAll("7+%(((","8+%(((").replaceAll("&7)<<1","&31)<<1").replaceAll(">>29"," >>2"),false],
    [fields.replaceAll("<<1);","<<2);"),false],
    [fields.replaceAll("at+%1","at+1"),false],
    [fields.replaceAll("7+%(((","0xfffffff0+%((("),false],
  ]) {
    const expected=directCompile(s,"wasm32",{release:false})
    const cases=Array.from({length:192},(_,i)=>{
      const input=Buffer.alloc(4)
      input.writeUInt32BE(i<128?i:Math.imul(i,0x9e3779b9)>>>0)
      try {return [input,execute(expected,input)]}
      catch(error) {
        if(!(error instanceof WebAssembly.RuntimeError)||fuse)throw error
        return [input,null]
      }
    })
    for(const target of arms) {
      const code=Buffer.from(directCompile(s,target,{release:true}))
      assert.equal(code.includes(Buffer.of(0x63,0x10,0x40,0x29)),fuse,target+" scalar pair")
      const run=image(s,target,0x0a270084)
      const scalar=machine(target,Buffer.from(directCompile(s,target,{release:false})))
      for(const [input,result] of cases) {
        const label=target+" pair "+input.toString("hex")
        const got=run(input),base=scalar(input)
        assert.equal(got.status,result?result[0]:71,label)
        assert.deepEqual(got.stdout,result?result[1]:base.stdout,label)
        assert.equal(got.status,base.status,label)
        checks++
      }
    }
  }

  // A bound from one predecessor must not survive a join, reassignment
  // or wrapping arithmetic that can take the subscript outside the owner.
  const guarded=`buffer a[52]:u32;buffer pad[2048];
    main={mode=read;x=(read<<24)|(read<<16)|(read<<8)|read;
      each i<52 {a[i]->i*%111;}
      k:=(x>>3)&31;
      when mode==0 {print a[21+%((x>>3)&31)];}
      when mode==1 {print a[k+%21];}
      when mode==2 {print a[22+%((x>>3)&31)];}
      when mode==3 {print a[(x&63)+%21];}
      when mode==4 {k->x;print a[k+%21];}
      when mode==5 {when x>17 {k->x;} print a[k];}
      when mode==6 {v={x>3=>x;k;};print a[v+%1];}
      when mode==7 {v={x>3=>k;x+%52;};print a[v];}
      when mode==8 {k->k+%52;print a[k];}
      when mode==9 {k->k|64;print a[k+%1];}
      when mode==10 {v=x%32;print a[v+%21];}
      when mode==11 {print a[(x&31)+%0xfffffff8];}
      0;}`
  const reference=directCompile(guarded,"wasm32",{release:false})
  for(const target of native) {
    const run=image(guarded,target)
    for(let mode=0;mode<12;mode++)for(const x of [...constants,21,30,48,51,52,53,63,77,127,248,255]) {
      const input=Buffer.alloc(5)
      input[0]=mode
      input.writeUInt32BE(x,1)
      let expected
      try {expected=execute(reference,input)}
      catch(error) {if(!(error instanceof WebAssembly.RuntimeError))throw error}
      const r=run(input),label=target+" subscript "+mode+","+x
      assert.equal(r.status,expected?0:71,label)
      if(expected)assert.equal(Buffer.compare(r.stdout,expected[1]),0,label)
      checks++
    }
  }
  // Exercise fallible values in partially evaluated expressions. An
  // early exit must preserve its own status and run each cleanup once.
  const cleanups=`buffer trace[1]:u32;
    note(v)={trace[0]->trace[0]*%10+%v;0;}
    pick(mode,tag)?={do note(tag);mode==tag=>fail 70+tag;tag*11;}
    work(mode)?={
      defer note(7);
      x=3+%pick(mode,1)?;
      defer note(6);
      factor={mode==0=>5;pick(mode,2)?;};
      y=x*%factor+%pick(mode,3)?;
      defer note(5);
      mode==4=>y+%pick(mode,4)?;
      y+%x;
    }
    main={mode=read;print work(mode) catch e=>e;print trace[0];0;}`
  const outcomes=[[117,13567],[71,17],[72,1267],[73,12367],[74,1234567],[355,123567]]
  for(const target of native) {
    const run=image(cleanups,target)
    for(const [mode,expected] of outcomes.entries()) {
      const r=run(Buffer.of(mode))
      assert.equal(r.status,0,target)
      assert.deepEqual(r.stdout.toString().trim().split("\n").map(Number),expected,target+" cleanup "+mode)
      checks++
    }
  }
  // Delay saving the frame until a non-leaf suffix. Exercise all
  // six argument registers, repeated entries, a live local across the
  // transition, a self call and an early fallible result.
  const frames=`buffer state[2]:u32;
    slow(x,y)={state[0]->state[0]+%1;x*%0x31415927+%y;}
    fast(a,b)={a<128=>{v=a^b;state[1]->v;v+%state[0];}slow(a,b);}
    fallible(a,b)?={a==b=>fail 61;a<b=>b-%a;slow(b,a);}
    join(a,b)={s:=a;each i<b {s->s+%i;}s>1024=>s;slow(s,b);}
    multi(a,b,c,d,e,f)={a==0=>b+%c+%d+%e+%f;slow(a+%c+%e,b+%d+%f);}
    recurse(v)={v<2=>v;recurse(v-1);}
    main={
      a=read;b=read;
      print fast(a,b);print fast(b,a);
      print fallible(a,b) catch e=>e;print join(a,b);
      print multi(a,1,3,b,5,7);print multi(b,4,a,2,5,9);
      print recurse(a);print state[0];print state[1];0;
    }`
  const frameRef=directCompile(frames,"wasm32",{release:false})
  for(const target of arms) {
    const run=image(frames,target,0x2a1003e3) // MOV W3, W16 before the prologue
    for(const a of [0,1,2,3,7,37,127,128,129,250,255])for(const b of [0,1,2,26,45,46,127,128,255,a]) {
      const input=Buffer.of(a,b),result=run(input)
      assert.deepEqual([result.status,result.stdout],execute(frameRef,input),target+" frame "+[a,b])
      checks++
    }
  }
  // Search by byte and word. Hit all four word positions, including
  // payloads with no low bits set, and let early returns precede a bad
  // bound. A conditional body that mutates future lanes must stay scalar.
  for(const byte of [false,true])for(const view of [false,true]) {
    const kind=byte?"u8":"u32", cap=view?80:87, base=view?3:0, items=view?"v":"data"
    const source=`buffer data[87]${byte?"":":u32"};
      find(${view?"v:["+kind+"],":""}lo,hi)={
        each i in lo..hi {${items}[i]!=0=>i;}
        hi;
      }
      main={
        lo=read;hi=read;p=read;q=read;
        when p<${cap} {data[${base}+p]->${byte?"128":"0x80000000"};}
        when q<${cap} {data[${base}+q]->${byte?"255":"0xffffffff"};}
        print find(${view?"data[3..83],":""}lo,hi);
        0;
      }`
    const ref=directCompile(source,"wasm32",{release:false})
    const cases=[]
    for(const lo of [0,1,3,7,12]) {
      for(let hi=lo;hi<=lo+36;hi++) {
        for(const p of [hi-1,hi,255])cases.push([lo,hi,p<0?255:p,255])
      }
      for(let i=0;i<40;i++)cases.push([lo,cap,lo+i,lo+47-i])
      for(const hi of [0,cap-1,cap,cap+1,255])
        for(const p of [0,lo,cap-1,255])cases.push([lo,hi,p,255])
    }
    cases.push([254,17,0,255],[254,255,0,0],[85,85,0,0],[255,255,255,255])
    const expected=cases.map(([lo,hi,p,q])=>{
      const input=Buffer.of(lo,hi,p,q)
      const result=Math.min(hi,...[p,q].filter(i=>i>=lo&&i<cap))
      if(lo<hi&&hi>cap&&result>=cap) {
        assert.throws(()=>execute(ref,input),WebAssembly.RuntimeError)
        return {input,status:71}
      }
      const value=Buffer.from(result+"\n")
      assert.deepEqual(execute(ref,input),[0,value])
      return {input,status:0,value}
    })
    for(const target of arms) {
      const run=image(source,target,0xaa010002)
      for(const {input,status,value} of expected) {
        const label=[target,kind,view,...input].join(" ")
        const result=run(input)
        assert.equal(result.status,status,label)
        if(!status)assert(result.stdout.equals(value),label)
        checks++
      }
    }
  }
  // Search a checked slice, a fixed buffer or a little-endian word
  // stream. Include two hits, prefixes with nonzero offsets, a scalar
  // outside the byte range, and a hit preceding a failing subscript.
  for(const kind of ["byte","word","le"])for(const view of (kind==="le"?[false]:[false,true])){
    const bytes=kind==="byte",raw=kind==="le",cap=bytes?411:109
    const extent=(view?cap+7:cap)*(raw?4:1)
    const param=view?"v:["+(bytes?"u8":"u32")+"],":""
    const input=view?"data[3.."+(3+cap)+"],":""
    const sub=raw?"data[i<<2:le32]":view?"v[i]":"data[i]"
    const src=`buffer data[${extent}]${bytes||raw?"":":u32"};
      first(${param}lo,hi,key)={each i in lo..hi {${sub}==key=>i;} hi;}
      other(${param}lo,hi,key)={each i in lo..hi {${sub}!=key=>i;} hi;}
      flag(${param}lo,hi,key)={each i in lo..hi {${sub}!=key=>1;} 0;}
      main={
        op=read;lo=read;hi=read+(read<<8);
        p=read+(read<<8);q=read+(read<<8);
        a=read;b=read;
        key={b==1=>256; ${bytes?"a":"(a*%0x01010101)^0x80200000"};};
        base={op==0=>key^128;key;};
        each j<${cap} {
          i=j+${view?3:0};x={j==p=>base^128;j==q=>base^${bytes?1:"0x80000000"};base;};
          ${raw?"data[i<<2:le32]":"data[i]"}->x;
        }
        op==0=>{print first(${input}lo,hi,key);0;}
        op==1=>{print other(${input}lo,hi,key);0;}
        print flag(${input}lo,hi,key);0;
      }`
    const scalar=directCompile(src,"wasm32",{release:false})
    const group=bytes?128:32
    const cases=[]
    for(const op of [0,1,2]){
      for(const lo of [0,3,9]){
        for(const size of [0,1,group-1,group,group+1,2*group-1,2*group,2*group+1,cap-lo,cap-lo+1]){
          const hi=lo+size
          for(const offset of [0,group-1,group,group+1,2*group,size-1,65535]) {
            cases.push([op,lo,hi,offset===65535?offset:lo+offset,offset===0?lo+1:65535,213,0])
          }
        }
      }
      for(let i=0;i<group;i++)cases.push([op,2,cap,2+group+i,2+group+(group-1-i),51,0])
      cases.push([op,4,cap,65535,65535,0,1],[op,7,3,2,3,127,0],[op,1,cap,65535,cap-1,0,0])
    }
    const inputs=cases.map(([op,lo,hi,p,q,a,b])=>{
      const data=Buffer.of(op,lo,hi,hi>>8,p,p>>8,q,q>>8,a,b)
      let result=null
      try{result=execute(scalar,data)}catch(e){assert(e instanceof WebAssembly.RuntimeError)}
      return [data,result]
    })
    for(const target of arms){
      const run=image(src,target,0x6e301c00)
      for(const [input,expected] of inputs){
        const r=run(input),label=[target,kind,view,input.toString("hex")].join(" ")
        if(expected)assert.deepEqual([r.status,r.stdout],expected,label)
        else assert.equal(r.status,71,label)
        checks++
      }
    }
  }
  const cascade=`buffer a[129]:u32;
    main={a[1]->1;s:=0;
      each i<128 {when a[i]!=0 {s->s+i;a[i+1]->1;}}
      print s;0;}`
  for(const target of arms) {
    const r=image(cascade,target)(Buffer.alloc(0))
    assert.equal(r.status,0,target)
    assert.equal(r.stdout.toString(),"8128\n",target)
    checks++
  }
  console.log("ok ",checks,"wrapping reductions, paged bitmaps, zero searches, range proofs and fallbacks")
}
