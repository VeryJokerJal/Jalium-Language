#!/usr/bin/env python3
"""Compare development or release binaries from the native and Wasm compilers on dynamic data.

Run after bootstrap/self and bootstrap/cross, e.g. python3 -IB tests/dynamic.py.
No target artifacts are written. The native instruction observer and Node
execute a sequence of dependent requests, including recoverable overflow.
"""
import argparse
import hashlib
import json
from pathlib import Path
import random
import struct
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import compare_dynamic as bench  # noqa: E402
import measure  # noqa: E402


def requests(steps, dependent, seed, state="reset"):
    """Always include the adjacent success and failure on every low byte."""
    rng = random.Random(seed)
    table = bench.delta_table(steps, checked=True)
    limits = bench.checked_limits(steps, table)
    edges = bench.boundaries(table, limits, dependent)
    if len(edges) != 512:
        raise RuntimeError("missing boundary")
    arrays = [[], [0], edges, list(range(256)), [bench.MASK-i for i in range(256)]]
    for size in (2, 3, 4, 5, 31, 256, 1023, 4096):
        arrays.append([rng.getrandbits(32) for _ in range(size)])
    if state != "reset":
        arrays[2:2] = [[], [7, 99, 13], [0], [], [2026, 12]]
    payload, expected = bytearray(), bytearray()
    overflows = [0]
    prior = 0
    for words in arrays:
        request = struct.pack("<I%dI" % len(words), len(words), *words)
        # The oracle resets its feedback at each call. A carry is equivalent
        # to XORing the first input before applying the independent oracle.
        if state == "observe":
            prior = len(words)
        if state == "carry" and len(words) == 3:
            prior = 0
        initial = [words[0] ^ prior, *words[1:]] if words and prior else words
        _, reply = bench.message(initial, table, dependent, False, limits, overflows)
        if state != "reset" and words:
            prior = struct.unpack_from("<I", reply, len(reply)-4)[0]
        if state == "observe":
            expected.append(prior & 255)
        payload.extend(request)
        expected.extend(reply)
    return payload, expected, overflows[0]


def control_image(target, compiler, src, probe, answer):
    # Count the complete ordinary image and run a short probe. Unlike
    # the optimized program it can take millions of instructions per word.
    packet = struct.pack("<II", len(src), len(probe)) + src + probe + compiler
    result = subprocess.run(["node", ROOT / "tools/run-measured.mjs", target, "--control-packet"],
                            input=packet, capture_output=True, timeout=120)
    if result.returncode:
        sys.stderr.buffer.write(result.stderr)
        result.check_returncode()
    if result.stdout != answer:
        raise RuntimeError(f"{target} control probe mismatch")
    return json.loads(result.stderr)


