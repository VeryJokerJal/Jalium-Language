import {runSystem} from "./system.mjs"

// Synchronous byte streams for the scalar env.read / env.write Wasm ABI.
// The host supplies readInto(bytes) and writeFrom(bytes), each returning a
// transfer count. An absent input port is different from a stream at EOF.
export class ConsoleError extends Error {
  constructor(status, message, cause) {
    super(message, {cause})
    this.status = status
  }
}

function transfer(fn, bytes, reading) {
  if (!fn) throw new ConsoleError(74, reading ? "No console input" : "No console output")
  for (;;) {
    let n
    try {
      n = fn(bytes)
    } catch (error) {
      if (error?.code === "EINTR") continue
      throw new ConsoleError(73, "Console transfer failed", error)
    }
    if (!Number.isInteger(n) || n < 0 || n > bytes.length || (!reading && n === 0))
      throw new ConsoleError(73, "Invalid console transfer count")
    return n
  }
}

export function createConsole({readInto,writeFrom,bufferSize=8192}={}) {
  if (!Number.isSafeInteger(bufferSize) || bufferSize<1) throw new RangeError("Invalid console buffer size")
  const input=new Uint8Array(bufferSize), output=new Uint8Array(bufferSize)
  let at=0, end=0, used=0
  function flush() {
    // Do not replay an already written prefix if an exception unwinds
    // through the caller's final flush.
    const n=used
    used=0
    let i=0
    while (i<n) i+=transfer(writeFrom,output.subarray(i,n),false)
  }
  const env={
    read() {
      if (at===end) {
        flush()
        end=transfer(readInto,input,true)
        at=0
        if (!end) return 256
      }
      return input[at++]
    },
    write(value) {
      output[used++]=value
      if (used===bufferSize || (value&255)===10) flush()
    }
  }
  return {env,flush}
}

export function runConsole(module,options) {
  const {env,flush}=createConsole(options)
  try {
    try {
      if (WebAssembly.Module.imports(module).some(i=>i.module==="env" && i.name==="sys"))
        return runSystem(module,env,options?.system)
      return new WebAssembly.Instance(module,{env}).exports.main()>>>0
    } finally {
      flush()
    }
  } catch (error) {
    if (error instanceof ConsoleError) return error.status
    throw error
  }
}
