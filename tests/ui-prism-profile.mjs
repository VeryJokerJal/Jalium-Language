// Collect browser-side timings separately from the readback/correctness run.
// No screen presentation, GPU counters or total process memory are inferred.
import {pathToFileURL} from "node:url"
import {platform,arch,cpus} from "node:os"
import assert from "node:assert/strict"
const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
const [file]=process.argv.slice(2)
assert(file,"node tests/ui-prism-profile.mjs PATH/prism.html")
const browser=await chromium.launch({executablePath:process.env.JALIUM_BROWSER,args:["--disable-gpu"]})
const samples=[]
const rounded=x=>Number(x.toFixed(3))
function stats(values){
  const sorted=values.slice().sort((a,b)=>a-b)
  const rank=p=>rounded(sorted[Math.ceil(p*sorted.length)-1])
  return {p50:rank(.50),p95:rank(.95)}
}
try{
  for(const [width,height,deviceScaleFactor] of [[900,560,1],[375,640,1],[375,640,2],[900,560,2]]){
    const page=await browser.newPage({viewport:{width,height},deviceScaleFactor,offline:true,
      colorScheme:"dark",reducedMotion:"no-preference"})
    page.setDefaultTimeout(30000)
    await page.addInitScript(()=>{
      window.log=[]
      document.addEventListener("jalium-frame",e=>log.push({...e.detail,t:performance.now()}),true)
    })
    await page.goto(pathToFileURL(file).href)
    await page.getByRole("button",{name:"播放"}).waitFor()
    const baseline=await page.evaluate(async()=>{
      const frames=[]
      for(let n=0;n<21;n++)frames.push(await new Promise(requestAnimationFrame))
      return frames.slice(1).map((t,i)=>t-frames[i])
    })
    const budget=stats(baseline).p50
    await page.getByRole("button",{name:"播放"}).click()
    await page.waitForFunction(()=>log.filter(e=>e.kind===17).length>=106,null,{polling:100})
    await page.getByRole("button",{name:"暂停"}).click()
    const log=await page.evaluate(()=>window.log)
    const ticks=log.filter(f=>f.kind===17).slice(10,106)
    const partial=ticks.filter(f=>f.damage[2]&&f.damage[3])
    const costs=partial.map(f=>f.layout+f.raster+f.transfer+f.submit)
    const phases={}
    for(const k of ["layout","raster","transfer","submit"])phases[k]=stats(partial.map(f=>f[k]))
    samples.push({width,height,deviceScaleFactor,observedIdleRafMs:stats(baseline),
      firstSubmitAfterNavigationMs:rounded(log[0].t),tickCount:ticks.length,changingFrames:partial.length,
      meanAreaFraction:rounded(partial.reduce((sum,f)=>sum+f.damage[2]*f.damage[3],0)/
         (partial.length*width*height*deviceScaleFactor**2)),
      sectionsMs:phases,sumOfSectionsMs:stats(costs),
      overIdleRafBudget:costs.filter(t=>t>budget).length,
      consecutiveTickCompletionMs:stats(ticks.slice(1).map((f,i)=>f.t-ticks[i].t)),
      wasmRasterMemoryBytes:Math.max(...log.map(f=>f.surfaceBytes)),
      commandBytes:Math.max(...log.map(f=>f.bytes))})
    assert.equal(ticks.length,96)
    await page.close()
  }
  console.log(JSON.stringify({browser:browser.version(),host:[platform(),arch(),cpus()[0].model],
      headless:true,disableGpu:true,scaleUnit:"CSS px",
      note:"10 warmup ticks. Section costs exclude unchanged frames, DOM updates and OS presentation. Raster includes materials. Memory counts raster module pages only.",
      samples},null,2))
}finally{await browser.close()}
