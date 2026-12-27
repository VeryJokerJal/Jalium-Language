// Independent test observer for the instruction subset emitted by Jalium.
// No OS loads the image. Model each loader's mapping, byte I/O and optional scripted socket peers.
// Short transfers, EOF and clobbered volatile registers are intentional.
import {strict as assert} from "node:assert"
import {runArm} from "./arm64.mjs"
import {runX64} from "./x64.mjs"

const KiB = 1024
const MiB = KiB * KiB
const two32 = 2 ** 32

function layout(target, image, maxBytes) {
  const [os, cpu] = target.split("-")
  const u32 = offset => image.readUInt32LE(offset)
  const u64 = offset => u32(offset) + u32(offset+4)*two32
  const regions = []
  let base, entry, imports
  if (os === "macos") {
    base = two32
    for (let i=0, at=32; i<u32(16); i++, at+=u32(at+4)) {
      if (u32(at) === 0x80000028) entry = base + u64(at+8)
      if (u32(at) !== 25 || u64(at+24) < base) continue
      regions.push([u64(at+24)-base, u64(at+32), u64(at+40), u64(at+48), u32(at+60)])
    }
  } else if (os === "linux") {
    base = 0x400000
    entry = u64(24)
    for (let i=0, at=u64(32); i<image.readUInt16LE(56); i++, at+=image.readUInt16LE(54)) {
      if (u32(at)!==1) continue
      const flags = u32(at+4)
      regions.push([u64(at+16)-base, u64(at+40), u64(at+8), u64(at+32),
        (flags&4)>>2 | flags&2 | (flags&1)<<2])
    }
  } else {
    assert.equal(os,"windows")
    const nt = u32(60), optional = nt+24
    base = u64(optional+24)
    entry = base+u32(optional+16)
    imports = u32(optional+112+12*8)
    for (let i=0, at=optional+image.readUInt16LE(nt+20); i<image.readUInt16LE(nt+6); i++,at+=40) {
      const bytes = u32(at+16), flags = u32(at+36)
      regions.push([u32(at+12), Math.max(u32(at+8),bytes), u32(at+20), bytes,
        flags>>>30 | (flags>>>29 & 1)<<2])
    }
  }
  const code = regions.find(([at,n,,,flags]) => (flags & 4) && at<=entry-base && entry-base<at+n)
  assert(code, "entry outside executable segment")
  let end=0
  for(const [at,len,file,n,flags] of regions.sort((a,b)=>a[0]-b[0])) {
    assert(at>=end && n<=len && file+n<=image.length && at+len<=maxBytes)
    assert.notEqual(flags&6,6)
    end=at+len
  }
  return {base,entry,os,cpu,regions,imports,end, start:base+code[0],limit:base+code[0]+code[3]}
}

