// Check the project and the UI command's directory shortcut independently
// of the generator. The catalogue and Gallery have separate entry points.
import assert from "node:assert/strict"
import {mkdirSync,mkdtempSync,readFileSync,readdirSync,rmdirSync,unlinkSync,writeFileSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {fileURLToPath} from "node:url"
import {openCompiler,projectPaths,joinSources} from "../web/compiler.mjs"
import {sceneSource} from "../tools/ui-scene.mjs"

const root=fileURLToPath(new URL("../",import.meta.url))
const read=name=>readFileSync(join(root,name))
const paths=projectPaths(read("gallery.jalproj"))
assert.equal(paths.length,new Set(paths).size)
assert.equal(paths.at(-1),"gallery/app/main.jal")
const catalogue="examples/ui/catalogue/"
const standalone=projectPaths(read("examples/ui/catalogue.jalproj")).map(n=>"examples/ui/"+n)
const shared=paths.filter(n=>n.startsWith(catalogue))
assert.deepEqual(standalone,[...shared,catalogue+"src/main.jal"])
assert.deepEqual(standalone.slice().sort(),readdirSync(join(root,catalogue,"src"))
  .filter(n=>n.endsWith(".jal")&&!n.startsWith(".")).sort().map(n=>catalogue+"src/"+n))
for(const path of paths)assert.doesNotMatch(path,/\/\d[^/]*\.jal$/)
const units=paths.map(read)
const source=Buffer.from(joinSources(units))
assert.equal(source.toString().match(/^main\s+noalloc\b/gm)?.length,1)
assert.ok(source.equals(sceneSource(join(root,"gallery.jalproj"))))
assert.ok(source.equals(sceneSource(join(root,"gallery"))))
const build=await openCompiler(read("bin/jalc.wasm"))
const options={stdlib:read("stdlib/Std.UI.jalpkg")}
assert.equal(build(units,"check",options).length,0)
const directorySource=sceneSource(join(root,catalogue))
assert.deepEqual(directorySource,sceneSource(join(root,"examples/ui/catalogue.jalproj")))
assert.equal(build(directorySource,"check",options).length,0)

// A manifest controls order, can include subfolders, and ignores stray
// files. With local .jal units, a directory retains its own meaning.
const temp=mkdtempSync(join(tmpdir(),"Jalium 多文件 "))
const dir=join(temp,"demo")
const files=[]
function put(file,text){
  writeFileSync(join(temp,file),text,{flag:"wx"})
  files.push(join(temp,file))
}
try{
  mkdirSync(dir)
  mkdirSync(join(dir,"src"))
  put("demo/src/z.jal","answer=42; // no final newline")
  put("demo/src/a.jal","main=answer;")
  put("demo/src/ignored.jal","main=0;")
  put("demo/.hidden.jal","main=0;")
  put("demo.jalproj","\uFEFFdemo/src/z.jal\r\n\r\ndemo/src/a.jal")
  const manifest=sceneSource(dir+".jalproj")
  assert.equal(Buffer.from(manifest).toString(),"answer=42; // no final newline\nmain=answer;")
  assert.deepEqual(sceneSource(dir),manifest)
  put("demo/main.jal","main=19;")
  assert.equal(Buffer.from(sceneSource(dir)).toString(),"main=19;")
  assert.deepEqual(sceneSource(dir+".jalproj"),manifest)
}finally{
  for(const f of files)unlinkSync(f)
  rmdirSync(join(dir,"src"))
  rmdirSync(dir)
  rmdirSync(temp)
}
console.log("ok",paths.length,"project units,",shared.length,"shared, separate mains, explicit order and UI directory shortcut")
