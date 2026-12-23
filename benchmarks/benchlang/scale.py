#!/usr/bin/env python3
"""Recreate the two benchLANG scale inputs byte-for-byte, without files.

The timed interval in tools/compare.build spans process creation, pipe I/O,
full compilation and final delivery. Source generation is outside that
interval. Only the named final native images are written by the harness.
"""
from hashlib import sha256
from pathlib import Path
import argparse
import json
import shutil
import subprocess
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT/"tools"))
from compare import build, target
from compare_dynamic import distribution

# Source digests recorded by the supplied benchLANG scale run.
ORIGINAL = {
    10000: (4931489, "fb68033de4b42549d01c5416713cd83b9303b58dfb1410091774f08bb9ef2843",
             "a3659ac010cc11d9d53ad3d69fed238a4810c530f5e34d99a6b3f2a46771163a"),
    100000: (49302472, "4d6b65dc5ed8294f1098dfe4ddc667b4c27623ef24da36665ff9453a8dfd3083",
             "4588fa9a8d764c3414cb7ff1d79c472a4ac169986c3d74ccc7cc82471839f8db"),
    1000000: (493012613, "593c750f44e029b9c2485bd8db01aaefa4939502a63a13743d77e3a65b8e227e",
             "5056b5888e3043694dff8c5fdec8994414faacbfe22ca1158808442563646fd7"),
}


def source(n, cpp=False):
    groups = n//250
    q,r = divmod(n-3*groups-3,groups)
    data = bytearray()
    def line(s):
        data.extend(s.encode("ascii"))
        data.append(10)
    line("#include <stdio.h>" if cpp else "seed = 1;")
    count=0
    total=1
    for i in range(groups):
        line(f"static int f{i}(int x){{" if cpp else f"f{i}(a) = {{ x := a;")
        for _ in range(q+(i<r)):
            count+=1
            value=count*7919%997+1
            total+=value
            line(f"x += {value};" if cpp else f"x -> x + {value};")
        line("return x;}" if cpp else "x; }")
    line("int main(void){int y=1;" if cpp else "main = { y := seed;")
    for i in range(groups):
        line(f"y=f{i}(y);" if cpp else f"when true {{ v = f{i}(y); y -> v; }}")
    line('printf("%d\\n",y);return 0;}' if cpp else "print y; 0; }")
    expected,jal_sha,cpp_sha=ORIGINAL[n]
    if data.count(10)!=n or total!=expected or sha256(data).hexdigest()!=(cpp_sha if cpp else jal_sha):
        raise ValueError("generated input differs from the supplied scale benchmark")
    return bytes(data)


def cpp_flags(host=None, *, checked=False):
    host = host or target()
    flags = ["-std=c++23", "-O3", "-mcpu=native" if host.endswith("arm64") else "-march=native",
             "-flto", "-funroll-loops", "-ffp-contract=off"]
    # Extra libstdc++ bounds checks are for independent validation runs.
    if checked:
        flags.append("-D_GLIBCXX_ASSERTIONS")
    return flags + (["-Wl,-dead_strip", "-Wl,-x"] if host.startswith("macos-") else ["-s"])


def measure(lines, key, rounds, cxx):
    cpp=key=="cpp"
    unit=source(lines,cpp)
    expected=ORIGINAL[lines][0]
    output=ROOT/"bin"/f"compare-benchlang-scale-{lines}-{key}"
    driver=cxx if cpp else ROOT/"bin/jalc"
    flags=cpp_flags() if cpp else []
    samples=[]
    for _ in range(rounds):
        info=build(output,key,unit,driver,flags)
        result=subprocess.run([output],capture_output=True,check=True,timeout=30)
        if result.stdout!=f"{expected}\n".encode() or result.stderr:
            raise RuntimeError("unexpected scale answer")
        samples.append(info)
    return dict(language=key,lines=lines,functions=lines//250,updates=lines-3*(lines//250)-3,
                input_bytes=len(unit),source_sha256=sha256(unit).hexdigest(),expected=expected,
                flags=flags,samples=samples,build_ms=distribution([s["build_ms"] for s in samples]),
                peak_bytes=max(s["compiler_peak_bytes"] for s in samples),
                under_100_ms=sum(s["build_ms"]<100 for s in samples))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lines",nargs="+",type=int,choices=list(ORIGINAL),default=[100000])
    parser.add_argument("--rounds",type=int,default=11)
    parser.add_argument("--cpp-rounds",type=int,default=3)
    parser.add_argument("--cxx",default=shutil.which("clang++") or shutil.which("g++"))
    args=parser.parse_args()
    if args.rounds<1 or args.cpp_rounds<0 or (args.cpp_rounds and not args.cxx):
        parser.error("positive sample count and a compiler for requested C++ runs are required")
    for lines in args.lines:
        for key in ("jalium-dev","jalium","cpp"):
            rounds=args.cpp_rounds if key=="cpp" else args.rounds
            if not rounds:
                continue
            row=measure(lines,key,rounds,args.cxx)
            row.update(target=target(),compiler_sha256=sha256((ROOT/"bin/jalc").read_bytes()).hexdigest())
            if key=="cpp":
                row["version"]=subprocess.check_output([args.cxx,"--version"],text=True).splitlines()[0]
            print(json.dumps(row,separators=(",",":")),flush=True)


if __name__=="__main__":
    main()
