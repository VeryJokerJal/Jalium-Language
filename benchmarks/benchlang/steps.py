#!/usr/bin/env python3
"""Time individual benchLANG tasks on identical request/reply boundaries.

Use both algorithms from run.reduced_sources(), keeping their original
inputs and order. Change only the two entry points in memory. Leave the
original whole-process measurements in run.py independent of this test.
"""
import argparse
import json
from pathlib import Path
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from benchlang import run as suite
from scalar_compare import exchange, trial_order

KEYS = ["jalium", "cpp-lto", "cpp"]
ROOT = suite.ROOT


def programs():
    pair = suite.reduced_sources()
    jal, main = pair["jalium-reduced"].decode().rsplit("main = {", 1)
    cpp, body = pair["cpp-reduced"].decode().rsplit("int main() {", 1)
    actions = [s.strip() for s in main.splitlines() if s.strip()]
    calls = re.findall(r'r = ([^;]+);\s+report\("(\w+)", r, now\(\) - t\);', body)
    if (actions[0] != 'print "ready";' or actions[-2:] != ["0;", "}"]
            or len(actions[1:-2]) != len(suite.EXPECTED)
            or [name for _, name in calls] != list(suite.EXPECTED)):
        raise ValueError("unexpected benchLANG entry points")
    jal += 'main = {\n    print "ready";\n'
    cpp += 'int main() {\n    std::puts("ready"); std::fflush(stdout);\n'
    for i, (action, (call, _)) in enumerate(zip(actions[1:-2], calls), 1):
        jal += f"    read != {i} => 65;\n    {action}\n"
        cpp += (f"    if (std::getchar() != {i}) return 65;\n"
                f'    std::printf("%lld\\n", static_cast<long long>({call}));\n'
                "    std::fflush(stdout);\n")
    jal += "    0;\n}\n"
    cpp += "    return 0;\n}\n"
    return {"jalium": jal.encode(), "cpp-lto": cpp.encode(), "cpp": cpp.encode()}


def measure(path):
    with subprocess.Popen([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0) as p:
        try:
            if exchange(p, b"", 6) != b"ready\n":
                raise RuntimeError("missing ready signal")
            samples = {}
            for i, (name, answer) in enumerate(suite.EXPECTED.items(), 1):
                request, expected = bytes([i]), f"{answer}\n".encode()
                start = time.perf_counter_ns()
                result = exchange(p, request, len(expected))
                end = time.perf_counter_ns()
                if result != expected:
                    raise RuntimeError(f"{path.name} {name} checksum mismatch")
                samples[name] = end-start
            p.stdin.close()
            if p.wait(timeout=5) or p.stdout.read():
                raise RuntimeError("unexpected exit status or trailing output")
        finally:
            if p.poll() is None:
                p.kill()
    return samples


def medians(samples):
    return {key: {name: statistics.median(row[key][name] for row in samples)
                  for name in suite.EXPECTED} for key in KEYS}


def flag_sets(host):
    full = suite.scale.cpp_flags(host)
    return {"jalium": [], "cpp-lto": full, "cpp": [f for f in full if f not in ("-flto", "-funroll-loops")]}


def compare(folder, args):
    flags = flag_sets(suite.target())
    images, sources = {}, programs()
    compiler = ROOT / "bin/jalc"
    std = (ROOT / "stdlib/Std.jalpkg").read_bytes()
    for key, source in sources.items():
        jalium = key == "jalium"
        report = suite.build(folder/key, key, source, compiler if jalium else args.cxx, flags[key],
                             stdlib=std if jalium else None)
        images[key] = dict(sha256=report["sha256"], size=report["size"], flags=flags[key],
                           source_sha256=suite.sha(source))
    samples = []
    for i in range(args.rounds+1):
        times = {k: measure(folder/k) for k in trial_order(KEYS, i)}
        if i:
            samples.append(times)
    return dict(target=suite.target(), compiler=suite.sha(compiler.read_bytes()), stdlib=suite.sha(std),
                cxx=subprocess.check_output([args.cxx, "--version"], text=True).splitlines()[0],
                expected=suite.EXPECTED, products=images, samples_ns=samples, median_ns=medians(samples))


def validate(data, rounds):
    if data["expected"] != suite.EXPECTED or set(data["products"]) != set(KEYS):
        raise ValueError("bad workload metadata")
    flags = flag_sets(data["target"])
    for key, source in programs().items():
        item = data["products"][key]
        if (suite.sha(source) != item["source_sha256"] or len(bytes.fromhex(item["sha256"])) != 32
                or item["size"] <= 0 or item["flags"] != flags[key]):
            raise ValueError("unexpected source or product")
    samples = data["samples_ns"]
    if len(samples) != rounds:
        raise ValueError("incomplete runs")
    for i, row in enumerate(samples, 1):
        if list(row) != trial_order(KEYS, i):
            raise ValueError("wrong execution order")
        for times in row.values():
            if times.keys() != suite.EXPECTED.keys() or not all(type(t) is int and t > 0 for t in times.values()):
                raise ValueError("incomplete timing")
    if data["median_ns"] != medians(samples):
        raise ValueError("wrong medians")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cxx", default=shutil.which("clang++") or shutil.which("g++"))
    parser.add_argument("--rounds", type=int, default=15)
    parser.add_argument("--check", type=Path, help="validate local compiler, source, order and samples")
    args = parser.parse_args()
    if args.rounds < 1:
        parser.error("expected a positive trial count")
    if args.check:
        rows = [json.loads(line) for line in args.check.read_text().splitlines()]
        targets = {"linux-arm64": b"Ra", "macos-arm64": b"Rm"}
        if not rows or len(rows) != len({r["target"] for r in rows}):
            parser.error("missing or duplicate hosts")
        std = (ROOT / "stdlib/Std.jalpkg").read_bytes()
        for row in rows:
            validate(row, args.rounds)
            host = row["target"]
            if (host not in targets or row["compiler"] != suite.sha((ROOT/"bin/hosts"/host/"jalc").read_bytes())
                    or row["stdlib"] != suite.sha(std)):
                parser.error("compiler or standard library mismatch")
            unit = b"S%d\n" % len(std) + std + targets[host] + programs()["jalium"]
            product = subprocess.check_output([ROOT/"bin/jalc"], input=unit)
            rec = row["products"]["jalium"]
            if suite.sha(product) != rec["sha256"] or len(product) != rec["size"]:
                parser.error("inconsistent rebuilt product")
            print(host, json.dumps(row["median_ns"]))
        return
    if not args.cxx or suite.target() not in ("linux-arm64", "macos-arm64"):
        parser.error("live measurement requires an ARM64 host and C++23 compiler")
    with tempfile.TemporaryDirectory() as folder:
        row = compare(Path(folder).resolve(), args)
        validate(row, args.rounds)
        print(json.dumps(row, separators=(",", ":"), allow_nan=False))


if __name__ == "__main__":
    main()
