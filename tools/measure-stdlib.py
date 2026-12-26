"""Compare offline Std builds and sessions. Run with python3 -IB on macOS or Linux."""
import hashlib
import json
import platform
import runpy
import statistics
import struct
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
base = runpy.run_path(str(ROOT / "tools/measure.py"))
compiler = ROOT / "bin/jalc"
pkg = (ROOT / "stdlib/Std.jalpkg").read_bytes()
prefix = b"S%d\n" % len(pkg) + pkg
imports = (ROOT / "examples/standard/core/imports.jal").read_bytes()
orders = ROOT / "examples/orders"
source = b"\n".join((orders / path).read_bytes() for path in
                    (orders / "standard.jalproj").read_text().splitlines())
samples = 7
window = 32 * 1024 * 1024 - 8


def measure(packet):
    ms, peak, image, error, status = base["observe"](packet, compiler)
    if status:
        raise RuntimeError((status, error, image[:200]))
    return round(ms, 4), peak, image


def exchange(proc, packet, expected):
    start = time.perf_counter_ns()
    proc.stdin.write(packet)
    proc.stdin.flush()
    header = proc.stdout.read(14)
    if len(header) != 14 or header[0] != 64:
        raise RuntimeError(header + proc.stdout.read(128))
    size, count, reused, mode = struct.unpack("<IIIB", header[1:])
    image = proc.stdout.read(size)
    ms = (time.perf_counter_ns() - start) / 1e6
    assert image == expected
    return [round(ms, 4), count, reused, ["full", "patch", "unchanged", "repeat"][mode]]


