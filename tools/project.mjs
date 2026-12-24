// Node hosts share the CLI's input selection. Dependency discovery belongs
// to jalc. Supplying a single path must never pull in sibling programs.
import {readFileSync, readdirSync, statSync} from "node:fs"
import {dirname, join} from "node:path"
import {projectPaths, projectSource} from "../web/compiler.mjs"

export function readProject(input, direct = true) {
  const paths = statSync(input).isDirectory()
    ? readdirSync(input).filter(n => !n.startsWith(".") && n.endsWith(".jal"))
      .sort((a,b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).map(n => join(input,n))
    : input.endsWith(".jalproj")
      ? projectPaths(readFileSync(input)).map(n => join(dirname(input),n)) : [input]
  if (paths.length === 1) return {header:Buffer.alloc(0), bytes:readFileSync(paths[0]), files:[]}
  return projectSource(paths.map(path => ({path, source:readFileSync(path)})), direct)
}
