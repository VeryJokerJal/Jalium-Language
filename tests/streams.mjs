import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

// All inputs enter at run time. The two conserved totals, return code,
// and each individual field are observable, including after an empty loop.
const length=521, mask=0xffffffff
const ledger=`object Clip(start,frames,ticks,stride,free) {
    edit {
      keep free + frames * stride else fail 52;
      keep start + frames * ticks else fail 51;
    }
    first()=start; count()=frames; available()=free;
    resize(n)?->{keep frames->n,start->?,free->?;}
    trim(x)?->{keep start->x,frames->?,free->?;}
}`
function request(seed,first,last,salt=123) {
  const bytes=Buffer.alloc(length+12)
  bytes.writeUInt32LE(seed)
  bytes.writeUInt32LE(first,4)
  bytes.writeUInt32LE(last,8)
  for(let i=12;i<bytes.length;++i) {
    salt=(Math.imul(1664525,salt)+1013904223)>>>0
    bytes[i]=salt>>>24
  }
  return bytes
}
function packet(...values) {
  const bytes=Buffer.alloc(values.length*4)
  values.forEach((x,i)=>bytes.writeUInt32LE(x>>>0,i*4))
  return bytes
}
const fixtures=[
  request(15,0,0),request(0,length,length),request(0,1,2),
  request(mask,0,1),request(0x80000000,2,11),request(mask,0,length),
  request(0,0,length),request(0x80000000,37,301,313)
]
for(let i=0;i<32;i++){
  const r=request(i,0,1)
  r[12]=0
  fixtures.push(r)
}
function program(setup,loop,end,objects="") {
  return `buffer input[16];buffer stream[${length}];${objects}
    main={
      read into input[0..12]!=12=>65;
      read into stream[0..${length}]!=${length}=>65;
      v:=input[0:le32];
      ${setup}
      each b in stream[input[4:le32]..input[8:le32]]{${loop}}
      input[0:le32]->v;
      ${end}
      0;
    }`
}
const tail="write from input[0..4];"
const inspect=`input[4:le32]->c.first();input[8:le32]->c.count();
    input[12:le32]->c.available();write from input[0..16];`
function editSource(bound,caught,inline=false) {
  const arg=`((v^b)&${bound})+1`, call=`edit c.resize(${inline?arg:"n"})`
  const change=caught?`reason={${call} catch code=>code;0;};`:`${call}?;`
  return program("c:=Clip(100,15,4,3,15);",
    `${inline?"":"n="+arg+";"}${change}
     v->((v>>7)|(v<<25))+%c.count();v->v^c.first();v->v+%c.available();
     ${caught?"v->v^reason;":""}`,inspect,ledger)
}
function reference(input,bound,caught) {
  let s=input.readUInt32LE(),n=15
  const bytes=input.subarray(12+input.readUInt32LE(4),12+input.readUInt32LE(8))
  for(const b of bytes) {
    const proposed=((s^b)&bound)+1
    const reason=proposed>20?52:0
    if(reason&&!caught)return [reason,Buffer.alloc(0)]
    if(!reason)n=proposed
    s=((((s>>>7)|(s<<25))+n)^(160-4*n))+(60-3*n)
    s=(s^reason)>>>0
  }
  return [0,packet(s,160-4*n,n,60-3*n)]
}

