#!/usr/bin/env python3
"""Recompute local benchmark scores. Compilation is opt-in and uses only pipes."""
import argparse
import gzip
import hashlib
import json
import math
from pathlib import Path
import random
from statistics import median
import struct
import subprocess
import sys
import zlib

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path[:0] = [str(HERE), str(ROOT / "tools")]
import compare_wire as wire
from benchlang import dispatch, run as bench, scale
from wire import matrix as project_matrix, resident

MIB = 1 << 20
DEFAULT_REPORT = HERE / "results-native.json.gz"


def read_report(path):
    raw = path.read_bytes()
    if raw.startswith(b"\x1f\x8b"):
        try:
            raw = gzip.decompress(raw)
        except (OSError, EOFError, zlib.error) as exc:
            raise ValueError(f"invalid compressed report ({exc})") from exc
    return json.loads(raw)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def check_values(samples, summary, label):
    require(samples and all(math.isfinite(n) and n > 0 for n in samples), label)
    expected = wire.distribution(samples)
    require(all(summary[k] == v for k, v in expected.items()), label + " summary")
    return expected["median"]


def verify_source(row, seed, records, steps, replay):
    require(row["seed"] == seed, "missing or reused input seed")
    if not replay:
        return
    raw = random.Random(seed).randbytes(records * wire.N)
    require(wire.digest(raw) == row["input_sha256"], "input mismatch")
    output = hashlib.sha256()
    if "pipe_output_sha256" in row:
        pipe = hashlib.sha256()
        for offset in range(0, len(raw), wire.N):
            value, = struct.unpack_from("<I", raw, offset)
            pipe.update(f"{value}\n".encode())
        require(pipe.hexdigest() == row["pipe_output_sha256"], "pipe-only replies")
    data = memoryview(raw)
    answers = set()
    for offset in range(0, len(data), wire.N):
        result = wire.answer(steps, data[offset:offset+wire.N])
        output.update(result)
        answers.add(result)
    require(output.hexdigest() == row["output_sha256"], "oracle mismatch")
    if "unique_answers" in row:
        require(len(answers) == row["unique_answers"], "unique answers")


def check_wire(result, unit, replay, *, linux=False):
    args, rows = result["args"], result["rounds"]
    require(result["source_sha256"] == wire.digest(unit) and result["lines"] == wire.LINES
            and result["input_bytes"] == wire.N, "different wire project")
    require(len(rows) == args["rounds"] and len(rows) >= 3, "wire trials")
    require(result["boundaries"] == dict(zero=True, last_byte=True, maximum=True,
            ramp=True, eof_and_partial_status=[0, 1, 135, 13]), "wire boundary results")
    programs = result["products"]
    controls = {"ordinary", "jalium", "jalium-dev", "cpp-source", "cpp-compact", "cpp-predict", "cpp-planes"}
    if not linux:
        controls.add("saved")
        require(programs["saved"]["sha256"] == wire.SAVED_CONTROL and programs["saved"]["size"] == 3352100
                and result["matches_saved_control"] == (programs["ordinary"]["sha256"] == wire.SAVED_CONTROL),
                "saved image")
    pipe = b"buffer wire[23688]; main [pos = 0]" + unit.split(b"main [pos = 0]", 1)[1].replace(
        b"Stage20.p46(7)?", b"wire[0:le32]")
    require(result["pipe_control"]["source"].encode() == pipe
            and result["pipe_control"]["source_sha256"] == wire.digest(pipe), "transport control")
    require(programs.keys() == controls, "wire controls")
    compact = (HERE / "wire/compact.cpp").read_bytes()
    for variant, source in (("cpp-compact", compact), ("cpp-predict", b"#define PACKED\n" + compact),
                            ("cpp-planes", (HERE / "wire/planes.cpp").read_bytes())):
        require(programs[variant]["source_sha256"] == wire.digest(source), variant + " source")
    require(programs["cpp-source"]["source_sha256"] == wire.ORIGINAL["cpp-source"], "C++ translation")
    total = args["warm"] + args["batch"] * args["blocks"]
    expected = total + args["latency"] + 1
    steps = wire.instructions(unit)
    for i, row in enumerate(rows):
        verify_source(row, result["seed"] + i, total, steps, replay)
        require(row["unique_answers"] > 1 and sorted(row["order"]) == sorted([*programs, "pipe"])
                and row["measurements"].keys() == programs.keys(), "incomplete round")
    for name, p in {**programs, "pipe": result["pipe_control"]}.items():
        trials = [r["pipe_control"] if name == "pipe" else r["measurements"][name] for r in rows]
        latencies = [x["latency"] for x in trials]
        streams = [x["stream"] for x in trials]
        require(p["size"] > 0 and p["verified"] == expected * len(rows), name + " total")
        require(all(v["verified"] == args["latency"]+1 and len(v["round_trip_ns"]) == args["latency"]
                    for v in latencies), name + " round trips")
        require(all(v["verified"] == total and len(v["batch_ns"]) == args["blocks"]
                    for v in streams), name + " records")
        require(p["runtime_peak_bytes"] == max(x["rss_bytes"] for x in latencies + streams), name + " RSS")
        check_values([x["first_ns"] for x in latencies], p["first_ns"], name + " startup")
        check_values([n for x in latencies for n in x["round_trip_ns"]], p["round_trip_ns"], name + " trips")
        rate = check_values([n / args["batch"] for x in streams for n in x["batch_ns"]],
                            p["stream_ns"], name + " stream")
        require(p["records_per_second"] == 1e9 / rate, name + " throughput")
        if name not in ("saved", "ordinary", "pipe"):
            samples = p["builds"]
            require(len(samples) == args["cpp_builds" if name.startswith("cpp-") else "builds"]
                    and p["under_100_ms"] == sum(x["build_ms"] < 100 for x in samples)
                    and (p["size"], p["sha256"]) == (samples[-1]["size"], samples[-1]["sha256"]),
                    name + " sample count or file")
            check_values([x["build_ms"] for x in samples], p["build_ms"], name + " builds")
            require(p["compiler_peak_bytes"] == max(x["compiler_peak_bytes"] for x in samples),
                    name + " compiler RSS")
            if name in ("jalium", "jalium-dev"):
                require(len(samples) == args["builds"] and p["source_sha256"] == wire.digest(unit)
                        and all((x["size"], x["sha256"]) == (p["size"], p["sha256"])
                                for x in samples), name + " deterministic output")
    control = "ordinary" if linux else "saved"
    j, saved = programs["jalium"], programs[control]
    cpp = {k: v for k, v in programs.items() if k.startswith("cpp-")}
    factors = {}
    for key in ("first_ns", "round_trip_ns", "stream_ns"):
        best = min(cpp, key=lambda k: cpp[k][key]["median"])
        actual = j[key]["median"]
        factors[key] = dict(jalium=actual, control_ns=saved[key]["median"], cpp=best,
                            speedup=saved[key]["median"]/actual,
                            cpp_over_jalium=cpp[best][key]["median"]/actual)
    costs = {}
    for field in ("build_ms", "compiler_peak_bytes", "runtime_peak_bytes", "size"):
        def value(item):
            return item[field]["median"] if field == "build_ms" else item[field]
        best = min(cpp, key=lambda k: value(cpp[k]))
        costs[field] = dict(jalium=value(j), cpp=best, best=value(cpp[best]),
                            cpp_over_jalium=value(cpp[best])/value(j))
    for name, p in programs.items():
        if name != "jalium":
            require(result["relative_to"][name] == dict(
                stream_speedup=p["stream_ns"]["median"] / j["stream_ns"]["median"],
                round_trip_speedup=p["round_trip_ns"]["median"] / j["round_trip_ns"]["median"],
                size_reduction_percent=(1 - j["size"]/p["size"]) * 100), name + " ratios")
    return dict(verified=j["verified"], control=control, timings=factors, costs=costs, size=j["size"],
                size_ratio=saved["size"]/j["size"],
                reduction_percent=100*(1-j["size"]/saved["size"]),
                pipe_ns=result["pipe_control"]["stream_ns"]["median"])


