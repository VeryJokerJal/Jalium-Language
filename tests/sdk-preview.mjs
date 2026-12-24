// Run from the repository root. An installed Chromium-family engine and
// Playwright are test tools only. No compiler or source injection.
import assert from "node:assert/strict"
import fs from "node:fs"
import {resolve,join} from "node:path"
import {pathToFileURL} from "node:url"
import {execFileSync,execFile} from "node:child_process"
const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
const [file,cli,dest]=process.argv.slice(2).map(p=>resolve(p))
fs.mkdirSync(dest,{recursive:true})
const packages=join(dest,"Packages")
fs.mkdirSync(packages,{recursive:true})
fs.cpSync("examples/packages/Plot",join(packages,"Plot"),{recursive:true,filter:p=>!p.endsWith("/bin")})
fs.cpSync("examples/packages/Charts",join(packages,"Charts"),{recursive:true})
const archive=join(packages,"Acme.Charts-1.0.0.jalpkg")
if (!fs.existsSync(archive)) execFileSync(cli,["pack","examples/packages/Charts/Charts.jalproj",
  "--id","Acme.Charts","--version","1.0.0","--kind","portable","-o",archive])
const server=await chromium.launchServer({executablePath:process.env.JALIUM_BROWSER})
const browser=await chromium.connect(server.wsEndpoint())
const ctx=await browser.newContext({offline:true,acceptDownloads:true})
const pid=server.process().pid
let sampling=false, peak=0, baseline=0, samples=0
function sample() {
  if (sampling) return
  sampling=true
  execFile("ps",["-axo","pid=,ppid=,rss="],{maxBuffer:2**22},(err,rows)=>{
    sampling=false
    if (err) return
    const children=new Map(),memory=new Map()
    for (const row of rows.trim().split("\n")) {
      const [p,parent,rss]=row.trim().split(/\s+/).map(Number)
      if (!children.has(parent)) children.set(parent,[])
      children.get(parent).push(p)
      memory.set(p,rss)
    }
    const sum=p=>(memory.get(p)||0)+(children.get(p)||[]).reduce((n,c)=>n+sum(c),0)
    const value=sum(pid)
    if (value) { samples++;baseline||=value;peak=Math.max(peak,value) }
  })
}
sample()
const interval=setInterval(sample,100)
const url=pathToFileURL(file).href
let page
const errors=[]
const click=id=>page.locator("#"+id).click()
const value=()=>page.inputValue("#editor")
const edit=s=>page.fill("#editor",s)
const state=s=>page.waitForFunction(t=>document.querySelector("#state").textContent.includes(t),s,{timeout:18000})
async function launch() {
  page=await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.on("pageerror",e=>errors.push(e.message))
  page.on("dialog",d=>d.accept())
  page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push(r.url())})
  await page.goto(url)
}
async function open(dir) {
  const pending=page.waitForEvent("filechooser")
  await click("open")
  await (await pending).setFiles(resolve(dir))
}
async function run(expected) {
  await click("run")
  await state("进程退出码 0")
  assert.equal((await page.textContent("#output")).trim(),String(expected))
}
async function exportTarget(target,manifest) {
  await page.selectOption("#target",target)
  await click("build")
  await state("编译成功")
  const pending=page.waitForEvent("download")
  await click("export")
  const download=await pending
  const bytes=join(dest,download.suggestedFilename())
  await download.saveAs(bytes)
  const reference=bytes+".expected"
  execFileSync(cli,["build",manifest,"--target",target,"-o",reference,"--replace"])
  assert.ok(fs.readFileSync(bytes).equals(fs.readFileSync(reference)),target+" mismatch")
}
try {
  await launch()
  console.log(await page.evaluate(()=>navigator.userAgent),browser.version())
  await page.keyboard.press("Tab")
  assert.equal(await page.evaluate(()=>document.activeElement.className),"skip")
  await page.keyboard.press("Enter")
  assert.equal(await page.evaluate(()=>document.activeElement.id),"editor")
  await open("examples/preview")
  await page.waitForSelector("#saved:text('未保存')")
  const original=await value(), modified=original.replace("height = 7","height = 9")
  assert.notEqual(modified,original)
  await run(42)
  for (const [width,height] of [[1140,720],[375,690],[768,900],[844,390]]) {
    await page.setViewportSize({width,height})
    await page.waitForTimeout(320)
    assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth && document.body.scrollHeight<=innerHeight))
    await page.screenshot({path:join(dest,"editor-"+width+".png")})
  }
  await page.setViewportSize({width:1100,height:720})
  for (const t of ["wasm32","windows-x64","windows-arm64","linux-arm64","linux-x64","macos-x64","macos-arm64"])
    await exportTarget(t,"examples/preview/Geometry.jalproj")
  console.log("ok  standard project, seven downloaded images identical to CLI")
  await edit(modified.replace("print area","print nonexistent"))
  assert.ok(await page.isDisabled("#export"))
  await click("check")
  await state("诊断")
  await click("location")
  assert.equal(await page.evaluate(()=>document.activeElement.id),"editor")
  assert.match(await page.evaluate(()=>getSelection().toString()),/nonexistent/)
  await edit("main [i=0] = { i==2 => 0; next 1; }\n")
  await click("run")
  await state("正在运行")
  await page.keyboard.press("Escape")
  await state("已停止")
  await edit(modified)
  await page.keyboard.press("Control+Enter")
  await state("进程退出码 0")
  assert.equal(await page.textContent("#output"),"54\n")
  await page.keyboard.press("Control+s")
  await page.waitForSelector("#saved:text('已保存')")
  await page.close()
  await launch()
  await page.waitForSelector("#saved:text('已保存')")
  assert.equal(await value(),modified)
  await run(54)
  console.log("ok  edit, diagnostic jump, stop, rerun, save and offline reopen")
  // Simulate failures at the browser API boundary, preserving the last good copy.
  await page.evaluate(()=>{
    File.prototype.arrayBuffer=()=>Promise.reject(new DOMException("denied","NotAllowedError"))
    IDBObjectStore.prototype.put=()=>{throw new DOMException("full","QuotaExceededError")}
  })
  await open("examples/geometry")
  await page.waitForSelector("#output:text('无权读取')")
  assert.equal(await value(),modified)
  await edit(original)
  await click("save")
  await page.waitForSelector("#output:text('空间不足')")
  assert.equal(await value(),original)
  await page.close()
  await launch()
  await page.waitForSelector("#saved:text('已保存')")
  assert.equal(await value(),modified)
  console.log("ok  simulated permission and quota failure preserve working and saved versions")
  for (const [source,pattern] of [
    ["use Std.System;\nbuffer arg[128];\nmain={ n=System.argumentInto(0,edit arg)?; write arg[0..n]; 0; }",/禁止调用/],
    ["main = { each i < 65537 { write 65; } 0; }",/64 KiB/],
    ["main [i=0] = { i==2 => 0; next 1; }",/10 秒/]
  ]) {
    await edit(source)
    await click("run")
    await state("诊断")
    assert.match(await page.textContent("#output"),pattern)
  }
  await edit(original)
  await run(42)
  console.log("ok  system denied, output cap, timeout, re-entry")
  await open("examples/geometry")
  await page.waitForFunction(()=>document.querySelector("#project").value==="app.jalproj")
  await run(42)
  await open(packages)
  await page.waitForSelector("#project option[value='Plot/Plot.jalproj']",{state:"attached"})
  await page.selectOption("#project","Plot/Plot.jalproj")
  await run(42)
  await exportTarget("wasm32",join(packages,"Plot/Plot.jalproj"))
  assert.deepEqual(errors,[])
  console.log("ok  legacy, locked portable package, no network requests or page errors")
} catch(error) {
  if (!page.isClosed()) console.error(await page.textContent("#state"),(await page.textContent("#output")).slice(0,500))
  throw error
} finally {
  clearInterval(interval)
  console.log({pid,baselineKiB:baseline,peakSampledTreeRssKiB:peak,samples,intervalMs:100})
  await browser.close()
  await server.close()
}
