// Compare optimized ARM ranges against independent scalar evaluation.
// Include partial systems, repeated divisors and non-prime residues.
import { strict as assert } from "node:assert"
import { machine } from "./isa/host.mjs"

const original={cut:4,early:1,fixed:[2,3],first:5,step:6,terms:[0,2],keep:1,full:true}
const definitions=[
  original,
  {...original,wrap:true},
  {...original,keep:0,early:0,reverse:true},
  {...original,cut:0,fixed:[],first:2,step:1,terms:[0]},
  {...original,cut:3,fixed:[2],first:3,step:2,terms:[0],separate:true},
  {...original,first:5,step:12,terms:[0,2,6,8],separate:true},
  {...original,first:5,terms:[0,2,2],separate:true},
  {...original,terms:[0],full:false},
  {...original,terms:[1,4],full:false,reverse:true},
  {...original,cut:0,fixed:[3,5,16],first:7,step:7,terms:[0,2,5],strict:true,keep:0,full:false},
  {...original,cut:33,early:0,fixed:[4,7],first:1,step:4,terms:[1,4],full:false},
  {...original,cut:4096,early:0,fixed:[],first:6,step:9,terms:[0,7],full:false},
  {...original,cut:0,fixed:[4096,7],first:1,step:4095,terms:[0,4095],full:false},
  {...original,cut:1,early:0,fixed:[2],first:3,step:1,terms:[0],full:true},
  // An offset may equal its first square, rejecting the divisor itself.
  {...original,cut:0,fixed:[],first:2,step:3,terms:[0,1,2],full:false},
  {...original,cut:0,first:2,step:1,terms:[0],fixed:[4093],full:true},
  // A fixed non-factor of the period does not cover a whole class.
  {...original,cut:5,fixed:[2,3],first:5,step:5,terms:[0,2],full:false},
  // A fixed divisor of one accepts no candidate. Do not count primes.
  {...original,cut:0,fixed:[1],first:2,step:1,terms:[0],full:false},
]
const literal=n=>n?"true":"false"
function program(rule,change="") {
  const {cut,early,fixed,first,step,terms,keep,wrap,reverse,strict,separate}=rule
  const add=wrap?"+%":"+",mul=wrap?"*%":"*"
  const groups=values=>{
    let lines=""
    for(let i=0;i<values.length;i+=separate?1:2)
      lines+=values.slice(i,i+(separate?1:2)).map(k=>"n%"+k+"==0").join(" or ")+"=>"+literal(!keep)+";\n"
    return lines
  }
  const stop=reverse?`n<${strict?"=":""}d${mul}d`:`d${mul}d>${strict?"=":""}n`
  return `buffer packet[12];
    selected(n) [d=${first}] = {
      ${cut?`n<=${cut-1}=>${literal(early)};`:""}
      ${groups(fixed)}
      ${stop}=>${literal(keep)};
      ${groups(terms.map(i=>i?`(d${add}${i})`:"d"))}
      next d${add}${step};
    }
    count(a,b,init)${change}={
      s:=init;
      each value in a..b { when selected(value) {s->s${add}1;} }
      s;
    }
    main={received=read into packet[0..12];write 33;
      result=count(packet[0:le32],packet[4:le32],packet[8:le32])${change?" catch e=>e":""};
      print result;0;}`
}
function accepted(n,rule) {
  if(n<rule.cut)return rule.early
  if(rule.fixed.some(k=>n%k===0))return 1-rule.keep
  for(let d=rule.first;;d+=rule.step) {
    if(d*d>n||rule.strict&&d*d===n)return rule.keep
    if(rule.terms.some(k=>n%(d+k)===0))return 1-rule.keep
  }
}
function packet(a,b,x=0) {
  const data=Buffer.alloc(12)
  data.writeUInt32LE(a)
  data.writeUInt32LE(b,4)
  data.writeUInt32LE(x,8)
  return data
}
const matches=(a,b,rule)=>{
  let count=0
  for(let i=a;i<b;++i)count+=accepted(i,rule)
  return count
}
const marker=(bytes,word)=>bytes.includes(Buffer.from(Uint32Array.of(word).buffer))
export function verifyDivisorRanges({all,directCompile,seedCompile,execute}) {
  const arm=all.filter(t=>t.endsWith("-arm64"))
  const opts={release:true}
  const spans=[[0,0],[80,5],[0,1],[1,6],[0,63],[0,64],[0,65],[2,67],[0,255],
    [15,303],[0,4095],[0,4096],[0,4097],[4,4100],[7,8462],[1103,5207],[4378,8560]]
  let count=0,complete=0,partial=0,failures=0
  for(const rule of definitions) {
    const src=program(rule)
    const cases=spans.map(([a,b])=>[packet(a,b,7),7+matches(a,b,rule)])
    for(const target of arm) {
      const image=Buffer.from(directCompile(src,target,opts))
      assert(image.equals(seedCompile(src,target,opts)),target+" divisor seed")
      assert.equal(marker(image,0xb86d5a0e),rule.full,JSON.stringify(rule))
      assert(marker(image,0x382e4bea),target+" lost segment")
      if(rule.full)++complete
      else ++partial
      const run=machine(target,image)
      for(const [data,result] of cases) {
        const report=run(data,{chunk:3,maxSteps:1400000})
        assert.equal(report.status,0)
        assert.equal(report.stdout.toString(),"!"+result+"\n",target+" "+JSON.stringify(rule)+" "+data.toString("hex"))
        ++count
      }
    }
    // Also execute an ordinary scalar control for every predicate.
    const scalar=directCompile(src,"wasm32")
    for(const [data,result] of cases)assert.equal(execute(scalar,data)[1].toString(),"!"+result+"\n")
  }
  // Independent full sieve for the quotient/segment transition. Bound
  // each interpreter run, including the high-input scalar fallback.
  const limit=1<<24
  const sieve=new Uint8Array(limit+257).fill(1,2)
  for(let p=2;p*p<sieve.length;p++)if(sieve[p])
    for(let k=p*p;k<sieve.length;k+=p)sieve[k]=0
  const extra=[[2,8000000],[2,8000019],[4,1048575],[17321,1048576],
    [1048511,1048577],[90412,4194304],[2273,4194305],[limit-4097,limit-1],
    [limit-4096,limit],[limit-4095,limit+1],[limit,limit+257]]
  for(let k=2;k<11;k++)for(let d=-1;d<=1;d++)extra.push([k,3**(k+2)+d])
  // The short-range branch changes at end>>9. Cover both sides,
  // the inclusive capacity of each stack page and the last quotient
  // before a dynamic upper bound crosses the table limit.
  for(const p of [1648,3296,4096])for(const delta of [-1,0,1]){
    const b=p*p+delta
    if(b<=limit)extra.push([2,b])
  }
  for(const b of [1<<18,1<<21,limit])for(const delta of [-1,0,1])
    extra.push([b-(b>>>9)+delta,b])
  // Before 7 the prefix table needs an explicit small-count fixup.
  // Exercise full rank periods and the point where p+2 > n/(p*p).
  for(const p of [11,13,17,19,43,97])for(const delta of [-1,0,1])
    extra.push([p%5+3,p*p*(p+2)+1+delta])
  for(const i of [1,5,64,719])for(const delta of [-1,0,1])
    extra.push([i%4+3,210*i+delta])
  // The upper bound is exclusive even when a base's fourth
  // power coincides with a change of phase in the quotient table.
  for(const p of [11,13,23,43,61])for(const delta of [-1,0,1,2])
    extra.push([p+1,p**4+delta])
  const checks=extra.map(([a,b])=>[packet(a,b),sieve.subarray(a,b).reduce((s,n)=>s+n,0)])
  const high=0x40000000
  checks.push([packet(high-17,high+49),matches(high-17,high+49,original)])
  let peak=0,edges=0
  const rejected=[
    ["n%d==0","n%d==1"],
    ["n%2==0 or n%3==0","n%2==0 and n%3==0"],
    ["n%(d+2)==0","n%(d+2)==1"],
    ["d*d>n","d*d+5>n"],
    ["next d+6;","write 42;next d+6;"],
    ["s->s+1;","s->s+2;"],
    ["s->s+1;","s->s+1;write 42;"]
  ]
  for(const target of arm){
    const buildCode=src=>{
      const binary=Buffer.from(directCompile(src,target,opts))
      assert(binary.equals(seedCompile(src,target,opts)),target+" boundary seed")
      return binary
    }
    const src=program(original),run=machine(target,buildCode(src))
    for(const [data,result] of checks){
      const report=run(data,{maxSteps:5300000,profile:true})
      assert.equal(report.status,0)
      assert.equal(report.stdout.toString(),"!"+result+"\n",target+" boundary "+data.toString("hex"))
      const a=data.readUInt32LE(0), b=data.readUInt32LE(4)
      const pages=b>limit || b-a<(b>>>9)?1:b<=1648**2?1:b<=3296**2?2:3
      assert(report.profile.peak<=4096*pages+512&&report.stackWritten<=4096*pages+512)
      if(a===2&&b===limit)assert(report.profile.peak>=12288,"last quotient used segment sweep")
      peak=Math.max(peak,report.profile.peak)
      ++edges
    }
    const fixed=src.replace("in a..b","in 2..8000000")
    const fixedImage=buildCode(fixed)
    assert(marker(fixedImage,0xb86d5a0e)&&!marker(fixedImage,0x382e4bea))
    assert.equal(machine(target,fixedImage)(packet(80,1,8),{maxSteps:3000000}).stdout.toString(),"!539785\n")
    // Known narrow limits should not carry the second algorithm.
    const narrow=buildCode(src.replace("in a..b","in 16777136..16777216"))
    assert(!marker(narrow,0xb86d5a0e)&&marker(narrow,0x382e4bea))
    const expected=sieve.subarray(limit-80,limit).reduce((s,n)=>s+n,0)
    assert.equal(machine(target,narrow)(packet(2,3)).stdout.toString(),"!"+expected+"\n")
    const overflow=packet(2,2000,0xffffffff)
    const trap=run(overflow)
    assert.equal(trap.status,71)
    assert.equal(trap.stdout.toString(),"!")
    // The scalar path must still detect the overflow of d*d itself.
    assert.equal(run(packet(4294967291,4294967292),{maxSteps:1900000}).status,71)
    const recover=buildCode(program(original,"?"))
    assert(marker(recover,0x382e4bea))
    assert.equal(machine(target,recover)(overflow).stdout.toString(),"!75\n")
    const wrap=buildCode(program({...original,wrap:true}))
    assert.equal(machine(target,wrap)(overflow).stdout.toString(),"!302\n")
    for(const [before,after] of rejected){
      assert(src.includes(before))
      const changed=buildCode(src.replace(before,after))
      assert(!marker(changed,0xb86d5a0e)&&!marker(changed,0x382e4bea),target+" "+after)
      const reference=execute(directCompile(src.replace(before,after),"wasm32"),packet(2,99))
      const report=machine(target,changed)(packet(2,99))
      assert.equal(report.status,reference[0])
      assert(report.stdout.equals(reference[1]))
    }
  }
  console.log("ok ",count,"divisor range results,",complete,"complete and",partial,"partial filters,",
    edges,"boundaries, peak stack",peak)
}
