#!/usr/bin/env python3
"""Measure the POSIX jal command from launch through final delivery.

The fixture holds 22 sources, their manifest and at most one final executable.
It is owned by this test. Timed runs include reading source files, compiler
startup, delivery and chmod. The OS file cache is not purged between runs.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import statistics
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from compare import target
from compare_dynamic import prepare
from measure import TAGS, PROJECTS


def measure(workload, lines, runs, release, use_directory=False):
    source, _ = prepare(workload, lines, dependent=True, gated=True, recover=True)
    tag = target()
    reference = subprocess.run([ROOT/"bin/jalc"], input=(b"R" if release else b"")+TAGS[tag]+source,
                               stdout=subprocess.PIPE, check=True, timeout=60).stdout
    # Do not drop empty lines or the comment terminator between modules.
    units = re.split(br"\n(?=module Stage\d+ \{)", source)
    if len(units) != 22 or b"\n".join(units) != source:
        raise ValueError("unexpected module boundaries")
    with tempfile.TemporaryDirectory(prefix="Jalium CLI ") as scratch:
        root = Path(scratch)
        paths = [f"{i:02d}.jal" for i in range(len(units))]
        for name, data in zip(paths, units):
            (root/name).write_bytes(data)
        manifest = root/"benchmark.jalproj"
        manifest.write_bytes(b"\xef\xbb\xbf"+"\r\n".join(paths).encode())
        output = root/"program"
        cmd = [ROOT/"jal", "build", root if use_directory else manifest, "-o", output]
        if release:
            cmd.append("--release")
        samples = []
        for _ in range(runs):
            start = time.perf_counter_ns()
            # A timeout on a pipe-free child uses exponentially delayed
            # waitpid polling in Python. Block until exit to time delivery.
            subprocess.run(cmd, cwd=root, check=True)
            samples.append((time.perf_counter_ns()-start)/1e6)
            if output.read_bytes()!=reference or not os.access(output,os.X_OK):
                raise RuntimeError("unexpected image or permissions")
            output.unlink()
        if sorted(p.name for p in root.iterdir()) != sorted(paths+[manifest.name]):
            raise RuntimeError("unexpected files in project")
    return {"workload":workload,"target":tag,"release":release,
            "input":"directory" if use_directory else "manifest",
            "source_bytes":len(source),"files":len(paths),"lines":source.count(b"\n"),
            "source_sha256":hashlib.sha256(source).hexdigest(),
            "compiler_sha256":hashlib.sha256((ROOT/"bin/jalc").read_bytes()).hexdigest(),
            "cli_sha256":hashlib.sha256((ROOT/"jal").read_bytes()).hexdigest(),
            "size":len(reference),"sha256":hashlib.sha256(reference).hexdigest(),
            "n":runs,"under_100ms":sum(t<100 for t in samples),
            "median":statistics.median(samples),"p95":sorted(samples)[math.ceil(.95*runs)-1],
            "max":max(samples),"samples_ms":samples}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lines", type=int, default=100000)
    parser.add_argument("--workload", choices=(*PROJECTS,"all"), default="all")
    parser.add_argument("--runs", type=int, default=31)
    parser.add_argument("--release", action="store_true")
    parser.add_argument("--directory", action="store_true")
    opts = parser.parse_args()
    if os.name!="posix":
        parser.error("this benchmark exercises the POSIX jal command")
    if not 1<=opts.runs<=10000 or not 2000<=opts.lines<=1000000:
        parser.error("use 1..10000 runs and 2000..1000000 lines")
    for workload in PROJECTS:
        if opts.workload in ("all",workload):
            print(json.dumps(measure(workload,opts.lines,opts.runs,opts.release,opts.directory)),flush=True)


if __name__=="__main__":
    main()
