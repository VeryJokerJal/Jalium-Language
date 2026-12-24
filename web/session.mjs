// A session stores only the last successful text in the host. All parsing,
// reuse decisions and code generation happen inside the Jalium compiler.
import { projectSource, projectDiagnostic, maxSource, targets, standardHeader, mayUseStandard } from "./compiler.mjs"
import { wasmTransport } from "./wasm-transport.mjs"

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const modes = ["full", "patch", "unchanged", "repeat"]

function sourceBytes(value) {
  const bytes = typeof value === "string" ? encoder.encode(value) : value
  if (!(bytes instanceof Uint8Array)) throw new TypeError("Expected a string or Uint8Array")
  if (bytes.length > maxSource) throw new RangeError("Source exceeds the 32 MiB session window")
  return typeof value === "string" ? bytes : Uint8Array.from(bytes)
}
const empty = new Uint8Array()

// In-process and pipe transports can consume immutable spans directly.
// A Worker needs its own transferable packet. Allocate the entire packet
// once, including the optional package, without detaching the saved source.
function transmit(transport, prefix, op, words, text, projectHeader = empty) {
  const split = typeof transport.sendParts === "function"
  const start = (split ? 0 : prefix.length) + projectHeader.length
  const header = start + 1 + words.length * 4
  const packet = new Uint8Array(header + (split ? 0 : text.length))
  const view = new DataView(packet.buffer)
  if (!split) packet.set(prefix)
  packet.set(projectHeader, start - projectHeader.length)
  packet[start] = op
  words.forEach((n, i) => view.setUint32(start + 1 + i * 4, n, true))
  if (split) return transport.sendParts([prefix, packet, text])
  packet.set(text, header)
  return transport.send(packet)
}

function joinHint(a, b, c = empty) {
  const seam = new Uint8Array(a.length + b.length + c.length)
  seam.set(a)
  seam.set(b, a.length)
  seam.set(c, a.length + b.length)
  return mayUseStandard(seam)
}

// The longest spelling tested by mayUseStandard has 32 bytes. Inspect
// the actual edit and each join without ever copying a large insertion.
function editedHint(source, next, offset, remove, insert) {
  const start = Math.max(0, offset - 31)
  if (source !== next) return mayUseStandard(next.subarray(start, offset + insert.length + 31))
  const left = source.subarray(start, offset)
  const right = source.subarray(offset + remove, offset + remove + 31)
  if (insert.length < 32) return joinHint(left, insert, right)
  return mayUseStandard(insert) || joinHint(left, insert.subarray(0, 31)) ||
         joinHint(insert.subarray(-31), right)
}
function decode(output) {
  if (output.length < 14 || output[0] !== 64) {
    const message = decoder.decode(output).trim()
    if (message.startsWith("Jalium line ")) throw new SyntaxError(message)
    throw new Error(message || "Missing compiler response")
  }
  const view = new DataView(output.buffer, output.byteOffset, 14)
  const functions = view.getUint32(5, true)
  const reused = view.getUint32(9, true)
  const backend = modes[output[13]]
  if (output.length !== 14 + view.getUint32(1, true) || reused > functions || !backend) {
    throw new Error("Invalid compiler response")
  }
  return { bytes: output.subarray(14), functions, reused, backend }
}

function checkAbort(signal) {
  if (signal === undefined) return
  if (typeof signal?.aborted !== "boolean" || typeof signal.addEventListener !== "function" ||
      typeof signal.removeEventListener !== "function") throw new TypeError("Expected an AbortSignal")
  if (signal.aborted) throw signal.reason ?? new DOMException("Compilation aborted", "AbortError")
}

