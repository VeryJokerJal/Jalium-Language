// Run against a packaged single-file application without a server or GPU APIs.
import assert from "node:assert/strict"
import {pathToFileURL} from "node:url"
import {join} from "node:path"
import {mkdirSync} from "node:fs"
const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
const [file,images]=process.argv.slice(2)
if(images)mkdirSync(images,{recursive:true})
const browser=await chromium.launch({executablePath:process.env.JALIUM_BROWSER,args:["--disable-gpu"]})
try{
  for(const [width,height,deviceScaleFactor,colorScheme] of [[900,560,1,"dark"],[375,640,1,"light"],
    [768,540,1.25,"light"],[375,700,2,"dark"],[708,480,1.5,"light"],[280,480,1,"dark"]]){
    const page=await browser.newPage({viewport:{width,height},deviceScaleFactor,colorScheme,offline:true})
    page.setDefaultTimeout(10000)
    const errors=[]
    page.on("pageerror",e=>errors.push(e.message))
    page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
    await page.addInitScript(()=>{
      window.framesSeen=[]
      document.addEventListener("jalium-frame",e=>window.framesSeen.push(e.detail),true)
      const put=CanvasRenderingContext2D.prototype.putImageData
      window.compared=0
      CanvasRenderingContext2D.prototype.putImageData=function(data,x,y,...damage){
        put.call(this,data,x,y,...damage)
        if(compared===0||(compared<4&&damage[2]*damage[3]<data.width*data.height)){
          const pixels=this.getImageData(0,0,data.width,data.height)
          const expected=new Uint32Array(data.data.buffer,data.data.byteOffset,data.width*data.height)
          const actual=new Uint32Array(pixels.data.buffer)
          for(let i=0;i<actual.length;++i)if(actual[i]!==expected[i])throw Error("Canvas mismatch at "+i)
          compared++
        }
      }
      const get=HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext=function(type,...args){
        if(type!=="2d")throw Error("Unexpected drawing path "+type)
        return get.call(this,type,...args)
      }
    })
    await page.goto(pathToFileURL(file).href)
    const button=name=>page.getByRole("button",{name,exact:true})
    const image=page.getByRole("img"),status=page.locator("#jal-41")
    const press=async(name,value=true)=>assert.equal(await button(name).getAttribute("aria-pressed"),String(value))
    const focused=async el=>assert(await el.evaluate(e=>e===document.activeElement&&getComputedStyle(e).outlineStyle!=="none"))
    const last=()=>page.evaluate(()=>framesSeen.at(-1))
    const snapshot=async name=>{
      if(images&&deviceScaleFactor===1)await page.screenshot({path:join(images,"prism-"+width+"-"+name+".png")})
    }
    await button("系统").waitFor()
    assert.equal(await page.title(),"Jalium 光谱透镜")
    assert.equal(await page.locator("canvas").getAttribute("aria-hidden"),"true")
    assert.equal((await last()).state,66)
    assert.equal(await image.getAttribute("aria-label"),"液态玻璃")
    assert.equal(await status.innerText(),"8")
    await press("系统");await press("液态玻璃")
    // Check the rendered background at label centers with the actual device scale.
    const metrics=await page.evaluate(()=>{
      const canvas=document.querySelector("canvas"),ctx=canvas.getContext("2d")
      const luminance=rgb=>{
        const [r,g,b]=rgb.slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
        return .2126*r+.7152*g+.0722*b+.05
      }
      let contrast=Infinity
      const faults=[],buttons=[]
      for(const e of document.querySelectorAll("#jal-1>*")){
        if(!e.textContent)continue
        const box=e.getBoundingClientRect()
        if(e.scrollWidth>e.clientWidth||e.scrollHeight>e.clientHeight||box.x<0||box.right>innerWidth||
          box.y<0||box.bottom>innerHeight)faults.push(e.id)
        if(e.matches("button")){
          if(box.width<44||box.height<44||buttons.some(b=>b.left<box.right&&b.right>box.left&&
              b.top<box.bottom&&b.bottom>box.top))faults.push(e.id)
          buttons.push(box)
        }
        const fg=luminance(getComputedStyle(e).color.match(/\d+/g).map(Number))
        const bg=luminance(Array.from(ctx.getImageData((box.x+box.width/2)*canvas.width/innerWidth,
          (box.y+box.height/2)*canvas.height/innerHeight,1,1).data))
        contrast=Math.min(contrast,Math.max(fg,bg)/Math.min(fg,bg))
      }
      return {contrast,faults,count:buttons.length,overflow:document.documentElement.scrollWidth>innerWidth}
    })
    assert.deepEqual(metrics.faults,[]);assert.equal(metrics.count,10)
    assert(!metrics.overflow&&metrics.contrast>=4.5)
    await snapshot(colorScheme)
    await page.keyboard.press("Tab");await focused(button("系统"))
    await page.keyboard.press("Tab");await page.keyboard.press("Space")
    await press("浅色");await press("系统",false);await focused(button("浅色"))
    await page.keyboard.press("Tab");await page.keyboard.press("Enter")
    await press("深色");await focused(button("深色"))
    await button("云母").click()
    await press("云母");assert.equal(await status.innerText(),"40")
    const more=button("增大模糊"),less=button("减小模糊")
    await more.click();await more.click()
    assert.equal(await status.innerText(),"48");assert(await more.isDisabled())
    await button("亚克力").click()
    assert.equal(await image.getAttribute("aria-label"),"亚克力");assert.equal(await status.innerText(),"24")
    await button("液态玻璃").click()
    await less.click();await less.click()
    assert.equal(await status.innerText(),"0");assert(await less.isDisabled())
    await more.click()
    const box=await image.boundingBox()
    await page.keyboard.press("ArrowLeft")
    const moved=await image.boundingBox()
    assert(moved.x<box.x)
    await page.mouse.move(moved.x+moved.width/2,moved.y+moved.height/2)
    await page.mouse.down()
    await page.mouse.move(width*.37,height*.39,{steps:3})
    await page.mouse.up()
    const dragged=await image.boundingBox()
    assert(dragged.y<moved.y&&dragged.x<moved.x)
    await button("播放").click()
    await page.waitForFunction(()=>framesSeen.filter(f=>f.kind===17).length>=4&&
      framesSeen.some(f=>f.kind===17&&f.damage[2]*f.damage[3]>0))
    assert((await last()).animated)
    await button("暂停").click()
    const count=await page.evaluate(()=>framesSeen.length)
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    assert.equal(await page.evaluate(()=>framesSeen.length),count)
    assert(!(await last()).animated)
    assert(await page.evaluate(()=>framesSeen.some(f=>f.kind===17&&f.damage[2]*f.damage[3]>0&&
        f.damage[2]*f.damage[3]<document.querySelector("canvas").width*document.querySelector("canvas").height)))
    await button("继续").click()
    await page.waitForFunction(n=>framesSeen.slice(n).some(f=>f.kind===17),count)
    await page.emulateMedia({reducedMotion:"reduce"})
    await button("静止").waitFor()
    assert(await button("静止").isDisabled()&&!(await last()).animated)
    await page.emulateMedia({forcedColors:"active",reducedMotion:"reduce"})
    await page.waitForFunction(()=>document.querySelector("#jal-31").disabled)
    assert(await less.isDisabled())
    await button("重置").click()
    await press("系统");await press("液态玻璃")
    assert.equal((await last()).state,66);assert.equal(await status.innerText(),"8")
    if(width===900)await snapshot("contrast")
    await page.emulateMedia({forcedColors:"none",reducedMotion:"no-preference"})
    await button("播放").waitFor()
    await page.setViewportSize({width:375,height:640})
    await page.waitForFunction(()=>document.querySelector("canvas").width===Math.round(375*devicePixelRatio))
    assert(await button("重置").evaluate(e=>document.activeElement===e))
    assert.equal(await page.evaluate(()=>compared),4)
    assert.deepEqual(errors,[])
    console.log("ok  offline Prism",width,height,deviceScaleFactor,"contrast",metrics.contrast.toFixed(2),
      "keyboard, materials, bounds, drag, play, pause, resume, reduce, forced colors, resize")
    await page.close()
  }
}finally{await browser.close()}
