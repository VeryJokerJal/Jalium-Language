#!/usr/bin/env python3
"""Compare matching development or release runs from tools/compare_dynamic.py.

With no arguments, recompute the recorded comparisons. For --stdin use
compare_dynamic.py --raw, compare_calls.py (--check calls) or measure_cli.py
(--check cli). Only compare the same protocol, workload, mode and inputs.
Use compare_calls.py --paired with --check paired --stdin for a live control
built from the same compiler sources. Use --paired --wrapping for the
--check wrapping control with unsigned wraparound. --check loops accepts --raw output from
compare_affine.py and verifies the group starting at 4,194,304 rounds.
--check streams scores compare_edits.py --raw or compare_bytes.py --checked --raw.
--check sizes --stdin reads tests/dynamic.py --compare-sizes at 100,000 lines.
"""
import argparse
from functools import lru_cache
import hashlib
import json
import math
from pathlib import Path
import statistics
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
EVIDENCE = Path(__file__).resolve().parents[1] / "docs" / "performance.json"
CONFIG = ("workload", "mode", "target", "source_lines", "words", "seed",
          "sha256", "arithmetic", "isolate")
BUILD = ("build_ms", "compiler_peak_bytes")
RUN = ("launch_ms", "single_us", "ns", "kernel_ns", "runtime_peak_bytes")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_rows(stream):
    rows = [json.loads(line) for line in stream if line.strip()]
    require(rows and all(isinstance(r, dict) for r in rows), "invalid benchmark metadata")
    return rows


def raw_record(rows, variant, metrics=RUN):
    verified = [r for r in rows if "verified_per_variant" in r]
    results = [r for r in rows if r.get("result") == variant]
    require(len(verified) == len(results) == 1 and "raw" in results[0],
            f"need one complete --raw run including {variant}")
    builds = [r for r in rows if r.get("built") == variant]
    samples = results[0]["raw"]
    require(isinstance(samples, list) and all(isinstance(r, dict) for r in samples),
            "invalid raw samples")
    require(builds and samples[:len(builds)] == [
        {k: v for k, v in b.items() if k != "built"} for b in builds
    ], "build samples do not match")
    require(len(samples) > len(builds) and all(all(k in row for k in BUILD) for row in builds)
            and all(all(k in row for k in metrics) for row in samples[len(builds):]),
            "incomplete build or runtime samples")
    require(len({(b["sha256"], b["size"]) for b in builds}) == 1,
            "inconsistent image across repeated builds")
    return {"variant": variant, "config": rows[0], "verified": verified[0],
            "size": builds[0]["size"], "image": builds[0]["sha256"],
            "samples": {k: [v[k] for v in samples if k in v] for k in BUILD + metrics}}


def read_live(stream, variant):
    return raw_record(read_rows(stream), variant)


def validate(record, *, runtime_only=False):
    config, verified, samples = (record[k] for k in ("config", "verified", "samples"))
    require(config["mode"] == "dependent" and config["arithmetic"] == "checked-u32-recovery"
            and config["isolate"] is True, "wrong benchmark protocol")
    words = config["words"]
    require(type(record["size"]) is int and record["size"] > 0
            and type(words) is int and words > 0, "empty image or batch")
    n, m = len(samples.get("build_ms", ())), len(samples["ns"])
    if runtime_only:
        require(not any(k in samples for k in BUILD) and config.get("compiler_host") == "wasm32",
                "expected runtime-only historical build")
    for metric in (RUN if runtime_only else BUILD + RUN):
        values = samples[metric]
        require(values and len(values) == (n if metric in BUILD else m),
                "missing samples for " + metric)
        require(all(positive(v) for v in values),
                "nonpositive or nonfinite " + metric)
    check_digest(record["image"])
    verify_streams(config, verified, m)


def verify_streams(config, verified, m):
    words = config["words"]
    require(all(type(verified[k]) is int for k in ("verified_per_variant", "kernel_verified_per_variant",
                                                  "batch_overflows", "kernel_overflows")),
            "invalid verification counts")
    require(verified["verified_per_variant"] == m * (words + 2)
            and verified["kernel_verified_per_variant"] == m * words,
            "unexpected number of verified results")
    for field in ("batch_overflows", "kernel_overflows"):
        require(0 < verified[field] < m * words, "need successes and overflows in each sample set")
    for digest in (config["compiler_sha256"], config["sha256"],
                   verified["stream_sha256"], verified["kernel_stream_sha256"]):
        check_digest(digest)


def compare(before, after, *, runtime_only=False):
    validate(before, runtime_only=runtime_only)
    validate(after)
    variant = after.get("variant", "jalium")
    require(variant in ("jalium", "jalium-dev") and before.get("variant", "jalium") == variant,
            "mismatched compiler modes")
    for field in CONFIG:
        require(before["config"][field] == after["config"][field], "mismatched " + field)
    require(before["verified"] == after["verified"], "mismatched inputs or outputs")
    a, b = before["samples"], after["samples"]
    if not runtime_only:
        require(len(a["build_ms"]) == len(b["build_ms"]), "mismatched build count")
    times = {k: (statistics.median(a[k]), statistics.median(b[k]))
             for k in ("build_ms", "launch_ms", "single_us", "ns", "kernel_ns") if k in a}
    p95 = sorted(b["build_ms"])[math.ceil(.95 * len(b["build_ms"])) - 1]
    old, new = before["size"], after["size"]
    return {"workload": after["config"]["workload"], "variant": variant,
            "median_before_after": times,
            "speedup": {k: x / y for k, (x, y) in times.items()},
            "compile_p95_ms": p95, "compile_max_ms": max(b["build_ms"]),
            "compile_peak_bytes": max(b["compiler_peak_bytes"]),
            "runtime_peak_bytes": max(b["runtime_peak_bytes"]),
            "bytes_before_after": [old, new], "size_ratio": old / new,
            "reduction_percent": 100 * (old - new) / old}


