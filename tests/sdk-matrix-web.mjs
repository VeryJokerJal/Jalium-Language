// Exercise the public editor, local file import and real downloads while offline.
import assert from "node:assert/strict"
import {resolve,join} from "node:path"
import {mkdirSync,readFileSync} from "node:fs"
import {pathToFileURL} from "node:url"
const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
const [html,pack,key,out,reference]=process.argv.slice(2).map(p=>resolve(p))
mkdirSync(out)
const targets=readFileSync("tests/sdk-matrix.txt","utf8").trim().split("\n")
const browser=await chromium.launch({executablePath:process.env.JALIUM_BROWSER})
const errors=[]
try {
  const ctx=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:375,height:734}})
  const page=await ctx.newPage()
  page.on("pageerror",e=>errors.push(e.message))
  page.setDefaultTimeout(55000)
  const button=sel=>page.locator("#"+sel)
  const wait=async text=>page.waitForFunction(value=>document.querySelector("#androidState").innerText===value,text)
  const start=performance.now()
  await page.goto(pathToFileURL(html).href)
  await button("run").click()
  await page.waitForFunction(()=>document.querySelector("#stop").hidden)
  assert.match(await button("output").innerText(),/42/)
  console.log("first run ms",performance.now()-start,browser.version())
  await button("components").focus()
  await page.keyboard.press("Enter")
  await wait("未安装")
  assert(await page.evaluate(()=>document.activeElement.closest("dialog")?.id==="packs"))
  const upload=async file=>{
    const picker=page.waitForEvent("filechooser")
    await button("importPack").click()
    await (await picker).setFiles(file)
  }
  await upload(pack)
  await wait("已安装")
  await page.screenshot({path:join(out,"narrow.png")})
  await upload(join(resolve(pack,".."),"ios.jalpack"))
  await wait("导入失败")
  await page.keyboard.press("Escape")
  await page.reload()
  await button("components").click()
  await wait("已安装")
  await button("removePack").click()
  await wait("未安装")
  await page.keyboard.press("Escape")
  await page.setViewportSize({width:1250,height:800})
  await button("folder").setInputFiles(resolve("examples/ui/catalogue"))
  await page.waitForFunction(()=>document.querySelector("#project").value==="Catalogue.jalproj")
  await button("target").selectOption("android-arm64/apk")
  await button("build").click()
  await wait("未安装")
  await upload(pack)
  await wait("已安装")
  await page.keyboard.press("Escape")
  await page.evaluate(()=>new Promise((resolve,reject)=>{
    const request=indexedDB.deleteDatabase("jalium-components")
    request.onsuccess=resolve
    request.onerror=reject
  }))
  await button("build").click()
  await wait("未安装")
  await upload(pack)
  await wait("已安装")
  await page.screenshot({path:join(out,"wide.png")})
  await page.keyboard.press("Escape")
  console.log("ok offline import, wrong version, reopen, removal, cache loss, keyboard, reimport")
  for (const target of targets) {
    await button("target").selectOption(target)
    await button("build").click()
    if (target.startsWith("android-")) {
      await button("pickKey").waitFor()
      await button("key").setInputFiles(key)
      await page.waitForFunction(()=>!document.querySelector("#signing").open)
    }
    await page.waitForFunction(()=>document.querySelector("#stop").hidden && !document.querySelector("#export").disabled)
    const ready=page.waitForEvent("download")
    await button("export").click()
    const result=await ready, name=target.replace("/",".")
    const file=join(out,name)
    await result.saveAs(file)
    if (!/^macos-|^wasm32\/(site|pwa)/.test(target))
      assert(readFileSync(file).equals(readFileSync(join(reference,name))),name+" mismatch")
    console.log("ok",target)
  }
  assert.deepEqual(errors,[])
} finally {await browser.close()}