export function verifyStreams({all,compile,seedCompile,execute}) {
  let runs=0
  const targets=all.filter(t=>t.endsWith("arm64")||t.endsWith("x64"))
  function check(text,oracle,ceiling,inputs=fixtures) {
    const wasm=Buffer.from(compile(text,"wasm32"))
    const answers=inputs.map(bytes=>{
      const result=execute(wasm,bytes)
      if(oracle)assert.deepEqual(result,oracle(bytes),"independent edit oracle")
      return result
    })
    for(const target of targets) {
      const plain=Buffer.from(compile(text,target))
      assert(plain.equals(Buffer.from(seedCompile(text,target))),target+" development seed")
      const emitted=Buffer.from(compile(text,target,{release:true}))
      const portable=Buffer.from(seedCompile(text,target,{release:true}))
      assert(emitted.equals(portable),target+" release seed")
      const native=machine(target,emitted)
      const baseline=machine(target,plain)
      for(const [i,input] of inputs.entries()){
        const [status,stdout]=answers[i]
        const match=`${target} case ${i} ${text}`
        for(const run of [native,baseline]){
          const got=run(input,{profile:true})
          assert.equal(got.status,status,match)
          assert.deepEqual(got.stdout,stdout,match)
          const n=input.readUInt32LE(8)-input.readUInt32LE(4)
          if(run===native&&ceiling&&n===length){
            assert(got.steps<(ceiling+(target.endsWith("x64")?5:0))*n+350,match+" loop costs "+got.steps)
            if(target.endsWith("x64"))assert(got.profile.regMoves<=n+64,match+" redundant MOV")
            assert(got.profile.stackLoad+got.profile.stackStore<1024,match+" spill")
          }
          ++runs
        }
      }
    }
  }
  for(const [bound,caught,inline,ceiling] of [
    [15,false,false,13],[31,true,false,16],[31,true,true,16],
    [15,true,true,14],[31,false,true,0],[127,true,false,0]
  ])check(editSource(bound,caught,inline),b=>reference(b,bound,caught),ceiling)
  const direct=program("count:=15;",`
    n=((v^b)&31)+1;
    reason={n>20=>52;count->n;0;};
    v->((v>>7)|(v<<25))+%count;
    v->(v^(160-%4*%count))+%(60-%3*%count);
    v->v^reason;`,tail)
  check(direct,b=>{
    const [code,bytes]=reference(b,31,true)
    return [code,bytes.subarray(0,4)]
  },16)
  // Keep old values, alias a loop-carried value, consume multiple status
  // codes, propagate a failure, and try a state with a dynamic total.
  const mixed=editSource(31,true)
  const fallback=[
    mixed.replace("100,15","v&255,15"),
    mixed.replace("100,15,4,3,15","0,2,3,4,17"),
    mixed.replace("100,15,4,3,15","0,2,0,3,17"),
    mixed.replace("100,15,4,3,15","1,1,0xffff_ffff,3,17"),
    mixed.replace("v->v^reason;","v->v^reason;edit c.resize(1)?;"),
    mixed.replace("n=((v^b)&31)+1;","v->v^c.available();n=((v^b)&31)+1;"),
    mixed.replace("c.resize(n)","c.trim(160-%n)"),
    direct.replace("n>20","n>0"),
    direct.replace("n>20","n>32"),
    direct.replace("n>20","n>1"),
    program("t:=7;u:=11;","z=t;t->v+%b;v->(z^v)+%u;u->t;","input[4:le32]->t;input[8:le32]->u;write from input[0..12];"),
    program("t:=3;","t->t^b;v->v+%((t&15)*7);","input[4:le32]->t;write from input[0..8];"),
    program("","v->((v<<b)|(v>>(32-%b)))^b;",tail)
  ]
  for(const t of fallback)check(t,null,0,fixtures.slice(0,8))
  // Propagate last-use ties through destructive arithmetic, including
  // right-hand SUB and a second read of the old state late in the loop.
  // Use a large displacement, a full-region loop and a long x64 back edge.
  const paired="input[4:le32]->t;write from input[0..8];"
  const longBody=Array.from({length:16},(_,i)=>"v->(v+%b)^"+(0x12345678+i)+";").join("")
  for(const source of [
    program("","v->b-%v;",tail),
    program("","v->(b-%v)^((v>>7)|(v<<25));",tail),
    program("","v->((v*%129)^b)+%(257-%b*%3);",tail).replace("input[16]","input[8193]"),
    program("t:=13;","u=t;t->(v+%b)*%127;v->u^t;",paired),
    program("t:=3;","u=v-%t;t->b+%u;v->(t-%u)^v;",paired),
    program("","v->(v+%b)*%0xffff_ff7f;",tail).replace("[input[4:le32]..input[8:le32]]",""),
    program("",longBody,tail),
    mixed.replace("input[0:le32]->v;", "edit c.resize(19)?;input[0:le32]->v;"),
    mixed.replace("input[0:le32]->v;", "edit c.resize(21)?;input[0:le32]->v;"),
    direct.replace("n>20","n>8").replace("=>52","=>0xffff_ffff")
  ])check(source,null,0,fixtures.slice(0,8))
  // Recount all calls before omitting the separate transition method.
  // A retained call after the loop must still have a reachable body.
  for(const target of ["linux-x64","linux-arm64"]){
    const release={release:true}
    const folded=compile(mixed,target,release)
    const retained=compile(mixed.replace("input[0:le32]->v;", "edit c.resize(19)?;input[0:le32]->v;"),target,release)
    assert(retained.length>folded.length+100,target+" keep a still-called method")
  }
  // Retry checked arithmetic without a range proof, then test guards
  // in front of the read. No write may escape either failed operation.
  for(const [text,bytes] of [
    [program("","v->(v+b)^b;",tail),request(mask,0,1)],
    [program("","v->(v-b)^b;",tail),request(0,0,1)],
    [program("","v->(v*b)^b;",tail),request(mask,0,1)],
    [mixed,request(0,0,length+1)],
    [mixed,request(0,17,16)]
  ])for(const t of targets){
    const {status,stdout}=machine(t,Buffer.from(compile(text,t,{release:true})))(bytes)
    assert.equal(status,71)
    assert.equal(stdout.length,0)
    ++runs
  }
  console.log("ok ",runs,"native register streams, object transitions, rejected edits and fallback")
}
