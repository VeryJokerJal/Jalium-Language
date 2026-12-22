// Independent OS boundary observer for the generated native instructions.
// All pointers are full virtual addresses. Only the observer translates them.
import {strict as assert} from "node:assert"

export function systemObserver(path, data) {
  const handle=0x100000044
  let active=false, offset=0, ms=12345, lastError=0
  const events=[]
  function system(m,id,args) {
    const {os,cpu,base,view,ram,store64,written}=m
    const mac=os==="macos", arm=cpu==="arm64", win=os==="windows"
    const [a,b,c,d,e,f,g]=args
    const ptr=p=>p-base
    const str=p=>Buffer.from(ram.subarray(ptr(p),ram.indexOf(0,ptr(p)))).toString()
    const fd=win?handle:42
    function open(name) {
      events.push("open")
      if(name==="denied") { lastError=5; return win?-1:-13 }
      assert.equal(name,path)
      assert(!active)
      active=true
      offset=0
      return fd
    }
    if(id==="GetLastError")return lastError
    if(id==="MultiByteToWideChar") {
      assert.deepEqual([a,b,f],[65001,8,1023])
      const bytes=Buffer.from(Buffer.from(ram.subarray(ptr(c),ptr(c)+d)).toString(),"utf16le")
      written(ptr(e),bytes.length)
      ram.set(bytes,ptr(e))
      return bytes.length/2
    }
    if(id==="CreateFileW") {
      assert.deepEqual([b,c,d,e,f,g],[0x80000000,7,0,3,128,0])
      let end=ptr(a)
      while(view.getUint16(end,true))end+=2
      return open(Buffer.from(ram.subarray(ptr(a),end)).toString("utf16le"))
    }
    if(!win && id===(mac?5:arm?56:2)) {
      if(arm&&!mac) {
        assert.equal(a,-100)
        assert.equal(c,0)
        return open(str(b))
      }
      assert.equal(b,0)
      return open(str(a))
    }
    if(id===(win?"ReadFile":mac?3:arm?63:0)) {
      assert(active)
      assert.equal(a,fd)
      events.push("read")
      const bytes=data.subarray(offset,offset+c)
      written(ptr(b),bytes.length)
      ram.set(bytes,ptr(b))
      offset+=bytes.length
      if(!win)return bytes.length
      assert.equal(e,0)
      view.setUint32(ptr(d),bytes.length,true)
      return 1
    }
    if(id===(win?"CloseHandle":mac?6:arm?57:3)) {
      assert(active)
      assert.equal(a,fd)
      events.push("close")
      active=false
      return win?1:0
    }
    if(id==="GetTickCount64")return ms
    if(id==="GetSystemTimeAsFileTime") {
      view.setBigUint64(ptr(a),116444736000000000n+864010000000n,true)
      return 0
    }
    if(mac && id===(arm?-89:0x1000059-0x2000000)) {
      view.setUint32(ptr(a),125,true)
      view.setUint32(ptr(a)+4,3,true)
      return 0
    }
    if(mac && id===116) {
      if(c)store64(ptr(c),ms*24000)
      if(a)store64(ptr(a),86401)
      return 0
    }
    if(os==="linux" && id===(arm?113:228)) {
      store64(ptr(b),a?Math.floor(ms/1000):86401)
      store64(ptr(b)+8,a?ms%1000*1000000:0)
      return 0
    }
    if(id==="WaitForSingleObject") {
      if(a===-1) { ms+=b; events.push("wait"); return 258 }
      assert.equal(a,2**32+1)
      events.push("ready")
      return 0
    }
    if(!win && (id===(mac?230:arm?101:7) || !mac && arm && id===73)) {
      if(b===1) {
        assert.equal(view.getUint32(ptr(a),true),0)
        assert.equal(view.getUint32(ptr(a)+4,true),1)
        view.setUint16(ptr(a)+6,1,true)
        events.push("ready")
        return 1
      }
      assert.equal(b,0)
      ms+=!mac && arm ? m.load64(ptr(a))*1000+m.load64(ptr(a)+8)/1000000 : c
      events.push("wait")
      return 0
    }
    throw Error("unexpected system operation "+id)
  }
  return {events,system}
}
