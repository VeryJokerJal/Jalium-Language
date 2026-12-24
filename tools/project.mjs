// Node hosts share the CLI's input selection. Dependency discovery belongs
// to jalc. Supplying a single path must never pull in sibling programs.
import {execFileSync} from "node:child_process"
import {existsSync,readFileSync, readdirSync, statSync} from "node:fs"
import {fileURLToPath} from "node:url"
import {dirname, join} from "node:path"
import {projectPaths, projectSource} from "../web/compiler.mjs"

function manifestFiles(input) {
  const bytes=readFileSync(input)
  if(!/^(?:\s|\/\/[^\n]*\n)*project(?:\s|\/\/)/u.test(bytes.toString("utf8")))
    return projectPaths(bytes).map(n=>join(dirname(input),n))
  // Optional interop and UI tools reuse the SDK's native resolver.
  const platform={darwin:"macos",win32:"windows",linux:"linux"}[process.platform]
  const suffix=process.platform==="win32"?".exe":""
  const cli=fileURLToPath(new URL(`../bin/sdk/${platform}-${process.arch}/bin/jal${suffix}`,import.meta.url))
  if (!existsSync(cli)) throw Error("Build the native SDK to read declarative projects")
  const list=execFileSync(cli,["sources",input],{encoding:"utf8",maxBuffer:32<<20})
  return list.trimEnd().split(/\r?\n/)
}

export function readProject(input, direct = true) {
  const paths = statSync(input).isDirectory()
    ? readdirSync(input).filter(n => !n.startsWith(".") && n.endsWith(".jal"))
      .sort((a,b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).map(n => join(input,n))
    : input.endsWith(".jalproj")
      ? manifestFiles(input) : [input]
  if (paths.length === 1) return {header:Buffer.alloc(0), bytes:readFileSync(paths[0]), files:[]}
  return projectSource(paths.map(path => ({path, source:readFileSync(path)})), direct)
}
