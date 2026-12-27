// A single browser editor across chrome changes, live composition, and a
// second scene checking DOM hit testing under overlapping opaque surfaces.
import assert from "node:assert/strict"
import {readFileSync,mkdirSync} from "node:fs"
import {pathToFileURL} from "node:url"
import {join} from "node:path"
import {createRenderer} from "../ui/web/runtime.mjs"
import {sample,clipped} from "./ui-presenters.mjs"

const [file,images]=process.argv.slice(2)
const html=readFileSync(file,"utf8")
const assets=JSON.parse(html.match(/const assets=(\{[^\n]+\})/)[1])
const asset=name=>Buffer.from(assets["./"+name],"base64")
const create=program=>createRenderer(program,asset("software.wasm"),Buffer.alloc(264192),
  {reuseControls:true,presenters:true})
const render=create(asset("scene.wasm"))
const initial=render({width:920,height:552,kind:1})
const get=n=>initial.controls.find(c=>c.id===n)
assert.equal(get(10).field.hint,"按名称搜索文件")
assert.equal(get(12).value,"src/main.jal")
assert.equal(get(12).field.options&768,768)
assert.equal(get(13).field.hint,"尚未选择工作区")
assert.ok(get(13).flags&1)
if(process.env.JALIUM_NO_BROWSER)process.exit(0)

const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
const browser=await chromium.launch({executablePath:process.env.JALIUM_BROWSER,args:["--disable-gpu"]})
const page=await browser.newPage({viewport:{width:900,height:560},deviceScaleFactor:1.25})
page.setDefaultTimeout(4500)
const errors=[]
page.on("pageerror",e=>errors.push(e.message))
const input=page.locator("#jal-10")
const shot=async name=>{
  await page.waitForTimeout(120)
  assert.equal(await page.locator("p").innerText(),"")
  if(images){
    mkdirSync(images,{recursive:true})
    await page.screenshot({path:join(images,name+".png")})
  }
}
try{
  await page.goto(pathToFileURL(file).href)
  await input.waitFor()
  assert.equal(await input.getAttribute("placeholder"),get(10).field.hint)
  assert.equal(await page.locator("#jal-12").getAttribute("aria-readonly"),"true")
  assert.equal(await page.locator("#jal-12").isDisabled(),false)
  assert.equal(await page.locator("#jal-13").isDisabled(),true)
  await shot("hint")
  await input.focus()
  const stable=await input.elementHandle()
  await page.keyboard.insertText("中文 abc 扩展")
  await input.evaluate(el=>el.setSelectionRange(3,6))
  for(const [left,right] of [[6,45],[40,51],[36,48]]){
    await page.keyboard.press("Enter")
    const actual=await input.evaluate((el,old)=>[el===old,document.activeElement===el,el.value,el.selectionStart,
      el.selectionEnd,getComputedStyle(el).paddingLeft,getComputedStyle(el).paddingRight],stable)
    assert.deepEqual(actual,[true,true,"中文 abc 扩展",3,6,left+"px",right+"px"])
    await shot("margin-"+left)
  }
  const session=await page.context().newCDPSession(page)
  await session.send("Input.imeSetComposition",{text:"拼音",selectionStart:2,selectionEnd:2})
  await page.setViewportSize({width:360,height:482})
  await page.waitForTimeout(200)
  assert.match(await input.inputValue(),/拼音/)
  await session.send("Input.insertText",{text:"框"})
  assert.equal(await input.inputValue(),"中文 框 扩展")
  await page.emulateMedia({colorScheme:"dark"})
  await shot("compact")
  await page.emulateMedia({forcedColors:"active"})
  await shot("contrast")
  const chrome=await input.evaluate(el=>{
    const style=getComputedStyle(el)
    return [style.backgroundColor,style.borderLeftWidth,style.boxShadow]
  })
  assert.deepEqual(chrome,["rgba(0, 0, 0, 0)","0px","none"])
  await page.keyboard.press("Tab")
  assert.equal(await page.evaluate(()=>document.activeElement.id),"jal-12")
  await page.keyboard.insertText("ignored")
  assert.equal(await page.locator("#jal-12").inputValue(),"src/main.jal")
  console.log("ok  browser template slots, selection, IME, compact/dark/high contrast, read-only Tab target")
  await page.goto("about:blank")
  await page.setViewportSize({width:480,height:240})
  await page.emulateMedia({colorScheme:"light",forcedColors:"none"})
  await page.setContent(html.replace(assets["./scene.wasm"],Buffer.from(clipped).toString("base64")))
  await input.waitFor()
  assert.equal(await input.getAttribute("placeholder"),"测试裁剪范围")
  const original=await input.elementHandle()
  await input.focus()
  await page.keyboard.insertText("ABC 视口测试 123 ABCDEFGHIJK")
  await input.evaluate(el=>el.setSelectionRange(4,8))
  for(const crop of [true,false,true]){
    const hit=await input.evaluate((el,original)=>{
      const {x,y,width,height}=el.getBoundingClientRect()
      const points=[[100,26],[72,26],[263,26],[100,6],[100,50]]
      return [el===original,document.activeElement===el,el.value,el.selectionStart,el.selectionEnd,x,y,width,height,
        ...points.map(([a,b])=>document.elementFromPoint(x+a,y+b)===el)]
    },original)
    assert.deepEqual(hit,[true,true,"ABC 视口测试 123 ABCDEFGHIJK",4,8,24,40,300,56,true,!crop,!crop,!crop,!crop])
    await shot(crop?"clipped":"revealed")
    await page.locator("#jal-20").click()
  }
  console.log("ok  browser field, unchanged selection and four clipped edges through two transitions")
  const clips=create(sample)
  const frame=x=>clips({width:320,height:200,kind:1,x}).controls
  const overlays=await browser.newPage()
  await overlays.setContent('<style>*{margin:0}button{position:absolute;box-sizing:border-box}</style><main></main>')
  const mod="data:text/javascript;base64,"+readFileSync(new URL("../ui/web/controls.mjs",import.meta.url)).toString("base64")
  const out=await overlays.evaluate(async({mod,original,covered})=>{
    const {createControls}=await import(mod)
    const update=createControls(document.querySelector("main"),()=>{})
    const buttons=()=>[...document.querySelectorAll("button")]
    update(original)
    const [a,b,c]=buttons()
    c.style.pointerEvents="none"
    const hit=(x,y)=>document.elementFromPoint(x,y).id
    const results=[hit(55,25)]
    update(covered)
    results.push(a.inert,a.disabled,b.inert,hit(55,25),hit(95,15))
    a.focus()
    results.push(document.activeElement===a)
    update(original)
    a.focus()
    results.push(document.activeElement===a,hit(55,25),b.style.clipPath)
    return results
  },{mod,original:frame(0),covered:frame(2)})
  assert.deepEqual(out,["jal-2",true,true,false,"","jal-2",false,true,"jal-2",""])
  assert.deepEqual(errors,[])
  console.log("ok  browser paint mask, blocked focus and hit testing, dismissal restores original target")
}finally{await browser.close()}
