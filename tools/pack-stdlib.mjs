// Offline distribution step only. No package generation at compile time.
import { readFileSync, writeFileSync, readdirSync } from "node:fs"
import { compact, packStandard } from "./standard-package.mjs"
import { collectionFunctions } from "./standard-collections.mjs"
import { fixedNumbers } from "./standard-numbers.mjs"
import { strict as assert } from "node:assert"

const folder = new URL("../stdlib/src/", import.meta.url)
const output = new URL("../stdlib/Std.jalpkg", import.meta.url)
const files = readdirSync(folder).filter(name => name.endsWith(".jal")).sort()
assert(files.length)
const sources = files.map(name => {
  const bytes = readFileSync(new URL(name, folder))
  assert(bytes.toString().endsWith("}\n"), name)
  // Numeric values share Memory's private arena and reference counts.
  const path = /^module ([\w.]+) /.exec(bytes.toString())?.[1]
  assert(path,name)
  if (path === "Memory") {
    const kernel = Buffer.concat(["numbers", "collections", "text"].map(name =>
      readFileSync(new URL("../" + name + ".jal", folder))))
    assert(!kernel.includes(0) && bytes.toString().endsWith("}\n"))
    return Buffer.concat([bytes.subarray(0,-2),kernel,Buffer.from(fixedNumbers("Memory")+"}\n")])
  }
  const fixed = path==="Collections" ? collectionFunctions() : fixedNumbers(path)
  if (fixed) return Buffer.concat([bytes.subarray(0,-2), Buffer.from(fixed+"}\n")])
  return bytes
})

// Emit a reduced distribution to stdout without changing the installed package.
const [option,...roots]=process.argv.slice(2)
assert(!option || option==="--check" || option==="--select" && roots.length,
  "Usage: node tools/pack-stdlib.mjs [--check | --select Std.Module ...]")
const {bytes,catalogue}=packStandard(sources.map(compact),option==="--select" ? roots : undefined)
if (option==="--select") {
  process.stdout.write(bytes)
} else {
  const index = Buffer.from(JSON.stringify(catalogue,null,2)+"\n")
  for (const [path, data] of [[output,bytes],[new URL("Std.index.json",output),index]]) {
    if (option === "--check")
      assert(data.equals(readFileSync(path)), "Stale "+path.pathname)
    else writeFileSync(path,data)
  }
}
