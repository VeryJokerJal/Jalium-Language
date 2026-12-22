#!/usr/bin/env python3
"""Fresh native builds and interleaved runs of all seven benchLANG workloads.

Report both whole-child wall time and the original checksum-by-checksum
measurements. Millisecond C++ print precision is preserved. On Linux GNU time isolates
the child RSS from Python. Without it the reported high-water mark can
include inherited pages. Wall times include any measurement wrapper.
"""
import argparse
import hashlib
import json
import math
import os
import platform
import shutil
import statistics
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
import scale
from compare import build, finish, measured_process, rss_method, target

EXPECTED = {"primes": 539777, "fib": 433494437, "mandelbrot": 199372603,
            "binarytrees": 20767730538911, "knucleotide": 3705544958542,
            "text": 79249098331, "dispatch": 11139141693}
CXX_HASH = "f202c98496bdccfe11fb5cea4c02ff7ac239f47e02623cae05d22e207d195c36"
SUPPLIED = {"growth.jal": "b98f19d8c246fc245c77393eea8a57239c172e33fd287458e80bca02bcdda6df",
            "fixed.jal": "d5db2a84df8e088793e02878e487307946b27bf94eac2a60d9eb89f6dc5115fe"}
SAVED = {"bench.jal": "55b27820ae3a76a82fab28d08ed0cf9b4e4af8f7cd642f91d8a02755b61ec591",
         "bench": "06d76615957fc069dcdc7db3ed5f71d6f068a5578cd407411739b258a0c65c1f"}

GROWTH_BINARY = {
    "macos-arm64": "f5b909437df8c1a75665ae32a5513f4b013cefdec4cd0a628945b8d13f6db890",
    "linux-arm64": "740d4f28f45a00f28e200a50c8f7bea776820954730968f66829e3bc5a4abaa2",
}


def saved_product(folder, host):
    """Select only the source/binary pairs preserved in the supplied runs."""
    if host == "linux-arm64" and (folder / "bench0").is_file():
        source, image = folder / "bench.jal", folder / "bench0"
    else:
        directory = folder / "repo/languages/Jalium"
        source, image = directory / "bench.jal", directory / "bench"
    image = image.resolve(strict=True)
    unit = sha(source.read_bytes())
    if unit == SUPPLIED["growth.jal"] and host in GROWTH_BINARY:
        key, expected = "saved-growth", GROWTH_BINARY[host]
    elif unit == SAVED["bench.jal"] and host == "macos-arm64":
        key, expected = "saved", SAVED["bench"]
    else:
        raise RuntimeError("unsupported saved source or platform")
    if sha(image.read_bytes()) != expected:
        raise RuntimeError("saved image differs from the supplied benchmark")
    return key, image, dict(sha256=expected, source_sha256=unit, size=image.stat().st_size)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def summarize(data):
    return {"n": len(data), "median": statistics.median(data), "min": min(data), "max": max(data),
            "p95": sorted(data)[math.ceil(.95*len(data))-1]}


def reduced_sources():
    """Local algorithm-changing track. Keep the trial-division pair intact."""
    from filters import RANKED, WHEEL

    original = (HERE/"growth.jal").read_text()
    if sha(original.encode()) != SUPPLIED["growth.jal"]:
        raise RuntimeError("range predicate changed")
    jal = (HERE/"tuned.jal").read_text()
    jal = (jal[:jal.index("record Group(")] + jal[jal.index("record Query("):jal.index("buffer wheel[")]
           + jal[jal.index("buffer total["):jal.index("// Trial divisibility")]
           + original[original.index("prime(n) ["):original.index("fib(n)")]
           + jal[jal.index("fib(n)"):])
    cpp = (HERE/"tuned.cpp").read_text()
    cpp = (cpp[:cpp.index("// Trial divisibility")] + "using U = std::uint32_t;\n" + WHEEL + RANKED
           + """long long bench_primes(U limit) {
    static_assert(PRIMES_LIMIT <= (1u<<24));
    return ranked<true,true>(limit-1);
}
""" + cpp[cpp.index("long long fib("):].replace("using U = std::uint32_t;", ""))
    return {"jalium-reduced": jal.encode(), "cpp-reduced": cpp.encode()}


