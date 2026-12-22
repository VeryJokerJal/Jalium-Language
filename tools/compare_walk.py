#!/usr/bin/env python3
"""Follow a fresh, runtime-supplied transition table for every native request.

A request carries a start node, trip count, initial sum and 256 transition
bytes. Each child must return the final node AND the sum before the next
request starts. The timer includes both pipes. There is no cache between
requests. The ordinary binary uses the same release compiler with just the
table-walk optimization disabled. Run from the repository root with
python3 -IB tools/compare_walk.py --raw
"""
import argparse
import hashlib
import json
import math
import random
import shutil
import struct
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from compare import CPP_BEGIN, MASK, finish
from compare_affine import build_comparison
from compare_dynamic import distribution, exchange

SOURCE = b"""buffer head[12];
buffer nodes[256];
main [got=read into head[0..12]] = {
    got==0 => 0;
    got!=12 => 65;
    read into nodes[0..256]!=256 => 65;
    v:=head[0:le32];
    s:=head[8:le32];
    each j < head[4:le32] {
        v->nodes[v];
        s->s +% v;
    }
    head[0:le32]->v;
    head[4:le32]->s;
    write from head[0..8];
    next read into head[0..12];
}
"""

CPP = CPP_BEGIN + """
long receive(void *data, U size) {
    U have=0;
    do {
        long r=read(0, static_cast<char*>(data)+have, size-have);
        if (r<=0) return (have || r<0) ? -1 : 0;
        have+=r;
    } while(have!=size);
    return size;
}
int main() {
    U head[3];
    unsigned char nodes[256];
    for(;;) {
        long got=receive(head,12);
        if (!got) return 0;
        if (got!=12 || receive(nodes,256)!=256) return 65;
        U v=head[0], left=head[1], s=head[2];
        if(left && v>=256) return 71;
        BODY
        head[0]=v; head[1]=s;
        if (write(1,head,8)!=8) return 73;
    }
}
"""

TAIL = """while(left) {
            v=nodes[v]; s+=v; --left;
        }"""
BRENT = """for(U span=1; left; span*=2) {
            U prev=left, stop=left-span, mark=v, base=s;
            do {
                v=nodes[v]; s+=v;
                if(!--left) break;
                if(v==mark) {
                    U period=prev-left;
                    s+=(s-base)*(left/period);
                    left%=period;
                    TAIL
                    break;
                }
            } while(left!=stop);
        }"""
HISTORY = """U pos[256]={}, base[256];
        while(left) {
            if(pos[v]) {
                U period=pos[v]-left;
                s+=(s-base[v])*(left/period);
                left%=period;
                TAIL
                break;
            }
            pos[v]=left; base[v]=s;
            v=nodes[v]; s+=v; --left;
        }"""
# No clearing of the 256-entry arrays. Check that the stored index
# really identifies this node in the current prefix, before trusting it.
SPARSE = """static U pos[256];
        U path[256], sums[256], n=0;
        while(left) {
            U p=pos[v];
            if (p<n && path[p]==v) {
                U period=n-p;
                s+=(s-sums[p])*(left/period);
                left%=period;
                TAIL
                break;
            }
            path[n]=v; sums[n]=s; pos[v]=n++;
            v=nodes[v]; s+=v; --left;
        }"""
BODIES = {"cpp": TAIL, "cpp-brent": BRENT, "cpp-history": HISTORY, "cpp-sparse": SPARSE}


def request(v, steps, s, table):
    """Oracle from the explicit sequence of nodes and exact prefix sums."""
    payload = struct.pack("<III", v, steps, s) + bytes(table)
    path, prefix, index = [v], [s], {}
    while steps and v not in index:
        index[v] = len(path) - 1
        v = table[v]
        path.append(v)
        prefix.append(prefix[-1] + v)
        steps -= 1
    result = prefix[-1]
    if steps:
        start = index[v]
        cycles, tail = divmod(steps, len(path)-1-start)
        result += cycles*(prefix[-1]-prefix[start]) + prefix[start+tail]-prefix[start]
        v = path[start+tail]
    return payload, struct.pack("<II", v, result & MASK)


