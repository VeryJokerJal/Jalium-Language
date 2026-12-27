// Execute the packaged JAL entry in the same instruction observers used
// for standalone programs. A sentinel at the return address stops the CPU.
// No interpreter hooks handle events or draw commands.
import assert from "node:assert/strict"
import {createSystem} from "../../web/system.mjs"
import {runArm} from "./arm64.mjs"
import {runX64} from "./x64.mjs"

export function emulateScene(image,target) {
  const arm=target.endsWith("arm64"),os=target.split("-")[0]
  assert(["JSC2","JSC3"].includes(image.toString("ascii",0,4)))
  const word=i=>image.readUInt32LE(i)
  const end=(image.length+15)&~15, arena=end+48, stack=arena+word(4)
  const top=(stack+2*1024*1024)&~15
  const ram=new Uint8Array(top), view=new DataView(ram.buffer)
  const load64=at=>view.getUint32(at,true)+2**32*view.getInt32(at+4,true)
  const store64=(at,x)=>{
    view.setUint32(at,x,true)
    view.setInt32(at+4,Math.floor(x/2**32),true)
  }
  ram.set(image)
  ram.set(image.subarray(32,32+word(12)),arena+word(8))
  // SVC or SYSCALL, standing for normal return and the trap handler.
  for(const at of [end,end+4])view.setUint32(at,arm?0xd4000001:0x050f,true)
  // One additional syscall sentinel represents the scene owner. The
  // actual AOT thunk must marshal all four words and align the C stack.
  store64(arena-32,end+8)
  view.setUint32(end+8,arm?0xd4000001:0xc3050f,true)
  if(arm)view.setUint32(end+12,0xd65f03c0,true)
  store64(arena-24,end+4)
  store64(arena-8,top)
  const memory=new Uint8Array(ram.buffer,arena,word(4))
  const services=createSystem(()=>ram.buffer)
  function main(){
    const r=arm?new Float64Array(32):Array(16).fill(0)
    if(arm){
      r[19]=arena;r[28]=word(24);r[30]=end;r[31]=top
    }else{
      r[15]=arena;r[4]=top-8;store64(r[4],end)
    }
    const cpu={os,ram,view,r,base:0,start:word(16),limit:end+16,entry:word(20),
      load64,store64,maxSteps:1_000_000_000,
      written(at,n){if(at<arena||at+n>top)throw Error("write outside scene")},
      syscall(){
        if(cpu.pc===end+8){
          const [cmd,from,to,op]=arm?r:os==="windows"?[r[1],r[2],r[8],r[9]]:[r[7],r[6],r[2],r[1]]
          assert.equal(r[arm?31:4]%16,arm?0:8)
          assert(from>=0&&from<=to&&to<=memory.length&&op>=32)
          r[0]=services.call(cmd,arena+from,arena+to,op)>>>0
          return false
        }
        assert.equal(cpu.pc,end,target+" scene trap");cpu.done=true
      }}
    if(arm)runArm(cpu)
    else runX64(cpu)
    assert.equal(r[arm?31:4],top,target+" stack balance")
    return r[0]>>>0
  }
  return {memory,main}
}
