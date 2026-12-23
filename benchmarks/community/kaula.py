#!/usr/bin/env python3
"""Compare a prebuilt Kaula toolchain with Jalium on the community cases.

No code is fetched or installed. Run from the Kaula project root after
building its std and runtime. Default mode matches the report. Use
--release for a separate optimized run. The semantic score records
different assertion status codes and the specified u8 policy separately.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from compare import CASES, HOSTS, LAUNCHER, ROOT, build_meter, process, require, summary


def verdict(case, test, build_code, build_output, image):
    if build_code:
        refused = (case == "R16" and build_code == 65 and b"integer overflow" in build_output
                   and not image.exists())
        return dict(passed=refused, state="overflow" if refused else "rejected",
                    build_code=build_code, artifact=image.exists())
    if not image.is_file():
        return dict(passed=False, state="no image")
    x = subprocess.run([image], input=b"", capture_output=True, timeout=10)
    ok = x.returncode == test["status"] and x.stdout == test.get("stdout", "").encode()
    state = "matched" if ok else "unexpected"
    if case == "R12" and x.stdout == b"1\n" and x.returncode == 1 and b"assertion failed" in x.stderr:
        ok, state = True, "assertion status 1"
    if case == "R16":
        ok, state = False, "unexpected"
        if x.returncode == -6 and not x.stdout and b"integer truncation" in x.stderr:
            ok, state = True, "trapped"
        if x.returncode == 0 and x.stdout == b"44\n":
            ok, state = True, "wrapped"
    return dict(passed=ok, state=state, status=x.returncode,
                stdout=x.stdout.decode(errors="replace"))


def measure(opts, directory):
    tag = HOSTS[(platform.system(), platform.machine())].encode()
    meter = build_meter(opts.cc, directory)
    expected = json.loads((CASES / "expected.json").read_text())
    env = dict(os.environ, TMPDIR=str(directory))
    flags = ["-no-cache"] + (["-release"] if opts.release else [])
    rows = []
    order = ("Jalium", "Kaula")
    for i, (case, test) in enumerate(expected.items()):
        folder = directory / case
        folder.mkdir()
        src = (CASES / (case + ".jal")).read_bytes()
        packet = (b"R" if opts.release else b"") + tag + src
        kl = HERE / "kaula" / (case + ".kl")
        command = [opts.kaulac, "-cc", opts.cc, *flags, "-output-dir", folder, kl]
        samples = {k: dict(build_ns=[], build_rss=[], run_ns=[], run_rss=[]) for k in order}
        images = {"Jalium": folder / "jalc-out", "Kaula": folder / case}
        checks = {}
        for trial in range(opts.builds):
            for k in (order if (i+trial)%2 else order[::-1]):
                image = images[k]
                image.unlink(missing_ok=True)
                if k == "Jalium":
                    code, output, ns, rss = process(meter, [opts.jalc], packet, env, image)
                else:
                    code, output, ns, rss = process(meter, command, env=env)
                result = verdict(case, test, code, output, image)
                if trial:
                    require(case + " inconsistent outcome " + k, result, checks[k])
                checks[k] = result
                samples[k]["build_ns"].append(ns)
                samples[k]["build_rss"].append(rss)
                samples[k]["bytes"] = image.stat().st_size if image.is_file() and not code else None
        require(case + " Jalium", checks["Jalium"]["passed"], True)
        # Compare timings only for programs with identical stdout and exit
        # status. An unsupported input or a trap does not count as a win.
        paired = all(x["state"] == "matched" for x in checks.values())
        if paired:
            for trial in range(opts.runs + 1):
                for k in (order if (i+trial)%2 else order[::-1]):
                    code, out, ns, rss = process(meter, [images[k]])
                    require(case + " " + k, (code, out), (test["status"], test["stdout"].encode()))
                    if trial:
                        samples[k]["run_ns"].append(ns)
                        samples[k]["run_rss"].append(rss)
        rows.append(dict(id=case, paired=paired, checks=checks, samples=samples))
    common = [r for r in rows if r["paired"]]
    scores = {k: sum(r["checks"][k]["passed"] for r in rows) for k in order}
    return dict(flags=flags, scores=scores, pairs=len(common), rows=rows,
                summary=summary(common, "Kaula") if common else {})


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--kaulac", required=True, type=Path)
    cli.add_argument("--jalc", type=Path, default=ROOT / "bin/jalc")
    cli.add_argument("--cc", default="gcc")
    cli.add_argument("--release", action="store_true")
    cli.add_argument("--builds", type=int, default=1)
    cli.add_argument("--runs", type=int, default=11)
    cli.add_argument("--json", action="store_true")
    opts = cli.parse_args()
    opts.jalc, opts.kaulac = opts.jalc.resolve(), opts.kaulac.resolve()
    host = platform.system(), platform.machine()
    if host not in HOSTS or not shutil.which(opts.cc) or min(opts.builds, opts.runs) <= 0:
        cli.error("requires a supported host, C compiler and positive sample counts")
    if not all(path.is_file() for path in (opts.jalc, opts.kaulac)):
        cli.error("expected prebuilt Jalium and Kaula compilers")
    with tempfile.TemporaryDirectory(prefix="jalium-kaula-") as d:
        result = measure(opts, Path(d))
    result.update(host=host, launcher=LAUNCHER, jalc_sha256=hashlib.sha256(opts.jalc.read_bytes()).hexdigest(),
                  kaulac_sha256=hashlib.sha256(opts.kaulac.read_bytes()).hexdigest(),
                  cc=subprocess.check_output([opts.cc, "--version"], text=True).splitlines()[0],
                  builds=opts.builds, runs=opts.runs, release=opts.release)
    if opts.json:
        print(json.dumps(result, indent=2))
    else:
        for row in result["rows"]:
            print(row["id"], {k: v["state"] for k, v in row["checks"].items()})
        print("Semantic score", result["scores"], "identical pairs", result["pairs"])
        print(result["summary"])


if __name__ == "__main__":
    main()
