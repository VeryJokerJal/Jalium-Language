#!/usr/bin/env python3
"""Compiler diagnostics with optional one-file writes and independent execution."""
import argparse
import hashlib
import math
import os
import pathlib
import statistics
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[1]
TAGS = {"macos-arm64": b"m", "macos-x64": b"d", "linux-x64": b"l",
        "linux-arm64": b"a", "windows-x64": b"w", "windows-arm64": b"v",
        "wasm32": b"b", "macos-system": b"j", "check": b"?"}


def source_for(lines):
    # Every assignment contributes to the result. This single-function,
    # synthetic workload has no imports, generics, or module fan-out.
    if lines < 5:
        raise ValueError("at least 5 source lines")
    stream = bytearray(b"main = {\nx := read;\n")
    value = 7
    for i in range(lines - 4):
        operand = 1 + ((i * 73 + i // 19) % 251)
        value = (value + operand) & 0xffffffff
        stream.extend(("x -> x + %d;\n" % operand).encode())
    stream.extend(b"x;\n}\n")
    assert stream.count(b"\n") == lines
    return bytes(stream), value


def mixed_source(lines):
    """Chained functions. Every step depends on the previous, with no adjacent adds."""
    if lines < 5:
        raise ValueError("at least 5 source lines")
    count = min(1000, max(1, lines // 100))
    length, remainder = divmod(lines, count)
    stream = bytearray()
    expected, step = 7, 0
    for index in range(count):
        name = "main" if index + 1 == count else "part%d(arg)" % index
        initial = "read" if index + 1 == count else "arg"
        if index:
            initial = "part%d(%s)" % (index - 1, initial)
        stream.extend(("%s = {\nv := %s;\n" % (name, initial)).encode())
        for _ in range(length + (index < remainder) - 4):
            mask = 1 + (step * 29 + step // 13) % 251
            term = 1 + (step * 73 + step // 19) % 251
            expected = ((expected ^ mask) + term) & 0xffffffff
            stream.extend(("v -> (v ^ %d) + %d;\n" % (mask, term)).encode())
            step += 1
        stream.extend(b"v;\n}\n")
    assert stream.count(b"\n") == lines
    return bytes(stream), expected


STAGES = 21
FIELDS = "abcdefg"
PROJECTS = ("project", "objects", "proposals", "reels")


def layout_value(order):
    return sum(order.index(field) * (len(FIELDS) ** i) for i, field in enumerate(FIELDS))


def reel_steps(stream, rows, step, expected):
    """Trimming, resizing and reserving always describe the same 160 ticks and 60 bytes."""
    for _ in range(rows // 4):
        mask = 1 + (step * 29 + step // 13) % 251
        term = 1 + (step * 73 + step // 19) % 251
        frames = ((expected + mask) & 15) + 1
        # Each edit uses the preceding result as input. Use the canonical
        # frame count as the oracle, independent of the direction solved.
        value = f"(((v + {mask}) & 15) + 1)"
        action = (f"trim(160 - 4 * {value})", f"resize({value})", f"reserve(60 - 3 * {value})")[step % 3]
        stream.extend((f"edit reel.{action}?;\n"
                       f"v -> (v ^ reel.count()) + {term};\n"
                       "v -> v ^ reel.first();\n"
                       "v -> v ^ reel.available();\n").encode())
        expected = (((expected ^ frames) + term) ^ (160 - 4 * frames) ^ (60 - 3 * frames)) & 0xffffffff
        step += 1
    return step, expected


def project_source(lines, report=False, objects=False, proposals=False, reels=False, wrapping=False, recover=False):
    """22 modules sharing a record. Every scalar or object update contributes to the result."""
    count = max(1, min(47, lines // (STAGES * 100)))
    if wrapping and recover:
        raise ValueError("recovery requires checked arithmetic")
    # In recovery mode all arithmetic that can overflow is fallible.
    # Propagate its status up through every stage and every edit.
    check = "?" if recover else ""
    accumulator = b""
    if objects:
        accumulator = ("object Acc(value) {\n"
                       f"  mix(mask, term){check} -> {{ value -> (value ^ mask) + term; }}\n"
                       "  current() = value;\n"
                       "}\n").encode()
    if proposals:
        accumulator = ("object Acc(value) {\n"
                       "  current() = value;\n"
                       "  flip(mask) -> { value -> value ^ mask; }\n"
                       f"  addTo(base:Acc, term){check} -> {{ value -> base.current() + term; }}\n"
                       "}\n").encode()
    marker = "?" if reels else check
    if reels:
        example = (ROOT / "examples/reel.jal").read_bytes()
        accumulator = example[:example.index(b"main noalloc")]
    overhead = 4 + STAGES * 3 + accumulator.count(b"\n") + (count * STAGES if proposals or reels else 0)
    if lines < overhead + STAGES * count * 5:
        raise ValueError("project requires at least %d lines" % (overhead + STAGES * 5))
    length, extra = divmod(lines - overhead, count * STAGES)
    stream = bytearray(b"module Data {\nrecord Batch(value,a,b,c,d,e,f,g);\n}\n")
    stream.extend(accumulator)
    statement = f"edit v.mix(%d, %d){check};\n" if objects else "v -> (v ^ %d) + %d;\n"
    expected, step = 7, 0
    for stage in range(STAGES):
        stream.extend(("module Stage%d {\n" % stage).encode())
        terms = ["s.%s * %d" % (name, 7 ** i) for i, name in enumerate(FIELDS)]
        # 21 * 256 * layout_value(FIELDS) exceeds u32 even without
        # user updates. Keep all seven radix-7 digits and a multiple of 256
        # in both variants. Every permutation has an odd sum, so dropping
        # the shared low bit preserves all 5040 distinct public layouts.
        unit = "(" + " + ".join(terms) + ")"
        if not wrapping:
            unit = "(" + unit + " >> 1)"
        stream.extend((f"bias(s:Data.Batch){check} = s.value + 256 * " + unit + ";\n").encode())
        expected = (expected + (layout_value(FIELDS) >> int(not wrapping)) * 256) & 0xffffffff
        for i in range(count):
            if i:
                initial = f"p{i - 1}(arg){marker}"
            else:
                start = f"Stage{stage - 1}.p{count - 1}(arg){marker}" if stage else "arg"
                initial = f"bias(Data.Batch({start},0,1,2,3,4,5,6)){check}"
            if objects or proposals:
                initial = "Acc(%s)" % initial
            stream.extend(("p%d(arg)%s = {\nv := %s;\n" % (i, marker, initial)).encode())
            if proposals:
                stream.extend(b"w := Acc(0);\n")
            rows = length + (stage * count + i < extra) - 4
            if reels:
                stream.extend(b"reel := Reel(100,15,4,3,15);\n")
                step, expected = reel_steps(stream, rows, step, expected)
                rows %= 4  # Fill only the trailing one to three lines with scalar steps.
            steps = (rows + 1) // 2 if proposals else rows
            left, right = "v", "w"
            for j in range(steps):
                mask = 1 + (step * 29 + step // 13) % 251
                term = 1 + (step * 73 + step // 19) % 251
                expected = ((expected ^ mask) + term) & 0xffffffff
                if proposals:
                    # Use the first result as the second argument source,
                    # then reverse roles. The reference needs only one u32.
                    gap = "\n    " if 2 * j + 1 < rows else " "
                    stream.extend((f"edit {left}.flip({mask}) as part,{gap}"
                                   f"{right}.addTo(part, {term}){check};\n").encode())
                    left, right = right, left
                else:
                    stream.extend((statement % (mask, term)).encode())
                step += 1
            if objects or proposals:
                stream.extend((left + ".current();\n}\n").encode())
            else:
                stream.extend(b"v;\n}\n")
        stream.extend(b"}\n")
    body = "Stage%d.p%d(read)" % (STAGES - 1, count - 1)
    body += marker
    main = "main = { print %s; 0; }" if report else "main = %s;"
    stream.extend(((main % body) + "\n").encode())
    assert stream.count(b"\n") == lines
    if wrapping:
        # Compare u32 arithmetic on the entire domain, including values near
        # UINT32_MAX. Preserve the checks inside the object's keep clauses.
        split = len(accumulator) + len(b"module Data {\nrecord Batch(value,a,b,c,d,e,f,g);\n}\n") if reels else 0
        code = stream[split:]
        for op in (b"+", b"-", b"*"):
            code = code.replace(b" " + op + b" ", b" " + op + b"% ")
        stream[split:] = code
    return bytes(stream), expected


def project_edits(src, repeat):
    # A permutation of the public fields changes every module's bias. XOR
    # masks touch only the low byte, so the high-byte change is predictable.
    from itertools import permutations, islice
    if repeat >= math.factorial(len(FIELDS)):
        raise ValueError("at most 5039 distinct layout changes")
    at = src.index(b"a,b,c,d,e,f,g")
    bits = int(b" = s.value + 256 * ((" in src)
    for fields in islice(permutations(FIELDS), 1, repeat + 1):
        shift = 256 * STAGES * ((layout_value(fields) >> bits) - (layout_value(FIELDS) >> bits))
        yield at, ",".join(fields).encode(), shift


class FinalFile:
    """Keep one delivery path and no cache. Never take over an existing file."""

    def __init__(self, path, target):
        self.path = path.absolute() if path else None
        self.target = target
        self.identity = None
        self.writes = 0
        self.total = 0
        self.durations = []
        if self.path is not None and os.path.lexists(self.path):
            raise ValueError("output already exists: %s" % self.path)

    @staticmethod
    def stamp(info):
        return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns

    def save(self, data):
        if self.path is None:
            return
        if not data:
            raise RuntimeError("empty successful image")
        start = time.perf_counter_ns()
        flags = os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0)
        if self.identity is None:
            flags |= os.O_CREAT | os.O_EXCL
        mode = 0o644 if self.target == "wasm32" else 0o755
        fd = os.open(self.path, flags, mode)
        try:
            if self.identity and self.stamp(os.fstat(fd)) != self.identity:
                raise RuntimeError("output changed during measurement")
            remaining = memoryview(data)
            while remaining:
                n = os.write(fd, remaining)
                if not n:
                    raise RuntimeError("short write")
                remaining = remaining[n:]
            os.ftruncate(fd, len(data))
            os.fsync(fd)
            self.identity = self.stamp(os.fstat(fd))
        finally:
            os.close(fd)
        self.durations.append((time.perf_counter_ns()-start)/1e6)
        self.writes += 1
        self.total += len(data)

    def runnable(self):
        return self.target == local_target() or (sys.platform == "darwin" and self.target == "macos-system")

    def check(self, data, expected):
        # These independent checks are entirely outside the timed path.
        if self.path:
            if self.path.read_bytes() != data:
                raise RuntimeError("saved image differs from compiler output")
            if self.runnable():
                run = subprocess.run([str(self.path)], input=bytes([7]), capture_output=True, timeout=30)
                if run.returncode or run.stdout != ("%d\n" % expected).encode() or run.stderr:
                    raise RuntimeError("native result mismatch: %s %s" % (run.returncode, run.stdout[:120]))
                return
        run = subprocess.run(["node", str(ROOT / "tools/run-measured.mjs"), self.target, str(expected)],
                             input=data, capture_output=True, timeout=60)
        if run.returncode:
            raise RuntimeError("result mismatch: %s" % run.stderr[:1000].decode("utf8", "replace"))

    def report(self):
        if self.path:
            print("final_path", str(self.path), "writes", self.writes, "written_bytes", self.total,
                  "write_fsync_p95_ms", "%.3f" % percentile(self.durations),
                  "final_sha256", hashlib.sha256(self.path.read_bytes()).hexdigest())
        how = ("osascript" if self.path and self.runnable() and self.target == "macos-system" else
               "embedded_wasm" if self.target == "macos-system" else
               "native" if self.path and self.runnable() else
               "node" if self.target == "wasm32" else "instruction_simulation")
        print("Every complete result checked by", how)


def local_target():
    import platform
    architecture = {"aarch64": "arm64", "arm64": "arm64", "x86_64": "x64", "amd64": "x64"}
    cpu = architecture.get(platform.machine().lower())
    os_name = {"darwin": "macos", "linux": "linux"}.get(sys.platform)
    return "%s-%s" % (os_name, cpu)


def percentile(values):
    return sorted(values)[math.ceil(0.95 * len(values))-1]


def limits_met(phase, times, peak, opened=None, idle=None):
    """Evaluate unrounded times and bytes. An absent RSS is not a pass."""
    limit = 10 if phase == "local" else 100
    failures = []
    if not times or any(not 0 < ms < limit for ms in times):
        failures.append(f"not every sample is below {limit} ms")
    if not 0 < peak <= 32 * 1024**2:
        failures.append("peak RSS missing or above 32 MiB")
    if phase != "full":
        if opened is None or not 0 < opened < 100:
            failures.append("session opening missing or >=100 ms")
        if not idle or len(idle) != len(times) or any(not 0 < rss <= 8 * 1024**2 for rss in idle):
            failures.append("idle RSS missing or above 8 MiB")
    if failures:
        print("FAILED limits", phase, ", ".join(failures), file=sys.stderr)
    return not failures


def distribution(values, limit):
    print("under_limit_ms", limit, "accepted", sum(v < limit for v in values), "trials", len(values))


def observe(block, executable, delivery=None):
    # wait4 returns per-child high water on macOS (bytes) and Linux (KiB).
    # Keep stdin, stdout and stderr in pipes. No compiler caches or test files.
    start = time.perf_counter_ns()
    proc = subprocess.Popen([str(executable)], stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        try:
            proc.stdin.write(block)
            proc.stdin.close()
        except BrokenPipeError:
            pass
        data = proc.stdout.read()
        err = proc.stderr.read()
        _, status, usage = os.wait4(proc.pid, 0)
        proc.returncode = os.waitstatus_to_exitcode(status)
    finally:
        if proc.returncode is None:
            proc.kill()
            proc.wait()
        proc.stdout.close()
        proc.stderr.close()
    if delivery and proc.returncode == 0:
        delivery.save(data)
    elapsed = (time.perf_counter_ns() - start) / 1e6
    peak = usage.ru_maxrss * (1 if sys.platform == "darwin" else 1024)
    return elapsed, peak, data, err.decode("utf8", "replace").strip(), proc.returncode


def local_edits(src, repeat):
    # Each selected literal grows by 256 once. The generator's XOR masks are
    # smaller than 256, so each step preserves the low byte and adds exactly
    # 256 to the final result. Vary the changed function and retain LEB width.
    import re
    if b"addTo(base:Acc" in src:
        pattern = rb"\.addTo\(part, ([1-9][0-9][0-9])\)[?]?;"
    elif b"object Acc(" in src:
        pattern = rb"edit v\.mix\(\d+, ([1-9][0-9][0-9])\)[?]?;"
    else:
        pattern = rb"\+%? ([1-9][0-9][0-9]);"
    candidates = [m.start(1) for m in re.finditer(pattern, src)]
    if len(candidates) < repeat:
        raise ValueError("increase --lines or reduce --repeat to use distinct three-digit updates")
    for i in range(repeat):
        offset = candidates[(len(candidates) // 2 + (i * len(candidates)) // repeat) % len(candidates)]
        yield offset, str(int(src[offset:offset + 3]) + 256).encode(), 256 * (i + 1)


def verify_wasm(result, expected):
    js = ('const b=require("node:fs").readFileSync(0);'
          'const inst=new WebAssembly.Instance(new WebAssembly.Module(b),{env:{read:()=>7}});'
          'console.log(inst.exports.main()>>>0)')
    test = subprocess.run(["node", "-e", js], input=result, capture_output=True)
    if test.returncode:
        raise RuntimeError("WebAssembly execution failed: " + test.stderr.decode("utf8", "replace")[:1000])
    actual = int(test.stdout)
    if actual != expected:
        raise RuntimeError("semantic mismatch: %d vs %d" % (actual, expected))
    return actual


def resident_sampler():
    """Read the idle compiler's RSS outside the timed interval."""
    if sys.platform == "darwin":
        # ps is setuid and cannot run under the read-only sandbox. Use
        # the same process directly, with sys/proc_info.h's proc_taskinfo.
        import ctypes as ct

        class TaskInfo(ct.Structure):
            _fields_ = [("virtual_size", ct.c_uint64), ("resident_size", ct.c_uint64),
                        ("times", ct.c_uint64 * 4), ("counters", ct.c_int32 * 12)]

        info = TaskInfo()
        task_info = 4  # PROC_PIDTASKINFO
        query = ct.CDLL("/usr/lib/libproc.dylib", use_errno=True).proc_pidinfo
        query.argtypes = [ct.c_int, ct.c_int, ct.c_uint64, ct.c_void_p, ct.c_int]
        query.restype = ct.c_int

        def sample(pid):
            count = query(pid, task_info, 0, ct.byref(info), ct.sizeof(info))
            if count != ct.sizeof(info):
                raise RuntimeError("cannot measure compiler RSS: proc_pidinfo returned %d, errno %d"
                                   % (count, ct.get_errno()))
            return info.resident_size

        return sample

    def sample(pid):
        result = subprocess.run(["ps", "-o", "rss=", "-p", str(pid)], capture_output=True)
        return int(result.stdout) * 1024 if result.stdout.strip().isdigit() else None

    return sample


def session_run(executable, tag, src, repeat, expected, public, delivery=None, require_limits=False):
    import struct
    sample = resident_sampler()
    edits = list((project_edits if public else local_edits)(src, repeat))
    working = bytearray(src)
    seen = set()
    def check(data, index, shift):
        _, _, image, err, status = observe(tag + working, executable)
        if status:
            raise RuntimeError("full reference failed: %s %s" % (image[:120], err))
        if data != image:
            raise RuntimeError("session result differs from full build at edit %d" % index)
        if tag != b"?":
            digest = hashlib.sha256(data).digest()
            if digest in seen:
                raise RuntimeError("edit did not produce a distinct program")
            seen.add(digest)
        if delivery:
            delivery.check(data, (expected + shift) & 0xffffffff)
        elif tag == b"b":
            verify_wasm(data, (expected + shift) & 0xffffffff)
    initial = b"@" + tag + struct.pack("<I", len(src)) + src
    first = time.perf_counter_ns()
    proc = subprocess.Popen([str(executable)], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    phases = []
    def exchange(packet, index, started, shift=0):
        try:
            proc.stdin.write(packet)
            proc.stdin.flush()
        except BrokenPipeError as error:
            # The compiler can reject a length before reading the body.
            # Preserve its diagnostic instead of reporting a transport error.
            detail = proc.stdout.read(4096).decode("utf-8", "replace").strip()
            raise RuntimeError("session rejected packet %d (%d bytes): %s" %
                               (index, len(packet), detail or "no diagnostic")) from error
        hdr = proc.stdout.read(14)
        if len(hdr) != 14 or hdr[0] != 64:
            raise RuntimeError("invalid session response %r" % (hdr + proc.stdout.read(200)))
        size, count, reused, mode = struct.unpack("<IIIB", hdr[1:])
        received = time.perf_counter_ns()
        data = proc.stdout.read(size)
        if len(data) != size:
            raise RuntimeError("incomplete response")
        transferred = time.perf_counter_ns()
        if delivery:
            delivery.save(data)
        saved = time.perf_counter_ns()
        elapsed = (saved - started) / 1e6
        if index:
            phases.append(((received-started)/1e6, (transferred-received)/1e6, (saved-transferred)/1e6))
        check(data, index, shift)
        return elapsed, count, reused, mode, size
    try:
        opened, count, _, _, size = exchange(initial, 0, first)
        times, reused, modes, idle = [], [], [], []
        for i, (offset, replacement, shift) in enumerate(edits, 1):
            n = len(replacement)
            working[offset:offset + n] = replacement
            packet = b"+" + struct.pack("<III", offset, n, n) + replacement
            duration, total, used, mode, size = exchange(packet, i, time.perf_counter_ns(), shift)
            if count != total:
                raise RuntimeError("number of functions changed")
            times.append(duration)
            reused.append(used)
            modes.append(mode)
            rss = sample(proc.pid)
            if rss is not None:
                idle.append(rss)
        proc.stdin.write(b"Q")
        proc.stdin.close()
        _, status, usage = os.wait4(proc.pid, 0)
        proc.returncode = os.waitstatus_to_exitcode(status)
        if proc.returncode != 0:
            raise RuntimeError("session compiler failed")
    finally:
        if proc.returncode is None:
            proc.kill()
            proc.wait()
        proc.stdout.close()
        try:
            proc.stdin.close()
        except BrokenPipeError:
            pass  # The failed exchange already raised the compiler diagnostic.
    print("public_type" if public else "local", "distinct_images", len(seen))
    print("session_open_ms %.3f distinct_offsets %d functions %d min_reused %d patches %d" %
          (opened, len(set(item[0] for item in edits)), count, min(reused), modes.count(1)))
    peak = usage.ru_maxrss * (1 if sys.platform == "darwin" else 1024)
    print("edit_median_ms %.3f edit_p95_ms %.3f max_ms %.3f peak_bytes %d idle_bytes %s output_bytes %d" %
          (statistics.median(times), sorted(times)[math.ceil(0.95 * len(times)) - 1],
           max(times), peak, max(idle) if len(idle) == repeat else None, size))
    distribution(times, 100 if public else 10)
    longest = times.index(max(times))
    print("slowest_edit %d source_offset %d header_ms %.3f transfer_ms %.3f save_ms %.3f" %
          (longest + 1, edits[longest][0], *phases[longest]))
    print("All edits matched separate full builds. Compiler process RSS only.")
    if require_limits and not limits_met("public" if public else "local", times, peak, opened, idle):
        return 1
    return 0


def main():
    arg = argparse.ArgumentParser()
    arg.add_argument("file", nargs="?", type=pathlib.Path)
    arg.add_argument("--target", choices=TAGS, default=local_target())
    arg.add_argument("--release", action="store_true", help="link only reachable functions")
    arg.add_argument("--compiler", choices=("native", "seed"), default="native")
    arg.add_argument("--workload", choices=("add", "mixed", *PROJECTS), default="add")
    arg.add_argument("--lines", type=int)
    arithmetic = arg.add_mutually_exclusive_group()
    arithmetic.add_argument("--recover", action="store_true", help="propagate checked arithmetic errors up to main")
    arithmetic.add_argument("--wrapping", action="store_true", help="use explicit wrapping u32 for generated project arithmetic")
    arg.add_argument("--repeat", type=int, default=1)
    arg.add_argument("--require-limits", action="store_true",
                     help="require every full build, session open and public edit <100 ms, local edits <10 ms, "
                          "peak compiler RSS <=32 MiB and idle RSS <=8 MiB")
    arg.add_argument("--session", action="store_true", help="use a resident compiler and a different edit on every iteration")
    arg.add_argument("--public", action="store_true", help="permute a record layout shared by all stage modules")
    arg.add_argument("--suite", action="store_true", help="run full, local and public edits with full-value verification")
    arg.add_argument("--output", type=pathlib.Path, help="save each --suite result to the same new final path and fsync")
    opts = arg.parse_args()
    if opts.output and not opts.suite:
        arg.error("--output is available with --suite")
    if opts.suite and (opts.session or opts.public or opts.release or opts.file or not opts.lines or
                       opts.target == "check" or opts.workload not in PROJECTS or opts.compiler != "native"):
        arg.error("--suite requires --lines N --workload project, objects, proposals or reels with a native development compiler")
    if not hasattr(os, "wait4"):
        arg.error("this memory observer requires wait4 on macOS or Linux")
    if opts.release and (opts.session or opts.target == "check"):
        arg.error("--release requires a one-shot build with an output target")
    if (opts.wrapping or opts.recover) and (opts.workload not in PROJECTS or opts.lines is None):
        arg.error("--wrapping and --recover require --lines and a project workload")
    if opts.public and (not opts.session or opts.workload not in PROJECTS):
        arg.error("--public requires --session --workload project, objects, proposals or reels")
    if opts.session and (opts.compiler != "native" or opts.lines is None or opts.lines < 20):
        arg.error("--session requires the native compiler and --lines >= 20")
    if opts.repeat < 1 or (opts.lines is None) == (opts.file is None):
        arg.error("choose either FILE or --lines N, with a positive repeat count")
    if opts.lines is None:
        if opts.file.is_dir():
            files = sorted((p for p in opts.file.glob("*.jal") if p.is_file() and not p.name.startswith(".")),
                           key=lambda p: os.fsencode(p.name))
            if not files:
                arg.error("No .jal files in the project directory")
            src = b"\n".join(p.read_bytes() for p in files)
        else:
            src = opts.file.read_bytes()
        expected = None
    elif opts.workload in PROJECTS:
        src, expected = project_source(opts.lines, report=opts.suite, objects=opts.workload == "objects",
                                       proposals=opts.workload == "proposals", reels=opts.workload == "reels",
                                       wrapping=opts.wrapping, recover=opts.recover)
        if opts.suite:
            list(local_edits(src, opts.repeat))
            list(project_edits(src, opts.repeat))
    else:
        src, expected = {"add": source_for, "mixed": mixed_source}[opts.workload](opts.lines)
    packet = (b"R" if opts.release else b"") + TAGS[opts.target] + src
    executable = ROOT / "bin/jalc"
    if opts.compiler == "seed":
        packet = (ROOT / "bin/jalc.j0").read_bytes() + b"\0" + packet
        executable = ROOT / "bin/j0"
        if not executable.is_file():
            executable = ROOT / "bin/j0-self"
    if not executable.is_file():
        arg.error("Run ./bootstrap/self first")
    times, peaks, digest = [], [], None
    print(opts.compiler + ("-release" if opts.release else ""), opts.workload if opts.lines else str(opts.file), opts.target, "lines", len(src.splitlines()),
          "source_bytes", len(src), "runs", opts.repeat)
    if opts.wrapping:
        print("arithmetic wrapping u32 (checked object constraints)")
    if opts.lines and opts.workload == "objects":
        print("object_edits", src.count(b"edit v.mix("))
    if opts.lines and opts.workload == "proposals":
        print("joint_edits", src.count(b".addTo(part, "))
    if opts.lines and opts.workload == "reels":
        print("reel_edits", src.count(b"edit reel."))
    if opts.suite or opts.session:
        print("source_sha256", hashlib.sha256(src).hexdigest(),
              "compiler_sha256", hashlib.sha256(executable.read_bytes()).hexdigest())
    if opts.session:
        return session_run(executable, TAGS[opts.target], src, opts.repeat, expected, opts.public,
                           require_limits=opts.require_limits)
    delivery = FinalFile(opts.output, opts.target) if opts.suite else None
    for run in range(opts.repeat):
        ms, peak, result, err, status = observe(packet, executable, delivery)
        if status and opts.compiler == "native":
            err = result[:512].decode("utf8", "replace") + err
        if status != 0 or (not result and opts.target != "check"):
            print("FAILED run", run + 1, "exit", status, "ms", round(ms, 3),
                  "peak_bytes", peak, "output_bytes", len(result), err)
            return 1
        value = hashlib.sha256(result).hexdigest()
        if digest is not None and digest != value:
            raise RuntimeError("different output for the same input")
        if delivery:
            delivery.check(result, expected)
        digest = value
        times.append(ms)
        peaks.append(peak)
    print("median_ms %.3f p95_ms %.3f max_ms %.3f peak_bytes %d output_bytes %d" %
          (statistics.median(times), sorted(times)[math.ceil(0.95 * len(times)) - 1],
           max(times), max(peaks), len(result)))
    print("sha256", digest)
    distribution(times, 100)
    status = int(opts.require_limits and not limits_met("full", times, max(peaks)))
    if delivery:
        for public in (False, True):
            status |= session_run(executable, TAGS[opts.target], src, opts.repeat, expected, public,
                                  delivery, opts.require_limits)
        delivery.report()
        print("Diagnostic only: in-memory source, one compiler process, no process-tree or file-event trace.")
        return status
    if opts.target == "wasm32" and expected is not None:
        print("wasm result verified", verify_wasm(result, expected))
    print("Diagnostic only: output pipe, one child, no file save, no incremental session.")
    return status


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (RuntimeError, ValueError, OSError, subprocess.TimeoutExpired) as error:
        print("FAILED", error, file=sys.stderr)
        sys.exit(1)