def check(workload, lines, dependent, seed, development=False, state="reset", profile=False, control=None):
    src, _ = bench.prepare(workload, lines, dependent=dependent, gated=True, recover=True)
    if state != "reset":
        if not dependent or src.count(b"    prior:=0;") != 1:
            raise RuntimeError("missing feedback initializer")
        if state == "carry":
            src = src.replace(b"main [received=", b"main = {prior:=0; answer [received=")
            src = src.replace(b"    prior:=0;", b"    when count==3 {prior->0;}")
            src = src.rstrip()+b"; answer;}\n"
        elif state == "observe":
            src = src.replace(b"    prior:=0;", b"    prior:=count;")
            src = src.replace(b"    write from", b"    write prior;write from")
    steps = list(bench.stages(workload, lines))
    payload, expected, overflows = requests(steps, dependent, seed, state)
    images = {}
    if profile or control is not None:
        table = bench.delta_table(steps, checked=True)
        limits = bench.checked_limits(steps, table)
        probe, answer = bench.message([0x0DFFDEA7], table, dependent, False, limits)
        if control is not None:
            # Three independent requests, including a failure and recovery.
            samples = [bench.message([v], table, dependent, False, limits)
                       for v in (0x0DFFDEA7, 0xffffffff, 7)]
            packet = b"".join(p for p, _ in samples)
            reply = b"".join(r for _, r in samples)
    incoming = payload if control is None else packet + payload
    answers = expected if control is None else reply + expected
    part = struct.pack("<II", len(src), len(incoming)) + src + incoming
    prefix = b"" if development else b"R"
    packets = "--dev-packets" if development else "--packets"
    for target, tag in measure.TAGS.items():
        if target == "check":
            continue
        compiler = subprocess.run([ROOT / "bin/jalc"], input=prefix + tag + src,
                                  stdout=subprocess.PIPE, timeout=60)
        image = compiler.stdout
        if compiler.returncode or not image:
            raise RuntimeError(f"{workload} {target} build failed {compiler.returncode} {image[:200]!r}")
        command = ["node", ROOT / "tools/run-measured.mjs", target, packets]
        observe = profile and target not in ("wasm32", "macos-system")
        if observe:
            command.extend((probe.hex(), answer.hex()))
        result = subprocess.run(command, input=part + image, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE if observe else None, timeout=120)
        if result.returncode:
            if observe:
                sys.stderr.buffer.write(result.stderr)
            result.check_returncode()
        if result.stdout != answers:
            at = next((i for i, (a, b) in enumerate(zip(answers, result.stdout)) if a != b),
                      min(len(answers), len(result.stdout)))
            raise RuntimeError(f"{workload} {target} mismatch at byte {at}")
        images[target] = dict(bytes=len(image), sha256=hashlib.sha256(image).hexdigest())
        if control is not None:
            images[target]["ordinary"] = control_image(target, control, src, packet, reply)
        if observe:
            images[target]["profile"] = json.loads(result.stderr)
    stats = dict(words=len(expected)//4) if state == "reset" else dict(state=state, reply_bytes=len(expected))
    if control is not None:
        stats.update(compiler_sha256=hashlib.sha256((ROOT / "bin/jalc.wasm").read_bytes()).hexdigest(),
                     native_sha256=hashlib.sha256((ROOT / "bin/jalc").read_bytes()).hexdigest(),
                     control_sha256=hashlib.sha256(control).hexdigest(),
                     control_input=packet.hex(), control_reply=reply.hex())
    if profile:
        stats.update(probe=probe.hex(), answer=answer.hex())
    print(json.dumps(dict(workload=workload, dependent=dependent, seed=seed, source_lines=src.count(b"\n"),
                          mode="dev" if development else "release",
                          sha256=hashlib.sha256(src).hexdigest(), overflows=overflows, **stats,
                          stream_sha256=hashlib.sha256(payload+expected).hexdigest(), images=images)), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lines", type=int, default=100000)
    parser.add_argument("--workload", nargs="+", choices=measure.PROJECTS, default=measure.PROJECTS)
    parser.add_argument("--seed", type=int, default=20261221)
    parser.add_argument("--development", action="store_true", help="test unprefixed development builds")
    parser.add_argument("--feedback", action="store_true", help="also test persistent and observable feedback")
    parser.add_argument("--compare-sizes", action="store_true",
                        help="use development mode and compare the full images with this pass disabled")
    parser.add_argument("--profile", action="store_true", help="count simulated instructions on a single request")
    opts = parser.parse_args()
    if not 2000 <= opts.lines <= 1000000:
        parser.error("use 2000..1000000 lines")
    control = None
    if opts.compare_sizes:
        opts.development = True
        control = subprocess.run(["node", ROOT / "tools/call-wasm.mjs", "--control"],
                                 input=(ROOT / "bin/jalc.wasm").read_bytes(),
                                 stdout=subprocess.PIPE, check=True, timeout=120).stdout
    for workload in opts.workload:
        for dependent in (False, True):
            check(workload, opts.lines, dependent, opts.seed, opts.development, profile=opts.profile, control=control)
        if opts.feedback:
            for state in ("carry", "observe"):
                check(workload, opts.lines, True, opts.seed, opts.development, state)


if __name__ == "__main__":
    main()
