// Capture bytes once. A full run can outlive a build or an edit, so its
// result must refer to these inputs even if the working tree later changes.
import assert from "node:assert/strict"
import {readFileSync,readdirSync} from "node:fs"
import {createHash} from "node:crypto"
import {sceneSource} from "../tools/ui-scene.mjs"

export function libraryInputs(selected=[]){
  const hash=createHash("sha256")
  const capture=(name,data=readFileSync(new URL("../"+name,import.meta.url)))=>{
    hash.update(name+"\0"+Buffer.byteLength(data)+"\0").update(data)
    return data
  }
  const names=readdirSync(new URL("./",import.meta.url)).filter(name=>/^ui-.*\.jal$/.test(name)).sort()
  assert.ok(names.length)
  for(const name of selected)assert.ok(names.includes("ui-"+name+".jal"),"unknown UI test "+name)
  const cases=names.filter(name=>!selected.length||selected.includes(name.slice(3,-4)))
    .map(name=>[name,capture("tests/"+name)])
  const stdlib=capture("stdlib/Std.UI.jalpkg")
  const compiler=capture("bin/jalc.wasm"),bootstrap=capture("bin/j0.wasm"),seed=capture("bin/jalc.j0")
  const gallery=selected.length?null:capture("gallery",sceneSource(new URL("../gallery.jalproj",import.meta.url)))
  for(const path of ["tests/ui-library.mjs","tests/ui-suite.mjs","tests/isa/host.mjs","tests/isa/arm64.mjs",
    "tests/isa/x64.mjs","web/compiler.mjs","web/wasm-transport.mjs"])capture(path)
  return {cases,stdlib,compiler,bootstrap,seed,gallery,digest:hash.digest("hex")}
}
