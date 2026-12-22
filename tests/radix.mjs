// Exercise the generated ARM64 program and the seed independently.
// There are no module names in the recognizer. Use different alphabets,
// bases, failure values and near matches without linking Std.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

const MAX=0xffffffff
function widthTree(powers,lo=1,hi=powers.length) {
  if(lo===hi)return lo+";"
  const mid=(lo+hi)>>>1
  return "n<"+powers[mid]+"=>{"+widthTree(powers,lo,mid)+"}"+widthTree(powers,mid+1,hi)
}
function emit(value,base,first) {
  const digits=[]
  do{
    digits.unshift(first+value%base)
    value=Math.floor(value/base)
  }while(value)
  return Buffer.from(digits)
}

export function verifyRadix({all,directCompile,seedCompile,execute}) {
  let checked=0,fast=0
  for(const [base,first] of [[2,65],[3,48],[5,73],[7,10],[8,48],[10,48],[10,246],[11,0],[11,240],[12,48],[13,243],[14,120],[15,241],[16,240],[17,17]]) {
    const powers=[1]
    while(powers.at(-1)*base<=MAX)powers.push(powers.at(-1)*base)
    const values=new Set([0,MAX,0x7fffffff,0x80000001])
    for(const v of powers)for(const k of [-1,0,1])values.add(v+k)
    for(let i=0;i<32;i++){
      values.add((2**i)>>>0)
      values.add((2**i-1)>>>0)
      values.add(Math.imul(0x9e3779b9,i)>>>0)
    }
    const src=`buffer data[96]; buffer out[64];
      sizeOf(n)={${widthTree(powers)}}
      digits(edit dst:[u8],v)? noalloc={
        length=sizeOf(v); length>dst.size=>fail 77;
        n:=v;
        each i<length {
          q=n/${base}; dst[length-%i-%1]->${first}+%(n-%q*%${base}); n->q;
        }
        length;
      }
      parse(a:[u8])? noalloc={
        a.size==0=>fail 66; n:=0;
        each c in a {
          digit=c-%${first}; digit>${base-1}=>fail 67; n->n*${base}+digit;
        }
        n;
      }
      main={
        n=read into data[0..96]; start=data[4]; end=data[5];
        each i<64 {out[i]->173;}
        print digits(edit out[start..end],data[0:le32]) catch code=>code;
        write from out[0..64];
        print parse(data[6..n]) catch code=>code; 0;
      }`
    const samples=[]
    function add(v,space,start,token=emit(v,base,first),answer=v) {
      const text=emit(v,base,first)
      const input=Buffer.alloc(6+token.length),dest=Buffer.alloc(64,173)
      input.writeUInt32LE(v)
      input[4]=start;input[5]=start+space;token.copy(input,6)
      if(text.length<=space)text.copy(dest,start)
      samples.push([input,Buffer.concat([Buffer.from((text.length<=space?text.length:77)+"\n"),
                    dest,Buffer.from(answer+"\n")])])
    }
    for(const [i,v] of [...values].entries()) {
      const width=emit(v,base,first).length
      add(v,width,i%5)
      if(i%7===0)add(v,width-1,(i+1)%6)
    }
    // Repeated digits with a bad byte at each lane. Exercise leading
    // zeroes, all four triples and the first scalar continuation.
    for(let n=1;n<=13;n++) {
      const token=Buffer.alloc(n,first)
      const v=(first*257+n)>>>0
      const space=emit(v,base,first).length
      for(let lane=0;lane<n;lane++){
        for(const bad of [(first+base)&255,(first-1)&255]){
          const copy=Buffer.from(token)
          copy[lane]=bad
          add(v,space,59-space,copy,67)
        }
        if(n<=12 && base<=15 && base**(n-1)<=MAX){
          const copy=Buffer.from(token)
          copy[lane]+=base-1
          const answer=(base-1)*base**(n-1-lane)
          add(v,space,64-space,copy,answer>MAX?75:answer)
        }
      }
    }
    const overflow=emit(MAX+1,base,first)
    const bad=Buffer.of((first+base)&255)
    add(1,37,3,Buffer.alloc(0),66)
    add(0,30,2,Buffer.alloc(79,first),0)
    add(42,40,1,overflow,75)
    add(100,40,3,Buffer.concat([overflow,bad]),75)
    add(1024,40,5,Buffer.concat([bad,overflow]),67)
    add(19,40,2,Buffer.concat([emit(1,base,first),bad]),67)
    for(const t of all.filter(t=>t.endsWith("-arm64"))) {
      const bytes=Buffer.from(directCompile(src,t,{release:true}))
      assert.deepEqual(bytes,Buffer.from(seedCompile(src,t,{release:true})),t+" radix "+base)
      const formatted=bytes.includes(Buffer.from("a610c05a","hex"))
      const parsed=bytes.includes(Buffer.from("6320a79b","hex"))
      assert.equal(parsed,true,t+" parse "+base)
      assert.equal(formatted,base<=16,t+" format "+base)
      const darwin=t==="macos-arm64"
      assert.equal(bytes.includes(Buffer.from("04a8306e","hex")),base<=15,t+" short input "+base)
      assert.equal(bytes.includes(Buffer.from("0594826e","hex")),darwin && base<=15,t+" dot product")
      assert.equal(bytes.includes(Buffer.from("05c0222e","hex")),!darwin && base<=15,t+" widened products")
      assert.equal(bytes.includes(Buffer.from("f0787078","hex")),base===10||base===11,t+" pair lookup "+base)
      fast+=parsed+formatted
      const run=machine(t,bytes)
      for(const [input,expected] of samples) {
        const result=run(input)
        assert.equal(result.status,0,t)
        assert.deepEqual(result.stdout,expected,t+" radix "+base+" input "+input.toString("hex"))
        ++checked
      }
    }
    if(base!==10)continue
    // Similar-looking updates must retain all observable differences.
    for(const modified of [
      src.replace("q*%10","q*%9"),
      src.replace("n<100","n<101"),
      src.replace("length-%i-%1","i"),
      src.replace("q=n/10","q=n/7"),
      src.replace("n*10+digit","n*%10+%digit"),
      src.replace("c-%"+first,"c-"+first),
      src.replace("n->n*10","write c;n->n*10"),
      src.replace("length>dst.size","length>=dst.size")
    ]) {
      assert.notEqual(src,modified)
      const reference=directCompile(modified,"wasm32",{release:false})
      const target="linux-arm64",app=Buffer.from(directCompile(modified,target,{release:true}))
      assert.deepEqual(app,Buffer.from(seedCompile(modified,target,{release:true})))
      const run=machine(target,app)
      for(const [input] of samples.filter((_,i)=>i%3===0)) {
        const [status,out]=execute(reference,input)
        const actual=run(input)
        assert.equal(actual.status,status,modified)
        assert.deepEqual(actual.stdout,out,modified)
        ++checked
      }
    }
  }
  // Poison every byte outside the logical token. Only the first four
  // fixed byte buffers may supply a vector window. The last 15 bytes
  // of each buffer, long strings and any later arrays stay bytewise.
  const names=["a","b","c","d","e"]
  const verify=`buffer head[3];buffer a[48];buffer gap[1057]:u32;
    buffer b[48];buffer c[48];buffer d[48];buffer e[48];
    parse(src:[u8])? noalloc={
      src.size==0=>fail 66;
      n:=0;
      each byte in src {
        k=byte-%48;
        k>9=>fail 67;
        n->n*10+k;
      }
      n;
    }
    main={
      got=read into head[0..3];
      n=read into a[0..48];
      copy a[0..48] into b[0];
      copy a[0..48] into c[0];
      copy a[0..48] into d[0];
      copy a[0..48] into e[0];
      lo=head[0]; hi=head[1];
      ${names.map(k=>"print parse("+k+"[lo..hi]) catch problem=>problem;").join("\n")}
      0;
    }`
  for(const t of all.filter(t=>t.endsWith("-arm64"))) {
    const image=Buffer.from(directCompile(verify,t,{release:true}))
    assert.deepEqual(image,Buffer.from(seedCompile(verify,t,{release:true})))
    const run=machine(t,image)
    for(const [token,value] of [["",66],["1",1],["01",1],["0123456789",123456789],
      ["4294967295",MAX],["4294967296",75],["429496729!",67],["1000000000!",67],
      ["4294967296!",75],["!4294967296",67],["0000000000012",12],["11111111111",75]]) {
      for(const lo of new Set([0,1,7,31,32,33,48-token.length])) {
        const end=lo+token.length
        const input=Buffer.alloc(51,255)
        input.set([lo,end,0],0)
        input.write(token,3+lo)
        const result=run(input,{profile:true,chunk:3})
        assert.equal(result.status,0,t+" "+token)
        assert.equal(result.stdout.toString(),(value+"\n").repeat(names.length))
        assert.equal(result.profile.byteMaxima??0,lo<=32 && token.length>0 && token.length<=10?4:0,
          t+" "+token+" at "+lo)
        ++checked
      }
    }
  }
  console.log("ok ",checked,"radix conversions, width transitions, errors and fallbacks,",fast,"register loops")
}
