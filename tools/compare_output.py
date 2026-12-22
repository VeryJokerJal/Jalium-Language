#!/usr/bin/env python3
"""Time complete native byte transfers with previously unseen payloads.

Both Jalium programs are built in release mode from one source. The control
removes only the output-loop optimization, in memory. Each input block is
generated after the three measured processes have started. The clock includes both
pipes and all output bytes. All named executables are final test products.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import random
import shutil
import statistics
import subprocess
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from compare import CPP_BEGIN, finish
from compare_affine import build_comparison


def sources(size):
    jal = f"""buffer data[{size}];
main [n = read into data[0..{size}]] = {{
    each b in data[0..n] {{ write b; }}
    n < {size} => 0;
    next read into data[0..{size}];
}}
"""
    # The C++ program uses block output directly. Both programs wait for
    # one complete block (or EOF) and return every byte in order.
    cpp = CPP_BEGIN + f"""
alignas(64) static unsigned char data[{size}];
int main() {{
    for (;;) {{
        U n = 0;
        while (n < sizeof(data)) {{
            long r = read(0, data+n, sizeof(data)-n);
            if (r < 0) return 73;
            if (!r) break;
            n += U(r);
        }}
        for (U i=0; i<n;) {{
            long w = write(1, data+i, n-i);
            if (w <= 0) return 73;
            i += U(w);
        }}
        if (n < sizeof(data)) return 0;
    }}
}}
"""
    return jal.encode(), {"cpp": cpp.encode()}


def stream(size, samples, seed):
    data = random.Random(seed)
    order = random.Random(seed ^ 0x52657370)
    names = ["ordinary", "jalium", "cpp"]
    for _ in range(samples):
        order.shuffle(names)
        yield data.randbytes(size), tuple(names)


def measure(paths, size, samples, seed):
    children = {}
    raw = {key: [] for key in paths}
    peak = {}
    digest = hashlib.sha256()
    try:
        for key, path in paths.items():
            for n in (0, 1, size//2+1, size-1):
                tail = random.Random(n).randbytes(n)
                done = subprocess.run([path], input=tail, capture_output=True, check=True, timeout=30)
                if done.stdout != tail:
                    raise RuntimeError(f"{key} returned a different {n}-byte tail")
            child = subprocess.Popen([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
            children[key] = child
            warm = bytes(range(256)) * (size//256)
            child.stdin.write(warm)
            child.stdin.flush()
            if child.stdout.read(size) != warm:
                raise RuntimeError(f"{key} failed warm-up")
        for payload, order in stream(size, samples, seed):
            digest.update(payload)
            for key in order:
                child = children[key]
                begin = time.perf_counter_ns()
                child.stdin.write(payload)
                child.stdin.flush()
                actual = child.stdout.read(size)
                elapsed = time.perf_counter_ns() - begin
                if actual != payload:
                    raise RuntimeError(f"{key} returned different bytes")
                raw[key].append(elapsed)
        for key, child in children.items():
            child.stdin.close()
            if child.stdout.read():
                raise RuntimeError(f"{key} returned extra bytes")
            peak[key] = finish(child)
    finally:
        for child in children.values():
            if child.returncode is None:
                child.kill()
                child.wait()
            child.stdin.close()
            child.stdout.close()
    return {"bytes_per_block": size, "samples": samples, "seed": seed, "verified_bytes": size*samples,
            "stream_sha256": digest.hexdigest(), "raw_ns": raw, "peak_bytes": peak}


def ratios(raw):
    times = {key: statistics.median(values) for key, values in raw.items()}
    pairs = sorted(a/b for a, b in zip(raw["ordinary"], raw["jalium"]))
    return {"median_ns": times, "speedup": times["ordinary"]/times["jalium"],
            "paired_p05": pairs[math.ceil(.05*len(pairs))-1], "paired_100x": sum(x >= 100 for x in pairs),
            "cpp_over_jalium": times["cpp"]/times["jalium"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bytes", type=int, default=65536, choices=(4096, 65536, 1048576))
    parser.add_argument("--samples", type=int, default=51)
    parser.add_argument("--seed", type=int, default=20261221)
    parser.add_argument("--cxx", default=os.environ.get("CXX", "clang++"))
    parser.add_argument("--require-100x", action="store_true")
    args = parser.parse_args()
    if args.samples < 1:
        parser.error("use a positive sample count")
    cxx = shutil.which(args.cxx)
    if not cxx:
        parser.error("C++ compiler unavailable")
    report, paths = build_comparison(cxx, "output", *sources(args.bytes))
    report.update(measure(paths, args.bytes, args.samples, args.seed))
    report.update(ratios(report["raw_ns"]))
    print(json.dumps(report, allow_nan=False))
    if args.require_100x and min(report["speedup"], report["paired_p05"]) < 100:
        sys.exit(1)


if __name__ == "__main__":
    main()
