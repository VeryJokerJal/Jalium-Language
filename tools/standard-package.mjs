// Offline Std2 encoder. Paths in package sources are relative to Std.
// Only the module header and top-level catalogue declarations are read here.
// The compiler remains responsible for parsing the selected module bodies.
import {strict as assert} from "node:assert"
import {createHash} from "node:crypto"

const identifier = /^[A-Za-z_]\w{0,126}$/
function checkPath(path) {
  assert(path.split(".").every(part => identifier.test(part)), "Invalid module path "+path)
}

// Mirror sdk/pack-buffer.jal. Preserve line numbers, token boundaries
// and literal contents. Use one tab for a top-level declaration so
// catalogue extraction can still distinguish it from an inner line.
export const compact=bytes=>Buffer.from(bytes.toString().split("\n").map(line=>{
  if(/^ +\/\//.test(line))return ""
  if(line==="    }")return "}"
  if(/^    [A-Za-z_]/.test(line))return "\t"+line.slice(4)
  if(!line.startsWith("        "))return line
  const text=line.replace(/^ +/,"")
  if(/["']|\/\//.test(text))return text
  return text.replace(/([\w)\]]) (=>|->|[=!<>]=|=) /g,"$1$2")
    .replace(/([,;{]) /g,"$1").replace(/ (?=[{}])/g,"")
}).join("\n"))

function describe(bytes) {
  const text = bytes.toString()
  const match = /^module ([\w.]+) \{\n/.exec(text)
  assert(match && text.endsWith("}\n") && !bytes.includes(0) && Buffer.from(text).equals(bytes),
    "Invalid Std module source")
  const path = match[1]
  checkPath(path)
  const key = "Std."+path
  const body = bytes.subarray(match[0].length-2)
  const header = Buffer.from("module "+path+" "+body.length)
  const dependencies=[], records=[], functions=[], members=new Set()
  for (const raw of text.split("\n").slice(1,-2)) {
    const line = raw.startsWith("\t") ? "    "+raw.slice(1) : raw
    if (!/^    [A-Za-z_]/.test(line)) continue
    const dep = /^    use ([\w.]+);$/.exec(line)
    if (dep) {
      checkPath(dep[1])
      dependencies.push("Std."+dep[1])
      continue
    }
    const record = /^    record (\w+)\(/.exec(line)
    const fn = /^    (\w+\([^)]*\)\??(?: (?:noalloc|pure))?)(?: \[.*?\])?\s*=/.exec(line)
    const storage = /^    (?:buffer|list) (\w+)\[/.exec(line)
    const constant = /^    (\w+)\s*=/.exec(line)
    const name = record?.[1] ?? storage?.[1] ?? constant?.[1] ?? /^    (\w+)\(/.exec(line)?.[1]
    assert(name, key+" "+line.slice(0,80))
    members.add(name)
    if (name.startsWith("_")) continue
    if (record) records.push(name)
    else if (fn) functions.push(fn[1])
    else assert(storage || constant, key+" "+line.slice(0,80))
  }
  const capabilities = ({
    "IO.Console":["byte-io"], "IO.File":["file-read","file-write","file-seek","file-flush","file-publish","file-info","file-resize"],
    "IO.Directory":["directory"], "IO.Stream":["file-read","file-write","file-seek","file-flush","file-info","file-resize"], Time:["monotonic","wall-clock"],
    Tasks:["monotonic"], Threading:["monotonic","timer"],
    "Net.Tcp":["tcp-listen","tcp-connect","monotonic"], "Net.Dns":["tcp-connect","monotonic"],
    "Net.Http":["tcp-listen","tcp-connect","monotonic"],
    System:["platform","timer","input-event","arguments","environment"], Diagnostics:["platform"]
  })[path] ?? []
  const info = {dependencies,records,functions,capabilities,bytes:body.length}
  return {key,header,body,members,info}
}

// Select the transitive closure before copying payloads. Keep record order
// deterministic regardless of which entry points requested a dependency.
export function packStandard(sources, roots) {
  const entries = new Map()
  for (const source of sources) {
    const record=describe(source)
    assert(!entries.has(record.key), "Duplicate module "+record.key)
    entries.set(record.key,record)
  }
  const visiting=new Set(), selected=new Set()
  function visit(key) {
    const entry=entries.get(key)
    assert(entry, "Missing dependency "+key)
    assert(!visiting.has(key), "Cyclic dependency "+key)
    if (selected.has(key)) return
    visiting.add(key)
    for (const dep of entry.info.dependencies) visit(dep)
    visiting.delete(key)
    selected.add(key)
  }
  for (const key of roots ?? entries.keys()) visit(key)
  assert(selected.size, "Empty Std package")
  const modules = Object.create(null), chunks=[]
  for (const {key,header,body,members,info} of entries.values()) {
    if (!selected.has(key)) continue
    for (const name of members)
      assert(!selected.has(key+"."+name), "Ambiguous Std member and module "+key+"."+name)
    modules[key]=info
    chunks.push(header,body)
  }
  // Detect truncated or accidentally modified distributions. Not a signature.
  let checksum=0
  for (const chunk of chunks) for (const byte of chunk) checksum=(checksum*31+byte)>>>0
  const bytes=Buffer.concat([Buffer.from("Std2\n"+checksum+"\n"),...chunks])
  const catalogue={
    format:"Std2", milestone:"M13", compatibility:"docs/stdlib-m13.md",
    bytes:bytes.length, sha256:createHash("sha256").update(bytes).digest("hex"),
    unicode:"17.0.0", modules
  }
  return {bytes,catalogue}
}

export function unpack(bytes){
  const header=/^Std2\n\d+\n/.exec(bytes.subarray(0,32).toString())
  assert(header,"Expected a Std2 package")
  const sources=[]
  for(let i=header[0].length;i<bytes.length;){
    const end=bytes.indexOf(123,i)
    assert(end>i,"Missing module body")
    const match=/^module ([\w.]+) (\d+)$/.exec(bytes.toString("utf8",i,end))
    assert(match,"Invalid module record")
    i=end+Number(match[2])
    assert(i>end&&i<=bytes.length,"Invalid module size")
    sources.push(Buffer.concat([Buffer.from("module "+match[1]+" "),bytes.subarray(end,i)]))
  }
  assert(packStandard(sources).bytes.equals(bytes),"Invalid Std2 package")
  return sources
}
