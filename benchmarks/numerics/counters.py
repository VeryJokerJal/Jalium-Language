#!/usr/bin/env python3
"""macOS single-target PMU runs on the same persistent programs as compare.py."""
import argparse
import contextlib
import errno
import gzip
import hashlib
import json
import os
import platform
import random
import statistics
import shutil
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
PMU = HERE.parent / "resident/counters"
sys.path[:0] = [str(HERE), str(PMU)]
import compare
import apple

# Each phase is substantially longer than a 100 us counter sample.
# Keep requests and responses, but exclude data initialization.
TASKS = [
    ("popcount-bytes", 1, compare.GIB, 12),
    ("sum-bytes", 5, compare.GIB, 12),
    ("gather", 6, 4194304, 20),
    ("dependent-byte", 15, 262144, 24),
    ("allocate", 8, 800000, 16),
    ("allocate-256-live", 16, 131072, 52),
    ("arena", 12, 800000, 40),
    ("arena-start", 17, 800000, 48),
    ("float-quartic", 3, 2097152, 192),
    ("sqrt-checked", 20, 2097152, 192),
    ("ramp-words", 21, 4194304, 640),
    ("popcount-xor", 2, 4194304, 512),
    ("clz", 13, 4194304, 768),
    ("ctz-and", 14, 4194304, 512),
    ("channels-8", 22, 4194304, 512),
    ("shift-sum", 23, 4194304, 512),
    ("inverse-sum", 24, 4194304, 256),
    ("channels-10", 25, 4194304, 256),
    ("zero-mix", 26, 4194304, 256),
    ("float-sqrt", 4, 2097152, 192),
    ("fill-words", 9, 4194304, 768),
    ("permutation-chase", 7, 262144, 8),
    ("stats-separate", 27, compare.GIB, 12),
    ("stats-together", 28, compare.GIB, 12),
    ("reuse-variable", 34, 4096, 224),
    ("overwrite-1m", 35, 8, 928),
    # This is the only task that overwrites the input.
    ("fill-bytes", 18, compare.GIB, 12),
]


def requests():
    rng = random.Random(1437412)
    return [[compare.kernel_packet(op, items)(rng) for _ in range(count)]
            for _, op, items, count in TASKS]


def answers(app, dataset, commands):
    results, checks = [], []
    with compare.session(app, dataset) as proc:
        for group in commands:
            results.append(b"".join(str(compare.send(proc, p)[0]).encode() + b"\n" for p in group))
            checks.append(compare.verify_output(proc, group[-1]))
    return results, checks


def connect(fifo, recorder, deadline):
    while recorder.poll() is None and time.monotonic() < deadline:
        try:
            descriptor = os.open(fifo, os.O_WRONLY | os.O_NONBLOCK)
        except OSError as exc:
            if exc.errno != errno.ENXIO:
                raise
            time.sleep(.02)
        else:
            os.set_blocking(descriptor, True)
            return os.fdopen(descriptor, "wb")
    raise RuntimeError("Instruments did not launch the target")


def feed(fifo, recorder, output, dataset, commands, results):
    deadline = time.monotonic() + 100
    with connect(fifo, recorder, deadline) as stream:
        def receive(expected):
            stream.flush()
            while not output.exists() or output.stat().st_size < len(expected):
                if time.monotonic() >= deadline or recorder.poll() is not None:
                    raise RuntimeError("traced program did not finish its phase")
                time.sleep(.002)
            if output.read_bytes() != expected:
                raise ValueError("incorrect response from traced process")

        digest = hashlib.sha256()
        for data in compare.chunks(dataset):
            digest.update(data)
            stream.write(data)
        if digest.hexdigest() != dataset["sha256"]:
            raise ValueError("input changed")
        expected = b"\x01"
        receive(expected)
        durations = []
        for group, reply in zip(commands, results):
            # With no readable input, the target blocks in read(). The
            # gaps separate same-process samples independently of wall time.
            time.sleep(.56)
            start = time.monotonic_ns()
            stream.write(b"".join(group))
            expected += reply
            receive(expected)
            durations.append(time.monotonic_ns()-start)
        # Closing the pipe triggers process teardown, which can itself
        # produce counter samples as the large mappings are retired.
        time.sleep(.56)
        return durations


