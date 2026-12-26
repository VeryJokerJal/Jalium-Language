// Independent conformance tests. Node is a test observer, never a compiler stage.
import { strict as assert } from "node:assert"
import { runChild } from "./child.mjs"
import { createHash } from "node:crypto"
import { existsSync, readFileSync as read, readdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { verifyCore, invalidCore } from "./core.mjs"
import { verifyCAbi } from "./c-abi.mjs"
import { verifyRelease } from "./release.mjs"
import { verifyMachines } from "./machines.mjs"
import { verifyEach } from "./each.mjs"
import { verifyGenerics } from "./generics.mjs"
import { verifyBools } from "./bools.mjs"
import { verifyDefer } from "./defer.mjs"
import { verifyConstants } from "./constants.mjs"
import { verifyPool } from "./pool.mjs"
import { verifySystem } from "./macos-system.mjs"
import { verifyTcp } from "./tcp.mjs"
import { verifyText } from "./text.mjs"
import { verifyEdits } from "./edit.mjs"
import { verifyFailures } from "./failures.mjs"
import { verifyAssembly } from "./assembler.mjs"
import { verifySnapshots } from "./snapshots.mjs"
import { verifyLists } from "./lists.mjs"
import { verifyViewArguments } from "./view-arguments.mjs"
import { verifySlices } from "./slices.mjs"
import { verifyRows } from "./rows.mjs"
import { verifyStorage } from "./storage.mjs"
import { verifyApplications } from "./applications.mjs"
import { verifyObjects } from "./objects.mjs"
import { verifyRecords } from "./records.mjs"
import { verifyNumbers } from "./numbers.mjs"
import { verifyFloating } from "./floating.mjs"
import { verifyArithmetic } from "./numeric-arithmetic.mjs"
import { verifyCommunity } from "./community.mjs"
import { verifyOverflow } from "./overflow.mjs"
import { verifyStdlib } from "./stdlib.mjs"
import { verifyModules } from "./modules.mjs"
import { verifyCodegen } from "./codegen.mjs"
import { verifyRegisters } from "./registers.mjs"
import { verifyOptimizer } from "./optimizer.mjs"
import { verifyPeriodic } from "./periodic.mjs"
import { verifyConditions } from "./conditions.mjs"
import { verifyFixedUpdates } from "./fixed-updates.mjs"
import { verifyCheckedRegisters } from "./checked-registers.mjs"
import { verifyRotates } from "./rotates.mjs"
import { verifyFrames } from "./frames.mjs"
import { verifyMoves } from "./moves.mjs"
import { verifyEquations } from "./equations.mjs"
import { verifyByteSums } from "./byte-sums.mjs"
import { verifyNumericStreams } from "./numeric-streams.mjs"
import { verifyNumericReductions } from "./numeric-reductions.mjs"
import { verifyNumericLanes } from "./numeric-lanes.mjs"
import { verifyNumericOwners } from "./numeric-owners.mjs"
import { verifyNumericAlgebra } from "./numeric-algebra.mjs"
import { verifyNumerics } from "./numerics.mjs"
import { verifySymbolic, verifyEquationSessions } from "./symbolic-equations.mjs"
import { verifyMemoryLoops } from "./memory-loops.mjs"
import { verifyResident } from "./resident.mjs"
import { verifyWordMaps } from "./word-maps.mjs"
import { verifyStreams } from "./streams.mjs"
import { verifyTransfers } from "./transfers.mjs"
import { verifyLinearEntry } from "./linear-entry.mjs"
import { verifyScalarCalls } from "./scalar-calls.mjs"
import { verifyContinuations } from "./continuations.mjs"
import { verifyByteScans } from "./byte-scans.mjs"
import { verifyDivision } from "./division.mjs"
import { verifyRadix } from "./radix.mjs"
import { verifyArmWindows } from "./window.mjs"
import { verifyArmRows } from "./arm-rows.mjs"
import { verifySquareScans } from "./square-scans.mjs"
import { verifyRecursiveRecords } from "./recursive-records.mjs"
import { verifyPairAdd } from "./pair-add.mjs"
import { verifyRoleArms } from "./role-arms.mjs"
import { verifyByteRuns, verifyByteSessions, verifyBytePatterns, verifyPlanes, verifyByteBatches } from "./byte-runs.mjs"
import { verifyEditChains } from "./edit-chains.mjs"
import { verifyUniformFills } from "./uniform-fills.mjs"
import { verifySubstringTables } from "./substring-tables.mjs"
import { verifyDivisorRanges } from "./divisor-ranges.mjs"
import { verifyWalks } from "./walks.mjs"
import { verifyResidues } from "./residues.mjs"
import { verifySeries } from "./series.mjs"
import { verifyResync } from "./resync.mjs"
import { verifyLayouts } from "./layout.mjs"
import { verifyElfBuffers } from "./elf.mjs"
import { verifyIndexedStores } from "./indexed-stores.mjs"
import { verifySourceReuse } from "./source-reuse.mjs"
import { verifySessions } from "./session.mjs"
import { verifyContinuity } from "./continuity.mjs"
import { verifyWebWorker } from "./web-worker.mjs"
import { verifySources } from "./sources.mjs"
import { verifyAnswers, invalidAnswers } from "./answers.mjs"
import { verifyRelations, invalidRelations } from "./relations.mjs"
import { openCompiler, standardHeader, targets } from "../web/compiler.mjs"

process.chdir(fileURLToPath(new URL("../", import.meta.url)))
const checksum = b => createHash("sha256").update(b).digest("hex")
const string = b => b.toString("utf8")
const readSource = path => read(path, "utf8")
const j0 = read("bootstrap/assembler.j0")
const compiler = read("bin/jalc.j0")
const compilerSource = Buffer.concat(readdirSync("compiler/self").filter(file => file.endsWith(".jal"))
  .sort().map(file => read("compiler/self/" + file)))
const suffix = process.platform === "win32" ? ".exe" : ""
const binary = name => "bin/" + name + suffix
const nativeCompiler = existsSync(binary("jalc")) ? binary("jalc") : null
const system = {darwin:"macos",win32:"windows",linux:"linux"}[process.platform]
const host = system + "-" + process.arch
const seed = existsSync(binary("j0")) ? binary("j0") : binary("j0-self")
const source = name => readSource("examples/" + name + ".jal")
const tree = () => readdirSync(".", { recursive: true }).sort()
const original = tree()

function run(path, input, expected = 0, args = []) {
  let p
  try {
    p = runChild(path, args, input)
  } catch (cause) {
    const digest = input === undefined ? "no input" : checksum(Buffer.from(input))
    throw new Error(path + " failed with input SHA-256 " + digest, {cause})
  }
  assert.equal(p.status, expected, path + " returned " + p.status + " " + string(p.stderr))
  return p
}
function feed(program, data, tag = "") {
  return Buffer.concat([program, Buffer.from([0]), Buffer.from(tag), Buffer.from(data)])
}
function machine(program, data = "", expected = 0) {
  return run(seed, feed(Buffer.from(program), data), expected)
}
function assemble(text, exit = 0) { return machine(j0, text, exit).stdout }
function build(text, target, { release = false, stdlib } = {}) {
  assert(Object.hasOwn(targets, target))
  const tag = (release ? "R" : "") + targets[target]
  const prefix = stdlib ? Buffer.concat([standardHeader(stdlib), Buffer.from(tag)]) : Buffer.from(tag)
  let expected
  try {
    expected = run(seed, feed(compiler, text, prefix)).stdout
  } catch (cause) {
    throw new Error("Seed build failed for " + tag + " source " + checksum(Buffer.from(text)), {cause})
  }
  if (!nativeCompiler) return expected
  const direct = run(nativeCompiler, Buffer.concat([prefix, Buffer.from(text)])).stdout
  assert.deepEqual(direct, expected, "self-hosted output differs for " + target)
  return direct
}
function section(b, at) { return b.readUInt32LE(at) }
function mach(b, arm) {
  assert.equal(section(b, 0), 0xfeedfacf)
  assert.equal(section(b, 4), arm ? 0x100000c : 0x1000007)
  let p = 32, sig, entry
  for (let i = 0; i < section(b, 16); ++i) {
    const cmd = section(b, p), size = section(b, p + 4)
    assert(size >= 8 && size % 8 === 0 && p + size <= b.length)
    if (cmd === 0x80000028) entry = section(b, p + 8)
    if (cmd === 29) {
      sig = section(b, p + 8)
      assert.equal(sig + section(b, p + 12), b.length)
    }
    p += size
  }
  assert.equal(p, section(b, 20) + 32)
  assert(p <= entry && entry < sig)
  assert.equal(b.readUInt32BE(sig), 0xfade0cc0)
  const cd = sig + b.readUInt32BE(sig + 16)
  assert.equal(b.readUInt32BE(cd), 0xfade0c02)
  const pos = cd + b.readUInt32BE(cd + 16)
  assert.equal(b.readUInt32BE(cd + 32), sig)
  assert.equal(b.readUInt32BE(cd + 28), Math.ceil(sig / 4096))
  assert.equal(pos + Math.ceil(sig / 4096) * 32, b.length)
  for (let j = 0; j < sig; j += 4096) {
    const hash = pos + j / 4096 * 32
    assert.equal(checksum(b.subarray(j, Math.min(sig, j + 4096))), b.subarray(hash, hash + 32).toString("hex"))
  }
}
function format(t, b) {
  const [os, cpu] = t.split("-")
  const arm = cpu === "arm64"
  if (os === "macos") return mach(b, arm)
  if (os === "wasm32") return assert(WebAssembly.validate(b))
  if (os === "linux") {
    assert.equal(section(b, 0), 0x464c457f)
    assert.equal(b.readUInt16LE(18), arm ? 183 : 62)
    assert.equal(section(b, 96), b.length)
    assert.equal(section(b, 68), 5)
    const last = 64 + 56 * (b.readUInt16LE(56) - 1)
    assert.equal(section(b, last), 0x6474e551)
    assert.equal(section(b, last + 4), 6)
    return
  }
  assert.equal(os, "windows")
  const nt = section(b, 60)
  assert.equal(section(b, nt), 0x4550)
  assert.equal(b.readUInt16LE(nt + 4), arm ? 0xaa64 : 0x8664)
  assert.equal(b.readUInt16LE(nt + 24), 0x20b)
  const imports = section(b, 452)
  const system = section(b, 364) === 792
  const network = section(b, 276) === (system ? 80 : 60)
  const size = system ? 1536 : network ? 1024 : 512
  assert.equal(section(b, 276), 40 + 20 * (Number(network)+Number(system)))
  assert.equal(imports + size, b.length)
  assert.equal(section(b, 448), size)
  assert.equal(section(b, 440), size)
  assert.equal(section(b, 272), section(b, 444))
  assert.equal(section(b, imports + 16), section(b, 360))
  const rva = section(b, 444)
  const name = offset => {
    const at = imports + section(b, imports + offset + 12) - rva
    return b.subarray(at, b.indexOf(0, at)).toString()
  }
  assert.equal(name(0), "KERNEL32.dll")
  assert.equal(section(b, 364), system ? 792 : network ? 152 : 48)
  if (network) {
    assert.equal(name(20), "WS2_32.dll")
    assert.equal(section(b, imports + 36), rva + 144)
  }
  if(system) {
    const offset=network?40:20
    assert.equal(name(offset),"KERNEL32.dll")
    assert.equal(section(b, imports + offset + 16),rva + 800)
  }
  const last = imports + section(b,276) - 20
  assert.deepEqual(b.subarray(last, last + 20), Buffer.alloc(20))
  for (let offset=0; imports+offset<last; offset+=20) {
    const n = offset === 0 ? 5 : name(offset)==="WS2_32.dll" ? (section(b, imports+20)===rva+896 ? 15 : 12) : 10
    const ilt = imports + section(b, imports + offset) - rva
    const iat = imports + section(b, imports + offset + 16) - rva
    assert.deepEqual(b.subarray(ilt, ilt + (n + 1) * 8), b.subarray(iat, iat + (n + 1) * 8))
    assert.equal(b.readBigUInt64LE(iat + n * 8), 0n)
  }
  assert.equal(section(b, 428) >>> 29, 3)
}
const seeds = new Map()
for (const line of readSource("bootstrap/SHA256SUMS").trim().split("\n")) {
  const [digest, name] = line.trim().split(/ +/)
  let end = 0
  const parts = []
  for (const row of readSource("bootstrap/" + name + ".hex").trim().split("\n")) {
    const [offset, data] = row.split("#")[0].split(":")
    const begin = parseInt(offset, 16), bytes = Buffer.from(data.replaceAll(" ", ""), "hex")
    assert(begin >= end && bytes.length > 0 && bytes.length <= 16)
    parts.push(Buffer.alloc(begin - end), bytes)
    end = begin + bytes.length
  }
  const image = Buffer.concat(parts)
  assert.equal(checksum(image), digest)
  format(name, image)
  assert(!seeds.has(name))
  seeds.set(name,image)
  if (name === host && seed === binary('j0')) assert.deepEqual(image, read(seed))
}
assert.deepEqual(assemble(read("compiler/assembler.jas")), j0)
const parts = ["frontend", "answers", "relations", "native", "arm64", "x64", "elf-pe", "wasm", "macho"]
const listing = parts.map(n => readSource("compiler/" + n + ".jas")).join("\n")
assert.deepEqual(assemble(listing), compiler)
assert.deepEqual(assemble("=00416aff"), Buffer.from([0, 65, 106, 255]))
assert.equal(string(machine(assemble("&later '0! :later '74#48#)")).stdout), "J0")
for (const [text, code] of [[":a :a", 65], ["&missing", 66], ["=z7", 65], ["=a", 65]]) {
  assert.equal(assemble(text, code).length, 0)
}
for (const invalid of ["+", "1 0 /", "1 0 %", "8388605@", "8388608.", "42 8388608;", "0[", "99999("]) {
  assert.equal(machine(invalid, "", 70).stdout.length, 0)
}
console.log("ok  seed bytes, headers, assembler fixed point, malformed input")
const rt = readSource("runtime/j0.jal")
const wasmMachine = build(rt, "wasm32")
const seedCompile = await openCompiler(wasmMachine, compiler)
const selfWasm = build(compilerSource, "wasm32")
if (existsSync("bin/jalc.wasm")) assert.deepEqual(selfWasm, read("bin/jalc.wasm"))
let directCompile = await openCompiler(selfWasm)
for (let pass = 1; pass <= 2; ++pass) {
  const rebuilt = directCompile(compilerSource, "wasm32")
  assert.deepEqual(Buffer.from(rebuilt), selfWasm, "Wasm compiler fixed point")
  directCompile = await openCompiler(rebuilt)
}
function compile(source, target = "wasm32", options) {
  const result = directCompile(source, target, options)
  assert.deepEqual(Buffer.from(result), Buffer.from(seedCompile(source, target, options)), "Wasm host " + target)
  return result
}
// The system script embeds wasm32 and has separate container checks.
const all = Object.keys(targets).filter(t => t !== "check" && t !== "macos-system")
for (const target of all) {
  // Keep checking both compiler modes. The installed desktop compiler
  // is the release image. The Wasm host retains the development build.
  let expected
  for (const release of [false,true]) {
    const image = build(compilerSource, target, {release})
    format(target, image)
    assert.deepEqual(Buffer.from(compile(compilerSource, target, {release})), image)
    if (release === (target !== "wasm32")) expected = image
  }
  if (nativeCompiler && target === host) assert.deepEqual(read(nativeCompiler), expected)
  if (target !== "wasm32" && existsSync("bin/hosts")) {
    const path = "bin/hosts/" + target + "/jalc" + (target.startsWith("windows-") ? ".exe" : "")
    assert.deepEqual(read(path),expected,"stale compiler target " + target)
    if (target === host) assert.deepEqual(run(path,Buffer.from("bmain=42;")).stdout,build("main=42;","wasm32"))
  }
}
console.log("ok  compiler source on seven targets, two Wasm self-rebuilds, native self-host", !!nativeCompiler)
const sample = source("answer")
const sizes = {}
for (const t of all) {
  const b = build(sample, t)
  sizes[t] = b.length
  format(t, b)
  assert.deepEqual(Buffer.from(compile(sample, t)), b)
  format(t, build(rt, t))
}
console.log("ok  byte-identical native-host and Wasm-host compiler outputs", sizes)

function execute(b, input = []) {
  let offset = 0
  const out = []
  const mod = new WebAssembly.Module(b)
  const app = new WebAssembly.Instance(mod, { env: { read: () => input[offset++] ?? 256, write: v => out.push(v & 255) } })
  return [app.exports.main() >>> 0, Buffer.from(out)]
}
function check(text, expected, input = [], output = "") {
  const [ret, out] = execute(build(text, "wasm32"), input)
  assert.equal(ret, expected, text)
  assert.equal(string(out), output)
}
check(sample, 42)
check(source("gcd"), 21)
check(source("hello"), 0, [], "Jalium\n")
check(source("view"), 42)
check(source("frames"), 0)
check(source("frames"), 2, [3, 65, 66, 67, 198, 1, 88, 0, 0, 0])
check(source("frames"), 65, [2, 1])
check(source("frames"), 1, [2, 255, 1, 0])
check("main = {write \"中文\\n\";0;}", 0, [], "中文\n")
check("main = 4294967295;", 4294967295)
check("main = 7 + 3 * 5 - 9 / 2;", 18)
check("main = ((1 << 31) >> 30) ^ (8 | 1);", 11)
check("main = { x := true; x -> !x; x => 1; 2 <= 3 => 42; 2; }", 42)
check("sum(n) = { n == 0 => 0; n + sum(n-1); } main = sum(12);", 78)
check("main [x=0] = { x >= 5 => x; x == 2 => next x+2; next x+1; }", 5)
check("buffer b[2]; main = { b[1] -> 260; b[1]; }", 4)
assert.throws(() => execute(build("buffer b[2]; main = b[2];", "wasm32")), WebAssembly.RuntimeError)
assert.throws(() => execute(build("main = 1 / 0;", "wasm32")), WebAssembly.RuntimeError)
console.log("ok  arithmetic, recursion, blocks, UTF-8, input, checked buffers and traps")
const suite = { all, build, check, compile, execute, format, host, run, source }
// Worker for phase2-deep.py. The coordinator runs the common tests once.
if (process.argv.includes("--machine-only")) {
  assert(process.argv.includes("--deep") && process.argv.some(arg=>arg.startsWith("--machine=")))
  verifyMachines({ ...suite, seeds, compilerSource, compiler, j0, listing, deep:true })
  assert.deepEqual(tree(), original)
  console.log("ok  ISA shard only, unchanged project file list")
  process.exit(0)
}
verifyRelations(suite)
verifyAnswers(suite)
verifySources(suite)
verifyCore({...suite,directCompile,seedCompile})
verifyCAbi({all, directCompile, selfWasm, nativeCompiler, run})
verifyOverflow({all,directCompile,seedCompile})
await verifyNumbers({all,directCompile,seedCompile,execute,selfWasm,nativeCompiler})
verifyArithmetic({all,directCompile,seedCompile,execute})
await verifyCommunity({directCompile,seedCompile,selfWasm,nativeCompiler})
verifyFloating({all,directCompile,seedCompile,execute})
verifyNumericStreams({all,directCompile,seedCompile,execute})
verifyNumericReductions({all,directCompile,seedCompile,execute})
verifyNumericLanes({all,directCompile,seedCompile,execute})
verifyNumericOwners({all,directCompile,seedCompile,execute})
verifyNumericAlgebra({all,directCompile,seedCompile,execute})
verifyNumerics({all,directCompile,seedCompile,execute})
verifySymbolic({all,directCompile,seedCompile,execute})
await verifyEquationSessions({directCompile,selfWasm})
verifyResync({ ...suite, run, host })
verifyApplications(suite)
verifyOptimizer({ ...suite, run, host })
verifyCodegen({all,compile:directCompile,seedCompile})
verifyElfBuffers({compile})
verifyIndexedStores({compile})
verifySourceReuse({all,directCompile,seedCompile})
verifyRegisters({all,compile:directCompile,seedCompile,execute})
verifyPeriodic({ ...suite,compile:directCompile,seedCompile })
verifyConditions({all,compile:directCompile,seedCompile,execute})
verifyFixedUpdates({all,compile:directCompile,seedCompile,execute})
verifySeries({all,compile:directCompile,seedCompile,execute})
verifyUniformFills({all,directCompile,seedCompile,execute})
verifySubstringTables({all,directCompile,seedCompile,execute})
verifyDivisorRanges({all,directCompile,seedCompile,execute})
verifyWalks({all,compile:directCompile,seedCompile,execute})
verifyResidues({all,compile:directCompile,seedCompile,execute})
verifyCheckedRegisters({all,compile:directCompile,seedCompile,execute})
verifyRotates({all,compile:directCompile,seedCompile,execute})
verifyFrames({all,compile:directCompile,seedCompile,execute})
verifyMoves({all,compile:directCompile,seedCompile,execute})
verifyEquations({all,compile:directCompile,seedCompile,execute})
verifyByteSums({all,compile:directCompile,seedCompile,execute})
verifyMemoryLoops({all,compile:directCompile,seedCompile,execute})
verifyResident({compile:directCompile,seedCompile})
verifyWordMaps({all,compile:directCompile,seedCompile,execute})
verifyStreams({all,compile:directCompile,seedCompile,execute})
verifyTransfers({all,compile:directCompile,seedCompile,execute})
verifyEditChains({all,compile:directCompile,seedCompile,execute,source})
verifyByteScans({all,directCompile,seedCompile,execute})
verifyDivision({all,directCompile,seedCompile})
verifyRadix({all,directCompile,seedCompile,execute})
verifyArmRows({all,directCompile,seedCompile,execute})
verifyArmWindows({all,directCompile,seedCompile,execute})
verifySquareScans({all,directCompile,seedCompile,execute})
verifyRecursiveRecords({all,directCompile,seedCompile,execute})
verifyPairAdd({all,directCompile,seedCompile,execute})
verifyRoleArms({all,directCompile,seedCompile,execute})
verifyByteRuns({all,directCompile,seedCompile,execute,source})
verifyBytePatterns({source,directCompile})
verifyPlanes({source,directCompile})
verifyByteBatches({source,directCompile})
await verifyByteSessions({selfWasm,source,directCompile,execute})
await verifyRelease({ ...suite, compilerSource })
await verifyStorage({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifyEach({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifyGenerics({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifyBools({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifyDefer({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifyConstants({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifyPool({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifySystem({ ...suite, directCompile, selfWasm, compilerSource, nativeCompiler })
await verifyTcp({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifyText({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifyEdits({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifyFailures({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifySnapshots({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifyLists({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifyViewArguments({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifySlices({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifyRows({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
const invalid = [
  ...invalidRelations,
  ...invalidCore,
  ...invalidAnswers,
  ["", "main"],
  ["main(a)=0;", "argument count"],
  ["main=x;", "unknown name"],
  ["main={a=1;a->2;0;}", "read-only binding"],
  ["f(a,a)=a;main=0;", "duplicate name"],
  ["main=4294967296;", "exceeds u32"],
  ["main={a=true;a+1;}", "type mismatch"],
  ["main={when 1 {} 0;}", "type mismatch"],
  ["main={when true {a=1;} a;}", "unknown name"],
  ["main=0;\u0000", "invalid source byte"],
  ["main={write \"bad", "invalid write string"],
  ["main={" + "when true {".repeat(135) + "}".repeat(136), "nesting limit"],
  [source("conflict.invalid"), "line 5: read-only view conflicts"],
  ["buffer a[4]; main={v=a;each i<2 {write v[0]; a[0]->1;} 0;}", "conflicts"],
  ["buffer a[4]; main={v=a; v[0]->1; 0;}", "read-only binding"],
]
for (const [text, msg] of invalid) {
  const diag = run(seed, feed(compiler, text, "m"), 65)
  assert.equal(diag.stdout.length, 0)
  assert(string(diag.stderr).includes(msg), string(diag.stderr))
  if (nativeCompiler) {
    const direct = run(nativeCompiler, Buffer.from("m" + text), 65)
    assert.deepEqual(direct.stdout, diag.stderr, text)
  }
  for (const compileOne of [seedCompile, directCompile]) {
    assert.throws(() => compileOne(text), {name: "SyntaxError", message: string(diag.stderr).trim()}, text)
  }
}
assert.throws(() => compile(source("conflict.invalid")), /conflicts/)
assert.throws(() => compile(sample, "unknown"), RangeError)
console.log("ok  " + invalid.length + " negative language cases and browser error propagation")

// Rejection tests only. Neither host may dispatch to a second grammar.
const rejected = [
  "fn main(){return 42}",
  "main =\n    x = 40\n    x+2\n",
  "main =\n    42",
  "main = {\n    x = 40\n    x + 2\n}",
  "f(a)=a\nmain=f(1);",
  "main={let x = 1; x;}",
  "main={var x = 0; x;}",
  "main={return 1;}",
  "main={if true { 1; } 0;}",
  "main={while true {} 0;}",
  "main={x:=1;edit (x -> 2);x;}",
  "main={x:=1;x=2;x;}",
  "main=read();",
  "main={write(\"a\");0;}",
  "main={write (65);0;}",
  "main={print(\"a\");0;}",
  "main={print // call\n(42);0;}",
  "buffer x[1]\nmain=0;",
  "rule one(x)=x\nmain=0;",
  "main={fit ?n == 1 { n; } 0;}",
  "f(x)=x; fn main(){return f(1)}",
]
// Renaming main isolates the obsolete construct from the separate
// rule that a module may not contain a program entry point.
const nestedRejected = rejected.flatMap(body => ["","use Source[u8] as Instance;"].map(instance =>
  "module Source[T]{\n" + body.replaceAll("main","entry") + "\n}\n" + instance + "main=0;"))
for (const text of [...rejected, ...nestedRejected]) {
  for (const tag of ["?", "b", targets[host]]) {
    const failure = run(seed, feed(compiler, text, tag), 65)
    assert.equal(failure.stdout.length, 0, text)
    assert.match(string(failure.stderr), /^Jalium line [0-9]+:/)
  }
  if (nativeCompiler) run(nativeCompiler, Buffer.from("?" + text), 65)
  assert.throws(() => directCompile(text), SyntaxError, text)
  assert.throws(() => seedCompile(text), SyntaxError, text)
}
console.log("ok ", rejected.length, "obsolete or mixed forms and", nestedRejected.length, "generic variants rejected by both compiler hosts")

// The second machine is compiled from Jalium. No C, LLVM or host assembler.
const assemblerSource = readSource("compiler/assembler.jal")
const wasmAssembler = build(assemblerSource, "wasm32")
for (const text of [readSource("compiler/assembler.jas"), listing, "&f '0! :f '74#)", "=0123456789ABCDEF"]) {
  const [ret, bytes] = execute(wasmAssembler, Buffer.from(text))
  assert.equal(ret, 0)
  assert.deepEqual(bytes, assemble(text))
}
for (const [text, code] of [[":a :a",65],["&missing",66],["=a",65],["=gg",65]]) {
  const [ret, bytes] = execute(wasmAssembler, Buffer.from(text))
  assert.equal(ret, code)
  assert.equal(bytes.length, 0)
}
if (existsSync(binary("jas"))) {
  assert.deepEqual(read(binary("jas")), build(assemblerSource, host))
  assert.deepEqual(run(binary("jas"), listing).stdout, compiler)
}
verifyAssembly({assemble,execute,wasmAssembler,
  native:existsSync(binary("jas"))?(text,status)=>run(binary("jas"),Buffer.from(text),status).stdout:null})
console.log("ok  Jalium assembler agrees with the machine-code bootstrap on positive and negative cases")
const generated = build(rt, host)
if (existsSync(binary("j0-self"))) {
  assert.deepEqual(read(binary("j0-self")), generated)
  const rebuild = (prog, data, tag = "") => run(binary("j0-self"), feed(prog, data, tag)).stdout
  assert.deepEqual(rebuild(j0, read("compiler/assembler.jas")), j0)
  const stage2 = rebuild(j0, listing)
  assert.deepEqual(stage2, compiler)
  assert.deepEqual(rebuild(stage2, rt, targets[host]), generated)
  assert.deepEqual(rebuild(stage2, sample, "b"), build(sample, "wasm32"))
  console.log("ok  Jalium-written J0 reassembled compiler and regenerated itself")
}
assert.deepEqual(Buffer.from(compile(rt, "wasm32")), wasmMachine)
for (const [name, ret] of [["answer",42],["gcd",21],["view",42],["hello",0],["frames",0]]) {
  if (!existsSync(binary(name))) continue
  const path = binary(name)
  assert.deepEqual(build(source(name), host), read(path))
  const result = run(path, Buffer.alloc(0), ret)
  if (name === "hello") assert.equal(string(result.stdout), "Jalium\n")
  if (name === "frames") {
    run(path, Buffer.from([3,65,66,67,198,1,88,0,0,0]), 2)
    run(path, Buffer.from([2,1]), 65)
  }
  if (process.platform === "darwin") run("/usr/bin/codesign", "", 0, ["--verify","--strict",path])
}
const copy = build(source("copy"), "wasm32")
for (const length of [0, 1, 4095, 4096, 4097, 65536, 1048579]) {
  const data = Buffer.alloc(length)
  for (let i = 0; i < length; i++) data[i] = i & 255
  assert.deepEqual(execute(copy, data), [0, data])
  if (existsSync(binary("copy"))) assert.deepEqual(run(binary("copy"), data).stdout, data)
}
console.log("ok  range I/O, exact and partial blocks, all byte values")
await verifyObjects({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifyRecords({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifyModules({ ...suite, directCompile, seedCompile, selfWasm, nativeCompiler })
await verifyStdlib({directCompile, seedCompile, selfWasm, format})
await verifyLayouts({all, nativeCompiler, selfWasm, directCompile, execute})
await verifySessions({ all, nativeCompiler, selfWasm, directCompile, execute, compilerSource })
await verifyLinearEntry({all,nativeCompiler,selfWasm,directCompile,execute})
await verifyScalarCalls({all,nativeCompiler,selfWasm,directCompile})
await verifyContinuations({all,nativeCompiler,selfWasm,directCompile})
await verifyContinuity({selfWasm, nativeCompiler, directCompile})
console.log("ok  worker full builds, edits, checkout, settlement, budget, clip, pipeline, pickup, capacity, reel and recovery",
  await verifyWebWorker(selfWasm,{checkout:source("checkout"),settlement:source("settlement"),budget:source("budget"),clip:source("clip"),pipeline:source("pipeline"),pickup:source("pickup"),capacity:source("capacity"),reel:source("reel")}))
verifyMachines({ ...suite, seeds, compilerSource, compiler, j0, listing, deep:process.argv.includes("--deep") })
assert.deepEqual(tree(), original)
console.log("ok  available native samples, Wasm self-rebuild, unchanged project file list")
