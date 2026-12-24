// Offline browser, including the real picker, signing confirmation and download.
import assert from "node:assert/strict"
import {resolve,join} from "node:path"
import {mkdirSync,readFileSync} from "node:fs"
import {pathToFileURL} from "node:url"
const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
const [file,key,out,reference]=process.argv.slice(2).map(x=>resolve(x))
mkdirSync(out,{recursive:true})
const browser=await chromium.launch({executablePath:process.env.JALIUM_BROWSER})
const errors=[]
try {
  for (const name of ["Bay","Catalogue"]) {
    const page=await browser.newPage({offline:true,acceptDownloads:true,viewport:name==="Bay"?{width:375,height:710}:{width:1140,height:740}})
    page.on("pageerror",e=>errors.push(e.message))
    page.on("console",m=>{if(m.type()==="error") console.error(m.text().slice(0,300))})
    page.setDefaultTimeout(30000)
    await page.goto(pathToFileURL(file).href)
    await page.locator("#folder").setInputFiles(resolve("examples/ui/"+name.toLowerCase()))
    await page.waitForFunction(name=>document.querySelector("#project").value===name+".jalproj",name)
    await page.locator("#run").click()
    await page.waitForFunction(()=>document.querySelector("#stop").hidden)
    assert(await page.locator("#preview").isVisible(),await page.locator("#output").innerText())
    const preview=page.frameLocator("#stage")
    await preview.locator("canvas").first().waitFor()
    if (name==="Catalogue") {
      await preview.getByRole("textbox",{name:"搜索控件"}).fill("Calendar")
      await preview.locator("#jal-30").click()
      assert.equal(await preview.locator("#jal-9").innerText(),"Calendar")
    }
    await page.screenshot({path:join(out,name+"-preview.png")})
    await page.locator("#preview button").click()
    await page.waitForFunction(()=>document.activeElement.id==="run",null,{timeout:3000})
    for (const target of ["android-universal/apk","android-universal/aab","ios-arm64/jalios"]) {
      await page.selectOption("#target",target)
      await page.locator("#build").click()
      if (target.startsWith("android")) {
        assert.equal(await page.evaluate(()=>document.activeElement.id),"pickKey")
        await page.screenshot({path:join(out,name+"-sign.png")})
        await page.keyboard.press("Escape")
        assert(await page.locator("#signing").isHidden())
        await page.locator("#build").click()
        const picker=page.waitForEvent("filechooser")
        await page.keyboard.press("Enter")
        await (await picker).setFiles(key)
        await page.waitForFunction(()=>!document.querySelector("#signing").open)
      }
      await page.waitForFunction(()=>document.querySelector("#stop").hidden)
      assert(await page.locator("#export").isEnabled(),await page.locator("#output").textContent())
      const ready=page.waitForEvent("download")
      await page.locator("#export").click()
      const artifact=await ready, path=name+"-"+target.replace("/",".")
      assert.equal(artifact.suggestedFilename(),path)
      await artifact.saveAs(join(out,path))
      assert(readFileSync(join(out,path)).equals(readFileSync(join(reference,path))),path+" differs from CLI")
      console.log("ok ",path)
    }
    await page.screenshot({path:join(out,name+"-ready.png")})
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await page.close()
  }
  assert.deepEqual(errors,[])
} finally { await browser.close() }
