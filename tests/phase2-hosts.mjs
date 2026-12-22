// Rebuild the frozen sources inside an offline browser and optional Linux containers.
import {readFileSync as read,writeFileSync} from "node:fs"
import {resolve,join} from "node:path"
import {spawnSync} from "node:child_process"
import {createHash} from "node:crypto"
import {targets} from "../web/compiler.mjs"
import assert from "node:assert/strict"
const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
const dir=resolve(process.argv[2])
const records=JSON.parse(read(join(dir,"images.json")))
const hosts={}
const sources=Object.fromEntries([...new Set(records.map(r=>r.app))].map(app=>[app,read(join(dir,app+".jal"),"utf8")]))
const browser=await chromium.launch({executablePath:process.env.JALIUM_BROWSER})
try{
  const page=await browser.newPage({offline:true})
  const code=read("web/compiler.mjs","utf8").replace(/^import .*wasm-transport.mjs".*$/m,()=>read("web/wasm-transport.mjs","utf8"))
  hosts.wasm32=await page.evaluate(async({code,compiler,sources,records})=>{
    const module=await import(URL.createObjectURL(new Blob([code],{type:"text/javascript"})))
    const build=await module.openCompiler(Uint8Array.from(atob(compiler),c=>c.charCodeAt(0)))
    const images={}
    for(const row of records){
      const start=performance.now()
      const bytes=build(sources[row.app],row.target,{release:row.type==="release"})
      images[row.relative]={ms:performance.now()-start,bytes:btoa(String.fromCharCode(...bytes))}
    }
    return {agent:navigator.userAgent,listener:typeof TCPServerSocket==="function",images}
  },{compiler:read("bin/jalc.wasm").toString("base64"),code,sources,records})
  for(const row of records){
    const obj=hosts.wasm32.images[row.relative]
    obj.sha256=createHash("sha256").update(Buffer.from(obj.bytes,"base64")).digest("hex")
    assert.equal(obj.sha256,row.sha256)
    delete obj.bytes
  }
  console.log(browser.version(),records.length,"offline web builds")
}finally{await browser.close()}

for(const [arch,image] of [["arm64",process.argv[3]],["x64",process.argv[4]]]){
  if(!image)continue
  const host="linux-"+arch
  const platform=arch==="x64"?"linux/amd64":"linux/arm64"
  const ops=[]
  // One isolated container per architecture. Compiler and inputs are read-only.
  for(const r of records){
    const option=(r.type==="release"?"R":"")+targets[r.target]
    ops.push("{ printf "+option+"; cat "+r.app+".jal; } | /compiler | sha256sum")
    if(r.target===host&&r.app==="orders")ops.push("timeout 15 bash /orders.sh ./"+r.relative)
    if(r.target===host&&r.app!=="orders"){
      const count={documents:3,timeline:2,frames:2}[r.app]
      for(let i=0;i<count;i++)ops.push("./"+r.relative+" <"+r.app+i+".in | cmp - "+r.app+i+".out")
    }
  }
  const result=spawnSync("docker",["run","--rm","--network=none","--pull=never","--read-only","--platform",platform,
    "-v",resolve("tests/phase2-orders.sh")+":/orders.sh:ro","-v",dir+":/data:ro","-v",resolve("bin/hosts",host,"jalc")+":/compiler:ro","-w","/data",
    "--entrypoint","/bin/bash",image,"-euo","pipefail","-c",ops.join("\n")],{encoding:"utf8",timeout:180000})
  assert.equal(result.status,0,result.stderr)
  const hashes=result.stdout.trim().split("\n").map(s=>s.split(" ")[0])
  assert.deepEqual(hashes,records.map(r=>r.sha256))
  hosts[host]={platform,image,tcpRuns:2,images:Object.fromEntries(records.map((r,i)=>[r.relative,{sha256:hashes[i]}]))}
  console.log(host,hashes.length,"Linux container builds and 14 fixture runs + 2 TCP services")
}
writeFileSync(join(dir,"hosts.json"),JSON.stringify(hosts,null,2)+"\n")
