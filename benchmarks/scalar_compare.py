#!/usr/bin/env python3
"""Paired replay of native_scale's 256-byte stream on Linux or macOS ARM64.

The headline numbers stay in native_scale.py. Its meter, generator and
oracle are reused here. Add an earlier compiler and a C++ implementation
which can perform the whole transformation at compile time. Never pass
the oracle or the test permutation to either compiler.
"""
import argparse
import json
import math
import os
from pathlib import Path
import platform
import random
import select
import statistics
import subprocess
import sys
import tempfile
from contextlib import ExitStack

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
import native_scale as scale

BASE_FLAGS = ["-std=c++20", "-O3", "-flto", "-mcpu=native", "-fno-rtti", "-fno-exceptions",
              "-fno-stack-protector", "-fno-asynchronous-unwind-tables"]
FLAGS = {
    "linux-arm64": BASE_FLAGS + ["-fconstexpr-ops-limit=100000000", "-nostdlib", "-static",
                                 "-no-pie", "-s", "-Wl,--build-id=none,-z,max-page-size=4096,-z,noseparate-code"],
    "macos-arm64": BASE_FLAGS + ["-fconstexpr-steps=100000000", "-Wl,-dead_strip"],
}
TAGS = {"linux-arm64": b"Ra", "macos-arm64": b"Rm"}
REFERENCE = {
    "linux-arm64": "aac0e8d77642c72507bc701652ef51bd91a0fb2f6098ea6d6ab491f5d7d8472f",
    "macos-arm64": "c3a344bf2397d139dc8ba137bdc4015b33fcbdc24729cdfc26b51555f3f25854",
}


digest = scale.digest


def exchange(p, data, size):
    if os.write(p.stdin.fileno(), data) != len(data):
        raise RuntimeError("short test input")
    result = b""
    while len(result) < size:
        if not select.select([p.stdout], [], [], 5)[0]:
            raise RuntimeError("program waited for more input")
        part = os.read(p.stdout.fileno(), size-len(result))
        if not part:
            raise RuntimeError("premature EOF")
        result += part
    return result


def trial_order(names, index):
    # Rotate and reverse to avoid always measuring one executable first.
    order = list(names)
    shift = index % len(order)
    if index // len(order) % 2:
        order.reverse()
    return order[shift:] + order[:shift]


def persistent(meter, paths, original, table, trials):
    """Require interactive replies, then time both 256-byte cases on open pipes."""
    samples = {"original": [], "random": []}
    with ExitStack() as stack:
        processes = {}
        for name, path in paths.items():
            p = stack.enter_context(subprocess.Popen(
                [path], stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0))
            stack.callback(p.kill)
            processes[name] = p
            for b in original:
                if exchange(p, bytes([b]), len(table[b])) != table[b]:
                    raise RuntimeError("interactive reply mismatch")
        # Keep the Python interpreter, select() and input generation
        # out of the timed loop. Send identical bytes to every product
        # in rotating order. Only one request can be outstanding.
        fds = [fd for p in processes.values() for fd in (p.stdin.fileno(), p.stdout.fileno())]
        names = list(paths)
        batches = bytearray()
        orders = []
        for i in range(trials+1):
            order = trial_order(names, i)
            cases = [("original", original), ("random", inputs(62000+i, 256))]
            # Reverse which set goes first as well as rotating products.
            for kind, data in (reversed(cases) if i % 2 else cases):
                expected = b"".join(table[b] for b in data)
                orders.append((kind, order))
                for name in order:
                    batches.append(names.index(name))
                    batches.extend(len(expected).to_bytes(2, "little"))
                    batches.extend(data)
                    batches.extend(expected)
        timings = subprocess.check_output([meter, *map(str, fds)], pass_fds=fds,
                                          input=batches, timeout=30+trials)
        times = list(map(int, timings.splitlines()))
        if len(times) != len(orders)*len(names):
            raise RuntimeError("incomplete resident timings")
        # Skip both warm-up sets, keeping every measured round.
        for i, (kind, order) in enumerate(orders[2:], 2):
            offset = i*len(names)
            samples[kind].append(dict(zip(order, times[offset:offset+len(names)])))
        for p in processes.values():
            p.stdin.close()
            if p.wait(timeout=5) or p.stdout.read():
                raise RuntimeError("unexpected data after EOF")
    return {kind: dict(samples_ns=rows, median_ns={
        k: statistics.median(s[k] for s in rows) for k in paths
    }) for kind, rows in samples.items()}


def inputs(seed, size):
    if seed is None:
        return bytes(random.Random(7919).sample(range(256), 256))
    return random.Random(seed).randbytes(size)


