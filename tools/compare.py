#!/usr/bin/env python3
"""Compare native compilers and running processes with the same dependent u32 requests.

Requires the bootstrapped Jalium compiler and a local optimizing C++ compiler.
Builds only the named benchmark executables under bin. The external C++ toolchain
controls its own internal files. Run with -IB to keep Python imports off disk.
"""

import argparse
import hashlib
import json
import math
import os
import pathlib
import platform
import random
import re
import shutil
import statistics
import struct
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import measure  # noqa: E402

MASK = (1 << 32) - 1
VARIANTS = ("jalium", "jalium-dev", "cpp", "cpp-table", "cpp-split", "cpp-byte", "cpp-block", "cpp-cycle")
CPP_BEGIN = """using U = unsigned;
static_assert(sizeof(U)==4);
extern "C" long read(int,void*,unsigned long);
extern "C" long write(int,const void*,unsigned long);
"""
CPP_END = """
int main() {
    U input[2];
    for (;;) {
        unsigned have = 0;
        do {
            long n = read(0, reinterpret_cast<char*>(input)+have, 8-have);
            if (n <= 0) return n==0 && !have ? 0 : 65;
            have += n;
        } while (have != 8);
        U v = input[0];
        for (U i=0; i<input[1]; ++i) v = transform(v);
        if (write(1, &v, 4) != 4) return 73;
    }
}
"""
JAL_END = """main [received = read into packet[0..8]] = {
    received == 0 => 0;
    received != 8 => 65;
    v := packet[0:le32];
    each i < packet[4:le32] {
        updated = %s;
        v -> updated;
    }
    packet[0:le32] -> v;
    write from packet[0..4];
    next read into packet[0..8];
}
"""


def project(kind, lines, mixed=False, checked=False, recover=False):
    options = {} if kind == "project" else {kind: True}
    data, answer = measure.project_source(lines, True, wrapping=not (checked or recover), recover=recover, **options)
    core, entry = data.rsplit(b"\nmain = ", 1)
    call = entry.split(b"print ", 1)[1].split(b";", 1)[0].decode().replace("(read)", "(v)")
    if mixed:
        call = call.replace("(v)", "(v ^ i)")
    source = b"buffer packet[8];\n" + core + b"\n" + (JAL_END % call).encode()
    return source, answer