export function machine(target, image, {large=false}={}) {
  const maxBytes=(large?1600:128)*MiB
  const map=layout(target,image,maxBytes)
  const {base,entry,os,cpu,regions,imports,end}=map
  // Reserve simulator space for a Linux x64 anonymous mapping. Its pages
  // become writable only after the image actually requests them.
  const anonymous=Math.ceil(end/4096)*4096+4096
  const mappedSize=target==="linux-x64" && entry-base>=176 && entry-base<256 &&
    image.readUIntLE(entry-base,3)===0xbeff31 ? image.readUInt32LE(entry-base+3) : 0
  if(mappedSize)assert(anonymous+mappedSize<=maxBytes)
  const pagesAt=anonymous+(mappedSize ? Math.ceil(mappedSize/4096)*4096+4096 : 0)
  // Dynamic mappings are external to the program's static data. A
  // released range is no longer writable. The model is reset on each run.
  const stack=pagesAt+(large?8*MiB:0)
  const ram = new Uint8Array(stack+2*MiB)
  const view = new DataView(ram.buffer)
  const load64 = at => view.getUint32(at,true)+two32*view.getInt32(at+4,true)
  const store64 = (at,x) => {
    if(!Number.isSafeInteger(x)) throw Error("unrepresentable machine address")
    view.setUint32(at,x,true)
    view.setUint32(at+4,Math.floor(x/two32),true)
  }
  const functions = new Map()
  const writable = regions.filter(([,len,,,flags])=>len && flags&2)
  const staticRegions=writable.length
  for (const [at,,file,n] of regions) if(n)ram.set(image.subarray(file,file+n),at)
  if(imports) {
    const iat=[imports]
    const directory=image.readUInt32LE(image.readUInt32LE(60)+24+120)
    if(directory)for(let at=directory+20;view.getUint32(at,true);at+=20)iat.push(view.getUint32(at+16,true))
    for(const table of iat) for(let at=table;load64(at);at+=8) {
      const pos=load64(at)+2
      const name=Buffer.from(ram.subarray(pos,ram.indexOf(0,pos))).toString("ascii")
      functions.set(base+at,name)
      store64(at,base+at)
    }
  }
  // POP may pick up an opaque high half in a 64-bit x64 stack slot.
  const registers = cpu==="x64" ? Array(16).fill(0) : new Float64Array(32)
  const stackTop=base+ram.length-256
  const pages = new Set()
  // Lowest observed stack write, excluding the host's reserved area.
  let stackWritten=0, profile
  function written(at,n) {
    if (at>=stack && at+n<=ram.length) {
      if(profile)profile.stackStore+=n
      stackWritten=Math.max(stackWritten,stackTop-base-at)
      return
    }
    if (!writable.some(([start,length])=>at>=start && at+n<=start+length)) {
      throw Error("write outside writable region at "+(base+at).toString(16))
    }
    for(let p=at>>>12;p<=(at+n-1)>>>12;p++)pages.add(p)
  }
  let dirtyStack=false
  return function run(input=Buffer.alloc(0),options={}) {
    const {chunk=65536, maxSteps=1_000_000_000, fault="", pipe=true}=options
    assert(Number.isInteger(chunk)&&chunk>0)
    // Restore the zero-initialized pages without assuming OS file semantics.
    for(const p of pages)ram.fill(0,p*4096,p*4096+4096)
    if(pages.size)for(const [at,,file,n] of regions)if(n && at>=4096)ram.set(image.subarray(file,file+n),at)
    for(const address of functions.keys())store64(address-base,address)
    pages.clear()
    writable.length=staticRegions
    stackWritten=0
    if(dirtyStack)ram.fill(0,stack)
    dirtyStack=true
    const r=registers
    r.fill(0)
    r[cpu==="arm64"?31:4]=stackTop-(cpu==="x64"?8:0)
    if(options.armHwcap!==undefined){
      assert.equal(target,"linux-arm64")
      // argc, two argv pointers, two envp pointers, then auxv. An
      // unrelated pair on each side catches an unchecked first entry.
      const words=[2,stackTop+168,stackTop+170,0,stackTop+172,stackTop+176,0,
        6,4096,16,options.armHwcap,17,100,0,0]
      words.forEach((word,i)=>store64(stackTop-base+8*i,word))
    }
    // Report consumption below the ABI entry SP, including reserved but
    // untouched space. Count bytes, so pairs and repeated moves are visible.
    profile=options.profile?{
      entrySP:r[cpu==="arm64"?31:4], stack,peak:0,stackLoad:0,stackStore:0,
      regMoves:0,immMoves:0,memMoves:0,exchanges:0,calls:0
    }:null
    let pos=0, status, error=0, transfers=0
    const streams=[[],[],[]]
    function transfer(read,fd,pointer,n) {
      transfers++
      if(options.interruptAt?.includes(transfers))return -4
      if(read ? fd!==0 : fd!==1 && fd!==2)throw Error("invalid file descriptor "+fd)
      if(fault===(read?"read":"write"))return -1
      const at=pointer-base
      if(at<0||n<0||at+n>ram.length)throw Error("invalid I/O range")
      // A successful write may report no progress. Let tests inject this
      // after earlier chunks have committed, independently of EINTR.
      if(!read && transfers===options.zeroWriteAt)return 0
      const count=Math.min(n,chunk,read?input.length-pos:n)
      if(read) {
        if(count) {
          written(at,count)
          ram.set(input.subarray(pos,pos+count),at)
          pos+=count
        }
      } else if(count)streams[fd].push(Buffer.from(ram.subarray(at,at+count)))
      return count
    }
    const allocations=new Map()
    function mapBlock(length) {
      const span=Math.ceil(length/4096)*4096
      let start=pagesAt
      for(const [at,extent] of [...allocations].sort(([a],[b])=>a-b)){
        if(start+span<=at)break
        start=at+Math.ceil(extent/4096)*4096
      }
      if(!(length>0)||start+span>stack)return 0
      ram.fill(0,start,start+span)
      allocations.set(start,length)
      writable.push([start,length])
      return base+start
    }
    function dropBlock(ptr,n) {
      const at=ptr-base
      assert(allocations.has(at),"free of unknown mapping")
      if(n!==undefined)assert.equal(n,allocations.get(at))
      allocations.delete(at)
      writable.splice(writable.findIndex(([off])=>off===at),1)
    }
    const mac=os==="macos", arm=cpu==="arm64"
    const number=mac ? (arm?0:0x2000000) : 0
    const sys=mac?[3,4,1]:arm?[63,64,93]:[0,1,60]
    const code={...map,ram,view,r,profile,load64,store64,written,maxSteps,done:false,pc:entry,
      ssse3:options.ssse3!==false, pclmul:options.pclmul!==false, popcnt:options.popcnt!==false,
      syscall(id) {
        assert.notEqual(os,"windows")
        if(mappedSize && id===9 && !writable.some(([at])=>at===anonymous)) {
          assert.equal(writable.length,staticRegions,"duplicate arena allocation")
          assert.deepEqual([r[7],r[6],r[2],r[10],r[8]>>>0,r[9]],[0,mappedSize,3,0x22,0xffffffff,0])
          r[1]=0xdead01
          r[11]=0xdead0b
          if(fault==="mmap")r[0]=-12
          else {
            writable.push([anonymous,mappedSize])
            r[0]=base+anonymous
          }
          return false
        }
        const mapId=mac?197:arm?222:9,dropId=mac?73:arm?215:11
        if(large&&(id-number===mapId||id-number===dropId)){
          const [ptr,n,protection,flags,fd,offset]=arm?r:[r[7],r[6],r[2],r[10],r[8],r[9]]
          if(id-number===mapId){
            assert.deepEqual([ptr,protection,flags,fd>>>0,offset],[0,3,mac?0x1002:0x22,0xffffffff,0])
            r[0]=mapBlock(n)
            if(!r[0]){r[0]=mac?12:-12;return mac}
          }else{dropBlock(ptr,n);r[0]=0}
          if(!arm){r[1]=0xdead01;r[11]=0xdead0b}
          return false
        }
        const op=sys.indexOf(id-number)
        if(op<0 || options.system && op<=1 && (arm?r[0]:r[7])>2) {
          if(!options.net && !options.system)throw Error("unknown syscall 0x"+id.toString(16))
          const args=arm?r.slice(0,6):[r[7],r[6],r[2],r[10],r[8],r[9]]
          const value=(options.system??options.net)(code,id-number,args)
          r[0]=mac && value<0?-value:value
          if(!arm) {r[1]=0xdead01;r[11]=0xdead0b}
          return mac && value<0
        }
        const [fd,ptr,len]=arm ? [r[0],r[1],r[2]] : [r[7],r[6],r[2]]
        if(op===2) {
          status=fd&255
          code.done=true
          return false
        }
        const n=transfer(op===0,fd,ptr,len)
        r[0]=n<0 && mac ? (n===-4 ? 4 : 5) : n
        if(!arm) {r[1]=0xdead01;r[11]=0xdead0b}
        return n<0 && mac
      },
      invoke(pointer) {
        const name=functions.get(pointer)
        if(!name)throw Error("unresolved import at "+pointer.toString(16))
        const sp=arm?r[31]:r[4]
        assert.equal(sp%16,0,"stack alignment at "+name)
        const [a,b,n,slot]=arm ? [r[0],r[1],r[2],r[3]] : [r[1],r[2],r[8],r[9]]
        let result=0
        if(large&&name==="VirtualAlloc"){
          assert.deepEqual([a,n,slot],[0,0x3000,4])
          result=mapBlock(b)
        }else if(large&&name==="VirtualFree"){
          assert.deepEqual([b,n],[0,0x8000])
          dropBlock(a)
          result=1
        }else if(options.system && ((name==="ReadFile"||name==="WriteFile") && a>two32+3 ||
            !["ReadFile","WriteFile","GetStdHandle","ExitProcess"].includes(name))) {
          const extra=arm ? r.slice(4,7) : [32,40,48].map(i=>load64(sp-base+i))
          result=options.system(code,name,[a,b,n,slot,...extra])
        } else if(name==="GetStdHandle") {
          const fd=-(a|0)-10
          assert(fd>=0 && fd<=2)
          result=two32+fd+1
        } else if(name==="ReadFile" || name==="WriteFile") {
          assert.equal(arm?r[4]:load64(sp-base+32),0,"unexpected OVERLAPPED")
          const read=name==="ReadFile"
          const count=transfer(read,a-two32-1,b,n>>>0)
          written(slot-base,4)
          view.setUint32(slot-base,Math.max(0,count),true)
          result=count<0 || (pipe&&read&&!count) ? 0:1
          error=count<0 ? 5 : result?0:109
        } else if(name==="GetLastError")result=error
        else if(name==="ExitProcess") {status=a>>>0;code.done=true}
        else if(options.net)result=options.net(code,name,[a,b,n,slot])
        else throw Error("unexpected import "+name)
        if(arm) for(let i=0;i<=17;i++)r[i]=0xdead00+i
        else for(const i of [0,1,2,8,9,10,11])r[i]=0xdead00+i
        r[0]=result
      }
    }
    try {
      const steps=(arm?runArm:runX64)(code)
      if(options.checkMappings)assert.equal(allocations.size,0,"leaked native allocation")
      const result={status,stdout:Buffer.concat(streams[1]),stderr:Buffer.concat(streams[2]),steps,transfers,stackWritten}
      if(profile) {
        const {entrySP,stack,...counts}=profile
        result.profile=counts
      }
      // The buffer base survives termination in X19 on ARM64 or R15 on x64.
      // Capture only the requested prefix, including on a fault.
      if(options.bufferBytes) {
        const offset=r[arm?19:15]-base
        assert(offset>=0 && offset+options.bufferBytes<=ram.length)
        result.buffers=Buffer.from(ram.subarray(offset,offset+options.bufferBytes))
      }
      return result
    } catch(error) {
      throw new Error(target+" at 0x"+code.pc.toString(16)+": "+error.message,{cause:error})
    }
  }
}
