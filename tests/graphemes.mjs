import { readFileSync as read } from "node:fs"
import { strict as assert } from "node:assert"
import { openCompiler } from "../web/compiler.mjs"

export async function verifyGraphemes(compile, stdlib) {
  // Feed a length-prefixed stream. Compare every byte offset, including
  // boundaries inside a sequence of regional indicators.
  const cases = [], expected = []
  for (const line of read("stdlib/unicode/GraphemeBreakTest.txt", "utf8").split("\n")) {
    const spec = line.split("#")[0].trim()
    if (!spec) continue
    let text = ""
    for (const item of spec.split(/\s+/)) {
      if (item === "÷") expected.push(Buffer.byteLength(text))
      else if (item !== "×") text += String.fromCodePoint(parseInt(item, 16))
    }
    assert(Buffer.byteLength(text) < 256)
    cases.push(Buffer.concat([Buffer.of(Buffer.byteLength(text)), Buffer.from(text)]))
  }
  const src = `use Std.Text;
buffer data[256];
main noalloc [round = 0] = {
    n = read;
    n == 256 => 0;
    read into data[0..n] != n => 70;
    done [at = 0] = {
        write at;
        at == n => 0;
        next Text.nextBoundary(data[0..n], at)?;
    };
    next round + 1;
}`
  assert(cases.length > 700)
  const input = Buffer.concat(cases)
  for (const release of [false,true]) {
    const code = compile(src, "wasm32", {stdlib, release})
    let i = 0, j = 0
    const {instance} = await WebAssembly.instantiate(code, {env:{
      read: () => input[i++] ?? 256,
      write: offset => { assert.equal(offset, expected[j], "boundary " + j); j++ }
    }})
    assert.equal(instance.exports.main(), 0)
    assert.equal(j, expected.length)
  }
  console.log("ok  Unicode 17.0.0 grapheme boundaries,", cases.length, "cases in both modes")
}

if (process.argv[1]?.endsWith("/graphemes.mjs")) {
  await verifyGraphemes(await openCompiler(read("bin/jalc.wasm")), read("stdlib/Std.jalpkg"))
}
