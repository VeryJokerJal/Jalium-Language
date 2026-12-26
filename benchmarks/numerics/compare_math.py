#!/usr/bin/env python3
"""Paired controls for polynomial systems, quadratics, casts and strict FP loops."""
import argparse
import contextlib
import json
import os
from pathlib import Path
import platform
import random
import struct
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import compare

SOLVERS = [(1, "quadratic", 50000), (13, "quadratic-varied", 524325),
           (4, "system-2x2", 5000),
           (5, "system-3x3", 2048), (7, "system-16x16", 64), (8, "complex-2x2", 1024)]
DENSE = [(8, "dense-64-minimum", 8), (9, "dense-64-indexed", 8)]
CASTS = [(op, name, 1048595) for op, name in enumerate((
    "u32-f32", "i32-f32", "u32-f64", "i32-f64",
    "f32-u32", "f32-i32", "f64-u32", "f64-i32",
    "f32-axpy", "f64-axpy", "f32-dot", "f64-dot"), 1)]


def build(folder, args, group, coordinates=False):
    raw = None
    if coordinates:
        raw = (HERE / (group + ".jal")).read_bytes().replace(b"// @coordinates ", b"")
    paths, info = compare.compile_native(folder, args, group, 0, 0, 0, source_bytes=raw)
    source = HERE / ("convert_reference.c" if group == "conversions" else "solve_reference.c")
    variants = {"c": [], "tuned": ["-DTUNED"]}
    if group == "conversions":
        variants["unchecked"] = ["-DUNCHECKED"]
    for key, extra in variants.items():
        path = folder / (group + "-" + key)
        flags = compare.FLAGS + extra + (["-DDENSE"] if group == "dense" else [])
        if coordinates:
            flags += ["-DCOORDINATES"]
        subprocess.run([args.cc, *flags, source, "-lm", "-o", path], check=True)
        paths[key] = path
        info[key] = dict(**compare.metadata(path), flags=flags + ["-lm"],
                         source=compare.metadata(source)["sha256"])
    return paths, info