def packet(rng, steps, kind):
    order = list(range(256))
    rng.shuffle(order)
    v = order[0]
    if kind == 0:
        table = [rng.randrange(256) for _ in order]
    elif kind == 1:
        table = order
    else:  # Include long chains and every node in the input.
        table = [0]*256
        for a, b in zip(order, order[1:]):
            table[a] = b
        table[order[-1]] = order[rng.randrange(256)]
    return request(v, steps, rng.getrandbits(32), table)


def run(paths, seed, samples, minimum, raw):
    rng = random.Random(seed)
    timings = {k: [] for k in paths}
    names = list(paths)
    digest = hashlib.sha256()
    children, peak = {}, {}
    extremes = [0, 1, 2, 3, 16, 255, 256, 257, 510, 511, 512, 513, 12345]
    try:
        for key, path in paths.items():
            for size in (1, 11, 12, 13, 264, 267):
                bad = subprocess.run([path], input=bytes(size), capture_output=True, timeout=5)
                if bad.returncode != 65 or bad.stdout:
                    raise RuntimeError(key + " accepted a truncated request")
            children[key] = subprocess.Popen([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        for j, n in enumerate(extremes):
            item = packet(rng, n, j % 3)
            for child in children.values():
                exchange(child, item)
        for j in range(samples):
            steps = rng.randrange(minimum, 2*minimum)
            item = packet(rng, steps, j % 3)
            digest.update(item[0]+item[1])
            rng.shuffle(names)
            for key in names:
                timings[key].append(exchange(children[key], item))
        # Untimed, including the largest representable trip counts.
        for n in (MASK, MASK-1, 1 << 31):
            for j in range(3):
                item = packet(rng, n, j)
                for key, child in children.items():
                    if key not in ("ordinary", "cpp"):
                        exchange(child, item)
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
    times = {k: distribution(v) for k, v in timings.items()}
    total = {k: sum(v) for k, v in timings.items()}
    ratios = sorted(a/b for a, b in zip(timings["ordinary"], timings["jalium"]))
    best = min(BODIES, key=total.get)
    return {"seed": seed, "samples": samples, "min_steps": minimum, "max_steps": 2*minimum-1,
            "stream_sha256": digest.hexdigest(), "warmup_per_variant": len(extremes),
            "large_per_accelerated_variant": 9, "truncated_per_variant": 6,
            "peak_bytes": peak, "time_ns": times, "total_ns": total,
            "paired_p05": ratios[math.ceil(.05*samples)-1],
            "paired_100x": sum(t >= 100 for t in ratios),
            "total_speedup": total["ordinary"]/total["jalium"],
            "best_cpp_total": best, "cpp_over_jalium": total[best]/total["jalium"],
            **({"raw_ns": timings} if raw else {})}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cxx", default=shutil.which("clang++") or shutil.which("g++"))
    parser.add_argument("--seed", type=int, default=20261222)
    parser.add_argument("--samples", type=int, default=201)
    parser.add_argument("--minimum", type=int, default=1 << 22)
    parser.add_argument("--raw", action="store_true")
    args = parser.parse_args()
    if not args.cxx or args.samples < 1 or not 1 <= args.minimum <= 1 << 31:
        parser.error("need C++, at least one sample, and a positive u32 trip range")
    cpp = {k: CPP.replace("BODY", v.replace("TAIL", TAIL)).encode() for k, v in BODIES.items()}
    info, paths = build_comparison(args.cxx, "walk", SOURCE, cpp)
    info.update(run(paths, args.seed, args.samples, args.minimum, args.raw))
    print(json.dumps(info))


if __name__ == "__main__":
    main()
