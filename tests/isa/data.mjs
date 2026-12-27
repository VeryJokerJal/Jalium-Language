// OS boundary for M12. Use full-width Windows handles, two-byte transfers
// and the actual platform directory record layouts, not a Jalium mock.
import assert from "node:assert/strict"

export function dataObserver(){
  const files=new Map(),handles=new Map()
  let next=50,lastError=0
  function system(m,id,args){
    const {os,cpu,base,view,ram,written}=m
    const win=os==="windows",mac=os==="macos",arm=cpu==="arm64"
    const is=(windows,darwin,a64,amd64)=>id===(win?windows:mac?darwin:arm?a64:amd64)
    const [a,b,c,d,e,f,g]=args
    const ptr=x=>x-base
    function put(p,data){
      written(ptr(p),data.length)
      ram.set(data,ptr(p))
    }
    function count(n){
      if(!win)return n
      assert.equal(e,0)
      view.setUint32(ptr(d),n,true)
      return 1
    }
    if(id==="GetLastError")return lastError
    if(id==="MultiByteToWideChar"){
      const name=Buffer.from(ram.subarray(ptr(c),ptr(c)+d)).toString()
      put(e,Buffer.from(name,"utf16le"))
      return name.length
    }
    if(is("CreateFileW",5,56,2)){
      const at=ptr(!win&&!mac&&arm?b:a)
      let name,mode
      if(win){
        let end=at
        while(view.getUint16(end,true))end+=2
        name=Buffer.from(ram.subarray(at,end)).toString("utf16le")
        assert.deepEqual([c,d,g],[7,0,0])
        mode=f===0x2000000?3:e===3?(b===0x80000000?0:4):e
        assert.equal(b,mode===3||mode===0?0x80000000:0xc0000000)
      }else{
        name=Buffer.from(ram.subarray(at,ram.indexOf(0,at))).toString()
        const flags=arm&&!mac?c:b
        mode=[0,mac?0xa02:194,mac?0x602:578,mac?0x100000:arm?0x4000:0x10000,2].indexOf(flags)
        assert(mode>=0,flags)
        if(mode>0&&mode<3)assert.equal(arm&&!mac?d:c,0o600)
      }
      if(mode===1&&files.has(name)){lastError=80;return win?-1:-17}
      if(mode===1||mode===2)files.set(name,Buffer.alloc(0))
      if((mode===4||mode===0)&&!files.has(name)){lastError=2;return win?-1:-2}
      if(mode===3)assert.equal(name,".")
      const fd=(win?2**32:0)+next++
      handles.set(fd,{name,at:0,mode})
      return fd
    }
    if(is("MoveFileExW",128,38,82)){
      const path=address=>{
        const at=ptr(address)
        let end=at
        while(win?view.getUint16(end,true):ram[end])end+=win?2:1
        return Buffer.from(ram.subarray(at,end)).toString(win?"utf16le":"utf8")
      }
      const from=path(arm&&!win&&!mac?b:a), to=path(arm&&!win&&!mac?d:b)
      assert.equal(from,"新文件.tmp")
      assert.equal(to,"文件.txt")
      assert.equal(files.get(to).toString(),"x")
      assert.equal(handles.size,0)
      files.set(to,files.get(from))
      files.delete(from)
      return win?1:0
    }
    const file=handles.get(a)
    assert(file,"invalid handle "+a+" for "+id)
    if(is("CloseHandle",6,57,3)){handles.delete(a);return win?1:0}
    if(is("FlushFileBuffers",95,82,74))return win?1:0
    if(is("SetFilePointerEx",199,62,8)){
      const origin=win?d:c
      assert(origin===0||origin===1)
      file.at=(origin?file.at:0)+b
      if(win&&c){
        const out=Buffer.alloc(8)
        out.writeBigUInt64LE(BigInt(file.at))
        put(c,out)
      }
      return win?1:file.at
    }
    if(is("GetFileInformationByHandleEx",339,80,5)&&(!win||b===1)){
      if(win)assert.equal(d,24)
      const out=Buffer.alloc(win?24:144)
      out.writeBigUInt64LE(BigInt(files.get(file.name).length),win?8:mac?96:48)
      put(win?c:b,out)
      return win?1:0
    }
    if(is("SetFileInformationByHandle",201,46,77)){
      assert(file.mode!==0)
      if(win)assert.deepEqual([b,d],[6,8])
      const length=win?Number(view.getBigUint64(ptr(c),true)):b
      assert(length>=0&&length<=1048576)
      const dst=Buffer.alloc(length)
      files.get(file.name).copy(dst)
      files.set(file.name,dst)
      return win?1:0
    }
    if(is("GetFileInformationByHandleEx",344,61,217)){
      if(file.at++){lastError=18;return 0}
      if(win){assert.equal(b,10);assert.equal(c%8,0)}
      const data=Buffer.alloc(160),name=Buffer.from("文件.txt",win?"utf16le":"utf8")
      if(win)data.writeUInt32LE(name.length,60)
      else data.writeUInt16LE(data.length,16)
      name.copy(data,win?104:mac?21:19)
      put(win?c:b,data)
      return win?1:data.length
    }
    const bytes=files.get(file.name)
    if(is("WriteFile",4,64,1)){
      const n=Math.min(c,2)
      const out=Buffer.alloc(Math.max(bytes.length,file.at+n))
      bytes.copy(out)
      out.set(ram.subarray(ptr(b),ptr(b)+n),file.at)
      file.at+=n
      files.set(file.name,out)
      return count(n)
    }
    if(is("ReadFile",3,63,0)){
      const part=bytes.subarray(file.at,file.at+Math.min(c,2))
      put(b,part)
      file.at+=part.length
      return count(part.length)
    }
    throw Error("unhandled data operation "+id)
  }
  return {system,files,handles}
}