def check_matrix(rows, unit, stream, compiler):
    targets = ("macos-arm64", "macos-x64", "linux-x64", "linux-arm64", "windows-x64",
               "windows-arm64", "wasm32", "macos-system")
    require(sorted(r["target"] for r in rows) == sorted(targets), "wire targets")
    times, changes, peaks, idle, sizes = [], [], [], [], {}
    offsets = [at for at, _ in project_matrix.edits(unit, 51)]
    for row in rows:
        tag = row["target"]
        engine = "WebAssembly" if tag in ("wasm32", "macos-system") else "ISA"
        require(row["source_sha256"] == wire.digest(unit) and row["wasm_sha256"] == compiler["wasm"],
                tag + " source or Wasm compiler")
        for mode in ("dev", "release"):
            build = row[mode]
            t = build["samples_ms"]
            require(build["checked_records"] == 4 and build["mode"] == mode and build["size"] > 0
                    and build["linkChecks"] == (5 if mode == "release" else 0) and build["engine"] == engine
                    and build["peak_bytes"] > 0 and len(t) >= 51 and build["all_under_100_ms"] == (max(t) < 100), tag + " build")
            check_values(t, build["ms"], tag + " " + mode)
            if stream["target"] == tag:
                p = stream["products"]["jalium-dev" if mode == "dev" else "jalium"]
                require((build["size"], build["sha256"]) == (p["size"], p["sha256"]), tag + " image")
            times.extend(t)
            peaks.append(build["peak_bytes"])
        sizes[tag] = row["release"]["size"]
        session = row["session"]
        edits = session["edits"]
        t = [e["ms"] for e in edits]
        expected = offsets if len(t) == 51 else [p for p, _ in project_matrix.edits(unit, len(t))]
        require(len(t) >= 51 and session["last"]["engine"] == engine and [e["offset"] for e in edits] == expected
                and len({e["sha256"] for e in edits} | {row["dev"]["sha256"]}) == len(t)+1
                and all(0 <= e["offset"] < len(unit) and 0 <= e["reused"] <= e["functions"] for e in edits)
                and session["all_under_10_ms"] == (max(t) < 10), tag + " changed outputs")
        check_values(t, session["ms"], tag + " edits")
        changes.extend(t)
        peaks.append(session["peak_bytes"])
        idle.append(max(e["idle_bytes"] for e in [session["open"], *edits]))
        require(min(e["idle_bytes"] for e in [session["open"], *edits]) > 0 and session["peak_bytes"] > 0
                and session["open"]["ms"] > 0 and idle[-1] == session["max_idle_bytes"] and session["open"]["size"] == row["dev"]["size"],
                tag + " session")
    return dict(full=wire.distribution(times), edits=wire.distribution(changes),
                opens=wire.distribution([r["session"]["open"]["ms"] for r in rows]),
                peak_bytes=max(peaks), idle_bytes=max(idle), release_bytes=sizes)


def check_spans(sample):
    spans = ("spawn_ms", "feed_ms", "finish_ms")
    require(type(sample["ms"]) in (int, float) and math.isfinite(sample["ms"])
            and all(k in sample and type(sample[k]) in (int, float)
                and math.isfinite(sample[k]) and sample[k] >= 0 for k in (*spans, "cpu_ms"))
            and math.isclose(sum(sample[k] for k in spans), sample["ms"], rel_tol=0, abs_tol=1e-9),
            "import timing split")


def check_first_uses(data, imports, current):
    """Explain, but never discard or substitute, the first concurrent sample."""
    import imports as std_imports

    trial = next(row for row in imports if row["project"] == "project"
                 and row["target"] == "macos-arm64" and not row["release"])
    require(all(data[k] == trial[k] for k in ("target", "compiler_sha256", "image_sha256", "rss_method"))
            and is_digest(data["request_sha256"]), "different launch probe")
    if current:
        src, names, _, _ = std_imports.program("project", 100_000)
        lib = (ROOT / "stdlib/Std.jalpkg").read_bytes()
        request = (b"S%d\n" % len(lib) + lib + project_matrix.TARGETS[trial["target"]]
                   + std_imports.sources(src, names)["explicit"])
        require(wire.digest(request) == data["request_sha256"], "launch request")
    runs = data["trials"]
    modes = ("first", "second", "installed")
    require(len(runs) == 16 and all(row.keys() == set(modes) for row in runs), "launch coverage")
    for row in runs:
        for sample in row.values():
            require(sample["ms"] > 0 and type(sample["peak_bytes"]) is int and sample["peak_bytes"] > 0,
                    "launch samples")
            check_spans(sample)
    result = {}
    for mode in modes:
        summary = {key: median(row[mode][key] for row in runs)
                   for key in ("ms", "spawn_ms", "feed_ms", "finish_ms", "cpu_ms")}
        result[mode] = dict(summary, builds=len(runs),
                            under_100_ms=sum(row[mode]["ms"] < 100 for row in runs),
                            max_ms=max(row[mode]["ms"] for row in runs),
                            peak_bytes=max(row[mode]["peak_bytes"] for row in runs))
    return result


def check_imports(rows, targets, compiler):
    """Every spelling must build the same program in every mode and target."""
    import imports as std_imports

    names = (*std_imports.measure.PROJECTS, "core")
    cases = {name: std_imports.program(name, 100_000) for name in names}
    sources = {name: {key: wire.digest(unit) for key, unit in std_imports.sources(src, mods).items()}
               for name, (src, mods, *_) in cases.items()}
    pending = {(name, target, release) for name in names for target in targets for release in (False, True)}
    times = {k: [] for k in ("explicit", "group", "star")}
    sizes = {}
    peak = 0
    spans = ("spawn_ms", "feed_ms", "finish_ms")
    phases = None
    for row in rows:
        case = (row["project"], row["target"], row["release"])
        label = f"imports {case}"
        require(type(case[2]) is bool and case in pending, label + " duplicate or unexpected case")
        pending.remove(case)
        src, _, data, expected = cases[case[0]]
        require(row["compiler_sha256"] == compiler["native"] and row["stdlib_sha256"] == compiler["stdlib"]
                and row["rss_method"] == "wait4-bytes", label + " measurement")
        require(row["lines"] == src.count(b"\n") and row["source_sha256"] == sources[case[0]]
                and row["input_sha256"] == wire.digest(data) and row["expected"] == expected,
                label + " inputs")
        digest = row["image_sha256"]
        require(len(digest) == 64 and len(bytes.fromhex(digest)) == 32 and row["image_bytes"] > 0
                and row["samples"].keys() == row["median_ms"].keys() == times.keys(), label + " image")
        if case[2]:
            sizes.setdefault(case[0], {})[case[1]] = row["image_bytes"]
        for key, samples in row["samples"].items():
            require(len(samples) == 6 and all(
                s["image_sha256"] == digest and type(s["ms"]) in (int, float)
                and math.isfinite(s["ms"]) and s["ms"] > 0
                and type(s["peak_bytes"]) is int and s["peak_bytes"] > 0 for s in samples),
                label + " " + key + " samples")
            for sample in samples:
                # Older campaigns recorded only the combined interval.
                present = any(k in sample for k in (*spans, "cpu_ms"))
                if phases is None:
                    phases = present
                require(phases == present, label + " inconsistent import timing fields")
                if phases:
                    check_spans(sample)
            values = [s["ms"] for s in samples]
            require(median(values) == row["median_ms"][key], label + " " + key + " median")
            peak = max(peak, max(s["peak_bytes"] for s in samples))
            times[key].extend(values)
    require(not pending, "incomplete import matrix")
    return dict(cases=len(rows), builds=sum(map(len, times.values())), peak_bytes=peak,
                under_100_ms={k: sum(t < 100 for t in values) for k, values in times.items()},
                times={k: wire.distribution(t) for k, t in times.items()}, release_bytes=sizes)


