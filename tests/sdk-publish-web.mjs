// Chromium is used by this acceptance test only. The server is loopback-only.
import assert from "node:assert/strict"
import {createServer} from "node:http"
import {join,resolve} from "node:path"
import {mkdtempSync,rmSync,readFileSync,writeFileSync,cpSync,existsSync} from "node:fs"
import {tmpdir} from "node:os"
import {execFileSync} from "node:child_process"
import {pathToFileURL} from "node:url"
const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
const [cli,editor]=process.argv.slice(2).map(f=>resolve(f))
const dir=mkdtempSync(join(tmpdir(),"jalium-publication-"))
const app=join(dir,"Catalogue"), project=join(app,"Catalogue.jalproj")
cpSync("examples/ui/catalogue",app,{recursive:true})
function publish(target,format,output) {
  const path=join(dir,output)
  execFileSync(cli,["ui","package",project,"--target",target,"--format",format,"--release","-o",path],{stdio:"pipe"})
  return path
}
let second=false,broken=false
const hits=[]
const server=createServer((req,res)=>{
  const parts=new URL(req.url,"http://localhost").pathname.split("/")
  const name=parts.at(-1)||"index.html"
  if (!/^[a-z0-9.-]+$/i.test(name)||name.startsWith(".")) return res.writeHead(404).end()
  const root=parts[1]==="a"?(second?"next":"a"):parts[1]==="b"?"b":"site"
  const path=join(dir,root,name)
  if (!existsSync(path)) return res.writeHead(404).end()
  hits.push(root+"/"+name)
  if (broken && root==="next" && name==="scene.wasm") return res.writeHead(503).end()
  const mime={html:"text/html; charset=utf-8",js:"application/javascript",mjs:"application/javascript",
    png:"image/png",webmanifest:"application/manifest+json",wasm:"application/wasm"}
  res.writeHead(200,{"Content-Type":mime[name.split(".").pop()]||"text/plain","Cache-Control":"no-store"})
  res.end(readFileSync(path))
})
await new Promise(r=>server.listen(0,"127.0.0.1",r))
const origin="http://127.0.0.1:"+server.address().port
const config={executablePath:process.env.JALIUM_BROWSER,args:["--enable-precise-memory-info"]}
const errors=[]
async function context(options,profile="web-profile") {
  const context=await chromium.launchPersistentContext(join(dir,profile),{...config,...options})
  context.on("page",p=>p.on("pageerror",e=>errors.push(e.message)))
  return context
}
let ctx=await context({offline:true,acceptDownloads:true},"editor-profile")
async function open(path,version="1.0.0") {
  const page=await ctx.newPage()
  page.setDefaultTimeout(10000)
  await page.goto(path)
  await page.locator("#jal-5").waitFor()
  assert.equal(await page.locator("meta[name=application-version]").getAttribute("content"),version)
  await page.getByRole("textbox",{name:"搜索控件"}).fill("Calendar")
  await page.keyboard.press("Tab")
  assert.equal(await page.evaluate(()=>document.activeElement.id),"jal-6")
  await page.locator("#jal-30").click()
  assert.equal(await page.locator("#jal-9").innerText(),"Calendar")
  return page
}
async function cacheNames(page) {
  return page.evaluate(async()=> (await caches.keys()).filter(n=>n.startsWith("jalium:")).sort())
}
async function update(page) {
  return page.evaluate(async()=>{
    const reg=await navigator.serviceWorker.ready
    const result=new Promise(resolve=>{
      reg.addEventListener("updatefound",()=>{
        const sw=reg.installing
        sw.addEventListener("statechange",()=>{
          if (["installed","redundant"].includes(sw.state)) resolve(sw.state)
        })
      },{once:true})
    })
    await reg.update()
    return Promise.race([result,new Promise((_,fail)=>setTimeout(()=>fail(Error("no worker transition")),9000))])
  })
}
try {
  const standalone=publish("wasm32","html","offline.html")
  const html=await open(pathToFileURL(standalone).href)
  await html.close()
  console.log("ok  empty-cache offline HTML, text entry, keyboard focus, control navigation")
  const sdk=await ctx.newPage()
  await sdk.goto(pathToFileURL(editor).href)
  await sdk.locator("#folder").setInputFiles(app)
  await sdk.waitForFunction(()=>document.querySelector("#count").textContent==="20")
  const exportButton=sdk.locator("#export")
  const build=async target=>{
    await sdk.selectOption("#target",target)
    await sdk.locator("#build").click()
    await sdk.waitForFunction(()=>document.querySelector("#stop").hidden)
    assert(await exportButton.isEnabled(),await sdk.locator("#output").textContent())
    const download=sdk.waitForEvent("download")
    await exportButton.click()
    const file=await download
    return await file.path()
  }
  await sdk.selectOption("#target","windows-x64/msi")
  await sdk.locator("#build").click()
  await sdk.keyboard.press("Escape")
  assert(await exportButton.isDisabled())
  for (const [target,format] of [["wasm32","html"],["windows-x64","msi"],["linux-arm64","appimage"],
    ["macos-arm64","zip"],["macos-arm64","pkg"],["macos-arm64","dmg"],["wasm32","site"],["wasm32","pwa"]]) {
    const download=await build(target+"/"+format)
    if (target==="macos-arm64" && format==="dmg") {
      const bytes=readFileSync(download)
      assert.equal(bytes.subarray(-512,-508).toString(),"koly")
      if (process.platform==="darwin") execFileSync("hdiutil",["verify","-quiet",download])
      continue
    }
    if (target==="macos-arm64" && format==="pkg") {
      assert.equal(readFileSync(download).subarray(0,4).toString(),"xar!")
      if (process.platform==="darwin") {
        const output=join(dir,"extracted")
        execFileSync("pkgutil",["--expand-full",download,output])
        assert(existsSync(join(output,"Payload/Catalogue.app/Contents/MacOS/scene")))
      }
      continue
    }
    const expected=publish(target,format,format)
    if (format==="site" || format==="pwa") {
      for (const file of ["index.html","scene.wasm","software.wasm","bay.mjs",...format==="pwa"?["sw.js","app.webmanifest"]:[]])
        assert(readFileSync(join(expected,file)).equals(execFileSync("unzip",["-p",download,file])))
    } else if (format==="zip") {
      assert.deepEqual(execFileSync("unzip",["-p",download,"Catalogue.app/Contents/MacOS/scene"]).subarray(0,4),Buffer.from("cffaedfe","hex"))
    } else assert(readFileSync(expected).equals(readFileSync(download)),target)
  }
  await ctx.close()
  console.log("ok  offline SDK folder import, cancel, retry and eight downloads")
  ctx=await context({offline:false})
  for (const path of ["/","/subfolder/","/subfolder/index.html"]) {
    const site=await open(origin+path)
    await site.reload()
    await site.locator("#jal-5").waitFor()
    assert.equal(await site.evaluate(async()=> (await navigator.serviceWorker.getRegistrations()).length),0)
    await site.close()
  }
  console.log("ok  root and subpath static deployment, direct navigation and reload")
  publish("wasm32","pwa","a")
  publish("wasm32","pwa","b")
  writeFileSync(project,readFileSync(project,"utf8").replace("1.0.0","1.1.0"))
  publish("wasm32","pwa","next")
  const a=await open(origin+"/a/"), b=await open(origin+"/b/")
  for (const page of [a,b]) {
    await page.waitForFunction(()=>navigator.serviceWorker.controller!==null)
    const devtools=await ctx.newCDPSession(page)
    await devtools.send("Page.enable")
    const {installabilityErrors}=await devtools.send("Page.getInstallabilityErrors")
    assert.deepEqual(installabilityErrors,[])
    const {appId}=await devtools.send("Page.getAppId")
    assert.equal(appId,page.url(),"the install identity must include the deployment path")
  }
  const old=await cacheNames(a)
  assert.equal(old.length,2)
  const other=old.find(s=>s.includes(encodeURIComponent(origin+"/b/")))
  assert(other)
  second=true;broken=true
  assert.equal(await update(a),"redundant")
  assert(hits.includes("next/scene.wasm"))
  assert.deepEqual(await cacheNames(b),old)
  await a.close()
  await ctx.setOffline(true)
  const restart=await open(origin+"/a/")
  await ctx.setOffline(false)
  broken=false
  assert.equal(await update(restart),"installed")
  assert.equal(await restart.locator("meta[name=application-version]").getAttribute("content"),"1.0.0")
  await restart.close()
  await b.waitForFunction(async initial=>{
    const names=await caches.keys()
    return names.length===2 && initial.filter(n=>names.includes(n)).length===1
  },old)
  const now=await cacheNames(b)
  assert(now.includes(other))
  await b.close()
  // Close the browser process and the origin server. Only durable caches can survive.
  await ctx.close()
  server.closeAllConnections()
  await new Promise(resolve=>server.close(resolve))
  ctx=await context({offline:true})
  const updated=await open(origin+"/a/","1.1.0")
  const independent=await open(origin+"/b/")
  await updated.close()
  await independent.close()
  assert.deepEqual(errors,[])
  console.log("ok  installability, interrupted update, offline restart with server down, client handover, isolated sibling scope")
} finally {
  await ctx.close()
  server.closeAllConnections()
  if (server.listening) server.close()
  rmSync(dir,{recursive:true,force:true})
}
