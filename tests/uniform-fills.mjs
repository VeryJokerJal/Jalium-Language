// Compare the entire initialized range and its neighbors, including
// live length and partial writes on a trap or a user failure branch.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

const lengths=[[0,0],[9,2],[0,1],[1,3],[0,3],[0,7],[3,11],[1,16],[0,16],[0,17],
  [1,32],[3,35],[3,36],[0,63],[1,65],[1,66],[9,128],[4,130],[0,128],[33,162],
  [0,129],[0,130],[0,189],[0xffffffef,0xffffffff]]
function repeatSource(width,kind,mode,expr,cap=129) {
  const fields=Array.from({length:width},(_,i)=>"w"+i)
  const repeated=x=>width>1?"Row("+fields.map(()=>x).join(",")+")":x
  const definition=width>1?"record Row("+fields.join(",")+");":""
  const type=width>1?":Row":width?":u32":""
  const append=kind==="append"||kind==="auto"
  const list=kind!=="fixed"
  const length=kind==="auto"?"":"["+cap+"]"
  const trap=mode==="trap"
  const recover=mode==="recover"
  const otherwise=trap?"":recover?" else fail 76":" else { write 35; i; }"
  return `${definition}
    buffer data[12]; buffer before[3];
    ${list?"list":"buffer"} out${length}${type};
    buffer after[5];
    perform(a,b,fill)${recover?"?":""}={
      each i in a..b { out[${append?"":"i"}]->${repeated(expr)}${append?otherwise:""}; }
      out.size;
    }
    main={
      read into data[0..12]!=12 => 65;
      before[2]->41; after[0]->42;
      ${list?(append?"out[]->"+repeated("23")+";":"each i<129 {out[]->"+repeated("i+1")+";}"):""}
      write 33;
      r=perform(data[0:le32],data[4:le32],data[8:le32])${recover?" catch err=>err":""};
      print r; print out.size; print before[2];print after[0];0;
    }`
}

export function verifyUniformFills({all,directCompile,seedCompile,execute}) {
  let applications=0,runs=0,traps=0,partial=0
  function check(width,kind,mode,expr,fast=true) {
    const src=repeatSource(width,kind,mode,expr)
    const list=kind!=="fixed"
    const options={profile:true,bufferBytes:24+Math.max(1,width*4)*129,chunk:5}
    const wasm=directCompile(src,"wasm32")
    const inputs=lengths.map(([a,b],j)=>{
      const data=Buffer.alloc(12)
      for(const [i,n] of [a,b,(0x1234fedc+j*0x110313f)>>>0].entries())data.writeUInt32LE(n,i*4)
      try{return [data,execute(wasm,data)]}
      catch(error){ if(!(error instanceof WebAssembly.RuntimeError))throw error;return [data,null] }
    })
    const name=[width,kind,mode,expr].join("/")
    for(const target of all.filter(t=>t!=="wasm32")){
      const binary=Buffer.from(directCompile(src,target,{release:true}))
      assert(binary.equals(seedCompile(src,target,{release:true})),target+" seed "+name)
      const test=machine(target,binary)
      const dev=machine(target,Buffer.from(directCompile(src,target)))
      const arm=target.endsWith("-arm64")
      // armStreamCover writes four 32-byte pairs through X10 and
      // keeps X9 at the exclusive end for the overlapping tail.
      const marker=arm?Buffer.from("400181ac".repeat(4),"hex"):Buffer.from([0xf3,width?0xab:0xaa])
      if(fast)assert(binary.includes(marker),target+" missed "+name)
      ++applications
      for(const [data,scalar] of inputs) {
        const expected=dev(data,options),got=test(data,options)
        const key=target+" "+name+" "+data.toString("hex")
        assert.equal(got.status,expected.status,key)
        assert(got.stdout.equals(expected.stdout),key+" output")
        assert(got.buffers.equals(expected.buffers),key+" stored bytes")
        if(scalar) {
          assert.equal(got.status,scalar[0],key+" wasm")
          assert(got.stdout.equals(scalar[1]),key+" wasm output")
        } else {assert.equal(got.status,71,key);++traps}
        if(got.stdout[1]===35)++partial
        if(got.status===0) {
          assert.equal(got.buffers[14],41)
          const canary=kind==="auto"?19:15+(list?4:0)+129*Math.max(1,width*4)
          assert.equal(got.buffers[canary],42,key+" adjacent buffer")
        }
        ++runs
      }
    }
  }
  for(const width of [0,1,2,3,4,5,8,16]){
    check(width,"append","handler","fill")
    check(width,"append","recover","0x80010003")
    check(width,"append","trap","0")
    if(width<=8)check(width,"auto","recover","fill")
    check(width,"fixed","trap","fill")
    check(width,"listed","trap","0xfedcba98")
  }
  check(1,"append","handler","i",false)
  check(2,"fixed","trap","i",false)
  check(1,"listed","trap","i+1",false)
  assert(traps>0&&partial>0)
  console.log("ok ",applications,"fill images,",runs,"whole buffers,",partial,"capacity handlers,",traps,"traps")
}