def check_import_sessions(rows, full, compiler, *, minimum=51):
    """Replay both edit streams and tie each opening image to the full matrix."""
    import imports as std_imports

    builds = {(r["project"], r["target"]): r for r in full if not r["release"] and r["project"] != "core"}
    generators = {"local": std_imports.measure.local_edits, "public": std_imports.measure.project_edits}
    pending = {(*key, kind) for key in builds for kind in generators}
    times = {kind: [] for kind in generators}
    expected_cases, openings, reuse = {}, [], []
    peak, idle, count = 0, 0, None
    for row in rows:
        case = row["project"], row["target"], row["kind"]
        label = f"import session {case}"
        require(case in pending, label + " duplicate or unexpected case")
        pending.remove(case)
        name, target, kind = case
        build = builds[name, target]
        session = row["session"]
        edits, start = session["edits"], session["open"]
        if count is None:
            count = len(edits)
        require(minimum <= count == len(edits) <= 5039, label + " edit count")
        require(row["compiler_sha256"] == compiler["native"] and row["stdlib_sha256"] == compiler["stdlib"]
                and row["rss_method"] == build["rss_method"], label + " measurement")
        require(row["lines"] == build["lines"] == 100_000 and row["source_sha256"] == build["source_sha256"]["group"]
                and row["input_sha256"] == build["input_sha256"] and row["image_sha256"] == build["image_sha256"]
                and start["size"] == build["image_bytes"], label + " opening build")

        # All targets use identical source bytes and input. Reconstruct the
        # final text and every expected output once per project and edit kind.
        if (name, kind) not in expected_cases:
            src, names, _, answer = std_imports.program(name, 100_000)
            original = std_imports.sources(src, names)["group"]
            working = bytearray(original)
            outputs = []
            for offset, value, shift in generators[kind](original, count):
                working[offset:offset+len(value)] = value
                outputs.append((offset, str(max(5, (int(answer)+shift) & 0xffffffff))))
            expected_cases[name, kind] = wire.digest(working), outputs
        digest, expected = expected_cases[name, kind]
        require(row["final_sha256"] == digest and row["expected"] == expected[-1][1]
                and [(e["offset"], e["expected"]) for e in edits] == expected,
                label + " edit offsets, result or final source")
        hashes = {e["sha256"] for e in edits} | {row["image_sha256"]}
        require(len(hashes) == count+1 and all(len(h) == 64 and len(bytes.fromhex(h)) == 32 for h in hashes),
                label + " stale or invalid image")
        events = [start, *edits]
        require(start["reused"] == 0 and start["backend"] == 0 and start["functions"] > 0
                and all(e["functions"] == start["functions"] and 0 <= e["reused"] < e["functions"]
                        and e["backend"] in (0, 1) and e["size"] > 0 and e["idle_bytes"] > 0 for e in events),
                label + " function reuse, image or memory")
        require(math.isfinite(start["ms"]) and start["ms"] > 0 and session["peak_bytes"] > 0
                and session["max_idle_bytes"] == max(e["idle_bytes"] for e in events),
                label + " opening or memory")
        t = [e["ms"] for e in edits]
        check_values(t, session["ms"], label + " timings")
        require(session["all_under_10_ms"] == (max(t) < 10), label + " time limit")
        times[kind].extend(t)
        openings.append(start["ms"])
        reuse.extend(e["reused"] for e in edits)
        peak = max(peak, session["peak_bytes"])
        idle = max(idle, session["max_idle_bytes"])
    require(rows and not pending, "incomplete import edit matrix")
    return dict(sessions=len(rows), edits=len(reuse), min_reused=min(reuse), peak_bytes=peak,
                idle_bytes=idle, opens=wire.distribution(openings),
                **{k: wire.distribution(t) for k, t in times.items()})