def stages(kind, lines):
    # Derive constants independently of the source text. One extra object
    # declaration or a different line distribution must break the oracle check.
    n = max(1, min(47, lines // 2100))
    if kind == "reels":
        header = (ROOT / "examples/reel.jal").read_bytes().split(b"main noalloc", 1)[0]
        overhead = header.count(b"\n")
    else:
        overhead = {"project": 0, "objects": 4, "proposals": 5}[kind]
    extra_line = int(kind in ("proposals", "reels"))
    width, extra = divmod(lines - 4 - 3*21 - overhead, 21*n)
    step = 0
    for i in range(21*n):
        rows = width + (i < extra) - 4 - extra_line
        edits = rows // 4 if kind == "reels" else 0
        tail = (rows+1)//2 if kind == "proposals" else rows - 4*edits
        ops = []
        for j in range(edits + tail):
            a = 1 + (29*step + step//13) % 251
            b = 1 + (73*step + step//19) % 251
            ops.append((j < edits, a, b))
            step += 1
        yield i % n == 0, ops


def entry(mixed):
    return CPP_END.replace("transform(v)", "transform(v^i)") if mixed else CPP_END


def cpp_source(steps, mixed=False, checked=False):
    # All three edits solve for 1..16 frames. Eliminate the proven-success
    # checks, previous state and divisions before giving the code to Clang.
    code = [CPP_BEGIN, """static inline U edit(U v, U a, U b) {
    U f = ((v+a)&15)+1;
    return ((v^f)+b) ^ (160-4*f) ^ (60-3*f);
}
"""]
    calls = []
    for i, (bias, ops) in enumerate(steps):
        name = "p"+str(i)
        code.append("static U "+name+"(U v) {")
        calls.append("v="+name+"(v);")
        if bias:
            terms = "(7+2*49+3*343+4*2401+5*16807+6*117649)"
            bias_value = "("+terms+">>1)" if checked else terms
            code.append("v+=256u*"+bias_value+";")
        for edit, a, b in ops:
            line = "v=edit(v,%d,%d);" if edit else "v=(v^%d)+%d;"
            code.append(line % (a, b))
        code.append("return v; }")
    code.append("static inline U transform(U v){\n"+"\n".join(calls)+"\nreturn v;}")
    return ("\n".join(code)+entry(mixed)).encode()


def delta_table(steps, checked=False):
    # Independent oracle, also a manually specialized C++ baseline.
    # Each operation commutes with adding 256 in u32 arithmetic. Evaluate all
    # residues in parallel using Python integers and eight guard bits per lane.
    unit = sum(1 << (40*i) for i in range(256))
    keep = MASK * unit
    v = sum(i << (40*i) for i in range(256))
    offset = 256 * (sum(i*7**i for i in range(7)) >> int(checked))
    for bias, ops in steps:
        if bias:
            v = (v + unit*offset) & keep
        for edit, a, b in ops:
            if edit:
                f = ((v + unit*a) & (15*unit)) + unit
                v = ((v ^ f) + b*unit) ^ (160*unit - 4*f) ^ (60*unit - 3*f)
            else:
                v = (v ^ (a*unit)) + b*unit
            v &= keep
    return [((v >> (40*i))-i) & MASK for i in range(256)]


def cpp_table_source(table, mixed=False):
    words = ",".join(str(x)+"u" for x in table)
    return (CPP_BEGIN + "static constexpr U delta[256]={"+words+"};\n"
            "static inline U transform(U v){return v+delta[v&255];}\n" + entry(mixed)).encode()


def cpp_split_source(table, mixed=False, byte_index=False):
    words = ",".join(str((x+i) & MASK)+"u" for i, x in enumerate(table))
    mix = "^i" if mixed else ""
    step = """U low = v;
        for (U i=0; i<input[1]; ++i) {
            low = image[(low@)&255];
            v = ((v@)&~255u) + low;
        }""".replace("@", mix)
    extra = ""
    if byte_index:
        indices = ",".join(str((x+i) & 255) for i, x in enumerate(table))
        extra = "static constexpr unsigned char nextByte[256]={"+indices+"};\n"
        step = """U low = v & 255;
        for (U i=0; i<input[1]; ++i) {
            U index = low @;
            low = nextByte[index];
            v = ((v~)&~255u) + image[index];
        }""".replace("@", "^ (i&255)" if mixed else "").replace("v~", "v"+mix)
    return (CPP_BEGIN + "static constexpr U image[256]={"+words+"};\n" + extra +
            CPP_END.replace("for (U i=0; i<input[1]; ++i) v = transform(v);", step)).encode()


def cpp_block_source(table):
    # The low byte sometimes returns to its starting point after 256
    # different inputs. Validate that property on the first real block.
    words = ",".join(str((x+i) & MASK)+"u" for i, x in enumerate(table))
    update = """U n = input[1], i = 0, low = v & 255;
        if (n >= 512) {
            U first = low, step[256];
            for (; i != 256; ++i) {
                U word = image[low ^ i];
                step[i] = word - low;
                v += step[i];
                low = word & 255;
            }
            if (first == low) {
                for (; i < n; ++i)
                    v = (v ^ (i & ~255u)) + step[i & 255];
            }
        }
        for (; i < n; ++i) {
            U word = image[low ^ (i & 255)];
            v = ((v ^ i) & ~255u) + word;
            low = word & 255;
        }"""
    return (CPP_BEGIN + "static constexpr U image[256]={"+words+"};\n" +
            CPP_END.replace("for (U i=0; i<input[1]; ++i) v = transform(v);", update)).encode()


def cpp_cycle_source(table):
    # A stronger comparison for repeated, invariant input transforms. Store
    # the final offset at every cycle position rather than iterating the loop.
    paths = []
    info = [None] * 256
    for first in range(256):
        if info[first] is not None:
            continue
        cycle = []
        pos = first
        while info[pos] is None:
            info[pos] = True
            cycle.append(pos)
            pos = (pos + table[pos]) % 256
        size = len(cycle)
        if pos != first or size & (size - 1):
            return None
        rate = sum(table[i] for i in cycle) // size
        offset = 0
        start = len(paths)
        for i, word in enumerate(cycle):
            info[word] = (start, i, size-1, rate, offset)
            paths.append(offset)
            offset = (offset + table[word] - rate) & MASK
        assert offset == 0
    rows = ",\n".join("{%d,%d,%d,%du,%du}" % row for row in info)
    data = ("struct Step { unsigned char base, pos, mask; U rate, cost; };\n"
            "static constexpr Step cycle[256]={"+rows+"};\n"
            "static constexpr U cost[256]={"+",".join(str(x)+"u" for x in paths)+"};\n")
    update = """auto row = cycle[v & 255];
        U n = input[1];
        v += row.rate*n + cost[row.base+((row.pos+n)&row.mask)] - row.cost;"""
    return (CPP_BEGIN + data +
            CPP_END.replace("for (U i=0; i<input[1]; ++i) v = transform(v);", update)).encode()


def advance(value, rounds, table, mixed=False):
    if mixed:
        for i in range(rounds):
            value ^= i
            value = (value + table[value & 255]) & MASK
        return value
    # Binary composition keeps the observer out of timed intervals, even
    # when a tiny executable processes millions of dependent transformations.
    while rounds:
        if rounds & 1:
            value = (value + table[value & 255]) & MASK
        rounds >>= 1
        if rounds:
            table = [(d + table[(i+d) & 255]) & MASK for i, d in enumerate(table)]
    return value


def target():
    os_name = {"Darwin": "macos", "Linux": "linux"}[platform.system()]
    cpu = {"arm64": "arm64", "aarch64": "arm64", "x86_64": "x64"}[platform.machine()]
    if sys.byteorder != "little":
        raise RuntimeError("requires a little-endian host")
    return os_name + "-" + cpu


def cpp_options(host=None):
    # Verification can run on a different host from the measured program.
    host = target() if host is None else host
    result = ["-std=c++20", "-O3", "-mcpu=native" if host.endswith("arm64") else "-march=native",
              "-fno-exceptions", "-fno-rtti", "-fno-asynchronous-unwind-tables", "-fno-unwind-tables"]
    if host.startswith("macos-"):
        result += ["-nostdlib++", "-Wl,-dead_strip", "-Wl,-x"]
    else:
        result += ["-s", "-Wl,--gc-sections"]
    return result


# Linux wait4 can include the large Python address space inherited between
# fork and exec. On hosts with GNU time put the tested process under a small
# parent. Pass the counter over a separate pipe so stdout/stderr keep their
# normal semantics. The timed interval includes this extra launch for both
# languages. Report which method was available with the samples.
def rss_method():
    if sys.platform == "darwin":
        return "wait4-bytes"
    return "gnu-time-kib" if GNU_TIME else "wait4-kib-inherited"


def find_time():
    if not sys.platform.startswith("linux") or not os.path.isdir("/dev/fd"):
        return None
    exe = shutil.which("time", path=os.defpath)
    if exe:
        version = subprocess.run([exe, "--version"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        if not version.returncode and b"gnu time" in version.stdout.lower():
            return exe
    return None


GNU_TIME = find_time()


def measured_process(command, **kwargs):
    if not GNU_TIME:
        return subprocess.Popen(command, **kwargs)
    rd, wr = os.pipe()
    try:
        child = subprocess.Popen([GNU_TIME, "-q", "-f", "%M", "-o", f"/dev/fd/{wr}",
                                  "--", *command], pass_fds=(wr,), **kwargs)
    except BaseException:
        os.close(rd)
        raise
    finally:
        os.close(wr)
    child.measured_command = command[0]
    child.rss_reader = os.fdopen(rd, "rb")
    return child


def finish(child, phases=None):
    _, code, usage = os.wait4(child.pid, 0)
    child.returncode = os.waitstatus_to_exitcode(code)
    rss = usage.ru_maxrss * (1 if sys.platform == "darwin" else 1024)
    if hasattr(child, "rss_reader"):
        with child.rss_reader as pipe:
            value = pipe.readline().strip()
        if not child.returncode:
            if not value.isdigit():
                raise RuntimeError("missing GNU time RSS sample")
            rss = int(value) * 1024
    if child.returncode:
        exe = getattr(child, "measured_command", child.args[0])
        raise RuntimeError(f"{exe} exited {child.returncode}")
    if phases is not None:
        phases["cpu_ms"] = (usage.ru_utime + usage.ru_stime) * 1000
    return rss


def save_image(path, image):
    """Write a fresh executable directly at its final benchmark path."""
    # Reusing the inode of an executed Mach-O can leave the kernel using
    # its earlier signature even if the new image verifies on disk.
    if path.is_symlink() or (path.exists() and (not path.is_file() or path.stat().st_nlink != 1)):
        raise RuntimeError("refusing non-regular product " + str(path))
    if path.exists():
        path.unlink()
    with path.open("xb") as output:
        output.write(image)
    path.chmod(0o755)


def build(path, key, src, exe, flags, *, stdlib=None):
    if path.is_symlink() or (path.exists() and (not path.is_file() or path.stat().st_nlink != 1)):
        raise RuntimeError("refusing non-regular product " + str(path))
    # Wall-clock intervals are consecutive, including process creation and
    # final delivery. Execution can overlap stdin transfer. C++ writes its
    # image before exit, while Jalium returns a complete image on stdout.
    phases = {}
    jal = key in ("jalium", "jalium-dev")
    command = [exe] if jal else [exe, *flags, "-x", "c++", "-", "-o", str(path)]
    start = time.perf_counter_ns()
    child = measured_process(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE if jal else None)
    spawned = time.perf_counter_ns()
    try:
        if jal:
            mode = b"R" if key == "jalium" else b""
            if stdlib is not None:
                child.stdin.write(b"S%d\n" % len(stdlib) + stdlib)
            child.stdin.write(mode + measure.TAGS[target()] + src)
        else:
            child.stdin.write(src)
        child.stdin.close()
        fed = time.perf_counter_ns()
        if jal:
            image = child.stdout.read()
            child.stdout.close()
        try:
            rss = finish(child, phases)
        except RuntimeError:
            if jal:
                print(image[:512], file=sys.stderr)
            raise
        exited = time.perf_counter_ns()
    finally:
        if child.returncode is None:
            child.kill()
            child.wait()
    if jal:
        save_image(path, image)
    end = time.perf_counter_ns()
    phases.update(spawn_ms=(spawned-start)/1e6, feed_ms=(fed-spawned)/1e6,
                  finish_ms=(exited-fed)/1e6, delivery_ms=(end-exited)/1e6)
    return {"build_ms": (end-start) / 1e6, "compiler_peak_bytes": rss, "rss_method": rss_method(), **phases,
            "size": path.stat().st_size, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}


def request(child, value, rounds, table, mixed=False, expected=None):
    if expected is None:
        expected = advance(value, rounds, table, mixed)
    packet = struct.pack("<II", value, rounds)
    start = time.perf_counter_ns()
    child.stdin.write(packet)
    child.stdin.flush()
    reply = child.stdout.read(4)
    end = time.perf_counter_ns()
    if reply != struct.pack("<I", expected):
        raise RuntimeError(f"{child.args[0]} input {value:#x} x {rounds}, expected {expected}, got {reply!r}")
    return end-start


def run_once(path, seed, table, rounds=0, validate=False, mixed=False, expected=None):
    before = time.perf_counter_ns()
    child = measured_process([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    try:
        request(child, seed, 1, table)
        launch = time.perf_counter_ns() - before
        if validate:
            for x in range(256):
                request(child, x, 1, table)
                request(child, x | 0xffffff00, 1, table)
            for x in (0, 1, 2**31, 0xffffffff):
                request(child, x, 0, table)
                request(child, x, 23, table, mixed)
            if mixed:
                for count in (255, 256, 257, 511, 512, 513, 767, 768, 769, 4097):
                    request(child, 0xfefedeef, count, table, True)
        if rounds:
            request(child, seed, 5, table, mixed)
            duration = request(child, seed, rounds, table, mixed, expected)
        child.stdin.close()
        if child.stdout.read():
            raise RuntimeError("unexpected trailing bytes")
        child.stdout.close()
        rss = finish(child)
    finally:
        if child.returncode is None:
            child.kill()
            child.wait()
    return {"launch_ms": launch/1e6, "runtime_peak_bytes": rss,
            **({"batch_us": duration/1000} if rounds else {}),
            **({"ns": duration/rounds} if rounds and mixed else {})}


def report(rows):
    result = {}
    for key in ("build_ms", "compiler_peak_bytes", "spawn_ms", "feed_ms", "finish_ms", "delivery_ms",
                "cpu_ms", "launch_ms", "runtime_peak_bytes", "ns", "batch_us"):
        v = sorted(row[key] for row in rows if key in row)
        if v:
            result[key] = {"n": len(v), "min": v[0], "median": statistics.median(v),
                           "p95": v[math.ceil(len(v)*.95)-1], "max": v[-1]}
    if "ns" in result:
        result["per_second"] = 1e9 / result["ns"]["median"]
    return result


def sweep(paths, table, opts):
    """Use the same warm processes for a randomized range of request sizes."""
    # Compute answers first. There is no Python oracle work between timed
    # variants and no input derived from any of the replies.
    rng = random.Random(opts.seed ^ 0x524e44)
    counts = list(opts.sweep)
    cases = []
    for _ in range(opts.batches):
        rng.shuffle(counts)
        for n in counts:
            value = rng.getrandbits(32)
            cases.append((value, n, advance(value, n, table, opts.mixed)))
    digest = hashlib.sha256()
    variants = list(paths)
    rows = {key: {n: [] for n in counts} for key in variants}
    children, peak = {}, {}
    try:
        for key, path in paths.items():
            child = measured_process([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
            children[key] = child
            for i in range(12):
                request(child, i, 1, table, opts.mixed)
        for value, n, expected in cases:
            digest.update(struct.pack("<III", value, n, expected))
            rng.shuffle(variants)
            for key in variants:
                elapsed = request(children[key], value, n, table, opts.mixed, expected)
                row = {"batch_us": elapsed / 1000}
                if n:
                    row["ns"] = elapsed / n
                rows[key][n].append(row)
        for key, child in children.items():
            child.stdin.close()
            if child.stdout.read():
                raise RuntimeError(f"{paths[key]} extra output")
            peak[key] = finish(child)
    finally:
        for child in children.values():
            if child.returncode is None:
                child.kill()
                child.wait()
            child.stdin.close()
            child.stdout.close()
    print(json.dumps({"verified_per_variant": len(cases), "stream_sha256": digest.hexdigest()}))
    for key in paths:
        for n in opts.sweep:
            values = rows[key][n]
            print(json.dumps({"result": key, "rounds": n, "peak_bytes": peak[key], **report(values),
                              **({"raw": values} if opts.raw else {})}), flush=True)


def main():
    arg = argparse.ArgumentParser(description=__doc__)
    arg.add_argument("--workload", choices=measure.PROJECTS, default="reels")
    arg.add_argument("--lines", type=int, default=100000)
    arg.add_argument("--variants", nargs="+", choices=VARIANTS, default=None)
    arg.add_argument("--rounds", type=int, default=4096)
    arg.add_argument("--sweep", type=int, nargs="+", metavar="N",
                     help="measure N-round requests in warm processes, including zero. "
                          "Uses --batches samples per count in place of --rounds and --launches.")
    arg.add_argument("--launches", type=int, default=31)
    arg.add_argument("--batches", type=int, default=9)
    arg.add_argument("--builds", type=int, default=1)
    arg.add_argument("--seed", type=int, default=20261221)
    arg.add_argument("--compiler", type=pathlib.Path, default=ROOT / "bin/jalc")
    arg.add_argument("--cxx", default=os.environ.get("CXX", "clang++"))
    arg.add_argument("--add-flag", action="append", default=[])
    arg.add_argument("--mixed", action="store_true", help="XOR the round index into every input")
    arg.add_argument("--raw", action="store_true")
    opts = arg.parse_args()
    if min(opts.rounds, opts.launches, opts.batches, opts.builds) <= 0 or opts.rounds > MASK:
        arg.error("counts must be positive and rounds must fit u32")
    if opts.sweep and (len(set(opts.sweep)) != len(opts.sweep) or min(opts.sweep) < 0
                       or max(opts.sweep) > MASK):
        arg.error("sweep values must be unique unsigned 32-bit counts")
    if not opts.variants:
        skip = {"jalium-dev", "cpp-cycle" if opts.mixed else "cpp-block"}
        if opts.sweep:
            # The direct C++ implementation executes all source updates
            # per round. Select it explicitly for shorter sweeps.
            skip.add("cpp")
        opts.variants = [k for k in VARIANTS if k not in skip]
    if not opts.mixed and "cpp-block" in opts.variants:
        arg.error('cpp-block requires --mixed')
    if opts.mixed and 'cpp-cycle' in opts.variants:
        arg.error('cpp-cycle is only valid for an invariant recurrence')
    if len(set(opts.variants)) != len(opts.variants):
        arg.error("duplicate variant")
    if opts.lines < 2000 or opts.lines > 100000:
        arg.error("use 2000..100000 lines")
    rng = random.Random(opts.seed)
    source, answer = project(opts.workload, opts.lines, opts.mixed)
    steps = list(stages(opts.workload, opts.lines))
    start = time.perf_counter_ns()
    table = delta_table(steps)
    table_ms = (time.perf_counter_ns()-start)/1e6
    if advance(7, 1, table) != answer:
        raise RuntimeError("project changed, check independent implementation")
    cxx, flags = shutil.which(opts.cxx), cpp_options()+opts.add_flag
    if any(k.startswith("cpp") for k in opts.variants) and cxx is None:
        arg.error("C++ compiler unavailable")
    print(json.dumps({"workload": opts.workload, "target": target(), "lines": opts.lines, "source_lines": source.count(b"\n"),
                      "sha256": hashlib.sha256(source).hexdigest(), "compiler": str(opts.compiler),
                      "compiler_sha256": hashlib.sha256(opts.compiler.read_bytes()).hexdigest(),
                      "cxx": cxx, "flags": flags, "seed": opts.seed, "rounds": opts.sweep or opts.rounds, "mixed": opts.mixed,
                      **({"resident": True} if opts.sweep else {}),
                      "arithmetic": "wrapping-u32", "table_generation_ms": table_ms, "expected_for_7": answer}), flush=True)
    programs = {"jalium": source, "jalium-dev": source, "cpp": cpp_source(steps, opts.mixed), "cpp-table": cpp_table_source(table, opts.mixed),
                "cpp-split": cpp_split_source(table, opts.mixed),
                "cpp-byte": cpp_split_source(table, opts.mixed, True)}
    if "cpp-block" in opts.variants:
        programs["cpp-block"] = cpp_block_source(table)
    if "cpp-cycle" in opts.variants:
        programs["cpp-cycle"] = cpp_cycle_source(table)
        if not programs["cpp-cycle"]:
            arg.error("not a permutation of power-of-two cycles, omit cpp-cycle")
    variants = list(opts.variants)
    suffix = "-mixed" if opts.mixed else ""
    paths = {k: ROOT / "bin" / f"compare-{opts.workload}{suffix}-{k}" for k in variants}
    rows = {k: [] for k in variants}
    for _ in range(opts.builds):
        rng.shuffle(variants)
        for key in variants:
            exe = opts.compiler if key.startswith("jalium") else cxx
            row = build(paths[key], key, programs[key], exe, flags)
            rows[key].append(row)
            print(json.dumps({"built": key, **row}), flush=True)
    for key in variants:
        run_once(paths[key], 7, table, validate=True, mixed=opts.mixed)
    if opts.sweep:
        return sweep(paths, table, opts)
    for i in range(max(opts.launches, opts.batches)):
        rng.shuffle(variants)
        seed = rng.getrandbits(32)
        count = opts.rounds if i < opts.batches else 0
        expected = advance(seed, count, table, opts.mixed)
        for key in variants:
            row = run_once(paths[key], seed, table, count, mixed=opts.mixed, expected=expected)
            if i >= opts.launches:
                del row["launch_ms"]
            rows[key].append(row)
    for key in opts.variants:
        print(json.dumps({"result": key, **report(rows[key]), **({"raw": rows[key]} if opts.raw else {})}),
              flush=True)


if __name__ == "__main__":
    main()
