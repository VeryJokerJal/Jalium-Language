#!/usr/bin/env python3
"""Compile and execute semantic reconstructions of R01–R17 on the same host.

All outputs are checked before reporting measurements. The static cases
measure process startup plus execution, not sustained arithmetic throughput.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
from statistics import median
import subprocess
import sys
import tempfile
import time

LAUNCHER = "fork/exec" if sys.platform == "linux" else "posix_spawn"
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CASES = ROOT / "tests" / "community"
HOSTS = {("Darwin", "arm64"): "m", ("Darwin", "x86_64"): "d",
         ("Linux", "x86_64"): "l", ("Linux", "aarch64"): "a"}


def process(meter, cmd, data=b"", env=None, image=None):
    report = subprocess.run([meter, *cmd], input=data, capture_output=True,
                            env=env, check=True, timeout=60)
    code, elapsed, peak = map(int, report.stderr.split())
    output = report.stdout
    if image is not None and code == 0:
        # The compiler produces the final executable in memory. Include
        # saving and setting its mode, just as the C linker does.
        start = time.perf_counter_ns()
        with image.open("xb") as file:
            file.write(output)
        image.chmod(0o700)
        elapsed += time.perf_counter_ns() - start
        output = b""
    return code, output, elapsed, peak * (1 if sys.platform == "darwin" else 1024)


def build_meter(cc, directory):
    meter = directory / "meter"
    subprocess.run([cc, "-O2", "-pipe", HERE / "meter.c", "-o", meter], check=True,
                   env=dict(os.environ, TMPDIR=str(directory)))
    return meter


def require(id_, actual, wanted):
    if actual != wanted:
        raise RuntimeError(f"{id_}: {str(actual)[:260]} expected {str(wanted)[:160]}")


def ordered(n, peer):
    return (peer, "Jalium") if n % 2 else ("Jalium", peer)


def measure(options, cc, tag, flags, directory):
    expected = json.loads((CASES / "expected.json").read_text())
    if options.dynamic:
        sys.path.insert(0, str(HERE))
        import dynamic
        import random
    peer = "Kaula" if options.kaulac else "C"
    if options.kaulac:
        io = (HERE / "kaula/frames.kl").read_bytes()
    else:
        source = "dynamic.c" if options.dynamic else "reference.c"
        c_src = (HERE / ("stream.c" if options.coalesce else source)).read_bytes()
    env = dict(os.environ, TMPDIR=str(directory))
    meter = build_meter(cc, directory)
    rows = []
    cases = [7, 8, 15] if options.dynamic else range(1, 18)
    suffix = "-stream" if options.coalesce else ""
    for i in ([15] if options.coalesce else cases):
        id_ = f"R{i:02}"
        test = expected[id_]
        folder = HERE if options.dynamic else CASES
        src = (folder / (id_ + suffix + ".jal")).read_bytes()
        images = {lang: directory / (lang + id_) for lang in ordered(i, peer)}
        if options.kaulac:
            # Compiler inputs are prepared before timing. Do not include
            # creation of a harness source or the observer in either build.
            path = images[peer].with_suffix(".kl")
            path.write_bytes(io + b"\n" + (HERE / "kaula" / f"batch{i:02}{suffix}.kl").read_bytes())
        samples = {lang: dict(build_ns=[], build_rss=[], run_ns=[], run_rss=[]) for lang in images}
        for trial in range(options.builds):
            for lang in ordered(i + trial, peer):
                exe = images[lang]
                exe.unlink(missing_ok=True)
                error = lang == "Jalium" and "diagnostic" in test
                if lang == "Jalium":
                    result = process(meter, [options.jalc], b"R" + tag + src, env, exe)
                elif options.kaulac:
                    args = [options.kaulac, "-cc", options.cc, *flags, "-output-dir", directory, path]
                    result = process(meter, args, env=env)
                    if result[0]:
                        raise RuntimeError(f"{id_} Kaula build failed: {result[1][:700]!r}")
                else:
                    args = [cc, *flags, f"-DCASE={i}", "-x", "c", "-", "-o", str(exe)]
                    result = process(meter, args, c_src, env)
                status, out, ns, rss = result
                require(id_ + " " + lang + " build", status, test["status"] if error else 0)
                if error:
                    require(id_ + " diagnostic", out, b"Jalium line 2: integer overflow\n")
                    require(id_ + " failed build left an image", exe.exists(), False)
                else:
                    if lang != "Kaula":
                        require(id_ + " " + lang + " build output", out, b"")
                    require(id_ + " " + lang + " executable", os.access(exe, os.X_OK), True)
                samples[lang]["build_ns"].append(ns)
                samples[lang]["build_rss"].append(rss)
        if options.dynamic:
            rng = random.Random(options.seed + i)
            for session in range(options.sessions):
                pair = {k: images[k] for k in ordered(i + session, peer)}
                current = {k: {} for k in pair}
                dynamic.exercise(id_, pair, current, options.seed + 100 + i + 1000 * session,
                                 options.runs, options.stream_runs, options.frames, options.resident_rss)
                for lang, fields in current.items():
                    for name, values in fields.items():
                        samples[lang].setdefault(name, []).extend(values)
        for trial in range(options.runs + 1):
            data, answer = dynamic.packet(id_, rng) if options.dynamic else (b"", None)
            for lang in ordered(i + trial, peer):
                exe = images[lang]
                if lang == "Jalium" and "diagnostic" in test:
                    continue
                status, out, ns, rss = process(meter, [exe], data)
                # R16 accepts the language's specified overflow behavior.
                wanted = (0, b"44\n") if i == 16 else (test["status"], test["stdout"].encode())
                require(id_ + " " + lang + " run", (status, out),
                        (0, answer) if options.dynamic else wanted)
                if trial:  # exclude the first launch and any first-use validation
                    samples[lang]["run_ns"].append(ns)
                    samples[lang]["run_rss"].append(rss)
        for lang in images:
            exe = images[lang]
            samples[lang]["bytes"] = exe.stat().st_size if exe.exists() else None
        rows.append(dict(id=id_, task=test["name"], samples=samples))
    return rows


def summary(rows, peer="C"):
    # Do not treat a rejected program as a zero-byte executable.
    comparable = [r for r in rows if r["samples"]["Jalium"]["bytes"] is not None]
    result = {}
    for key in comparable[0]["samples"][peer]:
        stats = {"Jalium": [], peer: []}
        for row in comparable:
            for lang in stats:
                sample = row["samples"][lang][key]
                stats[lang].append(sample if key == "bytes" else median(sample))
        wins = sum(a < b for a, b in zip(stats["Jalium"], stats[peer]))
        ties = sum(a == b for a, b in zip(stats["Jalium"], stats[peer]))
        result[key] = {"Jalium": median(stats["Jalium"]), peer: median(stats[peer]),
                       "wins": wins, "ties": ties, "losses": len(comparable) - wins - ties}
    return result


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--jalc", type=Path, default=ROOT / "bin" / "jalc")
    cli.add_argument("--cc", default="clang" if sys.platform == "darwin" else "gcc")
    cli.add_argument("--kaulac", type=Path, help="Linux --dynamic only, compare to Kaula release")
    cli.add_argument("--builds", type=int, default=3)
    cli.add_argument("--runs", type=int, default=11)
    cli.add_argument("--json", action="store_true", help="include raw measurements on stdout")
    cli.add_argument("--dynamic", action="store_true", help="R07/R08/R15, 256 fresh inputs per batch")
    cli.add_argument("--coalesce", action="store_true",
                     help="with --dynamic, compare two-frame buffers for R15 only")
    cli.add_argument("--resident-rss", action="store_true", help="sample RSS after the last batch")
    cli.add_argument("--sessions", type=int, default=1, help="independent process pairs for --dynamic")
    cli.add_argument("--seed", type=int, default=20261223)
    cli.add_argument("--stream-runs", type=int, default=11, help="multi-batch samples for --dynamic")
    cli.add_argument("--frames", type=int, default=64, help="256-input batches per stream")
    opts = cli.parse_args()
    if opts.coalesce and not opts.dynamic:
        cli.error("--coalesce needs --dynamic")
    if opts.kaulac:
        opts.kaulac = opts.kaulac.resolve()
        if not opts.dynamic or sys.platform != "linux" or not opts.kaulac.is_file():
            cli.error("--kaulac needs --dynamic and a prebuilt Kaula compiler on Linux")
    if (opts.sessions != 1 or opts.resident_rss) and not opts.dynamic:
        cli.error("--sessions and --resident-rss need --dynamic")
    opts.jalc = opts.jalc.resolve()
    host = platform.system(), platform.machine()
    cc = shutil.which(opts.cc)
    if host not in HOSTS or not cc or not opts.jalc.is_file():
        cli.error("requires an ARM64/x64 macOS or Linux host, bin/jalc and a C compiler")
    if min(opts.builds, opts.runs, opts.frames, opts.sessions) <= 0 or opts.stream_runs < 0:
        cli.error("positive counts required, --stream-runs may be zero")
    cc = os.path.abspath(cc)
    flags = ["-std=c11", "-O3", "-pipe", "-Wall", "-Wextra", "-Werror"]
    flags.append("-mcpu=native" if host[1] in ("aarch64", "arm64") else "-march=native")
    flags.append("-Wl,-x" if host[0] == "Darwin" else "-s")
    peer = "Kaula" if opts.kaulac else "C"
    if opts.kaulac:
        flags = ["-no-cache", "-release"]
    with tempfile.TemporaryDirectory(prefix="jalium-community-") as d:
        rows = measure(opts, cc, HOSTS[host].encode(), flags, Path(d))
    result = dict(host=host, launcher=LAUNCHER, coalesce=opts.coalesce,
                  jalc_sha256=hashlib.sha256(opts.jalc.read_bytes()).hexdigest(),
                  cc=subprocess.check_output([cc, "--version"], text=True).splitlines()[0],
                  flags=flags, builds=opts.builds, runs=opts.runs, dynamic=opts.dynamic,
                  seed=opts.seed if opts.dynamic else None, summary=summary(rows, peer), rows=rows,
                  sessions=opts.sessions if opts.dynamic else None,
                  frames=opts.frames if opts.dynamic else None, resident_rss=opts.resident_rss,
                  stream_runs=opts.stream_runs if opts.dynamic else None)
    if opts.kaulac:
        result.update(kaulac_sha256=hashlib.sha256(opts.kaulac.read_bytes()).hexdigest(), release=True)
    if opts.json:
        print(json.dumps(result, indent=2))
    else:
        if opts.dynamic:
            print("/".join(r["id"] for r in rows), "passed. Each batch has 256 inputs.")
            for row in rows:
                for key in ("batch_ns", "stream_batch_ns"):
                    if key in row["samples"][peer]:
                        print(row["id"], key, {k: median(v[key]) for k, v in row["samples"].items()})
        else:
            print("Jalium and C passed 17/17. Metrics for 16 executable pairs.")
        print("Medians of per-task medians. Run includes process startup. RSS is per child.")
        for name, values in result["summary"].items():
            print(name, values)


if __name__ == "__main__":
    main()
