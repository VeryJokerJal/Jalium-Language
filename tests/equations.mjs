import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

// Both sides of every equation must fit before equality is tested. The
// low word alone would accept changes by a multiple of 2^32. Use BigInt
// here so even (2^32-1)^2 is checked independently of the ISA models.
const ledger=`object Reel(start,frames,ticks,stride,free){
  edit {keep free+frames*stride else fail 52;keep start+frames*ticks else fail 51;}
  first()=start;count()=frames;available()=free;
  trim(at)?->{keep start->at,frames->?,free->?;}
  resize(n)?->{keep frames->n,start->?,free->?;}
  reserve(n)?->{keep free->n,frames->?,start->?;}
}`
const carryCases=[
  ["","v;"],
  ["when x>10{v->v+%1;}","v^clip.available();"],
  ["v->v^clip.available();","v^clip.first();"],
  ["u->(v^clip.count())+%11;","v^u;"],
  ["v->(u^clip.count())+%11;","v^u;"],
  ["edit clip.resize(clip.count())?;","v^clip.count();"],
  ["edit clip.resize((v&255)+1)?;","v;"],
  ["edit clip.resize(mix(v))?;","v^u;"]
]
function replay(source,body,tail,add="+%"){
  return "buffer data[4];"+source+`
    mix(v) pure=(v&7)+1;
    probe(x)?={
      v:=x;
      u:=10;
      clip:=Reel(100,15,4,3,15);
      edit clip.trim(160-4*(((v${add}5)&15)+1))?;
      v->(v^clip.count())${add}17;
      v->v^clip.first();v->v^clip.available();
      edit clip.resize(((v${add}3)&15)+1)?;
      ${body}
      v->(v^clip.count())${add}7;
      v->v^clip.first();v->v^clip.available();
      edit clip.reserve(60-3*(((v${add}9)&15)+1))?;
      v->(v^clip.count())${add}13;
      v->v^clip.first();v->v^clip.available();
      ${tail}
    }
    main={n=read into data[0..4];print probe(data[0:le32]) catch code=>code;0;}
  `
}
function checkCarry({all,compile,seedCompile,execute}){
  let checks=0
  // Use Wasm's independent stack lowering as the reference for scratch
  // registers, including old-field reads, recovery and a different local.
  for(const [body,tail] of carryCases)for(const add of ["+%","+"]){
    const text=replay(ledger,body,tail,add)
    const wasm=Buffer.from(compile(text,"wasm32"))
    const cases=[0,1,7,10,11,22,255,1000,0x40000000,0xfffff000,0xfffffffd,0xffffffff].map(value=>{
      const b=Buffer.alloc(4)
      b.writeUInt32LE(value)
      return [b,execute(wasm,b)]
    })
    for(const target of all)if(target.endsWith("arm64"))for(const release of [false,true]){
      const image=Buffer.from(compile(text,target,{release}))
      const label=target+" "+release+" "+add+" "+body
      assert(image.equals(Buffer.from(seedCompile(text,target,{release}))),label+" seed")
      const run=machine(target,image)
      for(const [input,[code,answer]] of cases){
        const {status,stdout}=run(input)
        assert.equal(status,code,label)
        assert.deepEqual(stdout,answer,label+" "+input.toString("hex"))
        ++checks
      }
    }
  }
  console.log("ok ",checks,"ARM64 receiver and scalar forwarding checks")
}
export function verifyEquations({compile,seedCompile,all,execute}){
  checkCarry({compile,seedCompile,all,execute})
  const max=0xffffffff
  const cases=[
    [0,0,0,0],[0,max,max,0],[max,0,max,0],[0,0,max,1],
    [max,1,max,1],[max,2,max,2],[max,max,max,max],[0,1,0,1],
    [65535,65537,1,max],[65536,65536,0,0],[0,0,65536,65536],
    [0x80000000,2,0,0],[0x80000000,0x80000000,0,0],
    [max,max-1,1,0],[0,1,max,0],[6,7,21,2],[6,7,7,6],[8,2,7,1]
  ]
  let state=42
  function word(){
    state=(Math.imul(state,1664525)+1013904223)>>>0
    return state
  }
  for(let i=0;i<64;++i){
    const x=word(),y=word(),z=word()
    cases.push([x,y,x,y],[x,y,y,x],[x,y,z,(x+y-z)>>>0])
  }
  let count=0
  for(const [op,fn] of [["+",(x,y)=>x+y],["-",(x,y)=>x-y],["*",(x,y)=>x*y]]){
    const code=`buffer args[16];
      object Pair(a,b){
        edit {keep a${op}b else fail 41;}
        put(x,y)?->{a->x,b->y;}
        first()=a;
        second()=b;
      }
      main={
        n=read into args[0..16];
        p:=Pair(args[0:le32],args[4:le32]);
        status={edit p.put(args[8:le32],args[12:le32]) catch c=>c;0;};
        print status;print p.first();print p.second();0;
      }`
    const examples=cases.map(([a,b,x,y])=>{
      const input=Buffer.alloc(16)
      for(const [i,v] of [a,b,x,y].entries())input.writeUInt32LE(v,i*4)
      const left=fn(BigInt(a),BigInt(b))
      const right=fn(BigInt(x),BigInt(y))
      const valid=left>=0n&&left<=0xffffffffn&&left===right
      return [input,(valid?[0,x,y]:[41,a,b]).join("\n")+"\n"]
    })
    for(const target of all)for(const release of [false,true]){
      const image=Buffer.from(compile(code,target,{release}))
      const label=target+" "+op+" "+release
      assert(image.equals(Buffer.from(seedCompile(code,target,{release}))),label+" seed")
      const run=target==="wasm32"?null:machine(target,image)
      for(const [input,answer] of examples){
        const r=run?run(input):null
        const [status,out]=r?[r.status,r.stdout]:execute(image,input)
        assert.equal(status,0,label)
        assert.equal(out.toString(),answer,label+" "+input.toString("hex"))
        ++count
      }
    }
  }
  for(const reason of [51,65535,65536]){
    const code=`buffer args[12];
      object Area(a,b,c,d,e) {
        edit {keep a*b else fail ${reason};}
        resize(x)?->{keep a->x,b->?;}
        width()=a;
        height()=b;
        checksum()=c^d^e;
      }
      main={
        n=read into args[0..12];
        p:=Area(args[0:le32],args[4:le32],20,30,40);
        status={edit p.resize(args[8:le32]) catch e=>e;0;};
        print status;print p.width();print p.height();print p.checksum();0;
      }`
    for(const target of all)for(const release of [false,true]){
      const image=Buffer.from(compile(code,target,{release}))
      const label=target+" division "+reason+" "+release
      assert(image.equals(Buffer.from(seedCompile(code,target,{release}))),label+" seed")
      const run=target==="wasm32"?null:machine(target,image)
      for(const [a,b,x] of [[0,0,0],[0,0,1],[0,max,0],[max,1,1],[max,1,3],[max,1,2],
              [max,max,0],[65536,65536,1],[8,9,12],[8,9,7],[4,7,0],...cases]){
        const input=Buffer.alloc(12)
        for(const [i,v] of [a,b,x].entries())input.writeUInt32LE(v,4*i)
        const product=BigInt(a)*BigInt(b)
        const valid=x!==0&&product<=0xffffffffn&&product%BigInt(x)===0n
        const answer=valid?[0,x,Number(product)/x]:[reason,a,b]
        const r=run?run(input):null
        const [status,out]=r?[r.status,r.stdout]:execute(image,input)
        assert.equal(status,0,label)
        assert.equal(out.toString(),[...answer,20^30^40].join("\n")+"\n",label+" "+[a,b,x])
        ++count
      }
    }
  }
  console.log("ok ",count,"exact equation checks and unchanged state on failure")
}
