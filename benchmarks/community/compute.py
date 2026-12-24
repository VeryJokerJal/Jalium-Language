#!/usr/bin/env python3
"""Time the resident calculation plus one short request/response.

Keep the existing community tests as the end-to-end measurements. This
diagnostic widens the three loops, without changing their per-item work.
The driver loads fresh groups of 256 inputs before starting the clock.
It checks the last 16 bytes at completion and the entire output after it.
"""
import argparse
from contextlib import ExitStack, contextmanager
import gzip
import hashlib
import json
import os
from pathlib import Path
import platform
import random
from statistics import median
import subprocess
import sys
import tempfile

if __package__:
    from .compare import HERE, HOSTS, ROOT, require
    from .dynamic import exchange, packet, stream_exchange
else:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from compare import HERE, HOSTS, ROOT, require
    from dynamic import exchange, packet, stream_exchange


def digest(data):
    return hashlib.sha256(data).hexdigest()


def check_digest(label, value):
    if not isinstance(value, str) or len(value) != 64 or any(c not in "0123456789abcdef" for c in value):
        raise ValueError(label + " invalid SHA-256")


def replace(source, pattern, new):
    require(pattern, source.count(pattern), 1)
    return source.replace(pattern, new)


def sources(name, frames):
    # Use the original functions and inner loops verbatim. Refuse to
    # silently time something else when a fixture changes.
    src = (HERE / (name + ".jal")).read_text()
    control = (HERE / "dynamic.c").read_text()
    number = int(name[1:])
    step = {7: 10, 8: 1, 15: 16}[number]
    count = 256 * frames
    dst = "out" if number == 8 else "data"
    head, rest = src.split("main [at = 0] = {")
    head = replace(head, f"data[{step*256}]", f"data[{step*count}]")
    if number == 8:
        head = replace(head, "out[2048]", f"out[{8*count}]")
    ready, body = rest.split("end < data.size => next end;")
    body = replace(body, " < 256 {", f" < {count} {{")
    prefix = f"write from {dst}[0..{dst}.size];"
    body = replace(body, prefix, f"""write from {dst}[{dst}.size-16..{dst}.size];
    read != 2 => 65;
    {prefix}""")
    jal = head + "main [at = 0] = {" + ready + """end < data.size => next end;
    write 1;
    read != 1 => 65;""" + body
    # Select one existing C control, with the identical buffer expansion.
    includes, cases = control.split("#if CASE == 7")
    section = cases.split("#else\n#error")[0].split("#elif CASE == ")[(7, 8, 15).index(number)]
    if number != 7:
        require("C case", section.splitlines()[0], str(number))
        section = section.split("\n", 1)[1]
    length = 512 if number == 15 else step * 256
    section = replace(section, f"data[{length}]", f"data[{length*frames}]")
    if number == 8:
        section = replace(section, "out[512]", f"out[{512*frames}]")
    section = replace(section, " < 256;", f" < {count};")
    main = control[control.index("int main(void)"):]
    io = """
static void signal_byte(unsigned expected) {
    unsigned char c;
    ssize_t n;
    do { n = read(0, &c, 1); } while (n < 0 && errno == EINTR);
    if (n != 1 || c != expected) _exit(65);
}

static void send_bytes(const unsigned char *p, size_t size) {
    while (size > 0) {
        ssize_t n = write(1, p, size);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) _exit(73);
        p += n;
        size -= (size_t)n;
    }
}

"""
    main = replace(main, "        run();", """        const unsigned char ready = 1;
        send_bytes(&ready, 1);
        signal_byte(1);
        run();
        send_bytes((unsigned char *)RESULT + sizeof RESULT - 16, 16);
        signal_byte(2);""")
    return jal.encode(), (includes + section + io + main).encode()


