import {strict as assert} from "node:assert"
import {machine} from "./isa/host.mjs"

// Vary all three inverse methods. The reference below uses the two
// conserved totals and checks each addition before applying any mask.
function sample(decl,n,{wrap=false,mode=0,live=false,narrow=15,offset=1,firstAdd}={}) {
  const add=wrap?"+%":"+"
  const steps=[],lines=[]
  for(let i=0;i<n;i++){
    const a=i===0&&firstAdd!==undefined?firstAdd:mode===1?255:mode===2?1:1+(i*41+3)%255
    const b=mode===1?1:mode===2?255:1+(i*71+9)%255+(mode===3&&i%5===1?256:0)
    const x=`(((v ${add} ${a}) & ${narrow}) + ${offset})`
    const change=[`resize(${x})`,`trim(160 - 4 * ${x})`,`reserve(60 - 3 * ${x})`][i%3]
    lines.push(`edit reel.${change}?;
        v->(v^reel.count()) ${add} ${b};
        v->v^reel.first();v->v^reel.available();`)
    steps.push([a,b])
  }
  const text=`buffer data[4];${decl}
    chain(x)?={
      v:=x;reel:=Reel(100,15,4,3,15);
      ${lines.join("\n")}
      ${live?"v^reel.first()^reel.count()^reel.available();":"v;"}
    }
    main={got=read into data[0..4];v=chain(data[0:le32])?;
      data[0:le32]->v;write from data[0..4];0;}`
  const run=seed=>{
    let v=seed,last=15
    for(const [a,b] of steps) {
      if(!wrap&&v+a>0xffffffff)return [75,Buffer.alloc(0)]
      last=((v+a)&narrow)+offset
      const sum=((v^last)>>>0)+b
      if(!wrap&&sum>0xffffffff)return [75,Buffer.alloc(0)]
      v=(sum^(160-4*last)^(60-3*last))>>>0
    }
    if(live)v=(v^(160-4*last)^last^(60-3*last))>>>0
    return [0,packet(v)]
  }
  return {text,run}
}
function packet(n) {
  const data=Buffer.alloc(4)
  data.writeUInt32LE(n>>>0)
  return data
}

