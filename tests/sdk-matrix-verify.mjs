// QA only. Never shipped with jal. Run after the desktop, browser and mobile
// matrix drivers. Optional logs in EVIDENCE record independent installations.
import assert from "node:assert/strict"
import {execFileSync} from "node:child_process"
import {createHash} from "node:crypto"
import {readFileSync, writeFileSync, statSync, existsSync, mkdirSync, readdirSync} from "node:fs"
import {join,resolve} from "node:path"
if (process.argv.length!==5) throw Error("usage: node tests/sdk-matrix-verify.mjs MATRIX EVIDENCE OUTPUT")
const [input,evidence,out]=process.argv.slice(2).map(p=>resolve(p))
mkdirSync(out,{recursive:true})
const targets=readFileSync(new URL("sdk-matrix.txt",import.meta.url),"utf8").trim().split("\n")
assert.equal(new Set(targets).size,32)
const hosts=["macos","windows","linux-x64","linux-arm64","browser","android","ios"]
const hash=data=>createHash("sha256").update(data).digest("hex")
const readLog=name=>existsSync(join(evidence,name)) ? readFileSync(join(evidence,name),"utf8") : ""
const android=readLog("android-runs.log"), signatures=readLog("independent.log"), routes=readLog("mac-routes.log")
const web=readLog("web-app.log")
const firstInstall=android.match(/firstInstallTime=.*/g)||[]
const apkUpgrade=firstInstall.length>=2 && firstInstall[0]===firstInstall[1] && android.includes("versionName=1.0.1")
const ios=["host\tmac-input\tsimulator\tdevice-ipa\tinstallation\trun\tupgrade\tsha256-jalios"]
const details=["host\ttarget\tformat\tbytes\tsha256\tcontent-sha256\tgeneration\tcomparison\tsignature\tinstall\trun\tupgrade"]
const groups=["environment\ttarget\thost-runs\tpassed-exports\texpected-exports\tgeneration"]
const records=new Map(), totals=new Map()
const zip=(...args)=>execFileSync("unzip",args,{maxBuffer:32<<20})
for (const host of hosts) {
  const env=host.split("-")[0]
  for (const spec of targets) {
    const [target,format]=spec.split("/")
    const family=target==="wasm32"?"web":target.split("-")[0]
    const name=target+"."+format,file=join(input,host,name)
    const stats=statSync(file)
    let raw=stats.isFile()?readFileSync(file):null
    let bytes=raw?.length||0,digest=raw?hash(raw):"-",content=digest
    const webTree=["pwa","site"].includes(format)
    if (webTree) {
      // Compare the full set of named files, ignoring ZIP metadata.
      const names=(raw?String(zip("-Z1",file)).trim().split("\n"):readdirSync(file)).sort()
      assert.ok(names.includes("scene.wasm") && names.includes("index.html"))
      assert.equal(names.length,new Set(names).size)
      content=hash(names.map(leaf=>{
        assert.match(leaf,/^[\w][\w.-]+$/)
        const data=raw?zip("-p",file,leaf):readFileSync(join(file,leaf))
        if(!raw) bytes+=data.length
        return hash(data)+"  "+leaf+"\n"
      }).join(""))
    }
    assert.ok(bytes>0 && content!=="-",file)
    const apple=family==="macos"
    // Native package tools ad-hoc sign on Mac. Other hosts use the same
    // deterministic cross-packager, compare their complete archives.
    const key=apple && host==="macos"?"local-"+name:name
    if (!records.has(key)) records.set(key,content)
    assert.equal(records.get(key),content,file)
    let sign="unverified",install="unverified",run="unverified",upgrade="unverified"
    let comparison=webTree?"file tree":apple?(host==="macos"?"native packaging":"cross-host bytes"):"bytes"
    if (family==="web" || family==="ios") sign="n/a"
    if (family==="web" && format!=="pwa") install=upgrade="n/a"
    if (family==="web" && host==="macos") {
      if (format==="html" && web.includes("ok  empty-cache offline HTML")) run="Edge"
      if (format==="site" && web.includes("ok  root and subpath static deployment")) run="Edge"
      if (format==="pwa" && web.includes("ok  installability, interrupted update")) {
        run="Edge"
        upgrade="Edge (service worker)"
      }
    }
    if (family==="ios") {
      install=run=upgrade="n/a"
      const ok=routes.includes("ok  "+host+" -> Mac simulator, same scene and icons")
      ios.push([host,host==="macos"?"project":"jalios",ok?"pass (ad hoc)":"unverified",...Array(4).fill("unverified"),digest].join("\t"))
    }
    if (apple && host==="macos" && readLog("mac-bundle.log").includes("ok "+target.slice(6)+" app, zip, pkg signatures and resources")) sign="app ad hoc"
    if (family==="android") {
      const abi=target.slice(8)
      const verified=signatures.includes("ok  Catalogue "+abi+" APK v2")
      const same=join(evidence,"mobile","Catalogue-"+name)
      sign=verified && existsSync(same) && hash(readFileSync(same))===digest?"test key verified":"test key only"
      if (host==="android" && abi==="universal" && sign==="test key verified") {
        if(format==="apk" && android.includes("versionName=1.0.0") && android.includes("Status: ok")){
          install=run="emulator"
          if(apkUpgrade) upgrade="emulator (Mac v2)"
        }
        if(format==="aab" && android.includes("split_config.arm64_v8a.apk") &&
           android.split("split_config.arm64_v8a.apk").at(-1).includes("Status: ok")) install=run="emulator (splits)"
      }
    }
    details.push([host,target,format,bytes,digest,content,"pass",comparison,sign,install,run,upgrade].join("\t"))
    if (family!=="ios") {
      const group=env+"\t"+family
      totals.set(group,(totals.get(group)||0)+1)
    }
  }
}
assert.equal(totals.size,30)
const expected={macos:6,windows:8,linux:8,web:3,android:6}
for(const [group,n] of totals) {
  const [env,target]=group.split("\t")
  const runs=env==="linux"?2:1
  assert.equal(n,expected[target]*runs)
  groups.push([group,runs,n,n,"pass"].join("\t"))
}
for (const [name,rows] of Object.entries({formats:details,matrix:groups,ios})) writeFileSync(join(out,name+".tsv"),rows.join("\n")+"\n")
console.log("ok",groups.length-1,"environment/target groups,",details.length-1,"exports including",ios.length-1,"iOS inputs")
