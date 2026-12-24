// Isolated acceptance harness. Only the test runner uses Node and OpenSSL.
// All registry traffic is loopback HTTPS. No host credentials are opened.
import assert from "node:assert/strict"
import {spawn,spawnSync,execFileSync} from "node:child_process"
import {mkdtempSync,readFileSync as read,writeFileSync as write,rmSync,renameSync,existsSync,readdirSync,cpSync,chmodSync} from "node:fs"
import {tmpdir} from "node:os"
import {resolve,join} from "node:path"
import {request} from "node:https"
import {createInterface} from "node:readline"
import {once} from "node:events"
import {createHash} from "node:crypto"
import {fileURLToPath} from "node:url"

const cli=resolve(process.argv[2],"bin/jal")
const registry=fileURLToPath(new URL("../registry/bin/Release/net10.0/Jalium.Registry.dll",import.meta.url))
const work=mkdtempSync(join(tmpdir(),"jal-registry-"))
const cert=join(work,"cert.pem"),db=join(work,"server")
const env={HOME:work,JALIUM_SDK_STATE:join(work,"profile"),PATH:join(work,"no-tools"),JALIUM_CA_BUNDLE:cert}
const original=process.cwd()
let server,base
const sessions=new Map()
const digest=bytes=>createHash("sha256").update(bytes).digest("hex")
async function start(port=0) {
  const standalone=process.env.JALIUM_TEST_REGISTRY
  const args=[String(port),db,cert,"key.pem",cli,"review@test.invalid"]
  server=spawn(standalone||"dotnet",standalone?args:[registry,...args],{stdio:["ignore","pipe","inherit"]})
  const lines=createInterface({input:server.stdout})
  const timeout=setTimeout(()=>server.kill(),12000)
  try {
    const {value}=await lines[Symbol.asyncIterator]().next()
    assert.match(value??"",/^https:\/\/127\.0\.0\.1:\d+$/,"build registry in Release mode first")
    base=value
  } finally {clearTimeout(timeout); lines.close()}
}
async function stop() {
  if (!server) return
  const current=server
  server=null
  assert.equal(current.exitCode,null,"registry exited prematurely")
  assert.equal(current.signalCode,null,"registry terminated prematurely")
  const end=once(current,"exit")
  current.kill()
  const [code,signal]=await end
  assert.equal(code,0,"abnormal registry shutdown, signal="+signal)
}
function invoke(args,input="",failure=null,options={}) {
  const p=spawnSync(cli,args,{encoding:"utf8",input,timeout:30000,env,...options})
  assert.ifError(p.error)
  if (failure) {
    assert.notEqual(p.status,0,"expected failure for "+args.join(" "))
    assert.match(p.stderr,failure)
  } else assert.equal(p.status,0,args.join(" ")+" failed: "+p.stderr)
  return p.stdout.trim()
}
const run=(...args)=>invoke(args)
const bad=(re,...args)=>invoke(args,"",re)
function as(user,...args) {
  const failure=args[0] instanceof RegExp?args.shift():null
  return invoke([...args,"--session-stdin"],sessions.get(user)+"\n",failure)
}
function manage(user,...args) {
  const failure=args[0] instanceof RegExp?[args.shift()]:[]
  return as(user,...failure,"registry",...args)
}
function verify(name) {
  const email=name+"@test.invalid"
  const code=read(join(db,"mail",email+".code"),"utf8")
  const value=invoke(["verify",email,"--session-stdout"],code)
  assert.equal(value.length,129)
  sessions.set(name,value)
  invoke(["verify",email,"--session-stdout"],code,/403/)
}
function register(name,prefix) {
  run("register",name+"@test.invalid",prefix)
  verify(name)
}
function pack(id,v,n,flag=false,kind="portable") {
  write("Json/src/Json.jal","module Json { value()="+n+"; }\n")
  write("Json/Json.jalproj",'project Json { type=library; '+(flag?'resource "payload.sh";':'')+' }\n')
  const file=id+"-"+v+"-"+n+".jalpkg"
  run("pack","Json/Json.jalproj","--id",id,"--version",v,"--kind",kind,"-o",file)
  return file
}
function raw(path,body,user="",headers={}) {
  const method=body?"POST":"GET"
  if (body) headers["Content-Length"]=String(body.length)
  if (user) headers.Authorization="Bearer "+sessions.get(user).slice(65)
  return new Promise((ok,fail)=>{
    const req=request(base+path,{method,ca:read(cert),headers,timeout:15000},res=>{
      const parts=[]
      res.on("data",p=>parts.push(p))
      res.on("end",()=>ok({status:res.statusCode,data:Buffer.concat(parts)}))
    })
    req.on("error",fail)
    req.end(body)
  })
}
const status=(user,id,v)=>manage(user,"status",id,v)
const app="Orders/Orders.jalproj",lock="Orders/Orders.jal.lock"
const id="Acme.Json",v="1.8.0",url="/"+id+"-"+v+".jalpkg"
const cold=()=>rmSync(join(env.JALIUM_SDK_STATE,"packages"),{recursive:true,force:true})
const install=(path,name,range)=>run("add","package",path,name,range)
try {
  process.chdir(work)
  write("test.cnf","[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=localhost\n[ext]\nsubjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=critical,CA:TRUE\n")
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1",
    "-keyout","key.pem","-out",cert,"-config","test.cnf"],{stdio:"ignore"})
  await start()
  run("registry","connect","official",base)
  run("registry","connect","alternate",base)
  bad(/reserved/,"register","nobody@test.invalid","STD")
  bad(/reserved/,"register","nobody@test.invalid","jalium")
  run("register","owner@test.invalid","Acme")
  run("register","rival@test.invalid","Acme")
  bad(/not verified/,"login","owner@test.invalid")
  invoke(["verify","owner@test.invalid","--session-stdout"],"0".repeat(64),/403/)
  run("new","library","Json")
  write("Json/payload.sh","test-only resource\n")
  const first=pack(id,v,18)
  assert.equal((await raw("/v1/publish/"+id+"/"+v,read(first))).status,401)
  verify("owner")
  invoke(["verify","rival@test.invalid","--session-stdout"],read("server/mail/rival@test.invalid.code"),/409/)
  bad(/claimed/,"register","rival@test.invalid","acme")
  register("nova","Nova")
  register("review","Moderator")
  register("third","Third")
  manage("nova","org","Team")
  manage("third",/already claimed/,"org","team")
  manage("owner",/different source/,"whoami","--source","alternate")
  assert.match(manage("owner","whoami"),/Acme/)
  as("owner","logout")
  manage("owner",/401/,"whoami")
  run("login","owner@test.invalid")
  verify("owner")
  console.log("ok  isolated registration, one-use verification, prefix race, reserved names, login and session scope")
  as("third",/403/,"publish",first)
  const invalid=Buffer.from(read(first))
  invalid[10]^=1
  assert.equal((await raw("/v1/publish/"+id+"/"+v,invalid,"owner")).status,422)
  assert.equal((await raw("/v1/publish/Acme.Other/"+v,read(first),"owner")).status,422)
  assert.equal((await raw(url)).status,404)
  assert.doesNotMatch(run("search","Acme"),/Acme.Json/)
  const published=as("owner","publish",first)
  assert.match(published,/listed publisher=Acme/)
  assert.equal(as("owner","publish",first),published)
  const duplicate=pack(id,v,19)
  as("owner",/409.*immutable/,"publish",duplicate)
  assert.equal(status("owner",id,v),published)
  assert.match(run("search","json"),/official.*Acme.Json@1.8.0 portable owner=Acme publisher=Acme/)
  assert.deepEqual((await raw(url)).data,read(first))
  run("new","console","Orders")
  run("new","console","Other")
  for (const path of [app,"Other/Other.jalproj"])
    assert.match(install(path,id,"1.x"),/official.*Acme.Json@1.8.0 publisher=Acme/)
  for (const dir of ["Orders","Other"]) write(dir+"/src/main.jal","use Json; main={print Json.value();0;}\n")
  assert.equal(run("run",app),"18")
  const originalLock=read(lock),manifest=read(app)
  assert.ok(originalLock.includes(digest(read(first))))
  run("build","Other/Other.jalproj","--target","wasm32","--release","-o","other.wasm")
  const other=read("other.wasm")
  console.log("ok  unauthorized, bad ABI and wrong identity rejected, immutable release, retry, search and two consumers")
  // The archive is a real SDK-produced Wasm. Damage the target header
  // and update the transport checksum so validation reaches the target check.
  run("new","library","Native")
  rmSync("Native/src",{recursive:true})
  write("Native/n.wasm",other)
  write("Native/Native.jalproj",'project Native {type=library;native "wasm32" = "n.wasm";}\n')
  run("pack","Native/Native.jalproj","--id","Acme.Native","--kind","native","--version","1.0.0","-o","native.jalpkg")
  const wrong=read("native.jalpkg")
  const offset=wrong.indexOf(other)
  assert.ok(offset>0)
  wrong[offset]=1
  createHash("sha256").update(wrong.subarray(0,-32)).digest().copy(wrong,wrong.length-32)
  const denied=await raw("/v1/publish/Acme.Native/1.0.0",wrong,"owner")
  assert.equal(denied.status,422)
  assert.match(denied.data.toString(),/architecture mismatch/)
  const pair=await Promise.all([0,1].map(()=>raw("/v1/publish/Acme.Native/1.0.0",read("native.jalpkg"),"owner")))
  assert.deepEqual(pair.map(p=>p.status),[200,200])
  assert.deepEqual(pair[0].data,pair[1].data)
  assert.equal(status("owner","Acme.Native","1.0.0").split("\n").filter(l=>/ Acme listed$/.test(l)).length,1)
  run("new","console","NativeApp")
  install("NativeApp/NativeApp.jalproj","Acme.Native","1.x")
  run("assets","NativeApp/NativeApp.jalproj","--target","wasm32","-o","selected")
  const wasm=readdirSync("selected",{recursive:true}).find(x=>x.endsWith("n.wasm"))
  assert.deepEqual(read(join("selected",wasm)),other)
  console.log("ok  native target validation, simultaneous duplicate requests, one release, byte-identical assets")
  // Wait for Kestrel to accept the authorized request before completing
  // its body. Revoke and re-grant during this exact publication window.
  manage("owner","grant",id,"Team")
  const incoming=read(pack(id,"1.8.1",181))
  const rejection=await new Promise((ok,fail)=>{
    const req=request(base+"/v1/publish/"+id+"/1.8.1",{method:"POST",ca:read(cert),timeout:15000,
      headers:{Authorization:"Bearer "+sessions.get("nova").slice(65),Expect:"100-continue","Content-Length":incoming.length}},res=>{
      res.resume()
      res.on("end",()=>ok(res.statusCode))
    })
    req.on("error",fail)
    req.on("timeout",()=>req.destroy(new Error("expected authorized upload to start")))
    req.on("continue",()=>{
      manage("owner","revoke",id,"Team")
      manage("owner","grant",id,"Team")
      req.end(incoming)
    })
    req.flushHeaders()
  })
  assert.equal(rejection,403)
  assert.equal((await raw("/Acme.Json-1.8.1.jalpkg")).status,404)
  console.log("ok  revoked and re-granted mid-upload, final automatic review rejected the expired grant")
  manage("nova",/403/,"grant",id,"Third")
  as("nova",/403/,"publish",pack("Acme.Orders","1.0.0",25))
  const hold=pack(id,"1.9.0",20,true)
  assert.match(as("nova","publish",hold),/pending.*resource/)
  assert.equal((await raw("/Acme.Json-1.9.0.jalpkg")).status,404)
  assert.doesNotMatch(run("search","Acme.Json"),/1\.9\.0/)
  manage("owner","revoke",id,"Team")
  manage("owner","grant",id,"Team")
  manage("review",/409/,"approve",id,"1.9.0","late decision")
  assert.match(status("nova",id,"1.9.0"),/cancelled.*revoked/)
  manage("owner","revoke",id,"Team")
  manage("owner","grant",id,"Nova")
  const correction=pack(id,"1.10.0",110,true,"source")
  as("nova","publish",correction)
  assert.match(manage("review","queue"),/1\.10\.0 pending/)
  manage("nova",/403/,"approve",id,"1.10.0","not allowed")
  manage("review","reject",id,"1.10.0","clarify resource")
  assert.match(status("nova",id,"1.10.0"),/clarify resource[\s\S]*jal registry appeal/)
  manage("nova","appeal",id,"1.10.0","test fixture only")
  manage("review","approve",id,"1.10.0","confirmed")
  manage("owner","revoke",id,"Nova")
  assert.match(run("search",id),/Acme.Json@1.10.0 source owner=Acme publisher=Nova/)
  as("nova",/403/,"publish",pack(id,"1.11.0",111))
  run("upgrade",app,id)
  assert.equal(run("run",app),"110")
  write(lock,originalLock)
  console.log("ok  organization and personal grants, cancellation during review, appeal, approval and permanent attribution")
  run("new","library","Reports")
  install("Reports/Reports.jalproj",id,v)
  write("Reports/src/Reports.jal","use Json; module Reports { amount()=Json.value(); }\n")
  run("pack","Reports/Reports.jalproj","--id","Nova.Reports","--version","1.0.0","--kind","portable","-o","reports.jalpkg")
  as("nova","publish","reports.jalpkg")
  run("new","console","Dashboard")
  install("Dashboard/Dashboard.jalproj","Nova.Reports","1.x")
  const dash=read("Dashboard/Dashboard.jal.lock")
  manage("review","quarantine",id,v,"investigation")
  assert.equal((await raw(url)).status,410)
  bad(/Acme.Json@1.8.0.*quarantined/,"build",app)
  bad(/quarantined/,"run",app,"--offline")
  bad(/Nova.Reports@1.0.0 -> Acme.Json@1.8.0.*quarantined/,"build","Dashboard/Dashboard.jalproj","--offline")
  assert.deepEqual(read("Dashboard/Dashboard.jal.lock"),dash)
  assert.deepEqual(read(lock),originalLock)
  assert.deepEqual(read(app),manifest)
  manage("owner","appeal",id,v,"please recheck")
  assert.match(status("owner",id,v),/quarantined[\s\S]*please recheck/)
  manage("review","restore",id,v,"false positive")
  bad(/quarantined/,"run",app,"--offline")
  run("registry","sync")
  assert.equal(run("run",app,"--offline"),"18")
  manage("owner","yank",id,v,"superseded")
  assert.equal((await raw(url)).status,410)
  run("new","console","Fresh")
  bad(/yanked/,"add","package","Fresh/Fresh.jalproj",id,v)
  manage("review","quarantine",id,v,"second check")
  run("registry","sync")
  bad(/quarantined/,"restore",app,"--offline")
  manage("review","restore",id,v,"verified")
  assert.match(status("owner",id,v),/1\.8\.0 yanked/)
  cold()
  assert.equal(run("run",app),"18")
  assert.deepEqual(read(lock),originalLock)
  console.log("ok  quarantine stops download and warm offline cache, correction sync, restored yank, exact cold restore")
  manage("owner","transfer",id,"Nova")
  assert.match(run("search","Acme.Json"),/migrate=Nova.Json/)
  const next=pack("Nova.Json","2.0.0",200)
  as("owner",/403/,"publish",next)
  as("owner",/409.*moved/,"publish",pack(id,"3.0.0",300))
  as("nova","publish",next)
  cold()
  run("restore","Other/Other.jalproj")
  write(app,manifest.toString().replace("Acme.Json","Nova.Json").replace("1.x","2.x"))
  run("resolve",app)
  assert.equal(run("run",app),"200")
  assert.deepEqual(read("Other/Other.jal.lock"),originalLock)
  run("build","Other/Other.jalproj","--target","wasm32","--release","-o","after.wasm")
  assert.deepEqual(read("after.wasm"),other)
  const port=new URL(base).port
  await stop()
  assert.equal(run("run",app,"--offline"),"200")
  // Restore from a detached copy after a graceful stop. The test owns the
  // store, client credentials, loopback certificate and temporary mailbox.
  const backup=join(work,"snapshot")
  cpSync(db,backup,{recursive:true})
  renameSync(db,join(work,"retained"))
  cpSync(backup,db,{recursive:true})
  for (const dir of [db,join(db,"mail"),join(db,"inspection")]) chmodSync(dir,0o700)
  assert.deepEqual(read(join(db,"registry.sqlite")),read(join(backup,"registry.sqlite")))
  await start(port)
  assert.match(manage("owner","whoami"),/Acme/)
  assert.match(status("owner",id,v),/transfer Nova.Json/)
  cold()
  assert.equal(run("run","Other/Other.jalproj"),"18")
  assert.equal(run("run",app),"200")
  for (const path of [app,lock,"Other/Other.jal.lock","Other/Other.jalproj"]) {
    const data=read(path)
    assert.ok(!data.includes("https://") && !data.includes(work))
    for (const session of sessions.values()) assert.ok(!data.includes(session.slice(65)))
  }
  assert.deepEqual(readdirSync("server/inspection"),[])
  console.log("ok  transfer, explicit single-app migration, original lock and Wasm unchanged, offline restart and recovery from stopped snapshot")
} finally {
  await stop()
  process.chdir(original)
  rmSync(work,{recursive:true,force:true})
}