def check_pool(result, unit, replay, compiler, *, x64=False):
    args = result["args"]
    batch, groups = args["batch"], result["groups"]
    builds, trials = result["builds"], result["trials"]
    expected = {(channel, k, w): [] for channel, build in builds.items()
                for k in build["products"] for w in args["workers"]}
    require(result["source_sha256"] == wire.digest(unit) and result["record_bytes"] == wire.N
            and len(trials) == args["rounds"] and len(trials) >= 3 and 1 in args["workers"]
            and set(builds) == ({"pipe", "resident"} if args["channel"] == "both" else {args["channel"]}),
            "pool configuration")
    for channel, build in builds.items():
        actual = resident.resident_source(unit, batch) if channel == "resident" else unit
        require(build["source_sha256"] == wire.digest(actual) and build["compiler_sha256"] == compiler["native"],
                channel + " source or compiler")
        manual = (HERE/"wire/compact.cpp").read_text()
        cpp = {"cpp-predict": "#define PACKED\n" + manual}
        if x64:
            cpp["cpp-compact"] = manual
        else:
            cpp["cpp-planes"] = (HERE/"wire/planes.cpp").read_text()
        checks = {"ordinary", "jalium"}
        if channel == "resident":
            checks.add("single")
            cpp = {name: resident.cpp_source(source, batch) for name, source in cpp.items()}
            if x64:
                cpp.update(resident.x64_candidates(batch, [16, 32]))
            else:
                for streams in range(1, 5):
                    prefix = f"#define RECORDS {batch}\n#define STREAMS {streams}\n".encode()
                    cpp[f"cpp-batch{streams}"] = prefix + (HERE/"wire/batches.cpp").read_bytes()
        else:
            cpp = {name: source.encode() for name, source in cpp.items()}
        require(checks | cpp.keys() == build["products"].keys(), channel + " programs")
        for name, source in cpp.items():
            require(build["products"][name]["source_sha256"] == wire.digest(source), name + " source")
    steps = wire.instructions(unit)
    for i, trial in enumerate(trials):
        verify_source(trial, result["seed"] + i, batch * (groups+1), steps, replay)
        present = set()
        for sample in trial["samples"]:
            w = sample["workers"]
            key = sample["channel"], sample["name"], w
            ns = sample["times_ns"]
            require(type(w) is int and key in expected and key not in present and len(ns) * w == groups
                    and all(type(t) is int and t > 0 for t in ns)
                    and len(sample["child_peak_bytes"]) == w and min(sample["child_peak_bytes"]) > 0
                    and sample["checked"] == batch * groups and sample["warmup_checked"] == batch * w
                    and sample["per_record_ns"] == sum(ns) / sample["checked"],
                    "invalid sample " + str(key))
            present.add(key)
            expected[key].append(sample)
        require(present == expected.keys(), "missing pool measurements")
    summary = result["summary"]
    require(summary.keys() == builds.keys() and all(
        summary[c].keys() == build["products"].keys()
        and all(w.keys() == {str(n) for n in args["workers"]} for w in summary[c].values())
        for c, build in builds.items()), "pool summary coverage")
    for (channel, name, w), samples in expected.items():
        g = summary[channel]
        key = str(w)
        record = g[name][key]
        dt = check_values([s["per_record_ns"] for s in samples], record["ns"], name)
        require(record["checked"] == sum(s["checked"] for s in samples)
                and record["peak_child_bytes"] == max(max(s["child_peak_bytes"]) for s in samples)
                and record["sum_of_peaks_bytes"] == max(sum(s["child_peak_bytes"]) for s in samples)
                and record["speedup_vs_same_workers"] == g["ordinary"][key]["ns"]["median"] / dt
                and record["speedup_vs_one_worker_control"] == g["ordinary"]["1"]["ns"]["median"] / dt,
                name + " group statistics")
        if "single" in g:
            require(record["speedup_vs_single_lowering"] == g["single"][key]["ns"]["median"]/dt,
                    name + " single-record control")
    reports = []
    for channel, build in builds.items():
        for w in args["workers"]:
            def ns(name):
                return summary[channel][name][str(w)]["ns"]["median"]
            def samples(name):
                return [s["per_record_ns"] for s in expected[channel, name, w]]
            best = min((k for k in build["products"] if k.startswith("cpp-")), key=ns)
            pairs = [t/u for t, u in zip(samples("ordinary"), samples("jalium"))]
            reports.append(dict(channel=channel, workers=w, checked=batch*groups*len(trials),
                                jalium_ns=ns("jalium"), ordinary_ns=ns("ordinary"), cpp=best, cpp_ns=ns(best),
                                speedup=ns("ordinary")/ns("jalium"), cpp_over_jalium=ns(best)/ns("jalium"),
                                min_speedup=min(pairs), rounds_100=sum(x >= 100 for x in pairs)))
    return reports


def check_batch256(result, unit, stream, replay, compiler):
    # One request on a single process per trial. For the memory test,
    # stage all inputs first. For the pipe test include I/O and formatting.
    args = result["args"]
    require(args["workers"] == [1] and args["channel"] == "both" and args["batch"] == 256
            and args["rounds"] == 35 and result["groups"] == 1, "256-record timing boundaries")
    rows = check_pool(result, unit, replay, compiler)
    for key in ("ordinary", "jalium"):
        require(result["builds"]["pipe"]["products"][key]["sha256"] == stream["products"][key]["sha256"],
                "different pipe executable at 256 records")
    return add_batch_times(rows, result)


def add_batch_times(rows, result):
    for row in rows:
        samples = {s["name"]: [] for s in result["trials"][0]["samples"] if s["channel"] == row["channel"]}
        for trial in result["trials"]:
            for sample in trial["samples"]:
                if sample["channel"] == row["channel"]:
                    samples[sample["name"]].append(sample["times_ns"][0])
        row["batch_ns"] = {k: wire.distribution(v) for k, v in samples.items()}
    return rows


def check_suite(result, archived, compiler):
    variants = {"jalium": "bench.jal", "cpp": "bench.cpp", "cpp-lto": "bench.cpp"}
    if archived:
        variants["portable"] = "portable.jal"
    else:
        variants.update({"jalium-growth": "growth.jal", "jalium-fixed": "fixed.jal",
                         "jalium-tuned": "tuned.jal", "cpp-tuned": "tuned.cpp",
                         "cpp-tuned-no-lto": "tuned.cpp"})
    sources = {key: (bench.HERE / name).read_bytes() for key, name in variants.items()}
    if not archived:
        sources.update(bench.reduced_sources())
        sources["cpp-reduced-no-lto"] = sources["cpp-reduced"]
    programs = result["products"]
    expected = set(sources) | ({"saved"} if archived else {"saved-growth"})
    order = result["order"]
    require(programs.keys() == expected and result["expected"] == bench.EXPECTED
            and result["stdlib_sha256"] == compiler["stdlib"] and len(order) >= 3
            and all(sorted(row) == sorted(expected) for row in order), "benchLANG programs")
    require(wire.digest(sources["cpp"]) == bench.CXX_HASH, "supplied C++")
    for name, digest in bench.SUPPLIED.items():
        require(wire.digest((bench.HERE / name).read_bytes()) == digest, name + " source")
    times = {}
    for name, p in programs.items():
        if name == "saved":
            require(p["sha256"] == bench.SAVED["bench"] and p["source_sha256"] == bench.SAVED["bench.jal"],
                    "archived benchLANG executable")
        elif name == "saved-growth":
            require(p["sha256"] == bench.GROWTH_BINARY[result["target"]]
                    and p["source_sha256"] == programs["jalium-growth"]["source_sha256"],
                    "different dynamic table versions")
        else:
            require(p["source_sha256"] == wire.digest(sources[name]) and p["source_bytes"] == len(sources[name]),
                    name + " source")
            builds = p["builds"]
            check_values([b["build_ms"] for b in builds], p["build_ms"], name + " builds")
            require(p["compiler_peak_bytes"] == max(b["compiler_peak_bytes"] for b in builds)
                    and p["sha256"] == builds[-1]["sha256"] and p["size"] == builds[-1]["size"]
                    and (name.startswith("cpp") or all(b["sha256"] == p["sha256"] for b in builds)),
                    name + " product")
        runs = p["runs"]
        require(len(runs) == len(order) and all(r["checksums_verified"] == len(bench.EXPECTED)
                and r["components_s"].keys() == bench.EXPECTED.keys()
                and all(math.isfinite(t) and t >= 0 for t in r["components_s"].values())
                and math.isclose(sum(r["components_s"].values()), r["sum_s"]) for r in runs),
                name + " subtests")
        require(p["medians_s"] == {k: median(r["components_s"][k] for r in runs) for k in bench.EXPECTED}
                and p["runtime_peak_bytes"] == max(r["runtime_peak_bytes"] for r in runs), name + " statistics")
        check_values([r["sum_s"] for r in runs], p["sum_s"], name + " subtotals")
        times[name] = check_values([r["wall_s"] for r in runs], p["wall_s"], name + " wall time")
    j, cpp = (min((k for k in times if k.startswith(prefix)), key=times.get) for prefix in ("jalium", "cpp"))
    speedup = (times["saved"]/times["portable"] if archived
               else times["saved-growth"]/times["jalium-growth"])
    return dict(seconds=times, best_jalium=j, best_cpp=cpp, cpp_over_jalium=times[cpp]/times[j],
                saved_over_portable=speedup if archived else None,
                same_source_speedup=None if archived else speedup)


