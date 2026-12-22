// Distinct native instructions and a scalar JS oracle independently
// check every output byte, including unaligned heads and tails.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

const memory=1037
function program(n,body) {
  return `buffer config[12];buffer words[${memory}];
    apply(base,mask,step)={
        each i < ${n} {
            at=base +% (i << 2);
            ${body}
        }
        0;
    }
    main={
        header=read into config[0..12];
        n=read into words[0..${memory}];
        do apply(config[0:le32],config[4:le32],config[8:le32]);
        write from words[0..${memory}];
        0;
    }`
}

const many=`v=(words[at:le32] ^ mask) +% step;
    words[at:le32] -> (((v *% 0xffff_fff1) | 514) -% step) & 0xf87f_ffff;`
const direct="words[at:le32] -> words[at:le32] ^ mask;"
const mix=(x,m,k)=>((Math.imul((x^m)+k,-15)|514)-k)&0xf87fffff
function chain(n) {
  let term="words[at:le32]"
  for(let j=0;j<n;j++)term="("+term+(j%2===0?" ^ mask)":" +% step)")
  return [40,"words[at:le32] -> "+term+";",(v,m,k)=>{
    for(let j=0;j<n;j++)v=(j%2===0?v^m:v+k)>>>0
    return v
  },n<=16,false,n]
}
const forms=[
  [8,"v=words[at:le32]; words[at:le32]->(v ^ mask) +% step;",(x,m,k)=>(x^m)+k,true,false,0],
  [8,`v=words[at:le32];
      a=((v ^ mask) +% step) ^ 65000;
      b=(((v & 0x00ff_00ff) +% step) << 7) & 0x8000_8000;
      c=((v ^ a) << 7) & 0x8000_8000;
      words[at:le32]->(a | b) & (0xffff_ffff ^ (c | mask));`,(x,m,k)=>{
    const a=((x^m)+k)^65000
    const b=(((x&0xff00ff)+k)<<7)&0x80008000
    const c=((x^a)<<7)&0x80008000
    return (a|b)&~(c|m)
  },true,false,0],
  [32,"v=words[at:le32]; r=(v << 11) | (v >> 21); words[at:le32]->r ^ mask;",
    (x,m)=>((x<<11)|(x>>>21))^m,true,false,0],
  [256,`v=words[at:le32];
      a=mask -% v;
      b=(v ^ a) *% step;
      c=(a << 31) | (b >> 1);
      words[at:le32]->(c ^ a) +% (v >> 31);`,
    (x,m,k)=>{const a=m-x,b=Math.imul(x^a,k);return (((a<<31)|(b>>>1))^a)+(x>>>31)},true,false,0],
  [16,"v=words[at:le32]; a=(v | mask) & step; words[at:le32]->(a ^ a) +% (v *% v);",
    x=>Math.imul(x,x),true,false,0],
  [32,"v=words[at:le32]; words[at:le32]->((v +% i) ^ v) | mask;",
    (x,m,k,i)=>((x+i)^x)|m,false],
  [32,"v=words[at:le32]; words[at:le32]->(v +% mask) ^ words[at:le32];",
    (x,m)=>(x+m)^x,false],
  [32,"v=words[at:le32]; a=v + step; words[at:le32]->a | v;",
    (x,m,k)=>x+k>0xffffffff?x+k:(x+k)|x,false,true],
  [256,many,mix,true,false,0],
  [32,"words[at:le32] -> ((words[at:le32] | mask) +% step) & mask;",(x,m,k)=>((x|m)+k)&m,true,false,3],
  chain(4),chain(5),chain(8),chain(14),chain(15),chain(16),chain(17),
  [24,direct,(x,m)=>x^m,true],
  [16,"words[at:le32] -> words[at:le32] -% step;",(x,m,k)=>x-k,true],
  [255,many,mix,false],
  [8,direct,(x,m)=>x^m,false],
  [32,"words[at:le32] -> words[at:le32] ^ i;",(x,m,k,i)=>x^i,false],
  [32,"words[at:le32] -> words[at:le32] + step;",(x,m,k)=>x+k,false,true]
]
export function verifyWordMaps({compile,seedCompile,execute,all}) {
  const bytes=Buffer.from(Array.from({length:memory},(_,i)=>(Math.imul(i+1,0xff01841d)>>>13)^i))
  let cases=0
  for(const [n,body,op,vector,checked,width=1] of forms) {
    const text=program(n,body)
    for(const release of [false,true]) for(const target of all) {
      const image=Buffer.from(compile(text,target,{release}))
      assert(image.equals(Buffer.from(seedCompile(text,target,{release}))),target+" map seed")
      if(target.endsWith("-arm64")){
        // DUP V16.4S, W3. Only fully covered loops use this lane broadcast.
        assert.equal(image.indexOf(Buffer.from("700c044e","hex"))>=0,vector,target+" "+release+" "+body)
      }
      if(target.endsWith("-x64")){
        // MOVDQU XMM0,[RAX]. Fall back on multiplication and on
        // register pressure, including the smaller volatile set on Win64.
        const packed=vector&&width>0&&width<=(target==="windows-x64"?4:14)
        assert.equal(image.indexOf(Buffer.from("f30f6f00","hex"))>=0,packed,target+" "+release+" "+body)
      }
      const wasm=target==="wasm32"
      const run=wasm?null:machine(target,image)
      const margin=memory-4*n
      for(const offset of [0,1,2,3,margin,margin+1,0xfffffffc]){
        const mask=(0xff01b33a^Math.imul(offset,451))>>>0
        const step=checked?(offset===1?0xffffffff:1):0xf8020299
        const header=Buffer.alloc(12)
        header.writeUInt32LE(offset)
        header.writeUInt32LE(mask,4)
        header.writeUInt32LE(step,8)
        const input=Buffer.concat([header,bytes])
        const expected=Buffer.from(bytes)
        let fault=offset>margin
        if(!fault)for(let i=0;i<n;i++) {
          const at=offset+4*i
          const value=op(expected.readUInt32LE(at),mask,step,i)
          if(checked&&value>0xffffffff){fault=true;break}
          expected.writeUInt32LE(value>>>0,at)
        }
        if(wasm&&fault)assert.throws(()=>execute(image,input),WebAssembly.RuntimeError)
        else{
          const result=wasm?execute(image,input):run(input,{chunk:31})
          const [status,out]=wasm?result:[result.status,result.stdout]
          assert.equal(status,fault?71:0,target+" "+body)
          assert.deepEqual(out,fault?Buffer.alloc(0):expected,target+" "+body)
        }
        cases++
      }
    }
  }
  console.log("ok ",cases,"word maps, checked fallback and unaligned boundaries")
}