def cases(trials, streams):
    # Each process receives its own complete input with real EOF.
    # The first process for each workload is an untimed warm-up.
    yield "original", 256, [None]*(trials+1)
    yield "random", 256, list(range(62000, 62001+trials))
    yield "long", 8192, list(range(74000, 74001+streams))


def compare(n, folder, args):
    target = args.target
    src = scale.generate("Jalium", n)
    compilers = {"current": ROOT/"bin/jalc"}
    if args.previous:
        if digest(args.previous.read_bytes()) != REFERENCE[target]:
            raise ValueError("expected the reported baseline compiler")
        compilers["original"] = args.previous.resolve()
    products = {}
    paths = {}

    def record(name, path):
        paths[name] = path
        image = path.read_bytes()
        products[name] = dict(size=len(image), sha256=digest(image))

    for name, compiler in compilers.items():
        dest = folder/name
        dest.write_bytes(subprocess.check_output([compiler], input=TAGS[target]+src))
        dest.chmod(0o755)
        record(name, dest)
    cpp = HERE/"scalar_table.cpp"
    dest = folder/"table"
    subprocess.run([args.cxx, *FLAGS[target], f"-DLINES={n}", cpp, "-o", dest], check=True)
    record("table", dest)

    # Make the same permutation as the chart and two fresh input sets.
    table = scale.oracle(n, range(256)).splitlines(keepends=True)
    if len(table) != 256:
        raise RuntimeError("invalid oracle")
    original = inputs(None, 256)
    if b"".join(table[b] for b in original) != scale.oracle(n, original):
        raise RuntimeError("inconsistent scalar replay")
    for path in paths.values():
        if subprocess.check_output([path], input=b"", timeout=5):
            raise RuntimeError("unexpected response to empty stream")
    resident = persistent(folder/"pipe", paths, original, table, args.rounds)
    # Independent startup control. Never subtract it from timed samples.
    dest = folder/"empty"
    dest.write_bytes(subprocess.check_output([compilers["current"]], input=TAGS[target]+b"main = 0;"))
    dest.chmod(0o755)
    record("empty", dest)
    trials = {}
    for kind, size, seeds in cases(args.rounds, args.long_rounds):
        names = [k for k in paths if k != "empty" or kind == "original"]
        samples = []
        for i, seed in enumerate(seeds):
            data = inputs(seed, size)
            expected = b"".join(table[b] for b in data)
            order = trial_order(names, i)
            times = {}
            for name in order:
                control = name == "empty"
                row, actual = scale.measure([str(paths[name])], b"" if control else data)
                if actual != (b"" if control else expected):
                    raise RuntimeError(f"{kind} mismatch in {name} at {i}")
                if target == "macos-arm64":
                    # The unchanged chart meter scales Linux KiB by 1024.
                    # Darwin already reports ru_maxrss in bytes.
                    row[1] //= 1024
                times[name] = row
            if i:
                samples.append(dict(seed=seed, input_sha256=digest(data),
                                    output_sha256=digest(expected), order=order, measurements=times))
        trials[kind] = dict(count=size, samples=samples,
                            median_ms={k: statistics.median(s["measurements"][k][0] for s in samples)
                                       for k in names})
    return dict(lines=n, source_sha256=digest(src), source_bytes=len(src),
                cxx_source_sha256=digest(cpp.read_bytes()), cpp_flags=FLAGS[target],
                cxx=subprocess.check_output([args.cxx, "--version"], text=True).splitlines()[0],
                compiler={k: digest(p.read_bytes()) for k, p in compilers.items()},
                host=platform.platform(), target=target,
                pipe_clock="monotonic_raw" if target == "macos-arm64" else "monotonic",
                meter_sha256=digest((HERE/"native_scale_meter.c").read_bytes()),
                pipe_sha256=digest((HERE/"scalar_pipe.c").read_bytes()),
                products=products, interactive=256, trials=trials, resident=resident)


def require(p, message):
    if not p:
        raise ValueError(message)


