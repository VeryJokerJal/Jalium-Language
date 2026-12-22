// The instruction and byte-for-byte checks have synchronous assertions.
// Keep asynchronous child I/O on one worker while a comparison is pending.
import { MessageChannel, Worker, isMainThread, receiveMessageOnPort, workerData } from "node:worker_threads"
import { runImage } from "../tools/pipe.mjs"

let channel, ready
if (!isMainThread) {
  const {port, flag} = workerData
  port.on("message", async args => {
    try {
      port.postMessage({result:await runImage(...args)})
    } catch (error) {
      port.postMessage({error})
    }
    Atomics.store(flag, 0, 1)
    Atomics.notify(flag, 0)
  })
}

export function runChild(path, args, input) {
  if (!channel) {
    const {port1, port2} = new MessageChannel()
    ready = new Int32Array(new SharedArrayBuffer(4))
    channel = port1
    new Worker(new URL(import.meta.url), {
      workerData:{port:port2, flag:ready}, transferList:[port2], execArgv:[]
    }).unref()
    channel.unref()
  }
  const timeout = 45000
  Atomics.store(ready, 0, 0)
  channel.postMessage([path, args, input, {timeout, maxBuffer:16 * 1024 * 1024}])
  if (Atomics.wait(ready, 0, 0, timeout + 5000) === "timed-out") {
    throw new Error("Child I/O worker did not respond for " + path)
  }
  const {result, error} = receiveMessageOnPort(channel).message
  if (error) throw error
  return {status:result.status, stdout:Buffer.from(result.stdout), stderr:Buffer.from(result.stderr)}
}