def positive(value):
    return type(value) in (int, float) and math.isfinite(value) and value > 0


def same_fields(before, after, fields):
    for field in fields:
        require(before[field] == after[field], "mismatched " + field)


def check_digest(value):
    require(isinstance(value, str) and len(value) == 64 and len(bytes.fromhex(value)) == 32,
            "missing digest")


def call_result(before, after, *, wrapping=False):
    """Wall time includes JS framing and checking each separate invocation."""
    for record in (before, after):
        require(record["target"] == "wasm32" and record["release"] is False,
                "need development Wasm calls")
        mode = "wrapping" if wrapping else "checked"
        require(record.get("arithmetic", "checked") == mode, "wrong call arithmetic")
        count = record["calls"]
        require(type(count) is int and type(record["overflows"]) is int
                and count == record["verified"] == record["call_ns"]["n"]
                == record["clock_ns"]["n"] and 0 < count <= 1_000_000
                and (record["overflows"] == 0 if wrapping else 0 < record["overflows"] < count)
                and record["warm_verified"] >= 512, "incomplete call verification")
        require(positive(record["wall_ns"]) and type(record["bytes"]) is int and record["bytes"] > 0,
                "empty call measurements")
        for key in ("compiler_sha256", "image_sha256", "source_sha256", "warm_sha256", "stream_sha256"):
            check_digest(record[key])
        for series in (record["call_ns"], record["clock_ns"]):
            times = [series[k] for k in ("min", "median", "p95", "p99", "max")]
            require(all(math.isfinite(v) and v >= 0 for v in times) and times == sorted(times)
                    and times[0] <= series["mean"] <= times[-1], "invalid call statistics")
        if record["raw"]:
            require(len(record["raw_ns"]) == count and all(type(v) is int and v >= 0 for v in record["raw_ns"])
                    and statistics.median(record["raw_ns"]) == record["call_ns"]["median"]
                    and sum(record["raw_ns"]) / count == record["call_ns"]["mean"],
                    "inconsistent individual call readings")
    same_fields(before, after, ("workload", "node", "v8", "lines", "source_lines", "calls", "seed",
                                "overflows", "warm_verified", "source_sha256", "warm_sha256", "stream_sha256"))
    old, new = before["bytes"], after["bytes"]
    return {"workload": after["workload"], "variant": "wasm32-dev",
            "calls": after["verified"], "overflows": after["overflows"],
            "mean_wall_ns_before_after": [before["wall_ns"], after["wall_ns"]],
            "speedup": {"wall_ns": before["wall_ns"] / after["wall_ns"]},
            "bytes_before_after": [old, new], "size_ratio": old / new,
            "reduction_percent": 100 * (old - new) / old}


def cli_result(record):
    times = record["samples_ms"]
    require(times and len(times) == record["n"] and all(positive(v) for v in times),
            "invalid CLI timings")
    require(record["files"] == 22 and record["lines"] == 100022
            and type(record["size"]) is int and record["size"] > 0
            and type(record["release"]) is bool and record["input"] in ("manifest", "directory"),
            "wrong CLI workload")
    for field in ("compiler_sha256", "cli_sha256", "source_sha256", "sha256"):
        check_digest(record[field])
    success = sum(t < 100 for t in times)
    p95 = sorted(times)[math.ceil(.95 * len(times)) - 1]
    require(success == record["under_100ms"] and max(times) == record["max"]
            and p95 == record["p95"] and statistics.median(times) == record["median"],
            "inconsistent CLI timing summary")
    row = {k: record[k] for k in ("workload", "target", "release", "input", "n",
                                  "under_100ms", "median", "p95", "max")}
    row["checks"] = {"build_under_100_ms": success == len(times)}
    return row


@lru_cache(maxsize=8)
def call_digests(kind, lines, calls, warm, seed, wrapping):
    from compare_calls import call_stream
    require(type(lines) is int and 2000 <= lines <= 1_000_000 and type(seed) is int
            and type(warm) is int and 512 <= warm <= 1_000_512, "invalid call generator settings")
    source, preflight, inputs, failures = call_stream(kind, lines, calls, warm-512, seed, wrapping)
    return {"source_lines": source.count(b"\n"), "overflows": failures,
            "source_sha256": hashlib.sha256(source).hexdigest(),
            "warm_sha256": hashlib.sha256(preflight).hexdigest(),
            "stream_sha256": hashlib.sha256(inputs).hexdigest()}


def paired_results(rows, max_bytes=None, *, wrapping=False):
    """Isolate today's development image optimization, without using old binaries."""
    workloads = {"project", "objects", "proposals", "reels"}
    require(rows, "no compiler pairs")
    selection = rows[0]["selection"]
    require(selection == "all" or selection in workloads, "invalid workload selection")
    expected = workloads if selection == "all" else {selection}
    seen = set()
    results = []
    for pair in rows:
        name = pair["workload"]
        require(name in expected and name not in seen and pair["selection"] == selection,
                "duplicate or unexpected workload")
        seen.add(name)
        require(pair["order"] in (["ordinary", "compact"], ["compact", "ordinary"]),
                "invalid compiler order")
        before, after = pair["ordinary"], pair["compact"]
        require(before["workload"] == name and before["compiler_sha256"] != after["compiler_sha256"],
                "need distinct control and current compilers for the named workload")
        for mode in ("ordinary", "compact"):
            same_fields(rows[0][mode], pair[mode],
                        ("compiler_sha256", "node", "v8", "seed", "lines", "calls", "warm_verified"))
        result = call_result(before, after, wrapping=wrapping)
        expected_calls = call_digests(name, after["lines"], after["calls"], after["warm_verified"],
                                      after["seed"], wrapping)
        same_fields(after, expected_calls, expected_calls.keys())
        result["seed"] = after["seed"]
        result["arithmetic"] = "wrapping" if wrapping else "checked"
        result["baseline"] = "same-source-without-development-image"
        result["checks"] = {
            "calls_100x": result["speedup"]["wall_ns"] >= 100,
            "module_at_most_one_percent": 100 * after["bytes"] <= before["bytes"],
        }
        if max_bytes is not None:
            result["checks"][f"image_within_{max_bytes}_bytes"] = after["bytes"] <= max_bytes
        results.append(result)
    require(seen == expected, "incomplete compiler pairs")
    return results


