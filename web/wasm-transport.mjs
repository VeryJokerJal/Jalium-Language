// The compiler keeps the same scalar env.read / env.write ABI as a
// standalone Jalium program. Link those calls to a second Wasm instance
// that copies a block at a time across the JS boundary. Its only page has
// 32 KiB for input followed by 32 KiB for output. No shared memory.
const block = 32768
let streamModule
function streamCode() {
  if (streamModule) return streamModule
  // Fixed Wasm module. All body, section and name lengths fit one byte.
  const span = values => [values.length, ...values]
  const name = text => span([...text].map(c => c.charCodeAt(0)))
  const half = [128,128,2] // LEB128 32768
  const word = [127,1,65,0,11] // mutable i32 initialized to zero
  // Three globals hold the input cursor, input end and output count.
  const read = span([0,
    35,0,35,1,70,4,64,            // if cursor == end
      65,0,36,0,16,0,36,1,        //   cursor = 0, end = fill()
      35,1,69,4,64,65,128,2,15,11,//   if !end return EOF (256)
    11,
    35,0,45,0,0,                  // input[cursor]
    35,0,65,1,106,36,0,11])       // cursor++
  const write = span([0,
    35,2,32,0,58,0,...half,        // output[used] = byte
    35,2,65,1,106,36,2,            // used++
    35,2,65,...half,70,4,64,       // if used == 32768
      16,1,65,0,36,2,              //   drain(), used = 0
    11,11])
  const finish = span([0,35,2,     // return used and clear all cursors
    65,0,36,0,65,0,36,1,65,0,36,2,11])
  streamModule = new WebAssembly.Module(Uint8Array.of(
    0,97,115,109,1,0,0,0,
    1,...span([3,96,0,1,127,96,0,0,96,1,127,0]),
    2,...span([2,...name("io"),...name("fill"),0,0,...name("io"),...name("drain"),0,1]),
    3,...span([3,0,2,0]),
    5,...span([1,1,1,1]),
    6,...span([3,...word,...word,...word]),
    7,...span([4,...name("read"),0,2,...name("write"),0,3,
                ...name("finish"),0,4,...name("memory"),2,0]),
    10,...span([3,...read,...write,...finish])))
  return streamModule
}

// A session reuses its compiler. One-shot builds reuse only the stream
// and always start from a fresh zeroed compiler arena.
export function wasmRunner(module, session = false) {
  let instance, input, part, cursor, output, length
  function fill() {
    let used = 0
    while (part < input.length && used < block) {
      const chunk = input[part]
      const end = Math.min(chunk.length, cursor + block - used)
      page.set(chunk.subarray(cursor, end), used)
      used += end - cursor
      cursor = end
      if (end === chunk.length) {
        part++
        cursor = 0
      }
    }
    return used
  }
  // Session headers give the exact image size. Bound this allocation
  // even for a malformed reply. Only unframed output needs to grow.
  function drain(n = block) {
    if (!output) {
      let size = n
      if (session && n === block && page[block] === 64) {
        const total = 14 + new DataView(page.buffer).getUint32(block + 1, true)
        if (total >= n && total <= 32 * 1024 * 1024) size = total
      }
      output = new Uint8Array(size)
    }
    if (length + n > output.length) {
      const larger = new Uint8Array(Math.max(output.length * 2, length + n))
      larger.set(output)
      output = larger
    }
    output.set(page.subarray(block, block + n), length)
    length += n
  }
  const stream = new WebAssembly.Instance(streamCode(), {io:{fill, drain}}).exports
  const page = new Uint8Array(stream.memory.buffer)
  const env = {read:stream.read, write:stream.write}
  return {
    run(parts) {
      input = parts
      part = cursor = length = 0
      try {
        const app = instance ?? new WebAssembly.Instance(module, {env})
        if (session) instance = app
        const status = app.exports.main()
        drain(stream.finish())
        const bytes = output.length === length ? output : output.slice(0, length)
        return {status, bytes}
      } catch (error) {
        stream.finish()
        instance = null
        throw error
      } finally {
        input = output = null
      }
    },
    reset() { instance = null }
  }
}

export function wasmTransport(module) {
  const engine = wasmRunner(module, true)
  const prefix = Uint8Array.of(64)
  function sendParts(parts) {
    const {status, bytes} = engine.run([prefix, ...parts])
    if (status && !bytes.length) throw new Error("Compiler exited " + status)
    return bytes
  }
  return {
    sendParts,
    send: packet => sendParts([packet]),
    reset: engine.reset
  }
}
