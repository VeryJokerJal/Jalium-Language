"""Exercise the Jalium compiler in macOS WebKit or benchmark a worker in WebKit and Node."""
import argparse
import hashlib
import json
import runpy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import secrets
import subprocess
import sys
from threading import Thread


ROOT = Path(__file__).resolve().parents[1]
FILES = ("examples/orders/standard.jalproj", "examples/orders/00-stock.jal", "examples/orders/10-orders.jal",
         "examples/orders/standard/entry.jal", "examples/orders/standard/storage.jal",
         "web/console.mjs", "web/tcp.mjs", "web/system.mjs", "examples/standard/system/main.jal", "examples/standard/data/main.jal", "examples/standard/compat/console.jal",
         "web/session.mjs", "web/wasm-transport.mjs", "web/compiler.mjs", "web/bytes.mjs",
         "web/session-worker.mjs", "tests/web-worker.mjs", "bin/jalc.wasm", "stdlib/Std.jalpkg",
         "examples/checkout.jal", "examples/settlement.jal", "examples/budget.jal", "examples/clip.jal", "examples/pipeline.jal", "examples/pickup.jal", "examples/capacity.jal", "examples/reel.jal")
PAGE = """<!doctype html><meta charset=utf-8>
<script type=module>
let result
try {
  const {verifyWebWorker} = await import("/tests/web-worker.mjs")
  const bytes = await (await fetch("/bin/jalc.wasm")).arrayBuffer()
  const [checkout,settlement,budget,clip,pipeline,pickup,capacity,reel] = await Promise.all(["checkout","settlement","budget","clip","pipeline","pickup","capacity","reel"].map(
    name => fetch("/examples/" + name + ".jal").then(response => response.text())))
  const {openWorkerSession} = await import("/web/session.mjs")
  const stdlib = new Uint8Array(await (await fetch("/stdlib/Std.jalpkg")).arrayBuffer())
  const session = await openWorkerSession(bytes, "wasm32", {stdlib})
  try {
    const source = 'main=Math.max(2,Text.length("你👍🏽好")?);'
    const initial = await session.compile([source, "use Std.Math; use Std.Text;"])
    const changed = await session.edit(source.indexOf("2"), 1, "5")
    for (const [image, expected] of [[initial,3], [changed,5], [await session.restart(),5]]) {
      const app = await WebAssembly.instantiate(image.bytes, {env:{}})
      if (app.instance.exports.main() !== expected) throw new Error("Wrong Std result")
    }
    const {runConsole} = await import("/web/console.mjs")
    const {runTcp} = await import("/web/tcp.mjs")
    const socketImage = await session.compile('use Std.Net.Tcp;main={s=Tcp.listen(Tcp.loopback,0)?;Tcp.close(s)?;}')
    if (!WebAssembly.Suspending || !WebAssembly.promising) {
      let missing=false
      try { await runTcp(socketImage.bytes,{}) }
      catch(error) { missing=String(error).includes("promise integration") }
      if (!missing) throw Error("Missing JSPI was not reported")
    } else if (!globalThis.TCPServerSocket) {
      if(await runTcp(socketImage.bytes,{})!==0xffffffff)throw Error("Unexpected ambient listener")
    }
    const fileSource = await (await fetch("/examples/standard/system/main.jal")).text()
    const file = new WebAssembly.Module((await session.compile(fileSource)).bytes)
    if (runConsole(file) !== 69) throw new Error("Unexpected ambient file access")
    const log = []
    let released = false
    const result = runConsole(file, {
      system:{files:{
        open(path) {
          if (new TextDecoder().decode(path)!=="README.md") throw Error("Incorrect file path")
          return 7
        },
        read(fd,n) {
          if (fd!==7 || n!==8) throw Error("Incorrect file borrow")
          return new TextEncoder().encode("granted")
        },
        close(fd) { released = fd===7 }
      }},
      writeFrom(bytes){log.push(...bytes);return bytes.length}
    })
    if (result || !released || new TextDecoder().decode(Uint8Array.from(log))!=="granted\\n")
      throw new Error("File grant or cleanup failed")
    const documentSource=await (await fetch("/examples/standard/data/main.jal")).text()
    const documentApp=new WebAssembly.Module((await session.compile(documentSource)).bytes)
    if(runConsole(documentApp)!==0xffffffff)throw Error("Unexpected ambient write access")
    const fileBytes=[],report=[]
    let position=0,closed=false,flushed=false
    const documentStatus=runConsole(documentApp,{
      system:{files:{
        open(name,mode){
          if(new TextDecoder().decode(name)!=="海湾.jdata"||mode!==1)throw Error("Unexpected create request")
          return 1
        },
        write(fd,chunk){
          const size=Math.min(chunk.length,3)
          for(let i=0;i<size;i++)fileBytes[position++]=chunk[i]
          return size
        },
        flush(){flushed=true},
        seek(fd,at){position=at},
        read(fd,n){
          const at=position
          position=Math.min(fileBytes.length,at+Math.min(n,2))
          return Uint8Array.from(fileBytes.slice(at,position))
        },
        close(){closed=true}
      }},
      writeFrom(chunk){report.push(...chunk);return chunk.length}
    })
    if(documentStatus||!flushed||!closed||fileBytes.length!==93||
       new TextDecoder().decode(Uint8Array.from(report))!=="12345678901234567890.000000000001\\n2024-03-01T00:00:00Z\\n")
      throw Error("Invalid short-transfer JSON document")
    const path = await session.compile(['main=Path.fileNameStart("a/b")?;', "use Std.IO.Path;"])
    const filename = await WebAssembly.instantiate(path.bytes, {env:{read:()=>256,write:()=>{}}})
    if (filename.instance.exports.main() !== 2) throw new Error("Wrong path offset")
    const echo = await (await fetch("/examples/standard/compat/console.jal")).text()
    const module = new WebAssembly.Module((await session.compile(echo)).bytes)
    if (runConsole(module) !== 74) throw new Error("Missing input reported as EOF")
    const row = "你👍🏽好á🇨🇳👨‍👩‍👧‍👦"
    const input = new TextEncoder().encode(row + "\\r\\n\\n" + row)
    let index = 0
    const output = []
    const status = runConsole(module, {
      bufferSize: 7,
      readInto(bytes) {
        if (index === input.length) return 0
        bytes[0] = input[index++]
        return 1
      },
      writeFrom(bytes) {
        const n = Math.min(2, bytes.length)
        output.push(...bytes.subarray(0,n))
        return n
      }
    })
    const actual = new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(output))
    if (status || actual !== row + "\\n\\n" + row + "\\n") throw new Error("Wrong console result")
    const {projectPaths} = await import("/web/compiler.mjs")
    const load = name => fetch("/examples/orders/" + name).then(r => r.text())
    const units = await Promise.all(projectPaths(await load("standard.jalproj")).map(load))
    const orders = new WebAssembly.Module((await session.compile(units)).bytes)
    const requests = new TextEncoder().encode("+,1,7\\r\\n+,1,7\\n+,2,4\\n-,1\\n+,1,x\\n?")
    const response = []
    let cursor = 0
    const code = runConsole(orders, {
      readInto(bytes) {
        const n = Math.min(bytes.length, requests.length - cursor)
        bytes.set(requests.subarray(cursor,cursor+n))
        cursor += n
        return n
      },
      writeFrom(bytes) { response.push(...bytes); return bytes.length }
    })
    const text = new TextDecoder().decode(Uint8Array.from(response))
    if (code || text !== "201,3,7\\n201,3,7\\n422,3,7\\n204,10,0\\n400,10,0\\n200,10,0\\n")
      throw new Error("Std order protocol mismatch")
  } finally { await session.close() }
  result = await verifyWebWorker(bytes,{checkout,settlement,budget,clip,pipeline,pickup,capacity,reel})
  result.tcp = {jspi:!!(WebAssembly.Suspending&&WebAssembly.promising),
    inbound:!!globalThis.TCPServerSocket,outbound:!!globalThis.TCPSocket}
} catch (e) { result = {error:String(e),stack:e.stack} }
await fetch(location.pathname,{method:"POST",body:JSON.stringify(result)})
document.title="finished"
</script>"""

