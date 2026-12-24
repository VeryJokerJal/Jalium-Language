// Load jalc.wasm directly. Tests may also supply the J0 host plus the seed compiler.
// Pass Uint8Array values or a WebAssembly.Module. No network or storage calls.
import { wasmRunner } from "./wasm-transport.mjs"

export const maxSource = 32 * 1024 * 1024 - 8

export const targets = Object.freeze({
  "macos-arm64": "m", "macos-x64": "d", "linux-x64": "l",
  "linux-arm64": "a", "windows-x64": "w", "windows-arm64": "v",
  "wasm32": "b", "macos-system": "j", "check": "?"
})

// Project manifests contain paths only. The caller controls the actual files.
export function projectPaths(manifest) {
  const text = typeof manifest === "string" ? manifest
    : new TextDecoder("utf-8", {fatal:true}).decode(manifest)
  const names = text.replace(/^\uFEFF/, "").split("\n").map(line => line.replace(/\r$/, "")).filter(Boolean)
  if (!names.length) throw new TypeError("Expected one or more .jal files in manifest")
  const portable = /^([A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.jal$/
  if (names.some(name => !portable.test(name))) throw new TypeError("Invalid project entry")
  return names
}

// Input order is explicit. A newline prevents a trailing line comment or
// identifier in one source from consuming the next source's first token.
export function joinSources(units) {
  return packSources(units, false).bytes
}

// A project keeps the flat UTF-8 offsets, including one byte between files.
// File names stay in the host. The compiler sees only ordinals and bytes.
export function projectSource(units, direct = true) {
  return packSources(units, direct && units.length > 1, true)
}

function packSources(units, project, named = false) {
  const encoder = new TextEncoder()
  if (!Array.isArray(units) || !units.length) throw new TypeError("Expected one or more source files")
  if (project && units.length > 16384) throw new RangeError("Project exceeds 16384 files")
  const files = [], byPath = new Map()
  const bytes = units.map((value, index) => {
    if (named) {
      let path = index
      if (value && typeof value === "object" && "path" in value) {
        path = value.path
        if (typeof path !== "string" || !path || byPath.has(path)) throw new TypeError("Invalid or duplicate project path")
        value = value.source
      }
      byPath.set(path, index)
      files.push({path, start:0, length:0})
    }
    if (typeof value === "string") return encoder.encode(value)
    if (!(value instanceof Uint8Array)) throw new TypeError("Expected a string or bytes")
    return value
  })
  const total = bytes.reduce((n, part) => n + part.length, bytes.length - 1)
  if (total > maxSource) throw new RangeError("Source exceeds the 32 MiB compiler window")
  const output = new Uint8Array(total)
  let at = 0
  for (const [index, part] of bytes.entries()) {
    if (index) output[at++] = project ? 30 : 10
    if (named) {
      files[index].start = at
      files[index].length = part.length
    }
    output.set(part, at)
    at += part.length
  }
  const header = project ? encoder.encode("P" + files.length + "\n") : new Uint8Array()
  return {bytes:output, files, byPath, header}
}

export function projectDiagnostic(message, project) {
  if (!project) return message
  if (project.files.length === 1 && typeof project.files[0].path === "string") {
    return message.replace(/^Jalium line (\d+): /, (prefix, line) =>
      project.files[0].path + ":" + line + ": " + prefix)
  }
  return message.replace(/^(Jalium line \d+: )unit (\d+):(\d+): /, (all, prefix, n, line) => {
    const path = project.files[n - 1]?.path
    return typeof path === "string" ? path + ":" + line + ": " + prefix : all
  })
}

// No I/O in the web adapter. A session retains a private copy of the
// supplied package. The compiler validates it only on a matching import.
export function standardHeader(stdlib = new Uint8Array()) {
  if (!(stdlib instanceof Uint8Array)) throw new TypeError("Expected Std.jalpkg bytes")
  if (stdlib.length > 262144) throw new RangeError("Std package exceeds 256 KiB")
  const count = new TextEncoder().encode("S" + stdlib.length + "\n")
  const header = new Uint8Array(count.length + stdlib.length)
  header.set(count)
  header.set(stdlib, count.length)
  return header
}

// Every 32-byte integer candidate contains an offset of the form
// 32*k+31. Check both sides of just those bytes, up to the required run.
// Keep this in step with wideDigit and stdHint in 90-driver.jal.
function wideDigit(c) {
  return ((c - 48) >>> 0) < 10 || (((c | 32) - 97) >>> 0) < 6 || c === 95
}

function standardWord(bytes, i) {
  const c = bytes[i]
  return c === 83 && bytes[i+1] === 116 && bytes[i+2] === 100 ||
         c === 66 && bytes[i+1] === 105 && bytes[i+2] === 103 ||
         c === 68 && bytes[i+1] === 101 && bytes[i+2] === 99
}

export function mayUseStandard(bytes) {
  const n = bytes.length
  for (let i = 31; i < n; i += 32) {
    if (!wideDigit(bytes[i])) continue
    let begin = i
    while (begin > i - 31 && wideDigit(bytes[begin-1])) begin--
    const end = begin + 32
    if (end > n) break
    let j = i + 1
    while (j < end && wideDigit(bytes[j])) j++
    if (j === end) return true
  }

  // Std, Big and Dec all begin with bit 6 set and bit 5 clear. Skip
  // groups with no such byte. Prefixes can straddle a group boundary.
  let i = 0
  if (n >= 64 && bytes instanceof Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, n)
    for (; i+4 <= n; i += 4) {
      const word = view.getUint32(i, true)
      if (!(word & ~(word << 1) & 0x4040_4040)) continue
      for (let j = i; j < i+4; j++) if (standardWord(bytes, j)) return true
    }
  }
  for (; i+3 <= n; i++) if (standardWord(bytes, i)) return true
  return false
}

export async function openCompiler(machine, program) {
  const direct = program === undefined
  if (!direct && (!(program instanceof Uint8Array) || !program.length || program.includes(0))) {
    throw new TypeError("Expected the assembled compiler bytes")
  }
  const module = machine instanceof WebAssembly.Module ? machine : await WebAssembly.compile(machine)
  const runner = wasmRunner(module)
  const code = direct ? null : Uint8Array.from(program)
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  return function compile(source, target = "wasm32", { release = false, stdlib } = {}) {
    if (typeof release !== "boolean") throw new TypeError("Expected a boolean release option")
    if (!Object.prototype.hasOwnProperty.call(targets, target)) throw new RangeError("Unknown target")
    const project = Array.isArray(source) ? projectSource(source, direct) : null
    const text = project ? project.bytes
      : typeof source === "string" ? encoder.encode(source) : source
    if (!(text instanceof Uint8Array)) throw new TypeError("Expected a string or bytes")
    if (direct && text.length > maxSource) throw new RangeError("Source exceeds the 32 MiB compiler window")
    const prefix = mayUseStandard(text) ? standardHeader(stdlib) : new Uint8Array()
    if (!direct && text.length + prefix.length + code.length + 2 + Number(release) >= 8388608) throw new RangeError("J0 input exceeds 8 MiB")
    const selector = targets[target].charCodeAt(0)
    const tag = release ? Uint8Array.of(82, selector) : Uint8Array.of(selector)
    const { status, bytes } = runner.run(direct ? project ? [prefix, project.header, tag, text] : [prefix, tag, text]
      : [code, Uint8Array.of(0), prefix, tag, text])
    if (status !== 0) throw new SyntaxError(projectDiagnostic(decoder.decode(bytes).trim(), project) || "Compiler exited " + status)
    return bytes
  }
}