def check_scale(rows, lengths):
    require(sorted((r["lines"], r["language"]) for r in rows) ==
            sorted((n, k) for n in lengths for k in ("jalium-dev", "jalium", "cpp")), "scale cases")
    scores = []
    for row in rows:
        lang = row["language"]
        n = row["lines"]
        answer, jal_hash, cpp_hash = scale.ORIGINAL[n]
        samples = row["samples"]
        require(row["source_sha256"] == (cpp_hash if lang == "cpp" else jal_hash) and row["expected"] == answer
                and row["peak_bytes"] == max(b["compiler_peak_bytes"] for b in samples)
                and row["under_100_ms"] == sum(b["build_ms"] < 100 for b in samples)
                and (lang == "cpp" or len({s["sha256"] for s in samples}) == 1), "scale inputs or samples")
        dt = check_values([b["build_ms"] for b in samples], row["build_ms"], "scale " + lang)
        scores.append(dict(language=lang, lines=n, ms=dt, max_ms=row["build_ms"]["max"],
                           peak_bytes=row["peak_bytes"], size=samples[-1]["size"]))
    return scores


def check_task(row, workload, replay):
    import compare_walk as walk
    from benchlang import filters
    source = {"walk": lambda: walk.SOURCE, "cycle": dispatch.program, "divisors": filters.program}[workload]()
    names = row["products"].keys()
    require(row["workload"] == workload and row["source_sha256"] == wire.digest(source)
            and {"ordinary", "jalium"} <= names, workload + " source or controls")
    if workload == "walk":
        times = row["raw_ns"]
        count = row["samples"]
        if replay:
            rng = random.Random(row["seed"])
            digest = hashlib.sha256()
            order = list(names)
            for j, n in enumerate((0, 1, 2, 3, 16, 255, 256, 257, 510, 511, 512, 513, 12345)):
                walk.packet(rng, n, j % 3)
            for j in range(count):
                steps = rng.randrange(row["min_steps"], row["min_steps"] * 2)
                data, answer = walk.packet(rng, steps, j % 3)
                digest.update(data + answer)
                rng.shuffle(order)
            require(digest.hexdigest() == row["stream_sha256"], "walk stream")
    else:
        records = row["records"]
        count = len(records)
        per_run = {}
        prime_flags = filters.reference() if workload == "divisors" and replay else None
        for r in records:
            key = (r["lo"], r["hi"]) if workload == "divisors" else r["seed"]
            cases = per_run.setdefault(r["run"], {})
            require(r["ns"].keys() == names and key not in cases, "duplicate or incomplete task")
            cases[key] = r["answer"]
            if prime_flags is not None:
                require(prime_flags.count(1, *key) == r["answer"], "divisor result")
            if workload == "cycle" and key == dispatch.DEFAULT and row["calls"] == dispatch.CALLS:
                require(r["answer"] == bench.EXPECTED["dispatch"], "dispatch result")
        require(per_run.keys() == set(range(row["rounds"])) and all(d == per_run[0] for d in per_run.values()),
                "inconsistent cases or answers")
        rng = random.Random(row["seed"])
        if workload == "cycle":
            expected = [dispatch.DEFAULT, 0, 1, 0xffffffff, 20261222]
            expected.extend(rng.getrandbits(32) for _ in range(len(per_run[0])-len(expected)))
            require(row["calls"] == dispatch.CALLS and row["guards"] == 11, "dispatch iteration counts")
            # The preflight also consumes random seeds. Check the actual
            # request sequence, not just the unordered set of answers.
            for _ in range(row["guards"]):
                rng.getrandbits(32)
            candidates = ["ordinary", "jalium", *dispatch.controls()]
            if "previous" in names:
                candidates.append("previous")
            for run in range(row["rounds"]):
                cases = expected.copy()
                rng.shuffle(cases)
                for position, seed in enumerate(cases):
                    order = candidates.copy()
                    rng.shuffle(order)
                    result = records[run * len(cases) + position]
                    require(result["run"] == run and result["seed"] == seed, "dispatch request order")
                    # dispatch.measure writes the timings in execution
                    # order. Older archives do not store an explicit order.
                    require(result.get("order", list(result["ns"])) == order, "dispatch execution order")
            if replay:
                for seed, answer in per_run[0].items():
                    require(dispatch.reference(seed, row["calls"], skip_periods=True) == answer,
                            f"dispatch result for seed {seed}")
        else:
            expected = [(2, 8000000)]
            for j in range(len(per_run[0])-1):
                lo = rng.randrange(2, 1<<22) if j%2 else 2
                expected.append((lo, lo + rng.randrange(1<<22, 1<<23)))
        require(set(expected) == per_run[0].keys(), workload + " seed and cases")
        times = {k: [r["ns"][k] for r in records] for k in names}
    require(times.keys() == names and all(len(t) == count and min(t) > 0 for t in times.values()), "task counts")
    total = {k: sum(t) for k,t in times.items()}
    best = min((k for k in names if k.startswith("cpp")), key=total.get)
    gains = sorted(a/b for a,b in zip(times["ordinary"], times["jalium"]))
    passed = sum(a >= 100*b for a, b in zip(times["ordinary"], times["jalium"]))
    speedup, against = total["ordinary"]/total["jalium"], total[best]/total["jalium"]
    if workload == "walk":
        require((row["total_ns"], row["best_cpp_total"], row["paired_100x"], row["total_speedup"],
                 row["cpp_over_jalium"]) == (total, best, passed, speedup, against), "walk total")
    else:
        g = row if workload == "divisors" else row["summary"]
        require((g["best_cpp"], g["at_least_100x"], g["overall_speedup"], g["over_best_cpp"]) ==
                (best, passed, speedup, against), workload + " totals")
    if workload == "cycle":
        s = row["summary"]
        require(s["samples"] == count and s["total_ns"] == total
                and s["median_ns"] == {k: median(t) for k,t in times.items()}, "dispatch totals")
    else:
        for k, t in times.items():
            check_values(t, row["time_ns" if workload == "walk" else "ns"][k], k + " times")
        require(gains[math.ceil(.05*count)-1] == row["paired_p05" if workload == "walk" else "p05_speedup"],
                "paired p05")
    return dict(samples=count, pairs_100=passed, total_ns=total, speedup=speedup,
                best_cpp=best, cpp_over_jalium=against)


def is_digest(value, length=64):
    return isinstance(value, str) and len(value) == length and all(c in "0123456789abcdef" for c in value)