# The loopback server exposes only the test inputs.
DRIVER = """
ObjC.import("AppKit")
ObjC.import("WebKit")
var app = $.NSApplication.sharedApplication
// A nonpersistent data store is used in both modes. Keep the default
// harness detached. Only the explicitly requested benchmark gets a window.
var windowed = SHOW_WINDOW
if (windowed) {
    app.setActivationPolicy(1) // accessory, without taking keyboard focus
    app.finishLaunching
}
var config = $.WKWebViewConfiguration.alloc.init
config.websiteDataStore = $.WKWebsiteDataStore.nonPersistentDataStore
if (config.preferences.respondsToSelector($.NSSelectorFromString("setInactiveSchedulingPolicy:"))) {
    config.preferences.inactiveSchedulingPolicy = 2 // WKInactiveSchedulingPolicyNone
}
var width = 390, height = 98
var view = $.WKWebView.alloc.initWithFrameConfiguration($.NSMakeRect(0,0,width,height),config)
var panel
try {
    if (windowed) {
        var screen = $.NSScreen.mainScreen.visibleFrame
        var x = screen.origin.x + screen.size.width - width - 18
        var y = screen.origin.y + 18
        panel = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(
            $.NSMakeRect(x,y,width,height), $.NSWindowStyleMaskTitled, $.NSBackingStoreBuffered, false)
        panel.title = "Jalium · WebKit 编译测试"
        panel.contentView.addSubview(view)
        panel.contentView.layoutSubtreeIfNeeded
        panel.orderFrontRegardless
    }
    view.loadRequest($.NSURLRequest.requestWithURL($.NSURL.URLWithString(URL_HERE)))
    var end = Date.now() + TIMEOUT_MS
    while (Date.now() < end && ObjC.unwrap(view.title) !== "finished") {
        var until = $.NSDate.dateWithTimeIntervalSinceNow(0.02)
        if (windowed) {
            var event = app.nextEventMatchingMaskUntilDateInModeDequeue(
                $.NSEventMaskAny, until, $.NSDefaultRunLoopMode, true)
            if (event && !event.isNil()) app.sendEvent(event)
            app.updateWindows
        } else {
            $.NSRunLoop.currentRunLoop.runUntilDate(until)
        }
    }
} finally {
    if (panel) panel.orderOut(null)
}
"""


