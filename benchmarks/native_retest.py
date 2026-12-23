#!/usr/bin/env python3
"""Rerun the Linux ARM64 runtime chart with rotating executable order.

Keep the generated programs, compiler commands, reference and process meter
identical to native_scale.py. Build each executable once for this retest.
"""
import argparse
import json
import math
from pathlib import Path
import platform
from statistics import median
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import native_scale as scale
from scalar_compare import inputs, REFERENCE, trial_order


def build(lang, n, folder):
    cmd = scale.COMMANDS[lang].split()
    if lang == "Jalium":
        cmd[0] = str(scale.ROOT / "jal")
    folder.mkdir()
    name = next(arg for arg in cmd if arg.startswith("input."))
    (folder / name).write_bytes(scale.generate(lang, n))
    try:
        subprocess.run(cmd, cwd=folder, stdout=subprocess.PIPE, check=True)
    except subprocess.CalledProcessError as error:
        sys.stderr.buffer.write(error.stdout)
        raise
    return folder / ("out/input" if lang == "C#" else "app")


def retest(folder, n, args):
    paths = {lang: build(lang, n, folder / str(i)) for i, lang in enumerate(args.languages)}
    if args.previous:
        source = scale.generate("Jalium", n)
        image = subprocess.check_output([args.previous.resolve()], input=b"Ra" + source)
        paths["old"] = folder / "old"
        paths["old"].write_bytes(image)
        paths["old"].chmod(0o755)
    images = {k: (p.stat().st_size, scale.digest(p.read_bytes())) for k, p in paths.items()}
    fixed = inputs(None, 256)
    table = scale.oracle(n, range(256)).splitlines(keepends=True)
    if len(table) != 256 or b"".join(table[b] for b in fixed) != scale.oracle(n, fixed):
        raise RuntimeError("inconsistent reference")
    for mode in ("fixed", "fresh"):
        samples = {name: [] for name in paths}
        for i in range(args.rounds + 1):
            data = fixed if mode == "fixed" else inputs(62000 + i, 256)
            expected = b"".join(table[b] for b in data)
            for name in trial_order(paths, i):
                sample, output = scale.measure([str(paths[name])], data)
                if output != expected:
                    raise RuntimeError(f"output mismatch for {name} at {n} lines, {mode}, trial {i}")
                if i:
                    samples[name].append(sample)
        for name, measurements in samples.items():
            size, digest = images[name]
            if scale.digest(paths[name].read_bytes()) != digest:
                raise RuntimeError(f"changed program {name}")
            times = sorted(ms for ms, _ in measurements)
            yield dict(lines=n, mode=mode, language=name, sha256=digest, size=size,
                       median=median(times), p95=times[math.ceil(.95*len(times))-1],
                       samples=measurements)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--previous", type=Path, help="Linux ARM64 compiler from 26ff1f4")
    parser.add_argument("--rounds", type=int, default=35)
    parser.add_argument("--languages", nargs="+", choices=scale.COMMANDS, default=list(scale.COMMANDS))
    parser.add_argument("--lines", type=int, nargs="+", choices=[100000, 1000000], default=[100000, 1000000])
    args = parser.parse_args()
    if platform.system() != "Linux" or platform.machine() != "aarch64" or Path.cwd() != HERE.parent:
        parser.error("run from the repository root on Linux ARM64")
    if args.rounds < 1 or any(len(set(v)) != len(v) for v in (args.lines, args.languages)):
        parser.error("use positive rounds and distinct sizes and languages")
    if args.previous and scale.digest(args.previous.read_bytes()) != REFERENCE["linux-arm64"]:
        parser.error("unexpected baseline compiler")
    with tempfile.TemporaryDirectory() as tmp:
        scale.METER = Path(tmp).resolve() / "meter"
        subprocess.run(["gcc", "-O2", HERE / "native_scale_meter.c", "-o", scale.METER], check=True)
        for n in args.lines:
            with tempfile.TemporaryDirectory(dir=scale.METER.parent) as folder:
                for row in retest(Path(folder), n, args):
                    print(json.dumps(row, allow_nan=False), flush=True)


if __name__ == "__main__":
    main()
