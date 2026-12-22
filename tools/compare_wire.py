#!/usr/bin/env python3
"""Time 23,688 independent bytes per request in a 100,000-line object program.

Both application generators preserve the original, byte-identical source.
The compact C++ alternatives take the same bytes, one record at a time.
Source, input streams, the independent oracle and controls stay in memory.
"""
import argparse
import hashlib
import json
import math
import os
import platform
import random
import re
import statistics
import subprocess
import sys
import struct
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from compare import ROOT, MASK, build, cpp_options, finish, measure, measured_process, rss_method, target
from compare_affine import build_comparison

SAVED_CONTROL = "404cfa24ca5c4f19776e7c9f4472fe6dcecd803b5c6d0e28b19b90a770126749"
N = 23_688
LINES = 100_000
ORIGINAL = {
    "jalium": "83eedbb10f5856e6e7574481625d160031230ca383d51db1300cd04f3aa8f013",
    "cpp-source": "6a140cc1a7ab84f3d25f8a90d069d3f0dcc4fabd341b07e68dee220ba97311d4",
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def original(key, text):
    data = text.encode()
    if data.count(b"\n") != LINES or digest(data) != ORIGINAL[key]:
        raise RuntimeError("source drift in " + key + ", got " + digest(data))
    return data


def source():
    data = measure.project_source(LINES, True, reels=True, wrapping=True)[0]
    lines = data.decode().splitlines()
    at = 0
    for i, line in enumerate(lines):
        if line.startswith("edit reel."):
            lines[i] = re.sub(r"v \+% \d+", f"v +% wire[{at}]", line)
            lines[i+1] = lines[i+1][:-1] + f" +% wire[{at}];"
            at += 1
    if at != N:
        raise RuntimeError("wrong number of dynamic edits")
    lines[0] = "buffer wire[23688]; " + lines[0]
    lines[-1] = ("main [pos = 0] = { got = read into wire[pos..23688]; got == 0 => pos; "
                 "end = pos + got; end < 23688 => next end; print Stage20.p46(7)?; next 0; }")
    return original("jalium", "\n".join(lines) + "\n")


# Keep the original translation including its whitespace and the order
# of checked returns. Faster same-task implementations live in benchmarks.
def cpp_source(jal):
    text = jal.decode()
    body = text[text.index("module Stage"):text.index("main [")]
    for old, new in [("+%", "+"), ("-%", "-"), ("*%", "*"), ("?", ""), ("edit reel.", "reel."),
                     ("v -> ", "v = "), ("v := ", "u v = "), ("\nv;", "\nreturn v;")]:
        body = body.replace(old, new)
    prelude = '''extern "C" { long read(int,void*,unsigned long);int printf(const char*,...),fflush(void*);void exit(int);}
typedef unsigned u; static unsigned char wire[23688];
typedef struct {u value,a,b,c,d,e,f,g;} Batch;
typedef struct {u start,frames,ticks,stride,free;} Reel;
'''
    methods = '''static inline u first(Reel* r){return start;} static inline u count(Reel* r){return frames;} static inline u available(Reel* r){return free;}
static inline void resize(Reel* r,u n){u t=start+frames*ticks,b=free+frames*stride;
if(n*stride>b) exit(52);if(n*ticks>t) exit(51);
start=t-n*ticks;free=b-n*stride;frames=n;}
static inline void trim(Reel* r,u at){u t=start+frames*ticks;if(at>t||(t-at)%ticks!=0)exit(51);resize(r,(t-at)/ticks);}
static inline void reserve(Reel* r,u n){u b=free+frames*stride;if(n>b||(b-n)%stride!=0)exit(52);resize(r,(b-n)/stride);}
'''
    prelude += re.sub(r"\b(start|frames|ticks|stride|free)\b", r"r->\1", methods)
    end = ('int main(void){u pos=0;for(;;){long got=read(0,wire+pos,23688-pos);'
           'if(got<=0)return pos;pos+=got;if(pos==23688){printf("%u\\n",Stage20_p46(7));fflush(0);pos=0;}}}')
    output = []
    for line in body.splitlines():
        if line.startswith("module Stage"):
            stage = line.split()[1] + "_"
            output.append("")
            continue
        if line == "}" and output[-1] == "}":
            output.append("")
            continue
        line = re.sub(r"Stage(\d+)\.", r"Stage\1_", line)
        line = re.sub(r"\b(bias|p\d+)\(", lambda m: stage + m[0], line)
        line = line.replace("(s:Data.Batch) = ", "(Batch s) {return ").replace("s.g * 117649);", "s.g * 117649);}")
        if line.startswith(stage):
            line = "static u " + line.replace("(arg) = {", "(u arg) {")
        line = line.replace("reel := Reel", "Reel reel = Reel").replace("Data.Batch", "Batch")
        line = re.sub(r"reel\.(count|available|first)\(\)", r"\1(&reel)", line)
        line = re.sub(r"reel\.(trim|resize|reserve)\(", r"\1(&reel,", line)
        if "Batch(" in line:
            line = line.replace("Batch(", "Batch{").replace("6));", "6});")
        output.append(line.replace("Reel(100,15,4,3,15)", "{100,15,4,3,15}"))
    result = prelude + "\n".join(output) + "\n" + end + "\n"
    return original("cpp-source", result.replace(";", ";\n", LINES - result.count("\n")))


def instructions(jal):
    # Read actual constants back out of the hashed program. The checker
    # knows neither the period nor any of the optimizer's transition maps.
    steps = []
    for line in jal.decode().splitlines():
        if "v := bias(" in line:
            steps.append((0, 256 * sum(i * 7**i for i in range(7))))
        elif "v -> (v ^ reel.count()" in line:
            steps.append((1, int(re.search(r"\+% (\d+)", line)[1])))
        elif line.startswith("v -> (v ^ "):
            steps.append((2, tuple(map(int, re.findall(r"\d+", line)))))
    if sum(op == 1 for op, _ in steps) != N:
        raise RuntimeError("oracle disagreeing on number of input bytes")
    return steps


def answer(steps, record):
    if len(record) != N:
        raise ValueError("truncated record")
    v = 7
    pos = 0
    for op, literal in steps:
        if op == 1:
            x = record[pos]
            pos += 1
            frames = ((v+x) & 15) + 1
            start = 160 - 4*frames
            free = 60 - 3*frames
            v = (((v ^ frames) + literal + x) ^ start ^ free) & MASK
        elif op == 2:
            v = ((v ^ literal[0]) + literal[1]) & MASK
        else:
            v = (v + literal) & MASK
    return f"{v}\n".encode()


def distribution(values):
    data = sorted(values)
    return {"n": len(data), "median": statistics.median(data),
            "p95": data[math.ceil(.95*len(data))-1], "min": data[0], "max": data[-1]}


def vector_comparator(cxx):
    if target() == "macos-arm64":
        return True
    if target() != "linux-arm64":
        return False
    macros = subprocess.check_output([cxx, "-mcpu=native", "-dM", "-E", "-x", "c++", "-"], input=b"")
    return all(b"#define __ARM_FEATURE_" + key + b" 1" in macros.splitlines()
               for key in (b"AES", b"SHA3"))


def compile_all(args, jal):
    binaries = ROOT / "bin"
    compiler = binaries / "jalc"
    manual = (ROOT / "benchmarks/wire/compact.cpp").read_bytes()
    cpp = {"cpp-compact": manual, "cpp-predict": b"#define PACKED\n" + manual}
    if vector_comparator(args.cxx):
        cpp["cpp-planes"] = (ROOT / "benchmarks/wire/planes.cpp").read_bytes()
    if not args.skip_source_cpp:
        cpp["cpp-source"] = cpp_source(jal)
    info, paths = build_comparison(args.cxx, "wire", jal, cpp)
    info["rss_method"] = rss_method()
    paths["jalium-dev"] = binaries / "compare-wire-jalium-dev"
    products = info["products"]
    if target() == "macos-arm64":
        info["matches_saved_control"] = products["ordinary"]["sha256"] == SAVED_CONTROL
    if args.saved_control:
        path = binaries / "compare-dynamic-wire-jalium"
        if (target() != "macos-arm64" or path.is_symlink() or not path.is_file()
                or digest(path.read_bytes()) != SAVED_CONTROL):
            raise RuntimeError("expected the unmodified saved macOS arm64 control")
        paths["saved"] = path
        products["saved"] = {"sha256": SAVED_CONTROL, "size": path.stat().st_size}
    if args.pipe_control:
        # This separate diagnostic copies the original record framing
        # and prints only word zero. Never credit it with an edit.
        tail = jal.split(b"main [pos = 0]", 1)[1].replace(b"Stage20.p46(7)?", b"wire[0:le32]")
        unit = b"buffer wire[23688]; main [pos = 0]" + tail
        path = binaries / "compare-wire-pipe"
        measurement = build(path, "jalium", unit, compiler, [])
        measurement["source_sha256"] = digest(unit)
        measurement["source"] = unit.decode()
        info["pipe_control"] = measurement
        paths["pipe"] = path
    for key in ("jalium-dev", "jalium", *cpp):
        samples = [products[key].copy()] if key in products else []
        is_cpp = key in cpp
        for _ in range(len(samples), args.cpp_builds if is_cpp else args.builds):
            samples.append(build(paths[key], key, cpp.get(key, jal),
                                 args.cxx if is_cpp else compiler, cpp_options()))
        if not is_cpp and len({s["sha256"] for s in samples}) != 1:
            raise RuntimeError("non-deterministic full compile in " + key)
        times = [s["build_ms"] for s in samples]
        products[key] = {
            "build_ms": distribution(times), "under_100_ms": sum(t < 100 for t in times),
            "source_bytes": len(cpp.get(key, jal)), "source_sha256": digest(cpp.get(key, jal)),
            "compiler_peak_bytes": max(s["compiler_peak_bytes"] for s in samples),
            "size": samples[-1]["size"], "sha256": samples[-1]["sha256"], "builds": samples,
        }
    return info, paths


def read_reply(child):
    line = child.stdout.readline(13)
    if not line.endswith(b"\n"):
        raise RuntimeError(f"incomplete or extra output from {child.args[0]}")
    return line


def verify(child, replies, expected):
    extra = child.stdout.read(1)
    if extra or replies != expected:
        raise RuntimeError("incorrect answer or output after last reply from " + str(child.args[0]))
    return finish(child)


def latency(path, data, expected, count):
    # No request may depend on future input. Include the same two pipe
    # transfers in both time-to-first-output and subsequent latencies.
    clock = time.perf_counter_ns
    before = clock()
    with measured_process([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
        times = []
        replies = []
        for i in range(count+1):
            start = clock()
            child.stdin.write(data[i*N:(i+1)*N])
            child.stdin.flush()
            replies.append(read_reply(child))
            stop = clock()
            if i:
                times.append(stop - start)
            else:
                first = stop - before
        child.stdin.close()
        rss = verify(child, replies, expected[:count+1])
    return {"first_ns": first, "round_trip_ns": times, "rss_bytes": rss, "verified": len(replies)}


def throughput(path, data, expected, warm, batch, blocks):
    # The writer is independent of the timer. Include pipe backpressure.
    # The consumer checks all output after timing, including warmup.
    failures = []
    with measured_process([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          bufsize=131072) as child:
        def send():
            try:
                with child.stdin as sink:
                    if sink.write(data) != len(data):
                        raise OSError("short write")
            except OSError as error:
                failures.append(error)

        writer = threading.Thread(target=send)
        writer.start()
        try:
            replies = [read_reply(child) for _ in range(warm)]
            times = []
            for _ in range(blocks):
                start = time.perf_counter_ns()
                replies.extend(read_reply(child) for _ in range(batch))
                times.append(time.perf_counter_ns() - start)
        except BaseException:
            child.kill()
            raise
        finally:
            writer.join()
        if failures:
            raise failures[0]
        rss = verify(child, replies, expected)
    return {"batch_ns": times, "rss_bytes": rss, "verified": len(replies)}


def edges(steps, paths):
    first = bytes(N)
    late = first[:-1]+b"\x01"
    full = [first, late, b"\xff"*N, bytes(i & 255 for i in range(N))]
    expected = b"".join(answer(steps, row) for row in full)
    if answer(steps, first) == answer(steps, late):
        raise RuntimeError("late byte does not affect answer")
    for path in paths.values():
        for data, result, status in [(b"", b"", 0), (b"\0", b"", 1), (first[:-1], b"", (N-1)&255),
                                     (b"".join(full) + late[:13], expected, 13)]:
            task = subprocess.run([path], input=data, capture_output=True, timeout=30)
            if task.returncode != status or task.stdout != result or task.stderr:
                raise RuntimeError("boundary failure in " + str(path))
    return {"zero": True, "last_byte": True, "maximum": True, "ramp": True,
            "eof_and_partial_status": [0, 1, (N-1)&255, 13]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cxx", default=os.environ.get("CXX", "clang++"))
    parser.add_argument("--builds", type=int, default=51)
    parser.add_argument("--cpp-builds", type=int, default=3)
    parser.add_argument("--pipe-control", action="store_true", help="separate same-size IPC diagnostic")
    parser.add_argument("--saved-control", action="store_true", help="include a hash-verified older native image")
    parser.add_argument("--skip-source-cpp", action="store_true", help="skip the large line-for-line C++ translation")
    parser.add_argument("--rounds", type=int, default=3)
    parser.add_argument("--warm", type=int, default=257)
    parser.add_argument("--batch", type=int, default=512)
    parser.add_argument("--blocks", type=int, default=5)
    parser.add_argument("--latency", type=int, default=128)
    parser.add_argument("--seed", type=int)
    args = parser.parse_args()
    total = args.warm + args.blocks * args.batch
    if min(args.builds, args.cpp_builds, args.rounds, args.warm, args.blocks, args.batch, args.latency) <= 0:
        parser.error("positive sample counts required")
    if args.latency >= total:
        parser.error("each round needs at least latency + 1 records")
    jal = source()
    steps = instructions(jal)
    info, paths = compile_all(args, jal)
    info.update(platform=platform.platform(), input_bytes=N, lines=LINES, args=vars(args),
                boundaries=edges(steps, {k: v for k, v in paths.items() if k != "pipe"}), rounds=[])
    seed = args.seed if args.seed is not None else int.from_bytes(os.urandom(8), "little")
    info["seed"] = seed
    keys = list(paths)
    for i in range(args.rounds):
        data = random.Random(seed+i).randbytes(N*total)
        view = memoryview(data)
        expected = [answer(steps, view[k:k+N]) for k in range(0, len(data), N)]
        order = keys[i % len(keys):] + keys[:i % len(keys)]
        if i % 2:
            order.reverse()
        row = {"seed": seed+i, "input_sha256": digest(data),
               "output_sha256": digest(b"".join(expected)), "unique_answers": len(set(expected)),
               "order": order, "measurements": {}}
        for key in order:
            path = paths[key]
            info_key = info["pipe_control"] if key == "pipe" else info["products"][key]
            if digest(path.read_bytes()) != info_key["sha256"]:
                raise RuntimeError("unexpected binary change")
            want = expected
            if key == "pipe":
                want = [f"{struct.unpack_from('<I', view, k)[0]}\n".encode() for k in range(0, len(data), N)]
                row["pipe_output_sha256"] = digest(b"".join(want))
            result = {
                "latency": latency(path, view, want, args.latency),
                "stream": throughput(path, data, want, args.warm, args.batch, args.blocks),
            }
            if key == "pipe":
                row["pipe_control"] = result
            else:
                row["measurements"][key] = result
        info["rounds"].append(row)
    for key in paths:
        product = info["pipe_control"] if key == "pipe" else info["products"][key]
        trials = [row["pipe_control"] if key == "pipe" else row["measurements"][key] for row in info["rounds"]]
        times = [t / args.batch for x in trials for t in x["stream"]["batch_ns"]]
        product.update(
            first_ns=distribution([x["latency"]["first_ns"] for x in trials]),
            round_trip_ns=distribution([t for x in trials for t in x["latency"]["round_trip_ns"]]),
            stream_ns=distribution(times), records_per_second=1e9/statistics.median(times),
            runtime_peak_bytes=max(x[mode]["rss_bytes"] for x in trials for mode in ("latency", "stream")),
            verified=sum(x[mode]["verified"] for x in trials for mode in ("latency", "stream")))
    current = info["products"]["jalium"]
    for key, product in info["products"].items():
        if key != "jalium":
            info.setdefault("relative_to", {})[key] = {
                "stream_speedup": product["stream_ns"]["median"] / current["stream_ns"]["median"],
                "round_trip_speedup": product["round_trip_ns"]["median"] / current["round_trip_ns"]["median"],
                "size_reduction_percent": (1 - current["size"]/product["size"]) * 100,
            }
    if digest((ROOT / "bin/jalc").read_bytes()) != info["compiler_sha256"]:
        raise RuntimeError("compiler changed while benchmarking")
    print(json.dumps(info, separators=(",", ":")))


if __name__ == "__main__":
    main()
