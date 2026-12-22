// Node's own TCP listener for ./jal run. The Wasm program owns protocol,
// ledger, framing, fairness, retries, address selection and all decisions.
import {createConnection, createServer} from "node:net"
import {Readable} from "node:stream"

// Duplex.toWeb().writable.close() can wait for the readable side too.
// Resolve at the local FIN so the peer can reply after observing EOF.
function sidesOf(socket) {
  const done = (resolve,reject) => error => error ? reject(error) : resolve()
  return {
    readable:Readable.toWeb(socket),
    writable:new WritableStream({
      write(chunk) { return new Promise((ok,fail) => socket.write(chunk,done(ok,fail))) },
      close() { return new Promise((ok,fail) => socket.end(done(ok,fail))) },
      abort() { socket.destroy() }
    })
  }
}

export function nodeConnector(host, port) {
  const socket = createConnection({host, port, allowHalfOpen:true})
  const opened = new Promise((resolve, reject) => {
    socket.on("error", reject)
    socket.once("connect", () => {
      socket.setNoDelay(true)
      resolve({localPort:socket.localPort, ...sidesOf(socket)})
    })
  })
  return {opened, async close() { socket.destroy() }}
}

export function nodeListener(host, port) {
  const waiting = new Set()
  let stream, ready = false
  const server = createServer({allowHalfOpen:true, pauseOnConnect:true}, socket => {
    socket.on("error", () => socket.destroy())
    if (stream.desiredSize <= 0) return socket.destroy()
    waiting.add(socket)
    socket.once("close", () => waiting.delete(socket))
    stream.enqueue({
      get opened() {
        waiting.delete(socket)
        if (socket.destroyed) throw new Error("Socket already closed")
        socket.setNoDelay(true)
        const sides = sidesOf(socket)
        return {localPort:socket.localPort, ...sides}
      },
      async close() { socket.destroy() }
    })
  })
  const readable = new ReadableStream({
    start(controller) { stream = controller },
    cancel() {
      server.close()
      for (const socket of waiting) socket.destroy()
    }
  }, {highWaterMark:128})
  const opened = new Promise((resolve, reject) => {
    server.on("error", err => {
      if (ready) stream.error(err)
      else reject(err)
    })
    server.listen({host, port, backlog:128, exclusive:true}, () => {
      ready = true
      resolve({localPort:server.address().port, readable})
    })
  })
  return {opened, async close() { if (server.listening) server.close() }}
}
