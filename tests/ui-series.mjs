import {readFileSync,mkdirSync} from "node:fs"
import {join} from "node:path"
import {pathToFileURL} from "node:url"
import assert from "node:assert/strict"
import {createRenderer} from "../ui/web/runtime.mjs"
const [file,images]=process.argv.slice(2)
const assets=JSON.parse(readFileSync(file,"utf8").match(/const assets=(\{[^\n]+\})/)[1])
const render=createRenderer(...["./scene.wasm","./software.wasm"].map(k=>Buffer.from(assets[k],"base64")),Buffer.alloc(264192))
const draw=(kind=1,x=0,y=0,flags=0)=>render({width:960,height:645,scale:1.25,kind,x,y,flags})
let f=draw()
assert(f.animated)
const initial=Buffer.from(f.pixels)
f=draw(17,1000)
assert(!f.animated&&!Buffer.from(f.pixels).equals(initial))
const status=(f,id)=>f.controls.find(c=>c.id===id)?.name
assert.equal(status(f,72),"50%")
for(let i=0;i<96;i++){
  const id=[7,8,6,2,10,11,4,3][i%8]
  draw(6,id)
  draw(17,9)
}
f=draw(17,1200)
assert(!f.animated)
while(status(f,30)){draw(6,4);f=draw(17,900)}
assert.equal(status(f,42),"暂无可见数据")
draw(6,3)
f=draw(17,900)
assert(!status(f,42))
console.log("ok  chart exit, insert, signed domain and 96 interrupted transitions")
if(process.env.JALIUM_NO_BROWSER)process.exit(0)
const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
const browser=await chromium.launch({executablePath:process.env.JALIUM_BROWSER,args:["--disable-gpu"]})
const page=await browser.newPage({viewport:{width:1024,height:696}})
page.setDefaultTimeout(3000)
const id=n=>page.locator("#jal-"+n)
const click=n=>id(n).click()
const wait=ms=>page.waitForTimeout(ms)
const snap=async name=>{
  assert.equal(await page.locator("p").innerText(),"")
  if(images){mkdirSync(images,{recursive:true});await page.screenshot({path:join(images,name+".png")})}
}
const errors=[]
page.on("pageerror",e=>errors.push(String(e)))
try{
  await page.goto(pathToFileURL(file).href)
  await id(40).waitFor()
  await wait(850)
  await snap("series")
  const rect=await id(40).boundingBox()
  const x=i=>rect.x+7+(rect.width-14)*(i+.5)/6
  const y=rect.y+rect.height/2
  await page.mouse.move(x(0),y)
  await wait(245)
  assert.equal(await id(41).innerText(),"12")
  await page.mouse.click(x(0),y)
  await page.mouse.click(x(2),y)
  await click(7)
  await wait(550)
  await page.mouse.move(x(2),y)
  await wait(200)
  assert.equal(await id(41).innerText(),"-4")
  await page.mouse.move(x(0),y)
  assert.equal(await id(41).innerText(),"22")
  await click(2)
  await wait(520)
  assert.equal(await id(30).innerText(),"周四")
  await click(6)
  await wait(400)
  await snap("sorted")
  await page.mouse.move(x(3),y)
  await page.mouse.wheel(0,-80)
  await page.mouse.wheel(0,-80)
  await wait(180)
  const before=await id(32).boundingBox()
  await page.mouse.down()
  await page.mouse.move(x(4),y+4,{steps:5})
  await page.mouse.up()
  assert.notDeepEqual(await id(32).boundingBox(),before)
  await click(5)
  await wait(180)
  assert.equal(await id(30).innerText(),"周四")
  await click(10)
  await click(11)
  await wait(580)
  assert.equal(await id(42).innerText(),"暂无可见数据")
  await click(10)
  await id(40).focus()
  await page.keyboard.press("Escape")
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("Enter")
  await wait(590)
  assert.equal(await id(41).innerText(),"45")
  for(const [width,height] of [[375,664],[280,306],[721,465],[880,616]]){
    await page.setViewportSize({width,height})
    await wait(150)
    await snap("series-"+width)
  }
  assert.deepEqual(errors,[])
  console.log("ok  multi-selection, point tooltip, sort, legend, zoom, pan, reset and keyboard")
}finally{await browser.close()}
