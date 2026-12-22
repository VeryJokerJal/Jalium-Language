// Check collisions, guarded list growth, invalid ranges and every
// stored (offset,count) pair after the native substring transformations.
import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

const options={release:true}
const prefetched=b=>Buffer.from(b).includes(Buffer.from([0xa0,0x59,0xa0,0xf8]))
const fused=b=>Buffer.from(b).includes(Buffer.from([0x0a,0x69,0x69,0x38]))
function program({list=false,flag=list,op="^",seed=2166136261,mult=16777619,wrap=false}={}) {
  const add=wrap?"+%":"+",sub=wrap?"-%":"-"
  return `record Entry(key,hits);
    buffer words[256];buffer info[24];
    ${list?"list":"buffer"} slots[256]:Entry;
    same(i,j,k)={
      each offset < k { words[i${add}offset]!=words[j${add}offset]=>false; }
      true;
    }
    locate(i,k,mask)={
      code:=${seed};
      each offset < k { code->(code ${op} words[i${add}offset])*%${mult}; }
      found [j=code & mask]={
        old=slots[j].key;
        old==0 or ${flag?"old>=0x80000000 or ":""}same(old${sub}1,i,k)=>j;
        next (j${add}1)&mask;
      };
      found;
    }
    insert(k,length,mask)${list?"?":""}={
      ${list?`used:=info[20:le32];
        each i < length {
          position=locate(i,k,slots.size-1);
          j:=position;
          when slots[position].key==0 {
            when used>=slots.size-slots.size/4 { write 37;used>=0=>fail 79; }
            used->used+1;
          }
          slots[j]->Entry(i+1,slots[j].hits+1);
        }
        used;`:`each i < length {
          j=locate(i,k,mask);
          slots[j]->Entry(i${add}1,slots[j].hits${add}1);
        }
        0;`}
    }
    main={
      read into info[0..24]!=24=>65;
      read into words[0..256]!=256=>65;
      ${list?"each p < 256 { slots[] -> Entry(0,0); }":""}
      slots[0]->Entry(info[12:le32],info[16:le32]);
      write 33;
      result=insert(info[0:le32],info[4:le32],info[8:le32])${list?" catch e=>e":""};
      print result;
      each j < 256 {
        e=slots[j];
        info[0:le32]->e.key;
        info[4:le32]->e.hits;
        write from info[0..8];
      }
      0;
    }`
}

