#!/usr/bin/env python3
"""Run or verify the single-threaded numeric benchmarks. All times are in ns."""
import argparse
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import compare
import compare_lifetimes
import compare_powers
import compare_ranges
import compare_symbolic

# Name, driver suffix, arguments, expected measurements per group.
MEMORY = ("kernels", "lifetimes")
SUITE = [
    ("equations", "_symbolic", ["--trace-count", "65536"],
     {"mixed": 6, "array": 6, "periodic": 6, "intersections": 3}),
    ("math", "_math", [], {"solvers": 6, "dense": 2, "conversions": 12}),
    ("solvers", "", ["--only", "solvers"], {"solvers": 15, "automatic": 5}),
    ("primes", "", ["--only", "primes"], {"primes": 23}),
    ("powers-unit", "_powers", ["--domain", "unit"], {"powers": 8}),
    ("powers-coupled", "_powers", ["--domain", "coupled"], {"powers": 8}),
    ("powers-progression", "_powers", ["--domain", "progression"], {"powers": 8}),
    ("ranges", "_ranges", ["--count", "4096"], {"ranges": 15}),
    ("lifetimes", "_lifetimes", [], {}),
    ("kernels", "", ["--only", "kernels", "--isolated", "--pilot"], {}),
    ("index", "", ["--only", "index", "--pilot"], {"index": 4}),
    ("batches", "", ["--only", "batches"], {"batches": 3}),
    ("powers-scaled", "_powers", ["--domain", "scaled"], {"powers": 8}),
    ("powers-mapped", "_powers", ["--domain", "mapped"], {"powers": 6}),
    ("ranges-long", "_ranges", ["--folded-only", "--count", "65563"], {"ranges": 15}),
]
VERIFY = {"_symbolic": compare_symbolic.verify, "_powers": compare_powers.verify,
          "_lifetimes": compare_lifetimes.verify, "_ranges": compare_ranges.verify}


def settings(name):
    rounds = 11 if name == "lifetimes" else 21
    warmup = {"lifetimes": 2, "batches": 0}.get(name, 3)
    return rounds, warmup


def run(folder, inputs, seed):
    folder.mkdir(parents=True)
    for name, suffix, flags, _ in SUITE:
        driver = HERE / ("compare" + suffix + ".py")
        rounds, warmup = settings(name)
        data = inputs if name in MEMORY else []
        out = folder / (name + ".json")
        cmd = [sys.executable, "-IB", driver, *flags, *data, "--rounds", str(rounds),
               "--warmup", str(warmup), "--output", out]
        if seed is not None:
            cmd.extend(["--seed", str(seed)])
        print("Running", name, flush=True)
        subprocess.run(cmd, check=True)
        if data:
            # Cross-check against the original arrays before starting the next run.
            subprocess.run([sys.executable, "-IB", driver, "--check", out, *data], check=True)


def summarize(folder):
    runs = {}
    result = {"time_unit": "ns", "paired": "median(other / jal)", "runs": runs}
    datasets = None
    for name, suffix, flags, counts in SUITE:
        path = folder / (name + ".json")
        raw = path.read_bytes()
        report = json.loads(raw)
        driver = (HERE / ("compare" + suffix + ".py")).read_bytes()
        if suffix in VERIFY:
            driver += (HERE / "compare.py").read_bytes()
        if report.get("driver_sha256", report.get("driver")) != compare.sha(driver):
            raise ValueError("driver differs for " + name)
        for field in ("compiler", "stdlib", "host", "cc", "cpu"):
            value = report.get(field)
            if value is not None and result.setdefault(field, value) != value:
                raise ValueError("different " + field + " in " + name)
        if (report["rounds"], report["warmup"]) != settings(name) or "previous" in report:
            raise ValueError("unexpected repetition count or comparison in " + name)
        if name == "equations" and report["trace_count"] != 65536:
            raise ValueError("incomplete coordinate traces")
        groups = report["groups"]
        if name in MEMORY and not report.get("isolated"):
            raise ValueError("missing process isolation")
        if name in ("kernels", "index") and not all(g.get("pilot") for g in groups.values()):
            raise ValueError("missing C prefetch pilot")
        VERIFY.get(suffix, compare.verify)(report)
        if name in MEMORY:
            inputs = {k: g["input"]["sha256"] for k, g in groups.items()}
            if datasets is not None and datasets != inputs:
                raise ValueError("different memory inputs")
            datasets = inputs
            counts = dict.fromkeys(inputs, 4 if name == "lifetimes" else 36)
            if any(g["input"]["size"] != compare.GIB for g in groups.values()):
                raise ValueError("this comparison requires 1 GiB arrays")
        if {k: len(g["records"]) for k, g in groups.items()} != counts:
            raise ValueError("incomplete measurements for " + name)
        if suffix == "_powers" and report["domain"] != flags[-1]:
            raise ValueError("wrong coefficient domain")
        if suffix == "_ranges" and (report["count"] != int(flags[-1]) or
                                    report["folded_only"] != ("--folded-only" in flags)):
            raise ValueError("wrong range length or comparison")
        entry = runs[name] = {"sha256": compare.sha(raw), "seed": report["seed"],
                              "rounds": report["rounds"], "warmup": report["warmup"], "groups": {}}
        for key, group in groups.items():
            dest = entry["groups"][key] = {}
            for field in ("input", "programs", "coordinates"):
                if field in group:
                    dest[field] = group[field]
            if "pilot" in group:
                best = min(group["pilot"], key=lambda p: p["median"])
                dest["pilot"] = {"candidates": len(group["pilot"]),
                                 "ahead": best["ahead"], "unroll": best["unroll"]}
            if "isolation" in group:
                metric = group["isolation"]["fault_counter"]
                dest[metric] = {impl: sum(s["memory"][impl][0] for row in group["records"]
                                         for s in row["samples"]) for impl in group["programs"]}
            dest["records"] = [{"name": r["name"], "items": r["items"],
                                "warmup": len(r["warmup"]), "summary": r["summary"]}
                               for r in group["records"]]
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--run", type=Path, help="write raw data into a new directory")
    mode.add_argument("--summarize", type=Path, help="verify existing raw reports")
    parser.add_argument("--input", action="append", metavar="NAME=PATH")
    parser.add_argument("--seed", type=int, help="override the individual driver seeds")
    parser.add_argument("--output", type=Path, required=True, help="new summary file")
    args = parser.parse_args()
    if args.output.exists():
        parser.error("choose a new summary file")
    if args.run:
        if not args.input:
            parser.error("provide --input NAME=PATH for at least one 1 GiB input")
        labels = set()
        if args.run.exists():
            parser.error("choose a new directory for raw data")
        for value in args.input:
            label, _, path = value.partition("=")
            if not label or label in labels or not Path(path).is_file():
                parser.error("provide distinct labels and existing files as NAME=PATH")
            if Path(path).stat().st_size not in (compare.GIB, compare.GIB + 16384):
                parser.error("expected a 1 GiB array, optionally with a 16 KiB header")
            labels.add(label)
        run(args.run, [x for value in args.input for x in ("--input", value)], args.seed)
    elif args.input or args.seed is not None:
        parser.error("--input and --seed apply only to --run")
    data = summarize(args.run or args.summarize)
    with args.output.open("x") as out:
        json.dump(data, out, indent=2)
        out.write("\n")


if __name__ == "__main__":
    main()
