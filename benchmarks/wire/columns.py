#!/usr/bin/env python3
"""Check one-time literal decoding and the extra work per subsequent request.

The driver verifies every result in the independent ISA simulator. Counts
include process startup and simulated I/O instructions, never kernel time.
"""
import argparse
import base64
import json
from pathlib import Path
import random
import struct
import subprocess
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path[:0] = [str(HERE), str(ROOT / "tools")]
import compare_wire as wire
from resident import resident_source


def workloads():
    unit = wire.source()
    steps = wire.instructions(unit)
    records = random.Random(881582).randbytes(16 * wire.N)
    answers = [wire.answer(steps, records[i:i+wire.N]) for i in range(0, len(records), wire.N)]
    yield "stream", unit, records[:wire.N], answers[0]
    # One complete resident request includes both handshakes.
    yield ("batch16", resident_source(unit, 16), records + b"\x01\x02",
           b"\x01\x02" + b"".join(struct.pack("<I", int(v)) for v in answers))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--previous", type=Path, help="earlier compiler for the same host")
    args = parser.parse_args()
    jobs = []
    for group, source, data, expected in workloads():
        for target, tag in wire.measure.TAGS.items():
            if not target.endswith(("arm64", "x64")):
                continue
            for label, compiler in (("current", ROOT / "bin/jalc"), ("previous", args.previous)):
                if compiler is None:
                    continue
                image = subprocess.check_output([compiler.resolve()], input=b"R" + tag + source)
                encoded = [base64.b64encode(b).decode("ascii") for b in (image, data, expected)]
                jobs.append([label, group, target, *encoded])
    subprocess.run(["node", HERE / "columns.mjs"], input=json.dumps(jobs).encode(), check=True)


if __name__ == "__main__":
    main()
