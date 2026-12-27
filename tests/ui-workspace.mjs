// Exercise the real offline application. Run with its index.html and,
// optionally, a folder for the screenshots.
import {strict as assert} from "node:assert"
import {mkdirSync,readFileSync} from "node:fs"
import {join} from "node:path"
import {pathToFileURL} from "node:url"
import {createRenderer} from "../ui/web/runtime.mjs"

const [file,images]=process.argv.slice(2)
const assets=JSON.parse(readFileSync(file,"utf8").match(/const assets=(\{[^\n]+\})/)[1])
const render=createRenderer(Buffer.from(assets["./scene.wasm"],"base64"),
  Buffer.from(assets["./software.wasm"],"base64"),Buffer.alloc(264192))
let frames=0
for(const width of [280,281,375,518,519,520,521,569,570,571,719,720,721,900,1220])
  for(const height of [306,307,428,431,432,433,449,450,451,478,526,700]){
    function event(kind,x=0){
      let f
      try{f=render({width,height,scale:0.25,kind,x})}
      catch(error){throw new Error([width,height,kind,x,error.message].join(" "))}
      assert.equal(f.controls[0].id,1)
      assert.equal(new Set(f.controls.map(c=>c.id)).size,f.controls.length)
      for(const c of f.controls)assert(c.x+c.w<=width&&c.y+c.h<=height,c.name+" "+[width,height,c.x,c.y,c.w,c.h])
      ++frames
      return f.controls
    }
    const commands=event(frames?15:1)
    const wide=width>=720&&height>=432
    assert.equal(commands.some(c=>c.id===20),wide)
    assert.equal(commands.some(c=>c.id===206),true)
    event(6,12)
    if(!wide)event(6,13)
    event(6,11)
  }
render({width:1220,height:700,kind:4})
console.log("ok",frames,"layouts around breakpoints, bounds, unique IDs")

const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
if(images)mkdirSync(images,{recursive:true})
const browser=await chromium.launch({executablePath:process.env.JALIUM_BROWSER,args:["--disable-gpu"]})
try{
  for(const [width,height,dark] of [[280,306,true],[1100,700,true],[375,640,false],[520,306,false],[280,480,true],[720,432,false],[1280,800,false]]){
    const page=await browser.newPage({viewport:{width,height},offline:true,colorScheme:dark?"dark":"light"})
    const errors=[]
    page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
    page.on("pageerror",e=>errors.push(e.message))
    page.setDefaultTimeout(3000)
    await page.goto(pathToFileURL(file).href)
    const id=n=>page.locator("#jal-"+n),click=n=>id(n).click(),key=k=>page.keyboard.press(k)
    const focus=n=>page.waitForFunction(n=>document.activeElement.id==="jal-"+n,n)
    const shot=async name=>{
      const bad=await page.locator("#controls button,#controls h1,#controls input,#controls [role=status]").evaluateAll(es=>es.filter(e=>{
        const r=e.getBoundingClientRect()
        return !e.hidden&&(r.left<0||r.top<0||r.right>innerWidth+0.1||r.bottom>innerHeight+0.1||
          e.tagName!=="INPUT"&&e.scrollWidth>e.clientWidth+2)
      }).map(e=>[e.id,e.textContent,e.scrollWidth,e.clientWidth]))
      assert.deepEqual(bad,[],name+" "+width+" overflow "+JSON.stringify(bad))
      if(images)await page.screenshot({path:join(images,name+"-"+width+(width===280&&height===306?"x306":"")+".png")})
    }
    await id(206).waitFor()
    await shot("tasks")
    assert.equal(await id(200).getAttribute("role"),"grid")
    assert.equal(await id(206).getAttribute("role"),"gridcell")
    await click(206)
    await focus(206)
    await id(206).fill("流程验证")
    await key("Enter")
    await focus(206)
    assert.equal(await id(206).textContent(),"流程验证")
    await key("ArrowRight")
    await focus(207)
    await key("F2")
    await focus(207)
    await id(207).fill("120")
    await key("Enter")
    assert.match(await id(54).textContent(),/1 至 99/)
    await shot("invalid")
    await key("Escape")
    assert.equal(await id(207).textContent(),"6")
    await click(207)
    await id(207).fill("9")
    await click(55)
    assert.equal(await id(207).textContent(),"9")
    await click(208)
    assert.equal(await id(208).getAttribute("aria-selected"),"false")
    await click(203)
    assert.equal(await id(203).getAttribute("aria-sort"),"ascending")
    assert.equal(await id(207).textContent(),"2")
    await click(203)
    assert.equal(await id(207).textContent(),"9")
    await id(40).fill("不存在")
    assert.match(await id(70).innerText(),/没有匹配/)
    await id(40).fill("流程")
    assert.equal(await id(206).textContent(),"流程验证")
    await id(40).fill("")
    const wide=width>=720
    if(wide){
      const handle=await id(20).boundingBox()
      assert.equal(handle.width,16)
      const x=handle.x+8,y=handle.y+82,delta=width>800?84:-32
      await page.mouse.move(x,y)
      await page.mouse.down()
      await page.mouse.move(x+delta,y,{steps:14})
      await page.mouse.up()
      assert.equal((await id(20).boundingBox()).x,handle.x+delta)
      await id(20).focus()
      await key("ArrowRight")
      assert.equal((await id(20).boundingBox()).x,handle.x+delta+12)
      await shot("split")
    }else await click(13)
    assert.equal(await id(100).getAttribute("role"),"tree")
    await click(101)
    assert.equal(await id(102).count(),0)
    await click(101)
    await click(102)
    assert.match(await id(51).textContent(),/4 项/)
    await click(41)
    assert.match(await id(51).textContent(),/2 项/)
    await click(4)
    await focus(401)
    await key("ArrowDown")
    await focus(402)
    await key("Escape")
    await focus(4)
    await click(4)
    await click(403)
    await focus(504)
    assert.equal(await id(500).getAttribute("aria-modal"),"true")
    await key("Tab");await focus(503)
    await shot("reset")
    await key("Escape");await focus(4)
    await click(12)
    await shot("document")
    let pages=1
    while(await id(53).isEnabled()){
      assert(++pages<30)
      await click(53)
    }
    const back=page.getByRole("button",{name:"返回任务清单"})
    await back.click()
    assert.equal(await id(206).textContent(),"流程验证")
    await click(4);await click(403);await click(504)
    assert.equal(await id(206).textContent(),"键盘导航")
    assert(await id(52).isDisabled())
    await click(53)
    assert(await id(52).isEnabled())
    await click(52)
    await id(11).focus();await key("ArrowRight");await focus(12)
    await key("Home");await focus(11)
    await click(3)
    assert.equal(await id(3).getAttribute("aria-pressed"),String(!dark))
    if(width===1100){
      await click(206);await id(206).fill("跨尺寸编辑")
      for(const [width,height] of [[520,306],[720,432],[280,306],[280,480],[1000,680]]){
        await page.setViewportSize({width,height})
        await page.waitForFunction(w=>document.querySelector("#jal-1")?.clientWidth===w,width)
        assert.equal(await id(206).inputValue(),"跨尺寸编辑")
      }
      await key("Enter")
      assert.equal(await id(206).textContent(),"跨尺寸编辑")
    }
    assert.deepEqual(errors,[])
    console.log("ok offline workspace",width,height,"document pages",pages)
    await page.close()
  }
}finally{await browser.close()}
