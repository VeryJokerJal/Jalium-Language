// External test observer only. A private HTTPS endpoint and test CA exist
// for this process only. SDK subprocesses cannot run Node, Python or curl.
import assert from "node:assert/strict"
import {execFile, execFileSync, spawn} from "node:child_process"
import {promisify} from "node:util"
import {once} from "node:events"
import {createServer} from "node:https"
import {join,resolve} from "node:path"
import {tmpdir} from "node:os"
import {readFileSync as read, writeFileSync as write, existsSync, mkdtempSync, rmSync, renameSync, mkdirSync} from "node:fs"
const kit=resolve(process.argv[2])
const android=process.argv[3] && read(process.argv[3])
const jal=join(kit,"bin/jal")
const dir=mkdtempSync(join(tmpdir(),"jal-sdk-https-"))
const state=join(dir,"state"), cert=join(dir,"ca.pem")
const env={HOME:dir,JALIUM_SDK_STATE:state,PATH:join(dir,"no-tools"),JALIUM_CA_BUNDLE:cert}
const exec=promisify(execFile)
const opts={env,cwd:dir,timeout:18000}
const run=async(...args)=>(await exec(jal,args,opts)).stdout.trim()
const bad=async(pattern,...args)=>assert.rejects(run(...args),e=>pattern.test(e.stderr))
const app="App/App.jalproj", lock="App/App.jal.lock", id="Acme.Json"
let server
const cwd=process.cwd()
try {
  process.chdir(dir)
  write("test.cnf","[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=localhost\n[ext]\nsubjectAltName=DNS:localhost\nbasicConstraints=critical,CA:TRUE\n")
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1",
    "-keyout","key.pem","-out",cert,"-config","test.cnf"],{stdio:"ignore"})
  mkdirSync("feed")
  await run("new","library","Json")
  const publish=async(v,n)=>{
    write("Json/src/Json.jal","module Json { value() = "+n+"; }\n")
    await run("pack","Json/Json.jalproj","--id",id,"--version",v,"--kind","source","-o","feed/"+id+"-"+v+".jalpkg")
    await run("source","index","feed")
  }
  await publish("1.8.0",18)
  const log=[]
  let mode="ok",started
  server=createServer({key:read("key.pem"),cert:read(cert)},(req,res)=>{
    const leaf=req.url.slice(1)
    log.push(leaf)
    if (!/^[\w.-]+$/.test(leaf) || !existsSync("feed/"+leaf)) { res.writeHead(404); res.end(); return }
    if (leaf==="android.jalpack") {
      if (mode==="wait") { res.writeHead(200);res.write(android.subarray(0,256));started();return }
      if (mode==="short") { res.end(android.subarray(0,1234));return }
    }
    if (leaf.endsWith(".jalpkg")) {
      if (mode==="retry") { mode="ok"; res.writeHead(503); res.end(); return }
      if (mode==="wait") { res.writeHead(200); res.write("JPK1"); started(); return }
      if (mode==="bad") { res.end(read("feed/Acme.Json-1.8.0.jalpkg")); return }
    }
    res.end(read("feed/"+leaf))
  })
  server.listen(0,"127.0.0.1")
  await once(server,"listening")
  const port=server.address().port
  if (android) {
    write("feed/android.jalpack",android)
    const args=["sdk","install","android","https://localhost:"+port+"/android.jalpack"]
    await bad(/offline/, ...args, "--offline")
    assert.equal(log.length,0)
    await run(...args)
    const file=join(state,"components",(await run("--version")).split(" ").at(-1),"android.jalpack")
    assert.deepEqual(read(file),android)
    mode="short"
    await bad(/SHA-256/, ...args)
    assert.deepEqual(read(file),android)
    mode="wait"
    const progress=new Promise(resolve=>{ started=resolve })
    const child=spawn(jal,args,opts)
    const result=once(child,"exit")
    await Promise.race([progress,result.then(()=>assert.fail("download exited before interruption"))])
    child.kill("SIGKILL")
    assert.equal((await result)[1],"SIGKILL")
    assert.deepEqual(read(file),android)
    mode="ok"
    await run(...args)
    assert.deepEqual(read(file),android)
    assert.match(await run("sdk","list"),/android installed/)
    console.log("ok  HTTPS component offline refusal, truncation, killed download, old bytes intact and retry")
  }
  await run("source","add","official","https://localhost:"+port)
  await run("source","add","other","https://127.0.0.1:"+port)
  await bad(/without credentials/,"source","add","bad","https://user:secret@localhost")
  await bad(/HTTPS/,"source","add","bad","http://localhost:"+port)
  await run("new","console","App")
  const initial=read(app)
  await assert.rejects(exec(jal,["add","package",app,id,"1.x"],{...opts,env:{...env,JALIUM_CA_BUNDLE:""}}),
    e=>/certificate|TLS/.test(e.stderr))
  assert.deepEqual(read(app),initial)
  assert(!existsSync(lock))
  await run("add","package",app,id,"1.x")
  const saved=read(lock),manifest=read(app)
  assert(!saved.includes("localhost") && !saved.includes(dir))
  await bad(/certificate|TLS/,"source","bind",app,"Acme.*","other")
  assert.deepEqual(read(lock),saved)
  assert.deepEqual(read(app),manifest)
  console.log("ok  untrusted CA and hostname mismatch rejected, binding rollback")
  write("App/src/main.jal","use Json; main={print Json.value();0;}\n")
  const clear=()=>rmSync(join(state,"packages"),{recursive:true,force:true})
  clear()
  log.length=0
  await bad(/offline.*Acme.Json/,"build",app,"--offline")
  assert.equal(log.length,0)
  mode="retry"
  await run("build",app,"-o","first")
  assert.deepEqual(log,["Acme.Json-1.8.0.jalpkg","Acme.Json-1.8.0.jalpkg"])
  assert.equal(execFileSync("./first",{encoding:"utf8"}).trim(),"18")
  assert.deepEqual(read(lock),saved)
  console.log("ok  cold locked HTTPS build retries 503, no index request, unchanged lock")
  await publish("1.9.0",19)
  const index="feed/Acme.Json.jalindex",valid=read(index,"utf8")
  write(index,valid.replace(/1\.9\.0 [a-f0-9]+/,"1.9.0 "+"0".repeat(64)))
  await bad(/SHA-256/,"upgrade",app,id,"1.9.0")
  assert.deepEqual(read(lock),saved)
  assert.deepEqual(read(app),manifest)
  write(index,valid)
  mode="bad"
  await bad(/identity mismatch/,"upgrade",app,id)
  assert.deepEqual(read(lock),saved)
  mode="wait"
  const pending=new Promise(resolve=>{started=resolve})
  const child=spawn(jal,["upgrade",app,id,"1.9.0"],opts)
  const end=once(child,"exit")
  await Promise.race([pending,end.then(()=>{throw Error("no download started")})])
  child.kill("SIGINT")
  await end
  assert.deepEqual(read(lock),saved)
  assert.deepEqual(read(app),manifest)
  mode="ok"
  assert.equal(await run("run",app),"18")
  await run("upgrade",app,id)
  assert.equal(await run("run",app),"19")
  console.log("ok  wrong digest and identity, cancellation, retry, explicit update")
  const current=read(lock)
  const sha=current.toString().split(" ")[3]
  const cached=join(state,"packages","official",id,"1.9.0",sha+".jalpkg")
  write(cached,"broken")
  await bad(/SHA-256/,"check",app,"--offline")
  await run("restore",app)
  assert.deepEqual(read(cached),read("feed/Acme.Json-1.9.0.jalpkg"))
  await new Promise(resolve=>server.close(resolve))
  server=null
  await run("build",app,"-o","second")
  assert.equal(execFileSync("./second",{encoding:"utf8"}).trim(),"19")
  assert.equal(await run("run",app,"--offline"),"19")
  renameSync(cached,cached+".saved")
  await bad(/Acme.Json@1\.9\.0.*HTTPS.*official/,"build",app,"-o","third")
  assert(!existsSync("third"))
  assert.deepEqual(read(lock),current)
  console.log("ok  corrupt cache rejected offline and repaired online, server stopped, cached build works, cold build fails")
} finally {
  if (server) { server.close(); server.closeAllConnections() }
  process.chdir(cwd)
  rmSync(dir,{recursive:true,force:true})
}