@contextmanager
def running(path):
    child = subprocess.Popen([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0)
    try:
        yield child
        child.stdin.close()
        require("exit", child.wait(timeout=10), 0)
        require("trailing output", child.stdout.read(1), b"")
    finally:
        if child.poll() is None:
            child.kill()
            child.wait()
        child.stdin.close()
        child.stdout.close()


def workloads(name, frames, previous):
    jal, control = sources(name, frames)
    # The same protocol surrounds an independent handwritten implementation.
    marker = b"static void signal_byte"
    require("I/O adapter", control.count(marker), 1)
    adapter = control[control.index(marker):].decode()
    adapter = replace(adapter, "int main(void) {", "int main(void) {\n    prepare();")
    header = f"#define CASE {int(name[1:])}\n#define ITEMS {frames*256}\n"
    tuned = header.encode() + (HERE / "optimized.h").read_bytes() + adapter.encode()
    programs = {"Jalium": jal, "C11": control, "C++20": control,
                "C11-tuned": tuned, "C++20-tuned": tuned}
    if previous:
        programs["Previous"] = jal
    return programs


def compile_flags(host, previous):
    tag = HOSTS[host]
    options = ["-O3", "-pipe", "-mcpu=native" if tag in "am" else "-march=native",
               "-Wl,-x" if host[0] == "Darwin" else "-s"]
    c = ["-x", "c", "-std=c11", *options]
    cxx = ["-x", "c++", "-std=c++20", "-fno-exceptions", "-fno-rtti", *options]
    flags = {"Jalium": ["R"+tag], "C11": c, "C++20": cxx, "C11-tuned": c, "C++20-tuned": cxx}
    if previous:
        flags["Previous"] = ["R"+tag]
    return flags


def build(out, arguments, name, flags):
    programs = workloads(name, arguments.frames, bool(arguments.previous))
    paths = {key: out / (name + "-" + key) for key in flags}
    for key, path in paths.items():
        if key in ("Jalium", "Previous"):
            compiler = arguments.jalc if key == "Jalium" else arguments.previous
            path.write_bytes(subprocess.check_output(
                [compiler], input=flags[key][0].encode() + programs[key], timeout=30))
            path.chmod(0o700)
        else:
            cc = arguments.cc if key.startswith("C11") else arguments.cxx
            subprocess.run([cc, *flags[key], "-", "-o", path], input=programs[key],
                           check=True, timeout=90, env=dict(os.environ, TMPDIR=str(out)))
    meta = {key: dict(source_sha256=digest(programs[key]), bytes=path.stat().st_size,
                      binary_sha256=digest(path.read_bytes())) for key, path in paths.items()}
    return paths, meta


def check_commands(name, paths, frames):
    # Check all binary rows for the SIMD sorting network. Test both
    # request boundaries, partial input and failing final pair separately
    # from the measured processes. Nothing may follow a failed frame.
    data, answer = batches(name, frames, 0)
    probes = [(data[:-1], 65, b""), (data+b"\0", 65, b"\1"),
              (data+b"\1\0", 65, b"\1" + answer[-16:])]
    if name == "R07":
        for base in range(0, 1024, frames*256):
            raw = bytes(255 if (v >> bit) & 1 else 0
                        for v in range(base, base+frames*256) for bit in range(10))
            out = b"".join(bytes(sorted(raw[j:j+10])) for j in range(0, len(raw), 10))
            probes.append((raw+b"\1\2", 0, b"\1"+out[-16:]+out))
    if name == "R15":
        for last in (bytes(16), b"\0"*7+b"\x80"+b"\xff"*8):
            probes.append((data[:-16]+last+b"\1", 71, b"\1"))
    for key, path in paths.items():
        for request, status, expected in probes:
            child = subprocess.run([path], input=request, capture_output=True, timeout=20)
            require(key+" status", child.returncode, status)
            require(key+" stdout", child.stdout, expected)
            require(key+" stderr", child.stderr, b"")
    return len(probes)


def batches(name, frames, seed):
    rng = random.Random(seed)
    return tuple(map(b"".join, zip(*(packet(name, rng) for _ in range(frames)))))


def schedule(keys, rounds, seed):
    # Each compiler gets every position once in a complete rotation.
    # Input generation and the scheduler use separate generators.
    rng = random.Random(seed)
    order = list(keys)
    for i in range(-2, rounds):
        if i % len(order) == 0:
            rng.shuffle(order)
        yield i, order.copy()
        order = order[1:] + order[:1]


def measure(name, paths, frames, rounds, seed):
    rows = []
    with ExitStack() as stack:
        jobs = {k: stack.enter_context(running(p)) for k, p in paths.items()}
        for i, order in schedule(paths, rounds, seed):
            data, result = batches(name, frames, seed+i)
            times = {}
            for key in order:
                proc = jobs[key]
                stream_exchange(proc, data, b"\x01")
                times[key] = exchange(proc, b"\x01", result[-16:])
                stream_exchange(proc, b"\x02", result)
            if i >= 0:
                rows.append(dict(order=order, input_sha256=digest(data),
                                 output_sha256=digest(result), total_ns=times))
    return rows


def summary(rows, frames):
    return {name: median(r["total_ns"][name] for r in rows) / frames
            for name in rows[0]["total_ns"]}


def fingerprint():
    paths = [HERE / name for name in ("compute.py", "dynamic.py", "compare.py")]
    return digest(b"".join(hashlib.sha256(p.read_bytes()).digest() for p in paths))


def verify_record(run, *, replay=False, rebuild=None):
    require("format", run["format"], "community-compute/1")
    require("driver", run["driver_sha256"], fingerprint())
    host = run["system"], run["machine"]
    has_previous = "previous_sha256" in run
    flags = compile_flags(host, has_previous)
    require("flags", run["flags"], flags)
    frames, rounds, seed = run["frames"], run["rounds"], run["seed"]
    if any(type(n) is not int for n in (frames, rounds, seed)):
        raise ValueError("expected integer frames, rounds and seed")
    check_digest("compiler", run["compiler_sha256"])
    if has_previous:
        check_digest("previous", run["previous_sha256"])
    if not 1 <= frames <= 1024 or not 1 <= rounds <= 1000 or not run["cases"]:
        raise ValueError("missing workloads or invalid sample count")
    require("toolchains", set(run["version"]), {"C11", "C++20"})
    for version in run["version"].values():
        if not version.strip():
            raise ValueError("empty toolchain version")
    orders = [keys for i, keys in schedule(flags, rounds, seed) if i >= 0]
    for name, case in run["cases"].items():
        programs = workloads(name, frames, has_previous)
        probes = {"R07": (1024+frames*256-1)//(frames*256), "R08": 0, "R15": 2}
        require(name+" checks", case["checks"], 3 + probes[name])
        require(name+" builds", set(case["builds"]), set(flags))
        for key, source in programs.items():
            build_info = case["builds"][key]
            require(key+" source", build_info["source_sha256"], digest(source))
            check_digest(key+" image", build_info["binary_sha256"])
            if type(build_info["bytes"]) is not int or build_info["bytes"] <= 0:
                raise ValueError(key+" invalid image")
            if key == "Jalium" and rebuild:
                request = flags[key][0].encode() + source
                image = subprocess.check_output([rebuild], input=request, timeout=60)
                require(key+" rebuilt size", len(image), build_info["bytes"])
                require(key+" rebuilt image", digest(image), build_info["binary_sha256"])
        rows = case["samples"]
        require(name+" rounds", len(rows), rounds)
        for i, (row, order) in enumerate(zip(rows, orders)):
            require(name+" order", row["order"], order)
            require(name+" timers", set(row["total_ns"]), set(order))
            if any(type(x) is not int or x <= 0 for x in row["total_ns"].values()):
                raise ValueError(name+" invalid duration")
            check_digest(name+" input", row["input_sha256"])
            check_digest(name+" answer", row["output_sha256"])
            if replay:
                data, result = batches(name, frames, seed+i)
                require(name+" input", row["input_sha256"], digest(data))
                require(name+" answer", row["output_sha256"], digest(result))
        require(name+" distinct inputs", len({r["input_sha256"] for r in rows}), rounds)
        require(name+" timings", case["median_ns_per_256"], summary(rows, frames))
    return {name: case["median_ns_per_256"] for name, case in run["cases"].items()}


def check_archive(path, replay=False, rebuild=None):
    records = json.loads(gzip.decompress(path.read_bytes()))
    require("environments", set(records), {"linux-arm64", "macos-arm64"})
    output = {}
    for target, run in records.items():
        tag = HOSTS[run["system"], run["machine"]]
        require(target+" tag", tag, "a" if target == "linux-arm64" else "m")
        require(target+" cases", set(run["cases"]), {"R07", "R08", "R15"})
        require(target+" protocol", (run["frames"], run["rounds"], run["seed"]), (256, 30, 20261223))
        if "previous_sha256" not in run or run["compiler_sha256"] == run["previous_sha256"]:
            raise ValueError(target + " requires two distinct compiler builds")
        if rebuild:
            host_compiler = ROOT / "bin/hosts" / target / "jalc"
            require(target+" compiler", digest(host_compiler.read_bytes()), run["compiler_sha256"])
        output[target] = verify_record(run, replay=replay, rebuild=rebuild)
    for name in records["linux-arm64"]["cases"]:
        def digests(record):
            return [(s["input_sha256"], s["output_sha256"]) for s in record["cases"][name]["samples"]]
        require(name+" matched packets", digests(records["macos-arm64"]), digests(records["linux-arm64"]))
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jalc", type=Path, default=ROOT / "bin/jalc")
    parser.add_argument("--previous", type=Path, help="also test the same source with an older jalc")
    parser.add_argument("--cc", default="cc")
    parser.add_argument("--cxx", default="c++")
    parser.add_argument("--frames", type=int, default=256)
    parser.add_argument("--rounds", type=int, default=30)
    parser.add_argument("--seed", type=int, default=20261223)
    parser.add_argument("--cases", choices=("R07", "R08", "R15"), nargs="+",
                        default=["R07", "R08", "R15"])
    parser.add_argument("--check", type=Path, nargs="?", const=HERE / "compute.json.gz",
                        help="verify saved source, ordering, results and paired samples")
    parser.add_argument("--replay", action="store_true", help="regenerate all input and expected output digests")
    parser.add_argument("--rebuild", action="store_true", help="also compare local Jalium builds")
    args = parser.parse_args()
    if args.check:
        result = check_archive(args.check, args.replay, args.jalc.resolve() if args.rebuild else None)
        print(json.dumps(result, indent=2, allow_nan=False))
        return
    if args.replay or args.rebuild:
        parser.error("--replay and --rebuild require --check")
    if not 1 <= args.frames <= 1024 or not 1 <= args.rounds <= 1000:
        parser.error("expected 1..1024 frames and 1..1000 rounds")
    if len(set(args.cases)) != len(args.cases):
        parser.error("duplicate case")
    args.jalc = args.jalc.resolve()
    host = platform.system(), platform.machine()
    if host not in HOSTS:
        parser.error("requires a native Linux or macOS compiler")
    flags = compile_flags(host, bool(args.previous))
    data = dict(format="community-compute/1", host=platform.platform(), driver_sha256=fingerprint(),
                system=host[0], machine=host[1], compiler_sha256=digest(args.jalc.read_bytes()),
                flags=flags, frames=args.frames, seed=args.seed, rounds=args.rounds,
                version={name: subprocess.check_output([binary, "--version"], text=True).splitlines()[0]
                         for name, binary in (("C11", args.cc), ("C++20", args.cxx))},
                cases={})
    if args.previous:
        args.previous = args.previous.resolve()
        data["previous_sha256"] = digest(args.previous.read_bytes())
    with tempfile.TemporaryDirectory() as directory:
        for name in args.cases:
            paths, builds = build(Path(directory), args, name, flags)
            checks = check_commands(name, paths, args.frames)
            rows = measure(name, paths, args.frames, args.rounds, args.seed)
            data["cases"][name] = dict(builds=builds, checks=checks, samples=rows,
                                      median_ns_per_256=summary(rows, args.frames))
    verify_record(data)
    print(json.dumps(data, allow_nan=False))


if __name__ == "__main__":
    main()
