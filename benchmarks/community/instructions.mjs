// Compare generated code without timing the host, OS loader or pipes.
// Uses the same independent ISA interpreters as tests/verify.mjs.
import {strict as assert} from "node:assert"
import {execFileSync} from "node:child_process"
import {readFileSync} from "node:fs"
import {resolve} from "node:path"
import {fileURLToPath} from "node:url"
import {machine} from "../../tests/isa/host.mjs"
import {targets} from "../../web/compiler.mjs"

const root=fileURLToPath(new URL("../../",import.meta.url))
const compilers=[resolve(root,"bin/jalc"),...process.argv.slice(2).map(p=>resolve(p))]
const bytes=n=>Buffer.from(Array.from({length:n},(_,i)=>(i*73)&255))
function workload(name) {
  if(name==="R07"){
    const input=bytes(2560), expected=Buffer.from(input)
    for(let i=0;i<expected.length;i+=10)expected.subarray(i,i+10).sort()
    return {input,expected}
  }
  if(name==="R08"){
    const input=bytes(256), expected=Buffer.alloc(2048)
    for(const [i,v] of input.entries()){
      const n=v%11
      let a=0,b=1,f=1
      for(let j=0;j<12+n;j++)[a,b]=[b,a+b]
      for(let j=2;j<=n;j++)f*=j
      expected.writeUInt32LE(a,i*8)
      expected.writeUInt32LE(f,i*8+4)
    }
    return {input,expected}
  }
  const input=Buffer.alloc(name==="R15"?4096:8192), expected=Buffer.alloc(input.length)
  for(let i=0;i<input.length;i+=16){
    const a=BigInt.asIntN(64,(BigInt(i)*0x171de3a5b7a9132dn)^(1n<<63n))
    const b=[1n,-3n,1n<<48n,-(1n<<63n),7n,17179931611n,-47n,-1n][(i>>4)%8]
    input.writeBigInt64LE(a,i)
    input.writeBigInt64LE(b,i+8)
    expected.writeBigInt64LE(a/b,i)
    expected.writeBigInt64LE(a%b,i+8)
  }
  return {input,expected}
}
const rows=[]
for(const name of ["R07","R08","R15","R15-stream"]){
  const {input,expected}=workload(name)
  const source=readFileSync(new URL(name+".jal",import.meta.url))
  for(const target of ["linux-arm64","linux-x64","macos-arm64","macos-x64","windows-arm64","windows-x64"]){
    for(const [compiler,path] of compilers.entries()){
      const image=execFileSync(path,[],{input:Buffer.concat([Buffer.from("R"+targets[target]),source])})
      const r=machine(target,image)(input,{profile:true,chunk:65536,maxSteps:15000000})
      assert.equal(r.status,0,name+" "+target)
      assert.deepEqual(r.stdout,expected,name+" "+target)
      rows.push({name,target,compiler,bytes:image.length,steps:r.steps,transfers:r.transfers,...r.profile})
    }
  }
}
console.log(JSON.stringify(rows))
