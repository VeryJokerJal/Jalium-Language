#!/usr/bin/env python3
"""Repeat memory operations with fresh processes and rotate the input load order."""
import argparse
import contextlib
import json
import platform
import statistics
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import compare


def orders():
    keys = ["jal", "c", "tuned", "matched"]
    for direction in (keys, keys[::-1]):
        for i in range(len(keys)):
            yield direction[i:] + direction[:i]


def tasks(size, version=3):
    reads = [("gather", 6, 4194304), ("dependent-byte", 15, 262144),
             ("popcount-bytes", 1, size), ("sum-bytes", 5, size)]
    if version < 3:
        return reads
    # Only the last operation may overwrite the input. verify_output
    # checks the entire fill outside the timing window on every round.
    return reads + [("stats-separate", 27, size), ("stats-together", 28, size),
                    ("fill-bytes", 18, size)]


def measure(folder, args, label, data, pilot):
    size = data["size"]
    inputs = {k: v for k, v in data.items() if k != "path"}
    if pilot is not None:
        group = pilot["groups"].get(label, {})
        if not group.get("pilot") or group.get("input") != inputs:
            raise ValueError("missing pilot or mismatched input " + label)
        best = min(group["pilot"], key=lambda c: c["median"])
        ahead, unroll = best["ahead"], best["unroll"]
    else:
        ahead = 176 if args.ahead is None else args.ahead
        unroll = 8 if args.unroll is None else args.unroll
    paths, programs = compare.compile_native(folder, args, "kernels", size, ahead, unroll)
    if pilot is not None:
        for name, program in programs.items():
            original = group["programs"][name]
            if (original["source"] != program["source"] or original.get("flags") != program.get("flags")
                    or name == "jal" and original != program):
                raise ValueError("pilot build mismatch " + label + " " + name)
    other = folder / "matched"
    other.mkdir(exist_ok=True)
    extra, info = compare.compile_native(other, args, "kernels", size, 160, 16, True)
    paths["matched"], programs["matched"] = extra["tuned"], info["tuned"]
    trials = []
    for i, order in enumerate(orders()):
        print(label, i, order, flush=True)
        config = argparse.Namespace(**vars(args))
        config.seed += i
        with contextlib.ExitStack() as stack:
            procs = {k: stack.enter_context(compare.session(paths[k], data)) for k in order}
            records = [
                compare.measure(config, paths, "kernels", name, n, compare.kernel_packet(op, n),
                                procs, check=compare.verify_output)
                for name, op, n in tasks(size)
            ]
        trials.append(dict(order=order, records=records))
    return dict(input=inputs, ahead=ahead, unroll=unroll, programs=programs, trials=trials)


