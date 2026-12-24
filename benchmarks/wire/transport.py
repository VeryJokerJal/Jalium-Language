#!/usr/bin/env python3
"""Time the pipe control with the exact saved 256-record input batches.

Run tools/compare_wire.py --pipe-control first to build the control. This
probe checks its digest rather than executing source embedded in a report.
The timings are diagnostic only. They never replace or adjust a score.
"""
import argparse
import json
from pathlib import Path
import random
import struct
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import verify
from wire import resident


def probe(data, product, saved=None):
    scores = verify.evaluate(data, current=True)
    wire = resident.wire
    control = data["wire"]["pipe_control"]
    # verify.check_wire has matched the entire source to the locally
    # generated control. Rebuild in memory, including in check-only mode.
    program = control["source"].encode()
    host = data["wire"]["target"]
    if saved is None and host != resident.target():
        raise ValueError("run the control on the measured target")
    image = subprocess.check_output([resident.ROOT/"bin/jalc"], input=b"R"+wire.measure.TAGS[host]+program)
    if wire.digest(image) != control["sha256"]:
        raise ValueError("control image mismatch")
    if saved is None and (product.is_symlink() or not product.is_file() or product.read_bytes() != image):
        raise ValueError("run tools/compare_wire.py --pipe-control with the matching compiler")
    batch = data["batch256"]
    size = batch["args"]["batch"]
    times = [] if saved is None else saved["samples_ns"]
    if saved is not None and (not isinstance(times, list) or len(times) != len(batch["trials"])
                              or any(type(t) is not int or t <= 0 for t in times)):
        raise ValueError("invalid timing samples")
    for trial in batch["trials"]:
        rows = random.Random(trial["seed"]).randbytes(2 * wire.N * size)
        if wire.digest(rows) != trial["input_sha256"]:
            raise ValueError("input mismatch")
        if saved is not None:
            continue
        chunks = []
        for half in (0, 1):
            offset = half * wire.N * size
            part = memoryview(rows)[offset:offset + wire.N * size]
            lines = b"".join(b"%d\n" % struct.unpack_from("<I", part, p)[0]
                             for p in range(0, len(part), wire.N))
            chunks.append((part, b"", lines))
        times.extend(resident.measure(product, chunks, 1, size, False)["times_ns"])
    pipe = next(r for r in scores["batch256"] if r["channel"] == "pipe")
    result = dict(compiler_sha256=data["compiler"]["native"], control_sha256=control["sha256"],
                seed=batch["seed"], record_bytes=wire.N, records_per_batch=size,
                checked=size * len(times), warmup_checked=size * len(times),
                target_ns=pipe["batch_ns"]["ordinary"]["median"]/100,
                original_batch_ns=pipe["batch_ns"]["jalium"],
                transport_ns=wire.distribution(times), samples_ns=times)
    if saved is not None and result != saved:
        raise ValueError("transport summary or benchmark identity mismatch")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", nargs="?", type=Path, default=verify.DEFAULT_REPORT,
                        help="benchmark report (default: %(default)s)")
    parser.add_argument("--check", type=Path, help="verify saved inputs, control and statistics without timing")
    args = parser.parse_args()
    try:
        saved = json.loads(args.check.read_bytes()) if args.check else None
        if args.check and not isinstance(saved, dict):
            raise ValueError("expected a transport report")
        print(json.dumps(probe(verify.read_report(args.file), HERE.parents[1]/"bin/compare-wire-pipe", saved)))
    except (KeyError, TypeError, ValueError, OSError, RuntimeError, subprocess.CalledProcessError) as exc:
        parser.error(str(exc))
