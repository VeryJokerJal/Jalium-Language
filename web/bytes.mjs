// Whole-input host for Jalium programs that use the synchronous byte ABI.
// The compiler only exports jalBatch for total, independent byte maps.
// All other programs get a fresh instance and the ordinary main entry.
import {wasmRunner} from "./wasm-transport.mjs"

const block = 4096, inputBase = 8192, outputBase = 16384

function check(input, output) {
  if (!(input instanceof Uint8Array) || (output !== undefined && !(output instanceof Uint8Array)))
    throw new TypeError("Expected input and optional output byte arrays")
}

function copied(status, bytes, output) {
  if (output === undefined) return {status, bytes}
  if (bytes.length > output.length) throw new RangeError("Output buffer is too small")
  output.set(bytes)
  return {status, bytes:output.subarray(0,bytes.length)}
}

export function openByteProgram(module) {
  if (!WebAssembly.Module.exports(module).some(e => e.name === "jalBatch" && e.kind === "function")) {
    const host = wasmRunner(module)
    return {batched:false, run(input, output) {
      check(input, output)
      const {status,bytes} = host.run([input])
      return copied(status,bytes,output)
    }}
  }

  // Scalar imports stay available to main. No batch may call them.
  function unexpected() { throw new Error("Unexpected scalar I/O in a byte batch") }
  const {jalBatch,memory} = new WebAssembly.Instance(module,
    {env:{read:unexpected, write:unexpected}}).exports
  const page = new Uint8Array(memory.buffer)
  // The memory is fixed. Only the view is reused, and every run copies
  // fresh output into caller-owned storage before the next batch.
  let response
  function run(input, output) {
    check(input,output)
    // The first block is already copied before any output write. Protect
    // later input when storage can overlap. Distinct SharedArrayBuffer
    // wrappers can name the same bytes after a structured clone.
    if (input.length > block && output &&
        (input.buffer === output.buffer ||
          !(input.buffer instanceof ArrayBuffer || output.buffer instanceof ArrayBuffer)) &&
        input.byteOffset + input.length > output.byteOffset &&
        output.byteOffset + output.length > input.byteOffset + block)
      input = new Uint8Array(input)
    let size = 0, result = output
    for (let at=0; at<input.length; at+=block) {
      const chunk = input.length <= block ? input : input.subarray(at,at+block)
      page.set(chunk,inputBase)
      const n = jalBatch(chunk.length)
      if (n < chunk.length || n > 11*chunk.length)
        throw new Error("Invalid byte batch result")
      if (!result || result.length < size+n) {
        if (output) throw new RangeError("Output buffer is too small")
        // Use the first response to estimate storage for long streams.
        const capacity = Math.max(size+n, size ? 2*size : Math.ceil(input.length*n/chunk.length))
        const larger = new Uint8Array(capacity)
        if (result) larger.set(result.subarray(0,size))
        result = larger
      }
      if (response?.length !== n) response = page.subarray(outputBase,outputBase+n)
      result.set(response,size)
      size += n
    }
    return {status:0, bytes:!result ? new Uint8Array() : result.length===size ? result : result.subarray(0,size)}
  }
  return {batched:true,run}
}
