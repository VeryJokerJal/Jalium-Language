#!/usr/bin/env python3
"""Dynamic, one-at-a-time recursive calls, including both pipes.

The paired release differs only in the bounded factoring of pure tree sums.
Iterative implementations are timed separately to show the algorithm gap.
All input orders are generated after the children are running.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import random
import shutil
import statistics
import struct
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from compare import ROOT, CPP_BEGIN, build, finish
from compare_affine import build_comparison
from compare_dynamic import exchange, distribution

BUFFER = b"buffer data[4];\n"
BODY = b"""main [bytes = read into data[0..4]] = {
    bytes == 0 => 0;
    bytes != 4 => 65;
    n = data[0:le32];
    n > 47 => 65;
    data[0:le32] -> value(n);
    write from data[0..4];
    next read into data[0..4];
}
"""
RECURSIVE = b"value(n) = { n < 2 => n; value(n - 1) + value(n - 2); }\n"
ITERATIVE = b"""value(n) = {
    n < 2 => n;
    loop [a=0,b=1,i=1] = { i == n => b; next b,a+b,i+1; };
    loop;
}
"""
CPP = """
int main() {
    for (;;) {
        U n;
        U done = 0;
        while (done < 4) {
            long k = read(0,reinterpret_cast<char*>(&n)+done,4-done);
            if (k <= 0) return !k && !done ? 0 : 65;
            done += U(k);
        }
        if (n > 47) return 65;
        U answer = value(n);
        if (write(1,&answer,4) != 4) return 73;
    }
}
"""
CPP_RECURSIVE = "U value(U n) {return n < 2 ? n : value(n-1)+value(n-2);}\n"
CPP_ITERATIVE = """U value(U n) {
    if (n < 2) return n;
    U a=0,b=1;
    for (U i=1;i<n;i++) { U t=a+b; a=b; b=t; }
    return b;
}
"""


def compile_apps(cxx):
    cpp = {"cpp": (CPP_BEGIN + CPP_RECURSIVE + CPP).encode(),
           "cpp-iter": (CPP_BEGIN + CPP_ITERATIVE + CPP).encode()}
    info, paths = build_comparison(cxx, "recursion", BUFFER+RECURSIVE+BODY, cpp)
    paths["jalium-iter"] = ROOT/"bin/compare-recursion-jalium-iter"
    iterative = build(paths["jalium-iter"], "jalium", BUFFER+ITERATIVE+BODY, ROOT/"bin/jalc", info["flags"])
    iterative["source_sha256"] = hashlib.sha256(BUFFER+ITERATIVE+BODY).hexdigest()
    info["products"]["jalium-iter"] = iterative
    if info["products"]["ordinary"]["sha256"] == info["products"]["jalium"]["sha256"]:
        raise RuntimeError("the two recursive images should differ")
    return info, paths


def request(n):
    x, y = 0, 1
    for _ in range(n):
        x, y = y, x+y
    return struct.pack("<I", n), struct.pack("<I", x)


def measure(paths, repeats, seed):
    children, rss = {}, {}
    trials = []
    try:
        for name, path in paths.items():
            for bad in [b"1", b"12", b"123", struct.pack("<I", 48)]:
                r = subprocess.run([path], input=bad, capture_output=True, timeout=5)
                if r.returncode != 65 or r.stdout:
                    raise RuntimeError(name + " did not reject a malformed request")
            child = subprocess.Popen([path],stdin=subprocess.PIPE,stdout=subprocess.PIPE)
            children[name] = child
            for n in range(22):
                exchange(child, request(n))
        rng = random.Random(seed)
        order = list(paths)
        for _ in range(repeats):
            inputs = list(range(34,44))
            rng.shuffle(inputs)
            for n in inputs:
                case = request(n)
                rng.shuffle(order)
                elapsed = {name:exchange(children[name],case) for name in order}
                trials.append({"input":n, "answer":int.from_bytes(case[1],"little"),
                               "order":list(order), "ns":elapsed})
        for name, child in children.items():
            child.stdin.close()
            if child.stdout.read():
                raise RuntimeError("unexpected trailing data")
            rss[name]=finish(child)
    finally:
        for child in children.values():
            if child.returncode is None:
                child.kill()
                child.wait()
            child.stdin.close()
            child.stdout.close()
    speedups = sorted(t["ns"]["ordinary"]/t["ns"]["jalium"] for t in trials)
    summary = {}
    for n in range(34,44):
        rows = [t["ns"] for t in trials if t["input"]==n]
        summary[n] = {k:statistics.median(r[k] for r in rows) for k in paths}
    return dict(seed=seed, repeats=repeats, peak_bytes=rss, trials=trials,
                paired_ratio=distribution(speedups), p05_ratio=speedups[math.ceil(.05*len(trials))-1],
                speedups_over_100=sum(x>=100 for x in speedups), median_ns_by_input=summary)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cxx",default=shutil.which("clang++") or shutil.which("g++"))
    parser.add_argument("--repeats",type=int,default=5)
    parser.add_argument("--seed",type=int,default=0x5A17)
    args=parser.parse_args()
    if args.repeats<1 or not args.cxx:
        parser.error("positive repeat count and C++ compiler required")
    info, paths = compile_apps(args.cxx)
    info.update(measure(paths,args.repeats,args.seed))
    print(json.dumps(info,separators=(",",":")))


if __name__=="__main__":
    main()
