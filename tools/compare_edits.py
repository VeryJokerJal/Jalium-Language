#!/usr/bin/env python3
"""Stream-dependent object edits, without a precomputable sequence of inputs.

Every request has a fresh byte stream and seed. Child processes acknowledge
the payload before timing starts. A rotation feeds the result back into the
next edit. The work depends on all 32 bits, including preceding rejections.
"""
import argparse
import hashlib
import json
import os
import pathlib
import random
import shutil
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from compare import CPP_BEGIN, MASK, ROOT, build, cpp_options, report, target
from compare_bytes import CPP, run


def jal_source(size, reject, direct):
    ledger = (ROOT / "examples/reel.jal").read_text().split("main noalloc")[0]
    if direct:
        ledger = ""
        setup = "frames := 15;"
        update = "frames -> n;"
        if reject:
            update = "reason = { n > 20 => 52; frames -> n; 0; };"
        count, first, free = "frames", "(160 -% 4 *% frames)", "(60 -% 3 *% frames)"
    else:
        setup = "clip := Reel(100, 15, 4, 3, 15);"
        update = "edit clip.resize(n)?;"
        if reject:
            update = "reason = { edit clip.resize(n) catch code => code; 0; };"
        count, first, free = "clip.count()", "clip.first()", "clip.available()"
    status = "\n        v -> v ^ reason;" if reject else ""
    return f"""buffer data[{size}];
buffer input[8];
{ledger}main [len = read into data[0..{size}]] = {{
    len == 0 => 0;
    len != {size} => 65;
    write 1;
    read into input[0..8] != 8 => 65;
    v := input[4:le32];
    {setup}
    each b in data[input[0:le32]..len] {{
        n = ((v ^ b) & {31 if reject else 15}) + 1;
        {update}
        v -> ((v >> 7) | (v << 25)) +% {count};
        v -> v ^ {first};
        v -> v +% {free};{status}
    }}
    input[0:le32] -> v;
    write from input[0..4];
    next read into data[0..{size}];
}}
""".encode()


def cpp_source(size, reject, table=False):
    # No invalid proposal can affect the preceding state. The two
    # conserved totals are 160 and 60, so n<=20 is necessary and sufficient.
    head = CPP_BEGIN + CPP.split("using W")[0].replace("SIZE", str(size))
    if table:
        head += """struct Entry { U first, free; };
struct Lookup {
    Entry e[33]{};
    constexpr Lookup() {
        for (U i=1; i<=20; ++i) e[i] = {160-4*i,60-3*i};
    }
};
constexpr Lookup values;
"""
    loop = "        U frames = 15;\n        for (U i=input[0]; i<length; ++i) {\n"
    loop += "            U n = ((s^data[i]) & %d) + 1;\n" % (31 if reject else 15)
    if reject:
        loop += "            U reason = n<=20 ? 0 : 52;\n"
        loop += "            frames = n<=20 ? n : frames;\n"
    else:
        loop += "            frames = n;\n"
    loop += "            s = ((s>>7)|(s<<25)) + frames;\n"
    if table:
        loop += "            s = (s ^ values.e[frames].first) + values.e[frames].free;\n"
    else:
        loop += "            s = (s ^ (160-4*frames)) + (60-3*frames);\n"
    if reject:
        loop += "            s ^= reason;\n"
    end = CPP[CPP.index("int main()"):]
    receive = end[:end.index("        W value")] + "        U s = input[1];\n"
    return (head + receive + loop + "        }\n" + end[end.index("        if (write(1,&s"):]).encode()


def reference(data, start, seed, reject):
    v, frames, rejected = seed, 15, 0
    mask = 31 if reject else 15
    for x in memoryview(data)[start:]:
        n = 1+((v^x) & mask)
        reason = 0
        if n*3 > 60:
            reason = 52
            rejected += 1
        else:
            frames = n
        rotated = (v >> 7) | ((v & 127) << 25)
        v = ((((rotated + frames) ^ (160-4*frames)) + 60-3*frames) & MASK) ^ reason
    return v, rejected


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bytes", type=int, default=65536)
    parser.add_argument("--batches", type=int, default=41)
    parser.add_argument("--builds", type=int, default=5)
    parser.add_argument("--seed", type=int, default=20261221)
    parser.add_argument("--all-valid", action="store_true")
    parser.add_argument("--compiler", type=pathlib.Path, default=ROOT / "bin/jalc")
    parser.add_argument("--cxx", default=os.environ.get("CXX", "clang++"))
    parser.add_argument("--add-flag", action="append", default=[])
    parser.add_argument("--raw", action="store_true")
    opts = parser.parse_args()
    size = opts.bytes
    if min(size,opts.batches,opts.builds) <= 0 or size > 2**26 - 8:
        parser.error("require positive counts and space for the input header")
    cxx, flags = shutil.which(opts.cxx), cpp_options()+opts.add_flag
    if not cxx:
        parser.error("C++ compiler not found")
    reject = not opts.all_valid
    rng = random.Random(opts.seed)
    programs = {"jalium": jal_source(size,reject,False), "jalium-direct": jal_source(size,reject,True),
                "cpp": cpp_source(size,reject), "cpp-table": cpp_source(size,reject,True)}
    variant = "mixed" if reject else "valid"
    paths = {k: ROOT / "bin" / f"compare-edits-{variant}-{k}" for k in programs}
    print(json.dumps({"workload":"stream-edits", "mode":variant, "target":target(), "bytes":size,
                      "compiler_sha256":hashlib.sha256(opts.compiler.read_bytes()).hexdigest(),
                      "source_sha256":hashlib.sha256(programs["jalium"]).hexdigest(),
                      "cxx":cxx, "flags":flags, "seed":opts.seed}), flush=True)
    keys = list(programs)
    rows = {k: [] for k in programs}
    for _ in range(opts.builds):
        rng.shuffle(keys)
        for k in keys:
            is_jal = k.startswith("jalium")
            row = build(paths[k],"jalium" if is_jal else k,programs[k],opts.compiler if is_jal else cxx,flags)
            rows[k].append(row)
            print(json.dumps({"built":k,**row}),flush=True)
    # Force every possible first edit, both wrap points, and the empty slice.
    sample = bytes(size)
    for n in sorted({0,1,2,min(32,size),size}):
        if n>size:
            continue
        for value in range(32) if n==1 else (0,1,0x7fffffff,MASK):
            expected, _ = reference(sample,size-n,value,reject)
            for path in paths.values():
                run(path,sample,size-n,value,expected)
    del sample
    rejected = attempts = 0
    inputs = []
    for _ in range(opts.batches):
        rng.shuffle(keys)
        data = rng.randbytes(size)
        start,seed = rng.randrange(min(size,64)),rng.getrandbits(32)
        expected,errors = reference(data,start,seed,reject)
        inputs.append([start, seed, expected, hashlib.sha256(data).hexdigest()])
        rejected += errors
        attempts += size-start
        for k in keys:
            row = run(paths[k],data,start,seed,expected)
            row["ns"] = row["batch_us"]*1000/(size-start)
            rows[k].append(row)
    print(json.dumps({"attempts": attempts, "rejected": rejected,
                      "verified_per_variant": len(inputs), "inputs": inputs}), flush=True)
    for k in programs:
        print(json.dumps({"result":k,**report(rows[k]),**({"raw":rows[k]} if opts.raw else {})}),flush=True)


if __name__ == "__main__":
    main()
