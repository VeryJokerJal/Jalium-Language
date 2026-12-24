#!/usr/bin/env python3
"""Measure full streams separately from in-memory batches of the same edits.

Pipe mode uses the byte-identical 100k-line program. In resident mode only
the driver changes. Stage a batch of independent complete records before a
one-byte start signal, and read all answers after the completion signal.
All modes check the same input bytes and every answer against the scalar
oracle. Multiple workers run separate copies of one identical executable.
"""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import json
import math
import os
from pathlib import Path
import platform
import random
import struct
import subprocess
import sys
import threading
import time

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT/"tools"))
import compare_wire as wire
from compare import cpp_options, finish, save_image, target
from compare_affine import build_comparison


def resident_source(jal, batch):
    # Preserve the hashed object program and replace just the outer loop.
    size = batch * wire.N
    end = jal.index(b"main [pos = 0]")
    extra = f"buffer payload[{size}]; buffer result[{batch*4}]; ".encode()
    driver = f"""main [round=0] = {{
        got = read into payload[0..{size}];
        got == 0 => 0;
        got != {size} => 65;
        write 1;
        read != 1 => 65;
        each i < {batch} {{
            start = i*23688;
            copy payload[start..start+23688] into wire[0];
            v = Stage20.p46(7)?;
            result[i*4:le32] -> v;
        }}
        write 2;
        read != 2 => 65;
        write from result[0..{batch*4}];
        next round+%1;
    }}"""
    return extra + jal[:end] + driver.replace("\n", " ").encode() + b"\n"


def cpp_source(text, batch):
    # The single-record C++ implementations retain their private scratch.
    # Keep the scope and the lifetime of all precomputed vectors unchanged.
    init = "setup();" if "void setup()" in text else ""
    return (text[:text.index("static bool report(")] + f"""
constexpr int batch = {batch};
alignas(64) static unsigned char payload[batch][sizeof(wire)];
static U result[batch];
int main() {{
    {init}
    for (;;) {{
        unsigned pos = 0;
        while (pos < sizeof(payload)) {{
            auto n = read(0, reinterpret_cast<char*>(payload) + pos, sizeof(payload)-pos);
            if (n <= 0) return n || pos ? 65 : 0;
            pos += n;
        }}
        unsigned char go = 1;
        if (write(1,&go,1)!=1 || read(0,&go,1)!=1 || go!=1) return 65;
        for (unsigned i=0; i<batch; ++i) {{
            __builtin_memcpy(wire,payload[i],sizeof(wire));
            result[i]=transform();
        }}
        go = 2;
        if (write(1,&go,1)!=1 || read(0,&go,1)!=1 || go!=2) return 65;
        pos=0;
        while (pos<sizeof(result)) {{
            auto n = write(1,reinterpret_cast<char*>(result)+pos,sizeof(result)-pos);
            if (n<=0) return 73;
            pos+=n;
        }}
    }}
}}
""").encode()


def x64_candidates(batch, widths):
    source = (HERE/"batches-x64.cpp").read_bytes()
    variants = {}
    for lanes in widths:
        for streams in range(1, 5):
            if batch < lanes or lanes * streams >= batch + lanes:
                continue
            config = f"#define RECORDS {batch}\n#define LANES {lanes}\n#define STREAMS {streams}\n"
            for signed, label in ((0, ""), (1, "signed-")):
                key = f"cpp-{label}{lanes}x{streams}"
                variants[key] = (config + f"#define SIGNED_CARRY {signed}\n").encode() + source
    return variants


