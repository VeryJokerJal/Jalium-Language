"""Post-build inputs and independent oracles for 256-case batches."""
import math
import os
from pathlib import Path
import random
import select
import struct
import subprocess
import sys
import time


def packet(id_, rng):
    if id_ == "R07":
        data = bytes(rng.getrandbits(8) for _ in range(2560))
        out = b"".join(bytes(sorted(data[i:i+10])) for i in range(0, len(data), 10))
        return data, out
    if id_ == "R08":
        data = bytes(rng.getrandbits(8) for _ in range(256))
        def pair(byte):
            n = byte % 11
            a, b = 0, 1
            for _ in range(12 + n):
                a, b = b, a + b
            return struct.pack("<II", a, math.factorial(n))
        return data, b"".join(map(pair, data))
    if id_ != "R15":
        raise ValueError(id_)
    lo, hi = -(1 << 63), (1 << 63) - 1
    pairs = [(lo, 1), (hi, -1), (-7, 2), (7, -2), (-7, -2),
             (lo, hi), (hi, lo), (0, lo), (lo, lo), (hi, hi)]
    while len(pairs) < 256:
        a = rng.randint(lo, hi)
        b = rng.randint(lo, hi) if len(pairs) % 2 else rng.randint(-9999, 9999)
        if b and (a, b) != (lo, -1):
            pairs.append((a, b))
    rng.shuffle(pairs)
    expected = bytearray()
    for a, b in pairs:
        # Python // rounds down for negative operands. Divide magnitudes
        # first to obtain truncation toward zero without a float conversion.
        q = abs(a) // abs(b)
        if (a < 0) != (b < 0):
            q = -q
        expected.extend(struct.pack("<qq", q, a - q * b))
    return b"".join(struct.pack("<qq", *p) for p in pairs), bytes(expected)


def exchange(child, data, expected):
    fd = child.stdout.fileno()
    start = time.perf_counter_ns()
    if os.write(child.stdin.fileno(), data) != len(data):
        raise RuntimeError("short request")
    out = bytearray()
    while len(out) < len(expected):
        if not select.select([fd], [], [], 10)[0]:
            raise TimeoutError("no response to a complete batch")
        part = os.read(fd, len(expected) - len(out))
        if not part:
            raise RuntimeError("unexpected EOF")
        out.extend(part)
    ns = time.perf_counter_ns() - start
    if out != expected:
        raise RuntimeError("invalid dynamic result from " + str(child.args))
    return ns


def stream_exchange(child, data, expected):
    # Drive both pipes concurrently. A full input pipe may mean the
    # child is waiting to write, including on systems with 4 KiB pipes.
    source, sink = child.stdin.fileno(), child.stdout.fileno()
    sent = 0
    data = memoryview(data)
    out = bytearray()
    os.set_blocking(source, False)
    try:
        start = time.perf_counter_ns()
        while sent < len(data) or len(out) < len(expected):
            reads = [sink] if len(out) < len(expected) else []
            writes = [source] if sent < len(data) else []
            readable, writable, _ = select.select(reads, writes, [], 10)
            if not readable and not writable:
                raise TimeoutError("no progress on a stream")
            if readable:
                part = os.read(sink, len(expected) - len(out))
                if not part:
                    raise RuntimeError("unexpected EOF in stream")
                out.extend(part)
            if writable:
                sent += os.write(source, data[sent:])
        elapsed = time.perf_counter_ns() - start
    finally:
        os.set_blocking(source, True)
    if out != expected:
        raise RuntimeError("invalid stream from " + str(child.args))
    return elapsed


def idle_rss(pid):
    # Both children have sent their last complete answer and are parked
    # on stdin. Measure the resident set outside all timed intervals.
    if sys.platform == "darwin":
        kib = subprocess.check_output(["ps", "-p", str(pid), "-o", "rss="], timeout=5)
        return int(kib) * 1024
    rows = Path(f"/proc/{pid}/smaps_rollup").read_text().splitlines()
    for row in rows:
        if row.startswith("Rss:") and row.endswith(" kB"):
            return int(row.split()[1]) * 1024
    raise RuntimeError(f"cannot read RSS for pid {pid}")


def exercise(id_, images, samples, seed, runs, stream_runs, frames, resident=False):
    rng = random.Random(seed)
    processes = {}
    order = tuple(images)
    try:
        for lang, path in images.items():
            processes[lang] = subprocess.Popen([path], stdin=subprocess.PIPE,
                                                stdout=subprocess.PIPE, bufsize=0)
            samples[lang]["batch_ns"] = []
        for i in range(8 + runs):
            frame, answer = packet(id_, rng)
            for lang in (order if i % 2 else order[::-1]):
                elapsed = exchange(processes[lang], frame, answer)
                if i >= 8:
                    samples[lang]["batch_ns"].append(elapsed)
        if stream_runs:
            for lang in processes:
                samples[lang]["stream_batch_ns"] = []
            for i in range(stream_runs + 1):
                block = [packet(id_, rng) for _ in range(frames)]
                inputs = b"".join(d for d, _ in block)
                outputs = b"".join(o for _, o in block)
                for lang in (order if i % 2 else order[::-1]):
                    ns = stream_exchange(processes[lang], inputs, outputs)
                    if i:
                        samples[lang]["stream_batch_ns"].append(ns / frames)
        if resident:
            for lang, child in processes.items():
                samples[lang]["idle_rss"] = [idle_rss(child.pid)]
        for lang, child in processes.items():
            tail = child.communicate(timeout=5)[0]
            if child.returncode != 0 or tail:
                raise RuntimeError(f"{lang} {id_} extra output or abnormal exit")
    finally:
        for child in processes.values():
            if child.poll() is None:
                child.kill()
                child.wait()
            child.stdin.close()
            child.stdout.close()
    for path in images.values():
        broken = subprocess.run([path], input=frame[:-1], capture_output=True, timeout=5)
        if broken.returncode != 65 or broken.stdout:
            raise RuntimeError("partial frame was accepted")
        if id_ == "R15":
            for pair in [(1, 0), (-(1 << 63), -1)]:
                data = frame[:-16] + struct.pack("<qq", *pair)
                test = subprocess.run([path], input=data, capture_output=True, timeout=5)
                if test.returncode != 71 or test.stdout:
                    raise RuntimeError("unhandled signed division exception")
                for suffix, code in [(data, 71), (frame[:-1], 65)]:
                    prefix = subprocess.run([path], input=frame+suffix, capture_output=True, timeout=5)
                    if prefix.returncode != code or prefix.stdout != answer:
                        raise RuntimeError("lost or damaged a completed frame before failure")