def session(header, src, at, edit, initial, edited):
    packet = header + b"b" + struct.pack("<I", len(src)) + src
    change = header + b"+" + struct.pack("<III", at, len(edit), len(edit)) + edit
    with subprocess.Popen([compiler], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as p:
        try:
            p.stdin.write(b"@")
            first = exchange(p, packet, initial)
            updated = exchange(p, change, edited)
            repeat = exchange(p, b"=", edited)
        finally:
            p.stdin.close()
        assert p.wait() == 0
    return first, updated, repeat


def stats(values):
    return {"median_ms": statistics.median(values), "samples_ms": values}


def recovery(src, header):
    # Exercise the public host after a rejected edit. repeat() must restore
    # the last good image, even though the old compiler process has exited.
    script = """
import fs from "node:fs"
import assert from "node:assert/strict"
import {openNativeSession} from "./tools/native-session.mjs"
const opts=process.argv[2]==="std"?{stdlib:fs.readFileSync("stdlib/Std.jalpkg")}:{}
const session=openNativeSession("wasm32",opts)
const times=[]
try {
  const first=await session.compile(fs.readFileSync(0))
  for(let i=0; i<Number(process.argv[1]); i++) {
    await assert.rejects(session.edit(0,0,"?"),SyntaxError)
    const start=performance.now()
    const restored=await session.repeat()
    times.push(Number((performance.now()-start).toFixed(4)))
    assert.equal(restored.backend,"full")
    assert(Buffer.from(restored.bytes).equals(first.bytes))
  }
} finally { await session.close() }
console.log(JSON.stringify(times))
"""
    times = subprocess.check_output(["node", "--input-type=module", "-e", script, str(samples),
                                     "std" if header else "plain"], cwd=ROOT, input=src)
    return stats(json.loads(times))


def case(src, at, edit, header=prefix):
    packet = header + b"b" + src
    modified = src[:at] + edit + src[at+len(edit):]
    changed = measure(header + b"b" + modified)[2]
    builds = [measure(packet) for _ in range(samples)]
    ref = builds[0][2]
    assert ref != changed and all(b[2] == ref for b in builds)
    results = [session(header, src, at, edit, ref, changed) for _ in range(samples)]
    result = {"source_bytes": len(src), "session_source_remaining": window-len(src),
              "cold": {**stats([b[0] for b in builds]), "max_rss_bytes": max(b[1] for b in builds)}}
    for step, values in zip(["initial", "edit", "repeat"], zip(*results)):
        assert all(row[1:] == values[0][1:] for row in values)
        result[step] = {**stats([v[0] for v in values]), "functions": values[0][1],
                        "reused": values[0][2], "backend": values[0][3]}
    result["recovery"] = recovery(modified, header)
    return result, ref


def size_matrix(src, header=prefix):
    sizes, digests = {}, {}
    for name, tag in base["TAGS"].items():
        if tag == b"?":
            continue
        dev, release = [measure(header+mode+tag+src)[2] for mode in (b"", b"R")]
        sizes[name] = [len(dev), len(release)]
        digests[name] = hashlib.sha256(release).hexdigest()
    return sizes, digests


def run_wasm(image, data):
    code = """const bytes=require('node:fs').readFileSync(0), input=Buffer.from(process.argv[1],'hex')
let i=0;const out=[]
const env={read:()=>input[i++]??256,write:n=>out.push(n)}
const app=new WebAssembly.Instance(new WebAssembly.Module(bytes),{env})
console.log(JSON.stringify([app.exports.main()>>>0,out]))"""
    status, output = json.loads(subprocess.check_output(["node", "-e", code, data.hex()], input=image))
    return status, bytes(output)


def allocation_probe(src, example):
    # Import the counters only in the separate instrumented image.
    probe = b"use Std.Memory;\n" + src.replace(b"main", b"work()?", 1)
    probe += b"\nmain={ do Memory.failAfter(0); print work()?; print Memory.allocations(); print Memory.liveBlocks(); 0; }"
    data, expected = ("+,1,4\n+,2,x\n-,1\n?", b"201,6,4\n400,6,4\n204,10,0\n200,10,0\n0\n") if example else ("!", b"42\n")
    for test in (probe.replace(b"do Memory.failAfter(0);", b""), probe):
        for mode in (b"b", b"Rb"):
            image = measure(prefix + mode + test)[2]
            status, actual = run_wasm(image, data.encode())
            assert status == 0, status
            assert actual == expected + b"0\n0\n", actual[:200]
    return {"allocations": 0, "live_blocks": 0}


def remaining_functions(header, text):
    # Hold the measured workload fixed and vary only tiny top-level functions.
    def fits(count):
        extra = b"".join(b"spare%d()=0;\n" % i for i in range(count))
        _, _, result, error, status = base["observe"](header + b"b" + text + extra, compiler)
        if status == 65 and b"compiler limit" in result:
            return False
        if status:
            raise RuntimeError((count, error, result[:120]))
        return True

    lo, hi = 0, 1024
    while fits(hi):
        lo, hi = hi, hi*2
        if hi > 131072:
            raise RuntimeError("limit not reached")
    while hi-lo > 1:
        mid = (lo+hi)//2
        if fits(mid):
            lo = mid
        else:
            hi = mid
    return lo


def main():
    data = {"platform": platform.platform(), "arch": platform.machine(), "python": sys.version.split()[0],
            "node": subprocess.check_output(["node","-v"], text=True).strip(),
            "package_bytes": len(pkg), "package_remaining": 1048576-len(pkg),
            "sha256": {f: hashlib.sha256((ROOT / f).read_bytes()).hexdigest()
                       for f in ["stdlib/Std.jalpkg","bin/jalc","bin/jalc.j0","bin/jalc.wasm"]}}
    large, answer = base["project_source"](100000)
    small = b"main=Math.max(read,42);"
    for name, use, body in [("plain", b"", b"main={x=read;x>42=>x;42;}"),
                            ("math", b"use Std.Math;\n", small), ("six", imports, small),
                            ("orders", b"", source)]:
        print("Measuring",name,file=sys.stderr,flush=True)
        src = use + body
        at = src.index(b"Stock(10,")+6 if name == "orders" else src.rindex(b"42")
        # Only the plain control omits the standard package. A grouped
        # import can be spelled "use Std;" and contain no dotted name.
        header = b"" if name == "plain" else prefix
        result, _ = case(src, at, b"11" if name=="orders" else b"43", header)
        sizes, digests = size_matrix(src, header)
        result["bytes_dev_release"] = sizes
        if name == "orders":
            result["release_sha256"] = digests
        result.update(allocation_probe(src,name=="orders"))
        if name!="orders":
            text = use + large
            pos, replacement, shift = next(base["project_edits"](text,1))
            large_result, image = case(text, pos, replacement, header)
            assert run_wasm(image, bytes([7])) == (answer, b"")
            changed = text[:pos] + replacement + text[pos+len(replacement):]
            assert run_wasm(measure(header+b"b"+changed)[2], bytes([7])) == (answer+shift, b"")
            large_result["wasm_bytes"] = len(image)
            large_result["additional_functions"] = remaining_functions(header,text)
            result["large"] = large_result
        data[name] = result
    folder = ROOT / "examples/standard"
    path_src = b"\n".join((folder / name).read_bytes() for name in
                          (folder / "path.jalproj").read_text().splitlines())
    result, image = case(path_src, path_src.index(b".txt")+1, b"mdx")
    assert run_wasm(image, b"") == (0, "说明.txt\n".encode())
    result["bytes_dev_release"], result["release_sha256"] = size_matrix(path_src)
    data["path"] = result
    sizes, hashes = size_matrix((folder / "data/main.jal").read_bytes())
    data["files"] = {"bytes_dev_release": sizes, "release_sha256": hashes}
    sizes, hashes = size_matrix((folder / "http/main.jal").read_bytes())
    data["http"] = {"bytes_dev_release": sizes, "release_sha256": hashes}
    print(json.dumps(data, indent=2))


if __name__ == "__main__":
    main()
