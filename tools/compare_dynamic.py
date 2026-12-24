#!/usr/bin/env python3
"""Time fresh runtime u32 requests through a generated project.

Each round launches a new process and measures (1) first response, (2) an
individual warm request and (3) a batch including *all* request and reply
bytes. The input words are not part of either executable. Use --dependent to
make each input depend on every earlier result in the batch. Both modes
return every answer, and neither can skip later inputs. Compare fixed
source in both Jalium modes, ordinary optimized C++ and C++ specializations.
--isolate times a separate batch of fresh inputs from a one-byte start
signal through a completion byte, excluding bulk I/O. The default end-to-end
timings remain available in the same run. --recover uses all 32 input bits
and returns the actual failure code for each overflowing item. Use --previous
to interleave matching builds and runs from an earlier Jalium compiler.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import random
import shutil
import statistics
import struct
import subprocess
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from compare import (CPP_BEGIN, MASK, ROOT, build, cpp_options, cpp_source, cpp_table_source,
                     delta_table, finish, measured_process, project, report, rss_method, stages, target)

DEFAULTS = ("jalium", "jalium-dev", "cpp", "cpp-table")
VARIANTS = DEFAULTS + ("cpp-split", "cpp-byte")
RECOVER = DEFAULTS + ("cpp-planes", "cpp-carry")
CAPACITY = 65536
HEADER = b"buffer prefix[4];buffer data[262144];\n"
DRIVER = """main [received=read into prefix[0..4]] = {
    received==0 => 0;
    received!=4 => 65;
    count=prefix[0:le32];
    count>65536 => 65;
    bytes=count<<2;
    read into data[0..bytes]!=bytes => 65;
    each i < count {
        offset=i<<2;
        value=data[offset:le32];
        result=%s;
        data[offset:le32]->result;
    }
    write from data[0..bytes];
    next read into prefix[0..4];
}
"""
CPP_DRIVER = """
alignas(64) static U input[65536];
static long receive(void* ptr, U size) {
    U i = 0;
    while (i != size) {
        long n=read(0,static_cast<char*>(ptr)+i,size-i);
        if (n<=0) return !i && !n ? 0 : -1;
        i+=U(n);
    }
    return size;
}
int main() {
    for (;;) {
        U count;
        long received=receive(&count,4);
        if (!received) return 0;
        if (received!=4 || count>65536) return 65;
        U bytes=count*4;
        if (receive(input,bytes)!=bytes) return 65;
        for (U i=0;i<count;++i) input[i]=transform(input[i]);
        for (U i=0;i<bytes;) {
            long n=write(1,reinterpret_cast<char*>(input)+i,bytes-i);
            if (n<=0) return 73;
            i+=U(n);
        }
    }
}
"""



# Only timed batch requests set bit 31. Handshakes surround the transform
# loop so payload transfer and all result bytes stay out of the kernel
# interval. The response must still match in full.
def gated_jal(driver):
    return (driver.replace("count=prefix[0:le32];", """header=prefix[0:le32];
    count=header & 0x7fff_ffff;
    gated=header >> 31;""")
            .replace("    each i", "    when gated!=0 { write 1; read!=1 => 65; }\n    each i")
            .replace("    write from", "    when gated!=0 { write 2; read!=2 => 65; }\n    write from"))


def gated_cpp(driver):
    driver = driver.replace("        if (received!=4 || count>65536) return 65;",
                            """        if (received!=4) return 65;
        bool gated = count >> 31;
        count &= 0x7fffffffu;
        if (count>65536) return 65;""")
    for anchor, i in [("        if (receive(input,bytes)!=bytes) return 65;", 1),
                      ("        for (U i=0;i<bytes;) {", 2)]:
        barrier = f"""        if (gated) {{
            unsigned char token = {i};
            if (write(1,&token,1)!=1) return 73;
            if (receive(&token,1)!=1 || token!={i}) return 65;
        }}"""
        driver = driver.replace(anchor, anchor+"\n"+barrier if i==1 else barrier+"\n"+anchor)
    return driver


def isolate(child, case):
    payload, expected = case
    gate = struct.pack("<I", 0x80000000 | (len(expected)//4))
    child.stdin.write(gate + payload[4:])
    child.stdin.flush()
    if child.stdout.read(1)!=b"\1":
        raise RuntimeError(f"{child.args[0]} missing ready signal")
    start = time.perf_counter_ns()
    child.stdin.write(b"\1")
    child.stdin.flush()
    done = child.stdout.read(1)
    end = time.perf_counter_ns()
    if done!=b"\2":
        raise RuntimeError(f"{child.args[0]} missing completion signal")
    child.stdin.write(b"\2")
    child.stdin.flush()
    if child.stdout.read(len(expected))!=expected:
        raise RuntimeError(f"{child.args[0]} incorrect gated output")
    return end-start



def checked_path(steps, value):
    """Return the mathematical result and largest checked value on this path."""
    peak = value
    offset = 256*(sum(i*7**i for i in range(7)) >> 1)
    for bias, ops in steps:
        if bias:
            value += offset
            if value > peak:
                peak = value
        for edit, a, b in ops:
            if edit:
                probe = value+a
                if probe > peak:
                    peak = probe
                frames = (probe & 15)+1
                value = ((value ^ frames)+b) ^ (160-4*frames) ^ (60-3*frames)
            else:
                value = (value ^ a)+b
            # XOR after a sum can change only its low byte. Comparing
            # peaks at multiples of 256 is exact for u32 overflow.
            if value > peak:
                peak = value
    return value, peak


def checked_limits(steps, table):
    # The oracle executes every stage, separately from delta_table.
    # For x=256*h+i, every intermediate word is 256*h plus its value
    # on lane i, up to the first overflow. Use all 256 distinct thresholds.
    limits = []
    for i in range(256):
        answer, peak = checked_path(steps, i)
        if answer != (i+table[i]) & MASK or peak > MASK:
            raise RuntimeError(f"unrepresentable result at low byte {i}")
        limits.append(MASK-(peak & ~255))
    return limits


def checked_cpp(steps, table, limits, variant):
    # The direct implementation uses a compact operation stream, including
    # all checked probes and terms. Code generation stays fast for 100k lines.
    if variant == "cpp":
        records = []
        offset = 256*(sum(i*7**i for i in range(7)) >> 1)
        for bias, ops in steps:
            if bias:
                records.append(str(offset | 0x80000000)+"u")
            for edit, a, b in ops:
                records.append(str((int(edit)<<16) | (a<<8) | b))
        body = "static constexpr U program[] = {"+",".join(records)+"};\n" + """
