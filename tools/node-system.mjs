// Local CLI only. Browser runners receive no ambient file or process access.
import fs from "node:fs"
import {setTimeout as delay} from "node:timers/promises"

export function nodeSystem(args) {
  const timer = new Int32Array(new SharedArrayBuffer(4))
  return {
    platform:5, args,
    environment:Object.entries(process.env).map(([k,v]) => k+"="+v),
    waitAsync(ms,signal) { return delay(ms,undefined,{signal}) },
    wait(ms) { Atomics.wait(timer,0,0,ms) },
    files:{
      open(path,mode=0) {
        const name=Buffer.from(path)
        if (mode===3) return {dir:fs.opendirSync(name,{encoding:"buffer"})}
        return {fd:fs.openSync(name,["r","wx+","w+",null,"r+"][mode],0o600),at:null,position:0}
      },
      read(file,n) {
        const out=Buffer.alloc(n)
        const used=fs.readSync(file.fd,out,0,n,file.at)
        file.position+=used
        if(file.at!==null)file.at=file.position
        return out.subarray(0,used)
      },
      write(file,bytes) {
        const n=fs.writeSync(file.fd,bytes,0,bytes.length,file.at)
        file.position+=n
        if(file.at!==null)file.at=file.position
        return n
      },
      publish(from,to) { fs.renameSync(Buffer.from(from),Buffer.from(to)) },
      seek(file,n) { file.position=file.at=n },
      info(file) { return {position:file.position,length:fs.fstatSync(file.fd).size} },
      setLength(file,n) { fs.ftruncateSync(file.fd,n) },
      flush(file) { fs.fsyncSync(file.fd) },
      entries(file,n) {
        const out=Buffer.alloc(n)
        let used=0
        for(;;){
          const entry=file.pending||file.dir.readSync()
          if(!entry)break
          const name=entry.name
          if(used+4+name.length>n){
            file.pending=entry
            if(!used)throw {code:"ENOBUFS",errno:105}
            break
          }
          file.pending=null
          out.writeUInt32LE(name.length,used)
          out.set(name,used+4)
          used+=4+name.length
        }
        return out.subarray(0,used)
      },
      close(file) { if(file.dir)file.dir.closeSync();else fs.closeSync(file.fd) }
    }
  }
}