def binaries(cxx, jal, batch, channel):
    resident = channel == "resident"
    manual = (HERE/"compact.cpp").read_text()
    candidates = {"cpp-predict": "#define PACKED\n" + manual}
    if target() == "macos-arm64":
        candidates["cpp-planes"] = (HERE/"planes.cpp").read_text()
    if resident:
        jal = resident_source(jal, batch)
    if jal.count(b"\n") != wire.LINES:
        raise ValueError("unexpected line count")
    cpp = {key: cpp_source(s, batch) if resident else s.encode() for key, s in candidates.items()}
    if resident and target().endswith("arm64"):
        for streams in (1, 2, 3, 4):
            if batch >= 16 and 16*streams < batch+16:
                constants = f"#define RECORDS {batch}\n#define STREAMS {streams}\n".encode()
                cpp[f"cpp-batch{streams}"] = constants + (HERE/"batches.cpp").read_bytes()
    x64 = resident and batch >= 16 and target().endswith("x64")
    if x64:
        # Match the exact CPU options used to build the C++ alternatives.
        # Older CPUs can run the scalar controls without SSSE3 or AVX2.
        macros = subprocess.check_output([cxx, *cpp_options(), "-dM", "-E", "-x", "c++", "-"], input=b"")
        widths = [n for n, key in ((16, b"__SSSE3__"), (32, b"__AVX2__")) if key in macros]
        cpp["cpp-compact"] = cpp_source(manual, batch)
        cpp.update(x64_candidates(batch, widths))
    info, paths = build_comparison(cxx, "wire", jal, cpp, product_group="wire-"+channel)
    if x64:
        info["x64_lanes"] = widths
    info["source_bytes"] = len(jal)
    # A second control retains the single-record optimizations. The
    # compilation with every pass active must agree across both hosts.
    if resident and batch >= 16 and (x64 or target().endswith("arm64")):
        control = json.loads(subprocess.check_output(
            ["node", ROOT/"tools/call-wasm.mjs", "--batch-control", target()], input=jal))
        if control["native_sha256"] != info["products"]["jalium"]["sha256"]:
            raise RuntimeError("native compiler disagrees with self-hosted Wasm compiler")
        image = base64.b64decode(control["executable"], validate=True)
        path = ROOT/"bin/compare-wire-resident-single"
        save_image(path, image)
        info["products"]["single"] = dict(sha256=wire.digest(image), size=len(image))
        info["single_control_wasm_sha256"] = control["control_sha256"]
        paths["single"] = path
    return info, paths


def send(task):
    child, records = task
    if child.stdin.write(records) != len(records):
        raise RuntimeError("incomplete batch")
    child.stdin.flush()


def token(child, code):
    if child.stdout.read(1) != code:
        raise RuntimeError("invalid handshake")


def exchange(children, rows, answers, pool, resident):
    # At most 256 lines (2,816 bytes) per output pipe in stream mode.
    # A reader runs concurrently for each writer, even with tiny pipes.
    clock = time.perf_counter_ns
    if resident:
        for child, part in zip(children, rows):
            send((child, part))
            token(child, b"\1")
        start = clock()
        for child in children:
            send((child, b"\1"))
        for child in children:
            token(child, b"\2")
        elapsed = clock()-start
        for child in children:
            send((child, b"\2"))
        replies = [child.stdout.read(len(want)) for child, want in zip(children, answers)]
    else:
        start = clock()
        pending = [pool.submit(send, item) for item in zip(children, rows)]
        replies = [child.stdout.read(len(want)) for child, want in zip(children, answers)]
        for future in pending:
            future.result()
        elapsed = clock()-start
    if replies != answers:
        raise ValueError("reply mismatch")
    return elapsed


