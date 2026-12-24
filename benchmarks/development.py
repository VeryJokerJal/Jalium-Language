#!/usr/bin/env python3
"""Rebuild and replay the paired development benchmarks without timing them.

With no arguments, read the checked-in archive. To produce a new archive,
pass the raw JSONL runs from tools/compare_dynamic.py --previous --raw,
one per host, size and dependency mode, and --save <path>. Comparison
programs are always regenerated from local source, never from the archive.
"""
import argparse
import gzip
import hashlib
import json
import math
from pathlib import Path
import random
import subprocess
import sys
import zlib

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT / "tools"))
import compare_dynamic as bench
import measure
from score_dynamic import check_digest, positive, raw_record, read_rows, require, verify_streams

HOSTS = ("macos-arm64", "linux-arm64", "linux-x64")
MODES = ("dynamic", "dependent")
SIZES = (10000, 30000)
REVISION = "793ef29e05b045b1f6e34c1bd68f4d52ae43a981"
# The same compiler before the measurement archives were removed from Git.
LEGACY_REVISION = "bb9bb94b10fc7b4ad74cdfda07ef4539cc0e8ed4"
PREVIOUS = {
    "macos-arm64": "3c3a5a4b84bed565f9c8dac1949fbeab5679260d11ff9fdb1e5e3634c433e7a9",
    "linux-arm64": "5861519e7f0ce3c9c69dacddfd1b2cf4931225a76bae5066adf25fe4db65d4f4",
    "linux-x64": "f0be849e5c9f3cdf9ffb0430d363ec0542a9fc9e1b4a8c86867c693e9d3bd143",
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def replay(steps, config, batches):
    """Recreate both independent random streams and the checked replies."""
    dependent = config["mode"] == "dependent"
    table = bench.delta_table(steps, checked=True)
    limits = bench.checked_limits(steps, table)
    result = {}
    for prefix, mask in (("", 0), ("kernel_", 0x200000)):
        rng = random.Random(config["seed"] ^ mask)
        h = hashlib.sha256()
        count = [0]
        for _ in range(batches):
            if not prefix:
                for _ in range(2):
                    for block in bench.message([rng.getrandbits(32)], table, dependent, limits=limits):
                        h.update(block)
            words = [rng.getrandbits(32) for _ in range(config["words"])]
            for block in bench.message(words, table, dependent, limits=limits, counts=count):
                h.update(block)
        result[prefix+"stream_sha256"] = h.hexdigest()
        result[prefix+"verified_per_variant"] = batches * (config["words"] + (0 if prefix else 2))
        result[(prefix or "batch_")+"overflows"] = count[0]
    return result, table, limits


def image(compiler, target, mode, source, record):
    tag = (b"R" if mode == "jalium" else b"") + measure.TAGS[target]
    data = subprocess.check_output([compiler], input=tag + source)
    require((digest(data), len(data)) == (record["image"], record["size"]), "product mismatch")


def check_run(rows, *, current=False, previous=None):
    require(isinstance(rows, list) and rows and all(isinstance(row, dict) for row in rows),
            "empty or invalid development samples")
    cfg = rows[0]
    host, size, mode = cfg["target"], cfg["lines"], cfg["mode"]
    require(host in HOSTS and size in SIZES and mode in MODES, "unexpected development case")
    require(cfg["workload"] == "reels" and cfg["words"] == 256 and cfg["isolate"] is True
            and cfg["arithmetic"] == "checked-u32-recovery", "unexpected workload or protocol")
    builds, batches = cfg["builds"], cfg["batches"]
    require((builds, batches, cfg["seed"]) == (5, 35, 20261224), "unexpected sample plan")
    require(cfg["flags"] == bench.cpp_options(host)
            and all(isinstance(cfg[k], str) and cfg[k].strip() for k in ("cxx", "cxx_version")),
            "C++ toolchain")
    require(positive(cfg["table_generation_ms"]), "invalid table generation time")
    require(cfg["previous_compiler_sha256"] != cfg["compiler_sha256"], "identical compilers")
    require(cfg["previous_compiler_sha256"] == PREVIOUS[host], "wrong previous compiler")
    if current:
        require(digest((ROOT / "bin/hosts" / host / "jalc").read_bytes()) == cfg["compiler_sha256"],
                "current compiler hash")
    if previous:
        require(digest((previous / host / "jalc").read_bytes()) == PREVIOUS[host], "previous compiler hash")
        # Rebuild a foreign target using the verified local compiler.
        native = bench.target()
        require(native in PREVIOUS, "unsupported host for previous compiler rebuild")
        prev = previous / native / "jalc"
        require(digest(prev.read_bytes()) == PREVIOUS[native], "previous local compiler hash")
    dependent = mode == "dependent"
    src, _ = bench.prepare("reels", size, dependent, gated=True, recover=True)
    require(cfg["sha256"] == digest(src) and cfg["source_lines"] == src.count(b"\n"), "source identity")
    steps = list(bench.stages("reels", size))
    verified, table, limits = replay(steps, cfg, batches)
    verify_streams(cfg, verified, batches)
    names = list(bench.RECOVER)
    if dependent:
        names.append("cpp-feedback")
    programs = bench.recover_sources(names, steps, table, limits, dependent, True)
    names.extend(("jalium-previous", "jalium-dev-previous"))
    require(cfg["source_sha256"] == {k: digest(programs.get(k, src)) for k in names}, "variant sources")
    order = random.Random(cfg["seed"] ^ 0x100000)
    sequence = []
    keys = list(names)
    for _ in range(builds):
        order.shuffle(keys)
        sequence.extend(keys)
    require(len(rows) == len(sequence) + len(names) + 2
            and [r.get("built") for r in rows[1:1+len(sequence)]] == sequence
            and rows[1+len(sequence)] == verified
            and [r.get("result") for r in rows[-len(names):]] == names, "order, inputs or outputs")
    summary = {}
    method = "wait4-bytes" if host.startswith("macos-") else "gnu-time-kib"
    for name, row in zip(names, rows[-len(names):]):
        record = raw_record(rows, name)
        check_digest(record["image"])
        require(type(record["size"]) is int and record["size"] > 0, "image size")
        raw = row["raw"]
        require(len(raw) == builds+batches, "sample count")
        require(all(r["rss_method"] == method for r in raw), "unexpected memory counter")
        for k, values in record["samples"].items():
            expected_count = builds if k in ("build_ms", "compiler_peak_bytes") else batches
            require(len(values) == expected_count and all(positive(v) for v in values), "invalid " + k)
        for sample in raw[:builds]:
            # Wall-clock phases are consecutive. CPU time overlaps them.
            parts = [sample[name] for name in ("spawn_ms", "feed_ms", "finish_ms", "delivery_ms")]
            require(all(type(v) in (int, float) and math.isfinite(v) and v >= 0
                        for v in parts + [sample["cpu_ms"]])
                    and math.isclose(sum(parts), sample["build_ms"], rel_tol=1e-12), "build timing split")
        for sample in raw[builds:]:
            for prefix in ("", "kernel_"):
                elapsed = sample[prefix+"ns"] * cfg["words"]
                us = sample["kernel_us" if prefix else "batch_us"]
                require(positive(us) and math.isclose(elapsed, us * 1000, rel_tol=1e-12), "batch units")
        stats = bench.report(raw)
        for metric in ("single_us", "kernel_ns", "kernel_us"):
            stats[metric] = bench.distribution([s[metric] for s in raw[builds:]])
        require(row == dict(stats, result=name, raw=raw), "summary mismatch for " + name)
        if name.startswith("jalium"):
            if name.endswith("-previous") and previous:
                image(prev, host, name.removesuffix("-previous"), src, record)
            elif current and not name.endswith("-previous"):
                image(ROOT / "bin/jalc", host, name, src, record)
        summary[name] = dict(size=record["size"], sha256=record["image"],
                             **{k: stats[k]["median"] for k in ("build_ms", "batch_us", "kernel_us")},
                             build_max_ms=stats["build_ms"]["max"],
                             compiler_peak=stats["compiler_peak_bytes"]["max"],
                             runtime_peak=stats["runtime_peak_bytes"]["max"])
    return (host, size, mode), summary


def check(runs, **options):
    required = {(host, size, mode) for host in HOSTS for size in SIZES for mode in MODES}
    result = []
    compilers = {}
    for rows in runs:
        key, summary = check_run(rows, **options)
        require(key in required, "duplicate case")
        required.remove(key)
        host, size, mode = key
        ids = tuple(rows[0][f] for f in ("compiler_sha256", "previous_compiler_sha256", "cxx", "cxx_version"))
        require(compilers.setdefault(host, ids) == ids, "compiler changed between measurements")
        result.append(dict(target=host, lines=size, mode=mode, results=summary))
    require(not required, "incomplete development matrix")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runs", nargs="*", type=Path)
    parser.add_argument("--archive", type=Path, default=HERE/"development.json.gz")
    parser.add_argument("--save", type=Path)
    parser.add_argument("--current", action="store_true", help="match compiler hashes and rebuild both modes")
    parser.add_argument("--previous", type=Path, help="match earlier compiler hashes against a bin/hosts directory")
    opts = parser.parse_args()
    if opts.runs:
        runs = []
        for path in opts.runs:
            with path.open() as stream:
                runs.append(read_rows(stream))
    else:
        if not opts.archive.is_file():
            parser.error(f"missing local archive {opts.archive}. Pass --archive or provide run files.")
        with gzip.open(opts.archive, "rt") as stream:
            data = json.load(stream)
        require(data["previous_revision"] in (REVISION, LEGACY_REVISION) and data["schema"] == 1, "wrong baseline")
        runs = data["runs"]
    result = check(runs, current=opts.current, previous=opts.previous)
    if opts.save:
        data = dict(schema=1, previous_revision=REVISION, runs=runs)
        with opts.save.open("xb") as stream:
            stream.write(gzip.compress(json.dumps(data, allow_nan=False, separators=(",", ":")).encode(), mtime=0))
    for record in result:
        print(json.dumps(record, allow_nan=False))


if __name__ == "__main__":
    try:
        main()
    except (KeyError, TypeError, ValueError, OSError, IndexError, EOFError, zlib.error,
            subprocess.CalledProcessError) as err:
        sys.exit(f"Development check failed: {err}")
