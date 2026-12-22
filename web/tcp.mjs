// TCP import for Jalium Wasm. No connection is opened during compilation.
// A socket supplies a Direct Sockets style opened promise. One pending
// read, one pending write and a single waiter bound the host's work.
const error = -1, again = -2
const ignore = () => {}

function direct(ip, port) {
  if (typeof globalThis.TCPServerSocket !== "function") {
    throw new Error("This environment has no TCPServerSocket")
  }
  return new globalThis.TCPServerSocket(ip, port ? {localPort:port} : {})
}

function dial(ip, port) {
  return new globalThis.TCPSocket(ip, port, {allowHalfOpen:true})
}

export async function runTcp(program, env, {listen = direct, connect = dial, signal, system} = {}) {
  if (!WebAssembly.Suspending || !WebAssembly.promising) {
    throw new Error("Jalium Wasm TCP needs WebAssembly promise integration")
  }
  const open = new Map(), tags = new Uint32Array(129)
  const closing = new Set()
  let app, wake, count = 0

  function check() {
    if (signal?.aborted) throw signal.reason
  }
  function pull(s) {
    s.first = 0
    s.item = null
    s.reader.read().then(({done, value}) => {
      if (done) s.eof = true
      else if (s.dead) {
        if (!s.writer) value.close().catch(ignore)
      } else {
        if (!s.writer) value.closed?.catch(ignore)
        s.item = value
      }
    }).catch(() => { s.failed = true }).finally(() => wake?.())
  }
  function close(s) {
    s.dead = true
    if (!s.reader) {
      s.socket.close().catch(ignore)
      return
    }
    if (!s.writer && s.item) s.item.close().catch(ignore)
    const job = (async () => {
      if (s.writer && !s.ended) {
        if (signal?.aborted) await s.writer.abort().catch(ignore)
        else await s.writer.close().catch(ignore)
      }
      await s.reader.cancel().catch(ignore)
    })()
    closing.add(job)
    job.finally(() => closing.delete(job))
  }
  function reserve(socket) {
    socket.closed?.catch(ignore)
    for (let i = 1; i <= 128; ++i) {
      if (open.has(tags[i]) || tags[i] >= 0xffffff00) continue
      const tag = tags[i] = ((tags[i] + 256) | i) >>> 0
      open.set(tag, {socket})
      return tag
    }
    try { socket.opened.catch?.(ignore) } catch {}
    socket.close().catch(ignore)
    return error
  }
  async function attach(s) {
    const {localPort, readable, writable} = await s.socket.opened
    if (s.dead) return
    Object.assign(s, {port:localPort, reader:readable.getReader(), writer:writable?.getWriter()})
    pull(s)
  }
  async function keep(socket) {
    const tag = reserve(socket)
    if (tag === error) return tag
    const s = open.get(tag)
    try { await attach(s); return tag }
    catch { open.delete(tag); close(s); return error }
  }
  function poll(s, kind, ms) {
    if ((kind !== 1 && kind !== 2) || ms > 0x7fffffff) return error
    const ready = () => s.failed || (kind === 1 ? s.item || s.eof : s.writer && !s.busy)
    if (ready()) return 1
    if (!ms) return 0
    return new Promise(resolve => {
      const timer = setTimeout(() => finish(0), ms)
      function finish(value) {
        clearTimeout(timer)
        wake = null
        resolve(value)
      }
      wake = () => { if (signal?.aborted || ready()) finish(1) }
    })
  }
  let host
  async function request(a, b, c, op) {
    // The mixed host must let socket events run during a timer wait.
    if (op === 22 && host && system?.waitAsync && (a >>> 0) <= 0x7fffffff) {
      check()
      await system.waitAsync(a >>> 0, signal)
      check()
      return 0
    }
    if (op >= 16) return host ? host.call(a,b,c,op) : -1
    // A busy Wasm loop can otherwise monopolize the event loop with
    // already-resolved promises even while the next packet is available.
    if (++count % 512 === 0) await new Promise(done => setTimeout(done, 0))
    check()
    a >>>= 0
    b >>>= 0
    c >>>= 0
    if (op === 1 || op === 8) {
      if (b > 65535) return error
      const ip = [a >>> 24, a >>> 16 & 255, a >>> 8 & 255, a & 255].join(".")
      if (op === 8) {
        if (connect === dial && !globalThis.TCPSocket) return -3
        try {
          const tag = reserve(connect(ip,b))
          if (tag === error) return tag
          const s = open.get(tag)
          attach(s).catch(() => { s.failed = true }).finally(() => wake?.())
          return tag
        } catch { return error }
      }
      if (listen === direct && !globalThis.TCPServerSocket) return -3
      try { return await keep(listen(ip, b)) } catch { return error }
    }
    const s = open.get(a)
    if (!s) return error
    if (op === 9) return s.failed ? error : s.writer ? 0 : again
    if (op === 10) {
      if (!s.writer || s.failed || s.ended) return error
      if (s.busy) return again
      s.ended = true
      try { await s.writer.close(); return 0 } catch { return error }
    }
    if (op === 2) return s.port ?? error
    if (op === 3) {
      if (s.writer || s.failed || s.eof) return error
      if (!s.item) return again
      const client = s.item
      pull(s)
      try { return await keep(client) } catch { return error }
    }
    if (op === 4) {
      open.delete(a)
      close(s)
      return 0
    }
    if (op === 5) {
      const ret = await poll(s, b, c)
      check()
      return ret
    }
    if (!s.writer || c < b) return error
    if (b === c) return 0
    const buf = app.exports.memory.buffer
    if (c > buf.byteLength) return error
    if (s.failed) return error
    if (op === 6) {
      if (!s.item) return s.eof ? 0 : again
      const n = Math.min(c - b, s.item.length - s.first)
      new Uint8Array(buf, b, n).set(s.item.subarray(s.first, s.first + n))
      s.first += n
      if (s.first === s.item.length) pull(s)
      return n || again
    }
    if (op !== 7 || s.ended) return error
    if (s.busy) return again
    const n = Math.min(c - b, 65536)
    s.busy = true
    // Release the Jalium borrow before the asynchronous writer can run.
    s.writer.write(new Uint8Array(buf.slice(b, b + n))).catch(() => {
      s.failed = true
    }).finally(() => { s.busy = false; wake?.() })
    return n
  }
  const onAbort = () => wake?.()
  check()
  signal?.addEventListener("abort", onAbort, {once:true})
  try {
    const module = program instanceof WebAssembly.Module ? program : new WebAssembly.Module(program)
    const mixed = WebAssembly.Module.imports(module).some(i => i.name === "mix")
    if (mixed) {
      const {createSystem} = await import("./system.mjs")
      host = createSystem(() => app.exports.memory.buffer,{...system,signal})
    }
    app = new WebAssembly.Instance(module, {env:{...env, [mixed?"mix":"tcp"]:new WebAssembly.Suspending(request)}})
    return (await WebAssembly.promising(app.exports.main)()) >>> 0
  } finally {
    host?.dispose()
    signal?.removeEventListener("abort", onAbort)
    for (const s of open.values()) close(s)
    await Promise.all(closing)
  }
}