def validate(result, args, chart=None, previous_chart=None):
    n = result["lines"]
    src = scale.generate("Jalium", n)
    target, host = result["target"], result["host"]
    require((target == "linux-arm64" and host.startswith("Linux-") and "aarch64" in host) or
            (target == "macos-arm64" and host.startswith("macOS-") and "arm64" in host), "host")
    require(result["pipe_clock"] == ("monotonic_raw" if target == "macos-arm64" else "monotonic"),
            "pipe clock")
    if target != "linux-arm64":
        require(chart is None and previous_chart is None, "the README charts contain Linux ELF files")
    require((len(src), digest(src)) == (result["source_bytes"], result["source_sha256"]), "source")
    require(digest((HERE/"native_scale_meter.c").read_bytes()) == result["meter_sha256"], "meter")
    require(digest((HERE/"scalar_pipe.c").read_bytes()) == result["pipe_sha256"], "resident meter")
    require(digest((HERE/"scalar_table.cpp").read_bytes()) == result["cxx_source_sha256"]
            and result["cpp_flags"] == FLAGS[target], "C++ comparator")
    compilers = result["compiler"]
    have_previous = "original" in compilers
    if have_previous:
        require(compilers["original"] == REFERENCE[target], "baseline")
    names = (["current", "original"] if have_previous else ["current"]) + ["table"]
    products = result["products"]
    if args.current:
        path = ROOT/"bin/hosts"/target/"jalc"
        require(digest(path.read_bytes()) == compilers["current"], target+" compiler")
        for name, program in [("current", src), ("empty", b"main = 0;")]:
            rebuilt = subprocess.check_output([ROOT/"bin/jalc"], input=TAGS[target]+program)
            require(products[name] == dict(size=len(rebuilt), sha256=digest(rebuilt)), "rebuilt "+name)
    require(set(compilers) == ({"current", "original"} if have_previous else {"current"}), "compilers")
    for sha in compilers.values():
        require(len(sha) == 64 and len(bytes.fromhex(sha)) == 32, "compiler metadata")
    require(set(products) == set(names+["empty"]) and result["interactive"] == 256, "products")
    for f in products.values():
        require(f["size"] > 0 and len(bytes.fromhex(f["sha256"])) == 32, "product metadata")
    table = scale.oracle(n, range(256)).splitlines(keepends=True)
    for name, row in (("current", chart), ("original", previous_chart)):
        if row is None:
            continue
        require(name in products, "no matching compiler for "+name)
        file = products[name]
        require(file["size"] == row["binary_bytes"] and file["sha256"] == row["binary_sha256"] and
                row["source_sha256"] == digest(src) and row["source_bytes"] == len(src) and
                row["command"] == scale.COMMANDS["Jalium"] and
                row["input_hex"] == inputs(None, 256).hex() and
                row["output_sha256"] == digest(scale.oracle(n, inputs(None, 256))), name+" chart")
    require(set(result["trials"]) == {"original", "random", "long"}, "workloads")
    for kind, size, seeds in cases(args.rounds, args.long_rounds):
        coll = result["trials"][kind]
        samples = coll["samples"]
        require(coll["count"] == size and len(samples) == len(seeds)-1, "sample count")
        keys = names+(["empty"] if kind == "original" else [])
        for i, sample in enumerate(samples, 1):
            data = inputs(seeds[i], size)
            expected = b"".join(table[b] for b in data)
            require(sample["seed"] == seeds[i] and sample["input_sha256"] == digest(data)
                    and sample["output_sha256"] == digest(expected), f"{kind} replay {i}")
            times = sample["measurements"]
            require(sample["order"] == trial_order(keys, i) and set(times) == set(keys), "order")
            for ms, peak in times.values():
                require(type(ms) in (int, float) and math.isfinite(ms) and ms > 0 and type(peak) is int and peak >= 0, "meter")
        require(coll["median_ms"] == {
            k: statistics.median(s["measurements"][k][0] for s in samples) for k in keys
        }, "median")
    require(set(result["resident"]) == {"original", "random"}, "resident input sets")
    for data in result["resident"].values():
        batches = data["samples_ns"]
        require(len(batches) == args.rounds and all(set(t) == set(names) and
                all(type(v) is int and v > 0 for v in t.values()) for t in batches), "resident batches")
        require(all(list(t) == trial_order(names, i) for i, t in enumerate(batches, 1)), "pipe order")
        require(data["median_ns"] == {
            k: statistics.median(s[k] for s in batches) for k in names
        }, "resident median")


def summary(record):
    """Recompute all paired figures from individual observations, including ties."""
    rows = {}
    for name, data in record["trials"].items():
        rows["process_"+name] = [
            {k: t[0] for k, t in row["measurements"].items()} for row in data["samples"]]
    for name, data in record["resident"].items():
        rows["pipe_"+name] = data["samples_ns"]
    result = {}
    for name, samples in rows.items():
        count = len(samples)
        pipe = name.startswith("pipe_")
        scale_by = 1000 if pipe else 1
        entry = dict(unit="us" if pipe else "ms", count=count)
        current = statistics.median(s["current"] for s in samples)
        for impl in samples[0]:
            values = sorted(s[impl] for s in samples)
            median = statistics.median(values)
            stats = dict(median=median/scale_by, p95=values[math.ceil(0.95*count)-1]/scale_by)
            if impl not in ("empty", "current"):
                paired = sorted(s[impl]/s["current"] for s in samples)
                stats.update(ratio_to_current=median/current,
                             paired_p05=paired[math.ceil(0.05*count)-1],
                             paired_100x=sum(r >= 100 for r in paired),
                             current_faster=sum(s["current"] < s[impl] for s in samples),
                             ties=sum(s["current"] == s[impl] for s in samples))
            entry[impl] = stats
        result[name] = entry
    return dict(lines=record["lines"], target=record["target"], cases=result)


