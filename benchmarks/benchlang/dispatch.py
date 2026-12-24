#!/usr/bin/env python3
"""Compare the same compiled loop with/without checkpointing and seven C++ controls.

Each request carries a fresh state seed and the requested number of calls.
The host starts timing before sending the two words, stops on the final
newline, and checks every result. No request overlaps another request.
"""
import argparse
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path
import random
import shutil
import statistics
import subprocess
import sys
import time

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT/"tools"))
from compare import build, cpp_options, finish, target
from compare_affine import build_comparison

DEFAULT = 88675123
CALLS = 64000000


def section(source, start, end):
    a = source.index(start)
    b = source.index(end, a)
    return source[a:b]


def program():
    # Reuse the actual role, objects, helpers and traversal. Replace only
    # the constants with arguments and reset the list for each request.
    text = (HERE/"tuned.jal").read_text()
    loop = section(text, "makeOp(k,p)", "textBench()?")
    loop = loop.replace("dispatch() = {\n    x := 88675123;", """dispatch(seed,calls) = {
    ops.size -> 0;
    x := seed;""").replace("each j < 64000000", "each j < calls")
    src = (section(text, "record Wide", "record Node")
           + section(text, "object AddOp", "record Group")
           + section(text, "list ops", "buffer packed")
           + "buffer input[8];\n"
           + section(text, "addWide(a:", "// Trial divisibility")
           + loop + r"""
main [at=0] = {
    got=read into input[at..8];
    got==0 => { at==0 => 0; 65; }
    at+got<8 => next at+got;
    do report(dispatch(input[0:le32],input[4:le32]));
    next 0;
}
""")
    return src.encode()


def cpp_flags(host):
    # The variant control needs the standard C++ runtime on macOS.
    return [flag for flag in cpp_options(host) if flag != "-nostdlib++"]


def controls():
    text = (HERE/"tuned.cpp").read_text()
    src = (section(text, "#include", "double now()")
           + section(text, "std::uint32_t xorshift", "// Trial divisibility")
           + "using U = std::uint32_t;\n"
           + section(text, "struct Add", "int main()") + r"""
int main() {
    U data[2];
    while (true) {
        const auto n=std::fread(data,1,sizeof data,stdin);
        if (n==0 && std::feof(stdin)) return 0;
        if (n!=sizeof data) return 65;
        std::printf("%lld\n",RUN(data[1],data[0]));
        if (std::fflush(stdout)) return 73;
    }
}
""")
    return {name: src.replace("RUN(", function+"(").encode() for name, function in (
        ("cpp-variant", "variant_dispatch"), ("cpp-packed", "bench_dispatch<0>"),
        ("cpp-cycle", "bench_dispatch<1>"), ("cpp-table", "bench_dispatch<2>"),
        ("cpp-adaptive", "bench_dispatch<3,5>"), ("cpp-128", "bench_dispatch<3,7>"),
        ("cpp-256", "bench_dispatch<3,8>"))}


def reference(x, calls, *, skip_periods=False):
    mask = 0xffffffff
    ops = []
    for _ in range(64):
        x ^= (x<<13) & mask
        x ^= x>>17
        x ^= (x<<5) & mask
        ops.append((x>>16)|1)
    total = 0
    # The index participates only through its low six bits. Comparing x at
    # 64-step boundaries is sufficient for an exact Python replay. The short
    # preflight cases below use the independent, step-by-step version.
    seen = {}
    i = 0
    while i < calls:
        if skip_periods and i % 64 == 0:
            if x in seen:
                start, subtotal = seen[x]
                count, tail = divmod(calls-i, i-start)
                total += count * (total-subtotal)
                i = calls-tail
                skip_periods = False
                if i == calls:
                    break
            elif len(seen) < 65536:
                seen[x] = i, total
        k = ((x>>16)^x^i)&63
        p = ops[k]
        x = (x+p, x^p, x*p, (x^(x>>5))+p, ((x<<3)|(x>>29))^p, ~x+p)[k%6] & mask
        total += x&255
        i += 1
    return total+x


def request(proc, seed, calls):
    data = seed.to_bytes(4, "little") + calls.to_bytes(4, "little")
    begin = time.perf_counter_ns()
    proc.stdin.write(data)
    proc.stdin.flush()
    line = proc.stdout.readline()
    elapsed = time.perf_counter_ns()-begin
    if not line.endswith(b"\n") or not line[:-1].isdigit():
        raise RuntimeError(f"{proc.args[0]} returned invalid result {line!r}")
    return elapsed, int(line)


