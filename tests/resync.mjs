import { strict as assert } from "node:assert"
import { existsSync, readFileSync } from "node:fs"

function frame(id, size) {
  const data = Array.from({ length: size }, (_, i) => (i * 57 + 11) & 255)
  const sum = data.reduce((a, b) => a + b, id + size) & 255
  return [165, size, id, ...data, sum]
}

// This reference sees the whole stream. The implementation has 512 bytes
// and must make progress even when an incomplete frame hides a valid one.
function sequences(stream) {
  const accepted = []
  for (let i = 0; i + 4 <= stream.length; ++i) {
    if (stream[i] !== 165) continue
    const size = stream[i + 1]
    if (size > 240 || i + size + 4 > stream.length) continue
    let sum = 0
    for (let j = i + 1; j < i + 3 + size; ++j) sum += stream[j]
    if ((sum & 255) !== stream[i + 3 + size]) continue
    accepted.push(stream[i + 2])
    i += size + 3
  }
  return Buffer.from(accepted.map(n => n + "\n").join(""))
}

export function verifyResync({ source, all, format, build, compile, execute, run, host }) {
  const text = source("resync")
  const native = existsSync("bin/resync")
  let wasm
  for (const target of all) {
    const image = build(text, target)
    format(target, image)
    assert.deepEqual(image, Buffer.from(compile(text, target)))
    if (target === host && native) assert.deepEqual(build(text,target,{release:true}), readFileSync("bin/resync"))
    if (target === "wasm32") wasm = image
  }
  let count = 0, nativeCount = 0
  function verify(data, status, expected, real) {
    assert.deepEqual(execute(wasm, data), [status, expected])
    ++count
    if (real && native) {
      assert.deepEqual(run("bin/resync", Buffer.from(data), status).stdout, expected)
      ++nativeCount
    }
  }
  const broken = frame(31, 17)
  broken[broken.length - 1] ^= 127
  const stream = [0, 1, 2, 165, 241, 33, ...frame(0, 0), ...frame(64, 240),
    ...broken, 165, 255, ...frame(127, 100), ...frame(165, 42),
    165, 200, 18, 0, ...frame(255, 4), 165, 3, 1]
  const expected = sequences(stream)
  assert.equal(expected.toString(), "0\n64\n127\n165\n255\n")
  for (let n = 1; n <= 255; ++n) verify([n, ...stream], 0, expected, true)
  for (let end = 0; end <= stream.length; ++end) {
    const part = stream.slice(0, end)
    verify([1 + end % 255, ...part], 0, sequences(part), end % 32 === 0)
  }
  for (const n of [1, 2, 7, 63, 255]) {
    const bytes = [...Array(1024).fill(165), ...frame(7, 0), ...Array(499).fill(0)]
    verify([n, ...bytes], 0, sequences(bytes), true)
  }
  for (const invalid of [[], [0]]) verify(invalid, 65, Buffer.alloc(0), true)
  console.log("ok ", count, "resync cases on Wasm,", nativeCount, "native runs, 255 block sizes")
}