def compile_suite(args):
    compiler = ROOT / "bin/jalc"
    package = (ROOT / "stdlib/Std.jalpkg").read_bytes()
    original = (HERE / "bench.cpp").read_bytes()
    if sha(original) != CXX_HASH:
        raise RuntimeError("C++ benchmark differs from supplied source")
    sources = {"jalium": (HERE / "bench.jal").read_bytes(), "cpp": original, "cpp-lto": original}
    flags = {"cpp": ["-std=c++23", "-O3", "-ffp-contract=off", scale.cpp_flags()[2]],
             "cpp-lto": scale.cpp_flags()}
    if args.supplied:
        for name, expected in SUPPLIED.items():
            data = (HERE / name).read_bytes()
            if sha(data) != expected:
                raise RuntimeError(f"{name} differs from the supplied benchLANG source")
            sources["jalium-" + Path(name).stem] = data
    if args.tuned:
        sources["jalium-tuned"] = (HERE / "tuned.jal").read_bytes()
        sources["cpp-tuned"] = (HERE / "tuned.cpp").read_bytes()
        flags["cpp-tuned"] = scale.cpp_flags()
        sources["cpp-tuned-no-lto"] = sources["cpp-tuned"]
        flags["cpp-tuned-no-lto"] = [f for f in flags["cpp-tuned"] if f not in ("-flto", "-funroll-loops")]
    if args.reduced:
        sources.update(reduced_sources())
        flags["cpp-reduced"] = scale.cpp_flags()
        sources["cpp-reduced-no-lto"] = sources["cpp-reduced"]
        flags["cpp-reduced-no-lto"] = [f for f in flags["cpp-reduced"] if f not in ("-flto", "-funroll-loops")]
    if args.portable:
        sources["portable"] = (HERE / "portable.jal").read_bytes()
    paths = {}
    info = {"target": target(), "rss_method": rss_method(), "os": platform.platform(), "compiler_sha256": sha(compiler.read_bytes()),
            "stdlib_sha256": sha(package), "cpp_version": subprocess.check_output(
                [args.cxx, "--version"], text=True).splitlines()[0], "expected": EXPECTED,
            "products": {}}
    for name, src in sources.items():
        cpp = name in flags
        path = ROOT / "bin" / ("compare-benchlang-" + name)
        paths[name] = path
        driver = args.cxx if cpp else compiler
        samples = [build(path, name if cpp else "jalium", src, driver,
                         flags.get(name, []), stdlib=None if cpp else package)
                   for _ in range(args.cpp_builds if cpp else args.builds)]
        if not cpp and len({item["sha256"] for item in samples}) != 1:
            raise RuntimeError("non-deterministic Jalium build")
        if sys.platform == "darwin" and target() == "macos-arm64":
            subprocess.run(["codesign", "--verify", path], check=True)
        info["products"][name] = {
            "sha256": samples[-1]["sha256"], "source_sha256": sha(src),
            "source_bytes": len(src), "size": path.stat().st_size, "flags": flags.get(name, ["--release"]),
            "builds": samples, "build_ms": summarize([s["build_ms"] for s in samples]),
            "compiler_peak_bytes": max(s["compiler_peak_bytes"] for s in samples),
        }
    if args.saved is not None:
        key, path, product = saved_product(args.saved, target())
        paths[key] = path
        info["products"][key] = product
    return paths, info


def measure(path, cpp):
    times = {}
    start = time.perf_counter_ns()
    with measured_process([path], stdout=subprocess.PIPE, bufsize=0) as child:
        try:
            if not cpp and child.stdout.readline() != b"ready\n":
                raise RuntimeError("startup marker missing")
            previous = time.perf_counter_ns()
            for name, expected in EXPECTED.items():
                line = child.stdout.readline()
                end = time.perf_counter_ns()
                if cpp:
                    row = line.decode().split()
                    if len(row) != 3 or row[:2] != [name, str(expected)]:
                        raise RuntimeError(f"{path.name} wrong {name} output {line!r}")
                    seconds = float(row[2])
                else:
                    if line != f"{expected}\n".encode():
                        raise RuntimeError(f"{path.name} wrong {name} output {line!r}")
                    seconds = (end - previous) / 1e9
                if not math.isfinite(seconds) or seconds < 0:
                    raise RuntimeError("invalid time")
                previous = end
                times[name] = seconds
            if child.stdout.read():
                raise RuntimeError("unexpected trailing output")
            rss = finish(child)
            wall = (time.perf_counter_ns()-start)/1e9
        finally:
            if child.returncode is None:
                child.kill()
                child.wait()
    return {"wall_s": wall, "components_s": times, "sum_s": sum(times.values()),
            "runtime_peak_bytes": rss, "checksums_verified": len(times)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rounds", type=int, default=5)
    parser.add_argument("--builds", type=int, default=11)
    parser.add_argument("--cpp-builds", type=int, default=3)
    parser.add_argument("--cxx", default=os.environ.get("CXX", shutil.which("clang++") or shutil.which("g++")))
    parser.add_argument("--supplied", action="store_true", help="also build both unmodified fixed and growing table versions")
    parser.add_argument("--tuned", action="store_true", help="include both local optimized implementations")
    parser.add_argument("--reduced", action="store_true", help="include local quotient counting in both languages")
    parser.add_argument("--portable", action="store_true", help="also measure the integer software float port")
    parser.add_argument("--saved", type=Path, help="also time the hash-verified matching benchLANG executable")
    args = parser.parse_args()
    if not args.cxx or min(args.rounds, args.builds, args.cpp_builds) <= 0:
        parser.error("positive sample counts and a C++ compiler required")
    paths, info = compile_suite(args)
    names = list(paths)
    info["order"] = []
    for i in range(args.rounds):
        shift = i % len(paths)
        order = names[shift:] + names[:shift]
        info["order"].append(order)
        for key in order:
            path = paths[key]
            data = info["products"][key]
            if sha(path.read_bytes()) != data["sha256"]:
                raise RuntimeError("product changed during benchmark")
            run = measure(path, key.startswith("cpp"))
            data.setdefault("runs", []).append(run)
    for product in info["products"].values():
        runs = product["runs"]
        product.update(
            wall_s=summarize([r["wall_s"] for r in runs]),
            sum_s=summarize([r["sum_s"] for r in runs]),
            runtime_peak_bytes=max(r["runtime_peak_bytes"] for r in runs),
            medians_s={name: statistics.median(r["components_s"][name] for r in runs) for name in EXPECTED})
    if sha((ROOT / "bin/jalc").read_bytes()) != info["compiler_sha256"]:
        raise RuntimeError("Jalium compiler changed during benchmark")
    print(json.dumps(info, separators=(",", ":")))


if __name__ == "__main__":
    main()
