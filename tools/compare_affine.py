#!/usr/bin/env python3
"""Time single native requests. All u32 inputs arrive after process launch.

The ordinary compiler is rebuilt in memory with the selected loop transformation
disabled. Both programs use release mode. The named executables in bin are
the only Jalium products. C++ controls its own toolchain files.
"""
import argparse
import base64
import hashlib
import json
import math
import os
from pathlib import Path
import random
import shutil
import struct
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from compare import CPP_BEGIN, MASK, build, cpp_options, finish, save_image, target  # noqa: E402
from compare_dynamic import distribution, exchange  # noqa: E402

AFFINE = b"""buffer packet[16];
main [got = read into packet[0..16]] = {
    got == 0 => 0;
    got != 16 => 65;
    x := packet[0:le32];
    n = packet[4:le32];
    a = packet[8:le32];
    b = packet[12:le32];
    each i < n {
        x -> x *% a +% b;
    }
    packet[0:le32] -> x;
    write from packet[0..4];
    next read into packet[0..16];
}
"""
POLYNOMIAL = AFFINE.replace(b"x *% a +% b", b"x +% i *% i +% a *% i +% b")
RESIDUE = AFFINE.replace(b"""    each i < n {
        x -> x *% a +% b;
    }""", b"""    matches := 0;
    each i in x..x+%n {
        when i%a==b { matches -> matches+%1; }
    }
    x -> matches;""")
CHECKED = b"""buffer packet[12];
deposit(x, n, step)? = {
    balance := x;
    each i < n {
        balance -> balance + step;
    }
    balance;
}
main [got = read into packet[0..12]] = {
    got == 0 => 0;
    got != 12 => 65;
    result = deposit(packet[0:le32], packet[4:le32], packet[8:le32]) catch e => e;
    packet[0:le32] -> result;
    write from packet[0..4];
    next read into packet[0..12];
}
"""

CPP = CPP_BEGIN + """
int main() {
    for (;;) {
        U input[WORDS];
        unsigned have = 0;
        do {
            long n = read(0, reinterpret_cast<char*>(input)+have, sizeof input-have);
            if (n <= 0) return n==0 && !have ? 0 : 65;
            have += n;
        } while (have != sizeof input);
        U x = input[0], count = input[1], a = input[2]BIAS;
        LOOP
        if (write(1, &x, 4) != 4) return 73;
    }
}
"""
AFFINE_LOOPS = {
    "cpp": "for(U i=0;i<count;++i) x=x*a+b;",
    "cpp-power": """while(count) {
            if (count&1) x=x*a+b;
            b*=a+1;
            a*=a;
            count>>=1;
        }""",
    "cpp-select": """while(count) {
            U next=x*a+b;
            x=(count&1) ? next : x;
            b+=a*b;
            a*=a;
            count>>=1;
        }"""
}
POLYNOMIAL_LOOPS = {
    "cpp": "for(U i=0;i<count;++i) x+=i*i+a*i+b;",
    "cpp-closed": """U triangle=(count>>1)*((count-1)|1);
        U square=triangle*(2*count-1)*0xaaaaaaabU;
        x+=square+a*triangle+b*count;""",
    "cpp-fused": """auto n=static_cast<unsigned long long>(count);
        U triangle=U(n*(n-1)/2);
        x+=triangle*(a+(2*count-1)*0xaaaaaaabU)+b*count;"""
}
CHECKED_LOOPS = {
    "cpp": """for(U i=0;i<count;++i) {
            if (__builtin_add_overflow(x, a, &x)) { x=75; break; }
        }""",
    "cpp-wide": """unsigned long long total=x+static_cast<unsigned long long>(count)*a;
        x=total>0xffffffffu ? 75u : static_cast<U>(total);""",
    "cpp-guard": """x=(count && a>(0xffffffffu-x)/count) ? 75u : x+count*a;"""
}


