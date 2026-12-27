// Open the packaged JAL examples, including the real browser control host.
// Usage: node tests/ui-samples.mjs [screenshot-directory [case ...]]
import {strict as assert} from "node:assert"
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {fileURLToPath,pathToFileURL} from "node:url"
import {execFileSync} from "node:child_process"
import {scenarios} from "../tools/gallery-samples.mjs"

const root=fileURLToPath(new URL("../",import.meta.url))
const samples=scenarios()
const checks={
  async ScrollDocument({page,id,key,focus,expect,click,shot}){
    assert.match(await id(22).innerText(),/第一章/)
    await focus(21)
    await key("ArrowDown")
    assert.match(await id(22).innerText(),/清晨/)
    await key("End")
    assert.match(await id(20).innerText(),/另\s*一端/)
    await click(11)
    assert.match(await id(20).innerText(),/另\s*一端/)
    await shot("large")
    await click(10)
    assert.match(await id(22).innerText(),/第一章/)
    const b=await id(21).boundingBox()
    await page.mouse.move(b.x+10,b.y+7)
    await page.mouse.down()
    await page.mouse.move(b.x+10,b.y+b.height-3,{steps:6})
    await page.mouse.up()
    await expect(21)
    assert.match(await id(20).innerText(),/另\s*一端/)
    await key("Home")
    assert.match(await id(22).innerText(),/第一章/)
    await page.mouse.move(80,140)
    await page.mouse.wheel(0,80)
    await page.waitForFunction(()=>!document.getElementById("jal-20").innerText.includes("第一章"))
  },
  async Thumb({id,status,key,focus,drag,expect,page,click}){
    await focus(10)
    await key("ArrowRight")
    assert.equal(await status(),"41")
    await key("Home")
    await drag(10,-100,0)
    await expect(10)
    assert.equal(await status(),"20")
    await key("End")
    assert.equal(await status(),"100")
    const b=await id(10).boundingBox()
    await page.mouse.move(b.x+b.width-10,b.y+b.height/2)
    await page.mouse.down()
    await page.mouse.move(0,b.y,{steps:5})
    await page.mouse.up()
    assert.equal(await status(),"0")
    await key("PageDown")
    assert.equal(await status(),"20")
    await click(11)
    assert.equal(await status(),"0")
  },
  async Track({id,key,focus}){
    await focus(10)
    await key("End")
    assert.equal(await id(35).innerText(),"30")
    await key("PageUp")
    assert.equal(await id(35).innerText(),"24")
  },
  async RangeSlider({id,click,key,status,focus,drag,expect}){
    await drag(21,46,0)
    await expect(21)
    const value=Number(await status())
    assert(value>20&&value<80)
    await key("ArrowRight")
    assert.equal(Number(await status()),value+1)
    await key("End")
    assert.equal(await status(),"80")
    await key("Home")
    for(let i=1;i<=30;i++){
      await key("ArrowRight")
      assert.equal(Number(await status()),i)
    }
    await focus(22)
    await key("ArrowRight")
    assert.equal(await id(61).innerText(),"81")
    await click(10)
    assert.equal(await id(61).innerText(),"100")
  },
  async SegmentedTrackBar({click,status,key}){
    await click(11)
    assert.equal(await status(),"50%")
    await key("ArrowRight")
    assert.equal(await status(),"60%")
  },
  async TickBar({click,status}){
    await click(12)
    assert.equal(await status(),"65%")
  },
  async ProgressBar({click,status,shot}){
    for(let i=0;i<10;i++)await click(10)
    assert.equal(await status(),"100%")
    await shot("done")
    await click(10)
    assert.equal(await status(),"0%")
  },
  async TreeView({id,click,key,expect}){
    await click(40)
    await expect(14)
    await key("ArrowLeft")
    await expect(12)
    await key("ArrowLeft")
    assert(!await id(14).count())
    await key("ArrowRight")
    await key("ArrowDown")
    await expect(13)
  },
  async JsonTreeViewer({click,key,expect}){
    await click(40)
    await expect(14)
    await key("Home")
    await expect(11)
    await click(13)
    await click(40)
    await expect(14)
  },
  async TreeDataGrid({id,click}){
    await click(40)
    assert.equal(await id(26).innerText(),"5")
    await click(12)
    assert.equal(await id(24).innerText(),"3")
    await click(40)
  },
  async PropertyGrid({id,click,key}){
    await id(12).fill("34")
    assert.equal(await id(12).getAttribute("aria-invalid"),"true")
    await key("Escape")
    assert.equal(await id(12).inputValue(),"18")
    await id(12).fill("24")
    await id(18).fill("#8d83ff")
    await click(16)
    await click(14)
    await click(14)
  },
  async DatePicker({id,key,focus,expect,shot}){
    await id(10).fill("2026-02-29")
    assert.equal(await id(10).getAttribute("aria-invalid"),"true")
    assert.equal(await id(10).getAttribute("aria-errormessage"),"jal-70")
    await shot("error-state")
    await key("Escape")
    assert(!await id(10).getAttribute("aria-invalid"))
    await id(10).fill("2024-02-29")
    await id(59).waitFor()
    await id(10).fill("2024-02-30")
    await shot("invalid")
    await key("Escape")
    assert.equal(await id(10).inputValue(),"2024-02-29")
    await focus(59)
    await key("ArrowRight")
    await expect(31)
    await key("ArrowRight")
    await expect(32)
  },
  async Grid({id,click}){
    const first=await id(20).innerText()
    await click(10)
    assert.notEqual(await id(20).innerText(),first)
  },
  async DockPanel({id,click}){
    const left=await id(31).boundingBox()
    await click(10)
    assert((await id(31).boundingBox()).x>left.x)
  },
  async ContentDialog({id,click,key,expect}){
    await click(10)
    await expect(24)
    await key("Tab")
    await expect(23)
    await key("Escape")
    await expect(10)
    await click(10)
    await click(24)
    await expect(10)
    assert.equal(await id(10).innerText(),"重新收藏")
    await click(10)
    await click(10)
  },
  async ToolTip({id,click,key,focus}){
    await focus(10)
    assert(await id(20).count())
    await key("Escape")
    assert(!await id(20).count())
    await click(11)
  },
  async TitleBarButton({page,id,click,key,focus,shot}){
    await focus(22)
    await key("Enter")
    assert.equal(await id(10).innerText(),"还原预览")
    await shot("max")
    await page.getByRole("button",{name:"最小化"}).click()
    assert.equal(await id(60).innerText(),"报表已最小化")
    await click(10)
    assert.equal(await id(10).innerText(),"还原预览")
    await page.getByRole("button",{name:"关闭",exact:true}).click()
    assert.equal(await id(60).innerText(),"报表已关闭")
    await click(10)
    assert.equal(await id(10).innerText(),"最大化预览")
  },
  async InfoBar({id,click,shot}){
    await id(11).fill("保留修改")
    await click(10)
    await shot("saved")
    await click(21)
    assert.equal(await id(20).count(),0)
    assert.equal(await id(11).inputValue(),"保留修改")
  },
  async StatusBar({click,id,shot}){
    await click(31)
    assert.equal(await id(21).innerText(),"1/3")
    await click(10)
    await click(10)
    assert.equal(await id(21).innerText(),"3/3")
    await shot("done")
    await click(10)
    assert.equal(await id(21).innerText(),"0/3")
  },
  async SplashScreen({id,click,shot}){
    await shot("opening")
    for(let i=0;i<3;i++)await click(10)
    assert.equal(await id(22).innerText(),"工作区已就绪")
  },
  async MediaVideoSurface({page,click,status,shot}){
    assert.equal(await status(),"1")
    await click(11)
    assert.equal(await status(),"2")
    await click(10)
    await page.waitForFunction(()=>document.querySelector("#jal-60").innerText!=="2")
    await click(10)
    const stopped=Number(await status())
    await shot("paused")
    await click(11)
    assert.equal(await status(),String(stopped%8+1))
  },
  async ToastNotificationHost({id,click,focus,shot}){
    await click(10)
    await click(11)
    await focus(21)
    await shot("two")
    await click(21)
    assert(!await id(20).count())
    assert(await id(31).count())
  },
  async GroupBox({id,click}){
    await click(10)
    assert.equal(await id(10).getAttribute("aria-expanded"),"true")
  },
  async Heatmap({focus,key,status,click,shot}){
    await focus(20)
    await key("Home")
    assert.equal(await status(),"0")
    await key("ArrowDown")
    assert.equal(await status(),"11")
    await shot("key")
    await click(10)
    assert.equal(await status(),"12")
  },
  async LineChart({id,page,focus,key,click,shot}){
    for(const [i,label] of [..."一二三四五六日"].entries())
      assert.equal(await id(30+i).innerText(),label)
    const coord=async()=>Math.round((await id(31).boundingBox()).x)
    const start=await coord()
    await focus(40)
    await key("ArrowRight")
    await key("Space")
    const tip=value=>page.waitForFunction(v=>document.getElementById("jal-41")?.innerText===v,String(value))
    await tip(32)
    assert.equal(await id(10).innerText(),"当天 +5")
    await click(10)
    await tip(37)
    await focus(40)
    await key("=")
    assert.notEqual(await coord(),start)
    await shot("zoomed")
    await click(11)
    assert.equal(await coord(),start)
    await focus(40)
    await key("Control+=")
    assert.equal(await coord(),start)
    await key("NumpadAdd")
    assert.notEqual(await coord(),start)
    await key("0")
    assert.equal(await coord(),start)
    await key("Enter")
    assert.equal(await id(10).innerText(),"每天 +5")
    await key("Enter")
    assert.equal(await id(10).innerText(),"当天 +5")
    await key("Escape")
    assert.equal(await id(10).innerText(),"每天 +5")
    for(let i=0;i<3;i++)await click(10)
    await page.waitForFunction(()=>document.getElementById("jal-24")?.innerText==="120")
    await id(41).waitFor({state:"hidden"})
  },
  async CandlestickChart({focus,key,status,click,shot}){
    await focus(20)
    await key("Home")
    assert.equal(await status(),"58")
    await key("ArrowRight")
    assert.equal(await status(),"45")
    await shot("key")
    await click(10)
    assert.equal(await status(),"46")
  },
  async ChartLegend({page,click,key,focus,shot}){
    await click(50)
    await focus(40)
    await key("ArrowRight")
    await shot("single")
    await click(50)
    await page.mouse.click(96,92)
  },
  async CommandBar({page,id,click,key,expect,shot}){
    await click(15)
    await expect(23)
    await key("End")
    await expect(25)
    await key("Enter")
    await click(15)
    await shot("overflow")
    await page.setViewportSize({width:590,height:480})
    await id(14).waitFor()
    assert.equal(await id(14).getAttribute("aria-pressed"),"true")
  },
  async Ribbon({click,key,focus,expect}){
    await click(30)
    await click(22)
    await focus(13)
    await key("ArrowLeft")
    await expect(12)
    await key("ArrowRight")
    await expect(13)
  },
  async Menu({click,key,focus,expect,shot}){
    await focus(21)
    await key("ArrowDown")
    await expect(22)
    await key("ArrowRight")
    await expect(31)
    await shot("sub")
    await key("Escape")
    await expect(22)
    await key("ArrowDown")
    await expect(24)
    await key("Escape")
    await expect(10)
    await click(10)
    await expect(21)
  },
  async DockLayout({id,click,drag}){
    await drag(13,20,150,"hover")
    assert(await id(21).count())
    await click(22)
    assert(!await id(21).count())
    await click(30)
    await id(11).waitFor()
  },
  async GridSplitter({id,key,focus,drag}){
    const start=await id(11).boundingBox()
    await focus(11)
    await key("End")
    await key("ArrowLeft")
    await drag(11,-36,0)
    assert.notEqual((await id(11).boundingBox()).x,start.x)
  },
  async SwipeControl({page,id,click,status,drag,key,focus,shot}){
    async function opened(){
      await id(11).waitFor({state:"visible"})
      await page.waitForFunction(()=>document.getElementById("jal-11")?.disabled===false)
    }
    const closed=async()=>page.waitForFunction(()=>document.getElementById("jal-60")?.getBoundingClientRect().width>=247)
    await drag(60,-100,0)
    await opened()
    await shot("opened")
    await click(11)
    assert((await status()).includes("已完成"))
    await click(12)
    await click(10)
    await opened()
    await click(10)
    await closed()
    await focus(10)
    await key("Alt+ArrowLeft")
    await opened()
    await key("Escape")
    await closed()
    await key("Alt+ArrowLeft")
    await opened()
    await key("Enter")
    assert((await status()).includes("已完成"))
    await click(12)
    const b=await id(60).boundingBox()
    const x=b.x+b.width-12,y=b.y+b.height/2
    await page.mouse.move(x,y)
    await page.mouse.down()
    await page.mouse.move(x-182,y,{steps:8})
    await page.mouse.move(x-4,y,{steps:8})
    await page.mouse.up()
    await closed()
    assert(!(await status()).includes("已完成"))
    await page.mouse.move(x,y)
    await page.mouse.down()
    await page.mouse.move(x-190,y,{steps:8})
    await page.mouse.up()
    assert((await status()).includes("已完成"))
    await click(12)
    await drag(60,-90,0)
    await opened()
  },
  async RibbonQuickAccessToolBar({click,key}){
    await click(16)
    await key("End")
    await key("Enter")
    await click(16)
  },
  async SplitButton({click,key,expect,shot}){
    await click(11)
    await expect(21)
    await key("ArrowDown")
    await expect(22)
    await shot("menu")
    await key("Enter")
    await expect(10)
  },
  async NavigationView({key,focus,expect}){
    await focus(13)
    await key("ArrowDown")
    await expect(15)
    await key("ArrowUp")
    await expect(13)
  },
  async RepeatButton({page,status,down}){
    await down(10)
    await page.waitForTimeout(840)
    await page.mouse.up()
    assert(+await status()>1)
    const last=await status()
    await page.waitForTimeout(300)
    assert.equal(await status(),last)
  },
  async NumberBox({id,key,status,shot}){
    const editor=id(11)
    await editor.fill("13")
    assert.equal(await editor.getAttribute("aria-errormessage"),"jal-17")
    assert.equal(await status(),"2")
    await shot("invalid")
    await key("Escape")
    assert.equal(await editor.inputValue(),"2")
    await editor.fill("2+3")
    await key("Enter")
    assert(!await editor.getAttribute("aria-invalid"))
    assert.equal(await status(),"5")
    await key("PageUp")
    assert.equal(await status(),"8")
    assert(await id(13).isDisabled())
    await key("ArrowDown")
    assert.equal(await status(),"7")
    await key("Tab")
    assert.equal(await editor.inputValue(),"7 人")
  },
  async ComboBox({id,click,key}){
    await click(10)
    assert.equal(await id(10).getAttribute("aria-expanded"),"true")
    assert.equal(await id(10).getAttribute("aria-controls"),"jal-11")
    await key("End")
    await key("Enter")
    assert.equal(await id(10).getAttribute("aria-expanded"),"false")
    assert(!await id(10).getAttribute("aria-controls"))
  },
  async DataGrid({page,id,key,status,shot}){
    const center=async n=>{
      const b=await id(n).boundingBox()
      return [b.x+b.width/2,b.y+b.height/2]
    }
    const press=async n=>page.mouse.click(...await center(n))
    assert.equal(await id(137).innerText(),"铅笔")
    await press(153)
    assert.equal(await id(137).innerText(),"信封")
    await press(139)
    assert.equal(await status(),"已复核 0 / 3")
    await key("Space")
    assert.equal(await status(),"已复核 1 / 3")
    const [x,y]=await center(152)
    const last=await id(154).boundingBox()
    await page.mouse.move(x,y)
    await page.mouse.down()
    await page.mouse.move(last.x+last.width-7,y,{steps:8})
    await page.mouse.up()
    assert.equal(await id(154).innerText(),"物料")
    assert.equal(await id(139).innerText(),"信封")
    await press(152)
    assert.equal(await id(139).innerText(),"纸张")
    await shot("reordered")
    const first=await id(137).boundingBox()
    const edge=first.x+first.width+8
    await page.mouse.move(edge,y)
    await page.mouse.down()
    await page.mouse.move(edge+24,y,{steps:4})
    await page.mouse.up()
    assert((await id(137).boundingBox()).width>first.width+16)
  },
  async DataGridTextColumn({id,click,key,expect,status}){
    await click(16)
    await id(16).fill("潘晓")
    await key("Enter")
    assert.equal(await id(16).innerText(),"潘晓")
    await click(17)
    await expect(40)
    await key("Enter")
    assert.equal(await id(17).innerText(),"到店")
    await expect(17)
    await click(18)
    assert.match(await status(),/021/)
    await click(12)
    assert.equal(await id(16).innerText(),"林江")
  },
  async VirtualWrap({page,id,click,key,focus,shot}){
    await focus(10)
    await key("End")
    await id(32).waitFor()
    assert.equal(await id(32).innerText(),"10000")
    await shot("end")
    await click(11)
    assert.equal(await id(20).innerText(),"1")
    await page.mouse.move(82,102)
    await page.mouse.wheel(0,80)
    await id(20).waitFor({state:"detached"})
    assert(!await id(20).count())
    assert.equal(await id(23).innerText(),"7")
  },
  async DataGridRow({click,status}){
    await click(17)
    assert.equal(await status(),"36")
  },
  async CodeEditor({id,click}){
    const field=id(10),src=await field.inputValue()
 await field.fill("组合e\u0301👩‍💻")
    await field.fill("")
    await click(11)
    assert.equal(await field.inputValue(),"组合e\u0301👩‍💻")
    await click(11)
    assert.equal(await field.inputValue(),src)
    await click(12)
    assert.equal(await field.inputValue(),"组合e\u0301👩‍💻")
  },
  async RichTextBox({id,click}){
    await id(10).fill("会议纪要")
    await click(11)
    await click(12)
    assert.equal(await id(21).innerText(),"会议纪要")
  },
  async DocumentViewer({page,id,click,shot}){
    for(let i=0;i<12&&await id(12).isEnabled();i++)await click(12)
    assert(await id(12).isDisabled())
    assert.match(await id(20).innerText(),/汽笛声/)
    assert.equal(await page.evaluate(()=>scrollY),0)
    await shot("last")
    await page.setViewportSize({width:800,height:590})
    await page.waitForFunction(()=>document.querySelector("canvas").getBoundingClientRect().height===590)
    assert.match(await page.locator("#controls").innerText(),/汽笛声/)
    await click(11)
    await id(20).waitFor()
    assert.match(await id(20).innerText(),/第一章/)
    assert(await id(10).isDisabled())
  },
  async MarkdownTableCell({id,click}){
    assert.equal(await id(41).innerText(),"蓝|黑")
    await click(10)
    assert.equal(await id(32).innerText(),"30")
  },
  async MarkdownCode({id,click}){
    assert(await id(20).locator("span").count())
    await click(10)
    assert.equal(await id(20).locator("span").count(),0)
    await click(10)
  },
  async TreeSelector({id,click,key,expect,shot}){
    assert.equal(await id(10).getAttribute("aria-haspopup"),"tree")
    await click(10)
    await expect(12)
    assert.equal(await id(11).getAttribute("role"),"tree")
    await key("End")
    await expect(15)
    await key("ArrowRight")
    await expect(14)
    assert.equal(await id(15).innerText(),"界面")
    await shot("expanded")
    await key("ArrowDown")
    await expect(15)
    await key("Enter")
    await expect(10)
    assert.equal(await id(10).innerText(),"界面")
    await key("ArrowDown")
    await expect(15)
    await key("Home")
    await key("Escape")
    await expect(10)
    assert.equal(await id(10).innerText(),"界面")
    await click(40)
    await expect(10)
    assert.equal(await id(10).innerText(),"选择目录")
  },
  async PasswordBox({id,click,key}){
    const field=id(20)
    await field.fill("e\u0301城👩‍💻")
    assert.equal(await field.inputValue(),"•••")
    await key("Home")
    await key("ArrowRight")
    await key("Delete")
    assert.equal(await field.inputValue(),"••")
    await click(10)
    assert.equal(await field.inputValue(),"")
    await id(21).waitFor()
  },
  async Table({id,click}){
    assert.equal(await id(20).getAttribute("aria-pressed"),"true")
    await click(21)
    assert.equal(await id(21).getAttribute("aria-pressed"),"true")
    assert.equal(await id(20).getAttribute("aria-pressed"),"false")
  },
  async WebView({page,id,click,shot}){
    assert.match(await id(34).innerText(),/整理/)
    await click(10)
    await click(20)
    const view=page.frameLocator("#jal-21 iframe")
    await view.locator("h2").waitFor()
    assert.equal(await view.locator("h2").innerText(),"今日计划")
    await shot("document")
    await click(10)
    assert.equal(await page.locator("#jal-21 iframe").count(),0)
  },
}
const landscape=new Set(["DataGrid","DataGridTextColumn","VirtualWrap","TreeView","DataGridRow"])
const compact=new Set(["TitleBarButton","InfoBar","StatusBar","SplashScreen","MediaVideoSurface","Heatmap","LineChart","CandlestickChart","ScrollDocument","Thumb","Track","RangeSlider","SegmentedTrackBar","TickBar","ProgressBar","CodeEditor","RichTextBox","DocumentViewer","MarkdownTableCell","MarkdownCode","TreeSelector","PasswordBox","Table","WebView"])
const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
const images=process.argv[2]
const only=process.argv.slice(3)
for(const name of only)assert(Object.hasOwn(checks,name),"Unknown example "+name)
if(images)mkdirSync(images,{recursive:true})
const browser=await chromium.launch({executablePath:process.env.JALIUM_BROWSER,args:["--disable-gpu"]})
const out=mkdtempSync(join(tmpdir(),"jal-ui-check-"))

