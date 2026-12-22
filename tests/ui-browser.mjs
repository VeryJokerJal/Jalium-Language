// Optional offline verification of the packaged Bay example in Chromium.
import assert from "node:assert/strict"
import {pathToFileURL} from "node:url"
import {join} from "node:path"
const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
const [html,images]=process.argv.slice(2)
assert(html,"node tests/ui-browser.mjs PATH/index.html [SCREENSHOT_DIR]")
const browser=await chromium.launch({executablePath:process.env.JALIUM_BROWSER,args:["--disable-gpu"]})
try {
  for(const [width,height,deviceScaleFactor] of [[900,560,1],[360,640,1],[768,540,1.25],[360,700,2]]){
    const page=await browser.newPage({viewport:{width,height},deviceScaleFactor,offline:true})
    const errors=[]
    page.on("pageerror",e=>errors.push(e.message))
    await page.addInitScript(()=>{
      const put=CanvasRenderingContext2D.prototype.putImageData
      window.log=[]
      window.identical=true
      CanvasRenderingContext2D.prototype.putImageData=function(data,x,y,...damage){
        put.call(this,data,x,y,...damage)
        const cmp=this.getImageData(x,y,data.width,data.height).data
        window.identical&&=cmp.every((c,i)=>data.data[i]===c)
      }
      document.addEventListener("jalium-frame",e=>window.log.push(e.detail),true)
    })
    await page.goto(pathToFileURL(html).href)
    const canvas=page.getByRole("button")
    async function state(value){
      await page.waitForFunction(v=>window.log.at(-1)?.state===v,value,{timeout:5000})
      assert.equal(await canvas.getAttribute("aria-pressed"),String(value===1))
    }
    async function screenshot(name){
      if(images)await page.screenshot({path:join(images,width+"-"+deviceScaleFactor+name+".png")})
    }
    await state(0)
    await screenshot("")
    await page.keyboard.press("Tab")
    await page.waitForSelector("canvas:focus[data-keyboard]",{timeout:2000})
    const first=width/2+Math.min(648,width-32)/2-12-(width>=560?88:58)*1.5
    await page.mouse.click(first,height-Math.min(Math.floor(height/10),55)-36)
    await state(1)
    assert.equal(await canvas.getAttribute("data-keyboard"),null)
    await screenshot("-day")
    await page.keyboard.press("Space")
    await state(0)
    await screenshot("-key")
    await page.keyboard.press("Enter")
    await state(1)
    await page.emulateMedia({forcedColors:"active"})
    await page.setViewportSize({width:400,height:500})
    await page.waitForFunction(()=>document.querySelector("canvas").width===Math.round(400*devicePixelRatio))
    await state(1)
    assert(await page.evaluate(()=>window.identical))
    assert.deepEqual(errors,[])
    console.log("ok  offline",width,height,deviceScaleFactor,"DPR, pointer, focus, keyboard, resize, RGBA readback")
    await page.close()
  }
}finally{await browser.close()}
