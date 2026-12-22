// Count code bytes and actually executed instructions on fixed workloads.
// Count one simulated ISA step per instruction, including REP MOVSB and STOSD.
// node tools/instructions.mjs [--objects] [--dev] [--summary] [--json]
import {strict as assert} from "node:assert"
import {readFileSync as read, readdirSync} from "node:fs"
import {fileURLToPath} from "node:url"
import {joinSources, openCompiler} from "../web/compiler.mjs"
import {separateEquations} from "../tests/reel.mjs"
import {machine} from "../tests/isa/host.mjs"

process.chdir(fileURLToPath(new URL("../",import.meta.url)))
const compile=await openCompiler(read("bin/jalc.wasm"))
const examples=["answer","gcd","basics","sum","frames","resync","documents","timeline","orders"]
const inputs=[
  [],[],[],"100\n",[3,65,66,67,198,1,88,0,0,0],[3,165,2,7,65,66,140,165,0,8,8],
  "A=北京北北京北\nB*北京北\n/AB\n北京北\n文\n?\n-\n?\n+\n>\n",
  "A 0 1 10 100 25\nS 0 30 5\nP\nU\nP\nR\nP\n",
  [5,43,65,3,43,66,4,43,65,3,45,65,45,65,43,67,5]
]
const snippets = new Map()
if(process.argv.includes("--objects")) {
  const counter="object Counter(n){value()=n;add(k)->{n->n+k;}}"
  snippets.set("counter",counter+"main=Counter(40).add(2).value();")
  snippets.set("projection","object Size(x,y){width()=x;}main=Size(42,0).width();")
  snippets.set("dynamic",counter+"main=Counter(read).add(2).value();")
  snippets.set("identity","object Empty(x){identity()->{}value()=x;}main=Empty(42).identity().value();")
  const prices="object Flat(n){cost(k)=n;}object Meter(base,step){cost(k)=base+step*k;}role Price=Flat|Meter;"
  snippets.set("known-role",prices+"main=Price(Meter(12,3)).cost(10);")
  const fields=Array.from({length:64},(_,i)=>"x"+i)
  snippets.set("wide","object Row("+fields+"){middle()=x32;}make()=Row("+
    fields.map((_,i)=>10+i)+");main=make().middle();")
  const slots=Array.from({length:127},(_,i)=>"k"+i)
  snippets.set("wide-edit","object Tuple("+slots+"){get()=k126;bump()->{k126->k126+1;}}"+
    "main={t:=Tuple("+slots.map((_,i)=>i===126?"read":i)+");edit t.bump();t.get();}")
  snippets.set("scalar","main=read+1;")
  // Use 126 words so this source fits even with an extra slot for
  // an unevaluated address. The last field has its own initial value.
  const row=slots.slice(0,126)
  snippets.set("wide-row","object W("+row+"){last()=k125;bump()->{k125->k125+1;}}"+
    "buffer rows[2]:W;main={rows[1]->W("+row.map((_,i)=>i===125?41:17)+
    ");edit rows[1].bump();rows[1].last();}")
  // The subscript is known only after input. Reserve two words for the
  // input and its checked address in the unoptimized program.
  const dynamic=slots.slice(0,125)
  snippets.set("wide-index","object W("+dynamic+"){last()=k124;bump()->{k124->k124+1;}}"+
    "buffer rows[2]:W;main={i=read;rows[1]->W("+dynamic.map((_,i)=>i===124?41:17)+
    ");edit rows[i].bump();rows[i].last();}")
  snippets.set("row-end","object Clip(lane,start,ticks,offset){end()=start+ticks;}"+
    "buffer clips[2]:Clip;main={i=read;clips[1]->Clip(7,20,22,4);clips[i].end();}")
  // Same Clip, with each method restating the equation. Keep its
  // shared guards as well, so earlier returns are still checked.
  const spelled=read("examples/clip.jal","utf8")
    .replace("keep start -> at, frames -> ?;", "keep (start -> at) + (frames -> ?) * ticks else fail 41;")
    .replace("keep frames -> n, start -> ?;", "keep (start -> ?) + (frames -> n) * ticks else fail 41;")
    .replace("keep frames -> n, ticks -> ?;", "keep start + (frames -> n) * (ticks -> ?) else fail 41;")
  assert.equal(spelled.match(/else fail 41;/g).length,4)
  snippets.set("clip-expanded",spelled)
  const localReel=read("examples/reel.jal","utf8").split("main noalloc")[0]+
    "main noalloc={r:=Reel(100,15,4,3,15);edit r.trim(108)?;edit r.resize(12)?;"+
    "edit r.reserve(33)?;r.count()+r.available();}"
  snippets.set("reel-copy",localReel.replaceAll("edit r.","r->r."))
  snippets.set("reel-edit",localReel)
  snippets.set("reel-expanded",separateEquations(read("examples/reel.jal","utf8")))
  examples.length=inputs.length=0
  examples.push(...snippets.keys(),"accounts","warehouse","quotes","settlement","checkout","budget","clip","pipeline","pickup","capacity","reel")
  const data={"dynamic":[40],"wide-edit":[41],"scalar":[41],"wide-index":[1],"row-end":[1]}
  for(const name of examples)inputs.push(data[name]??[])
}
const release=!process.argv.includes("--dev")
const targets=["linux-arm64","linux-x64","macos-arm64","macos-x64","windows-arm64","windows-x64"]
const rows=[]
for(const [index,name] of examples.entries()) {
  const dir="examples/"+name
  const text=snippets.get(name)??(name==="orders"?
    joinSources(readdirSync(dir).filter(n=>n.endsWith(".jal")).sort().map(n=>read(dir+"/"+n))):
    read(dir+".jal"))
  const input=Buffer.from(inputs[index])
  let offset=0
  const out=[]
  const env={read:()=>input[offset++]??256,write:n=>out.push(n&255)}
  const wasm=compile(text,"wasm32",{release})
  const runner=new WebAssembly.Instance(new WebAssembly.Module(wasm),{env})
  const status=runner.exports.main()>>>0
  if(name==="clip"||name==="clip-expanded") {
    assert.equal(status,0,name)
    assert.equal(Buffer.from(out).toString(),"12\n15\n128\n6\n41\n112\n8\n6\n",name)
  } else if(name==="reel"||name==="reel-expanded") {
    assert.equal(status,0,name)
    assert.equal(Buffer.from(out).toString(),"12\n24\n15\n36\n128\n52\n112\n12\n24\n",name)
  } else if(name==="capacity") {
    assert.equal(status,0,name)
    assert.equal(Buffer.from(out).toString(),"50\n60\n43\n51\n43\n57\n",name)
  } else if(name==="pickup") {
    assert.equal(status,0,name)
    assert.equal(Buffer.from(out).toString(),"3\n12\n43\n3\n0\n12\n0\n3\n0\n",name)
  } else if(name==="pipeline") {
    assert.equal(status,0,name)
    assert.equal(Buffer.from(out).toString(),"85\n75\n44\n80\n90\n85\n15\n",name)
  } else if(snippets.has(name))assert.equal(status,42,name)
  for(const target of targets) {
    const image=Buffer.from(compile(text,target,{release}))
    const bytes=target.startsWith("linux")?image.length-256:image.readUInt32LE(target.startsWith("macos")?216:400)
    const run=machine(target,image)(input)
    assert.equal(run.status,target.startsWith("windows")?status:status&255,target+" "+name)
    assert.deepEqual(run.stdout,Buffer.from(out))
    rows.push({name,target,bytes,steps:run.steps,file:image.length,wasm:wasm.length})
  }
}
const table=process.argv.includes("--summary")?targets.map(target=>{
  const totals={target,bytes:0,steps:0,file:0,wasm:0}
  for(const row of rows)if(row.target===target) {
    for(const key of ["bytes","steps","file","wasm"])totals[key]+=row[key]
  }
  return totals
}):rows
if(process.argv.includes("--json"))console.log(JSON.stringify(table))
else console.table(table)