def stored_pairs(saved, max_bytes=None, *, wrapping=False):
    section = "wrapping_source" if wrapping else "same_source"
    primary = saved[section]
    repeat = saved["other_inputs"][section]
    results = []
    for rows in (primary, repeat):
        require(len(rows) == 4 and all(p["selection"] == "all" and
                p["compact"]["compiler_sha256"] == saved["current"]["wasm_sha256"] and
                p["compact"]["calls"] == 16384 and p["compact"]["lines"] == 100000
                for p in rows), "incomplete stored compiler comparison")
        results.extend(paired_results(rows, max_bytes, wrapping=wrapping))
    original = {p["workload"]: p for p in primary}
    for pair in repeat:
        other = original[pair["workload"]]
        for mode in ("ordinary", "compact"):
            same_fields(pair[mode], other[mode], ("node", "v8", "compiler_sha256", "source_sha256",
                                                  "image_sha256", "bytes", "calls", "warm_verified"))
            require(pair[mode]["seed"] != other[mode]["seed"] and
                    pair[mode]["stream_sha256"] != other[mode]["stream_sha256"],
                    "expected different random input for confirmation")
    return results


def cli_suite(saved):
    """Keep the longer release test separate from the standard 924 builds."""
    rows = saved["cli"]["runs"]
    stress = saved["cli"]["stress"]
    require(len(rows) == 12 and stress["workload"] == "reels" and stress["release"] is True
            and stress["input"] == "manifest" and stress["n"] == 250,
            "incomplete CLI suite")
    for row in rows:
        same_fields(row, stress, ("compiler_sha256", "cli_sha256", "target"))
        require(row["compiler_sha256"] == saved["current"]["native_sha256"]
                and row["n"] == (31 if row["input"] == "directory" else 100),
                "inconsistent CLI compiler or run count")
        if row["workload"] == "reels" and row["release"]:
            same_fields(row, stress, ("source_sha256", "sha256", "size"))
    return [*rows, stress]


def check_extra(saved, args):
    calls = args.check == "calls"
    if args.stdin:
        rows = read_rows(sys.stdin)
    elif calls:
        rows = [v["after"] for v in saved["calls"].values()]
    else:
        rows = cli_suite(saved)
    require(rows, "no measurements")
    seen = set()
    ok = True
    for record in rows:
        name = record["workload"]
        require(name in saved["calls"], "no matching workload for " + name)
        reference = saved["calls"][name]["before"]
        if calls:
            result = call_result(reference, record)
            result["checks"] = {"calls_100x": result["speedup"]["wall_ns"] >= 100,
                                "smaller_image": record["bytes"] < reference["bytes"]}
            size = record["bytes"]
            key = name
        else:
            result = cli_result(record)
            same_fields(reference, record, ("source_sha256",))
            size = record["size"]
            key = name, record["release"], record["input"]
            if not args.stdin and record is saved["cli"]["stress"]:
                key = "stress"
                result["stress"] = True
        require(key not in seen, "duplicate measurement")
        seen.add(key)
        if args.max_bytes is not None:
            result["checks"][f"image_within_{args.max_bytes}_bytes"] = size <= args.max_bytes
        ok &= all(result["checks"].values())
        print(json.dumps(result, allow_nan=False))
    if not args.stdin:
        names = {"reels", "objects", "proposals", "project"}
        expected = names if calls else {(w, r, t) for w in names for r, t in
                                         ((False, "manifest"), (True, "manifest"), (False, "directory"))}
        if not calls:
            expected.add("stress")
        require(seen == expected, "incomplete recorded workload set")
    if not ok:
        sys.exit(1)


CPP = ("cpp-table", "cpp-planes", "cpp-carry", "cpp-feedback")


def statistics_for(values):
    ordered = sorted(values)
    return {"n": len(values), "min": ordered[0], "median": statistics.median(ordered),
            "p95": ordered[math.ceil(.95 * len(values)) - 1], "max": ordered[-1]}