RESIDUE_LOOPS = {
    "cpp": """U hits=0;
        for(U i=x;i<x+count;++i) hits+=i%a==b;
        x=hits;""",
    "cpp-prefix": """auto prefix=[a,b](U t) {return t/a+(t%a>b);};
        x=b<a ? prefix(x+count)-prefix(x) : 0;""",
    "cpp-distance": """U start=x%a;
        U skip=b>=start ? b-start : a-(start-b);
        x=b<a && skip<count ? 1+(count-skip-1)/a : 0;""",
    "cpp-wide": """using W=unsigned long long;
        W shift=W(a)-1-b;
        x=b<a ? U((W(x)+count+shift)/a-(W(x)+shift)/a) : 0;"""
}


def answer(x, n, a, b):
    # Compute the geometric sum with an exact quotient. This also
    # works for even multipliers and a-1 that does not divide 2^32.
    if not n:
        return x
    if a == 0:
        return b
    if a == 1:
        return (x + n*b) & MASK
    modulus = (a - 1) << 32
    power = pow(a, n, modulus)
    return (power*x + ((power-1) % modulus // (a-1))*b) & MASK


def case(workload, x, n, a, b):
    if workload == "residue":
        # The request carries both endpoints (start plus length) and the
        # predicate. Keep the exclusive end representable. An invalid
        # residue is intentional. A zero divisor has its own trap tests.
        start = x % (MASK+1-n)
        divisor = a or 1
        residue = b if b == MASK else b % divisor
        distance = (residue-start) % divisor
        result = 0 if residue >= divisor or distance >= n else 1+(n-distance-1)//divisor
        packet = struct.pack("<4I", start, n, divisor, residue)
        return packet, struct.pack("<I", result)
    if workload == "polynomial":
        squares = n*(n-1)*(2*n-1)//6
        result = x + squares + a*n*(n-1)//2 + b*n
        return struct.pack("<4I", x, n, a, b), struct.pack("<I", result & MASK)
    if workload == "checked":
        total = x + n*a
        return struct.pack("<3I", x, n, a), struct.pack("<I", 75 if total > MASK else total)
    return struct.pack("<4I", x, n, a, b), struct.pack("<I", answer(x, n, a, b))


WORKLOADS = {"affine": (AFFINE, AFFINE_LOOPS), "checked": (CHECKED, CHECKED_LOOPS),
             "polynomial": (POLYNOMIAL, POLYNOMIAL_LOOPS), "residue": (RESIDUE, RESIDUE_LOOPS)}


def sources(workload):
    checked = workload == "checked"
    source_jal, loops = WORKLOADS[workload]
    driver = CPP.replace("WORDS", "3" if checked else "4").replace("BIAS", "" if checked else ", b = input[3]")
    return source_jal, {k: driver.replace("LOOP", body).encode() for k, body in loops.items()}


def products(cxx, workload):
    return build_comparison(cxx, workload, *sources(workload))


def build_comparison(cxx, workload, source_jal, cpp, *, product_group=None, flags=None):
    """Build the native result, the same-source pass control, and the C++ alternatives."""
    host = target()
    compiler = ROOT / "bin/jalc"

    def path(name):
        return ROOT / "bin" / ("compare-" + (product_group or workload) + "-" + name)

    control = json.loads(subprocess.run(
        ["node", ROOT / "tools/call-wasm.mjs", "--" + workload + "-control", host],
        input=source_jal, stdout=subprocess.PIPE, check=True).stdout)
    image = base64.b64decode(control["executable"], validate=True)
    ordinary = path("ordinary")
    save_image(ordinary, image)
    if flags is None:
        flags = cpp_options()
    results = {"ordinary": {"size": len(image), "sha256": hashlib.sha256(image).hexdigest()},
               "jalium": build(path("jalium"), "jalium", source_jal, compiler, flags)}
    if results["jalium"]["sha256"] != control["native_sha256"]:
        raise RuntimeError("native compiler disagrees with self-hosted Wasm compiler")
    for key, source in cpp.items():
        results[key] = build(path(key), key, source, cxx, flags)
        results[key]["source_sha256"] = hashlib.sha256(source).hexdigest()
    info = {"workload": workload, "target": host, "compiler_sha256": hashlib.sha256(compiler.read_bytes()).hexdigest(),
            "control_wasm_sha256": control["control_sha256"],
            "source_sha256": hashlib.sha256(source_jal).hexdigest(), "flags": flags, "cxx": cxx,
            "cpp_version": subprocess.check_output([cxx, "--version"], text=True).splitlines()[0],
            "products": results}
    return info, {k: path(k) for k in results}


def requests(counts, samples, seed, workload):
    checked = workload == "checked"
    rng = random.Random(seed)
    plan = []
    overflows = dict.fromkeys(counts, 0)
    digest = hashlib.sha256()
    for _ in range(samples):
        order = list(counts)
        rng.shuffle(order)
        for size in order:
            count = rng.randrange(size, 2*size) if size else 0
            x = rng.getrandbits(32)
            a = rng.getrandbits(8 if checked else 32)
            if workload == "residue":
                # Ensure long loops contain actual matches with widely varying frequency.
                a = rng.randint(1, 4096)
            item = case(workload, x, count, a, 0 if checked else rng.getrandbits(32))
            overflows[size] += int(checked and x + count*a > MASK)
            plan.append((size, item))
            digest.update(item[0]+item[1])
    return plan, overflows, digest.hexdigest(), rng


def sweep(paths, counts, samples, seed, raw, workload):
    checked = workload == "checked"
    plan, overflows, digest, rng = requests(counts, samples, seed, workload)
    children, peak = {}, {}
    values = {n: {name: [] for name in paths} for n in counts}
    names = list(paths)
    try:
        for key, file in paths.items():
            for length in (1, 4, 11 if checked else 15):
                bad = subprocess.run([file], input=bytes(length), capture_output=True, timeout=5)
                if bad.returncode != 65 or bad.stdout:
                    raise RuntimeError(key + " accepted an incomplete request")
            child = subprocess.Popen([file], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
            children[key] = child
            for n in (0, 1, 2, 33, 257):
                for a in (0, 1, 2, MASK):
                    exchange(child, case(workload, MASK-1, n, a, MASK))
        for size, packet in plan:
            rng.shuffle(names)
            for key in names:
                values[size][key].append(exchange(children[key], packet))
        for key, child in children.items():
            child.stdin.close()
            if child.stdout.read():
                raise RuntimeError(key + " extra output")
            peak[key] = finish(child)
    finally:
        for child in children.values():
            if child.returncode is None:
                child.kill()
                child.wait()
            child.stdin.close()
            child.stdout.close()
    rows = []
    for size, by_name in values.items():
        series = {name: distribution(v) for name, v in by_name.items()}
        new = series["jalium"]["median"]
        ratios = sorted(a/b for a, b in zip(by_name["ordinary"], by_name["jalium"]))
        best = min(WORKLOADS[workload][1], key=lambda k: series[k]["median"])
        rows.append({"min_rounds": size, "max_rounds": max(0, 2*size-1), "time_ns": series,
                     "overflows": overflows[size], "speedup": series["ordinary"]["median"]/new,
                     "paired_p05": ratios[math.ceil(.05*samples)-1],
                     "paired_100x": sum(value >= 100 for value in ratios), "best_cpp": best,
                     "cpp_over_jalium": series[best]["median"]/new,
                     **({"raw_ns": by_name} if raw else {})})
    return {"seed": seed, "samples_per_size": samples, "verified_per_variant": len(plan),
            "stream_sha256": digest, "peak_bytes": peak, "results": rows}


def verification_stream(workload, samples, seed, program=None):
    """Regenerate every input and answer, optionally running the actual product."""
    checked = workload == "checked"
    width = 12 if checked else 16
    rng = random.Random(seed)
    digest = hashlib.sha256()
    errors = 0
    for base in range(0, samples, 4096):
        payload = bytearray()
        expected = bytearray()
        for i in range(base, min(base + 4096, samples)):
            x, n, a, b = (rng.getrandbits(32) for _ in range(4))
            # Cover zero trips and extreme multipliers even in short runs.
            if i % 4 == 0:
                n = (0, 1, MASK, MASK-1)[i // 4 % 4]
                a = (0, 1, 2, MASK)[i // 16 % 4]
            elif checked and i % 4 in (1, 2) and n:
                # At or just beyond the greatest representable step.
                a = min(MASK, (MASK-x)//n + (i % 4 == 2))
            packet, answer_bytes = case(workload, x, n, a, b)
            errors += int(checked and x+n*a > MASK)
            payload.extend(packet)
            expected.extend(answer_bytes)
            digest.update(packet + answer_bytes)
        if program is not None:
            run = subprocess.run([program], input=payload, capture_output=True, timeout=10)
            if run.returncode or run.stdout != expected:
                raise RuntimeError(f"{workload}: unexpected response in batch at {base}")
    return {"verified": samples, "overflows": errors, "truncated": width-1,
            "stream_sha256": digest.hexdigest()}


def verify_native(workload, samples, seed):
    """Check previously built native code over the full u32 space without timing it."""
    source, _ = sources(workload)
    compiler = ROOT / "bin/jalc"
    program = ROOT / "bin" / ("compare-" + workload + "-jalium")
    from measure import TAGS
    image = subprocess.run([compiler], input=b"R" + TAGS[target()] + source,
                           capture_output=True, check=True).stdout
    if not program.is_file() or program.is_symlink() or program.read_bytes() != image:
        raise SystemExit("build this workload with compare_affine.py before verifying its image")
    verification = verification_stream(workload, samples, seed, program)
    # An incomplete final request must not reuse stale packet bytes.
    packet, reply = case(workload, MASK, 1, 1, 1)
    for length in range(1, verification["truncated"]+1):
        run = subprocess.run([program], input=packet+packet[:length], capture_output=True, timeout=5)
        if run.returncode != 65 or run.stdout != reply:
            raise RuntimeError(f"{workload}: accepted a {length}-byte suffix")
    return {"workload": workload, "seed": seed, "target": target(), **verification,
            "compiler_sha256": hashlib.sha256(compiler.read_bytes()).hexdigest(),
            "sha256": hashlib.sha256(image).hexdigest()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workload", choices=tuple(WORKLOADS), default="affine",
                        help="wrapping multiply-add, quadratic sum, residue count or checked deposit with an 8-bit step")
    parser.add_argument("--samples", type=int, default=101)
    parser.add_argument("--counts", nargs="+", type=int, default=[0, 1, 64, 4096, 65536, 1048576, 4194304],
                        help="each N chooses a runtime count uniformly in N..2*N-1, zero stays zero")
    parser.add_argument("--seed", type=int, default=20261221)
    parser.add_argument("--raw", action="store_true")
    parser.add_argument("--cxx", default=os.environ.get("CXX", "clang++"))
    parser.add_argument("--require-100x", type=int, metavar="N",
                        help="require 100x at the medians and at the fifth percentile of matched speedups")
    parser.add_argument("--verify-native", type=int, metavar="N",
                        help="verify N full-width inputs against a matching built image, without timing")
    opts = parser.parse_args()
    if opts.verify_native is not None:
        if opts.verify_native < 1 or opts.require_100x is not None:
            parser.error("use a positive verification count without a timing requirement")
        print(json.dumps(verify_native(opts.workload, opts.verify_native, opts.seed)))
        return
    if opts.samples < 1 or len(set(opts.counts)) != len(opts.counts) or not all(0 <= n <= 2**31 for n in opts.counts):
        parser.error("use positive sample count and distinct group starts from 0 to 2^31")
    if opts.require_100x is not None and opts.require_100x not in opts.counts:
        parser.error("--require-100x must name a measured group")
    cxx = shutil.which(opts.cxx)
    if not cxx:
        parser.error("C++ compiler unavailable")
    report, paths = products(cxx, opts.workload)
    report.update(sweep(paths, opts.counts, opts.samples, opts.seed, opts.raw, opts.workload))
    print(json.dumps(report, allow_nan=False))
    if any(row["min_rounds"] == opts.require_100x and min(row["speedup"], row["paired_p05"]) < 100
           for row in report["results"]):
        sys.exit(1)


if __name__ == "__main__":
    main()
