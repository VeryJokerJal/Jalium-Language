// The packaged intervals scene exercises the production RAF and monitor
// listeners. Synthetic clocks or injected scene handlers mask drift.
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {pathToFileURL} from "node:url"
import {createRenderer} from "../ui/web/runtime.mjs"
const [file]=process.argv.slice(2)
assert(file,"node tests/ui-frame-clock.mjs PATH/intervals/index.html")
const assets=JSON.parse(readFileSync(file,"utf8").match(/const assets=(\{[^\n]+\})/)[1])
const asset=name=>Buffer.from(assets["./"+name],"base64")
const make=reuseControls=>createRenderer(asset("scene.wasm"),asset("software.wasm"),Buffer.alloc(264192),{reuseControls})
const fresh=make(false),cached=make(true)
let saved=0,total=0,previous=[]
const step=(kind,x=0,y=0,flags=0,scale=1)=>{
  const event={width:832,height:562,scale,kind,x,y,flags}
  const a=fresh(event),b=cached(event)
  assert.deepEqual(a.controls,b.controls)
  assert.deepEqual(a.damage,b.damage)
  assert.equal(a.animated,b.animated)
  assert.equal(a.state,b.state)
  assert.equal(a.bytes,b.bytes)
  if(kind===17&&previous.length){
    total+=b.controls.length
    saved+=b.controls.filter((c,i)=>previous[i]===c).length
  }
  assert(b.controls.every(Object.isFrozen))
  previous=b.controls
  return b
}
const first=step(1),target=first.controls.find(c=>c.id===2)
assert(target)
step(1,target.x+3,target.y+4,1<<16)
for(let i=0;i<16;i++)step(17,8)
step(6,41)
step(6,62)
step(6,50)
for(let i=0;i<65;i++)step(17,17)
step(6,51)
step(1,0,0,16)
step(1,0,0,16|4)
step(15,0,0,0,1.75)
assert(saved/total>.75)
console.log("ok ",saved,"of",total,"control snapshots reused across frame ticks with identical records and damage")
const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
const browser=await chromium.launch({executablePath:process.env.JALIUM_BROWSER,args:["--disable-gpu"]})
try{
  const width=832,height=562
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1})
  const errors=[]
  page.on("pageerror",e=>errors.push(e.message))
  page.setDefaultTimeout(7500)
  await page.addInitScript(()=>{
    window.samples=[]
    document.addEventListener("jalium-frame",e=>{
      const {kind,elapsed,scale,damage,animated}=e.detail
      window.samples.push({t:document.timeline.currentTime,kind,elapsed,scale,damage,animated})
    },true)
  })
  await page.goto(pathToFileURL(file).href)
  await page.locator("#jal-10").waitFor()
  const session=await page.context().newCDPSession(page)
  const button=page.locator("#jal-50")
  const box=await button.boundingBox()
  // No viewport delta, no request for an explicit redraw. Multiple changes
  // also check that the density listener is re-armed for the new monitor.
  for(const deviceScaleFactor of [1.25,2,1.5,1.75,1]){
    await session.send("Emulation.setDeviceMetricsOverride",{width,height,mobile:false,deviceScaleFactor})
    // Headless CDP changes devicePixelRatio immediately, but only reevaluates
    // its media queries when the display media is refreshed. The host has no
    // colour-gamut listener. Only the resolution query should deliver a frame.
    const gamut=deviceScaleFactor===1.25||deviceScaleFactor===1.5?"p3":"srgb"
    await session.send("Emulation.setEmulatedMedia",{media:"screen",features:[{name:"color-gamut",value:gamut}]})
    await page.waitForFunction(ratio=>{
      const canvas=document.querySelector("canvas")
      return devicePixelRatio===ratio&&canvas.width===Math.round(canvas.clientWidth*ratio)&&
        canvas.height===Math.round(canvas.clientHeight*ratio)&&samples.at(-1)?.scale===ratio
    },deviceScaleFactor)
    assert.deepEqual(await button.boundingBox(),box)
  }
  await button.click()
  await page.waitForFunction(()=>samples.filter(f=>f.kind===17).length>=48)
  assert.equal(await button.getAttribute("aria-busy"),"true")
  const sequence=await page.evaluate(()=>samples.filter(f=>f.kind===17).slice(-40))
  const elapsed=sequence.slice(1).reduce((n,f)=>n+f.elapsed,0)
  const wall=sequence.at(-1).t-sequence[0].t
  assert(Math.abs(elapsed-wall)<1.1,JSON.stringify({elapsed,wall}))
  assert(sequence.some(({damage:[,,w,h]})=>w*h>0&&w*h<width*height))
  console.log("ok  5 DPR changes at constant CSS size, 40 RAF ticks with",Math.abs(wall-elapsed).toFixed(2),"ms clock error, partial repaint")
  await page.locator("#jal-51").click()
  await page.mouse.move(1,1)
  await page.waitForFunction(()=>samples.at(-1)?.animated===false)
  const n=await page.evaluate(()=>samples.length)
  await page.waitForTimeout(160)
  assert.equal(await page.evaluate(()=>samples.length),n)
  assert.deepEqual(errors,[])
  console.log("ok  animation requests stop at rest")
}finally{await browser.close()}
