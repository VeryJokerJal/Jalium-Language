// Four u32 locals fit in each 16-byte AArch64 stack slot. Exercise
// signed FP offsets, their first out-of-range address, and the full
// parameter range. Object receivers may also be live call arguments.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

const range=n=>Array.from({length:n},(_,i)=>i)
export function verifyFrames({compile,seedCompile,all,execute}){
  const targets=all.filter(t=>t.endsWith("arm64"))
  const size=[7,15,16,17,63,64,65,66,96,125,126]
  let runs=0
  for(const width of size){
    const slots=range(width)
    const body=slots.map(i=>`v${i}=x+%${i+300};`).join("")
    const total=slots.map(i=>"v"+i).join("+%")
    const source=`f(x)={${body}${total};}main={print f(read);0;}`
    for(const target of targets)for(const release of [false,true]){
      const label=target+" "+width+" "+release
      const image=Buffer.from(compile(source,target,{release}))
      assert(image.equals(Buffer.from(seedCompile(source,target,{release}))),label+" seed")
      const run=machine(target,image)
      for(const x of [0,1,255]){
        const {status,stdout,profile}=run(Buffer.of(x),{profile:true})
        assert.equal(status,0,label)
        assert.equal(stdout.toString(),slots.reduce((n,i)=>n+x+300+i,0)+"\n",label)
        if(width>=63)assert(profile.peak<=width*4+160,label+" peak "+profile.peak)
        runs++
      }
    }
  }
  // Ordinary scalar functions with nested calls. Preserve the live
  // left operand and arguments still pending when the last call runs.
  // Cross the 4/5-word frame boundary and 6/7-word ABI boundary.
  for (const count of [1,2,3,4,5,6,7,8]) for (const nested of [false,true]){
    const slots=range(count),args=slots.map(i=>"a"+i)
    const input=slots.map(i=>nested && i===count-1?"bump(read)":"read")
    const terms=slots.map(i=>`(a${i} *% ${i*7+3})`)
    const source=`buffer data[4];
      get()=data[0:le32];
      bump(x)={y=get(); (x +% y) ^ 197;}
      mix(${args})={extra=bump(a0); ${terms.join("+%")} +% extra +% get();}
      main={read into data[0..4]!=4=>65;
            print 23 +% mix(${input}) +% get();
            print get() +% (get() ^ get()) +% get();
            0;}`
    for (const target of targets) for (const release of [false,true]){
      const bytes=Buffer.from(compile(source,target,{release}))
      const label=target+" args="+count+" nested="+nested+" release="+release
      assert(bytes.equals(Buffer.from(seedCompile(source,target,{release}))),label+" seed")
      const run=machine(target,bytes)
      for(const initial of [0,37,0x80ff8071,0xffffffff]){
        const data=Buffer.alloc(4+count)
        data.writeUInt32LE(initial)
        const values=slots.map(i=>data[4+i]=(initial+i*23+81)&255)
        const bump=x=>((x+initial)^197)>>>0
        if(nested)values[count-1]=bump(values[count-1])
        const sum=values.reduce((v,x,i)=>v+Math.imul(x,i*7+3),0)
        const {status,stdout}=run(data,{chunk:2})
        assert.equal(status,0,label)
        assert.equal(stdout.toString(),((23+sum+bump(values[0])+2*initial)>>>0)+"\n"+((initial*2)>>>0)+"\n",label)
        runs++
      }
    }
  }
  const params=range(100).map(i=>"p"+i)
  const args=range(100).map(i=>i===49?"read":String(i))
  const multi=`f(${params})=${params.join("+%")};main={print f(${args});0;}`
  const recur=`count(n,a)={n==0=>a;
    b=a+%1;c=b+%2;d=c+%3;e=d+%4;f=e+%5;g=f+%6;
    count(n-1,g);}main={print count(read,0);0;}`
  const obj=`object Point(a,b,c,d,e){
    move(x)?->{x==0=>fail 39;a->a+%x,b->b^x;}
    amount()=a+%b+%c+%d+%e;}
    f(x)?={first:=Point(1,2,3,4,5);second:=Point(6,7,8,9,10);
    edit first.move(x)?;edit second.move(x)?;edit first.move(x)?;
    first.amount()+%second.amount();}
    main={print f(read) catch code=>code;0;}`
  const pairs=`f(x,y,z)=x+%(y*%z);g(x,y,z)=x-%(y*%z);
    main={x=read;y=x|0xffff0000;z=x+%7;print f(x,y,z);print g(x,y,z);0;}`
  // Multiple forward references share a target. The last function
  // also jumps backwards through a loop. Check real error and I/O exits.
  const refs=range(32)
  const forward=`${refs.map(i=>`f${i}(x)={x==${i}=>later(x);later(x+%1);}`).join("\n")}
    later(x)={s:=x;each i<3{s->s+%i;}s;}
    main={x=read;${refs.map(i=>`print f${i}(x);`).join("")}0;}`
  for(const [source,answer] of [
    [forward,x=>refs.map(i=>x+3+(x===i?0:1))],
    [multi,x=>[4901+x]], [recur,x=>[21*x]],
    [obj,x=>[x?48+3*x+(7^x):39]],
    [pairs,x=>{const y=Math.imul(x|0xffff0000,x+7);return [(x+y)>>>0,(x-y)>>>0]}]
  ])for(const target of all)for(const release of [false,true]){
    const label=target+" "+release+" "+source.slice(0,32)
    const image=Buffer.from(compile(source,target,{release}))
    assert(image.equals(Buffer.from(seedCompile(source,target,{release}))),label+" seed")
    const run=target==="wasm32"?null:machine(target,image)
    for(const x of [0,1,2,42,255]){
      const input=Buffer.of(x)
      const r=run?run(input):null
      const [status,out]=r?[r.status,r.stdout]:execute(image,input)
      assert.equal(status,0,label)
      assert.equal(out.toString(),answer(x).join("\n")+"\n",label+" "+x)
      runs++
    }
  }
  // The return window of a fallible edit is also a possible argument
  // window for the next edit. Include a clobbering helper, a field read,
  // an unaligned number of parameters, a branch and an early overflow.
  for(let width=1;width<=6;width++){
    const ids=range(width).map(i=>"v"+i)
    const zeros=ids.map((_,i)=>i+1)
    const common=`object Box(${ids}) {
        first()=v0;
        last()=${ids.at(-1)};
        put(arg)?->{
          a=arg+%1;b=a+%2;c=b+%3;d=c+%4;e=d+%5;
          arg==19=>fail 39;
          v0->e+%v0;
        }
      }
      bump(x) pure=x+%9;
      f(x)?={
        s:=x;
        box:=Box(${zeros});
        edit box.put(x)?;
        s->(s^box.first())+7;
        edit box.put(160-4*(((s+3)&15)+1))?;
        edit box.put(5)?;
        edit box.put(box.last())?;
        edit box.put(bump(x))?;
        when x>7 {edit box.put(x-1)?;}
        edit box.put(23-(x-1))?;
        box.first()+%s;
      }
      main={print f(read) catch code=>code;0;}`
    for(const target of all)for(const release of [false,true]){
      const image=Buffer.from(compile(common,target,{release}))
      const label=target+" width "+width+" "+release
      assert(image.equals(Buffer.from(seedCompile(common,target,{release}))),label+" seed")
      const run=target==="wasm32"?null:machine(target,image)
      for(const x of [0,1,5,6,7,8,10,19,20,21,23,24,25,31,255]){
        let a=x+16,s=(x^a)+7
        a+=160-4*(((s+3)&15)+1)+15
        a+=20
        const last=width===1?a:width
        a+=last+15+x+24
        if(x>7)a+=x+14
        const value=x===19||last===19||x===10||x===20||x===5?39:
          x===0||x>24?75:a+(24-x)+15+s
        const input=Buffer.of(x)
        const r=run?run(input):null
        const [status,out]=r?[r.status,r.stdout]:execute(image,input)
        assert.equal(status,0,label)
        assert.equal(out.toString(),value+"\n",label+" "+x)
        runs++
      }
    }
  }
  // The index is evaluated once. An overflow in a non-fallible getter
  // still traps inside a fallible caller. The byte following the index
  // is consumed only after the load has succeeded.
  for(const [index,offset] of [["x",0],["3+x",3],["x+5",5],["x+0xffffffff",0xffffffff]]) {
    for(const wide of [false,true]) {
      const src=`buffer data[19];
        item(x)=data[${index}${wide?":le32":""}];
        useItem()?=item(read)^read;
        main={ n=read into data[0..19];print useItem()?;0; }`
      for(const target of all)for(const release of [false,true]) {
        const label=target+" "+index+" wide="+wide+" release="+release
        const image=Buffer.from(compile(src,target,{release}))
        assert(image.equals(Buffer.from(seedCompile(src,target,{release}))),label+" seed")
        const run=target==="wasm32"?null:machine(target,image)
        for(const x of [0,1,3,9,10,11,12,13,14,15,16,18,19,255]){
          const input=Buffer.from([...range(19).map(i=>i*17+11),x,233,37])
          const at=x+offset
          if(at+(wide?4:1)>19){
            if(!run)assert.throws(()=>execute(image,input),WebAssembly.RuntimeError,label)
            else assert.equal(run(input).status,71,label+" "+x)
          }else{
            const expected=((wide?input.readUInt32LE(at):input[at])^233)>>>0
            const result=run?run(input):null
            const [status,stdout]=result?[result.status,result.stdout]:execute(image,input)
            assert.equal(status,0,label)
            assert.equal(stdout.toString(),expected+"\n",label+" "+x)
          }
          runs++
        }
      }
    }
  }
  // A promoted slot survives calls, a nested stack operand
  // and an early return. All four remain live across recurse.
  const nestedSlots=`buffer bytes[32];
    recur(x,d)={
      a=x ^ 0x81; b=x +% 523; c=x *% 107; e=x -% 918;
      d==0=>a^b^c^e;
      nextValue=recur(b^e,d-1);
      (a+%nextValue)^b^c^e;
    }
    main={x=read;d=read;z=recur(x,d);bytes[1:le32]->z;
      print recur(bytes[1:le32],d) ^ z;0;}`
  const recurValue=(x,d)=>{
    const a=x^0x81,b=x+523|0,c=Math.imul(x,107),e=x-918|0
    return (a+(d?recurValue(b^e,d-1):0))^b^c^e
  }
  // The first list's base follows the size word. The fast, zero-base
  // buffer addressing form must not read the header as a data byte.
  const shifted=`list xs[8]; get(n)={i=n&3;a=xs[i];b=xs[i^1];c=xs[i^2];d=xs[i^3];a+10*b+100*c+1000*d;}
    main={xs[]->1;xs[]->2;xs[]->3;xs[]->4;print get(read);0;}`
  for(const target of targets)for(const release of [false,true]){
    for(const source of [nestedSlots,shifted]){
      const label=target+" saved locals "+release
      const image=Buffer.from(compile(source,target,{release}))
      assert(image.equals(Buffer.from(seedCompile(source,target,{release}))),label+" seed")
      const run=machine(target,image)
      for(const x of [0,1,2,3,17,254,255])for(const d of [0,1,2,7,19]){
        const z=recurValue(x,d)
        const want=source===nestedSlots?(recurValue(z,d)^z)>>>0:
          [0,1,2,3].reduce((s,n)=>s+(((x&3)^n)+1)*10**n,0)
        const {status,stdout}=run(Buffer.of(x,d))
        assert.equal(status,0,label)
        assert.equal(stdout.toString(),want+"\n",label+" "+x+" "+d)
        runs++
      }
    }
  }
  // Force a nontrivial body, a byte read and an unaligned word read
  // before and after another call. Cover the complete top of u32.
  for(const size of [65535,65536,2**24,2**25,2**26-1,2**26]){
    const source=`buffer data[${size}];
      step(x)={v:=x;${"v->(v^x)+%1;".repeat(1100)}v;}
      inspect(x)={i=x;a=data[i];z=step(a);b=data[i:le32];c=data[i];z +% b +% c;}
      main={read into data[0..4]!=4=>65;i=data[0:le32];
        data[${size-4}:le32]->0x87654321;print inspect(i);0;}`
    for(const target of targets)for(const release of [false,true]){
      const label=target+" word limit "+size+" "+release
      const image=Buffer.from(compile(source,target,{release}))
      assert(image.equals(Buffer.from(seedCompile(source,target,{release}))),label+" seed")
      if(target==="linux-arm64"){
        let word=false,high=false
        for(let p=256;p+4<=image.length;p+=4){
          const w=image.readUInt32LE(p)
          word ||= (w&0xfffffc1f)===0x6b1c001f // CMP Wn, W28
          high ||= (w&0xffc0001f)===0x7200001f // TST Wn, #mask
        }
        assert.equal(word,size>=65536,label+" cached word bound")
        assert.equal(high,size>=2**24 && !(size&(size-1)),label+" high bits")
      }
      const run=machine(target,image)
      for(const i of [0,8,size-8,size-5,size-4,size-3,size-2,size-1,size,size+1,0xfffffffd,0xfffffffe,0xffffffff]){
        const input=Buffer.alloc(4);input.writeUInt32LE(i)
        const {status,stdout}=run(input)
        assert.equal(status,i>size-4?71:0,label+" "+i)
        const word=i===size-4?0x87654321:i===size-5?0x65432100:0
        let z=word&255
        for(let j=0;j<1100;j++)z=((z^(word&255))+1)>>>0
        assert.equal(stdout.toString(),status?"":((z+word+(word&255))>>>0)+"\n",label+" "+i)
        runs++
      }
    }
  }
  console.log("ok ",runs,"bounded reader, frame, receiver, recursion, multiply-add and forward-reference checks")
}
