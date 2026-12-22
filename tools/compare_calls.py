#!/usr/bin/env python3
"""Measure individual checked or wrapping Wasm requests on the same sources as compare_dynamic.py.

Each timer in call_ns brackets one main() with one input and one reply.
wall_ns averages a repeat of those invocations under one clock, including
framing and reply checks. Neither includes generating requests, compiling,
starting Node or instantiating the module. No timer overhead is subtracted.
No generated program is written to disk. --paired also rebuilds a control
compiler from this checkout with development image substitution disabled.
This measures the pass in isolation, independently of historical binaries.
"""
import argparse
import json
from pathlib import Path
import random
import struct
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/"tools"))
from compare_dynamic import MASK, boundaries, checked_limits, delta_table, prepare, stages


def requests(words, table, limits):
    payload = bytearray()
    failures = 0
    for word in words:
        lane = word & 255
        if limits is None:
            answer = (word + table[lane]) & MASK
        elif word > limits[lane]:
            answer = 75
            failures += 1
        else:
            answer = word + table[lane]
            assert answer <= MASK
        payload += struct.pack("<II", word, answer)
    return payload, failures


def call_stream(kind, lines, calls, warmup, seed, wrapping):
    source, expected = prepare(kind, lines, dependent=True, gated=True, recover=not wrapping)
    steps = list(stages(kind, lines))
    table = delta_table(steps, checked=not wrapping)
    limits = None if wrapping else checked_limits(steps, table)
    if (7 + table[7]) & MASK != expected:
        raise ValueError("inconsistent generator")
    # Cover every low byte at the ends of the wrapping range or at
    # the adjacent success and failure values of checked arithmetic.
    warm_rng = random.Random(seed ^ 0x500000)
    warm_words = ([value for i in range(256) for value in (i, (MASK ^ 255) + i)]
                  if wrapping else boundaries(table, limits, False))
    warm_words.extend(warm_rng.getrandbits(32) for _ in range(warmup))
    warm, _ = requests(warm_words, table, limits)
    rng = random.Random(seed)
    records, failures = requests((rng.getrandbits(32) for _ in range(calls)), table, limits)
    return source, warm, records, failures


def measure(kind, compiler, lines, calls, warmup, seed, release, raw, wrapping=False):
    source, warm, records, failures = call_stream(kind, lines, calls, warmup, seed, wrapping)
    config = {"target":"wasm32", "workload":kind, "lines":lines, "source_lines":source.count(b"\n"),
              "calls":calls, "seed":seed, "overflows":failures, "release":release, "raw":raw,
              "arithmetic":"wrapping" if wrapping else "checked"}
    payload = bytearray()
    for block in (json.dumps(config).encode(), compiler, source, warm, records):
        payload += struct.pack("<I", len(block))
        payload += block
    child = subprocess.run(["node", ROOT/"tools/call-wasm.mjs"], input=payload,
                           stdout=subprocess.PIPE, check=True)
    return json.loads(child.stdout)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compiler", default=str(ROOT/"bin/jalc.wasm"),
                        help="Wasm compiler image or - to read it from stdin")
    parser.add_argument("--workload", choices=("reels","objects","proposals","project","all"), default="all")
    parser.add_argument("--calls", type=int, default=16384)
    parser.add_argument("--warmup", type=int, default=4096)
    parser.add_argument("--lines", type=int, default=100000)
    parser.add_argument("--seed", type=int, default=20261221)
    parser.add_argument("--release", action="store_true")
    parser.add_argument("--raw", action="store_true")
    parser.add_argument("--wrapping", action="store_true",
                        help="test explicit wrapping instead of checked overflow recovery")
    parser.add_argument("--paired", action="store_true",
                        help="compare current development code with and without compact images")
    opts = parser.parse_args()
    if opts.paired and opts.release:
        parser.error("--paired isolates the development image pass and cannot use --release")
    if not 1 <= opts.calls <= 1000000 or not 0 <= opts.warmup <= 1000000 or not 2000 <= opts.lines <= 1000000:
        parser.error("use 1..1000000 calls, 0..1000000 warmup requests and 2000..1000000 lines")
    compiler = sys.stdin.buffer.read() if opts.compiler == "-" else Path(opts.compiler).read_bytes()
    runner = ROOT/"tools/call-wasm.mjs"
    if opts.paired:
        control = subprocess.run(["node", runner, "--control"], input=compiler,
                                 stdout=subprocess.PIPE, check=True).stdout
    for i, kind in enumerate(("reels", "objects", "proposals", "project")):
        if opts.workload not in (kind, "all"):
            continue
        args = (opts.lines, opts.calls, opts.warmup, opts.seed, opts.release, opts.raw, opts.wrapping)
        if opts.paired:
            images = {"ordinary": control, "compact": compiler}
            order = list(images) if i % 2 == 0 else list(reversed(images))
            record = {"workload": kind, "selection": opts.workload, "order": order}
            for key in order:
                record[key] = measure(kind, images[key], *args)
        else:
            record = measure(kind, compiler, *args)
        print(json.dumps(record, separators=(",", ":"), allow_nan=False), flush=True)


if __name__ == "__main__":
    main()