def loop_result(record, limit=None):
    """Rebuild the input stream and score matched single requests from the raw clock readings."""
    from compare_affine import WORKLOADS, requests, sources

    name = record["workload"]
    require(name in WORKLOADS, "unknown native loop")
    source, cpp = sources(name)
    require(hashlib.sha256(source).hexdigest() == record["source_sha256"], "different Jalium loop source")
    for key in ("compiler_sha256", "control_wasm_sha256"):
        check_digest(record[key])
    products = record["products"]
    keys = {"ordinary", "jalium", *cpp}
    require(set(products) == set(record["peak_bytes"]) == keys, "incomplete native loop comparison")
    for key, product in products.items():
        check_digest(product["sha256"])
        require(type(product["size"]) is int and product["size"] > 0
                and positive(record["peak_bytes"][key]), "missing size or RSS")
        if key in cpp:
            require(hashlib.sha256(cpp[key]).hexdigest() == product["source_sha256"],
                    "different C++ loop source")
    optimized = products["jalium"]
    require(products["ordinary"]["sha256"] != optimized["sha256"], "identical loop executables")
    require(all(positive(optimized[key]) for key in BUILD), "missing compilation measurements")
    samples = record["samples_per_size"]
    groups = record["results"]
    counts = [row["min_rounds"] for row in groups]
    require(type(samples) is int and samples > 0 and type(record["seed"]) is int
            and all(type(n) is int and 0 <= n <= 2**31 for n in counts)
            and len(set(counts)) == len(counts) and 4194304 in counts
            and record["verified_per_variant"] == samples*len(counts), "incomplete native loop groups")
    for row in groups:
        raw = row["raw_ns"]
        require(set(raw) == keys and all(isinstance(v, list) and len(v) == samples and
                all(type(t) is int and t > 0 for t in v) for v in raw.values()), "invalid loop timings")
        series = {k: statistics_for(v) for k, v in raw.items()}
        median = series["jalium"]["median"]
        ratios = sorted(a/b for a, b in zip(raw["ordinary"], raw["jalium"]))
        best = min(cpp, key=lambda k: series[k]["median"])
        require(row["time_ns"] == series and row["max_rounds"] == max(0, 2*row["min_rounds"]-1)
                and row["speedup"] == series["ordinary"]["median"]/median
                and row["paired_p05"] == ratios[math.ceil(.05*samples)-1]
                and row["paired_100x"] == sum(x >= 100 for x in ratios)
                and row["best_cpp"] == best and row["cpp_over_jalium"] == series[best]["median"]/median,
                "inconsistent loop statistics")
    _, overflows, digest, _ = requests(counts, samples, record["seed"], name)
    require(record["stream_sha256"] == digest and all(
        row["overflows"] == overflows[row["min_rounds"]] for row in groups), "loop inputs or outputs differ")
    selected = groups[counts.index(4194304)]
    checks = {"median_100x": selected["speedup"] >= 100, "paired_p05_100x": selected["paired_p05"] >= 100,
              "build_under_100_ms": optimized["build_ms"] < 100,
              "compiler_within_32_mib": optimized["compiler_peak_bytes"] <= 32*1024**2}
    if limit is not None:
        checks[f"image_within_{limit}_bytes"] = optimized["size"] <= limit
    return {"workload": name, "target": record["target"], "samples": samples,
            **{k: selected[k] for k in ("min_rounds", "max_rounds", "speedup", "paired_p05",
                                        "paired_100x", "best_cpp", "cpp_over_jalium")},
            "image_bytes": optimized["size"], "checks": checks}


def check_loops(rows, args):
    names = [row["workload"] for row in rows]
    require(names and len(set(names)) == len(names), "duplicate or empty loop comparison")
    require(args.stdin or set(names) == {"affine", "checked"}, "missing loop workload")
    for row in rows:
        same_fields(rows[0], row, ("compiler_sha256", "target", "seed", "cxx", "flags", "cpp_version"))
    scores = [loop_result(row, args.max_bytes) for row in rows]
    for score in scores:
        print(json.dumps(score, allow_nan=False))
    if not all(all(score["checks"].values()) for score in scores):
        sys.exit(1)


def live_cpp(stream):
    rows = read_rows(stream)
    variants = ("jalium", *CPP)
    require(sorted(r["result"] for r in rows if "result" in r) == sorted(variants),
            "need Jalium and all four C++ results")
    group = {}
    for variant in variants:
        raw = raw_record(rows, variant)
        validate(raw)
        group[variant] = {"image": raw["image"], "size": raw["size"], "samples": raw["samples"],
                          **{k: statistics_for(v) for k, v in raw["samples"].items()}}
    return {"config": rows[0], "verified": raw["verified"], "variants": group}


def native_optimized(config):
    target = config["target"]
    require(target in ("linux-arm64", "linux-x64", "macos-arm64", "macos-x64"),
            "unknown native comparison target")
    flag = "-mcpu=native" if target.endswith("arm64") else "-march=native"
    return isinstance(config["flags"], list) and "-O3" in config["flags"] and flag in config["flags"]


def cpp_result(group, limit=None):
    """Select the best C++ executable independently for each cost. Ties are not wins."""
    config, verified, data = (group[k] for k in ("config", "verified", "variants"))
    require(set(data) == {"jalium", *CPP}, "incomplete C++ comparison")
    require(config["mode"] == "dependent" and config["isolate"] is True
            and config["arithmetic"] == "checked-u32-recovery"
            and config["source_lines"] == 100022 and type(config["words"]) is int
            and 0 < config["words"] <= 65536
            and native_optimized(config),
            "wrong C++ benchmark protocol")
    baseline = data["jalium"]
    n, m = baseline["build_ms"]["n"], baseline["ns"]["n"]
    require(all(type(v) is int and v > 0 for v in (n, m)), "invalid sample count")
    verify_streams(config, verified, m)
    for record in data.values():
        check_digest(record["image"])
        require(type(record["size"]) is int and record["size"] > 0, "invalid size")
        for k in BUILD + RUN:
            series = record[k]
            samples = record["samples"][k]
            require(isinstance(samples, list) and len(samples) == (n if k in BUILD else m)
                    and all(positive(value) for value in samples) and statistics_for(samples) == series,
                    "raw C++ comparison does not match summary for " + k)
            values = [series[f] for f in ("min", "median", "p95", "max")]
            require(series["n"] == (n if k in BUILD else m) and values == sorted(values)
                    and all(positive(v) for v in values), "inconsistent summary for " + k)
    scores = {}
    for k in BUILD + RUN + ("size",):
        stat = "max" if k == "compiler_peak_bytes" else "median"

        def value(name):
            raw = data[name][k]
            return raw if k == "size" else raw[stat]

        best = min(value(name) for name in CPP)
        current = value("jalium")
        winners = [name for name in CPP if value(name) == best]
        scores[k] = {"jalium": current, "cpp": best, "cpp_over_jalium": best / current,
                     "best_cpp": winners}
        if k in ("launch_ms", "single_us", "ns", "kernel_ns"):
            # Every runtime round uses the same request(s) in a randomized
            # variant order. Keep pairs intact, including tied medians.
            matched = {}
            for name in winners:
                times = zip(baseline["samples"][k], data[name]["samples"][k])
                deltas = [y-x for x, y in times]
                matched[name] = dict(faster=sum(v > 0 for v in deltas), tied=deltas.count(0),
                                     slower=sum(v < 0 for v in deltas),
                                     median_cpp_minus_jalium=statistics.median(deltas))
            scores[k]["paired"] = matched
    checks = {"build_under_100_ms": baseline["build_ms"]["max"] < 100,
              "compiler_within_32_mib": baseline["compiler_peak_bytes"]["max"] <= 32 * 1024**2}
    if limit is not None:
        checks[f"image_within_{limit}_bytes"] = baseline["size"] <= limit
    checks.update({k: v["jalium"] < v["cpp"] for k, v in scores.items()})
    return {"workload": config["workload"], "target": config["target"], "words": config["words"],
            "builds": n, "batches": m, "scores": scores, "checks": checks,
            "failed": [k for k, passed in checks.items() if not passed]}