def verify_x64_batch(data, current=False, replay=False):
    """One measured request per process after a full warm-up. Separate from the ARM suite."""
    import base64

    args, target = data["args"], "linux-x64"
    require(args["channel"] == "resident" and args["workers"] == [1] and type(args["workers"][0]) is int
            and all(type(args[k]) is int for k in ("batch", "rounds", "groups"))
            and (args["batch"], args["rounds"], args["groups"]) == (256, 35, 1)
            and data["groups"] == 1 and type(data["seed"]) is int and args["seed"] in (None, data["seed"])
            and data["builds"].keys() == {"resident"}, "x64 batch conditions")
    build = data["builds"]["resident"]
    products = build["products"]
    require(build["target"] == target and build["workload"] == "wire"
            and build["x64_lanes"] == [16, 32] and build["flags"] == resident.cpp_options(target)
            and build["cxx"] == args["cxx"] and build["cpp_version"].strip()
            and all(is_digest(build[k]) for k in
                    ("compiler_sha256", "control_wasm_sha256", "single_control_wasm_sha256"))
            and build["control_wasm_sha256"] != build["single_control_wasm_sha256"], "x64 builds")
    require(all(is_digest(p["sha256"]) and type(p["size"]) is int and p["size"] > 0 for p in products.values())
            and len({products[k]["sha256"] for k in ("ordinary", "single", "jalium")}) == 3, "x64 images")
    # The runner shuffles the previous order on each trial. Recreate it
    # independently of key ordering in the archive.
    order = ["ordinary", "jalium", "cpp-predict", "cpp-compact", *resident.x64_candidates(256, [16, 32]), "single"]
    for i, trial in enumerate(data["trials"]):
        random.Random(data["seed"] + i + 35).shuffle(order)
        require(type(trial["seed"]) is int and all(is_digest(trial[k]) for k in ("input_sha256", "output_sha256"))
                and [s["name"] for s in trial["samples"]] == order, "x64 trial coverage or order")
    unit = wire.source()
    source = resident.resident_source(unit, 256)
    require(build["source_bytes"] == len(source), "x64 source length")
    if current:
        compiler = ROOT / "bin/hosts" / target / "jalc"
        require(wire.digest(compiler.read_bytes()) == build["compiler_sha256"], "x64 compiler")
        native = subprocess.check_output([ROOT / "bin/jalc"], input=b"R" + project_matrix.TARGETS[target] + source)
        require(products["jalium"]["sha256"] == wire.digest(native)
                and products["jalium"]["size"] == len(native), "x64 release")
        for name, flag, field in (("ordinary", "--wire-control", "control_wasm_sha256"),
                                  ("single", "--batch-control", "single_control_wasm_sha256")):
            control = json.loads(subprocess.check_output(
                ["node", ROOT / "tools/call-wasm.mjs", flag, target], input=source))
            image = base64.b64decode(control["executable"], validate=True)
            require(build[field] == control["control_sha256"] and products["jalium"]["sha256"] == control["native_sha256"]
                    and products[name]["sha256"] == wire.digest(image) and products[name]["size"] == len(image),
                    "x64 " + name + " control")
    rows = check_pool(data, unit, replay, {"native": build["compiler_sha256"]}, x64=True)
    row, = add_batch_times(rows, data)
    times = [{s["name"]: s["times_ns"][0] for s in t["samples"]} for t in data["trials"]]
    row["wins"] = sum(t["jalium"] < t[row["cpp"]] for t in times)
    row["wins_against_all"] = sum(t["jalium"] < min(t[k] for k in t if k.startswith("cpp-")) for t in times)
    row["over_single"] = row["batch_ns"]["single"]["median"] / row["batch_ns"]["jalium"]["median"]
    goals = {"x64_batch256_100x": row["speedup"] >= 100,
             "x64_batch256_faster_than_cpp": row["cpp_over_jalium"] > 1}
    return dict(x64_batch256=row, goals=goals, failed=[k for k, v in goals.items() if not v])


def check_dispatch_run(row, name, controls, current, replay, *, previous):
    """Check identical evidence in the complete and stand-alone reports."""
    import base64

    products = row["products"]
    require(all(type(row[k]) is int for k in ("rounds", "seed", "calls", "guards"))
            and row["target"] == name and row["rounds"] == 3 and row["seed"] == 20261222
            and len(row["records"]) == 51, name + " dispatch conditions")
    required = {"ordinary", "jalium", *controls}
    if previous:
        required.add("previous")
    require(products.keys() == required and row["runtime_peak_bytes"].keys() == required, name + " controls")
    for implementation, src in controls.items():
        require(products[implementation]["source_sha256"] == wire.digest(src),
                name + " " + implementation + " source")
    require(is_digest(row["compiler_sha256"]) and is_digest(row["control_wasm_sha256"])
            and ("previous_compiler_sha256" in row) == previous, name + " compiler identities")
    if previous:
        require(is_digest(row["previous_compiler_sha256"])
                and row["previous_compiler_sha256"] != row["compiler_sha256"], name + " previous compiler")
        require(all("order" in r for r in row["records"]), name + " missing execution order")
    require(all(is_digest(p["sha256"]) and type(p["size"]) is int and p["size"] > 0 for p in products.values())
            and all(type(v) is int and v > 0 for v in row["runtime_peak_bytes"].values())
            and products["ordinary"]["sha256"] != products["jalium"]["sha256"], name + " products")
    require(all(type(r["seed"]) is int and type(r["run"]) is int
                and type(r["answer"]) is int and 0 <= r["answer"] <= 255*row["calls"] + 0xffffffff
                and r["ns"].keys() == required
                and all(type(t) is int and t > 0 for t in r["ns"].values()) for r in row["records"]),
            name + " dispatch measurements")
    require(isinstance(row["cpp_version"], str) and row["cpp_version"].strip()
            and row["flags"] == dispatch.cpp_flags(name), name + " C++ build")
    if current:
        compiler = ROOT / "bin/hosts" / name / "jalc"
        require(wire.digest(compiler.read_bytes()) == row["compiler_sha256"], name + " compiler")
        control = json.loads(subprocess.check_output(
            ["node", ROOT / "tools/call-wasm.mjs", "--cycle-control", name],
            input=dispatch.program()))
        ordinary = base64.b64decode(control["executable"], validate=True)
        native = subprocess.check_output([ROOT / "bin/jalc"], input=b"R" + project_matrix.TARGETS[name]
                                         + dispatch.program())
        require(row["control_wasm_sha256"] == control["control_sha256"]
                and products["jalium"]["sha256"] == control["native_sha256"] == wire.digest(native)
                and products["jalium"]["size"] == len(native)
                and products["ordinary"]["sha256"] == wire.digest(ordinary)
                and products["ordinary"]["size"] == len(ordinary), name + " regenerated program or checkpoint control")
    score = check_task(row, "cycle", replay)
    seeds = {str(r["seed"]) for r in row["records"]}
    require(row["by_seed"].keys() == seeds, name + " seed coverage")
    for seed, summary in [(None, row["summary"]), *row["by_seed"].items()]:
        samples = [r["ns"] for r in row["records"] if seed is None or str(r["seed"]) == seed]
        total = {k: sum(t[k] for t in samples) for k in products}
        best = min(controls, key=total.get)
        require(type(summary["samples"]) is int and summary["samples"] == len(samples)
                and type(summary["at_least_100x"]) is int and summary["total_ns"] == total
                and summary["median_ns"] == {k: median(t[k] for t in samples) for k in products}
                and summary["best_cpp"] == best
                and summary["over_best_cpp"] == total[best] / total["jalium"]
                and summary["overall_speedup"] == total["ordinary"] / total["jalium"]
                and summary["at_least_100x"] == sum(t["ordinary"] >= 100*t["jalium"] for t in samples),
                f"{name} dispatch summary for {seed}")
        if previous:
            require(type(summary["faster_than_previous"]) is int and type(summary["previous_at_least_100x"]) is int
                    and summary["over_previous"] == total["previous"] / total["jalium"]
                    and summary["faster_than_previous"] == sum(t["previous"] > t["jalium"] for t in samples)
                    and summary["previous_at_least_100x"] == sum(t["previous"] >= 100*t["jalium"] for t in samples),
                    f"{name} previous compiler summary for {seed}")
    return score


