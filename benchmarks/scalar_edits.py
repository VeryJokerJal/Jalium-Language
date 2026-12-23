#!/usr/bin/env python3
"""Recompile the 256-input scale programs after real, equal-length edits.

Every timed response is byte-compared with a fresh development build. Execute
each image outside timing against all 256 distinct input bytes. Keep the input,
edits and programs in memory, including the optional whole-library import.
"""
import argparse
import json
import math
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import imports
import native_scale as scale
from scalar_compare import inputs
from wire import matrix


def plan(unit, lines, count, data):
    # Alternate between changing additions and XOR masks throughout
    # the source. An edit changes the low bits carried into later XORs.
    updates = lines - 3 * (lines // 250) - 3
    terms, edits = [[0, 0]], []
    seen = 0
    for match in re.finditer(rb"x -> x ([+^]) ([0-9]+);", unit):
        i = seen
        seen += 1
        mask = int(match[1] == b"^")
        if mask != (seen % 32 == 0):
            raise RuntimeError("unexpected operator sequence")
        value = int(match[2])
        terms[-1][mask] += value
        k = len(edits)
        if k < count and mask == k % 2 and i >= k * (updates - 32) // max(1, count - 1):
            new = value + 1
            if len(str(new)) > len(match[2]):
                new = value - 1
            replacement = str(new).encode()
            if len(replacement) != len(match[2]):
                raise RuntimeError("edit must preserve the source length")
            edits.append((match.start(2), replacement, len(terms) - 1, mask, new - value))
        if mask:
            terms.append([0, 0])
    if seen != updates or len(edits) != count:
        raise RuntimeError("unexpected scale program")

    def answer():
        values = list(data)
        for amount, flip in terms:
            values = [(x + amount) ^ flip for x in values]
        return "".join(f"{v}\n" for v in values)

    answers = [answer()]
    if answers[0].encode() != scale.oracle(lines, data):
        raise RuntimeError("inconsistent initial oracle")
    changes = []
    for at, replacement, term, mask, delta in edits:
        terms[term][mask] += delta
        changes.append((at, replacement))
        answers.append(answer())
    if len(set(answers)) != count + 1:
        raise RuntimeError("edits must yield distinct outputs")
    return changes, answers


def run(target, unit, package, changes, data, answers):
    tag = matrix.TARGETS[target]
    _, _, initial = matrix.build(package + tag, unit)
    images = [(initial, answers[0])]

    def collect(index, image):
        images.append((image, answers[index + 1]))

    session, final, _ = matrix.edit_session(
        target, unit, initial, changes, package=package, on_edit=collect)
    imports.execute(target, data, images)
    return dict(target=target, lines=unit.count(b"\n"), std=bool(package), checked=len(images),
                source_sha256=scale.digest(unit), final_source_sha256=scale.digest(final),
                initial_image_sha256=scale.digest(initial), package_sha256=scale.digest(package),
                input_sha256=scale.digest(data),
                compiler_sha256=scale.digest(matrix.COMPILER.read_bytes()),
                answers_sha256=scale.digest("".join(answers).encode()),
                open_ms=session["open"]["ms"], ms=session["ms"], peak_bytes=session["peak_bytes"],
                idle_bytes=session["max_idle_bytes"], min_reused=min(e["reused"] for e in session["edits"]),
                opening=session["open"], edits=session["edits"])


def workload(lines, std, count):
    data = inputs(None, 256)
    unit, package = scale.generate("Jalium", lines), b""
    if std:
        library = (matrix.ROOT / "stdlib/Std.jalpkg").read_bytes()
        package = b"S%d\n" % len(library) + library
        unit = b"use Std; " + unit
    changes, answers = plan(unit, lines, count, data)
    return unit, package, changes, data, answers


def check(path):
    """Replay source changes and outputs. Recompute timings using the saved samples."""
    rows = [json.loads(line) for line in path.read_text().splitlines()]
    if not rows:
        raise ValueError("no samples")
    seen, previous, total = set(), None, 0
    for saved in rows:
        target, lines, std = saved["target"], saved["lines"], saved["std"]
        key = (lines, std, target)
        count = len(saved["edits"])
        if (target not in matrix.TARGETS or lines not in (100000, 1000000)
                or type(std) is not bool or key in seen or not 1 <= count <= 256):
            raise ValueError(f"unexpected or duplicate record {key}")
        seen.add(key)
        events = [saved["opening"], *saved["edits"]]
        if not all(type(e["ms"]) in (int, float) and math.isfinite(e["ms"]) and e["ms"] > 0
                   and type(e["idle_bytes"]) is int and e["idle_bytes"] > 0 for e in events):
            raise ValueError(f"invalid samples for {key}")
        if (saved["ms"] != matrix.wire.distribution([e["ms"] for e in events[1:]])
                or saved["open_ms"] != events[0]["ms"]
                or saved["idle_bytes"] != max(e["idle_bytes"] for e in events)
                or type(saved["peak_bytes"]) is not int or saved["peak_bytes"] < saved["idle_bytes"]):
            raise ValueError(f"invalid statistics for {key}")
        if previous != (lines, std, count):
            args = workload(lines, std, count)
            previous = lines, std, count
        measured = run(target, *args)
        # Timings and RSS can vary. Offsets, compiler, package, source,
        # per-edit image hashes, reused functions and answers must match.
        for row in (saved, measured):
            for field in ("open_ms", "ms", "peak_bytes", "idle_bytes"):
                del row[field]
            for event in [row["opening"], *row["edits"]]:
                del event["ms"], event["idle_bytes"]
        if measured != saved:
            raise ValueError(f"edit replay mismatch for {key}")
        total += count + 1
    print(f"ok  {len(rows)} edit sessions, {total} builds and {256 * total} answers")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lines", type=int, choices=(100000, 1000000), default=100000)
    parser.add_argument("--edits", type=int, default=100)
    parser.add_argument("--target", choices=matrix.TARGETS)
    parser.add_argument("--std", action="store_true")
    parser.add_argument("--check", type=Path, help="replay saved sessions and verify every image and answer")
    args = parser.parse_args()
    if args.check:
        return check(args.check)
    if not 1 <= args.edits <= 256:
        parser.error("choose between 1 and 256 edits")
    case = workload(args.lines, args.std, args.edits)
    for target in [args.target] if args.target else matrix.TARGETS:
        result = run(target, *case)
        print(json.dumps(result, allow_nan=False, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