def groups(record):
    sections = [[]]
    for row in record["samples"]:
        if sections[-1] and row[0] <= sections[-1][-1][0]:
            raise ValueError("nonmonotonic sample timestamps")
        if sections[-1] and row[0] - sections[-1][-1][0] >= 450000000:
            sections.append([])
        sections[-1].append(row)
    if len(sections) < len(TASKS) + 1:
        raise ValueError("insufficient idle boundaries " + str([len(x) for x in sections]))
    # Either startup or teardown can have extra idle gaps. Match the
    # complete sequence of phase durations, rejecting ambiguous traces.
    if len(TASKS) != len(record["durations"]) or min(record["durations"]) <= 0:
        raise ValueError("missing phase timings")
    matches = []
    for start in range(1, len(sections)-len(TASKS)+1):
        window = sections[start:start+len(TASKS)]
        if all(len(s) >= 200 and abs(s[-1][0]-s[0][0]-t) <= 15000000 + t*.05
               for s, t in zip(window, record["durations"])):
            matches.append(window)
    if len(matches) != 1:
        raise ValueError("could not isolate all phases from launch and teardown")
    output = {}
    for (name, _, items, count), samples in zip(TASKS, matches[0]):
        totals = apple.summarize({**record, "samples": samples})
        output[name] = dict(samples=len(samples), work=items*count, totals=totals,
                            span_ns=samples[-1][0]-samples[0][0])
    return output


def capture(work, dataset, app, kind, name, config, commands, results):
    folder = work / name
    folder.mkdir()
    trace, fifo, output = folder/"app.trace", folder/"stdin", folder/"stdout"
    toc, xml = folder/"toc.xml", folder/"samples.xml"
    options = folder/"options.json"
    options.write_text(json.dumps(config))
    os.mkfifo(fifo, 0o600)
    with (folder/"log").open("wb") as log:
        base = ["xcrun", "xctrace"]
        command = base + ["record", "--instrument", "CPU Counters", "--recording-options",
                          options, "--no-prompt", "--time-limit", "75s", "--output", trace,
                          "--launch", "--", work/"launch", app, fifo, output]
        try:
            with subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT) as recorder:
                durations = feed(fifo, recorder, output, dataset, commands, results)
                if recorder.wait(timeout=180):
                    raise RuntimeError("trace failed, see " + str(folder/"log"))
        finally:
            fifo.unlink(missing_ok=True)
        if output.read_bytes() != b"\x01" + b"".join(results):
            raise ValueError("trace output mismatch")
        for args, path in [(["--toc"], toc), (["--xpath",
                            '//trace-toc/run/data/table[@schema="counters-profile"]'], xml)]:
            subprocess.run(base+["export", "--input", trace, *args, "--output", path],
                           stdout=log, stderr=subprocess.STDOUT, check=True, timeout=240)
    record = apple.parse(app, kind, toc, xml)
    record["durations"] = durations
    with gzip.open(folder/"raw.json.gz", "wt") as out:
        json.dump(record, out)
    return record


def schedule(manifest):
    for i in range(manifest["rounds"]):
        for label in list(manifest["inputs"])[::1 if i % 2 == 0 else -1]:
            for kind in manifest["kinds"]:
                order = list(manifest["programs"])
                for name in order[i % 3:] + order[:i % 3]:
                    yield label, name, kind


def read_trace(work, manifest, trial, key, i):
    lab, name, kind = key
    expected = f"run-{i:03d}"
    stem = trial["folder"]
    if (key != (trial["input"], trial["program"], trial["kind"])
            or stem != expected and not (stem.startswith(expected + "-retry")
                                         and stem[len(expected)+6:].isdecimal())):
        raise ValueError("wrong trial order or duplicate trace")
    raw = work / stem / "raw.json.gz"
    if compare.metadata(raw) != trial["data"]:
        raise ValueError("trace changed " + str(raw))
    with gzip.open(raw, "rt") as f:
        record = json.load(f)
    toc = ET.parse(raw.parent / "toc.xml")
    if (record["sha256"] != manifest["programs"][name]["sha256"] or record["kind"] != kind
            or record["program"] != "kernels-" + name or record["attributes"] != apple.table(toc, kind)
            or toc.find(".//target/process").get("return-exit-status") != "0"
            or compare.metadata(raw.parent / "stdout") != manifest["inputs"][lab]["outputs"]):
        raise ValueError("target or results changed " + str(raw))
    return groups(record)