function packet(width,length,opts={}) {
  const {mask=255,key=0,hits=0,used=0,bits=255,constant=false}=opts
  const bytes=Buffer.alloc(280)
  for(const [i,v] of [width,length,mask,key,hits,used].entries())bytes.writeUInt32LE(v,i*4)
  let state=(width+length*12345+98761234)>>>0
  for(let i=24;i<bytes.length;i++) {
    state=(Math.imul(state,1664525)+1013904223)>>>0
    bytes[i]=constant?211:(state>>>24)&bits
  }
  return bytes
}
export function verifySubstringTables({all,directCompile,seedCompile,execute}) {
  verifyConditionalPairs({all,directCompile,seedCompile,execute})
  const arm=all.filter(t=>t.endsWith("-arm64"))
  let checks=0,hints=0,traps=0,grows=0,fast=0
  function check(text,cases,fold=true,batch=true) {
    const scalar=directCompile(text,"wasm32")
    const inputs=cases.map(data=>{
      let result
      try { result=execute(scalar,data) }
      catch(error){ if(!(error instanceof WebAssembly.RuntimeError))throw error }
      return [data,result]
    })
    for(const target of arm){
      const img=Buffer.from(directCompile(text,target,options))
      assert(img.equals(seedCompile(text,target,options)),target+" substring seed")
      assert.equal(fused(img),fold,target+" scalar lookup")
      assert.equal(prefetched(img),batch,target+" group lookup")
      const native=machine(target,img)
      const dev=machine(target,Buffer.from(directCompile(text,target)))
      for(const [data,expected] of inputs){
        const opts={profile:true,chunk:11,maxSteps:3500000}
        const report=native(data,opts)
        const ref=dev(data,opts)
        assert.equal(report.status,ref.status,target+" status "+data.subarray(0,24).toString("hex"))
        assert(report.stdout.equals(ref.stdout),target+" slot image differs "+data.subarray(0,24).toString("hex"))
        if(expected){
          assert.equal(report.status,expected[0])
          assert(report.stdout.equals(expected[1]),target+" wasm slots")
        } else { assert.equal(report.status,71); ++traps }
        if(report.stdout[1]===37)++grows
        if(report.profile.prefetches){
          assert.equal(report.profile.prefetches%64,0)
          hints+=report.profile.prefetches
          ++fast
        }
        ++checks
      }
    }
  }
  const normal=[packet(0,0),packet(0,199),packet(1,31),packet(4,32),packet(4,33),
    packet(1,63),packet(1,64),packet(1,65),packet(2,159,{bits:1}),packet(3,129,{bits:7}),packet(5,127),
    packet(7,64),packet(8,96),packet(9,33),packet(12,101),packet(18,163),
    packet(19,150,{constant:true}),packet(127,130),packet(3,255),packet(258,33)]
  const variants=[
    {},{list:true},{op:"+%",mult:37,seed:0},{op:"-%",mult:167,seed:0xffffffff},
    {op:"*%",mult:17,seed:23,wrap:true},{op:"&",mult:151,seed:239},
    {op:"|",mult:31,seed:3,flag:true},{list:true,flag:false,wrap:true},
  ]
  for(const [i,variant] of variants.entries()){
    const tests=i<2?normal.slice():normal.slice(4,13)
    if(variant.list)tests.push(packet(3,195,{used:130}),packet(2,130,{used:192}))
    else tests.push(packet(12,176,{mask:511}))
    check(program(variant),tests)
  }
  // A constant bucket forces maximal collisions and a wrap through
  // zero. Check the vacant/pending tests, a mismatch before a bad
  // offset, recovery, and overflow before a speculative increment.
  for(const list of [true,false])for(const wrap of [true,false]){
    const text=program({list,wrap,mult:0})
    check(text,[
      packet(7,68),packet(1,72,{bits:3}),packet(19,65,{constant:true}),
      packet(4,68,{key:0x80000001,hits:4}),packet(0,72,{key:0xffffffff}),
      packet(7,67,{key:256}),packet(7,67,{key:256,constant:true}),
      packet(7,67,{key:257}),packet(3,65,{hits:0xffffffff,used:191})
    ])
  }
  const src=program()
  for(const [from,to,fold] of [
    ["=>false;","=>true;",false],
    ["next (j+1)&mask;","next (j+3)&mask;",false],
    ["same(old-1,i,k)","same(old-1,i,k+1)",false],
    ["code->(code ^ words","code->(code << words",true],
    ["code->(code","write 39;code->(code",false],
    ["slots[j].hits+1","slots[j].hits+3",true],
    ["j=locate(i,k,mask);","j=locate(i,k,mask);write 39;",true]
  ])check(src.replace(from,to),[packet(3,35),packet(4,67)],fold,false)
  assert(fast>0&&grows>0&&traps>0)
  console.log("ok ",checks,"substring slot tables,",fast,"parallel runs,",hints,"hints,",grows,"growth guards,",traps,"traps")
}
// Exercise both fields and all six unsigned comparisons. Verify
// complete bytes even on traps, including the word left unchanged
// by a predicate and bytes after an unaligned buffer or a live list.
function verifyConditionalPairs({all,directCompile,seedCompile,execute}) {
  let cases=0,transfers=0,faults=0
  function check(src,marker,fast,inputs,size){
    const wasm=directCompile(src,"wasm32")
    const baseline=inputs.map(data=>{
      try{return [data,execute(wasm,data)]}
      catch(e){if(!(e instanceof WebAssembly.RuntimeError))throw e;return [data,null]}
    })
    for(const target of all.filter(t=>t.endsWith("-arm64"))) {
      const image=Buffer.from(directCompile(src,target,options))
      assert(image.equals(seedCompile(src,target,options)),target+" conditional pairs seed")
      assert.equal(image.includes(Buffer.from(marker)),fast,target+" pair selection "+src)
      const dev=machine(target,Buffer.from(directCompile(src,target)))
      const run=machine(target,image)
      for(const [data,control] of baseline) {
        const opt={bufferBytes:size,chunk:7,maxSteps:1200000}
        const expected=dev(data,opt),actual=run(data,opt)
        const key=target+" "+data.subarray(0,24).toString("hex")
        assert.equal(actual.status,expected.status,key)
        assert(actual.stdout.equals(expected.stdout),key+" trace")
        assert(actual.buffers.equals(expected.buffers),key+" complete buffer")
        if(control) {
          assert.equal(actual.status,control[0],key)
          assert(actual.stdout.equals(control[1]),key+" wasm")
        }else{assert.equal(actual.status,71,key);++faults}
        ++cases
      }
    }
  }
  const selection=[0x20,0x89,0x9f,0x4c] // ST2, post-index
  const pins=[0x23,0x39,0x00,0x29] // STP of both displaced words
  const ranges=[[0,1],[0,0],[110,63],[1,4],[0,4],[1,6],[8,16],[5,14],[0,31],[1,64],
    [17,101],[3,145],[0,146],[2,155],[0,156],[145,151],[156,190],[0xfffffff0,0xfffffffe]]
  const spans=ranges.map(([a,b])=>{
    const data=Buffer.alloc(9);data.writeUInt32LE(a);data.writeUInt32LE(b,4);return data
  })
  const cmps=["==","!=","<",">","<=",">="],ops=["|","&","^","+%","-%","*%"]
  for(const listed of [false,true])for(let i=0;i<12;i++){
    const test=i&1?"v":"k",write=i>=6?"v":"k"
    const expr=field=>field===write?"(r."+field+ops[i%6]+"0x80010007)":"r."+field
    const src=`record Pair(k,v); buffer data[9];
      ${listed?"list":"buffer"} rows[155]:Pair;
      run(a,b)={
        each j in a..b {
          r=rows[j];
          when r.${test}${cmps[i%6]}${i&1?4294967265:2} { rows[j]->Pair(${expr("k")},${expr("v")}); }
        }
        0;
      }
      main={
        read into data[0..9]!=9=>65;
        each j<145 {rows[${listed?"":"j"}] -> Pair(j%5,0xffffffff-%j); }
        write 33; do run(data[0:le32],data[4:le32]);
        each j<145 {p=rows[j];write p.k; write p.v;}
        0;
      }`
    const size=9+(listed?4:0)+155*8
    check(src,selection,true,spans,size)
    if(i===2){
      check(src.replace("r=rows[j]","r=rows[j+%1]"),selection,false,spans,size)
      check(src.replace("{ rows[j]","{ write 42; rows[j]"),selection,false,spans,size)
    }
  }
  const mapCases=cases
  const prefix=program({list:true,mult:0}).split("    insert(")[0]
  const code=prefix+`    place(k,mask,key,hits)={
      pos=locate(key-1,k,mask);
      old=slots[pos];
      slots[pos]->Entry(key,hits);
      old.key==0=>0;
      next k,mask,old.key&0x7fffffff,old.hits;
    }
    main={
      read into info[0..24]!=24=>65;
      read into words[0..256]!=256=>65;
      each j<info[8:le32] { slots[] -> Entry(0,0); }
      each j<info[4:le32] {
        slots[j]->Entry((j+1)|info[20:le32],0x8000+j);
      }
      write 33;
      result=place(info[0:le32],255,info[12:le32],info[16:le32]);
      print result;
      each j<slots.size { e=slots[j]; print e.key;print e.hits; }
      0;
    }`
  const samples=[]
  for(const [k,n,len,key=125,tag=0x80000000] of [[5,0,64],[1,1,64],[1,2,64],[1,18,64],
    [8,18,64],[19,24,64],[1,63,64],[7,18,64,125,0],[0,0,1],[0,0,64,0xffffffff],
    [2,0,0],[1,3,3],[7,12,64,0],[2,12,64,256],[130,12,64,129],[4,12,64,245,0x80000100]]){
    const data=packet(k,n,{mask:len,key,hits:0x80123456,used:tag})
    for(let j=0;j<256;j++)data[j+24]=j
    samples.push(data)
  }
  const size=280+4+256*8
  for(const variant of [code,code.replace("key-1","key-%1"),code.replace(">=0x80000000",">=0x40000000")]){
    check(variant,pins,true,samples,size);++transfers
  }
  for(const variant of [code.replace("->Entry(key,hits);","->Entry(key,hits+%1);"),
    code.replace("old.key==0","write 37;old.key==0"),code.replace("old.hits;","hits;")]){
    check(variant,pins,false,samples.slice(1,8),size)
  }
  const moved=cases
  const tagged=[0x23,0x3a,0x00,0x29] // STP W3,W14 in the tagged pass
  const scan=code.slice(0,code.indexOf("    main="))+`    rebuild(k)?={
      count=info[4:le32];
      each i<count {
        old=slots[i];
        when old.key>=0x80000000 {
          slots[i]->Entry(0,0);
          do place(k,slots.size-1,old.key&0x7fffffff,old.hits);
        }
      }
      0;
    }
    main={
      read into info[0..24]!=24=>65;
      read into words[0..256]!=256=>65;
      each i<info[8:le32] { slots[] -> Entry(0,0); }
      each i<info[20:le32] {
        when i%7!=2 { slots[i]->Entry((i+1)|0x80000000,0x80000000+%i); }
      }
      when info[12:le32]!=0 { slots[0]->Entry(info[12:le32],info[16:le32]); }
      write 33;
      count=rebuild(info[0:le32]) catch e=>e;
      print count;
      each j<slots.size { e=slots[j]; print e.key;print e.hits; }
      0;
    }`
  const groups=[]
  for(const [k,n,used= n,len=128,key=0] of [
    [1,0],[1,1],[4,4],[3,5],[4,7],[5,8],[19,9],[2,16],[5,17,10,32],[6,17,6,96],[1,18,3,20],[18,31],[15,32],[31,33],
    [63,64],[7,64,0],[7,64,1],[8,80],[12,81],[3,127],[5,128],[0,32,1],[257,17],[1,129,1],
    [128,0,0,0],[255,16,2],[256,16,2],[4,12,5,128,0x80000000],
    [2,31,8,128,0x80000100],[17,16,12,128,0xffffffff],[1,12,12,128,0x80000051],
    [3,16,15,128,255],[2,16,15,128,257],[2,16,15,128,256],
    [3,16,15,128,0x7fffffff],[7,32,32,128,0x80000081]]){
    const data=packet(k,n,{mask:len,key,hits:0xffffffff,used})
    for(let j=0;j<256;j++)data[j+24]=j
    groups.push(data)
  }
  // The old key's last readable byte matches the candidate. Report
  // the missing second byte only after comparing the first one.
  const truncated=packet(3,16,{mask:128,key:256,hits:37,used:8})
  for(let j=0;j<256;j++)truncated[j+24]=j
  truncated[24+255]=1
  groups.push(truncated)
  for(const variant of [scan,scan.replace("key-1","key-%1"),
    scan.replace("^ words","-% words").replace("*%0;","*%31;"),
    scan.replace("*%0;","*%16777619;"),scan.replace("^ words","+% words").replace("*%0;","*%37;")]){
    check(variant,tagged,true,groups,size)
  }
  for(const variant of [scan.replace("old.hits);","old.hits+%1);"),
    scan.replace("do place(k","write 90;do place(k"),
    scan.replace("old.key>=0x80000000","old.key>=0xf0000000"),
    scan.replace("old.key&0x7fffffff,","old.key&0x3fffffff,"),
    scan.replace("slots[i]->Entry(0,0)","slots[i]->Entry(0,1)")]){
    check(variant,tagged,false,groups.slice(3,10),size)
  }
  console.log("ok ",cases-moved,"ordered transfers of tagged pairs")
  assert(faults>0&&transfers>0)
  console.log("ok ",mapCases,"conditional pair scans,",moved-mapCases,"displacement chains,",faults,"faults")
}