static inline U transform(U x) {
    for (U op: program) {
        if (op>>31) {
            if (__builtin_add_overflow(x,op&0x7fffffffu,&x)) return 75;
            continue;
        }
        U a=(op>>8)&255, b=op&255;
        if (op>>16) {
            U probe;
            if (__builtin_add_overflow(x,a,&probe)) return 75;
            U frames=(probe&15)+1;
            if (__builtin_add_overflow(x^frames,b,&x)) return 75;
            x ^= (160-4*frames)^(60-3*frames);
        } else if (__builtin_add_overflow(x^a,b,&x)) return 75;
    }
    return x;
}
"""
    elif variant == "cpp-carry":
        # The last sum can check itself only if its carry agrees with
        # every earlier check for all high bytes. Otherwise also load the
        # largest safe prefix, including transient frame-count probes.
        data = ",".join(str(d)+"u" for d in table)
        if all(limit == MASK-((i+delta) & ~255)
               for i,(delta,limit) in enumerate(zip(table,limits))):
            body = "static constexpr U delta[] = {"+data+"};\n" + """
static inline U transform(U x) {
    U value;
    bool failed=__builtin_add_overflow(x,delta[x&255],&value);
    return failed ? 75 : value;
}
"""
        else:
            rows = ",".join("{%du,%du}"%(d,MASK-m+255-i) for i,(d,m) in enumerate(zip(table,limits)))
            body = "struct Row { U delta, guard; };\nstatic constexpr Row image[] = {"+rows+"};\n" + """
static inline U transform(U x) {
    Row row=image[x&255];
    U unused;
    bool failed=__builtin_add_overflow(x,row.guard,&unused);
    return failed ? 75 : x+row.delta;
}
"""
    elif variant == "cpp-table":
        rows = ",".join("{%du,%du}"%(d,m) for d,m in zip(table,limits))
        body = "struct Row { U delta, limit; };\nstatic constexpr Row image[] = {"+rows+"};\n" + """
