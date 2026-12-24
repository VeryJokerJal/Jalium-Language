// Correctness only. None of these generated cases enter timing samples.
import {strict as assert} from "node:assert"
import {spawnSync,execFileSync} from "node:child_process"
import {closeSync,mkdtempSync,openSync,rmSync,writeFileSync} from "node:fs"
import {join,resolve} from "node:path"
import {tmpdir} from "node:os"
import {fileURLToPath} from "node:url"

if(process.platform!=="darwin"||process.arch!=="arm64")throw Error("Requires macOS ARM64")
const compiler=process.argv[2]?resolve(process.argv[2]):fileURLToPath(new URL("../../../bin/jalc",import.meta.url))
const root=mkdtempSync(join(tmpdir(),"jalium-group-test-"))
const MiB=1<<20,header=16384,capacity=32*MiB
const input=Buffer.alloc(capacity+header)
const file=join(root,"input")
let seed=824389,total=0,entries=0,runs=0
function random() {
  seed=(Math.imul(1664525,seed)+1013904223)>>>0
  return seed
}

function makeProgram(direct) {
  const code=`buffer data[${capacity}];buffer h[256]:u32;buffer dir[${header}];buffer out[525312];
    main={
      hlen=read into dir[0..dir.size];
      n=read file into data[0..data.size];
      files=dir[0:le32];lo:=0;
      each f<files {
        hi=dir[4*f+4:le32];hi<=lo or hi>n=>65;
        each k<256 {h[k]->${direct?"0":"k+f"};}
        each i in lo..hi {h[data[i]]->h[data[i]]+1;}
        each k<256 {out[f*1024+4*k:le32]->h[k];}
        lo->hi;
      }
      write from out[0..files*1024];0;
    }`
  const image=execFileSync(compiler,[],{input:"Rm"+code})
  assert(image.includes(Buffer.from("261d4329bf00066b","hex")),"missed directory fusion")
  assert.equal(image.includes(Buffer.from("e80309aae603072a000540ad","hex")),direct)
  const path=join(root,direct?"fresh":"seeded")
  writeFileSync(path,image,{mode:0o700})
  return path
}

function exercise(programs,lengths,mode,full=false) {
  let length=0,base=0
  const direct=!!(runs%2),answer=Buffer.alloc(lengths.length*1024)
  input.writeUInt32LE(lengths.length)
  const data=input.subarray(header)
  for(const [f,n] of lengths.entries()) {
    assert(n>0&&n+length<=capacity)
    const h=new Uint32Array(256)
    if(!direct)for(let i=0;i<256;i++)h[i]=f+i
    if(f===0||Math.abs(n-lengths[f-1])>255||mode===0) {
      base=length
      if(mode===2)data.fill(0,base,base+n)
      else if(mode===3)data.fill(229,base,base+n)
      else for(let i=0;i<n;i++)data[base+i]=random()>>>24
    } else {
      // Copy only from a fully initialized earlier interval. Perturb
      // sparse positions, runs, early and late dense bursts and tails.
      data.copy(data,length,base,base+Math.min(n,length-base))
      if(n>length-base)data.fill(29,length+length-base,length+n)
      const count=[0,0,1,64,400,700,900,1400][mode]
      for(let i=0;i<count;i++)data[length+random()%n]^=1+(random()%255)
      if(mode===5||mode===6) {
        const start=mode===5?0:Math.max(0,n-16384)
        for(let i=start;i<Math.min(n,start+16384);i++)data[length+i]=random()>>>24
      }
      if(mode>=2)data[length+n-1]^=1
    }
    for(let i=length;i<length+n;i++)++h[data[i]]
    answer.set(new Uint8Array(h.buffer),1024*f)
    length+=n
    input.writeUInt32LE(length,4*f+4)
  }
  writeFileSync(file,input.subarray(0,header+(full?capacity:length)))
  const fd=openSync(file,"r")
  try {
    const result=spawnSync(programs[+direct],[],{stdio:[fd,"pipe","pipe"],timeout:30000})
    if(result.error)throw result.error
    assert.equal(result.status,0,JSON.stringify([runs,mode,lengths,result.signal]))
    assert(result.stdout.equals(answer),JSON.stringify([runs,mode,lengths]))
  } finally {closeSync(fd)}
  ++runs
  entries+=lengths.length
  total+=length
}

try {
  const programs=[makeProgram(false),makeProgram(true)]
  const boundaries=[1,64,255,256,262144,524288,MiB,2*MiB,4*MiB]
  for(let i=0;i<96;i++) {
    const anchor=boundaries[i%boundaries.length]
    const n=2+(random()%6),padding=1+(random()%255)
    const sizes=[padding]
    for(let j=0;j<n;j++) {
      const bias=i%3===0?0:i%3===1?random()%256:(random()%513)-256
      sizes.push(Math.max(1,anchor+bias))
    }
    if(sizes.reduce((a,b)=>a+b,0)<524288)sizes.push(524289)
    exercise(programs,sizes,i%8,i%16===0)
  }
  for(let mode=0;mode<8;mode++) {
    // A single interval may span multiple jobs with a short final
    // descriptor. Repeated roles and mismatched strides are observable.
    exercise(programs,[3,4*MiB+262144,4*MiB+262146,4*MiB+262399,4*MiB+262300],mode,true)
    exercise(programs,[MiB+63,MiB+2,MiB,MiB+255,MiB+31,MiB+252],mode)
  }
  for(const n of [511,512,513])exercise(programs,Array.from({length:n},()=>1+random()%8192),0)
  console.log(JSON.stringify({runs,entries,bytes:total,seed}))
} finally {rmSync(root,{recursive:true,force:true})}