def audit(work, manifest):
    if (manifest["version"] != 2 or manifest["tasks"] != [list(t) for t in TASKS]
            or manifest["rounds"] < 1 or not manifest["inputs"] or not manifest["kinds"]
            or len(manifest["kinds"]) != len(set(manifest["kinds"]))
            or list(manifest["programs"]) != ["jal", "c", "tuned"]
            or manifest["requests"] != compare.sha(b"".join(map(b"".join, requests())))
            or any(v["size"] != compare.GIB for v in manifest["inputs"].values())):
        raise ValueError("inconsistent measurement plan")
    for name, info in manifest["programs"].items():
        if compare.metadata(work / ("kernels-" + name)) != {k: info[k] for k in ("bytes", "sha256")}:
            raise ValueError("program changed " + name)
    plan = list(schedule(manifest))
    if len(plan) != len(manifest["traces"]):
        raise ValueError("missing or extra traces")
    rows = [(key, read_trace(work, manifest, manifest["traces"][i], key, i)) for i, key in enumerate(plan)]
    result = {}
    for lab in manifest["inputs"]:
        result[lab] = {}
        for name in manifest["programs"]:
            result[lab][name] = {}
            for kind in manifest["kinds"]:
                key = (lab, name, kind)
                phases = [phases for k, phases in rows if k == key]
                by_task = result[lab][name][kind] = {}
                for task, _, _, _ in TASKS:
                    records = [s[task] for s in phases]
                    def median(values):
                        return round(statistics.median(values), 7)
                    per_unit = {event: median(t["totals"][event]/t["work"] for t in records)
                                for event in records[0]["totals"]}
                    by_task[task] = dict(samples=[t["samples"] for t in records], per_unit=per_unit)
    return {**manifest, "results": result}


