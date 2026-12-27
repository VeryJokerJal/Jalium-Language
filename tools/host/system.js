// JXA bindings are local to this program. All transfers are synchronous.
// Supply variadic mode in the Intel register and ARM64 stack slot.
link("open",I,P,...Array(8).fill(I))
link("write",L,I,P,L)
link("fsync",I,I)
link("rename",I,P,P)
link("lseek",L,I,L,I)
link("ftruncate",I,I,L)
link("__getdirentries64",L,I,P,L,P)
link("close",I,I)
link("read",L,I,P,L)
link("poll",I,P,I,I)
const area=alloc(65536), bytes=area.mutableBytes
function checked(n) {
  if(n<0)throw {errno:errno()}
  return n
}
const service=createSystem(()=>app.exports.memory.buffer,{
  platform:1,
  ticks:()=>+$.NSProcessInfo.processInfo.systemUptime*1000,
  waitInput(ms){
    if(typeof z==="number" && i<z)return 1
    for(let i=0;i<8;i++)bytes[i]=0
    bytes[4]=1
    const n=checked(+$.poll(bytes,1,ms))
    if(bytes[6]&32)throw {errno:9}
    return n
  },
  wait(ms){checked(+$.poll(bytes,0,ms))},
  files:{
    open(path,mode){
      for(let i=0;i<path.length;i++)bytes[i]=path[i]
      bytes[path.length]=0
      const flags=[0,0xa02,0x602,0x100000,2][mode]
      return checked(+$.open(bytes,flags,384,0,0,0,0,0,384))
    },
    read(fd,n){
      const size=checked(+$.read(fd,bytes,n))
      return pull(area,bytes,size)
    },
    write(fd,data){
      const block=pack(data,area,bytes)
      return checked(+$.write(fd,block===area?bytes:block.bytes,data.length))
    },
    publish(from,to){
      const path=alloc(to.length+1),dest=path.mutableBytes
      for(let i=0;i<from.length;i++)bytes[i]=from[i]
      bytes[from.length]=0
      for(let i=0;i<to.length;i++)dest[i]=to[i]
      dest[to.length]=0
      checked(+$.rename(bytes,dest))
    },
    seek(fd,n){checked(+$.lseek(fd,n,0))},
    info(fd){
      const position=checked(+$.lseek(fd,0,1))
      try { return {position,length:checked(+$.lseek(fd,0,2))} }
      finally { checked(+$.lseek(fd,position,0)) }
    },
    setLength(fd,n){checked(+$.ftruncate(fd,n))},
    flush(fd){checked(+$.fsync(fd))},
    entries(fd,n){
      const pos=alloc(8)
      const size=checked(+$.__getdirentries64(fd,bytes,n,pos.mutableBytes))
      return pull(area,bytes,size)
    },
    close(fd){checked(+$.close(fd))}
  }
})
env.sys=service.call
env.mix=(a,b,c,op)=>op<16?env.tcp(a,b,c,op):env.sys(a,b,c,op)