def summarize(report):
    """Weight each fresh allocation equally. Keep per-allocation medians for inspection."""
    groups, out = {}, {}
    if report["warmup"] % 4 or report["rounds"] % 4 or not report["groups"]:
        raise ValueError("incomplete round blocks")
    for label, group in report["groups"].items():
        if report["version"] >= 2:
            for name, ahead, unroll in [("tuned", group["ahead"], group["unroll"]), ("matched", 160, 16)]:
                flags = group["programs"][name]["flags"]
                actual = [f for f in flags if f.startswith(("-DAHEAD=", "-DUNROLL="))]
                expected = [f"-DAHEAD={ahead}"] + ([f"-DUNROLL={unroll}"] if unroll else [])
                if (actual != expected or not 1 <= ahead <= 2048 or unroll not in (0, 4, 8, 16)
                        or "pilot" in report and (ahead, unroll) not in compare.PREFETCH_GRID):
                    raise ValueError("inconsistent prefetch flags " + label)
        trials = group["trials"]
        if [t["order"] for t in trials] != list(orders()):
            raise ValueError("wrong load order")
        spec = tasks(group["input"]["size"], report["version"])
        for i, trial in enumerate(trials):
            recs = trial["records"]
            if [r["name"] for r in recs] != [name for name, _, _ in spec]:
                raise ValueError("missing measurement")
            for rec, (_, op, n) in zip(recs, spec):
                for row in rec["warmup"] + rec["samples"]:
                    code, seed, count = struct.unpack("<BII", bytes.fromhex(row["packet"]))
                    if (code, count, rec["items"]) != (op, n, n):
                        raise ValueError("wrong request")
                    if op == 18 and tuple(row["outputs"]["jal"]) != (seed & 255, 0):
                        raise ValueError("fill result mismatch")
            groups[f"{label}-{i}"] = dict(programs=group["programs"], records=recs)
        out[label] = {k: v for k, v in group.items() if k != "trials"}
    compare.verify({**report, "groups": groups})
    for label, group in report["groups"].items():
        aggregates = {}
        for j, (name, _, _) in enumerate(tasks(group["input"]["size"], report["version"])):
            samples = [t["records"][j]["summary"] for t in group["trials"]]
            aggregates[name] = dict(jal_ns=[s["jal"]["p50"] for s in samples])
            for k in ("c", "tuned", "matched"):
                ratios = [s[k]["paired"] for s in samples]
                aggregates[name][k] = dict(ratios=ratios, median=statistics.median(ratios),
                                           wins=sum(r > 1 for r in ratios))
        out[label]["aggregates"] = aggregates
    return {**report, "orders": list(orders()), "groups": out}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--input", action="append", default=[], metavar="LABEL=FILE")
    p.add_argument("--compiler", type=Path, default=compare.ROOT / "bin/jalc")
    p.add_argument("--stdlib", type=Path, default=compare.ROOT / "stdlib/Std.jalpkg")
    p.add_argument("--cc", default="clang")
    p.add_argument("--pilot-from", type=Path, help="raw compare.py report from --pilot")
    p.add_argument("--ahead", type=int, help="static C prefetch distance (default 176)")
    p.add_argument("--unroll", type=int, choices=[0, 4, 8, 16], help="static C unroll count (default 8)")
    p.add_argument("--rounds", type=int, default=16)
    p.add_argument("--seed", type=int, default=51108)
    action = p.add_mutually_exclusive_group(required=True)
    action.add_argument("--output", type=Path)
    action.add_argument("--check", type=Path)
    p.set_defaults(previous=None, previous_stdlib=None, previous_only=False, warmup=4)
    args = p.parse_args()
    if args.pilot_from and (args.ahead is not None or args.unroll is not None or args.check):
        p.error("--pilot-from cannot be combined with --ahead, --unroll or --check")
    if args.check:
        path = args.check
    else:
        args.tag = compare.TAGS.get((platform.system(), platform.machine()))
        if (not args.input or not args.tag or args.rounds <= 0 or args.rounds % 4
                or args.ahead is not None and not 1 <= args.ahead <= 2048 or args.output.exists()
                or args.output.with_name(args.output.stem + "-summary.json").exists()):
            p.error("use a native target, fresh output, explicit inputs and complete 4-round blocks")
        report = dict(version=3, host=platform.platform(), python=platform.python_version(),
                      cc=subprocess.check_output([args.cc, "--version"], text=True).splitlines()[0],
                      repeat=compare.metadata(Path(__file__)), driver=compare.metadata(Path(compare.__file__)),
                      compiler=compare.metadata(args.compiler), stdlib=compare.metadata(args.stdlib),
                      started=time.time(), seed=args.seed, rounds=args.rounds, warmup=args.warmup, groups={})
        pilot = None
        if args.pilot_from:
            raw = args.pilot_from.read_bytes()
            pilot = json.loads(raw)
            if (pilot["version"] < 2 or pilot["driver_sha256"] != report["driver"]["sha256"]
                    or any(pilot[k] != report[k] for k in ("host", "cc", "compiler", "stdlib"))):
                raise ValueError("pilot requires the same host, compilers, library and driver")
            compare.verify(pilot)
            report["pilot"] = dict(bytes=len(raw), sha256=compare.sha(raw))
        with tempfile.TemporaryDirectory(prefix="jal-reads-") as tmp:
            for spec in args.input:
                label, _, filename = spec.partition("=")
                if not label or not filename or label in report["groups"]:
                    p.error("use unique LABEL=FILE inputs")
                data = compare.dataset_info(label, Path(filename), None)
                report["groups"][label] = measure(Path(tmp), args, label, data, pilot)
        if (report["compiler"] != compare.metadata(args.compiler)
                or report["stdlib"] != compare.metadata(args.stdlib)):
            raise ValueError("build changed during run")
        report["finished"] = time.time()
        path = args.output
        with path.open("x") as f:
            json.dump(report, f)
    report = json.loads(path.read_bytes())
    summary = summarize(report)
    summary["raw_sha256"] = compare.metadata(path)["sha256"]
    if args.output:
        with path.with_name(path.stem + "-summary.json").open("x") as f:
            json.dump(summary, f, indent=2)
            f.write("\n")
    elif json.loads(path.with_name(path.stem + "-summary.json").read_bytes()) != summary:
        raise ValueError("inconsistent summary")
    if args.check:
        for entry in args.input:
            compare.check_bytes(report, entry)
    for label, group in summary["groups"].items():
        for name, result in group["aggregates"].items():
            print(label, name, *(f"{k} {result[k]['median']:.3f} ({result[k]['wins']}/8)"
                                 for k in ("c", "tuned", "matched")))


if __name__ == "__main__":
    main()