def measure(args):
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise RuntimeError("collection requires macOS arm64 and Instruments CPU Counters")
    work = args.work.resolve()
    work.mkdir(parents=True, exist_ok=args.resume)
    options = apple.configurations()
    commands = requests()
    # Rebuild separately on resume. Compare all hashes before using the
    # original binaries, so a second invocation cannot overwrite them.
    with (tempfile.TemporaryDirectory(prefix="jal-trace-") if args.resume
          else contextlib.nullcontext(work)) as folder:
        build = Path(folder)
        subprocess.run([args.cc, "-O2", PMU/"launch.c", "-o", build/"launch"], check=True)
        paths, info = compare.compile_native(build, args, "kernels", compare.GIB, 160, 16)
        for binary in [build/"launch", *paths.values()]:
            if args.resume and compare.metadata(binary) != compare.metadata(work / binary.name):
                raise ValueError("binary mismatch " + binary.name)
        programs = {name: work / path.name for name, path in paths.items()}
    scripts = [HERE/"compare.py", HERE/"counters.py", PMU/"apple.py", PMU/"launch.c"]
    metadata = dict(version=2, rounds=args.rounds, kinds=args.kinds, tasks=[list(t) for t in TASKS],
                    host=platform.platform(), python=platform.python_version(),
                    cc=subprocess.check_output([args.cc, "--version"], text=True).splitlines()[0],
                    cpu=subprocess.check_output(["sysctl", "-n", "machdep.cpu.brand_string"], text=True).strip(),
                    scripts={p.name: compare.metadata(p) for p in scripts},
                    compiler=compare.metadata(args.compiler), stdlib=compare.metadata(args.stdlib),
                    requests=compare.sha(b"".join(map(b"".join, commands))),
                    programs=info, inputs={}, traces=[])
    data, responses = {}, {}
    for spec in args.input:
        label, _, filename = spec.partition("=")
        if not label or not filename or label in data:
            raise ValueError("use unique LABEL=FILE inputs")
        dataset = compare.dataset_info(label, Path(filename), None)
        if dataset["size"] != compare.GIB:
            raise ValueError("expected exactly 1 GiB")
        data[label] = dataset
        print("checking responses", label, flush=True)
        replies, checks = answers(programs["tuned"], dataset, commands)
        for name in ("jal", "c"):
            if answers(programs[name], dataset, commands) != (replies, checks):
                raise ValueError("unprofiled validation failed " + name)
        responses[label] = replies
        payload = b"\x01" + b"".join(replies)
        metadata["inputs"][label] = {**{k: v for k, v in dataset.items() if k != "path"},
                                     "checks": checks,
                                     "outputs": dict(bytes=len(payload), sha256=compare.sha(payload))}

    manifest = work / "manifest.json"
    if args.resume:
        previous = json.loads(manifest.read_text())
        metadata["traces"] = previous["traces"]
        if metadata != previous or list(metadata["inputs"]) != list(previous["inputs"]):
            raise ValueError("measurement plan or inputs changed")
    else:
        manifest.write_text(json.dumps(metadata, indent=2)+"\n")
    for i, key in enumerate(schedule(metadata)):
        if i < len(metadata["traces"]):
            read_trace(work, metadata, metadata["traces"][i], key, i)
            continue
        label, name, kind = key
        base = stem = f"run-{i:03d}"
        retry = 0
        for attempt in range(3):
            while (work / stem).exists():
                retry += 1
                stem = base + f"-retry{retry}"
            print(stem, label, name, kind, flush=True)
            record = capture(work, data[label], programs[name], kind, stem, options[kind],
                             commands, responses[label])
            try:
                values = groups(record)
            except ValueError as error:
                print("rejected trace", error, flush=True)
                if attempt == 2:
                    raise
                continue
            break
        raw = work / stem / "raw.json.gz"
        metadata["traces"].append(dict(folder=stem, input=label, program=name,
                                       kind=kind, data=compare.metadata(raw)))
        temp = manifest.with_suffix(".tmp")
        temp.write_text(json.dumps(metadata, indent=2)+"\n")
        temp.replace(manifest)
        print("phase samples", *(x["samples"] for x in values.values()), flush=True)
        if not args.keep:
            shutil.rmtree(raw.parent / "app.trace")
            (raw.parent / "samples.xml").unlink()
    if (metadata["compiler"] != compare.metadata(args.compiler)
            or metadata["stdlib"] != compare.metadata(args.stdlib)):
        raise ValueError("build changed during capture")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--compiler", type=Path, default=compare.ROOT/"bin/jalc")
    p.add_argument("--stdlib", type=Path, default=compare.ROOT/"stdlib/Std.jalpkg")
    p.add_argument("--cc", default="clang")
    p.add_argument("--input", action="append", default=[], metavar="LABEL=FILE")
    p.add_argument("--work", required=True, type=Path, help="new directory outside the source tree")
    p.add_argument("--rounds", type=int, default=3)
    p.add_argument("--kinds", choices=list(apple.EVENTS), nargs="+", default=["memory", "stalls"])
    p.add_argument("--keep", action="store_true", help="retain large Instruments traces and XML")
    mode = p.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="verify an existing collection")
    mode.add_argument("--resume", action="store_true", help="continue an interrupted collection")
    p.set_defaults(tag=b"Rm", previous=None, previous_stdlib=None, previous_only=False)
    args = p.parse_args()
    if not args.check:
        if (not args.input or args.rounds < 1 or len(set(args.kinds)) != len(args.kinds)
                or args.work.exists() != args.resume or args.work.resolve() == compare.ROOT
                or args.resume and not (args.work / "manifest.json").is_file()
                or (args.work / "counters-summary.json").exists()
                or compare.ROOT in args.work.resolve().parents):
            p.error("supply inputs, unique events and a new or resumable work directory outside the checkout")
        measure(args)
    report = audit(args.work, json.loads((args.work/"manifest.json").read_text()))
    out = args.work/"counters-summary.json"
    if not args.check:
        out.write_text(json.dumps(report, indent=2)+"\n")
    elif json.loads(out.read_text()) != report:
        raise ValueError("summary differs")
    print("verified", len(report["traces"]), "traces,", len(TASKS), "phases each")


if __name__ == "__main__":
    main()