// The transports are single-owner. Queue edits in submission order even
// when a caller submits the next patch before the previous one resolves.
export function createSession(target, transport, {stdlib} = {}) {
  // Pair the same immutable package with every parse, including recovery.
  // Repeat requests need only the last committed image.
  const prefix = standardHeader(stdlib)
  let usesStandard = false
  if (!Object.hasOwn(targets, target)) throw new RangeError("Unknown target")
  const tag = targets[target].charCodeAt(0)
  let source = null, project = null, valid = false, closed = false
  let pending = Promise.resolve()
  function enqueue(action, signal) {
    if (closed) return Promise.reject(new Error("Session closed"))
    let abort
    const queued = signal && new Promise((_, reject) => {
      abort = () => reject(signal.reason ?? new DOMException("Compilation aborted", "AbortError"))
      signal.addEventListener("abort", abort, {once:true})
    })
    const result = pending.then(() => {
      if (signal) {
        signal.removeEventListener("abort", abort)
        checkAbort(signal)
      }
      return action()
    })
    // A cancelled queued edit must not execute or strand later edits.
    pending = result.catch(() => {})
    return queued ? Promise.race([queued, result]) : result
  }
  async function send(op, words, text, signal, use = usesStandard, files = project) {
    const stop = () => transport.cancel?.()
    signal?.addEventListener("abort", stop, {once:true})
    try {
      const std = use && op !== 61 ? prefix : empty
      const output = await transmit(transport, std, op, words, text, op === tag ? files?.header : empty)
      checkAbort(signal)
      const result = decode(output)
      valid = true
      usesStandard = use
      return result
    } catch (error) {
      // The compiler may have committed the edit before cancellation.
      // Only the last response accepted by the caller advances the source.
      valid = false
      await transport.reset()
      checkAbort(signal)
      if (error instanceof SyntaxError) error.message = projectDiagnostic(error.message, files)
      throw error
    } finally {
      signal?.removeEventListener("abort", stop)
    }
  }
  const full = (bytes, signal, use, files) => send(tag, [bytes.length], bytes, signal, use, files)
  function requireSource() {
    if (!source) throw new Error("Compile a source before editing")
  }
  async function edit(path, offset, remove, replacement, {signal} = {}) {
    checkAbort(signal)
    const insert = sourceBytes(replacement)
    return enqueue(async () => {
      requireSource()
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(remove) ||
          offset < 0 || remove < 0) throw new RangeError("Edit outside source")
      let index
      if (path !== null) {
        index = project?.byPath.get(path)
        if (index === undefined) throw new RangeError("Unknown project file")
        offset += project.files[index].start
      }
      if (offset > source.length || remove > source.length - offset) {
        throw new RangeError("Edit outside source")
      }
      if (project) {
        const {files} = project
        if (index === undefined) {
          let lo = 0, hi = files.length
          while (lo + 1 < hi) {
            const mid = (lo + hi) >>> 1
            if (files[mid].start <= offset) lo = mid
            else hi = mid
          }
          index = lo
        }
        const file = files[index]
        if (offset + remove > file.start + file.length) throw new RangeError("Edit outside project file")
        if (files.length > 1 && insert.includes(30)) throw new RangeError("Invalid project separator in edit")
      }
      const length = source.length - remove + insert.length
      if (length > maxSource) throw new RangeError("Edit exceeds the 32 MiB session window")
      let next = source
      if (length !== source.length || !valid) {
        next = new Uint8Array(length)
        next.set(source.subarray(0, offset))
        next.set(insert, offset)
        next.set(source.subarray(offset + remove), offset + insert.length)
      }
      const use = usesStandard || editedHint(source, next, offset, remove, insert)
      const result = valid
        ? await send(43, [offset, remove, insert.length], insert, signal, use)
        : await full(next, signal, use)
      if (project && insert.length !== remove) {
        const delta = insert.length - remove
        project.files[index].length += delta
        for (let i = index + 1; i < project.files.length; i++) project.files[i].start += delta
      }
      if (next === source) next.set(insert, offset)
      source = next
      return result
    }, signal)
  }
  return {
    async compile(text, {signal} = {}) {
      checkAbort(signal)
      const packed = Array.isArray(text) ? projectSource(text) : null
      const next = packed ? packed.bytes : sourceBytes(text)
      const files = packed && {header:packed.header, files:packed.files, byPath:packed.byPath}
      return enqueue(async () => {
        const result = await full(next, signal, mayUseStandard(next), files)
        source = next
        project = files
        return result
      }, signal)
    },
    edit(offset, remove, replacement, options) {
      return edit(null, offset, remove, replacement, options)
    },
    async editFile(path, offset, remove, replacement, options) {
      if (path === null) throw new RangeError("Unknown project file")
      return edit(path, offset, remove, replacement, options)
    },
    async repeat({signal} = {}) {
      checkAbort(signal)
      return enqueue(() => {
        requireSource()
        return valid ? send(61, [], empty, signal) : full(source, signal)
      }, signal)
    },
    restart() {
      return enqueue(async () => {
        requireSource()
        valid = false
        await transport.reset()
        return full(source)
      })
    },
    close() {
      if (!closed) {
        closed = true
        pending = pending.then(() => {
          source = project = null
          return transport.reset()
        })
      }
      return pending
    }
  }
}

export async function openSession(machine, target = "wasm32", options) {
  const module = machine instanceof WebAssembly.Module ? machine : await WebAssembly.compile(machine)
  return createSession(target, wasmTransport(module), options)
}

// A separate Web Worker keeps the browser responsive and can be stopped
// during synchronous Wasm execution. Node workers share the same protocol.
export async function openWorkerSession(machine, target = "wasm32", packageOptions) {
  const module = machine instanceof WebAssembly.Module ? machine : await WebAssembly.compile(machine)
  if (!globalThis.Worker && !globalThis.process?.versions?.node) throw new Error("Web Workers unavailable")
  const WorkerClass = globalThis.Worker ?? (await import("node:worker_threads")).Worker
  // The host may have been launched with --input-type for stdin or eval.
  const options = globalThis.Worker ? {type:"module"} : {execArgv:[]}
  let worker, request
  function start() {
    const owner = new WorkerClass(new URL("./session-worker.mjs", import.meta.url), options)
    worker = owner
    function finish(data, error) {
      if (worker !== owner || !request) return
      const current = request
      request = null
      if (error) current.reject(error)
      else current.resolve(data)
    }
    const fail = e => finish(null, e.error ?? new Error(e.message ?? "Compiler worker failed"))
    if (typeof owner.addEventListener === "function") {
      owner.addEventListener("message", e => finish(e.data))
      owner.addEventListener("error", fail)
      owner.addEventListener("messageerror", fail)
    } else {
      owner.on("message", data => finish(data))
      owner.on("messageerror", fail)
      owner.on("error", fail)
      owner.on("exit", code => fail(new Error("Compiler worker stopped " + code)))
    }
  }
  return createSession(target, {
    send(packet) {
      const initialize = !worker
      if (initialize) start()
      return new Promise((resolve, reject) => {
        request = {resolve, reject}
        worker.postMessage({module: initialize ? module : undefined, packet}, [packet.buffer])
      })
    },
    cancel() {
      request?.reject(new DOMException("Compilation aborted", "AbortError"))
    },
    async reset() {
      const owner = worker
      worker = request = null
      await owner?.terminate()
    }
  }, packageOptions)
}
