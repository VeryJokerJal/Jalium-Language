// Optional local host for the emitted Wasm. stdin belongs to the application.
import fs from "node:fs"
import {createConsole, ConsoleError} from "./console.mjs"
import { dirname, join } from "node:path"
import { joinSources, projectPaths, mayUseStandard, standardHeader } from "./compiler.mjs"
import { runImage } from "../tools/pipe.mjs"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const file = process.argv[2]
const source = fs.statSync(file).isDirectory()
  ? joinSources(fs.readdirSync(file).filter(name => !name.startsWith(".") && name.endsWith(".jal"))
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
    .map(name => fs.readFileSync(join(file, name))))
  : file.endsWith(".jalproj")
    ? joinSources(projectPaths(fs.readFileSync(file)).map(name => fs.readFileSync(join(dirname(file), name))))
    : fs.readFileSync(file)
const suffix = process.platform === "win32" ? ".exe" : ""
const direct = fs.existsSync(root + "bin/jalc" + suffix)
const seed = fs.existsSync(root + "bin/j0" + suffix) ? "bin/j0" : "bin/j0-self"
const selector = Buffer.from(process.argv[3] === "--release" ? "Rb" : "b")
const header = direct ? [selector] : [fs.readFileSync(root + "bin/jalc.j0"), Buffer.of(0), selector]
if (mayUseStandard(source)) {
  const path = root + "stdlib/Std.jalpkg"
  header.splice(-1, 0, standardHeader(fs.existsSync(path) ? fs.readFileSync(path) : undefined))
}
const compiled = await runImage(root + (direct ? "bin/jalc" : seed) + suffix, [],
  Buffer.concat([...header, source]), {maxBuffer:24 * 1024 * 1024})
if (compiled.status !== 0) {
  if (direct && compiled.stdout.length) process.stderr.write(compiled.stdout)
  process.stderr.write(compiled.stderr)
  process.exitCode = compiled.status ?? 70
} else {
  const {env,flush} = createConsole({
    readInto(bytes) { return fs.readSync(0,bytes,0,bytes.length,null) },
    writeFrom(bytes) { return fs.writeSync(1,bytes) }
  })
  try {
    try {
      const module = new WebAssembly.Module(compiled.stdout)
      const names = WebAssembly.Module.imports(module).map(i => i.name)
      const system = names.includes("sys") || names.includes("mix")
        ? (await import("../tools/node-system.mjs")).nodeSystem(process.argv.slice(process.argv[3] === "--release" ? 5 : 4))
        : undefined
      if (names.includes("tcp") || names.includes("mix")) {
        const [{runTcp}, {nodeListener,nodeConnector}] = await Promise.all([import("./tcp.mjs"), import("../tools/node-tcp.mjs")])
        process.exitCode = (await runTcp(module, env, {listen:nodeListener,connect:nodeConnector,system})) & 255
      } else if (system) {
        const {runSystem} = await import("./system.mjs")
        process.exitCode = runSystem(module,env,system) & 255
      } else {
        const app = new WebAssembly.Instance(module, { env })
        process.exitCode = app.exports.main() & 255
      }
    } finally {
      flush()
    }
  } catch (error) {
    if (error instanceof ConsoleError) process.exitCode=error.status
    else if (error instanceof WebAssembly.RuntimeError) {
      console.error("Jalium trap: " + error.message)
      process.exitCode = 70
    } else throw error
  }
}
