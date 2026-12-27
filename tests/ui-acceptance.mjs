// A link in the checklist is a pointer to evidence. It must resolve to a
// real definition and, for JAL cases, a specific observable failure path.
import assert from "node:assert/strict"
import {execFileSync} from "node:child_process"
import {readFileSync} from "node:fs"
import {fileURLToPath} from "node:url"

const root=new URL("../",import.meta.url)
const read=path=>readFileSync(new URL(path,root),"utf8")
const doc=read("docs/ui-acceptance.md")
const sections={
  "1.1":7,"1.2":5,"1.3":9,"1.4":8,"1.5":9,
  "2.1":6,"2.2":6,"2.3":10,"2.4":6,
  "3.1":5,"3.2":7,"3.3":8,"3.4":10,"3.5":9,
  "4.1":9,"4.2":8,"4.3":8,
  "5.1":9,"5.2":19,"5.3":5,"5.4":24,"5.5":12,"5.6":9,"5.7":10,"5.8":10,"5.9":6,"5.10":23,
  "6.1":8,"6.2":8,"6.3":11,"6.4":8,
  "7.1":25,"7.2":14,"7.3":13,"7.4":18,"7.5":17,"7.6":7,"7.7":24,"7.8":11,"7.9":11,"7.10":14,"7.11":10,"7.12":8,"7.13":13,
  "8.1":17,"8.2":35,"8.3":17,"8.4":11,"8.5":12,"8.6":17,"8.7":14,"8.8":33,"8.9":28,"8.10":36,"8.11":17,"8.12":18,"8.13":38,"8.14":16,"8.15":15,"8.16":12,"8.17":17,"8.18":12,"8.19":12,"8.20":14,"8.21":22,"8.22":30,"8.23":12,"8.24":16,"8.25":19,
  "9.1":17,"9.2":7,"9.3":8,"9.4":7,"9.5":11,
  "10":9
}
const issues=new Set()
const paths=new Map()
const files=new Map()
for(const [,id,path] of doc.matchAll(/^\[([st]-[\w.-]+)\]: \.\.\/([\w./-]+)$/gm)){
  assert.ok(!paths.has(id)&&!path.includes(".."),id)
  paths.set(id,path)
  if(!files.has(path))files.set(path,read(path).replace(/\/\/[^\n]*/g,""))
}
const rows=new Set(),cases=new Set(),scripts=new Set()
for(const line of doc.split("\n")){
  if(!/^\| \d/.test(line))continue
  const fields=line.split(" | ")
  const name=fields[0].slice(2)
  const [section,num]=name.split("-")
  assert.ok(sections[section]&&num>0&&num<=sections[section]&&String(+num).padStart(2,"0")===num,name)
  assert.ok(!rows.has(name)&&fields.length===4&&fields[1].length>1,line)
  rows.add(name)
  const matches=[...fields[2].matchAll(/\[\x60([\w.-]+)\x60\]\[(s-[\w.-]+)\]/g)]
  assert.ok(matches.length,name+" missing source")
  for(const [,symbol,id] of matches){
    const path=paths.get(id)
    const [mod,fn]=symbol.split(".")
    if(/\.(mjs|hpp)$/.test(symbol)){
      assert.equal(path,symbol.endsWith(".mjs")?"ui/web/"+symbol:"ui/native/"+symbol)
    }else{
      assert.equal(path,"stdlib/ui/"+mod+".jal")
      if(fn&&!new RegExp("^    (?:export )?(?:record )?"+fn+"\\s*[(=:]","m").test(files.get(path)))
        issues.add(name+" unknown symbol "+symbol)
    }
  }
  const tests=[...fields[3].split("<br>")[0].matchAll(/\[\x60([\w.-]+)\x60\]\[(t-[\w.-]+)\](?: #([\d,-]+))?/g)]
  assert.ok(tests.length,name+" missing evidence")
  for(const [,test,id,codes] of tests){
    const path=paths.get(id)
    const script=/\.(mjs|py)$/.test(test)
    const prefix=test.startsWith("gallery-")?"tests/":"tests/ui-"
    assert.equal(path,prefix+test+(script?"":".jal"),name+" "+id)
    if(script){
      scripts.add(test)
      continue
    }
    cases.add(test)
    assert.ok(codes,name+" missing failure code")
    for(const part of codes.split(",")){
      const [a,b=a]=part.split("-").map(Number)
      assert.ok(a>0&&b>=a&&b<=65535,name+" "+part)
      for(let n=a;n<=b;n++)
        if(!new RegExp("=>\\s*"+n+"\\s*;").test(files.get(path)))
          issues.add(name+" missing "+test+" #"+n)
    }
  }
}
assert.equal(rows.size,Object.values(sections).reduce((x,y)=>x+y))
assert.equal(rows.size,1026)
if(issues.size){
  console.error([...issues].join("\n"))
  throw Error(issues.size+" invalid references")
}
console.log("ok ",rows.size,"requirements,",cases.size,"JAL cases,",scripts.size,"scripts, references checked")
const launch=(file,...args)=>execFileSync(process.execPath,[file,...args],
  {cwd:fileURLToPath(root),stdio:"inherit",windowsHide:true})
function checkPackages(){
  launch("tools/pack-ui.mjs","--check")
  launch("tools/pack-gallery.mjs","--check")
}
const [mode,log,...extra]=process.argv.slice(2)
if(mode==="--library-log"){
  assert.ok(log&&!extra.length)
  const result=readFileSync(log,"utf8")
  const tested=new Set([...result.matchAll(/^ok\s+(ui-[\w-]+\.jal) debug \+ release, seed \+ self, Wasm \+ 6 ISA observers\r?$/gm)].map(m=>m[1]))
  checkPackages()
  const {libraryInputs}=await import("./ui-suite.mjs")
  const {cases:all,digest}=libraryInputs()
  const stamps=[...result.matchAll(/^ok\s+Std\.UI snapshot ([\da-f]{64})\r?$/gm)]
  assert.equal(stamps.length,1,"Expected a single completed full run in "+log)
  assert.equal(stamps[0][1],digest,"Source or compiler changed since "+log)
  assert.equal(tested.size,all.length,"Different suite in "+log)
  assert.match(result,/^ok\s+all user buffer slots and full offline Gallery with Std\.UI/m)
  for(const [name] of all)assert.ok(tested.has(name),name+" missing from "+log)
  console.log("ok ",all.length,"JAL cases and Gallery in",log)
}else if(mode){
  assert.ok((mode==="--run"||mode==="--quick")&&!log,"expected --quick, --run or --library-log PATH")
  checkPackages()
  const suites=["coverage","package-render","subpixel","presenters","contours","bloom","theme-reference","decimal-reference","editor-history","grid-pattern",
    "grid-widths","grid-storage","grid-jobs","grid-volume","grid-viewport","sheet-inflate",
    "sheet","transfers","render"]
  for(const name of suites)launch("tests/ui-"+name+".mjs")
  for(const name of ["chart-motion","contrast","scroll","samples"])launch("tests/gallery-"+name+".mjs")
  if(mode==="--run")launch("tests/ui-library.mjs")
}