function cachedPlans({compile,seedCompile,source,execute}) {
  const decl=source("reel").split("main noalloc")[0]
  const block=(name,bias)=>`${name}(x)?={
    v:=x;a:=Reel(100,15,4,3,15);
    ${Array.from({length:24},(_,i)=>`edit a.trim(${bias}-4*(((v+%${i+1})&7)+1))?;
      v->(v^a.count())+%${i+99};v->v^a.first();v->v^a.available();`).join("\n")}
    v;
  }`
  for(const first of [160,156]) {
    const src=decl+block("one",first)+block("two",156)+
      "main={print one(12)?; print two(13)?;0;}"
    const wasm=compile(src,"wasm32")
    const [code,out]=execute(wasm)
    assert.equal(code,0)
    const t="linux-arm64"
    const dev=Buffer.from(compile(src,t))
    assert.deepEqual(dev,Buffer.from(seedCompile(src,t)))
    const r=machine(t,dev)(Buffer.alloc(0),{profile:true})
    assert.equal(r.status,0)
    assert.deepEqual(r.stdout,out)
    assert(r.profile.calls<13,"cold and warm method plans diverge "+r.profile.calls)
  }
}
export function verifyEditChains({compile,seedCompile,source,all,execute}){
  cachedPlans({compile,seedCompile,source,execute})
  const decl=source("reel").split("main noalloc")[0]
  const arm=all.filter(t=>t.endsWith("arm64"))
  let checks=0,carry=0,done=0
  for(const [n,options] of [
    [1,{}],[2,{}],[17,{wrap:true}],[18,{}],[23,{wrap:true}],
    [24,{mode:1}],[24,{mode:3}],[29,{narrow:7,offset:3}],[24,{live:true}],
    [64,{mode:2}],[112,{mode:2}],[113,{wrap:true}]
  ]) {
    const {text,run}=sample(decl,n,options)
    const wasm=Buffer.from(compile(text,"wasm32"))
    const cases=[]
    for(let low=0;low<256;low++){
      const word=run(low)[1].readUInt32LE()
      const high=0xffffff00-(word&~255)
      // Exercise both sides of the final carry and separate cases
      // where a masked intermediate overflows but the stored sum fits.
      for(const base of [0,0x7fffff00,high-256,high,high+256,0xffffff00]){
        const v=(base+low)>>>0,expected=run(v)
        if(expected[0]===75)++carry
        else ++done
        const input=packet(v)
        if(low%29===0)assert.deepEqual(execute(wasm,input),expected)
        cases.push([input,...expected])
      }
    }
    for(const target of arm)for(const release of [false,true]){
      const image=Buffer.from(compile(text,target,{release}))
      const label=`${target} ${n} edits ${release?"release":"dev"}`
      const seed=Buffer.from(seedCompile(text,target,{release}))
      // Whole-function reduction also applies to checked edits when
      // every successful lane and every earlier overflow is represented.
      // The seed keeps local lowering. Check both and require the ELF
      // reduction to pay for its table, including the carry flags.
      if(!release) {
        if(n<64)assert(image.equals(seed),label+" seed mismatch")
        else {
          // These buffered programs reach the small-build proof gate.
          // Require reduction, then execute the seed and the new image
          // against the same independent success and overflow cases.
          assert(!image.equals(seed),label+" did not reduce the full chain")
          assert(image.equals(Buffer.from(compile(text,target,{release:true}))),label+" release mismatch")
        }
      }
      if(target==="linux-arm64"&&!image.equals(seed)){
        assert(image.length<seed.length,label+" private table increased delivery size")
      }
      const machines=[machine(target,image)]
      if(!image.equals(seed))machines.push(machine(target,seed))
      for(const runArm of machines)for(const [input,status,answer] of cases) {
        const got=runArm(input,{profile:true})
        const key=label+" input "+input.readUInt32LE()
        assert.equal(got.status,status,key)
        assert.deepEqual(got.stdout,answer,key)
        if(!status&&n>=18&&n<=112&&!options.live){
          assert(got.steps<240,key+" long run remained scalar "+got.steps)
          assert(got.profile.calls<8,key+" per-edit call")
        }
        ++checks
      }
    }
  }
  assert(carry>1000&&done>1000)
  // A different relation, a failed proposal, a dynamically initialized
  // field, arithmetic outside the proof and an exposed receiver must
  // preserve effects. Compare with the ordinary Wasm stack lowering.
  const full=sample(decl,24,{}).text
  // These probes are outside the native edit-chain encoding, but a
  // whole-function proof can preserve their larger or wrapping prefix.
  const prefixes=[full.replace("v + 4","v + 8192"),full.replace("v + 4","v +% 4")]
  for(const text of [
    full.replace("100,15,4,3,15","100,15,4,3,0"),
    full.replace("100,15,4,3,15","100,15,4,3,x&15"),
    full.replace("100,15,4,3,15","100,15,4,3,16"),
    full.replace("100,15,4,3,15","100,15,4,0,15"),
    full.replace("100,15,4,3,15","0xffff_ffff,15,4,3,15"),
    full.replace("160 - 4","159 - 4"),
    full.replace("60 - 3","60 - 4"),
    ...prefixes,
    full.replace("v + 4","v - 4"),
    full.replace("v->v^reel.first();","v->v+%reel.first();"),
    full.replace("v->v^reel.available();","v->v^reel.available();when v==9{print v;}"),
    sample(decl,20,{narrow:31}).text,
    sample(decl,24,{narrow:63}).text
  ]){
    const wasm=Buffer.from(compile(text,"wasm32"))
    const cases=[0,1,3,5,15,16,17,19,20,31,254,255,256,0xfffff000,0xfffffffe,0xffffffff].map(v=>{
      const b=packet(v)
      return [b,...execute(wasm,b)]
    })
    for(const target of arm)for(const release of [false,true]){
      const b=Buffer.from(compile(text,target,{release}))
      const seed=Buffer.from(seedCompile(text,target,{release}))
      const images=[b]
      if(release&&prefixes.includes(text)&&!b.equals(seed)){
        if(target==="linux-arm64")assert(b.length<seed.length,"prefix table retained excessive bytes")
        images.push(seed)
      } else assert(b.equals(seed),target+" "+text.slice(0,400))
      for(const image of images){
        const runArm=machine(target,image)
        for(const [input,status,answer] of cases){
          const got=runArm(input)
          assert.equal(got.status,status,target+" "+input.toString("hex"))
          assert.deepEqual(got.stdout,answer)
          ++checks
        }
      }
    }
  }
  // Mixed table widths must use the right scale and offset, even
  // if an intermediate checked addition fails before the final sum.
  const compact=sample(decl,24),wide=sample(decl,24,{firstAdd:0x6000})
  for(const [first,second] of [[wide,compact],[compact,wide]]){
    const body=second.text.slice(second.text.indexOf("chain(x)"),second.text.indexOf("main={"))
    const text=first.text.replace("main={",body.replace("chain(x)","nextMap(x)")+"main={")
        .replace("data[0:le32]->v;","z=nextMap(v)?;data[0:le32]->z;")
    const wasm=compile(text,"wasm32")
    const cases=[]
    for(let low=0;low<256;low++){
      for(const base of [0,0x7fffff00,0xffff9000,0xffff9500,0xffff9f00,0xffffa000,0xffffa100,0xffffff00]){
        const word=base+low,input=packet(word),mid=first.run(word)
        const expected=mid[0]?mid:second.run(mid[1].readUInt32LE())
        if(low%17===0)assert.deepEqual(execute(wasm,input),expected)
        cases.push([input,...expected])
      }
    }
    for(const target of arm){
      const image=Buffer.from(compile(text,target,{release:true}))
      for(const map of [first,second]){
        const load=map===wide?0xb8605800:0x78605800
        assert(image.includes(packet(load+(map===first?28:1)*32)),target+" missing indexed map load")
      }
      const run=machine(target,image)
      for(const [input,status,answer] of cases){
        const got=run(input)
        assert.equal(got.status,status,target+" "+input.toString("hex"))
        assert.deepEqual(got.stdout,answer)
        ++checks
      }
    }
  }
  console.log("ok ",checks,"chained edit executions,",carry,"overflow and",done,"success inputs")
}
