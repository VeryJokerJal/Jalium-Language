#!/usr/bin/env python3
"""Compare sums of fresh unaligned byte ranges, with transfers separately timed.

Run with python3 -IB tools/compare_bytes.py. Each process acknowledges
receipt of the payload before receiving the start offset and initial sum.
--checked also verifies exact overflow behavior for default arithmetic.
The timed reply includes a tiny pipe round trip and computing the sum. No
source or data files are materialized. C++ controls its own build files.
"""
import argparse
import hashlib
import json
import math
import os
import pathlib
import random
import shutil
import statistics
import struct
import subprocess
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from compare import CPP_BEGIN, MASK, ROOT, build, cpp_options, finish, report, target


def byte_jal(size, checked=False):
    return f"""buffer data[{size}];
buffer input[8];
main [n = read into data[0..{size}]] = {{
    n == 0 => 0;
    n != {size} => 65;
    write 1;
    got = read into input[0..8];
    got != 8 => 65;
    s := input[4:le32];
    each b in data[input[0:le32]..n] {{ s -> s {'+' if checked else '+%'} b; }}
    input[0:le32] -> s;
    write from input[0..4];
    next read into data[0..{size}];
}}
""".encode()


CPP = """
constexpr U length = SIZE;
alignas(64) unsigned char data[length];
bool get(void* dst, U size) {
    U have = 0;
    while (have < size) {
        long n = read(0, static_cast<unsigned char*>(dst)+have, size-have);
        if (n <= 0) return false;
        have += U(n);
    }
    return true;
}
using W = SUM_TYPE;
W sum(const unsigned char* p, U n, U initial) {
    W s = initial;
    SIMD_BODY
    for (U i = 0; i < n; ++i) s += p[i];
    return s;
}
int main() {
    while (get(data, length)) {
        U input[2];
        if (write(1,"\\1",1)!=1 || !get(input,8)) return 65;
        if (input[0] > length) return 71;
        W value = sum(data+input[0], length-input[0], input[1]);
        OVERFLOW_CHECK
        U s = U(value);
        if (write(1,&s,4)!=4) return 73;
    }
}
"""

NEON = """
#ifdef __ARM_FEATURE_DOTPROD
    uint32x4_t a = {}, b = {}, c = {}, d = {};
    const auto ones = vdupq_n_u8(1);
    while (n >= 64) {
        a = vdotq_u32(a,vld1q_u8(p),ones);
        b = vdotq_u32(b,vld1q_u8(p+16),ones);
        c = vdotq_u32(c,vld1q_u8(p+32),ones);
        d = vdotq_u32(d,vld1q_u8(p+48),ones);
        p+=64; n-=64;
    }
    s += vaddlvq_u32(vaddq_u32(vaddq_u32(a,b),vaddq_u32(c,d)));
#else
    uint32x4_t total = {};
    while (n >= 64) {
        uint16x8_t a = {}, b = {}, c = {}, d = {};
        U m = n>=8192 ? 128 : n/64;
        n-=64*m;
        do {
            a = vpadalq_u8(a,vld1q_u8(p));
            b = vpadalq_u8(b,vld1q_u8(p+16));
            c = vpadalq_u8(c,vld1q_u8(p+32));
            d = vpadalq_u8(d,vld1q_u8(p+48));
            p+=64;
        } while (--m);
        total = vpadalq_u16(total,a);
        total = vpadalq_u16(total,b);
        total = vpadalq_u16(total,c);
        total = vpadalq_u16(total,d);
    }
    s += vaddlvq_u32(total);
#endif
"""