def measure(path, chunks, width, batch, resident, timeout=60):
    children = []
    times, peak, cpu = [], [], []
    expired = threading.Event()

    def stop_children():
        # A stalled reader can also block the writer at pool shutdown.
        expired.set()
        for child in children:
            if child.returncode is None:
                child.kill()

    watchdog = threading.Timer(timeout, stop_children)
    try:
        for _ in range(width):
            children.append(subprocess.Popen([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE))
        watchdog.start()
        with ThreadPoolExecutor(max_workers=width) as pool:
            for i in range(-width, len(chunks)-1, width):
                group = [chunks[0]]*width if i < 0 else chunks[i+1:i+width+1]
                parts = [g[0] for g in group]
                answers = [g[1 if resident else 2] for g in group]
                elapsed = exchange(children, parts, answers, pool, resident)
                if i >= 0:
                    times.append(elapsed)
        for child in children:
            child.stdin.close()
            if child.stdout.read(1):
                raise ValueError("extra output")
        # No more pipe operations. Avoid polling a PID concurrently with wait4.
        watchdog.cancel()
        watchdog.join()
        if expired.is_set():
            raise TimeoutError(str(path))
        for child in children:
            profile = {}
            peak.append(finish(child, profile))
            cpu.append(profile["cpu_ms"])
    except Exception as exc:
        if expired.is_set():
            raise TimeoutError(f"{path} did not complete in {timeout:g} s") from exc
        raise
    finally:
        watchdog.cancel()
        if watchdog.is_alive():
            watchdog.join()
        for child in children:
            if child.returncode is None:
                child.kill()
                child.wait()
            child.stdin.close()
            child.stdout.close()
    return dict(times_ns=times, per_record_ns=sum(times)/((len(chunks)-1)*batch),
                child_peak_bytes=peak, child_cpu_ms_with_warmup=cpu,
                checked=batch*(len(chunks)-1), warmup_checked=batch*width)


def cases(seed, size, count, steps):
    data = random.Random(seed).randbytes(wire.N*size*(count+1))
    view = memoryview(data)
    chunks = []
    for j in range(count+1):
        part = view[j*wire.N*size:(j+1)*wire.N*size]
        lines = [wire.answer(steps, part[i*wire.N:(i+1)*wire.N]) for i in range(size)]
        chunks.append((part, b"".join(struct.pack("<I", int(line)) for line in lines), b"".join(lines)))
    return chunks, wire.digest(data), wire.digest(b"".join(t[2] for t in chunks))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--channel", choices=("pipe","resident","both"), default="both")
    parser.add_argument("--workers", type=int, nargs="+", default=[1,2,4,6])
    parser.add_argument("--batch", type=int, default=128)
    parser.add_argument("--rounds", type=int, default=5)
    parser.add_argument("--groups", type=int, help="must be divisible by each worker count")
    parser.add_argument("--seed", type=int)
    parser.add_argument("--timeout", type=float, default=60, help="seconds per trial")
    parser.add_argument("--cxx", default=os.environ.get("CXX","clang++"))
    args = parser.parse_args()
    if not math.isfinite(args.timeout) or args.timeout <= 0:
        parser.error("timeout must be a positive finite number")
    widths = args.workers
    if (not 1 <= args.batch <= 256 or args.rounds < 1 or min(widths)<1 or max(widths)>32 or
            len(widths) != len(set(widths)) or 1 not in widths):
        parser.error("batch 1..256, positive rounds, distinct worker counts 1..32 including 1")
    groups = math.lcm(*widths) if args.groups is None else args.groups
    if groups <= 0 or any(groups%w for w in widths) or (groups+1)*args.batch*wire.N > 512*1024**2:
        parser.error("groups must be a multiple of each worker count with no more than 512 MiB input")
    jal = wire.source()
    steps = wire.instructions(jal)
    channels = ["pipe","resident"] if args.channel=="both" else [args.channel]
    tests, output = [], {}
    expected_compiler = wire.digest((ROOT/"bin/jalc").read_bytes())
    for channel in channels:
        info, paths = binaries(args.cxx, jal, args.batch, channel)
        if info["compiler_sha256"] != expected_compiler:
            raise RuntimeError("compiler changed")
        output[channel] = info
        tests.extend((channel, name, path, w) for name, path in paths.items() for w in widths)
    seed = int.from_bytes(os.urandom(8),"little") if args.seed is None else args.seed
    trials = []
    for r in range(args.rounds):
        chunks, inputs, answers = cases(seed+r, args.batch, groups, steps)
        row = dict(seed=seed+r, input_sha256=inputs, output_sha256=answers, samples=[])
        random.Random(seed+r+args.rounds).shuffle(tests)
        for channel, name, path, width in tests:
            if wire.digest(path.read_bytes()) != output[channel]["products"][name]["sha256"]:
                raise RuntimeError("unexpected product change")
            sample = measure(path, chunks, width, args.batch, channel=="resident", args.timeout)
            row["samples"].append(dict(channel=channel, name=name, workers=width, **sample))
        trials.append(row)
        del chunks
    summary = {}
    for channel, name, path, width in sorted(tests):
        selected = [s for t in trials for s in t["samples"]
                    if (s["channel"],s["name"],s["workers"]) == (channel,name,width)]
        data = dict(ns=wire.distribution([s["per_record_ns"] for s in selected]),
                    peak_child_bytes=max(max(s["child_peak_bytes"]) for s in selected),
                    sum_of_peaks_bytes=max(sum(s["child_peak_bytes"]) for s in selected),
                    checked=sum(s["checked"] for s in selected))
        summary.setdefault(channel,{}).setdefault(name,{})[width] = data
    for result in summary.values():
        for name, widths_data in result.items():
            for width, sample in widths_data.items():
                dt = sample["ns"]["median"]
                sample["speedup_vs_same_workers"] = result["ordinary"][width]["ns"]["median"]/dt
                sample["speedup_vs_one_worker_control"] = result["ordinary"][1]["ns"]["median"]/dt
                if "single" in result:
                    sample["speedup_vs_single_lowering"] = result["single"][width]["ns"]["median"]/dt
    if wire.digest((ROOT/"bin/jalc").read_bytes()) != expected_compiler:
        raise RuntimeError("compiler changed while measuring")
    print(json.dumps(dict(args=vars(args), system=platform.platform(), seed=seed,
                          groups=groups, record_bytes=wire.N, source_sha256=wire.digest(jal),
                          builds=output, trials=trials, summary=summary), separators=(",",":")))


if __name__ == "__main__":
    main()
