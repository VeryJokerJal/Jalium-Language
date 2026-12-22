import { wasmTransport } from "./wasm-transport.mjs"

let engine
function response({module, packet}) {
  if (module) engine = wasmTransport(module)
  return engine.send(packet)
}
if (typeof globalThis.postMessage === "function") {
  globalThis.onmessage = event => {
    const bytes = response(event.data)
    globalThis.postMessage(bytes, [bytes.buffer])
  }
} else {
  const { parentPort } = await import("node:worker_threads")
  parentPort.on("message", data => {
    const bytes = response(data)
    parentPort.postMessage(bytes, [bytes.buffer])
  })
}
