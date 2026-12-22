"""Measure the material pipeline's first use in independent host processes.

Run ui-materials.mjs first. Each process renders the first Prism window twice
(incremental pass and forced redraw). System file and driver caches are left alone.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import statistics
import struct
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("frames", type=Path, help="Directory with cases.json and frames.bin")
parser.add_argument("host", type=Path, help="Path to metal, vulkan or d3d12.exe")
parser.add_argument("--runner", help="Optional executable such as wine64")
parser.add_argument("--samples", type=int, default=7)
options = parser.parse_args()
if not 1 <= options.samples <= 100:
    parser.error("samples must be between 1 and 100")
host = options.host.resolve(strict=True)
backend, resource = {"metal": ("Metal", "materials.inc"), "vulkan": ("Vulkan", "materials.spv"),
                     "d3d12.exe": ("D3D12", "materials.dxbc")}[host.name]
cases = json.loads((options.frames / "cases.json").read_bytes())
with (options.frames / "frames.bin").open("rb") as stream:
    for case in cases:
        dim = stream.read(16)
        assert struct.unpack("<4I", dim) == tuple(case[k] for k in ("w", "h", "pw", "ph"))
        size = stream.read(4)
        n, = struct.unpack("<I", size)
        assert 16 <= n <= 262144
        packet = dim + size + stream.read(n - 4)
        assert len(packet) == n + 16
        if case["name"].startswith("prism-"):
            break
    else:
        parser.error("missing Prism frame")


def snapshot(folder):
    return {f.name: (f.stat().st_size, f.stat().st_mtime_ns) for f in folder.iterdir()}


def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


values = []
images = set()
before = snapshot(host.parent)
with tempfile.TemporaryDirectory(prefix="Jalium pipeline ") as d:
    work = Path(d)
    (work / "input.bin").write_bytes(packet)
    cmd = ([options.runner] if options.runner else []) + [str(host), "--replay", "input.bin", "output.rgba"]
    for _ in range(options.samples):
        run = subprocess.run(cmd, cwd=work, capture_output=True, timeout=60,
                             env=dict(os.environ, JALIUM_UI_TRACE="1"))
        trace = run.stderr.decode("utf-8", errors="replace")
        assert run.returncode == 0 and "incremental == full, 1 frames" in trace, trace
        timing = re.findall(r"materials=(\w+) pipeline_us=(\d+)", trace)
        assert len(timing) == 1 and timing[0][0] == backend, trace
        values.append(int(timing[0][1]))
        output = work / "output.rgba"
        assert output.stat().st_size == case["pw"] * case["ph"] * 4
        images.add(digest(output))
        output.unlink()
        assert set(work.iterdir()) == {work / "input.bin"}
assert before == snapshot(host.parent), "host directory changed during replay"
assert len(images) == 1, "output differs across processes"
shader = host.with_name(resource)
print(json.dumps(dict(backend=backend, frame=case["name"], frameSHA256=hashlib.sha256(packet).hexdigest(),
                      imageSHA256=images.pop(), hostSHA256=digest(host), hostBytes=host.stat().st_size,
                      resource=resource, resourceSHA256=digest(shader), resourceBytes=shader.stat().st_size,
                      pipelineUs=values, medianUs=statistics.median(values), hostDirectoryUnchanged=True,
                      extraWorkingFiles=[]), indent=2))
