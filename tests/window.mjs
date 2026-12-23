// Compare the register-resident counted loop with development Wasm
// and inspect the committed writes at a failing load or store.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

export function verifyArmWindows({all,directCompile,seedCompile,execute}) {
  let count=0, faults=0, plans=0
  function check(src,cases,expect,inspect) {
    const ref=directCompile(src,"wasm32",{release:false})
    const outputs=cases.map(input=>{
      try{return execute(ref,input)}
      catch(e){if(!(e instanceof WebAssembly.RuntimeError))throw e;return [71,Buffer.alloc(0)]}
    })
    for(const target of all.filter(t=>t.endsWith("arm64")))for(const release of [false,true]){
      const image=Buffer.from(directCompile(src,target,{release}))
      assert.deepEqual(image,Buffer.from(seedCompile(src,target,{release})),src)
      // Scalar indexing can also emit UXTW. Require the store inside
      // the counted loop, after its precheck and before the matching
      // increment, comparison and B.LO to the first loop instruction.
      if(release && expect!==undefined){
        let found=false, subset=false, clipped=false, guarded=false
        const word=i=>image.readUInt32LE(i)
        for(let i=12;i+4<=image.length;i+=4){
          const branch=word(i)
          if((branch&0xff00001f)>>>0!==0x54000003)continue
          const first=i+((branch<<8)>>11)
          if(first<8 || first>=i-8 || word(first-8)!==word(i-4))continue
          const index=(word(i-4)>>>5)&31
          if(word(i-8)!==0x11000400+index*33 || (word(first-4)&0xff00001f)>>>0!==0x54000002)continue
          if(first>=12 && ((word(first-12)&0xffe0fc00)>>>0)===0x1a803000
              && (word(first-12)&31)===((word(i-4)>>>16)&31) && ((word(i+8)&0xff00001f)>>>0)===0x54000003)clipped=true
          for(let p=first;p<i-8;p+=4){
            const op=(word(p)&0xffe0fc00)>>>0
            if(typeof expect==="number" && (word(p)&0xff00001f)>>>0===0x54000002 &&
                ((word(p-4)&0xfffffc1f)>>>0)===0x7100001f+expect*1024)guarded=true
            if(op===0x6a200000 && (word(p)&31)===31)subset=true
            if(op===0xb8205800 || op===0x38204800){
              found=true
              if(expect==="fixed")assert.equal((word(p)>>>16)&31,index,src)
            }
            if(expect==="fixed")assert.notEqual((word(p)&0xff00001f)>>>0,0x54000002,src)
          }
        }
        if(expect==="ordered" || expect==="clipped")assert.equal(clipped,expect==="clipped",target+" "+src)
        if(typeof expect==="number"){
          assert(guarded, target+" missing in-loop capacity check")
          assert(outputs.every(([status])=>status===71),src)
        }
        assert.equal(found,!!expect,target+" "+src)
        if(src.includes("(a&b)==(b)") || src.includes("(a)==(a|b)"))assert(subset,src)
        if(found)++plans
      }
      const run=machine(target,image)
      cases.forEach((input,i)=>{
        const [status,out]=outputs[i]
        const r=run(input,inspect?{bufferBytes:17}:{})
        const context=target+" "+release+" "+input.toString("hex")+" "+src
        assert.equal(r.status,status,context)
        assert.deepEqual(r.stdout,out,context)
        if(inspect)inspect(r.buffers,input)
        if(status)++faults
        ++count
      })
    }
  }

  // A successful access can narrow i for a second load, but a
  // smaller buffer still has to reject its first invalid index.
  check(`buffer x[10]; buffer y[7]; main={
    n=read;
    each i<n { x[i]->(x[i]+%i)+%1; y[i]->x[i]; }
    print x[1];0;}`,[0,1,6,7,8,9,10,255].map(n=>Buffer.of(n)),true,(data,[n])=>{
      const expected=Buffer.alloc(17)
      for(let i=0;i<n;i++){expected[i]=i+1;if(i===7)break;expected[10+i]=i+1}
      assert.deepEqual(data,expected)
    })

  // Clip a leading check, keeping the original end for a possible
  // trap after the valid prefix. The guard may leave the loop early.
  // A write before that check must still run on the failing iteration.
  for(const size of [9,4096,5001])for(const prior of [false,true]){
    const bias=size-9
    const inputs=[0,1,3,8,9,11,255].flatMap(stop=>
      [[0,0],[0,9],[0,10],[3,1],[7,9],[8,10],[9,9],[9,10],[10,11]].map(([a,b])=>Buffer.of(stop,a,b)))
    const src=`buffer log[1]; buffer xs[${size}];
      run(x,a,b)={s:=0; each i in a..b {
        ${prior?"log[0]->log[0]+%1;":""}
        xs[i]->xs[i]+%1;s->s+%xs[i];
        when i==x {true => s+%100;}
      } s;}
      main={x=read;a=read;b=read;
        print run(x+%${bias},a+%${bias},b+%${bias});print log[0];0;}`
    check(src,inputs,prior?"ordered":"clipped",(data,[stop,a,b])=>{
      const expected=Buffer.alloc(17)
      for(let i=a;i<b;i++){
        if(prior)++expected[0]
        if(i>=9)break
        if(1+i+bias<17)++expected[1+i+bias]
        if(i===stop)break
      }
      assert.deepEqual(data,expected)
    })
  }

  const bytes=[0,1,7,18,31,32,128,254,255].map(n=>Buffer.of(n))
  const bucket=`buffer bytes[25]; buffer bins[16]:u32; buffer keys[17]:u32;
    run(x)={s:=x; each i<17 {
      s->((s<<2)|bytes[i+%8])&15;
      bins[s]->bins[s]+%1;
      keys[i]->bins[s]^bytes[i+%3];
    } s;}
    main={a=read; each i<25{bytes[i]->(a+%i)*%17;}
      print run(a); each i<16{print bins[i];}each i<17{print keys[i];}0;}`
  check(bucket,bytes,true)
  check(bucket.replace("i+%8","i+%9"),bytes,true)
  check(bucket.replace("i+%8","i+%0xffffffff"),bytes,true)
  // Only a proven limit can absorb the bias of a checked
  // access. Sibling loads in a store value use separate bases.
  check(bucket.replace("i+%8","i+8"),bytes,true)
  // The addition fits u32 but the last access must still fault. A
  // register loop is legal only with the per-iteration bounds branch.
  check(bucket.replace("i+%8","i+9"),bytes,25)
  for(const type of ["",":u32"])for(const op of ["+","+%"]){
    for(const index of ["i"+op+"8","i"+op+"0","i"+op+"4"]){
      check(`buffer a[17]${type};
        main={x=read;
          each i<9 {
            a[${index}]->(a[i]+%x)^a[i${op}1];
            a[i${op}7]->a[${index}]+%(a[i]<<1);
          }
          each j<17{print a[j];}0;}`,bytes,"fixed")
    }
    for(const term of ["((i+%2)^x)&7","(i+%2)-%1","(i+%2)+%x","(i+%2)*%x","i+%0xffffffff"]){
      check(`buffer a[17]${type};
        main={x=read;
          each i<9 {a[${term}]->a[i${op}3]+%x;}
          each j<17{print a[j];}0;}`,bytes)
    }
  }
  for(const op of ["+","+%"]){
    const expr=`buffer a[17];
      main={x=read;
        each i<9 {
          a[i${op}8]->a[i]+%x;
          a[i${op}9]->a[i${op}8]+%1;
        }
        write from a[0..17];0;}`
    check(expr,bytes,17,(data,[x])=>{
      const expected=Buffer.alloc(17)
      for(let i=0;i<9;i++){
        expected[i+8]=expected[i]+x
        if(i<8)expected[i+9]=expected[i+8]+1
      }
      assert.deepEqual(data,expected)
    })
  }

  const cases=[]
  for(const x of [0,1,31,32,63,255])for(const [a,b] of [[0,0],[0,1],[0,9],[3,8],[7,9],[9,8],[9,10],[0,10],[255,255]])
    cases.push(Buffer.of(x,a,b))
  for(const term of ["s+%(x>>13)","(s<<3)^(x>>17)","(s>>2)+%(x<<31)","(s>>11)&0xfff",
     "(s>>1)&0x7fffffff","(s>>31)&3","(s>>4)&0xffffffff","(s>>x)&0xffff",
     "(s>>31)*%2","s*%0","s*%1","s*%2","(s*%4)>>3","s*%0x80000000",
     "(s*%3)^x","(s+%x)*%a","(s-%x)>>b","((s<<3)+%x)*%7","s^((x<<31)|a)",
     "(s>>3)-%(x>>2)","(s>>3)*%(x>>2)","s*%((x>>2)*%4)","s+%(xs[i]<<4)",
     "s+%i","s-%a","s*%x","s>>x","s<<x","s<<33","s>>32",
     "s&0xaaaa5555","s|0x80000001","s^0x55555555","(s<<2)+%x","(s<<5)*%(i+%3)",
     "s-(0)","0-%i","s+%4096","s-%65536","(s<<2)^(x<<3)","(s<<2)<<31",
     "s+%(xs[i]+%(x*%(i+%b)))","s^(xs[i]+%(x*%(i+%(b*%s))))"]){
    check(`buffer xs[9]:u32;
      f(x,a,b)={s:=x+%0xfffffff0;
        each i in a..b {s->(${term})+%xs[i];xs[i]->s;}
        s;}
      main={x=read;a=read;b=read;print f(x,a,b);each i<9{print xs[i];}0;}`,cases)
  }

  // Reassign a previously checked index, with narrow and wide data,
  // empty and reversed intervals, and faults in the first and last steps.
  for(const type of ["",":u32"])for(const term of ["t+%1","i+%x","i+%0xfffffffe","(i+%x)&7"]){
    check(`buffer data[9]${type};
      main={x=read;a=read;b=read;t:=x;
        each i in a..b { data[t]->data[t]+%11; t->${term}; data[t]->data[t]+%i; }
        print t; each j<9 {print data[j];} 0;}`,cases,true)
  }
  for(const variant of [
      "when i==x {out[i]->out[i]+%1;}",
      "out[i]->out[i]+i;",
      "out[i]->out[i]+%(i/3);",
      "out[i]->out[i]+%read;",
      "t:=out[i]; each j<i {t->(t*%3)^j;} out[i]->t;"
    ]){
    check(`buffer out[9];main={x=read;a=read;b=read;
        each i in a..b { ${variant} }
        print out[0];print out[8];0;}`,cases,false)
  }
  for(const [op, inline] of [
    ["x^(x>>17)",true],
    ["x+%(x<<6)",true],
    ["x^(x<<13); z=y^(y>>17); z^(z<<5)",true],
    ["x+%(x>>3); z=y^(y<<9); u=z^(z>>7); u-%(u<<31)",true],
    ["x+%(x>>3); z=y^(x<<9); z^(z>>7)",false],
    ["x+%(x>>3); z=y^(y<<9); u=z^(z>>7); v=u^(u<<3); v^(v>>2)",false],
    ["x+%(x>>3); y==2=>0; y^(y<<9)",false],
    ["x+%(x>>3); write y; y^(y<<9)",false],
  ]){
    const body=op.includes(";")?"y="+op:op
    check(`buffer out[9]:u32;mix(x)={${body};}
      run(seed)={s:=seed;
        each i in 1..9 { v=mix(s); s->v; n=mix(i); out[i]->(out[i]^n)+%s; }
        s;}
      main={x=read;print run(x);each j<9{print out[j];}0;}`,bytes,inline)
  }
  for(const [a,b] of [[0,0],[1,2],[5,4],[2,8],[3,9],[2,10],[5,255]]) {
    check(`buffer out[9];main={x=read;
      each i in ${a}..${b} {out[i]->out[i]+%x;}
      print out[7];0;}`,bytes,undefined,(data,[x])=>{
        const expected=Buffer.alloc(17)
        if(b>a && a<9)expected.fill(x,a,Math.min(b,9))
        assert.deepEqual(data,expected)
      })
  }

  // Leave the cached prefix through every comparison, with both
  // argument and stack locals live across the suffix. Re-enter after
  // a call, an early return, a write, and the next index increment.
  for(const cmp of ["==","!=","<",">","<=",">="]){
    const src=`buffer out[9]:u32;
      mix(x,y)={x==3=>y; (x<<3)^y;}
      run(x,a,b)={s:=x;extra:=x+%3;
        each i in a..b {
          v=out[i]+%i;
          out[i]->v+%s;
          s->s+%v;
          when (v&7) ${cmp} x {
            z=mix(v,extra);
            extra->z+%s;
            when x==7 and i>2 { print s; true => extra; }
            s->s^extra;
            out[i]->s;
          }
        }
        s+%extra;}
      main={x=read;a=read;b=read;print run(x,a,b);each i<9{print out[i];}0;}`
    check(src,cases.concat([Buffer.of(7,2,9),Buffer.of(7,0,10)]),true)
  }
  for(const body of [
    "when (x<<3)==(s<<2) {s->s^x;}",
    "when s!=0 and x>0 {out[i]->s+%out[i];}",
    "when i==a {s->s+%1;}",
    "when i>0 {s->s^out[i-%1];}",
    "when i>=x {s->s+%1; when i==3 { print s; true => s; }}",
  ])check(`buffer out[9];run(x,a,b)={s:=x;
    each i in a..b {out[i]->out[i]+%x;s->s+%i;${body}} s;}
    main={x=read;a=read;b=read;print run(x,a,b);each j<9{print out[j];}0;}`,cases,true)

  check(`buffer out[17];main={x=read;n=read;
    each i<n {out[i]->out[i]+%1;when i==x{out[i+%1]->7;}}
    0;}`,[0,1,5,15,16,17,255].flatMap(x=>[0,7,17,18,32].map(n=>Buffer.of(x,n))),true,(data,[x,n])=>{
      const expected=Buffer.alloc(17)
      for(let i=0;i<Math.min(17,n);++i){expected[i]++;if(i===x&&i<16)expected[i+1]=7}
      assert.deepEqual(data,expected)
    })

  // Identical destinations and no effects permit predicating every
  // literal branch. Test all comparisons, ties where the first rule
  // wins, a changed input, and the default with no matching rule.
  const maps=[0,1,6,7,8,9,10,127,128,129,233,255].flatMap(x=>
    [0,1,7,17,18].map(n=>Buffer.of(x,n)))
  for(const op of ["==","!=","<",">","<=",">="]){
    for(const n of [1,3,6]){
      const rules=Array.from({length:n},(_,i)=>
        "v"+op+[127,7,128,0,255,8][i]+"=>"+[0,77,101,0xffffffff,241,15][i]+";").join("")
      check(`buffer dst[17];run(x,n)={v:=x;
        each i<n {v->(v+%i)&255;z={${rules} 199;}; dst[i]->z;}
        v;}
        main={print run(read,read);write from dst[0..17];0;}`,maps,true)
    }
    check(`buffer dst[17];run(x,n)={v:=x;
      each i<n {t={v${op}7=>128;v==7=>0;v<251=>255;1;}; v->t; dst[i]->v;}
      v;}
      main={print run(read,read);write from dst[0..17];0;}`,maps,true)
  }
  for(const body of [
    "v<128=>dst[v];", "v<7=>v;", "v==7=>x-8;", "v>2147483648=>7;",
    "v<1=>1;v<2=>2;v<3=>3;v<4=>4;v<5=>5;v<6=>6;v<7=>7;"
  ])check(`buffer dst[17];run(x,n)={v:=x;
      each i<n {v->(v+%i)&255;z={${body} 9;}; dst[i]->z;}
      v;}
      main={print run(read,read);write from dst[0..17];0;}`,maps,false)

  check(`buffer dst[17]; report(x)={write x;x;}
    run(x,n)={each i<n{v=x+%i; z={v<7=>report(v); v>9=>1; 0;}; dst[i]->z;} 0;}
    main={print run(read,read);write from dst[0..17];0;}`,maps.filter(([,n])=>n<=17),false)

  // The same flags can test a subset or a zero result. Keep a
  // normal comparison when both sides remain live or the relation
  // is ordered. Include high-bit values and several empty intervals.
  for(const comparison of ["==","!="])for(const [lhs,rhs] of [
    ["a&b","a"],["a&b","b"],["a","a|b"],["b","a|b"],
    ["a&255","0"],["a&b","0"],["a^b","0"],["0","a-%b"],
    ["a&b","i"],["a&b","a+%i"],["(a<<2)&b","a"]
  ]){
    check(`buffer dst[17];run(x,n)={s:=0; b=x*%16843009;
      each i<n {a=dst[i]+%i*%2654435769;dst[i]->a;
        when (${lhs})${comparison}(${rhs}) { s->s+%1; dst[i]->(a^b); }
      } s;}
      main={print run(read,read);write from dst[0..17];0;}`,maps,true)
  }

  // High slots use W10 for stack addressing. Spilling the plan would
  // alias the live invariant registers, so the last case must fall back.
  for(const width of [0,8,70,89])for(const pressure of [2,16]){
    const pad=Array.from({length:width},(_,j)=>"p"+j+"=x+%"+j+";").join("")
    const keep=Array.from({length:width},(_,j)=>"+%p"+j).join("")
    const constants=Array.from({length:pressure},(_,j)=>"*%"+(12434121+j)).join("")
    const src=`buffer out[9]:u32; main={
      x=read;a=read;b=read;${pad} s:=x;
      each i in a..b {s->(s^out[i])${constants};out[i]->s+%i;}
      print s${keep};print out[8];0;}`
    check(src,cases,pressure===2)
  }
  assert(plans>0 && faults>0)
  console.log("ok ",count,"ARM64 loop runs,",plans,"register plans,",faults,"out-of-range cases")
}