# Matching two independent read cursors for the same checked sum.
# Lane totals are bounded by 255 * 2**24 even at the maximum input.
DUAL = """
#ifdef __ARM_FEATURE_DOTPROD
    uint32x4_t a = {}, b = {}, c = {}, d = {}, e = {}, f = {}, g = {}, h = {};
    const auto ones = vdupq_n_u8(1);
    U blocks = n / 128;
    const unsigned char* q = p + blocks*64;
    n %= 128;
    for (U i = 0; i < blocks; ++i) {
        auto left = vld1q_u8_x4(p);
        auto right = vld1q_u8_x4(q);
        a = vdotq_u32(a,left.val[0],ones);
        b = vdotq_u32(b,left.val[1],ones);
        c = vdotq_u32(c,left.val[2],ones);
        d = vdotq_u32(d,left.val[3],ones);
        e = vdotq_u32(e,right.val[0],ones);
        f = vdotq_u32(f,right.val[1],ones);
        g = vdotq_u32(g,right.val[2],ones);
        h = vdotq_u32(h,right.val[3],ones);
        p += 64;
        q += 64;
    }
    p = q;
    auto first = vaddq_u32(vaddq_u32(a,b),vaddq_u32(c,d));
    auto second = vaddq_u32(vaddq_u32(e,f),vaddq_u32(g,h));
    s += vaddlvq_u32(vaddq_u32(first, second));
#else
""" + NEON.split("#else")[1]

X86 = """
#ifdef __AVX2__
    __m256i a={}, b={};
    while (n >= 64) {
        a = _mm256_add_epi32(a,_mm256_sad_epu8(_mm256_loadu_si256((const __m256i*)p),_mm256_setzero_si256()));
        b = _mm256_add_epi32(b,_mm256_sad_epu8(_mm256_loadu_si256((const __m256i*)(p+32)),_mm256_setzero_si256()));
        p+=64; n-=64;
    }
    U parts[8];
    _mm256_storeu_si256((__m256i*)parts,_mm256_add_epi32(a,b));
#else
    __m128i a={}, b={};
    while (n >= 32) {
        a = _mm_add_epi32(a,_mm_sad_epu8(_mm_loadu_si128((const __m128i*)p),_mm_setzero_si128()));
        b = _mm_add_epi32(b,_mm_sad_epu8(_mm_loadu_si128((const __m128i*)(p+16)),_mm_setzero_si128()));
        p+=32; n-=32;
    }
    U parts[4];
    _mm_storeu_si128((__m128i*)parts,_mm_add_epi32(a,b));
#endif
    for (auto part : parts) s += part;
"""


def byte_cpp(size, vector, checked=False, pair=False, dual=False):
    header, body = "", ""
    if vector:
        if target().endswith("arm64"):
            header, body = "#include <arm_neon.h>\n", DUAL if dual else NEON
            if pair:
                body = body.split("#else")[1].split("#endif")[0]
        else:
            header, body = "#include <immintrin.h>\n", X86
    body = CPP.replace("SIZE", str(size)).replace("SIMD_BODY", body)
    body = body.replace("SUM_TYPE", "unsigned long long" if checked else "U")
    body = body.replace("OVERFLOW_CHECK", "if (value>0xffffffffu) return 71;" if checked else "")
    return (header+CPP_BEGIN+body).encode()