def check_cpp(saved, args):
    if args.stdin:
        groups = [live_cpp(sys.stdin)]
    else:
        groups = list(saved["comparisons"].values())
        expected = {(w, n) for w in ("reels", "proposals") for n in (4096, 65536)}
        require(len(groups) == len(expected) and
                {(r["config"]["workload"], r["config"]["words"]) for r in groups} == expected,
                "incomplete recorded C++ workload set")
    failed = False
    for group in groups:
        result = cpp_result(group, args.max_bytes)
        print(json.dumps(result, allow_nan=False))
        failed |= bool(result["failed"])
    if failed:
        sys.exit(1)


def stream_layout(config):
    if config["workload"] == "stream-edits":
        return "ns", ("jalium", "jalium-direct", "cpp", "cpp-table")
    require(config["workload"] == "sum-bytes" and config["checked"] is True,
            "need checked byte sums or object edits")
    paired = ("cpp-pair", "cpp-dual") if config["target"] in ("macos-arm64", "linux-arm64") else ()
    return "gib_per_s", ("jalium", "cpp", "cpp-simd", *paired)


def live_stream(stream):
    rows = read_rows(stream)
    metric, variants = stream_layout(rows[0])
    keys = ("start", "bytes", "runtime_peak_bytes", "load_ms", "batch_us", metric)
    require(sorted(r["result"] for r in rows if "result" in r) == sorted(variants),
            "incomplete stream comparison")
    group = {}
    for variant in variants:
        raw = raw_record(rows, variant, keys)
        samples = raw["samples"]
        group[variant] = {"image": raw["image"], "size": raw["size"], "samples": samples,
                          **{k: statistics_for(v) for k, v in samples.items() if k not in ("start", "bytes")}}
    return {"config": rows[0], "verified": raw["verified"], "variants": group}


def stream_result(group, limit=None):
    """Compare fresh, independently checked input buffers, pairing identical byte ranges."""
    from compare_bytes import byte_jal
    from compare_edits import jal_source

    config, verified, data = (group[k] for k in ("config", "verified", "variants"))
    metric, variants = stream_layout(config)
    size, trials = config["bytes"], verified["inputs"]
    require(set(data) == set(variants) and type(size) is int and 0 < size <= 2**26-8
            and native_optimized(config),
            "wrong stream comparison protocol")
    check_digest(config["compiler_sha256"])
    edits = metric == "ns"
    mode = config["mode"] if edits else "checked"
    if edits:
        require(mode in ("mixed", "valid"), "unknown edit protocol")
    source = jal_source(size, mode == "mixed", False) if edits else byte_jal(size, True)
    require(hashlib.sha256(source).hexdigest() == config["source_sha256"], "wrong stream source")
    m, n = len(trials), len(data["jalium"]["samples"]["build_ms"])
    require(type(verified["verified_per_variant"]) is int and m == verified["verified_per_variant"]
            and m > 0 and n > 0, "missing stream samples")
    for start, seed, reply, digest in trials:
        require(type(start) is int and 0 <= start < min(size, 64)
                and all(type(x) is int and 0 <= x < 2**32 for x in (seed, reply)),
                "invalid stream request")
        check_digest(digest)
    counts = [size-r[0] for r in trials]
    if edits:
        errors = verified["rejected"]
        require(verified["attempts"] == sum(counts) and type(errors) is int
                and 0 <= errors <= sum(counts) and (mode == "mixed" or errors == 0),
                "inconsistent edit counters")
    for record in data.values():
        check_digest(record["image"])
        require(type(record["size"]) is int and record["size"] > 0, "invalid size")
        samples = record["samples"]
        require(samples["start"] == [r[0] for r in trials] and samples["bytes"] == counts,
                "different stream ranges")
        for k in BUILD + ("runtime_peak_bytes", "load_ms", "batch_us", metric):
            values = samples[k]
            require(len(values) == (n if k in BUILD else m) and all(positive(v) for v in values)
                    and statistics_for(values) == record[k], "inconsistent stream samples for " + k)
        for count, us, value in zip(counts, samples["batch_us"], samples[metric]):
            expected = us*1000/count if edits else count*1e6/(us*2**30)
            require(math.isclose(expected, value, rel_tol=1e-12), "inconsistent stream throughput")
    baseline = data["jalium"]
    best = (min if edits else max)(v[metric]["median"] for k, v in data.items() if k.startswith("cpp"))
    winners = [k for k, v in data.items() if k.startswith("cpp") and v[metric]["median"] == best]
    value = baseline[metric]["median"]
    checks = {"build_under_100_ms": baseline["build_ms"]["max"] < 100,
              "compiler_within_32_mib": baseline["compiler_peak_bytes"]["max"] <= 32 * 1024**2,
              "faster_than_cpp": value < best if edits else value > best}
    if limit is not None:
        checks[f"image_within_{limit}_bytes"] = baseline["size"] <= limit
    return {"workload": config["workload"], "mode": mode, "bytes": size, "metric": metric,
            "batches": m, "builds": n, "jalium": value, "cpp": best, "best_cpp": winners,
            "speedup": best/value if edits else value/best, "checks": checks}