async function run(name,check){
  const file=join(out,name+".jal")
  writeFileSync(file,samples.get(name).source)
  execFileSync(process.execPath,["tools/ui-package.mjs",file,"--target","wasm32","--release","-o",join(out,name)],
    {cwd:root,windowsHide:true})
  const width=landscape.has(name)?520:280
  const height=landscape.has(name)||compact.has(name)?306:480
  const page=await browser.newPage({viewport:{width,height},colorScheme:landscape.has(name)?"light":"dark",offline:true})
  const errors=[]
  page.on("pageerror",e=>errors.push(e.message))
  page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
  page.setDefaultTimeout(4000)
  const id=n=>page.locator("#jal-"+n)
  const click=n=>id(n).click(),key=k=>page.keyboard.press(k),focus=n=>id(n).focus()
  const status=()=>id(60).innerText()
  const expect=n=>page.waitForFunction(target=>document.activeElement.id===target,"jal-"+n)
  const shot=async tag=>{
    if(images)await page.screenshot({path:join(images,name+(tag?"-"+tag:"")+".png")})
  }
  async function down(n){
    const r=await id(n).boundingBox()
    await page.mouse.move(r.x+r.width/2,r.y+r.height/2)
    await page.mouse.down()
    return r
  }
  async function drag(n,dx,dy,tag){
    const r=await down(n)
    await page.mouse.move(r.x+r.width/2+dx,r.y+r.height/2+dy,{steps:7})
    if(tag)await shot(tag)
    await page.mouse.up()
  }
  try{
    await page.goto(pathToFileURL(join(out,name,"index.html")).href)
    await id(1).waitFor()
    assert.equal((await page.locator("canvas").boundingBox()).height,height)
    await check({page,id,click,key,focus,expect,status,shot,down,drag})
    await shot()
    assert.deepEqual(errors,[])
    assert.equal(await page.locator("p[role=alert]").innerText(),"")
    console.log("ok",name,width,height)
  }catch(error){
    await shot("failure")
    throw new Error(name+" "+error.message,{cause:error})
  }finally{await page.close()}
}
try{
  for(const name of only.length?only:Object.keys(checks))await run(name,checks[name])
}finally{
  await browser.close()
  rmSync(out,{recursive:true,force:true})
}