def verify_dispatch(data, current=False, replay=False):
    """Verify the two-target role comparison independently of the 45-test archive."""
    rows = data["platforms"]
    require(data.get("format") == "jalium-dispatch/1" and set(rows) == {"macos-arm64", "linux-x64"}
            and data["environment"].keys() == rows.keys()
            and all(isinstance(v, str) and v.strip() for v in data["environment"].values())
            and is_digest(data["previous_revision"], 40), "dispatch targets or previous revision")
    controls = dispatch.controls()
    answers = None
    failed, output = [], {}
    for name, row in rows.items():
        # check_task verifies the same answer in every round. Replay
        # each distinct input only once, then compare the second host.
        score = check_dispatch_run(row, name, controls, current, replay and answers is None, previous=True)
        observed = {str(r["seed"]): r["answer"] for r in row["records"]}
        require(answers is None or observed == answers, "dispatch hosts disagree")
        answers = observed
        products = row["products"]
        # A zero seed leaves every generated payload equal to one.
        # Keep this diagnostic split separate from all pass/fail gates.
        groups = {}
        for label, zero in (("zero_seed", True), ("other_seeds", False)):
            times = [r["ns"] for r in row["records"] if (r["seed"] == 0) == zero]
            totals = {k: sum(t[k] for t in times) for k in products}
            best = min(controls, key=totals.get)
            groups[label] = dict(samples=len(times), total_ns=totals, best_cpp=best,
                                 wins=sum(t["jalium"] < t[best] for t in times),
                                 over_previous=totals["previous"] / totals["jalium"],
                                 cpp_over_jalium=totals[best] / totals["jalium"])
        output[name] = dict(score, over_previous=row["summary"]["over_previous"],
                            previous_at_least_100x=row["summary"]["previous_at_least_100x"], groups=groups)
        if score["speedup"] < 100:
            failed.append(name + " cycle_100x")
        if score["cpp_over_jalium"] <= 1:
            failed.append(name + " cycle_faster_than_cpp")
    return dict(dispatch=output, failed=failed)


def evaluate(data, current=False, replay=False):
    compiler = data["compiler"]
    require(data["schema"] in (1, 2) and ("batch256" in data) == (data["schema"] == 2),
            "unsupported or incomplete results format")
    if current:
        for name, p in (("native", "bin/jalc"), ("wasm", "bin/jalc.wasm"), ("stdlib", "stdlib/Std.jalpkg"),
                        ("linux", "bin/hosts/linux-arm64/jalc")):
            require(wire.digest((ROOT / p).read_bytes()) == compiler[name], p + " changed")
    stream = data["wire"]
    matrix = data["matrix"]
    suites = data["benchlang"], data["archive"]
    tasks = ("walk", "divisors", "cycle")
    runs = [stream, *matrix, *suites, *data["scale"], *data["stress"], *(data[k] for k in tasks)]
    require(all(r["compiler_sha256"] == compiler["native"] for r in runs), "mixed compilers")
    secondary = data["linux_wire"]
    require(all(r["target"] == "linux-arm64" and r["compiler_sha256"] == compiler["linux"]
                and r["rss_method"] == "gnu-time-kib" for r in [data["linux"], secondary]),
            "Linux host or RSS measurement")
    require(all(r["target"] == "macos-arm64" and r["rss_method"] == "wait4-bytes"
                for r in [stream, *suites]), "macOS host or RSS measurement")
    require(secondary["control_wasm_sha256"] == stream["control_wasm_sha256"],
            "different pass controls")
    unit = wire.source()
    wire_result = check_wire(stream, unit, replay)
    matrix_result = check_matrix(matrix, unit, stream, compiler)
    imported, concurrent = (check_imports(data[k], matrix_result["release_bytes"], compiler)
                            for k in ("imports", "imports_concurrent"))

    def images(rows):
        return {(r["project"], r["target"], r["release"]): (r["image_bytes"], r["image_sha256"])
                for r in rows}

    require(images(data["imports"]) == images(data["imports_concurrent"]), "non-deterministic import builds")
    require(("import_first_use" in data) == ("imports_installed" in data),
            "incomplete first-use and installed measurements")
    if "import_first_use" in data:
        concurrent["first_use"] = check_first_uses(data["import_first_use"], data["imports_concurrent"], current)
        # This repeat uses a previously launched executable. Keep both
        # measurements separate and score only the original campaign.
        repeat = data["imports_installed"]
        concurrent["repeat"] = check_imports(repeat, matrix_result["release_bytes"], compiler)
        require(images(data["imports"]) == images(repeat), "different installed import builds")
    sessions = check_import_sessions(data["import_sessions"], data["imports"], compiler)
    linux_wire = check_wire(secondary, unit, replay, linux=True)
    linux = check_suite(data["linux"], False, compiler)
    cross = next(r for r in matrix if r["target"] == "linux-arm64")
    for key, mode in (("jalium", "release"), ("jalium-dev", "dev")):
        native = secondary["products"][key]
        require((cross[mode]["sha256"], cross[mode]["size"]) == (native["sha256"], native["size"]),
                "native and cross Linux bytes differ")
    resident_run = data["resident"]
    require(resident_run["args"]["workers"] == [1] and resident_run["args"]["channel"] == "resident",
            "single-process resident run")
    # Compare the full campaigns. Reducing "rounds" and dropping a slow
    # trial can otherwise yield self-consistent but incomparable statistics.
    if data["schema"] == 2:
        for label, rounds, groups in (("resident", 11, 12), ("wide", 7, 24)):
            run = data[label]
            require(run["args"]["rounds"] == rounds and run["args"]["batch"] == 192
                    and run["groups"] == groups and len(run["trials"]) == rounds,
                    label + " campaign coverage")
    pool = check_pool(resident_run, unit, replay, compiler)[0]
    wide = check_pool(data["wide"], unit, replay, compiler)
    require(data["wide"]["args"]["channel"] == "both"
            and data["wide"]["args"]["workers"] == [1, 2, 3, 4, 6, 8, 12], "worker coverage")
    for channel, control in (("resident", resident_run["builds"]["resident"]), ("pipe", stream)):
        group = data["wide"]["builds"][channel]
        require(group["source_sha256"] == control["source_sha256"]
                and all(group["products"][k]["sha256"] == control["products"][k]["sha256"]
                        for k in ("ordinary", "jalium")), channel + " pool code changed")
    batches = check_batch256(data["batch256"], unit, stream, replay, compiler) if data["schema"] == 2 else []
    suite = check_suite(suites[0], False, compiler)
    archive = check_suite(suites[1], True, compiler)
    compiled = check_scale(data["scale"], [100000])
    stress = check_scale(data["stress"], [10000, 100000, 1000000])
    extra = {name: check_task(data[name], name, replay) for name in tasks if name != "cycle"}
    cycle = data["cycle"]
    extra["cycle"] = check_dispatch_run(cycle, "macos-arm64", dispatch.controls(), current, replay,
                                        previous="previous" in cycle["products"])
    metric = wire_result["timings"]
    builds = [r for r in compiled + stress if r["lines"] == 100000 and r["language"] != "cpp"]
    goals = {
        "imports_full_under_100_ms": all(t["max"] < 100 for t in imported["times"].values()),
        "imports_peak_32_mib": imported["peak_bytes"] <= 32*MIB,
        "imports_concurrent_under_100_ms": all(t["max"] < 100 for t in concurrent["times"].values()),
        "imports_concurrent_peak_32_mib": concurrent["peak_bytes"] <= 32*MIB,
        "imports_open_under_100_ms": sessions["opens"]["max"] < 100,
        "imports_local_under_10_ms": sessions["local"]["max"] < 10,
        "imports_public_under_100_ms": sessions["public"]["max"] < 100,
        "imports_sessions_peak_32_mib": sessions["peak_bytes"] <= 32*MIB,
        "imports_sessions_idle_8_mib": sessions["idle_bytes"] <= 8*MIB,
        "wire_stream_100x_saved": metric["stream_ns"]["speedup"] >= 100,
        "wire_round_trip_100x_saved": metric["round_trip_ns"]["speedup"] >= 100,
        "resident_100x_same_source": pool["speedup"] >= 100,
        "resident_every_round_100x": pool["min_speedup"] >= 100,
        "wire_all_timings_faster_than_cpp": all(v["cpp_over_jalium"] > 1 for v in metric.values()),
        "wire_all_costs_lower_than_cpp": all(v["cpp_over_jalium"] > 1 for v in wire_result["costs"].values()),
        "resident_faster_than_cpp": pool["cpp_over_jalium"] > 1,
        "wire_each_width_faster_than_cpp": all(w["cpp_over_jalium"] > 1 for w in wide),
        "wire_100x_smaller_saved": wire_result["size_ratio"] >= 100,
        "wire_images_within_10000_bytes": max(matrix_result["release_bytes"].values()) <= 10000,
        "wire_full_under_100_ms": matrix_result["full"]["max"] < 100 and all(
            stream["products"][k]["build_ms"]["max"] < 100 for k in ("jalium", "jalium-dev")),
        "wire_open_under_100_ms": matrix_result["opens"]["max"] < 100,
        "wire_edits_under_10_ms": matrix_result["edits"]["max"] < 10,
        "wire_edits_under_100_ms": matrix_result["edits"]["max"] < 100,
        "wire_peak_32_mib": matrix_result["peak_bytes"] <= 32*MIB and all(
            stream["products"][k]["compiler_peak_bytes"] <= 32*MIB for k in ("jalium", "jalium-dev")),
        "wire_idle_8_mib": matrix_result["idle_bytes"] <= 8*MIB,
        "scale_full_under_100_ms": all(r["max_ms"] < 100 for r in builds),
        "scale_peak_32_mib": all(r["peak_bytes"] <= 32*MIB for r in builds),
        "benchlang_wall_faster_than_cpp": suite["cpp_over_jalium"] > 1,
        "benchlang_same_source_100x": suite["same_source_speedup"] >= 100,
        "linux_wall_faster_than_cpp": linux["cpp_over_jalium"] > 1,
        "linux_same_source_100x": linux["same_source_speedup"] >= 100,
        "linux_wire_full_under_100_ms": all(secondary["products"][k]["build_ms"]["max"] < 100
                                            for k in ("jalium", "jalium-dev")),
        "linux_wire_peak_32_mib": all(secondary["products"][k]["compiler_peak_bytes"] <= 32*MIB
                                      for k in ("jalium", "jalium-dev")),
        "linux_wire_stream_100x_control": linux_wire["timings"]["stream_ns"]["speedup"] >= 100,
        "linux_wire_all_timings_faster_than_cpp":
            all(v["cpp_over_jalium"] > 1 for v in linux_wire["timings"].values()),
    }
    for batch in batches:
        key = "batch256_" + batch["channel"]
        goals[key + "_100x"] = batch["speedup"] >= 100
        goals[key + "_faster_than_cpp"] = batch["cpp_over_jalium"] > 1
    for key, task in extra.items():
        goals[key + "_total_100x"] = task["speedup"] >= 100
        goals[key + "_faster_than_cpp"] = task["cpp_over_jalium"] > 1
    return dict(wire=wire_result, matrix=matrix_result, imports=imported, resident=pool, wide=wide,
                batch256=batches,
                imports_concurrent=concurrent, import_sessions=sessions, benchlang=suite,
                archive=archive, linux=linux, linux_wire=linux_wire, scale=compiled, stress=stress,
                **extra, goals=goals,
                failed=[k for k,v in goals.items() if not v])