def display(record, args, first):
    """Format only after validating the completed measurements."""
    if args.table:
        report = summary(record)
        if first:
            print(f"{record['target']} · 256 inputs per batch · median")
            print("                  |    process (ms)      |  open pipe (us)")
            print("       LOC  input |   Jalium   C++ table |  Jalium  C++ table  trials")
        for name, label in (("original", "fixed"), ("random", "fresh")):
            proc = report["cases"]["process_" + name]
            pipe = report["cases"]["pipe_" + name]
            print(f"{record['lines']:10,}  {label} | {proc['current']['median']:8.4f} "
                  f"{proc['table']['median']:11.4f} | {pipe['current']['median']:7.3f} "
                  f"{pipe['table']['median']:10.3f}  {proc['count']:6}", flush=True)
    elif args.summary:
        print(json.dumps(summary(record), allow_nan=False), flush=True)
    elif args.check:
        print("ok", record["lines"], "inputs, answers, trial order and medians")
    else:
        print(json.dumps(record, allow_nan=False, separators=(",", ":")), flush=True)


def chart_rows(path, lines):
    if path is None:
        return {}
    chart = {}
    for row in map(json.loads, path.read_text().splitlines()):
        if row["language"] == "Jalium":
            require(row["lines"] not in chart, "duplicate chart record")
            chart[row["lines"]] = row
    require(all(n in chart for n in lines), "missing chart record")
    return chart


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--previous", type=Path)
    parser.add_argument("--rounds", type=int, default=101)
    parser.add_argument("--long-rounds", type=int, default=9)
    parser.add_argument("--cxx", help="defaults to g++ on Linux and clang++ on macOS")
    parser.add_argument("--lines", type=int, choices=(100000, 1000000),
                        nargs="+", default=(100000, 1000000))
    parser.add_argument("--check", type=Path, help="recompute inputs, outputs and sample statistics")
    view = parser.add_mutually_exclusive_group()
    view.add_argument("--summary", action="store_true", help="print checked p50, p95, ratios and win counts as JSONL")
    view.add_argument("--table", action="store_true", help="show 256-input process and open-pipe medians")
    parser.add_argument("--chart", type=Path, help="also match the published 256-input binaries")
    parser.add_argument("--previous-chart", type=Path, help="match the original 256-input binaries")
    parser.add_argument("--current", action="store_true", help="check local cross-compiler hashes and rebuild the two Jalium programs")
    args = parser.parse_args()
    if min(args.rounds, args.long_rounds) < 1:
        parser.error("expected positive trial counts")
    if args.check:
        if args.previous:
            parser.error("--previous is for a live replay only")
        records = [json.loads(s) for s in args.check.read_text().splitlines()]
        require([r["lines"] for r in records] == list(args.lines), "line counts")
        chart = chart_rows(args.chart, args.lines)
        baseline = chart_rows(args.previous_chart, args.lines)
        if len({(r["target"], r["compiler"]["current"]) for r in records}) != 1:
            raise ValueError("mixed compiler versions")
        for record in records:
            validate(record, args, chart.get(record["lines"]), baseline.get(record["lines"]))
        for i, record in enumerate(records):
            display(record, args, i == 0)
        return
    if args.chart or args.previous_chart or args.current:
        parser.error("--chart, --previous-chart and --current require --check")
    host = platform.system(), platform.machine()
    if host == ("Linux", "aarch64"):
        args.target, cc = "linux-arm64", "gcc"
        args.cxx = args.cxx or "g++"
    elif host == ("Darwin", "arm64"):
        args.target, cc = "macos-arm64", "clang"
        args.cxx = args.cxx or "clang++"
    else:
        parser.error("live measurement requires Linux or macOS on ARM64")
    with tempfile.TemporaryDirectory() as tmp:
        dest = Path(tmp)
        scale.METER = dest/"meter"
        subprocess.run([cc, "-O2", HERE/"native_scale_meter.c", "-o", scale.METER], check=True)
        subprocess.run([cc, "-O2", HERE/"scalar_pipe.c", "-o", dest/"pipe"], check=True)
        for i, n in enumerate(args.lines):
            result = compare(n, dest, args)
            validate(result, args)
            display(result, args, i == 0)


if __name__ == "__main__":
    main()