def replay_stream(group):
    """Rebuild every fresh buffer and answer, outside benchmark timing."""
    import random
    from compare_edits import reference

    config, verified = group["config"], group["verified"]
    edits = config["workload"] == "stream-edits"
    rng = random.Random(config["seed"])
    # Each build and each batch shuffles all variants before drawing input.
    # Only the length of that list affects subsequent random values.
    keys = list(group["variants"])
    for _ in group["variants"]["jalium"]["samples"]["build_ms"]:
        rng.shuffle(keys)
    size = config["bytes"]
    failures = 0
    for trial in verified["inputs"]:
        rng.shuffle(keys)
        block = rng.randbytes(size)
        start, seed = rng.randrange(min(size, 64)), rng.getrandbits(32)
        if edits:
            answer, rejected = reference(block, start, seed, config["mode"] == "mixed")
            failures += rejected
        else:
            total = sum(memoryview(block)[start:])
            if total >= 2**32:
                block = block.translate(bytes([i % 64 for i in range(256)]))
                total = sum(memoryview(block)[start:])
            seed %= 2**32 - total
            answer = seed + total
        require(trial == [start, seed, answer, hashlib.sha256(block).hexdigest()],
                "different input stream or reference answer")
    if edits:
        require(failures == verified["rejected"], "different rejected edit count")


def check_streams(saved, args):
    groups = [live_stream(sys.stdin)] if args.stdin else saved["independent_input"]
    results = [stream_result(group, args.max_bytes) for group in groups]
    if not args.stdin:
        expected = {("mixed", 1), ("valid", 1), ("checked", 1), ("checked", 8), ("checked", 32)}
        require(len(results) == len(expected) and {(r["mode"], r["bytes"]) for r in results}
                == {(mode, mib*1024**2) for mode, mib in expected}
                and all(r["batches"] == 51 and r["builds"] == (5 if r["mode"] == "checked" else 7)
                        for r in results), "incomplete recorded stream set")
        require(all(group["config"]["compiler_sha256"] == saved["current"]["native_sha256"]
                    for group in groups), "different stream compiler")
    if args.replay_inputs:
        for group, result in zip(groups, results):
            replay_stream(group)
            result["replayed_inputs"] = result["batches"]
    for result in results:
        print(json.dumps(result, allow_nan=False))
    if not all(all(r["checks"].values()) for r in results):
        sys.exit(1)


def image_sizes(rows, saved=None, limit=None):
    """Count actual bytes of both complete outputs, never text sections or unpacked scripts."""
    from compare_dynamic import checked_limits, delta_table, message, prepare, stages
    from measure import PROJECTS, TAGS

    targets = set(TAGS) - {"check"}
    expected = {(w, d) for w in PROJECTS for d in (True, False)}
    require(len(rows) == len(expected) and {(r["workload"], r["dependent"]) for r in rows} == expected,
            "incomplete dynamic image matrix")
    if saved:
        pairs = {v["workload"]: v for v in saved["same_source"]}
        native = {v["workload"]: v for v in saved["request_profiles"]}
    for row in rows:
        work, dep = row["workload"], row["dependent"]
        require(row["mode"] == "dev" and row["words"] == 6445 and set(row["images"]) == targets
                and type(dep) is bool, "wrong image protocol")
        for key in ("native_sha256", "compiler_sha256", "control_sha256"):
            check_digest(row[key])
            require(row[key] == rows[0][key], "different compilers in size matrix")
        require(row["compiler_sha256"] != row["control_sha256"], "need distinct compilers")
        src, _ = prepare(work, 100000, dependent=dep, gated=True, recover=True)
        require(hashlib.sha256(src).hexdigest() == row["sha256"] and src.count(b"\n") == row["source_lines"],
                "different image source")
        steps = list(stages(work, 100000))
        table = delta_table(steps, checked=True)
        limits = checked_limits(steps, table)
        cases = [message([v], table, dep, False, limits) for v in (0x0DFFDEA7, 0xffffffff, 7)]
        for index, key in enumerate(("control_input", "control_reply")):
            require(row[key] == b"".join(c[index] for c in cases).hex(), "invalid control probe")
        if saved:
            require(row["native_sha256"] == saved["current"]["native_sha256"] and
                    row["compiler_sha256"] == saved["current"]["wasm_sha256"] and
                    row["control_sha256"] == pairs[work]["ordinary"]["compiler_sha256"],
                    "different measured compiler")
        for target, image in row["images"].items():
            for record in (image, image["ordinary"]):
                check_digest(record["sha256"])
                require(type(record["bytes"]) is int and record["bytes"] > 0, "invalid complete image size")
            if saved and dep:
                same_fields(row, native[work], ("sha256", "stream_sha256", "seed", "overflows"))
                same_fields(image, native[work]["images"][target], ("bytes", "sha256"))
                if target == "wasm32":
                    for item, label in ((image, "compact"), (image["ordinary"], "ordinary")):
                        ref = pairs[work][label]
                        require(ref["bytes"] == item["bytes"] and ref["image_sha256"] == item["sha256"],
                                "different Wasm size or image")
    results = []
    for target in sorted(targets):
        items = [r["images"][target] for r in rows]
        old = [item["ordinary"]["bytes"] for item in items]
        new = [item["bytes"] for item in items]
        ratios = [a/b for a, b in zip(old, new)]
        checks = {"all_smaller": min(ratios) > 1, "at_most_one_percent": min(ratios) >= 100}
        if limit is not None:
            checks[f"image_within_{limit}_bytes"] = max(new) <= limit
        results.append(dict(target=target, programs=len(items), before=old, after=new,
                            min_ratio=min(ratios), max_ratio=max(ratios),
                            at_most_one_percent=sum(r >= 100 for r in ratios), checks=checks))
    return results


