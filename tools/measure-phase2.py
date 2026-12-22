"""M17 measurements on macOS ARM64. Run after generating images and the UI kit."""
import json, math, os, platform, re, runpy, selectors, socket, subprocess, sys, tempfile, time
from pathlib import Path
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]
os.chdir(root)
shared = runpy.run_path("tools/release-stdlib.py")
evidence = Path(sys.argv[1]).resolve()
images = evidence/"images"
assert (sys.platform, platform.machine()) == ("darwin","arm64")


def stats(values):
    values = sorted(values)
    return {k:round(values[math.ceil(len(values)*q)-1],3) for k,q in [("p50",.50),("p95",.95),("max",1)]}


def line(pipe):
    with selectors.DefaultSelector() as selector:
        selector.register(pipe, selectors.EVENT_READ)
        if not selector.select(15):
            raise TimeoutError("no reply")
    return pipe.readline()


def run(command, payload, reply, capture=False):
    start = time.perf_counter_ns()
    with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, bufsize=0) as p:
        try:
            p.stdin.write(payload)
            p.stdin.close()
            if capture:
                first = line(p.stderr)
            elif reply is None:
                port = int(line(p.stdout))
                with socket.create_connection(("127.0.0.1",port),timeout=3) as s:
                    s.sendall(b"?")
                    assert s.makefile("rb").read(4) == bytes([0,200,1,0])
                p.terminate()
            else:
                assert line(p.stdout)+p.stdout.read() == reply
            elapsed = (time.perf_counter_ns()-start)/1e6
            log = p.stderr.read()
            _,status,usage = os.wait4(p.pid,0)
            p.returncode = os.waitstatus_to_exitcode(status)
            assert p.returncode == (0 if reply is not None else -15), (command,log,status)
            gpu = [float(n) for n in re.findall(rb"gpu=([\d.]+) ms",first+log)] if capture else []
            if capture:
                assert len(gpu)>=3
            return elapsed,usage.ru_maxrss,gpu
        finally:
            if p.returncode is None:
                p.kill()


def bench(cmd, payload, reply, capture=False):
    times,rss,gpus = zip(*(run(cmd,payload,reply,capture) for _ in range(10)))
    result = dict(n=len(times),wallMs=stats(times),peakRssBytes=stats(rss))
    if capture:
        samples = sum(gpus,[])
        result.update(gpuMs=stats(samples),frames=len(samples))
    return result


def size(files):
    return {"deliveryZip":len(shared["archive"](files)),"installed":sum(map(len,files.values())),
            "files":{k:len(v) for k,v in files.items()}}


def layers(tmp):
    result = {}
    pkg = Path("stdlib/Std.jalpkg").read_bytes()
    for target,tag in shared["TARGETS"].items():
        rows = result[target] = {}
        for name,src in [("plain",b"main={x=read;x>42=>x;42;}"),("core",b"use Std.Math;\nmain=Math.max(read,42);"),
                         ("file",Path("examples/standard/data/main.jal").read_bytes())]:
            image = subprocess.check_output(["bin/jalc"],input=(b"S%d\n"%len(pkg)+pkg if name!="plain" else b"")+b"R"+tag.encode()+src)
            files = {"app":image}
            if target=="wasm32":
                for part in (["web/system.mjs","tools/node-system.mjs"] if name=="file" else ["web/console.mjs","web/system.mjs"]):
                    files[Path(part).name] = Path(part).read_bytes()
                if name=="file":
                    with ZipFile(evidence/"std/Jalium-Data-M13.zip") as z:
                        files["run.mjs"] = z.read("wasm32/run.mjs")
                    files["data.wasm"] = files.pop("app")
                else:
                    files["run.mjs"] = Path("examples/phase2/run.mjs").read_bytes()
            rows[name] = size(files)
        if target!="macos-system":
            dest = tmp/target
            subprocess.run(["./jal","ui","package","examples/phase2/window.jal","--release","--target",target,"-o",dest],
                           check=True,stdout=subprocess.DEVNULL)
            rows["emptyWindow"] = size({p.name:p.read_bytes() for p in dest.iterdir()})
            with ZipFile(evidence/"uikit"/("Jalium-Prism-"+target+".zip")) as z:
                rows["materials"] = size({n:z.read(n) for n in z.namelist() if n!="SHA256SUMS"})
        last = 0
        for item in rows.values():
            item["installedDelta"] = item["installed"]-last
            last = item["installed"]
    return result


with tempfile.TemporaryDirectory(prefix="M17 ") as folder:
    tmp = Path(folder)
    data = {"layers":layers(tmp),"runtime":{}}
    for target in ["macos-arm64","macos-system"]:
        for app in ["documents","frames","timeline","orders"]:
            print(target,app,flush=True)
            cmd = [images/"release"/target/app]
            payload,reply = ((bytes([1,127,0,0,1,0,0]),None) if app=="orders" else
                             tuple((images/(app+"0."+ext)).read_bytes() for ext in ["in","out"]))
            data["runtime"][target+"/"+app] = bench(cmd,payload,reply)
    runpy.run_path("tests/stdlib-release.py")["extract"](evidence/"uikit/Jalium-Prism-macos-arm64.zip",tmp/"kit")
    data["metalReadback"] = bench([tmp/"kit/metal",tmp/"kit/scene","--verify",tmp/"output"],b"",b"",True)
    (evidence/"runtime.json").write_text(json.dumps(data,indent=2)+"\n")