def run(path, data, start, seed, expected):
    t0 = time.perf_counter_ns()
    child = subprocess.Popen([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    try:
        child.stdin.write(data)
        child.stdin.flush()
        if child.stdout.read(1) != b"\1":
            raise RuntimeError(f"{path} did not acknowledge the payload")
        received = time.perf_counter_ns()
        packet = struct.pack("<II", start, seed)
        begin = time.perf_counter_ns()
        child.stdin.write(packet)
        child.stdin.flush()
        reply = child.stdout.read(4)
        end = time.perf_counter_ns()
        if expected is None:
            child.stdin.close()
            if reply or child.wait() != 71:
                raise RuntimeError(f"{path} failed to report overflow at {start}")
            return
        if reply != struct.pack("<I", expected):
            raise RuntimeError(f"{path} offset {start}, expected {expected:#x}, got {reply!r}")
        child.stdin.close()
        if child.stdout.read():
            raise RuntimeError(f"{path} produced extra bytes")
        rss = finish(child)
        return {"start": start, "bytes": len(data)-start, "runtime_peak_bytes": rss,
                "load_ms": (received-t0)/1e6, "batch_us": (end-begin)/1e3,
                "gib_per_s": (len(data)-start)*1e9/((end-begin)*2**30)}
    finally:
        if child.returncode is None:
            child.kill()
            child.wait()
        child.stdin.close()
        child.stdout.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bytes", type=int, default=1048576)
    parser.add_argument("--batches", type=int, default=31)
    parser.add_argument("--builds", type=int, default=3)
    parser.add_argument("--seed", type=int, default=20261221)
    parser.add_argument("--compiler", type=pathlib.Path, default=ROOT / "bin/jalc")
    parser.add_argument("--cxx", default=os.environ.get("CXX", "clang++"))
    parser.add_argument("--add-flag", action="append", default=[])
    parser.add_argument("--raw", action="store_true")
    parser.add_argument("--checked", action="store_true",
                        help="use Jalium default arithmetic and verify overflow on both sides")
    opts = parser.parse_args()
    if min(opts.bytes, opts.batches, opts.builds) < 1 or opts.bytes > 2**26-8:
        parser.error("require positive counts and room for the payload plus eight bytes")
    size = opts.bytes
    rng = random.Random(opts.seed)
    cxx, flags = shutil.which(opts.cxx), cpp_options()+opts.add_flag
    if not cxx:
        parser.error("C++ compiler not found")
    sources = {"jalium": byte_jal(size, opts.checked),
               "cpp": byte_cpp(size, False, opts.checked),
               "cpp-simd": byte_cpp(size, True, opts.checked)}
    if target().endswith("arm64"):
        sources["cpp-pair"] = byte_cpp(size, True, opts.checked, pair=True)
        sources["cpp-dual"] = byte_cpp(size, True, opts.checked, dual=True)
    prefix = "checked-" if opts.checked else ""
    paths = {k: ROOT / "bin" / f"compare-bytes-{prefix}{k}" for k in sources}
    print(json.dumps({"workload": "sum-bytes", "target": target(), "checked": opts.checked, "bytes": size, "seed": opts.seed,
                      "compiler_sha256": hashlib.sha256(opts.compiler.read_bytes()).hexdigest(),
                      "source_sha256": hashlib.sha256(sources["jalium"]).hexdigest(),
                      "cxx": cxx, "flags": flags}), flush=True)
    keys = list(paths)
    rows = {k: [] for k in keys}
    for _ in range(opts.builds):
        rng.shuffle(keys)
        for k in keys:
            row = build(paths[k], k, sources[k], opts.compiler if k == "jalium" else cxx, flags)
            rows[k].append(row)
            print(json.dumps({"built": k, **row}), flush=True)
    # The largest payload also exercises lane overflow. Verify tails without
    # introducing the slow Python reference inside any timed interval.
    ones = b"\xff"*size
    for n in sorted({0, 1, 15, 16, 17, 63, 64, 65, 127, 128, 129, 143, 144, 145,
                     8191, 8192, 8193, 16383, 16384, 16385, MASK//255, MASK//255+1, size}):
        if n <= size:
            for path in paths.values():
                if opts.checked:
                    if n*255 <= MASK:
                        run(path, ones, size-n, MASK-255*n, MASK)
                    if n:
                        run(path, ones, size-n, max(0, MASK+1-255*n), None)
                else:
                    run(path, ones, size-n, MASK, (MASK+255*n)&MASK)
    del ones
    inputs = []
    for _ in range(opts.batches):
        rng.shuffle(keys)
        data = rng.randbytes(size)
        start, seed = rng.randrange(min(size, 64)), rng.getrandbits(32)
        total = sum(memoryview(data)[start:])
        # Time successful checked replies. Keep the same byte count even
        # for a maximum-sized payload. Overflow was tested separately above.
        if opts.checked:
            if total > MASK:
                data = data.translate(bytes(i & 63 for i in range(256)))
                total = sum(memoryview(data)[start:])
            seed %= MASK+1-total
        expected = (seed+total) & MASK
        inputs.append([start, seed, expected, hashlib.sha256(data).hexdigest()])
        for k in keys:
            rows[k].append(run(paths[k], data, start, seed, expected))
    print(json.dumps({"verified_per_variant": len(inputs), "inputs": inputs}), flush=True)
    for k in sources:
        stats = report(rows[k])
        for key in ("gib_per_s", "load_ms"):
            values = sorted(r[key] for r in rows[k] if key in r)
            stats[key] = {"n": len(values), "min": values[0], "median": statistics.median(values),
                          "p95": values[math.ceil(.95*len(values))-1], "max": values[-1]}
        print(json.dumps({"result": k, **stats, **({"raw": rows[k]} if opts.raw else {})}), flush=True)


if __name__ == "__main__":
    main()