def rebuild_imports(rows):
    """Repeat the measured edits with the other two import spellings.

    Called only on validated records. The offset of every edit depends on
    the prefix, so regenerate edits for each source. Each session also
    compares every result byte with a new full build of that source.
    """
    import imports as std_imports

    lib = (ROOT / "stdlib/Std.jalpkg").read_bytes()
    package = b"S%d\n" % len(lib) + lib
    generators = {"local": std_imports.measure.local_edits, "public": std_imports.measure.project_edits}
    openings = edits = 0
    for name in std_imports.measure.PROJECTS:
        src, names, _, _ = std_imports.program(name, 100_000)
        units = std_imports.sources(src, names)
        for record in rows:
            if record["project"] != name:
                continue
            target, kind = record["target"], record["kind"]
            expected = [e["sha256"] for e in record["session"]["edits"]]
            for spelling in ("explicit", "star"):
                unit = units[spelling]
                label = f"{name} {target} {kind} {spelling}"
                baseline = project_matrix.build(package + project_matrix.TARGETS[target], unit)[2]
                require(wire.digest(baseline) == record["image_sha256"], label + " opening image")
                changes = generators[kind](unit, len(expected))
                session, _, _ = project_matrix.edit_session(
                    target, unit, baseline, ((pos, value) for pos, value, _ in changes), package=package)
                require([e["sha256"] for e in session["edits"]] == expected, label + " edited images")
                openings += 1
                edits += len(expected)
    return dict(openings=openings, edits=edits)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path, nargs="?", default=DEFAULT_REPORT,
                        help="JSON or gzipped JSON (default: %(default)s)")
    parser.add_argument("--current", action="store_true", help="compare local compiler and Std to the report")
    parser.add_argument("--replay", action="store_true", help="regenerate wire, walk, divisor and dispatch reference data")
    parser.add_argument("--rebuild-imports", action="store_true",
                        help="also rebuild explicit and wildcard edits against use Std (implies --current)")
    parser.add_argument("--goals", action="store_true", help="also fail on unmet performance goals")
    args = parser.parse_args()
    if not args.file.is_file():
        parser.error(f"missing local report {args.file}. Supply a JSON or gzipped JSON run.")
    try:
        data = read_report(args.file)
        if isinstance(data, dict) and data.get("format") == "jalium-dispatch/1":
            require(not args.rebuild_imports, "dispatch files do not contain import sessions")
            result = verify_dispatch(data, args.current, args.replay)
        elif isinstance(data, dict) and "builds" in data and "trials" in data:
            require(not args.rebuild_imports, "batch files do not contain import sessions")
            result = verify_x64_batch(data, args.current, args.replay)
        else:
            result = evaluate(data, args.current or args.rebuild_imports, args.replay)
        if args.rebuild_imports:
            result["rebuilt_imports"] = rebuild_imports(data["import_sessions"])
    except (OSError, ValueError, KeyError, IndexError, ArithmeticError, TypeError, RuntimeError,
            EOFError, AttributeError, subprocess.CalledProcessError) as exc:
        parser.error(f"invalid report ({exc})")
    print(json.dumps(result, ensure_ascii=False, allow_nan=False, indent=2))
    return int(args.goals and bool(result["failed"]))


if __name__ == "__main__":
    sys.exit(main())
