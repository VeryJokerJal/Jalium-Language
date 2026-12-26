// Every complete published program is checked by the production front end.
// Keep the expected Gallery output independent of its Jalium implementation.
import {strict as assert} from "node:assert"
import {readFileSync, readdirSync} from "node:fs"
import { mayUseStandard } from "../web/compiler.mjs"

const read = path => readFileSync(path, "utf8")
const files = path => readdirSync(path).sort().map(name => path + "/" + name)

function samples(id, value) {
  const lines = []
  const wave = t => {
    const x = t % 512
    const height = Math.floor(x * (512 - x) / 512)
    return t % 1024 < 512 ? 128 + height : 128 - height
  }
  function branch(depth, angle) {
    if (!depth) return
    lines.push(depth, angle % 360)
    branch(depth - 1, angle + 360 - value)
    branch(depth - 1, angle + value)
  }
  switch (id) {
    case "bloom":
      for (let i=0; i<3200; i++) lines.push(i * (137470 + value) % 360000)
      break
    case "coral":
      branch(12, 270)
      break
    case "dusk":
      for (let i=0; i<56; i++) lines.push((1200 - i * value) ** 2)
      break
    case "knot":
      for (let i=0; i<=1200; i++) lines.push(i * 2 % 1200, i * value % 1200)
      break
    case "orbit":
      for (let i=0; i<1440; i++) lines.push(i * value % 1440)
      break
    case "tide":
      for (let row=0; row<90; row++) for (let x=0; x<=480; x++) {
        lines.push(wave(x*value + row*6)*6 + wave(x*8 + 2048 - row*9)*3 + wave(x*13 + row*4))
      }
      break
    default: throw new Error("Missing sample reference for " + id)
  }
  return Buffer.from(lines.join("\n") + "\n")
}

export function verifySources({all, build, compile, execute, format, check, source}) {
  let blocks = 0, programs = 0, renderings = 0
  const guides = readdirSync(".").filter(p => /^(README|GUIDE)(?:\.[\w-]+)?\.md$/.test(p)).sort()
  for (const path of [...guides, ...files("docs").filter(p => p.endsWith(".md"))]) {
    for (const match of read(path).matchAll(/^```jalium\r?\n([\s\S]*?)^```[ \t]*\r?$/gm)) {
      let text = match[1]
      const line = read(path).slice(0, match.index).split("\n").length
      try {
        // The localized intros quote the Clip declaration. Require an exact
        // match with the example, then run it through both front ends with
        // the entry point of the same example.
        if (path.startsWith("README.") && text.startsWith("object Clip(")) {
          const complete = source("clip")
          const entry = complete.indexOf("main noalloc")
          assert(entry > 0)
          assert.equal(text.trimEnd(), complete.slice(0, entry).trimEnd(), path)
          text += "\n" + complete.slice(entry)
        }
        // Supply the same package as the CLI to both compiler hosts.
        const pkg = /\buse\s+(?:::\s*)?Std\s*\.\s*UI\b/.test(text) ? "Std.UI" : "Std"
        const options = mayUseStandard(Buffer.from(text))
          ? {stdlib: readFileSync("stdlib/" + pkg + ".jalpkg")} : {}
        const bytes = build(text, "wasm32", options)
        format("wasm32", bytes)
        assert.deepEqual(bytes, Buffer.from(compile(text, "wasm32", options)))
      } catch (error) {
        throw new Error(path + " line " + line + " failed to compile", {cause: error})
      }
      ++blocks
    }
  }
  assert(blocks > 0)
  const params = {knot:[1,3,9], bloom:[0,38,80], orbit:[2,5,31],
    dusk:[3,13,20], coral:[12,26,48], tide:[2,5,12]}
  for (const path of [...files("examples"), ...files("gallery/works"), ...files("runtime"), ...files("compiler")]) {
    if (!path.endsWith(".jal")) continue
    const text = read(path)
    if (path.endsWith(".invalid.jal")) {
      assert.throws(() => compile(text, "check"), SyntaxError, path)
      continue
    }
    ++programs
    assert.equal(compile(text, "check").length, 0, path)
    if (path.startsWith("gallery/")) {
      const id = path.split("/").at(-1).slice(0, -4)
      for (const target of all) {
        const bytes = build(text, target)
        format(target, bytes)
        assert.deepEqual(Buffer.from(compile(text, target)), bytes, path + " " + target)
        if (target !== "wasm32") continue
        for (const value of params[id]) {
          assert.deepEqual(execute(bytes, [value]), [0, samples(id, value)], id + " " + value)
          ++renderings
        }
      }
    }
  }
  for (const [input, status, output] of [
    ["0", 0, "0\n"], ["100\n", 0, "5050\n"], ["65535", 0, "2147450880\n"], ["65536", 65, ""]
  ]) check(source("sum"), status, Buffer.from(input), output)
  console.log("ok ", programs, "source programs,", blocks, "documentation snippets,", renderings, "Gallery data comparisons")
}
