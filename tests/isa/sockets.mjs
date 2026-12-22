// Deterministic socket model at the system ABI boundary. Each accepted
// client owns a sequence of receive chunks. A null chunk is a transient
// failure. Windows intentionally returns handles too wide for u32.
import {strict as assert} from "node:assert"

const operations = ["socket", "fcntl", "bind", "listen", "getsockname", "accept",
  "close", "poll", "recv", "send", "connect", "getsockopt", "shutdown"]
const calls = {
  macos:[97, 92, 104, 106, 32, 30, 6, 230, 29, 133, 98, 118, 134],
  "linux-arm64":[198, 25, 200, 201, 204, 202, 57, 73, 207, 206, 203, 209, 210],
  "linux-x64":[41, 72, 49, 50, 51, 43, 3, 7, 45, 44, 42, 55, 48]
}
const names = {ioctlsocket:"fcntl", closesocket:"close", WSAPoll:"poll"}

export function socketModel({clients=[], short=2, fail, port=47564, address=0x7f000001,
                             haltWhenDrained=false, blockedWrites=0} = {}) {
  const active = new Map(), history = [], waits = [], sent = []
  let serial=0, ready=false, last=0, failure=fail, startup=0
  const queue=clients.map(chunks=>chunks.map(c=>c===null?c:Buffer.from(c)))
  function net(m, code, [a,b,c,d,e,f]) {
    const {view,base,os,cpu,ram,load64,written}=m
    const win=os==="windows", mac=os==="macos", arm=cpu==="arm64"
    const op=win?(names[code]??code):operations[calls[mac?"macos":os+"-"+cpu].indexOf(code)]
    assert(op,"unrecognized system call "+code)
    history.push(op)
    function allocate(peer) {
      const id=(win?0x100000000:0)+serial++
      active.set(id,peer)
      return id
    }
    function errno(unix,windows) {
      last=windows
      return win?-1:-unix
    }
    function again() { return errno(mac?35:11,10035) }
    if(op==="WSAStartup") {
      assert.equal(a,0x202)
      assert(++startup===1)
      written(b-base,408)
      ram.fill(0x57,b-base,b-base+408)
      return 0
    }
    if(op==="WSAGetLastError")return last
    if(win)assert.equal(startup,1)
    if(op===failure) {
      failure=undefined
      return errno(22,10022)
    }
    if(op==="socket") {
      assert.deepEqual([a,b,c],[2,1,0])
      return allocate({listener:true})
    }
    if(op==="poll") {
      const fd=win?load64(a-base):view.getUint32(a-base,true)
      const peer=active.get(fd)
      assert(peer?.configured)
      assert.equal(b,1)
      const offset=a-base+(win?8:4), mode=view.getUint16(offset,true)
      assert.equal(view.getUint16(offset+2,true),0)
      assert([win?0x300:1,win?16:4].includes(mode))
      const write=mode===(win?16:4)
      let timeout=c
      if(arm&&os==="linux") {
        assert.equal(d,0)
        assert.equal(e,0)
        const ns=load64(c-base+8)
        assert(ns>=0 && ns<1e9 && ns%1e6===0)
        timeout=load64(c-base)*1000+ns/1e6
      }
      assert(timeout>=0&&timeout<=0x7fffffff)
      waits.push(timeout)
      if(haltWhenDrained && sent.length && active.size===1 && !queue.length)return errno(22,10022)
      if(peer.listener && !queue.length && !write)return 0
      written(offset+2,2)
      view.setUint16(offset+2,mode,true)
      return 1
    }
    const s=active.get(a)
    assert(s,op+" used a stale or narrow descriptor "+a)
    if(op==="close") {
      active.delete(a)
      return 0
    }
    if(op==="bind") {
      assert(s.listener)
      assert.equal(c,16)
      const p=b-base
      assert.equal(view.getUint16(p,true),mac?0x210:2)
      assert.equal(view.getUint32(p+4,false),address)
      assert.equal(load64(p+8),0)
      const selected=view.getUint16(p+2,false)
      s.port=selected||port
      for(const other of active.values()) {
        if(other!==s&&other.listener&&other.port===s.port&&selected)return errno(48,10048)
      }
      return 0
    }
    if(op==="listen") {
      assert(s.port && b>0)
      ready=true
      return 0
    }
    if(op==="fcntl") {
      if(win) {
        assert.equal(b,0x8004667e)
        assert.equal(view.getUint32(c-base,true),1)
      } else assert.deepEqual([b,c],[4,mac?4:2048])
      s.configured=true
      return 0
    }
    assert(s.configured)
    if(op==="connect") {
      assert.equal(c,16)
      assert.equal(view.getUint16(b-base,true),mac?0x210:2)
      assert.equal(view.getUint16(b-base+2,false),port)
      assert.equal(view.getUint32(b-base+4,false),address)
      assert.equal(load64(b-base+8),0)
      s.listener=false
      s.input=queue.shift()
      s.replies=[]
      sent.push(s.replies)
      return errno(mac?36:115,10035)
    }
    if(op==="getsockopt") {
      assert.equal(b,mac||win?65535:1)
      assert.equal(c,mac||win?0x1007:4)
      assert.equal(view.getUint32(e-base,true),4)
      written(d-base,4)
      view.setUint32(d-base,0,true)
      return 0
    }
    if(op==="shutdown") {
      assert.equal(b,1)
      s.ended=true
      return 0
    }
    if(op==="getsockname") {
      assert.equal(view.getUint32(c-base,true),16)
      written(b-base,16)
      view.setUint16(b-base+2,s.port,false)
      return 0
    }
    if(op==="accept") {
      assert(ready && s.listener && b===0 && c===0)
      if(!queue.length)return again()
      const replies=[]
      sent.push(replies)
      return allocate({port:s.port,input:queue.shift(),replies})
    }
    assert(!s.listener)
    assert(c>0 && c<=ram.length && b>=base && b+c<=base+ram.length)
    if(!win)assert.equal(e+f,0)
    if(op==="recv") {
      assert.equal(d,0)
      if(!s.input.length)return 0
      const part=s.input[0]
      if(part===null) {s.input.shift();return again()}
      const length=Math.min(part.length,c,short)
      written(b-base,length)
      ram.set(part.subarray(0,length),b-base)
      if(length===part.length)s.input.shift()
      else s.input[0]=part.subarray(length)
      return length
    }
    assert.equal(op,"send")
    assert(!s.ended)
    assert.equal(d,win?0:mac?0x80000:0x4000)
    if(blockedWrites>0) {blockedWrites--;return again()}
    const length=Math.min(short,c)
    s.replies.push(...ram.subarray(b-base,b-base+length))
    return length
  }
  return {net, history, waits, sent, active}
}