def measure(paths, args):
    rng = random.Random(args.seed)
    seeds = [DEFAULT, 0, 1, 0xffffffff, 20261222]
    seeds.extend(rng.getrandbits(32) for _ in range(args.random))
    records = []
    guards = (0, 1, 31, 32, 63, 64, 65, 4095, 4096, 4097, 65537)
    peaks = {}
    with ExitStack() as stack:
        children = {name: stack.enter_context(subprocess.Popen(
            [path], stdin=subprocess.PIPE, stdout=subprocess.PIPE))
            for name, path in paths.items()}
        try:
            for count in guards:
                seed = rng.getrandbits(32)
                expected = reference(seed, count)
                for name, child in children.items():
                    if request(child, seed, count)[1] != expected:
                        raise RuntimeError(f"{name} failed {count} calls with seed {seed}")
            for run in range(args.rounds):
                cases = seeds.copy()
                rng.shuffle(cases)
                for seed in cases:
                    order = list(children)
                    rng.shuffle(order)
                    times, results = {}, {}
                    for name in order:
                        times[name], results[name] = request(children[name], seed, args.calls)
                    value = results["cpp-variant"]
                    if (len(set(results.values())) != 1 or
                            (seed == DEFAULT and args.calls == CALLS and value != 11139141693)):
                        raise RuntimeError(f"mismatch at {seed}: {results}")
                    records.append(dict(seed=seed, run=run, answer=value, order=order, ns=times))
            for name, child in children.items():
                child.stdin.close()
                if child.stdout.read():
                    raise RuntimeError(name+" extra output")
                peaks[name] = finish(child)
        finally:
            for child in children.values():
                if child.returncode is None:
                    child.kill()
                    child.wait()

    def summary(rows):
        times = {key: [r["ns"][key] for r in rows] for key in paths}
        median = {k: statistics.median(v) for k,v in times.items()}
        total = {k: sum(v) for k,v in times.items()}
        best = min((k for k in times if k.startswith("cpp-")), key=total.get)
        comparison = {}
        if "previous" in total:
            comparison = dict(over_previous=total["previous"]/total["jalium"],
                              faster_than_previous=sum(a>b for a,b in zip(times["previous"], times["jalium"])),
                              previous_at_least_100x=sum(a>=100*b for a,b in zip(times["previous"], times["jalium"])))
        return dict(median_ns=median, total_ns=total, best_cpp=best, **comparison,
                    overall_speedup=total["ordinary"]/total["jalium"],
                    over_best_cpp=total[best]/total["jalium"],
                    at_least_100x=sum(a>=100*b for a,b in zip(times["ordinary"], times["jalium"])),
                    samples=len(rows))

    return dict(calls=args.calls, seed=args.seed, guards=len(guards), rounds=args.rounds,
                runtime_peak_bytes=peaks, summary=summary(records), records=records,
                by_seed={s:summary([r for r in records if r["seed"]==s]) for s in seeds})


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--calls", type=int, default=CALLS)
    p.add_argument("--rounds", type=int, default=3)
    p.add_argument("--random", type=int, default=7, help="additional random seeds after compilation")
    p.add_argument("--seed", type=int, default=20261222)
    p.add_argument("--cxx", default=os.getenv("CXX",shutil.which("clang++") or shutil.which("g++")))
    p.add_argument("--previous", type=Path, help="also compile this same source with a previous Jalium compiler")
    args = p.parse_args()
    if not args.cxx or not target().endswith(("-arm64", "-x64")):
        p.error("requires an ARM64 or x64 host and a C++20 compiler")
    if args.previous:
        compiler = args.previous.resolve()
        if not compiler.is_file() or not os.access(compiler, os.X_OK):
            p.error("--previous must name an executable compiler for this host")
        if compiler.parent == ROOT/"bin" and compiler.name.startswith("compare-cycle-"):
            p.error("--previous aliases a comparison product")
    if args.rounds<1 or args.random<0 or not 0<=args.calls<=0x7fffffff:
        p.error("expected positive rounds, nonnegative random count and signed nonnegative call count")
    flags = cpp_flags(target())
    source = program()
    info, paths = build_comparison(args.cxx, "cycle", source, controls(), flags=flags)
    if args.previous:
        path = ROOT/"bin/compare-cycle-previous"
        info["previous_compiler_sha256"] = hashlib.sha256(compiler.read_bytes()).hexdigest()
        info["products"]["previous"] = build(path, "jalium", source, compiler, flags)
        paths["previous"] = path
    print(json.dumps({**info, **measure(paths, args)}))


if __name__ == "__main__":
    main()