def worker_results(saved, rows, limit=None):
    """Verify the same 100,000-line program in native builds and workers."""
    from measure import TAGS, project_source

    targets = set(TAGS) - {"check"}
    modes = {("Node", None): targets, ("WebKit", "visible"): targets,
             ("WebKit", "hidden"): {"wasm32"}}
    expected = {(host, state, t) for (host, state), ts in modes.items() for t in ts}
    require(len(rows) == len(expected) and
            {(r["host"], r.get("visibility"), r["target"]) for r in rows} == expected,
            "incomplete worker matrix")
    native = {r["target"]: r for r in saved["compile_matrix"]["reference"] if r["work"] == "proposals"}
    current = saved["current"]
    check_digest(current["wasm_sha256"])
    source, _ = project_source(100000, report=True, proposals=True)
    digest = hashlib.sha256(source).hexdigest()
    summaries = []
    for (host, state), outputs in modes.items():
        groups = [r for r in rows if (r["host"], r.get("visibility")) == (host, state)]
        for row in groups:
            ref = native[row["target"]]
            check_digest(row["image_sha256"])
            require(row["source_sha256"] == ref["hash"] == digest and row["source"] == len(source)
                    and row["compiler_sha256"] == current["wasm_sha256"]
                    and ref["compiler"] == current["native_sha256"], "different worker input or compiler")
            require(row["image_sha256"] == ref["image"] and row["bytes"] == ref["full"]["output_bytes"]
                    and row["nativeMatches"] == 201, "different worker reference or output")
        summary = {"host": host, "visibility": state, "groups": len(outputs)}
        checks = {}
        for phase, threshold in (("full", 100), ("local", 10), ("public", 100)):
            times = []
            for row in groups:
                v = row[phase]
                samples = v["samples"]
                # WebKit rounds its clock. A short edit can legitimately take zero ticks.
                require(v["limit"] == threshold and v["trials"] == len(samples) == 100
                        and all(type(t) in (int, float) and math.isfinite(t) and t >= 0 for t in samples),
                        "invalid worker timing or sample count")
                ordered = sorted(samples)
                require(v["accepted"] == sum(t < threshold for t in samples)
                        and all(abs(v[k] - t) <= 0.000501 for k, t in
                                (("first", samples[0]), ("p95", ordered[94]), ("max", ordered[-1]))),
                        "inconsistent worker summary")
                if phase != "full":
                    require(0 <= v["minReuse"] <= native[row["target"]][phase]["functions"]
                            and 0 <= v["patches"] <= 100, "invalid worker reuse counts")
                times.extend(samples)
            summary[phase] = {"accepted": sum(t < threshold for t in times),
                              "trials": len(times), "max_ms": max(times)}
            checks[phase] = max(times) < threshold
        if limit is not None:
            checks[f"image_within_{limit}_bytes"] = max(r["bytes"] for r in groups) <= limit
        summaries.append(dict(summary, checks=checks))
    return summaries


