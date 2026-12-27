// Keep reference names separate from published JAL APIs. Check both ends
// of the lookup table against the shipped catalogue and package metadata.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {scenarios} from "../tools/gallery-samples.mjs"
const read=name=>readFileSync(new URL("../"+name,import.meta.url),"utf8")
const rows=read("docs/ui-catalogue.tsv").trim().split(/\r?\n/).slice(1)
const directory=new Map(rows.map(line=>line.split("\t")))
assert.equal(directory.size,rows.length)
assert(![...directory.keys()].some(name=>name.startsWith("DevTools")),"Debugger views are not controls")
const programs=scenarios()
assert.deepEqual(new Set(programs.keys()),new Set(directory.keys()))
const {modules}=JSON.parse(read("stdlib/Std.UI.index.json"))
for(const name of ["View","Bars","Charts","Containers","ScrollViewer"]){
  const caps=modules["Std.UI."+name].capabilities
  for(const cap of ["pointer","keyboard","semantic-controls"])assert(caps.includes(cap),name+" "+cap)
}
const refs=new Set(),entries=new Set()
const list=col=>col.split("、").map(name=>{
  assert.match(name,/^\x60[\w.]+\x60$/)
  return name.slice(1,-1)
})
// Look only at executable code. The shared window loop calls Widgets and
// Layout for every program, and tutorial text may itself contain JAL.
function calls(body){
  const code=body.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/\/[^\n]*/g," ")
  const imports=new Map()
  for(const [,module,alias] of code.matchAll(/\buse Std\.UI\.(\w+)(?: as (\w+))?;/g)){
    imports.set(alias??module,module)
  }
  const used=new Set()
  for(const [,alias,fn] of code.matchAll(/\b(\w+)\.(\w+)\s*\(/g)){
    if(imports.has(alias))used.add(imports.get(alias)+"."+fn)
  }
  return used
}
let section
for(const line of read("docs/ui-library.md").split(/\r?\n/)){
  if(line.startsWith("## "))section=line.slice(3)
  if(!line.startsWith("| "+String.fromCharCode(96)))continue
  const [,names,functions,explanation,end]=line.split("|").map(x=>x.trim())
  assert.equal(end,"")
  assert.ok(explanation?.length>5,line)
  for(const name of list(names)){
    assert.equal(directory.get(name),section,name)
    assert(!entries.has(name),"duplicate "+name)
    const used=calls(programs.get(name).body)
    for(const fn of list(functions)){
      assert(fn.startsWith("View.")&&used.has(fn),name+" must call "+fn+" in its own example")
    }
    entries.add(name)
  }
  for(const member of list(functions)){
    const [module,symbol,...left]=member.split(".")
    assert.equal(left.length,0)
    assert.ok(symbol&&!symbol.startsWith("_"),member)
    assert.ok(modules["Std.UI."+module]?.functions.some(f=>f.startsWith(symbol+"(")),member)
    refs.add(member)
  }
}
assert.deepEqual(entries,new Set(directory.keys()))
console.log("ok",entries.size,"catalogue names and examples checked against",refs.size,"public Std.UI functions")
