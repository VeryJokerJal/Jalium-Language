#!/usr/bin/env python3
"""Measure and check the same 100k-line byte-stream project on eight targets.

Only the native compiler process is timed. Inputs, products and the
session stay in pipes. Launch time is included in every full sample.
The separate WebAssembly compiler check and ISA execution are untimed.
"""
import argparse
import json
import os
import platform
import random
import re
import struct
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import compare_wire as wire
import measure

COMPILER = ROOT / "bin/jalc"
TARGETS = {k: t for k, t in measure.TAGS.items() if k != "check"}


def edits(unit, count):
    fields = list(re.finditer(rb"reel\.count\(\)\) \+% (\d+) \+% wire", unit))
    if len(fields) != wire.N or not 1 <= count <= len(fields):
        raise ValueError("invalid edit count or unrecognized update")
    for i in range(count):
        at = i*(len(fields)-1) // max(1, count-1)
        m = fields[at]
        value = int(m[1])
        replacement = value+1 if value not in (9, 99, 255) else value-1
        yield m.start(1), str(replacement).encode()


def build(tag, source):
    ms, peak, data, err, code = measure.observe(tag+source, COMPILER)
    if code or err or not data:
        raise RuntimeError((code, err, data[:150]))
    return ms, peak, data


def verify(target, mode, unit, image, records):
    steps = wire.instructions(unit)
    want = b"".join(wire.answer(steps, r) for r in records)
    data = bytearray()
    for b in (unit, image, b"".join(records)+b"partial", want):
        data.extend(struct.pack("<I", len(b)))
        data.extend(b)
    child = subprocess.run(["node", Path(__file__).with_name("matrix.mjs"), target, mode],
                           input=data, stdout=subprocess.PIPE, check=True, timeout=120)
    return json.loads(child.stdout)


def full(target, release, unit, records, rounds):
    mode = "release" if release else "dev"
    tag = (b"R" if release else b"") + TARGETS[target]
    times, rss = [], []
    for i in range(rounds):
        elapsed, peak, data = build(tag, unit)
        if i == 0:
            image = data
        elif data != image:
            raise RuntimeError("non-repeatable build")
        times.append(elapsed)
        rss.append(peak)
    copied = verify(target, mode, unit, image, records)
    return image, dict(mode=mode, ms=wire.distribution(times), samples_ms=times,
                       peak_bytes=max(rss), size=len(image), sha256=wire.digest(image),
                       all_under_100_ms=max(times)<100, checked_records=len(records),
                       **copied)


def edit_session(target, unit, first_image, changes, *, package=b"", on_edit=None):
    """Time development edits and check each against an untimed full compile.

    Package bytes are sent on every parse. A repeat must return the exact
    last output without another package. All input and output stay in pipes.
    """
    tag = package + TARGETS[target]
    sample = measure.resident_sampler()
    initial = b"@"+tag+struct.pack("<I", len(unit))+unit
    working = bytearray(unit)
    events = []
    seen = {wire.digest(first_image)}
    opened = time.perf_counter_ns()
    proc = subprocess.Popen([COMPILER], stdin=subprocess.PIPE, stdout=subprocess.PIPE)

    def request(message, start):
        proc.stdin.write(message)
        proc.stdin.flush()
        head = proc.stdout.read(14)
        if len(head) != 14 or head[0] != 64:
            raise RuntimeError("rejected session: "+repr(head))
        length, functions, reused, backend = struct.unpack("<IIIB", head[1:])
        image = proc.stdout.read(length)
        elapsed = (time.perf_counter_ns()-start)/1e6
        idle = sample(proc.pid)
        if len(image) != length or not idle or reused > functions:
            raise RuntimeError("invalid image or RSS")
        return image, dict(ms=elapsed, functions=functions, reused=reused,
                           backend=backend, size=length, idle_bytes=idle)

    try:
        image, opening = request(initial, opened)
        if image != first_image:
            raise RuntimeError("initial development session differs from a fresh build")
        for offset, replacement in changes:
            length = len(replacement)
            working[offset:offset+length] = replacement
            msg = package + b"+" + struct.pack("<III", offset, length, length) + replacement
            image, event = request(msg, time.perf_counter_ns())
            digest = wire.digest(image)
            if digest in seen or image != build(tag, working)[2]:
                raise RuntimeError(f"stale image after edit at {offset} on {target}")
            seen.add(digest)
            if on_edit is not None:
                on_edit(len(events), image)
            events.append(dict(offset=offset, sha256=digest, **event))
        if request(b"=", time.perf_counter_ns())[0] != image:
            raise RuntimeError("repeat lost the final edit")
        proc.stdin.write(b"Q")
        proc.stdin.close()
        _, status, usage = os.wait4(proc.pid, 0)
        proc.returncode = os.waitstatus_to_exitcode(status)
        if proc.returncode:
            raise RuntimeError("session compiler failed")
    finally:
        if proc.returncode is None:
            proc.kill()
            proc.wait()
        proc.stdout.close()
        proc.stdin.close()
    peak = usage.ru_maxrss*(1 if sys.platform == "darwin" else 1024)
    times = [e["ms"] for e in events]
    session = dict(open=opening, edits=events, ms=wire.distribution(times), peak_bytes=peak,
                   max_idle_bytes=max(e["idle_bytes"] for e in [opening]+events),
                   all_under_10_ms=max(times)<10)
    return session, working, image


def incremental(target, unit, first_image, records, count):
    session, working, image = edit_session(target, unit, first_image, edits(unit, count))
    session["last"] = verify(target, "dev", working, image, records)
    return session


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--targets", nargs="+", choices=TARGETS, default=list(TARGETS))
    parser.add_argument("--rounds", type=int, default=5)
    parser.add_argument("--edits", type=int, default=11)
    parser.add_argument("--seed", type=int, default=80981)
    args = parser.parse_args()
    if args.rounds < 1 or not 1 <= args.edits <= wire.N:
        parser.error("expected positive --rounds and 1..23688 edits")
    unit = wire.source()
    records = [random.Random(args.seed+i).randbytes(wire.N) for i in range(2)]
    records.extend([bytes(wire.N), b"\xff"*wire.N])
    for target in args.targets:
        image, dev = full(target, False, unit, records, args.rounds)
        _, release = full(target, True, unit, records, args.rounds)
        session = incremental(target, unit, image, records, args.edits)
        print(json.dumps(dict(host=platform.platform(), compiler_sha256=wire.digest(COMPILER.read_bytes()),
                              wasm_sha256=wire.digest((ROOT/"bin/jalc.wasm").read_bytes()),
                              source_sha256=wire.digest(unit), seed=args.seed, target=target,
                              dev=dev, release=release, session=session)), flush=True)


if __name__ == "__main__":
    main()
