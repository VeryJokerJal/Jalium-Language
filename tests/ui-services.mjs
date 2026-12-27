// Run with an offline examples/ui/services package. No physical recording
// devices, actual OS notifications, user files or external requests.
import {strict as assert} from "node:assert"
import {mkdirSync} from "node:fs"
import {join} from "node:path"
import {pathToFileURL} from "node:url"

const {chromium}=await import(process.env.JALIUM_PLAYWRIGHT||"playwright-core")
const [file,images]=process.argv.slice(2)
if(images)mkdirSync(images,{recursive:true})
const browser=await chromium.launch({executablePath:process.env.JALIUM_BROWSER,args:[
  "--disable-gpu","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"
]})
// Eight seconds of mono silence for the browser's built-in WAV decoder.
function audio(){
  const bytes=Buffer.alloc(44+16000*8)
  bytes.write("RIFF");bytes.writeUInt32LE(bytes.length-8,4)
  bytes.write("WAVEfmt ",8);bytes.writeUInt32LE(16,16)
  bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22)
  bytes.writeUInt32LE(8000,24);bytes.writeUInt32LE(16000,28)
  bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34)
  bytes.write("data",36);bytes.writeUInt32LE(bytes.length-44,40)
  return {name:"silence.wav",mimeType:"audio/wav",buffer:bytes}
}
try{
  for(const [width,height] of [[280,306],[900,560],[375,640],[520,306]]){
    const page=await browser.newPage({offline:true,viewport:{width,height}})
    page.setDefaultTimeout(4000)
    const errors=[]
    page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url())})
    page.on("pageerror",e=>errors.push(e.message))
    await page.addInitScript(()=>{
      window.tracks=[];window.alerts=[];window.revokes=[];window.grants=0
      Object.defineProperty(window,"Notification",{configurable:true,value:class {
        static permission="default"
        static async requestPermission(){return window.permission||"denied"}
        constructor(title,options){alerts.push({title,body:options.body})}
        close(){this.onclose?.()}
      }})
      const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia=async options=>{
        grants++
        if(window.deny)throw new DOMException("denied","NotAllowedError")
        if(options.audio!==false||options.video!==true)throw Error("unexpected capture options")
        const stream=await get(options)
        tracks.push(...stream.getTracks())
        if(window.delay)await new Promise(resolve=>window.allow=resolve)
        return stream
      }
      const revoke=URL.revokeObjectURL.bind(URL)
      URL.revokeObjectURL=url=>{revokes.push(url);revoke(url)}
    })
    await page.goto(pathToFileURL(file).href)
    const id=n=>page.locator("#jal-"+n),click=n=>id(n).click()
    const status=label=>page.waitForFunction(label=>document.querySelector("#jal-5")?.textContent===label,label)
    const shot=async name=>{if(images)await page.screenshot({path:join(images,name+"-"+width+".png")})}
    await id(100).waitFor()
    await id(100).evaluate(button=>button.click())
    assert.equal(await page.evaluate(()=>grants),0)
    await click(100);await status("播放中")
    assert(await page.locator("video").evaluate(v=>v.videoWidth>0&&v.srcObject.getAudioTracks().length===0))
    await shot("camera")
    await click(100);await status("已关闭")
    assert(await page.evaluate(()=>tracks.length===1&&tracks[0].readyState==="ended"))
    await page.evaluate(()=>{window.delay=true})
    await click(100);await status("等待用户选择或授权")
    await page.waitForFunction(()=>window.allow)
    await click(12)
    await page.evaluate(()=>allow())
    await page.waitForFunction(()=>tracks.length===2&&tracks.every(t=>t.readyState==="ended"))
    assert.equal(await page.locator("video").count(),0)
    const pick=page.waitForEvent("filechooser")
    await click(110);await (await pick).setFiles(audio())
    await status("播放中")
    await click(112);await status("已暂停")
    await click(112);await status("播放中")
    await click(113);await status("已关闭")
    assert.equal(await page.evaluate(()=>revokes.length),1)
    await click(13)
    await click(120);await status("已打开")
    await shot("document")
    await id(40).fill('<h2>本地内容</h2><img src="https://example.invalid/a"><script>window.parent.test=true</script><a href="https://example.invalid">离线</a>')
    assert.equal(await page.locator("iframe").count(),0)
    await click(120);await status("已打开")
    const inner=page.frameLocator("iframe")
    await inner.locator("h2").waitFor()
    assert.equal(await inner.locator("h2").innerText(),"本地内容")
    assert.equal(await inner.locator("script,img,a,link,object").count(),0)
    assert.equal(await page.locator("iframe").getAttribute("sandbox"),"")
    await click(14)
    assert.equal(await page.locator("iframe").count(),0)
    assert(await id(140).isDisabled())
    await click(130);await status("未获得权限")
    await page.evaluate(()=>{window.permission="granted"})
    await click(130);await status("已打开")
    assert.deepEqual(await page.evaluate(()=>alerts),[{title:"发送测试通知",body:"发布清单已更新"}])
    await click(11);await page.evaluate(()=>{window.deny=true})
    await click(100);await status("未获得权限")
    assert.deepEqual(errors,[])
    console.log("ok offline services",width,height,"fake video, rejected and late grants, decoded audio, inert document, notification double")
    await page.close()
  }
}finally{await browser.close()}
