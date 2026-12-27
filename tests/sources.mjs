// Every complete published program is checked by the production front end.
import {strict as assert} from "node:assert"
import {readFileSync, readdirSync} from "node:fs"
import {sceneSource} from "../tools/ui-scene.mjs"
import { mayUseStandard } from "../web/compiler.mjs"

const read = path => readFileSync(path, "utf8")
const files = path => readdirSync(path).sort().map(name => path + "/" + name)

export function verifySources({all, build, compile, format, check, source}) {
  let blocks = 0, programs = 0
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
  for (const path of [...files("examples"), ...files("runtime"), ...files("compiler")]) {
    if (!path.endsWith(".jal")) continue
    const text = read(path)
    if (path.endsWith(".invalid.jal")) {
      assert.throws(() => compile(text, "check"), SyntaxError, path)
      continue
    }
    ++programs
    assert.equal(compile(text, "check").length, 0, path)
  }
  // Compile exactly the ordered sources used by the desktop and Web packages.
  const gallery = sceneSource("gallery.jalproj")
  const options = {stdlib: readFileSync("stdlib/Std.UI.jalpkg")}
  for (const target of all) {
    const bytes = build(gallery, target, options)
    format(target, bytes)
    assert.deepEqual(Buffer.from(compile(gallery, target, options)), bytes, "Gallery " + target)
  }
  for (const [input, status, output] of [
    ["0", 0, "0\n"], ["100\n", 0, "5050\n"], ["65535", 0, "2147450880\n"], ["65536", 65, ""]
  ]) check(source("sum"), status, Buffer.from(input), output)
  console.log("ok ", programs, "source programs,", blocks, "documentation snippets,", all.length, "Gallery targets")
}