class Inputs(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def answer(self, body, mime):
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass  # Terminating a worker may cancel a script request.

    def do_GET(self):
        if self.path == self.server.route:
            return self.answer(self.server.page.encode(), "text/html")
        if self.path not in self.server.inputs:
            return self.send_error(404)
        mime = "application/wasm" if self.path.endswith(".wasm") else "application/javascript; charset=utf-8"
        if self.path in ("/workload", "/edits"):
            mime = "application/octet-stream" if self.path == "/workload" else "application/json"
        self.answer(self.server.inputs[self.path], mime)

    def do_POST(self):
        if self.path != self.server.route:
            return self.send_error(404)
        length = int(self.headers.get("Content-Length", "0"))
        if length < 1 or length > self.server.max_reply:
            return self.send_error(400)
        self.server.result = json.loads(self.rfile.read(length))
        self.answer(b"OK", "text/plain")


def native_images(tools, target, source, plan):
    """Execute each unique input once and send only SHA-256 digests to the browser."""
    executable = ROOT / "bin/jalc"
    if sys.platform == "win32":
        executable = executable.with_suffix(".exe")
    tag = tools["TAGS"][target]
    observer = tools["FinalFile"](None, target)

    def digest(text, answer):
        result = subprocess.run([str(executable)], input=tag + text, capture_output=True, timeout=60)
        if result.returncode:
            raise RuntimeError("native reference failed: %r" % result.stdout[:180])
        observer.check(result.stdout, answer)
        return hashlib.sha256(result.stdout).hexdigest()

    hashes = [digest(source, plan["initial"])]
    for name in ("local", "public"):
        text = bytearray(source)
        for at, replacement, answer in plan[name]:
            data = replacement.encode("ascii")
            text[at:at + len(data)] = data
            hashes.append(digest(text, answer))
    print(target, len(hashes), "native reference images checked", flush=True)
    return hashes


def object_workload(count, target="wasm32", compare_native=False, raw=False):
    tools = runpy.run_path(str(ROOT / "tools/measure.py"))
    if target == "check" or target not in tools["TAGS"]:
        raise SystemExit("choose an executable output target")
    source, initial = tools["project_source"](100000, report=True, proposals=True)
    plan = {"initial": initial, "target": target, "raw": raw}
    for name, fn in (("local", "local_edits"), ("public", "project_edits")):
        plan[name] = [[at, data.decode("ascii"), (initial + shift) & 0xffffffff]
                      for at, data, shift in tools[fn](source, count)]
    print("100000 lines, source sha256", hashlib.sha256(source).hexdigest(),
          "compiler sha256", hashlib.sha256((ROOT / "bin/jalc.wasm").read_bytes()).hexdigest(), flush=True)
    if target != "wasm32" or compare_native:
        plan["reference"] = native_images(tools, target, source, plan)
    return source, json.dumps(plan).encode()


SCALE = """<!doctype html><html lang=zh-CN>
<meta charset=utf-8>
<meta name=viewport content="width=device-width,initial-scale=1">
<meta name=color-scheme content="light dark">
<title>Jalium</title>
<style>
:root{color-scheme:light dark;--accent:#6742bc;--muted:#535462;--track:#e7e5ed}
@media(prefers-color-scheme:dark){:root{--accent:#c6b5ff;--muted:#c4c3d2;--track:#41404c}}
body{margin:14px 18px;font:13px/20px -apple-system,sans-serif;background:Canvas;color:CanvasText}
header,footer{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap}
h1{font-size:16px;line-height:22px;font-weight:600;margin:0}
span{color:var(--muted);font-variant-numeric:tabular-nums}
progress{display:block;appearance:none;border:0;width:100%;height:6px;margin:10px 0;border-radius:3px;overflow:hidden}
progress::-webkit-progress-bar{background:var(--track)}
progress::-webkit-progress-value{background:var(--accent)}
</style>
<main>
<header><h1 id=phase aria-live=polite>准备编译</h1><span id=count></span></header>
<progress aria-labelledby=phase max=1 value=0></progress>
<footer><span>10 万行 · <bdi id=target translate=no>WebKit</bdi></span><span>完成后自动关闭</span></footer>
</main>
<script type=module>
const phase=document.querySelector("#phase"), count=document.querySelector("#count")
const bar=document.querySelector("progress"), number=new Intl.NumberFormat("zh-CN")
const labels={full:"全量编译",local:"局部修改",public:"跨模块修改"}
function progress(kind,done,total) {
  const label=labels[kind]
  if(phase.textContent!==label) phase.textContent=label
  count.textContent=number.format(done)+" / "+number.format(total)
  bar.max=total
  bar.value=done
}
let result
try {
  const {measureWorker} = await import("/tests/worker-scale.mjs")
  const [machine,data,plan] = await Promise.all([
    fetch("/bin/jalc.wasm").then(r=>r.arrayBuffer()),
    fetch("/workload").then(r=>r.arrayBuffer()),
    fetch("/edits").then(r=>r.json())
  ])
  document.querySelector("#target").textContent=plan.target
  const states=new Set([document.visibilityState])
  document.addEventListener("visibilitychange",()=>states.add(document.visibilityState))
  result = await measureWorker(machine,new Uint8Array(data),plan,progress)
  states.add(document.visibilityState)
  result.visibility = states.size===1 ? document.visibilityState : "mixed"
} catch (e) { result = {error:String(e),stack:e.stack} }
await fetch(location.pathname,{method:"POST",body:JSON.stringify(result)})
document.title="finished"
</script>"""


NODE_SCALE = r"""
import {readFileSync} from "node:fs"
import {measureWorker} from "./tests/worker-scale.mjs"
const input=readFileSync(0)
const end=input.indexOf(10)
const plan=JSON.parse(input.subarray(0,end).toString())
const source=Uint8Array.from(input.subarray(end+1))
const result=await measureWorker(readFileSync("bin/jalc.wasm"),source,plan)
console.log("Node worker, milliseconds",JSON.stringify(result))
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--object-runs", type=int, default=0,
                        help="time a 100k-line object project with this many runs per case")
    parser.add_argument("--node", action="store_true", help="run the benchmark in a Node worker")
    parser.add_argument("--raw", action="store_true", help="include all unrounded worker times in milliseconds")
    parser.add_argument("--visible", action="store_true",
                        help="show the WebKit benchmark in a non-activating window until it finishes")
    parser.add_argument("--target", default="wasm32", help="benchmark target, default wasm32")
    parser.add_argument("--compare-native", action="store_true",
                        help="execute and hash native reference builds, automatic for non-Wasm targets")
    args = parser.parse_args()
    if args.object_runs < 0 or args.object_runs > 5039:
        parser.error("use 1 to 5039 runs or 0 for the ordinary worker tests")
    if args.visible and (args.node or not args.object_runs):
        parser.error("--visible requires a WebKit benchmark with --object-runs")
    if not args.object_runs and (args.raw or args.node or args.compare_native or args.target != "wasm32"):
        parser.error("benchmark options require --object-runs")
    if sys.platform != "darwin" and not args.node:
        raise SystemExit("This test requires macOS WebKit")
    timeout = 45 + 10 * args.object_runs
    if args.object_runs:
        source, plan = object_workload(args.object_runs, args.target, args.compare_native, args.raw)
        if args.node:
            subprocess.run(["node", "--input-type=module", "-e", NODE_SCALE], cwd=ROOT,
                           input=plan + b"\n" + source, check=True, timeout=timeout)
            return
    with ThreadingHTTPServer(("127.0.0.1", 0), Inputs) as server:
        # Three arrays of unrounded millisecond readings, only for --raw.
        server.max_reply = 4096 + (3 * 32 * args.object_runs if args.raw else 0)
        server.inputs = {"/" + p: (ROOT / p).read_bytes() for p in FILES}
        server.page = PAGE
        if args.object_runs:
            server.inputs["/workload"], server.inputs["/edits"] = source, plan
            server.inputs["/tests/worker-scale.mjs"] = (ROOT / "tests/worker-scale.mjs").read_bytes()
            server.page = SCALE
        server.route = "/" + secrets.token_hex(16)
        server.result = None
        url = "http://127.0.0.1:%d%s" % (server.server_port, server.route)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            subprocess.run(["osascript", "-l", "JavaScript", "-e",
                            DRIVER.replace("SHOW_WINDOW", json.dumps(args.visible))
                                  .replace("URL_HERE", json.dumps(url)).replace("TIMEOUT_MS", str(1000 * timeout))],
                           check=True, timeout=timeout + 10)
        finally:
            server.shutdown()
            thread.join()
    if not server.result or "error" in server.result:
        raise SystemExit("WebKit worker check failed: %r" % server.result)
    if args.object_runs:
        print("WebKit worker, milliseconds", json.dumps(server.result))
        return
    print("ok  WebKit worker, Std package, file grants, short transfers, exact JSON, console, orders, full builds, edits, checkout, settlement, budget, clip, pipeline, pickup, capacity, reel, cancellation and recovery", server.result)


if __name__ == "__main__":
    main()
