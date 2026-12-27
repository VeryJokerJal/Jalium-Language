// Synchronous capabilities only. File adapters receive a copied UTF-8 path
// and return byte snapshots. No host callback can keep a guest memory view.
export function createSystem(memory, options = {}) {
  const {files, args, environment, signal, wait, waitInput, platform = 4,
    now = () => Date.now(), ticks = () => performance.now()} = options
  const readable = files && ["open","read","close"].every(name => typeof files[name] === "function")
  const writable = readable && typeof files.write === "function"
  const seekable = readable && typeof files.seek === "function"
  const directory = readable && typeof files.entries === "function"
  const flushable = writable && typeof files.flush === "function"
  const publishable = writable && typeof files.publish === "function"
  const inspectable = readable && typeof files.info === "function"
  const resizable = writable && typeof files.setLength === "function"
  const caps = (resizable ? 8192 : 0) | (inspectable ? 4096 : 0) |
    (publishable ? 2048 : 0) | (writable ? 128 : 0) | (seekable ? 256 : 0) | (directory ? 512 : 0) |
    (flushable ? 1024 : 0) | (readable ? 1 : 0) | (ticks ? 2 : 0) | (now ? 4 : 0) |
    (wait ? 8 : 0) | (args ? 16 : 0) | (environment ? 32 : 0) | (waitInput ? 64 : 0)
  const slots = Array.from({length:64}, (_, i) => ({tag:192+i, live:false}))
  // External blocks do not grow WebAssembly.Memory. Dropping a block
  // removes every host reference to its backing store, even on cancellation.
  // A caller embedding Wasm may set a smaller, per-instance policy.
  const {heapBytes=Infinity,heapBlocks=Infinity}=options
  const blocks=new Map()
  let free=0, next=1, serial=0, used=0, live=0, selection=0
  function heap(op,cmd,start,end) {
    const index=selection
    selection=0
    const buf=memory()
    if(start>end||end>buf.byteLength)return -8
    const len=end-start
    if(op===34||op===35){
      const item=blocks.get(index)
      if(!item||!item.data)return -3
      const data=item.data
      if(cmd>data.length||len>data.length-cmd)return -8
      const view=new Uint8Array(buf,start,len)
      if(op===34)view.set(data.subarray(cmd,cmd+len))
      else data.set(view,cmd)
      return 0
    }
    if(len!==32)return -8
    const args=new DataView(buf,start,32)
    const get=at=>args.getUint32(at,true)
    const put=(at,n)=>args.setUint32(at,n,true)
    if(op===33&&cmd===0){
      put(0,used);put(4,Math.floor(used/4294967296));put(8,live)
      return 0
    }
    const id=get(0),generation=get(4),off=get(8),n=get(12),value=get(16)
    if(op===32&&cmd===1){
      if(n>0x7fffffff||serial>=0xffffffff||live>=heapBlocks||used+n>heapBytes)return -9
      const slot=free||next
      const data=new Uint8Array(n)
      const following=free?blocks.get(free).next:0
      blocks.set(slot,{data,generation:serial+1})
      if(!free)++next
      free=following
      used+=n;live++
      put(0,slot);put(4,++serial)
      return 0
    }
    const item=blocks.get(id)
    if(!item||!item.data||item.generation!==generation)return -3
    const data=item.data, old=data.length
    if(op===32){
      if(cmd!==2)return -8
      if(n>0x7fffffff||used-old+n>heapBytes)return -9
      if(n!==old){
        const bytes=new Uint8Array(n)
        bytes.set(data.subarray(0,Math.min(n,old)))
        item.data=bytes
        used+=n-old
      }
      return 0
    }
    if(cmd===1){put(28,old);return 0}
    if(cmd===2){
      item.data=null
      item.next=free
      free=id
      used-=old
      if(!--live){blocks.clear();free=0;next=1}
      return 0
    }
    if(off>old||n>old-off)return -8
    if(cmd===3){selection=id;return 0}
    if((cmd===4||cmd===5)&&n!==1||(cmd===6||cmd===7)&&n!==4)return -8
    if(cmd===4)put(28,data[off])
    else if(cmd===5)data[off]=value
    else if(cmd===6)put(28,new DataView(data.buffer).getUint32(off,true))
    else if(cmd===7)new DataView(data.buffer).setUint32(off,value,true)
    else if(cmd===8)data.fill(value,off,off+n)
    else if(cmd===9){
      const dest=blocks.get(value),to=get(24)
      if(!dest||!dest.data||dest.generation!==get(20))return -3
      if(to>dest.data.length||n>dest.data.length-to)return -8
      dest.data.set(data.subarray(off,off+n),to)
    }else return -8
    return 0
  }
  let disposed = false
  function close(s) {
    const value = s.value
    s.live = false
    s.value = undefined
    files.close(value)
    return 0
  }
  function dispose() {
    disposed = true
    blocks.clear()
    live=used=selection=0
    for (const s of slots) if (s.live) {
      try { close(s) } catch {} // Best effort on trap, exit or cancellation.
    }
  }
  function call(a,b,c,op) {
    a >>>= 0
    b >>>= 0
    c >>>= 0
    if (op === 19) return a === 0 ? caps : a === 1 ? platform : 3
    if (disposed || (signal && signal.aborted)) { dispose(); return -6 }
    try {
      if(op>=32&&op<=35){
        try{return heap(op,a,b,c)}
        catch(error){if(error instanceof RangeError)return -9;throw error}
      }
      if (op === 20 || op === 21) {
        const clock = op === 20 ? ticks : now
        if (!clock) return -1
        const ms = clock()
        if (!Number.isFinite(ms) || !Number.isSafeInteger(Math.floor(ms)) || ms < 0) return -7
        if (op === 20) return ms & 0x7fffffff
        const sec = Math.floor(ms/1000)
        return sec < 0xffffff00 ? sec : -7
      }
      if (op === 22 || op === 25) {
        const poll = op === 22 ? wait : waitInput
        if (!poll) return -1
        if (a > 0x7fffffff) return -8
        const result = poll(a)
        if (signal && signal.aborted) { dispose(); return -6 }
        if (op === 25) return result === 0 || result === 1 ? result : -7
        return result === undefined ? 0 : -7
      }
      if (op < 16 || op > 31) return -1
      if ((op <= 18 || op >= 26) && !readable) return -1
      if (op !== 18 && op !== 27 && op !== 28 && (b > c || c > memory().byteLength)) return -8
      if (op === 23 || op === 24) {
        const values = op === 23 ? args : environment
        if (!values) return -1
        if (a >= values.length) return -4
        const bytes = new TextEncoder().encode(values[a])
        if (bytes.length > c-b) return -9
        new Uint8Array(memory(),b,c-b).set(bytes)
        return bytes.length
      }
      if (op === 30) {
        if (!publishable) return -1
        if (a<2 || a+2>c-b || c-b>2048) return -8
        const paths=new Uint8Array(memory().slice(b,c))
        if (paths[a-1] || paths[paths.length-1]) return -8
        const first=paths.subarray(0,a-1), last=paths.subarray(a,paths.length-1)
        if (first.includes(0) || last.includes(0)) return -8
        files.publish(first,last)
        return 0
      }
      if (op === 16) {
        if (a > 4) return -8
        if (a === 3 ? !directory : a !== 0 && !writable) return -1
        if (c === b || c-b > 1023) return -8
        const path = new Uint8Array(memory().slice(b,c))
        if (path.includes(0)) return -8
        const s = slots.find(s => !s.live && s.tag < 0x7fffff00)
        if (!s) return -9
        s.value = files.open(path,a)
        s.mode = a
        s.live = true
        s.tag += 256
        return s.tag
      }
      const s = slots[(a & 255)-192]
      if (!s || !s.live || s.tag !== a) return -3
      if (op === 18) return close(s)
      if ((s.mode === 3) !== (op === 29)) return -8
      if (op === 31) {
        if (c-b !== 16) return -8
        const input = new DataView(memory().slice(b,c))
        const command = input.getUint32(0,true)
        if (command === 0) {
          if (!inspectable) return -1
          const {position,length} = files.info(s.value)
          if (![position,length].every(n => Number.isSafeInteger(n) && n >= 0)) return -9
          const out = new DataView(memory(),b,16)
          for (const [offset,value] of [[0,position],[8,length]]) {
            out.setUint32(offset,value,true)
            out.setUint32(offset+4,Math.floor(value/4294967296),true)
          }
          return 0
        }
        if (command !== 1 && command !== 2) return -8
        const hi = input.getUint32(12,true)
        if (hi > 0x7fffffff) return -8
        const offset = hi*4294967296 + input.getUint32(8,true)
        if (!Number.isSafeInteger(offset)) return -9
        if (command === 1) {
          if (!s.mode) return -2
          if (!resizable) return -1
          files.setLength(s.value,offset)
        } else {
          if (!seekable) return -1
          files.seek(s.value,offset)
        }
        return 0
      }
      if (op === 27) {
        if (!seekable) return -1
        files.seek(s.value,c)
        return 0
      }
      if (op === 28) {
        if (!flushable) return -1
        if (!s.mode) return -2
        files.flush(s.value)
        return 0
      }
      const count = Math.min(c-b,65536)
      if (op === 26) {
        if (!writable) return -1
        if (!s.mode) return -2
        if (!count) return 0
        const n = files.write(s.value,new Uint8Array(memory().slice(b,b+count)))
        return Number.isInteger(n) && n > 0 && n <= count ? n : -7
      }
      if (!count) return 0
      const bytes = op === 29 ? files.entries(s.value,count) : files.read(s.value,count)
      if (!(bytes instanceof Uint8Array) || bytes.length > Math.min(c-b,65536)) return -7
      new Uint8Array(memory(),b,c-b).set(bytes)
      return bytes.length
    } catch (error) {
      if (error && error.name === "AbortError") { dispose(); return -6 }
      const n = Math.abs(error && error.errno)
      if (Number.isInteger(n) && n > 0 && n < 0x7fffff00) return n | 0x80000000
      switch (error && (error.code || error.name)) {
        case "NotAllowedError": case "SecurityError": case "EACCES": case "EPERM": return -2
        case "NotFoundError": case "ENOENT": return -10
        case "EEXIST": return -11
        case "ENOSPC": return -12
        case "EAGAIN": case "EINTR": return -5
        default: return -7
      }
    }
  }
  return {call,dispose}
}

export function runSystem(module, env = {}, options) {
  let app
  const system = createSystem(() => app.exports.memory.buffer,options)
  try {
    app = new WebAssembly.Instance(module,{env:{...env,sys:system.call}})
    return app.exports.main() >>> 0
  } finally {
    system.dispose()
  }
}