def matrix_result(rows, limit=None):
    """Check the complete 4 x 8 development matrix. The timing harness
    counts unrounded samples before it prints millisecond summaries."""
    from measure import PROJECTS, TAGS, project_source

    expected = {(name, target) for name in PROJECTS for target in TAGS if target != "check"}
    require(len(rows) == len(expected) and {(r["work"], r["target"]) for r in rows} == expected,
            "need all four workloads and eight targets exactly once")
    sources = {}
    for work in PROJECTS:
        source, _ = project_source(100000, report=True, objects=work == "objects",
                                   proposals=work == "proposals", reels=work == "reels")
        sources[work] = (hashlib.sha256(source).hexdigest(), len(source))
    for r in rows:
        for key in ("compiler", "image"):
            check_digest(r[key])
        require(r["compiler"] == rows[0]["compiler"], "different compilers within matrix")
        full = r["full"]
        require(full["lines"] == 100000 and full["runs"] == 100 and
                (r["hash"], full["source_bytes"]) == sources[r["work"]], "different matrix input")
    summary = {"compiler_sha256": rows[0]["compiler"], "groups": len(rows)}
    checks = {"measures_passed": all(r["exit"] == 0 for r in rows)}
    peak, idle, opened, size = 0, 0, 0, 0
    for phase, threshold in (("full", 100), ("local", 10), ("public", 100)):
        records = [r[phase] for r in rows]
        for v in records:
            require(v["trials"] == 100 and v["under_limit_ms"] == threshold and
                    type(v["accepted"]) is int and 0 <= v["accepted"] <= v["trials"],
                    "invalid matrix samples or time limit")
            times = [v[key] for key in ("median_ms", "p95_ms", "max_ms")]
            require(all(positive(t) for t in times) and times == sorted(times),
                    "inconsistent matrix timings")
            require(positive(v["peak_bytes"]) and positive(v["output_bytes"]), "missing RSS or size")
            peak = max(peak, v["peak_bytes"])
            size = max(size, v["output_bytes"])
            if phase != "full":
                require(positive(v["idle_bytes"]) and positive(v["session_open_ms"]) and
                        v["distinct_images"] == v["trials"]+1, "missing edit measurements")
                opened = max(opened, v["session_open_ms"])
                idle = max(idle, v["idle_bytes"])
        summary[phase] = {"accepted": sum(v["accepted"] for v in records),
                          "trials": sum(v["trials"] for v in records),
                          "max_ms": max(v["max_ms"] for v in records),
                          "peak_bytes": max(v["peak_bytes"] for v in records)}
        checks[phase] = all(v["accepted"] == v["trials"] and v["max_ms"] <= threshold for v in records)
    # Session opening has no accepted count. A printed 100.000 is
    # ambiguous, so the offline check requires a strictly smaller value.
    checks.update(open_under_100_ms=opened < 100, peak_within_32_mib=peak <= 32*1024**2,
                  idle_within_8_mib=idle <= 8*1024**2)
    if limit is not None:
        checks[f"image_within_{limit}_bytes"] = size <= limit
    return dict(summary, peak_bytes=peak, idle_bytes=idle, max_open_ms=opened,
                max_image_bytes=size, checks=checks)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stdin", action="store_true", help="read a fresh JSON-lines run from stdin")
    parser.add_argument("--development", action="store_true",
                        help="score development executables against the four runtime baselines")
    parser.add_argument("--check", choices=("batch", "kernel", "single", "calls", "paired", "wrapping", "cli", "cpp", "streams", "loops", "matrix", "workers", "sizes"),
                        help="native: 100x median speedup, all builds <100 ms, peak <=32 MiB and smaller "
                             "executable. calls: 100x mean speedup and smaller Wasm module. "
                             "paired / wrapping: checked or wrapping same-source pass control, 100x mean speedup and <=1% of module size. "
                             "loops: 100x at the medians and fifth percentile of paired speedups. "
                             "streams: beat all C++ variants on fresh object edits or checked sums. "
                             "sizes: compare all eight complete outputs on four workloads and both input modes. "
                             "workers: full and edit limits in Node, visible and hidden WebKit. "
                             "matrix: full, local, public and RSS limits on all 32 development groups. "
                             "cli: every end-to-end build below 100 ms. cpp: strictly beat the best of "
                             "four optimized C++ programs on every metric")
    parser.add_argument("--max-bytes", type=int,
                        help="also enforce this absolute file size in --check mode")
    parser.add_argument("--replay-inputs", action="store_true",
                        help="regenerate all original payloads, digests and answers for --check streams")
    args = parser.parse_args()
    if args.replay_inputs and args.check != "streams":
        parser.error("--replay-inputs requires --check streams")
    if args.development and args.check in ("calls", "paired", "wrapping", "cli", "cpp", "streams", "loops", "matrix", "workers", "sizes"):
        parser.error("--development selects a paired native executable measurement")
    if args.max_bytes is not None and (not args.check or args.max_bytes < 1):
        parser.error("--max-bytes requires --check and a positive number")
    # Live self-contained checks need no archived baseline.
    standalone = args.stdin and args.check in ("matrix", "loops", "paired", "wrapping", "streams", "cpp", "sizes")
    if not standalone and not EVIDENCE.is_file():
        parser.error(f"missing local baseline {EVIDENCE}. See benchmarks/README.md.")
    if args.check == "matrix":
        rows = read_rows(sys.stdin) if args.stdin else json.loads(
            EVIDENCE.read_text(encoding="utf-8"))["compile_matrix"]["reference"]
        result = matrix_result(rows, args.max_bytes)
        print(json.dumps(result, allow_nan=False))
        if not all(result["checks"].values()):
            sys.exit(1)
        return
    if args.check == "loops":
        rows = read_rows(sys.stdin) if args.stdin else json.loads(
            EVIDENCE.read_text(encoding="utf-8"))["loops"]
        return check_loops(rows, args)
    if args.check in ("paired", "wrapping"):
        wrapping = args.check == "wrapping"
        if args.stdin:
            results = paired_results(read_rows(sys.stdin), args.max_bytes, wrapping=wrapping)
        else:
            saved = json.loads(EVIDENCE.read_text(encoding="utf-8"))
            results = stored_pairs(saved, args.max_bytes, wrapping=wrapping)
        for result in results:
            print(json.dumps(result, allow_nan=False))
        if not all(all(result["checks"].values()) for result in results):
            sys.exit(1)
        return
    saved = None if standalone else json.loads(EVIDENCE.read_text(encoding="utf-8"))
    if args.check in ("workers", "sizes"):
        if args.check == "workers":
            rows = read_rows(sys.stdin) if args.stdin else saved["workers"]
            results = worker_results(saved, rows, args.max_bytes)
        else:
            rows = read_rows(sys.stdin) if args.stdin else saved["image_sizes"]
            results = image_sizes(rows, None if args.stdin else saved, args.max_bytes)
        for result in results:
            print(json.dumps(result, allow_nan=False))
        if not all(all(result["checks"].values()) for result in results):
            sys.exit(1)
        return
    if args.check == "streams":
        return check_streams(saved, args)
    if args.check == "cpp":
        return check_cpp(saved, args)
    if args.check in ("calls", "cli"):
        return check_extra(saved, args)
    group = saved["development" if args.development else "paired"]
    if args.stdin:
        variant = "jalium-dev" if args.development else "jalium"
        current = read_live(sys.stdin, variant)
        key = current["config"]["workload"]
        require(key in group, "no paired baseline for " + key)
        pairs = [(group[key]["before"], current)]
    else:
        pairs = [(v["before"], v["after"]) for v in group.values()]
    require(pairs, "no measurements")
    failed = False
    for before, after in pairs:
        result = compare(before, after, runtime_only=args.development)
        if args.check:
            metric = {"batch": "ns", "kernel": "kernel_ns", "single": "single_us"}[args.check]
            checks = {args.check + "_100x": result["speedup"][metric] >= 100,
                      "build_under_100_ms": result["compile_max_ms"] < 100,
                      "compiler_within_32_mib": result["compile_peak_bytes"] <= 32 * 1024**2,
                      "smaller_image": after["size"] < before["size"]}
            if args.max_bytes is not None:
                checks["image_within_" + str(args.max_bytes) + "_bytes"] = after["size"] <= args.max_bytes
            failed |= not all(checks.values())
            result["checks"] = checks
        print(json.dumps(result, allow_nan=False))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    try:
        main()
    except (KeyError, OSError, TypeError, ValueError, OverflowError) as error:
        sys.exit(f"Cannot compare runs ({error})")
