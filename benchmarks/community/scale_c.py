#!/usr/bin/env python3
"""Repeat the existing Linux scale test with optimized GCC controls."""
import argparse
import gzip
import json
import math
import os
from pathlib import Path
import platform
from statistics import median
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE.parent))
import native_scale as scale

FLAGS = "gcc -std=c11 -O3 -pipe -mcpu=native -s -Wl,--gc-sections"
COMMANDS = {"Jalium": scale.command("Jalium"),
            "C11": FLAGS + " input.c -o app",
            "C11-LTO": FLAGS + " -flto input.c -o app"}
SIZES = (100_000, 1_000_000)


def drivers():
    return {p.name: scale.digest(p.read_bytes()) for p in
            (Path(__file__), Path(scale.__file__), HERE.parent / "native_scale_meter.c")}


def measure():
    host = [platform.system(), platform.machine()]
    if host != ["Linux", "aarch64"] or Path.cwd() != ROOT:
        raise ValueError("run from the repository root on Linux ARM64")
    data = dict(host=host, drivers=drivers(),
                cc=subprocess.check_output(["gcc", "--version"], text=True).splitlines()[0],
                compiler=scale.digest((ROOT / "bin/jalc").read_bytes()), rows=[])
    with tempfile.TemporaryDirectory() as directory:
        scale.METER = Path(directory) / "meter"
        subprocess.run(["gcc", "-O2", HERE.parent / "native_scale_meter.c", "-o", scale.METER], check=True)
        for n in SIZES:
            for name, command in COMMANDS.items():
                lang = "Jalium" if name == "Jalium" else "C"
                original = scale.COMMANDS[lang]
                with tempfile.TemporaryDirectory() as folder:
                    try:
                        # Keep the generator, meter and input permutation identical.
                        # Only the C compile command varies in this process.
                        scale.COMMANDS[lang] = command
                        row = scale.run(n, lang, folder, 3)
                        data["rows"].append(dict(row, variant=name))
                    finally:
                        scale.COMMANDS[lang] = original
                        os.chdir(ROOT)
    return data


def check(data, baseline):
    def require(ok, detail):
        if not ok:
            raise ValueError(detail)

    require(data["host"] == ["Linux", "aarch64"] and data["drivers"] == drivers(), "scale host or sources")
    require(any(run["host"] == data["host"] and run.get("cc") == data["cc"]
                and run["jalc_sha256"] == data["compiler"] for run in baseline["runs"]), "scale compilers")
    refs = {(r["lines"], r["language"]): r for r in baseline["scale"]}
    required = {(n, variant) for n in SIZES for variant in COMMANDS}
    result = []
    for r in data["rows"]:
        n, name = r["lines"], r["variant"]
        key = (n, name)
        require(key in required, "unexpected or duplicate scale row")
        required.remove(key)
        lang = "Jalium" if name == "Jalium" else "C"
        ref = refs[n, lang]
        require(r["language"] == lang and r["command"] == COMMANDS[name], "scale command")
        for field in ("source_bytes", "source_sha256", "input_hex", "output_sha256"):
            require(r[field] == ref[field], "scale " + field)
        require(type(r["binary_bytes"]) is int and r["binary_bytes"] > 0 and
                len(bytes.fromhex(r["binary_sha256"])) == 32, "scale executable")
        if lang == "Jalium":
            require(all(r[k] == ref[k] for k in ("binary_bytes", "binary_sha256")), "different Jalium image")
        build, run = r["build_ms_rss_bytes"], r["run_ms_rss_bytes"]
        require(len(build) == 3 and len(run) == 7 and all(
            type(t) in (int, float) and math.isfinite(t) and t > 0 and type(m) is int and m > 0
            for t, m in build + run), "scale samples")
        result.append(dict(lines=n, variant=name, binary_bytes=r["binary_bytes"],
                           build_ms=median(t for t, _ in build), run_ms=median(t for t, _ in run),
                           build_rss=median(m for _, m in build), run_rss=median(m for _, m in run)))
    require(not required, "missing scale rows")
    return result


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--check", type=Path, nargs="?", const=HERE / "scale-c11.json",
                     help="check measurements against the original scale workloads")
    cli.add_argument("--archive", type=Path, default=HERE / "samples.json.gz")
    args = cli.parse_args()
    try:
        if args.check:
            with gzip.open(args.archive) as f:
                value = check(json.loads(args.check.read_bytes()), json.load(f))
        else:
            value = measure()
        print(json.dumps(value, allow_nan=False, indent=2))
    except (KeyError, ValueError, TypeError, OSError, EOFError, subprocess.CalledProcessError) as exc:
        cli.error(str(exc))
