// Optional host linker. As for jal run, read a complete project and send
// a single in-memory request. No generated source is saved in the project.
import fs from "node:fs"
import {tmpdir} from "node:os"
import {basename,dirname,join,resolve} from "node:path"
import {fileURLToPath} from "node:url"
import {spawnSync} from "node:child_process"
import {joinSources,mayUseStandard,projectPaths,standardHeader,targets} from "../web/compiler.mjs"
import {runImage} from "./pipe.mjs"
import {adapter,header,readModule} from "./c-abi.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const host = `${({darwin:"macos",win32:"windows",linux:"linux"})[process.platform]}-${process.arch}`
const triples = {
  "macos-arm64":"arm64-apple-macos11", "macos-x64":"x86_64-apple-macos11",
  "linux-arm64":"aarch64-linux-gnu", "linux-x64":"x86_64-linux-gnu",
  "windows-arm64":"aarch64-pc-windows-msvc", "windows-x64":"x86_64-pc-windows-msvc"
}

function fail(message,status=64) {
  throw Object.assign(Error(message),{status})
}
function source(file) {
  if (fs.statSync(file).isDirectory()) {
    const names = fs.readdirSync(file).filter(name=>!name.startsWith(".") && name.endsWith(".jal"))
      .sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b)))
    return joinSources(names.map(name=>fs.readFileSync(join(file,name))))
  }
  if (file.endsWith(".jalproj")) {
    return joinSources(projectPaths(fs.readFileSync(file)).map(name=>fs.readFileSync(join(dirname(file),name))))
  }
  return fs.readFileSync(file)
}

async function compile(file,target,release) {
  const compiler = join(root,"bin",process.platform==="win32"?"jalc.exe":"jalc")
  if (!fs.existsSync(compiler)) fail("C ABI builds require the self-hosted compiler. Run bootstrap/self.",69)
  const input = source(file), std = join(root,"stdlib/Std.jalpkg")
  const request = [Buffer.from((release?"RF":"F")+targets[target]),input]
  if (mayUseStandard(input)) request.unshift(standardHeader(fs.existsSync(std)?fs.readFileSync(std):undefined))
  const result = await runImage(compiler,[],Buffer.concat(request),{maxBuffer:24*1024*1024})
  if (result.status) fail((result.stdout.toString()+result.stderr).trim() ||
    "bin/jalc exited with status "+result.status+" while compiling the C ABI module",result.status)
  return readModule(result.stdout,target)
}

function ensureNew(path) {
  if (fs.lstatSync(path,{throwIfNoEntry:false})) fail("Destination already exists: "+path,73)
  if (!fs.statSync(dirname(path)).isDirectory()) fail("Invalid destination: "+path,73)
}

async function main([action,file,...options]) {
  let target=host, out, declarations, shared=false, object=false, release=false, cpp=false
  const run = action==="run", links=[]
  while (options.length) {
    const arg=options.shift()
    if (run && arg==="--") break
    if (arg==="--ffi") continue
    if (arg==="--release") { release=true; continue }
    if (arg==="--shared" && !run) { shared=true; continue }
    if (arg==="--object" && !run) { object=true; continue }
    if (arg==="--cxx") { cpp=true; continue }
    if (!options.length) fail("Unknown or incomplete option "+arg)
    const value=options.shift()
    if (arg==="-o" && !run && !out) out=resolve(value)
    else if (arg==="--header" && !run && !declarations) declarations=resolve(value)
    else if (arg==="--target" && !run) target=value
    else if (arg==="--link") {
      const path=resolve(value)
      if (!fs.statSync(path).isFile()) fail("Expected a link input: "+path,66)
      links.push(path)
      if (/\.(cpp|cxx|cc|C|c\+\+)$/.test(path)) cpp=true
    } else fail("Invalid option "+arg)
  }
  if (!Object.hasOwn(triples,target)) fail("C ABI builds require a native target")
  if (object && (shared || links.length)) fail("Use --object without --shared or --link")
  if (!run && !out) fail("Specify -o NEW_FILE")
  if (out) ensureNew(out)
  if (declarations) {
    ensureNew(declarations)
    if (declarations===out) fail("Use separate paths for --header and -o")
  }
  const mod=await compile(file,target,release)
  if (mod.cpp) cpp=true
  if (shared && mod.main) fail("A shared library must omit main",65)
  if (!object && !shared && !mod.main) fail("Expected main for an executable. Use --shared or --object for exports.",65)
  const cross = target!==host
  const driver = (cpp?process.env.CXX:process.env.CC) || (cross || process.platform==="win32"
    ? (cpp?"clang++":"clang") : (cpp?"c++":"cc"))
  const flags = [release?"-O2":"-O0"]
  if (cross && /clang/i.test(basename(driver))) flags.push("--target="+triples[target])
  if (!mod.windows) flags.push("-fPIC")
  if (object) flags.push("-c")
  if (shared) {
    flags.push(mod.mac?"-dynamiclib":"-shared")
    if (mod.mac) flags.push("-Xlinker","-install_name","-Xlinker",out)
    if (!mod.mac && !mod.windows) flags.push("-Wl,-z,defs")
  }
  // Restrict the wrapper's language to stdin. Preserve each input's language,
  // even when the C++ driver links a mixed C / C++ application.
  flags.push("-x",mod.cpp?"c++":"c","-")
  for (const path of links) flags.push("-x",path.endsWith(".c")?"c":"none",path)
  const temp=fs.mkdtempSync(join(tmpdir(),"jal-link-"))
  try {
    const product=join(temp,run?(mod.windows?"app.exe":"app"):basename(out))
    const result=await runImage(driver,[...flags,"-o",product],Buffer.from(adapter(mod)),{maxBuffer:16*1024*1024})
    if (result.stderr.length) process.stderr.write(result.stderr)
    if (result.stdout.length) process.stderr.write(result.stdout)
    if (result.status) fail("C ABI link failed",result.status)
    if (run) {
      const child=spawnSync(product,options,{stdio:"inherit"})
      if (child.error) throw child.error
      process.exitCode=child.status??70
    } else {
      fs.copyFileSync(product,out,fs.constants.COPYFILE_EXCL)
      if (declarations) {
        try { fs.writeFileSync(declarations,header(mod),{flag:"wx"}) }
        catch (error) { fs.unlinkSync(out); throw error }
      }
    }
  } finally {
    fs.rmSync(temp,{recursive:true,force:true})
  }
}

try { await main(process.argv.slice(2)) }
catch (error) {
  console.error(error.message)
  process.exitCode=error.status??(error.code==="ENOENT"?66:1)
}