static inline U transform(U x) {
    Row row=image[x&255];
    return x<=row.limit ? x+row.delta : 75;
}
"""
    else:
        assert variant=="cpp-planes"
        body = ("static constexpr U delta[]={"+",".join(str(d)+"u" for d in table)+"};\n"+
                "static constexpr U limit[]={"+",".join(str(m)+"u" for m in limits)+"};\n" + """
static inline U transform(U x) {
    U i=x&255;
    return x<=limit[i] ? x+delta[i] : 75;
}
""")
    return (CPP_BEGIN+body+"int main(){}").encode()


def feedback_cpp(table, limits, gated):
    # Keep the next lookup independent of the completed high word. When
    # a guard fires both accumulators restart from the same error code.
    delta = ",".join(f"{d}u" for d in table)
    low = ",".join(str((d+i)&255) for i,d in enumerate(table))
    arrays = (f"alignas(64) static constexpr U delta[] = {{{delta}}};\n"
              f"alignas(64) static constexpr unsigned char resultByte[] = {{{low}}};\n")
    if all(limit == MASK-((i+d)&~255) for i,(d,limit) in enumerate(zip(table,limits))):
        arithmetic = "U value; bool fail=__builtin_add_overflow(mixed,delta[index],&value);"
    else:
        guards = ",".join(f"{MASK-limit+255-i}u" for i,limit in enumerate(limits))
        arrays += f"alignas(64) static constexpr U guard[] = {{{guards}}};\n"
        arithmetic = ("U ignored; bool fail=__builtin_add_overflow(mixed,guard[index],&ignored);"
                      " U value=mixed+delta[index];")
    body = """U prior=0;
        unsigned char low=0;
        for (U i=0; i<count; ++i) {
            U word=input[i], mixed=word^prior;
            unsigned char index=static_cast<unsigned char>(word)^low;
            @
            low=fail ? 75 : resultByte[index];
            input[i]=prior=fail ? 75 : value;
        }""".replace("@", arithmetic)
    driver = CPP_DRIVER.replace("for (U i=0;i<count;++i) input[i]=transform(input[i]);", body)
    return (CPP_BEGIN+arrays+(gated_cpp(driver) if gated else driver)).encode()


def boundaries(table, limits, dependent):
    """Exercise the exact last success and first failure of every byte lane."""
    prior = 0
    words = []
    for i, threshold in enumerate(limits):
        safe = (threshold & ~255)+i
        for value in (safe, safe+256):
            if value>MASK:
                continue
            words.append(value^prior)
            if dependent:
                prior = 75 if value>threshold else (value+table[i]) & MASK
    return words


def prepare(workload, lines, dependent=False, checked=False, gated=False, recover=False):
    original, expected = project(workload, lines, checked=checked, recover=recover)
    core, entry = original.split(b"\nmain [received", 1)
    call = entry.split(b"updated = ", 1)[1].split(b";", 1)[0]
    if not core.startswith(b"buffer packet[8];\n") or call.count(b"(v)") != 1:
        raise ValueError("unexpected project input")
    arg = b"(value ^ prior)" if dependent else b"(value)"
    if recover:
        if not call.endswith(b"?"):
            raise ValueError("expected a fallible stage in recovery mode")
        call = call[:-1] + b" catch error => error"
    if checked:
        # 30 input bits, 21 half-layout biases and at most one million
        # steps adding at most 506 each still leave room below 2^32.
        # Every branch and arithmetic check is still present in the source.
        arg = b"("+arg+b" & 0x3fff_ffff)"
    call = call.replace(b"(v)", arg).decode()
    driver = DRIVER % call
    if dependent:
        driver = driver.replace("    each", "    prior:=0;\n    each")
        driver = driver.replace("        data[offset:le32]->result;",
                                "        prior->result;\n        data[offset:le32]->result;")
    if gated:
        driver = gated_jal(driver)
    return HEADER + core.split(b"\n", 1)[1] + b"\n" + driver.encode(), expected


def cpp_driver(code, dependent=False, split=None, byte_index=False, checked=False, gated=False):
    core, _ = code.rsplit(b"int main()", 1)
    driver = CPP_DRIVER
    if dependent:
        impl = """U prior = 0;
        for (U i=0; i<count; ++i) input[i] = prior = transform(input[i]^prior);"""
        if split is not None:
            table = [(x+i) & MASK for i,x in enumerate(split)]
            core += ("static constexpr U image[256]={" +
                     ",".join(str(x)+"u" for x in table) + "};\n").encode()
            if byte_index:
                core += ("static constexpr unsigned char lowByte[256]={" +
                         ",".join(str(x&255) for x in table) + "};\n").encode()
            # Let the lower byte advance without waiting for the high sum.
            impl = """U prior = 0, low = 0;
        for (U i=0; i<count; ++i) {
            U word = input[i];
            U index = (word^low)&255u;
            U delta = image[index];
            low = @;
            input[i] = prior = ((word^prior)&~255u) + delta;
        }""".replace("@", "lowByte[index]" if byte_index else "delta")
        driver = driver.replace("for (U i=0;i<count;++i) input[i]=transform(input[i]);", impl)
    if checked:
        # The same domain proof allows C++ to omit all overflow checks.
        driver = driver.replace("transform(input[i])","transform(input[i]&0x3fffffffu)")
        driver = driver.replace("transform(input[i]^prior)","transform((input[i]^prior)&0x3fffffffu)")
        driver = driver.replace("((word^prior)&~255u)","((word^prior)&0x3fffff00u)")
    return core + (gated_cpp(driver) if gated else driver).encode()


def message(words, table, dependent=False, checked=False, limits=None, counts=None):
    output = []
    prior = 0
    for word in words:
        value = (word ^ prior) & (0x3fffffff if checked else MASK)
        result = (value+table[value & 255]) & MASK
        if limits is not None and value>limits[value & 255]:
            result = 75
            if counts is not None:
                counts[0] += 1
        output.append(result)
        if dependent:
            prior = result
    result = struct.pack("<%dI" % len(words), *output)
    payload = struct.pack("<I", len(words)) + struct.pack("<%dI" % len(words), *words)
    return payload, result


def exchange(child, case):
    payload, expected = case
    start = time.perf_counter_ns()
    child.stdin.write(payload)
    child.stdin.flush()
    actual = child.stdout.read(len(expected))
    end = time.perf_counter_ns()
    if actual != expected:
        where = next((i for i,(a,b) in enumerate(zip(expected,actual)) if a!=b),len(actual))
        raise RuntimeError(f"{child.args[0]} wrong result at word {where//4}")
    return end-start


def run(path, first, single, batch, checks=(), separate=None):
    start = time.perf_counter_ns()
    # On Linux the Python driver's inherited RSS can exceed the whole
    # application. Use the same small parent as the build meter.
    child = measured_process([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    try:
        exchange(child, first)
        launch = time.perf_counter_ns()-start
        for case in checks:
            exchange(child, case)
        warm = exchange(child, single)
        elapsed = exchange(child, batch)
        if separate is not None:
            kernel = isolate(child, separate)
        child.stdin.close()
        if child.stdout.read():
            raise RuntimeError(f"{path} extra output")
        rss = finish(child)
    finally:
        if child.returncode is None:
            child.kill()
            child.wait()
        child.stdin.close()
        child.stdout.close()
    count = len(batch[1]) // 4
    return {"launch_ms": launch/1e6, "single_us": warm/1000, "batch_us": elapsed/1000,
            "ns": elapsed/count, "runtime_peak_bytes": rss, "rss_method": rss_method(),
            **({"kernel_ns": kernel/(len(separate[1])//4), "kernel_us": kernel/1000}
               if separate is not None else {})}


def distribution(values):
    data = sorted(values)
    return {"n": len(data), "min": data[0], "median": statistics.median(data),
            "p95": data[math.ceil(.95*len(data))-1], "max": data[-1]}


def verify_truncation(path, gated=False):
    for data in [b"\x01", struct.pack("<I",CAPACITY+1), struct.pack("<II",2,3)]:
        r = subprocess.run([path],input=data,capture_output=True)
        if r.returncode!=65 or r.stdout:
            raise RuntimeError(f"{path} invalid request {data!r} was not rejected")

    if gated:
        header = struct.pack("<II", 0x80000001, 7)
        for tokens, reply in ((b"", b"\1"),(b"!", b"\1"),(b"\1", b"\1\2"),(b"\1!", b"\1\2")):
            r = subprocess.run([path],input=header+tokens,capture_output=True)
            if r.returncode!=65 or r.stdout!=reply:
                raise RuntimeError(f"{path} invalid gate {tokens!r} was not rejected")


def recover_sources(keys, steps, table, limits, dependent, isolate):
    """Generate the checked controls for a live run or a later source audit."""
    programs = {}
    for name in keys:
        if name == "cpp-feedback":
            programs[name] = feedback_cpp(table, limits, isolate)
        elif name.startswith("cpp"):
            code = checked_cpp(steps, table, limits, name)
            programs[name] = cpp_driver(code, dependent, gated=isolate)
    return programs


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--workload", choices=("reels","objects","proposals","project"), default="reels")
    args.add_argument("--lines", type=int, default=100000)
    args.add_argument("--words", type=int, default=4096)
    args.add_argument("--batches", type=int, default=31)
    args.add_argument("--builds", type=int, default=3)
    args.add_argument("--seed", type=int, default=20261221)
    args.add_argument("--compiler", type=Path, default=ROOT/"bin/jalc")
    args.add_argument("--previous", type=Path, help="run selected Jalium variants with this compiler too")
    args.add_argument("--cxx", default=os.environ.get("CXX","clang++"))
    args.add_argument("--add-flag", action="append", default=[])
    args.add_argument("--variants", choices=VARIANTS+("cpp-planes","cpp-carry","cpp-feedback"), nargs="+")
    args.add_argument("--checked", action="store_true", help="checked arithmetic on values masked to 30 bits")
    args.add_argument("--recover", action="store_true", help="check all u32 inputs, return the caught status on each failure")
    args.add_argument("--dependent", action="store_true", help="XOR each input with the previous answer")
    args.add_argument("--isolate", action="store_true", help="time another fresh batch with bulk transfers outside the timed interval")
    args.add_argument("--raw", action="store_true")
    opts = args.parse_args()
    if opts.recover and opts.checked:
        args.error("--recover and --checked select different input domains")
    allowed = RECOVER if opts.recover else VARIANTS
    if opts.recover and opts.dependent:
        allowed += ("cpp-feedback",)
    opts.variants = opts.variants or (allowed if opts.recover or opts.dependent else DEFAULTS)
    if not set(opts.variants).issubset(allowed):
        args.error("incompatible variants for arithmetic mode")
    keys = list(opts.variants)
    if any(k in ("cpp-byte","cpp-split") for k in keys) and not opts.dependent:
        args.error("cpp-split and cpp-byte require --dependent")
    if len(set(keys))!=len(keys):
        args.error("duplicate variant")
    if not 2000<=opts.lines<=1000000 or not 1<=opts.words<=CAPACITY or min(opts.batches,opts.builds)<1:
        args.error("use 2000..1000000 lines, 1..65536 words and positive run counts")
    # Validate the pair before generating a large project or looking up C++.
    previous = None
    modes = []
    if opts.previous is not None:
        previous = opts.previous.resolve()
        if not previous.is_file() or not os.access(previous, os.X_OK):
            args.error("--previous requires an executable compiler")
        modes = [k for k in keys if k.startswith("jalium")]
        if not modes:
            args.error("--previous requires a Jalium variant")
    products = keys + [k+"-previous" for k in modes]
    paths = {k: ROOT/"bin"/f"compare-dynamic-{opts.workload}-{k}" for k in products}
    compilers = (opts.compiler.resolve(), previous)
    if any(p.resolve() in compilers for p in paths.values()):
        args.error("compiler and benchmark product paths must be distinct")
    src, expected = prepare(opts.workload,opts.lines,opts.dependent,opts.checked,opts.isolate,opts.recover)
    steps = list(stages(opts.workload, opts.lines))
    start = time.perf_counter_ns()
    table = delta_table(steps,checked=opts.checked or opts.recover)
    limits = checked_limits(steps,table) if opts.recover else None
    table_ms = (time.perf_counter_ns()-start)/1e6
    if (7+table[7])&MASK!=expected:
        raise RuntimeError("independent implementation does not match the generator")
    cxx,flags = shutil.which(opts.cxx), cpp_options()+opts.add_flag
    if not cxx and any(k.startswith("cpp") for k in keys):
        args.error("C++ compiler not found")
    programs = {"jalium":src,"jalium-dev":src}
    if opts.recover:
        programs.update(recover_sources(keys, steps, table, limits, opts.dependent, opts.isolate))
    elif "cpp" in keys:
        programs["cpp"] = cpp_driver(cpp_source(steps,checked=opts.checked),opts.dependent,checked=opts.checked,gated=opts.isolate)
    for name in ("cpp-table","cpp-split","cpp-byte"):
        if not opts.recover and name in keys:
            programs[name] = cpp_driver(cpp_table_source(table),opts.dependent,
                                        None if name=="cpp-table" else table,name=="cpp-byte",opts.checked,opts.isolate)
    # Keep build()'s mode names intact. Only the product path and the
    # result key distinguish a previous binary of the same mode.
    builds = {k: (k, opts.compiler if k.startswith("jalium") else cxx) for k in keys}
    comparison = {}
    if previous is not None:
        builds.update({k+"-previous": (k, previous) for k in modes})
        keys = list(builds)
        comparison["previous_compiler_sha256"] = hashlib.sha256(previous.read_bytes()).hexdigest()
        comparison["source_sha256"] = {k: hashlib.sha256(programs[v]).hexdigest()
                                       for k, (v, _) in builds.items()}
        comparison["builds"] = opts.builds
        comparison["batches"] = opts.batches
        if any(k.startswith("cpp") for k in keys):
            comparison["cxx_version"] = subprocess.check_output([cxx, "--version"], text=True).splitlines()[0]
    print(json.dumps({"workload":opts.workload,"mode":"dependent" if opts.dependent else "dynamic","target":target(),
                      "lines":opts.lines,"source_lines":src.count(b"\n"),"words":opts.words,
                      "compiler_sha256":hashlib.sha256(opts.compiler.read_bytes()).hexdigest(),**comparison,
                      "sha256":hashlib.sha256(src).hexdigest(),"seed":opts.seed,"cxx":cxx,"flags":flags,
                      "table_generation_ms":table_ms,"isolate":opts.isolate,"arithmetic":"checked-u32-recovery" if opts.recover else "checked-u32-input30" if opts.checked else "wrapping-u32"}),flush=True)
    rows = {k:[] for k in keys}
    order = random.Random(opts.seed ^ 0x100000)
    for _ in range(opts.builds):
        order.shuffle(keys)
        for key in keys:
            variant, compiler = builds[key]
            row = build(paths[key],variant,programs[variant],compiler,flags)
            rows[key].append(row)
            print(json.dumps({"built":key,**row}),flush=True)
    def case(words,counts=None):
        return message(words,table,opts.dependent,opts.checked,limits,counts)

    checks = [case(words) for words in ([],list(range(256)),[MASK-i for i in range(256)])]
    if opts.recover:
        checks.append(case(boundaries(table,limits,opts.dependent)))
    test = case([7])
    for k in keys:
        verify_truncation(paths[k],opts.isolate)
        run(paths[k],test,test,test,checks=checks,separate=test if opts.isolate else None)
    # The request stream is independent of build order and the number of variants.
    rng = random.Random(opts.seed)
    digest = hashlib.sha256()
    kernel_rng = random.Random(opts.seed ^ 0x200000)
    kernel_digest = hashlib.sha256()
    counts, kernel_counts = [0], [0]
    for _ in range(opts.batches):
        order.shuffle(keys)
        first = case([rng.getrandbits(32)])
        single = case([rng.getrandbits(32)])
        batch = case([rng.getrandbits(32) for _ in range(opts.words)],counts)
        for payload,answer in (first,single,batch):
            digest.update(payload)
            digest.update(answer)
        separate = None
        if opts.isolate:
            separate = case([kernel_rng.getrandbits(32) for _ in range(opts.words)],kernel_counts)
            for block in separate:
                kernel_digest.update(block)
        for key in keys:
            rows[key].append(run(paths[key],first,single,batch,separate=separate))
    print(json.dumps({"verified_per_variant":(opts.words+2)*opts.batches,
                      "stream_sha256":digest.hexdigest(),
                      **({"batch_overflows":counts[0],"kernel_overflows":kernel_counts[0]} if opts.recover else {}),
                      **({"kernel_verified_per_variant":opts.words*opts.batches,
                          "kernel_stream_sha256":kernel_digest.hexdigest()} if opts.isolate else {})}),flush=True)
    for key in builds:
        stats=report(rows[key])
        stats["single_us"]=distribution([r["single_us"] for r in rows[key] if "single_us" in r])
        if opts.isolate:
            for metric in ("kernel_ns","kernel_us"):
                stats[metric]=distribution([r[metric] for r in rows[key] if metric in r])
        print(json.dumps({"result":key,**stats,**({"raw":rows[key]} if opts.raw else {})}),flush=True)


if __name__=="__main__":
    main()