def check_coordinates(folder, args, group, cases, count):
    """Run separate untimed builds that emit every component and iteration count."""
    folder.mkdir()
    paths, programs = build(folder, args, group, coordinates=True)
    traces = {}
    for op, name, _ in cases:
        width = 129 if group == "dense" else {1: 8, 13: 8, 4: 5, 5: 7, 7: 33, 8: 9}[op]
        payload = struct.pack("<BII", op, 0, count)
        raw = subprocess.check_output([paths["jal"]], input=payload)
        if raw[:1] != b"\x01" or raw.count(b"\n") != count * width + 1:
            raise ValueError("incomplete coordinate trace " + name)
        for key in sorted(set(paths)-{"jal"}):
            other = subprocess.check_output([paths[key]], input=payload)
            if raw != other:
                for i, (a, b) in enumerate(zip(raw.splitlines(), other.splitlines())):
                    if a != b:
                        raise ValueError((name, key, i // width, i % width, a, b))
                raise ValueError((name, key, len(raw), len(other)))
        traces[name] = dict(count=count, words=width, sha256=compare.sha(raw))
        print(name, count, "full coordinate traces matched", flush=True)
    if group == "dense" and len({case["sha256"] for case in traces.values()}) != 1:
        raise ValueError("workspaces gave different answers")
    return dict(programs=programs, cases=traces)


def probes(procs, seed, cases, period):
    rng = random.Random(seed)
    seeds = [0, 1, 32767, 32768, 65534, 65535, 65536, 0xffffffff]
    seeds.extend(rng.getrandbits(32) for _ in range(120))
    answers = bytearray()
    # Cover short coefficient cycles, a sample of wider domains,
    # count=1 and wrapping additions.
    batches = [(i, 256) for i in range(0, period, 256)]
    batches += [(value, 1) for value in seeds] + [(0xfffffff0, 32)]
    for op, name, _ in cases:
        for value, count in batches:
            packet = struct.pack("<BII", op, value, count)
            outputs = {k: compare.send(p, packet)[0] for k, p in procs.items()}
            if len(set(outputs.values())) != 1:
                raise ValueError((name, value, count, outputs))
            answers.extend(packet + struct.pack("<I", outputs["jal"]))
    return {"packets_per_case": len(batches), "problems_per_case": sum(n for _, n in batches),
            "sha256": compare.sha(answers)}


def prepare(proc, packet):
    value, _ = compare.send(proc, bytes([packet[0] + 16]) + packet[1:])
    if value != int.from_bytes(packet[1:5], "little"):
        raise ValueError("input setup failed")


def digest(proc, packet):
    return compare.send(proc, bytes([packet[0] + 32]) + packet[1:])[0]


def check_casts(procs, seed):
    # Independent scalar answers around the vector boundaries, including
    # signed values, precision changes, the zero crossing and wraparound.
    def f32(x):
        return struct.unpack("<f", struct.pack("<f", x))[0]
    def signed(x):
        return x - (1 << 32) if x >= 1 << 31 else x
    lengths = [1, 2, 7, 8, 9, 15, 16, 17, 24, 31, 32, 33, 63, 64, 65, 129, 4099]
    seeds = [0, 1, 0x7fffffff, 0x80000000, 0xffffffff, seed]
    answers = bytearray()
    for op, name, _ in CASTS:
        rounded = f32 if op % 2 else float
        k = 1 + 2**(-23 if op % 2 else -52)
        for n in lengths:
            for base in seeds:
                packet = struct.pack("<BII", op, base, n)
                h = base
                total = 0.125
                for j in range(n):
                    u = (base + j * 0x9e3779b9) & 0xffffffff
                    x = signed(u) if op % 2 == 0 else u
                    if op <= 2:
                        words = struct.unpack("<I", struct.pack("<f", x))
                    elif op <= 4:
                        words = struct.unpack("<II", struct.pack("<d", x))
                    elif op <= 8:
                        if op <= 6:
                            y = f32((x & 0xffffff) + (-0.75 if op == 5 else -8388608 + 0.75))
                        else:
                            y = x - 0.375
                        words = [int(y) & 0xffffffff]
                    else:
                        v = ((u ^ (u >> 15)) * 0x85ebca6b) & 0xffffffff
                        a, b = rounded(signed(u) / 2**31), rounded(signed(v) / 2**31)
                        if op <= 10:
                            value = rounded(a + rounded(k * b))
                        else:
                            total = rounded(total + rounded(a * b))
                            if j + 1 != n:
                                continue
                            value = total
                        words = (struct.unpack("<I", struct.pack("<f", value)) if op % 2 else
                                 struct.unpack("<II", struct.pack("<d", value)))
                    for word in words:
                        h = (h * 31 + word) & 0xffffffff
                for key, proc in procs.items():
                    prepare(proc, packet)
                    if (compare.send(proc, packet)[0], digest(proc, packet)) != (words[-1], h):
                        raise ValueError((key, name, n, base))
                answers.extend(packet + struct.pack("<I", h))
    return {"packets_per_case": len(lengths) * len(seeds), "sha256": compare.sha(answers)}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--compiler", type=Path, default=compare.ROOT / "bin/jalc")
    p.add_argument("--stdlib", type=Path, default=compare.ROOT / "stdlib/Std.jalpkg")
    p.add_argument("--cc", default="clang")
    p.add_argument("--seed", type=int, default=43267)
    p.add_argument("--rounds", type=int, default=21)
    p.add_argument("--warmup", type=int, default=3)
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--only", choices=("solvers", "dense", "conversions"))
    p.add_argument("--previous", type=Path)
    p.add_argument("--previous-stdlib", type=Path)
    p.set_defaults(previous_only=False, previous_math=True)
    args = p.parse_args()
    args.tag = compare.TAGS.get((platform.system(), platform.machine()))
    if not args.tag or args.rounds < 1 or args.warmup < 0 or args.output.exists():
        p.error("use a supported native target, valid rounds and a new output path")
    if bool(args.previous) != bool(args.previous_stdlib):
        p.error("previous compiler and package must be supplied together")
    cpu = platform.processor()
    if platform.system() == "Darwin":
        cpu = subprocess.check_output(["sysctl", "-n", "machdep.cpu.brand_string"], text=True).strip()
    elif Path("/proc/cpuinfo").exists():
        cpu = next((line.split(":", 1)[-1].strip()
                    for line in Path("/proc/cpuinfo").read_text().splitlines()
                    if line.startswith("model name")), cpu)
    report = dict(version=3, host=platform.platform(), cpu=cpu, cores=os.cpu_count(),
                  python=platform.python_version(),
                  cc=subprocess.check_output([args.cc, "--version"], text=True).splitlines()[0],
                  driver_sha256=compare.metadata(Path(__file__))["sha256"],
                  compare_sha256=compare.metadata(HERE / "compare.py")["sha256"],
                  compiler=compare.metadata(args.compiler), stdlib=compare.metadata(args.stdlib),
                  rounds=args.rounds, warmup=args.warmup, seed=args.seed,
                  started=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
    if args.previous:
        report.update(previous=compare.metadata(args.previous),
                      previous_stdlib=compare.metadata(args.previous_stdlib))
    report["groups"] = {}
    with tempfile.TemporaryDirectory(prefix="jal-math-") as tmp:
        for group, cases in (("solvers", SOLVERS), ("dense", DENSE), ("conversions", CASTS)):
            if args.only and group != args.only:
                continue
            casts = group == "conversions"
            if not casts:
                period = 1024 if group == "dense" else 65536
                traces = check_coordinates(Path(tmp) / (group+"-trace"), args, group, cases, period)
            paths, programs = build(Path(tmp), args, group)
            with contextlib.ExitStack() as stack:
                ps = {k: stack.enter_context(compare.session(v)) for k, v in paths.items()}
                checks = check_casts(ps, args.seed) if casts else probes(ps, args.seed, cases, period)
                if not casts:
                    checks["coordinates"] = traces
                records = [compare.measure(args, paths, group, name, n, compare.kernel_packet(op, n),
                                           ps, prepare=prepare if casts else None,
                                           check=digest if casts else None)
                           for op, name, n in cases]
            report["groups"][group] = dict(programs=programs, checks=checks, records=records)
    report["finished"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    if (compare.metadata(args.compiler) != report["compiler"]
            or compare.metadata(args.stdlib) != report["stdlib"]):
        raise RuntimeError("compiler or standard library changed during the run")
    if args.previous and (compare.metadata(args.previous) != report["previous"]
                          or compare.metadata(args.previous_stdlib) != report["previous_stdlib"]):
        raise RuntimeError("previous build changed during the run")
    compare.verify(report)
    with args.output.open("x") as f:
        json.dump(report, f, indent=2)
        f.write("\n")


if __name__ == "__main__":
    main()
