// Exercise the actual offline UI host. Run with a packaged index.html and optional image directory.
import assert from "node:assert/strict"
import {mkdirSync} from "node:fs"
import {join} from "node:path"
import {pathToFileURL} from "node:url"
const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
const [file,images]=process.argv.slice(2)
if(images)mkdirSync(images,{recursive:true})
const browser=await chromium.launch({executablePath:process.env.JALIUM_BROWSER,args:["--disable-gpu"]})
try{
  for(const [width,height,dark] of [[900,560,false],[375,640,true],[280,480,false],[520,306,false],[1280,768,true],[700,306,true]]){
    const page=await browser.newPage({viewport:{width,height},colorScheme:dark?"dark":"light",offline:true})
    const errors=[]
    page.on("pageerror",e=>errors.push(e.message))
    page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
    page.setDefaultTimeout(4000)
    await page.goto(pathToFileURL(file).href)
    const id=i=>page.locator("#jal-"+i)
    await id(10).waitFor()
    const shot=async name=>{if(images)await page.screenshot({path:join(images,name+"-"+width+".png")})}
    await shot("wave")
    assert.deepEqual(await page.locator("#controls button,#controls input,#controls h1").evaluateAll(els=>
      els.filter(e=>{const b=e.getBoundingClientRect();return b.left<0||b.top<0||b.right>innerWidth||b.bottom>innerHeight||e.scrollWidth>e.clientWidth+1}).map(e=>e.id)),[])
    assert.equal(await id(3).getAttribute("aria-pressed"),String(dark))
    await page.keyboard.press("Tab")
    assert.equal(await page.evaluate(()=>document.activeElement.id),"jal-3")
    await page.keyboard.press("Space")
    assert.equal(await id(3).getAttribute("aria-pressed"),String(!dark))
    await id(10).fill("山海 🌊")
    assert.equal(await id(4).textContent(),"山海 🌊")
    await id(10).evaluate(el=>{
      el.dispatchEvent(new CompositionEvent("compositionstart"))
      el.value="未提交"
      el.dispatchEvent(new InputEvent("input",{isComposing:true}))
    })
    assert.equal(await id(4).textContent(),"山海 🌊")
    await id(10).evaluate(el=>el.dispatchEvent(new CompositionEvent("compositionend")))
    assert.equal(await id(4).textContent(),"未提交")
    await id(13).click()
    assert.equal(await id(13).getAttribute("aria-pressed"),"true")
    assert.equal(await id(12).getAttribute("aria-pressed"),"false")
    await id(19).focus()
    await page.keyboard.press("ArrowRight")
    assert.equal(await id(16).textContent(),"75%")
    const track=await id(17).boundingBox(),y=track.y+track.height/2
    await page.mouse.move(track.x+track.width/2,y)
    await page.mouse.down()
    await page.mouse.move(track.x+track.width-1,y)
    await page.mouse.up()
    assert.equal(await id(16).textContent(),"100%")
    assert(await id(19).isDisabled())
    await id(18).click()
    assert.equal(await id(16).textContent(),"95%")
    await id(20).click()
    assert.equal(await id(20).getAttribute("aria-pressed"),"false")
    await id(7).click()
    assert.equal(await id(5).textContent(),"演示中")
    const pixels=()=>page.locator("canvas").evaluate(e=>e.toDataURL())
    const before=await pixels()
    await page.waitForTimeout(170)
    assert.notEqual(await pixels(),before)
    await id(8).click()
    assert.equal(await id(10).inputValue(),"潮汐")
    assert.equal(await id(16).textContent(),"70%")
    assert.equal(await id(5).textContent(),"已暂停")
    await page.emulateMedia({reducedMotion:"reduce"})
    await page.waitForFunction(()=>document.querySelector("#jal-7").disabled)
    assert.deepEqual(errors,[])
    await page.close()
    console.log("ok  controls",width,height)
  }
}finally{await browser.close()}
