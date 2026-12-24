// Correctness only. Exercise the job directory and scratch allocation
// close to the native data cap. No generated input is timed.
import {strict as assert} from "node:assert"
import {execFileSync,spawnSync} from "node:child_process"
import {closeSync,ftruncateSync,mkdtempSync,openSync,rmSync,writeFileSync,writeSync} from "node:fs"
import {join,resolve} from "node:path"
import {tmpdir} from "node:os"
import {fileURLToPath} from "node:url"

if(process.platform!=="darwin"||process.arch!=="arm64")throw Error("Requires macOS ARM64")
const compiler=process.argv[2]?resolve(process.argv[2]):fileURLToPath(new URL("../../../bin/jalc",import.meta.url))
const root=mkdtempSync(join(tmpdir(),"jalium-job-limit-"))
const MiB=1<<20,page=16384,width=1028

function makeProgram(mib,batch) {
  const code=`buffer data[${mib*MiB}];buffer h[256]:u32;buffer dir[${page}];buffer out[${513*width}];
    main={
      hlen=read into dir[0..dir.size];hlen!=dir.size=>64;
      n=read file into data[0..data.size];n!=data.size=>64;
      files=dir[0:le32];lo:=0;
      each f<files {
        hi=dir[4*f+4:le32];hi<=lo or hi>n=>65;
        each k<256 {h[k]->0;}
        each i in lo..hi {h[data[i]]->h[data[i]]+1;}
        sum:=0;
        each i in lo..hi {sum->sum+%data[i];}
        each k<256 {out[f*1028+4*k:le32]->h[k];}
        out[f*1028+1024:le32]->sum;
        lo->hi;
      }
      write from out[0..files*1028];0;
    }`
  const image=execFileSync(compiler,[],{input:"Rm"+code})
  assert.equal(image.includes(Buffer.from("261d4329bf00066b","hex")),batch,"directory fusion")
  assert.equal(image.includes(Buffer.from("e6fd5f88c6040011e6fd0788","hex")),batch,"completion loop")
  assert.equal(image.includes(Buffer.from("020080d2500980d2011000d4","hex")),batch,"mprotect")
  const path=join(root,"limit-"+mib)
  writeFileSync(path,image,{mode:0o700})
  return path
}

function exercise(program,mib,count) {
  const header=Buffer.alloc(page),expected=Buffer.alloc(count*width)
  header.writeUInt32LE(count)
  const fd=openSync(join(root,"input"),"w+")
  let jobs=0,base=0
  try {
    // Use a sparse file. A nonzero sentinel on both sides of each
    // granularity boundary makes truncation or duplicated work visible.
    ftruncateSync(fd,page+mib*MiB)
    const shorter=3*count-(mib-1)
    for(let f=0;f<count;f++) {
      const n=f===count-1?mib*MiB-base:(f<shorter?2:3)*MiB+257+f%127
      assert(n>0)
      const spots=new Set([0,1,63,64,255,256,n-2,n-1])
      for(let j=MiB;j<n;j+=MiB)for(const d of [-1,0,1,127,255])if(j+d<n)spots.add(j+d)
      for(let i=page-(base%page);i<n;i+=31*page) {
        spots.add(i-1)
        spots.add(i)
      }
      const bytes=Buffer.alloc(1),hist=new Uint32Array(257)
      hist[0]=n-spots.size
      for(const pos of spots) {
        const v=1+(17*pos+193*f)%255
        bytes[0]=v
        assert.equal(writeSync(fd,bytes,0,1,page+base+pos),1)
        hist[v]++
        hist[256]+=v
      }
      expected.set(new Uint8Array(hist.buffer),f*width)
      base+=n
      header.writeUInt32LE(base,4*f+4)
      jobs+=Math.ceil(n/MiB)
    }
    assert.equal(base,mib*MiB)
    assert.equal(jobs,mib-1+count)
    assert.equal(writeSync(fd,header,0,page,0),page)
    // All writes used explicit positions. The child starts at offset 0.
    const r=spawnSync(program,[],{stdio:[fd,"pipe","pipe"],timeout:90000})
    if(r.error)throw r.error
    assert.equal(r.status,0,JSON.stringify([mib,count,r.signal]))
    assert(r.stdout.equals(expected),JSON.stringify([mib,count,jobs]))
    console.log(JSON.stringify({mib,count,potentialJobs:jobs,verifiedBytes:expected.length}))
  } finally {closeSync(fd)}
}

try {
  const batch=makeProgram(1533,true)
  exercise(batch,1533,512)
  exercise(batch,1533,513) // runtime directory overflow must fall back
  exercise(makeProgram(1534,false),1534,512) // insufficient private scratch
} finally {rmSync(root,{recursive:true,force:true})}
