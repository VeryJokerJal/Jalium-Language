// Exercise the same packaged controls on touch-capable pages in each engine.
// node tests/ui-portable.mjs PATH/preview OUTPUT [chromium firefox webkit edge]
import assert from "node:assert/strict"
import {mkdirSync,realpathSync} from "node:fs"
import {join} from "node:path"
import {pathToFileURL} from "node:url"
import {launch} from "./ui-engines.mjs"

const [preview,out,...engines]=process.argv.slice(2)
assert(preview&&out)
mkdirSync(out,{recursive:true})
const phone={width:390,height:844},desktop={width:1160,height:800}
for(const engine of engines.length?engines:["chromium","firefox","webkit"]){
  const browser=await launch(engine)
  try{
    const page=await browser.newPage({hasTouch:true,deviceScaleFactor:2,viewport:phone,
      reducedMotion:"reduce",locale:"zh-CN",offline:engine!=="webkit"})
    page.setDefaultTimeout(6000)
    const errors=[]
    page.on("pageerror",e=>errors.push(String(e)))
    await page.route(/^https?:/,r=>{errors.push(r.request().url());return r.abort()})
    const id=n=>page.locator("#jal-"+n)
    const attr=(n,a)=>id(n).getAttribute("aria-"+a)
    const tap=n=>id(n).tap()
    const focus=()=>page.evaluate(()=>document.activeElement?.id)
    const key=k=>page.keyboard.press(k)
    let sample
    async function open(name,ready,size=phone){
      sample=name
      await page.setViewportSize(size)
      await page.goto(pathToFileURL(realpathSync(join(preview,name+".html"))).href)
      await id(ready).waitFor()
    }
    async function verify(){
      assert.equal(await page.locator("p").innerText(),"",sample)
      assert.deepEqual(errors,[],sample)
      await page.screenshot({path:join(out,engine+"-"+sample+".png")})
      console.log("ok ",engine,browser.version(),sample)
    }

    await open("intervals",20)
    await tap(20)
    assert.equal(await id(10).innerText(),"00:15")
    await id(20).focus()
    await key("ArrowLeft")
    assert.equal(await focus(),"jal-22")
    assert.equal(await attr(22,"checked"),"true")
    for(const value of ["true","mixed","false"]){
      await tap(23)
      assert.equal(await attr(23,"checked"),value)
    }
    await verify()

    await open("ranges",11)
    await tap(4)
    assert.equal(await attr(11,"valuenow"),"12.00")
    await id(11).focus()
    await key("ArrowRight")
    assert.equal(await attr(11,"valuenow"),"12.25")
    await id(21).focus()
    await key("End")
    assert.equal(await attr(21,"valuenow"),"22")
    assert.equal(await attr(22,"valuenow"),"24")
    await verify()

    await open("quantities",21)
    await tap(21)
    await id(21).fill("(１．５+２)*３")
    await key("Enter")
    assert.equal(await id(21).inputValue(),"10.5")
    await key("ArrowUp")
    assert.equal(await id(21).inputValue(),"10.6")
    await id(21).fill("1/0")
    await key("Enter")
    assert.equal(await attr(21,"invalid"),"true")
    assert.equal(await id(27).innerText(),"除数不能为零")
    await key("Escape")
    assert.equal(await id(21).inputValue(),"10.6")
    await verify()

    await open("text-box",10)
    await tap(10)
    await page.keyboard.insertText("春日 纸品工坊 🌱")
    await id(10).evaluate(e=>e.setSelectionRange(3,7,"backward"))
    await page.emulateMedia({colorScheme:"dark"})
    await page.setViewportSize({width:844,height:390})
    await page.waitForFunction(()=>document.querySelector("canvas").width===1688)
    assert.equal(await focus(),"jal-10")
    assert.deepEqual(await id(10).evaluate(e=>[e.value,e.selectionStart,e.selectionEnd,e.selectionDirection]),
      ["春日 纸品工坊 🌱",3,7,"backward"])
    await key("Tab")
    assert.equal(await focus(),"jal-12")
    assert.equal(await attr(12,"readonly"),"true")
    await verify()

    await open("inbox",106)
    await tap(107)
    assert.equal(await id(111).innerText(),"已完成")
    await tap(107)
    assert.equal(await id(111).innerText(),"待处理")
    await id(112).focus()
    await key("Shift+F10")
    await id(100).waitFor()
    await verify()
    await key("Escape")
    await id(112).waitFor()

    await open("series",40)
    await tap(2)
    assert.equal(await id(30).innerText(),"周四")
    await tap(10)
    await tap(11)
    assert.equal(await id(42).innerText(),"暂无可见数据")
    await tap(10)
    await id(40).focus()
    await key("ArrowRight")
    await key("Enter")
    await id(41).waitFor()
    assert.match(await id(41).innerText(),/^-?\d+$/)
    await verify()

    await open("interactions",11,desktop)
    await id(11).fill("2^3+1")
    await key("Enter")
    assert.equal(await id(11).inputValue(),"9.00")
    await tap(24)
    assert.equal(await attr(24,"checked"),"true")
    await verify()

    await open("studio",200,desktop)
    await tap(200)
    await id(202).waitFor()
    await key("ArrowDown")
    await key("Enter")
    assert.match(await id(200).innerText(),/海棠/)
    await id(210).fill("设计")
    await key("ArrowDown")
    assert.equal(await attr(210,"activedescendant"),"jal-213")
    await key("Enter")
    assert.equal(await id(210).inputValue(),"交互设计")
    await verify()

    await open("workbook",1001,desktop)
    assert.equal(await id(1000).getAttribute("role"),"grid")
    await page.touchscreen.tap(370,174)
    assert.match(await attr(1001,"label"),/数量.*260/)
    await key("F2")
    await id(1002).fill("-1")
    await key("Enter")
    assert.equal(await attr(1002,"errormessage"),"jal-1008")
    await id(1002).fill("280")
    await key("Tab")
    assert.match(await attr(1001,"label"),/单价/)
    assert.match(await id(38).innerText(),/2,229/)
    await key("Control+z")
    assert.match(await id(38).innerText(),/2,209/)
    await verify()
  }finally{await browser.close()}
}
