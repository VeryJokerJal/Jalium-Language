// New offline profile per edition. Browser startup is outside this timing.
import assert from "node:assert/strict"
import {resolve} from "node:path"
import {pathToFileURL} from "node:url"
const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
for(const edition of ["standard","offline"]){
  const browser=await chromium.launch({executablePath:process.env.JALIUM_BROWSER})
  try {
    const ctx=await browser.newContext({offline:true})
    const page=await ctx.newPage()
    const url=pathToFileURL(resolve(process.argv[2],edition,"Jalium.html"))
    const start=performance.now()
    await page.goto(url.href)
    await page.locator("#run").click()
    await page.waitForFunction(()=>document.querySelector("#stop").hidden)
    assert.match(await page.locator("#output").innerText(),/42/)
    console.log("web",edition,"open+run42",Math.round(performance.now()-start),"ms",browser.version())
  } finally { await browser.close() }
}
