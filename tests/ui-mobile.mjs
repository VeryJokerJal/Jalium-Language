// Exercise offline WebKit, Gecko and Chromium independently of the native GPU tests.
import assert from "node:assert/strict"
import {join} from "node:path"
import {pathToFileURL} from "node:url"
import {mkdirSync,readFileSync,writeFileSync,realpathSync} from "node:fs"
const pw=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
const [dist,out,...engines]=process.argv.slice(2)
mkdirSync(out,{recursive:true})
for(const engine of engines.length?engines:["chromium","firefox","webkit"]){
  const chromium=engine==="chromium"||engine==="edge"
  const browser=await pw[engine==="edge"?"chromium":engine].launch(engine==="edge"?{executablePath:process.env.JALIUM_BROWSER}:{})
  try{
    const page=await browser.newPage({offline:engine!=="webkit",hasTouch:true,viewport:{width:390,height:844},deviceScaleFactor:2,acceptDownloads:true})
    await page.route(/^https?:/,r=>r.abort())
    page.setDefaultTimeout(12000)
    const errors=[]
    page.on("pageerror",e=>errors.push(e.message))
    page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
    await page.addInitScript(()=>{
      window.log=[]
      document.addEventListener("jalium-frame",e=>window.log.push({...e.detail,t:performance.now()}),true)
      const original=HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext=function(k,...a){
        if(k!=="2d")throw Error("unexpected graphics API "+k)
        return original.call(this,k,...a)
      }
      // Use the download fallback to avoid the system overwrite dialog.
      Object.defineProperty(window,"showSaveFilePicker",{value:undefined})
    })
    const open=name=>page.goto(pathToFileURL(realpathSync(join(dist,name+".html"))).href)
    const click=name=>page.getByRole("button",{name,exact:true}).tap()
    const capture=name=>page.screenshot({path:join(out,engine+"-"+name+".png")})
    await open("postcard")
    const field=page.getByRole("textbox")
    await field.tap()
    await field.fill("海风")
    await page.keyboard.press("End")
    for(const s of ["与","月","🌙"])await page.keyboard.insertText(s)
    assert.equal(await field.inputValue(),"海风与月🌙")
    assert.match(await page.getByRole("img").getAttribute("aria-label"),/海风与月🌙/)
    async function choose(buffer){
      const cursor=await page.evaluate(()=>log.length)
      const chooser=page.waitForEvent("filechooser")
      await click("导入题字")
      await (await chooser).setFiles({name:"题字.txt",mimeType:"text/plain",buffer})
      await page.waitForFunction(n=>log.slice(n).some(f=>f.kind===20||f.kind===21),cursor)
    }
    for(const [bytes,code] of [[Buffer.alloc(4097),75],[Buffer.from([0xc0,0xa0]),65],[Buffer.from([0]),65]]){
      await choose(bytes)
      await page.waitForFunction(()=>log.at(-1)?.kind===21)
      assert.equal(await field.inputValue(),"海风与月🌙")
      assert.match(await page.locator(".notice").innerText(),code===75?/4096/:/UTF-8/)
    }
    const original=Buffer.from("潮落星河")
    await choose(Buffer.concat([Buffer.from([239,187,191]),original]))
    await page.waitForFunction(()=>log.at(-1)?.kind===20)
    assert.equal(await field.inputValue(),"潮落星河")
    const download=page.waitForEvent("download")
    await click("导出题字")
    assert.deepEqual(readFileSync(await (await download).path()),original)
    await click("落日")
    await capture("card")
    await page.setViewportSize({width:390,height:340})
    await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight))
    await page.waitForFunction(()=>scrollY>0)
    await page.getByRole("textbox").focus()
    assert(await field.evaluate(e=>document.activeElement===e))
    await page.setViewportSize({width:390,height:844})
    await open("prism")
    await click("深色")
    await click("云母")
    await click("液态玻璃")
    const image=page.getByRole("img")
    const from=await image.boundingBox()
    if(chromium){
      const cdp=await page.context().newCDPSession(page)
      const touch=(type,points=[])=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:points})
      const a={x:160,y:350,id:1},b={x:80,y:290,id:2}
      await touch("touchStart",[a])
      await touch("touchStart",[a,b])
      await touch("touchMove",[a,{...b,y:440}])
      await touch("touchCancel")
      await page.waitForFunction(()=>log.some(f=>f.kind===13))
      assert.equal(await page.evaluate(()=>log.filter(f=>f.kind===11).length),1)
      await touch("touchStart",[a])
      for(let i=1;i<=18;i++)await touch("touchMove",[{...a,x:160+i*7,y:350+i*5}])
      await touch("touchEnd")
    }else await page.touchscreen.tap(285,455)
    await page.waitForFunction(()=>log.some(f=>f.kind===12&&f.flags&64))
    const to=await image.boundingBox()
    assert(to.x>from.x+40)
    await click("重置")
    await click("播放")
    await page.waitForFunction(()=>log.filter(f=>f.kind===17).length>=12)
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true})))
    const before=await page.evaluate(()=>log.length)
    await page.waitForTimeout(170)
    assert.equal(await page.evaluate(()=>log.length),before)
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true})))
    await page.waitForFunction(()=>log.some(f=>f.kind===19))
    await click("暂停")
    const scrub=async x=>page.touchscreen.tap(x,696)
    await scrub(54)
    const left=await image.boundingBox()
    if(chromium){
      const cdp=await page.context().newCDPSession(page)
      for(const x of [54,120,180,240,330])await cdp.send("Input.dispatchTouchEvent",{
        type:x===54?"touchStart":"touchMove",touchPoints:[{x,y:696,id:1}]})
      await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]})
    }else await scrub(330)
    assert(Math.abs((await image.boundingBox()).x-left.x)>12)
    await page.getByRole("button",{name:"继续"}).waitFor()
    await capture("scrub")
    await page.setViewportSize({width:844,height:390})
    await page.waitForFunction(()=>document.querySelector("canvas").width===1688)
    await click("继续")
    await click("暂停")
    await page.getByRole("button",{name:"重置"}).focus()
    await page.keyboard.press("Space")
    await page.getByRole("button",{name:"播放"}).waitFor()
    await capture("landscape")
    assert.deepEqual(errors,[])
    const data=await page.evaluate(()=>log)
    const events=data.filter(f=>f.sourceTime>0&&[11,12,16].includes(f.kind))
    const delay=events.map(f=>+(f.t-f.sourceTime).toFixed(2))
    const report={engine,version:browser.version(),viewport:"390x844 -> 844x390 @2",inputToFrameMs:delay,
      peakRasterBytes:Math.max(...data.map(f=>f.surfaceBytes)),focus:await page.evaluate(()=>document.activeElement?.id),
      events:data.map(f=>f.kind),start:from,end:to}
    writeFileSync(join(out,engine+".json"),JSON.stringify(report,null,2)+"\n")
    console.log("ok",engine,report.version,report.peakRasterBytes,delay.length)
  }finally{await browser.close()}
}
