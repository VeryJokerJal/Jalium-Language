#!/usr/bin/env python3
"""Paired dynamic range counts using the predicate from growth.jal.

The timed interval includes both pipe transfers, one range at a time.
All endpoints are provided to the native processes after compilation.
Every result is checked against an independent full byte sieve. The
algorithm-changing runs here are local diagnostics, outside benchLANG.
"""
import argparse
from contextlib import ExitStack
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

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT/"tools"))
from compare import CPP_BEGIN, finish, target
from compare_affine import build_comparison
from compare_dynamic import distribution, exchange

MAXIMUM = 1 << 24


def program():
    text = (HERE/"growth.jal").read_text()
    loop = text[text.index("prime(n) ["):text.index("fib(n)")]
    loop = loop.replace("primes() =", "primes(a,b) =").replace("in 2..8000000", "in a..b")
    return ("buffer input[8];\n" + loop + """
main [at=0] = {
    got=read into input[at..8];
    got==0 => { at==0 => 0; 65; }
    at+got<8 => next at+got;
    a=input[0:le32];
    b=input[4:le32];
    a<2 or a>16777216 or b>16777216 => 65;
    input[0:le32] -> primes(a,b);
    write from input[0..4];
    next 0;
}
""").encode()


QUOTIENT = """// Two equivalent quotient-counting implementations for [2,n]. In the
// sparse variant, only indices coprime to all earlier primes are live.
template<bool sparse>
U prefix(U n) {
    if(n<2) return 0;
    U small[4097], large[4097];
    U root=1;
    for(; root*root<=n;root+=2) {
        small[root]=small[root+1]=(root+1)/2;
        large[root]=(n/root+1)/2;
    }
    root-=2;
    for(U p=3;p<=root;p+=2) {
        U base=small[p-1];
        if(small[p]==base) continue;
        U sq=p*p, limit=n/sq;
        if(limit>root)limit=root;
        large[1]-=large[p]-base;
        U i=p+2;
        for(;i*p<=root;i+=2)
            if(!sparse || small[i]!=small[i-1])
                large[i]-=large[i*p]-base;
        for(;i<=limit;i+=2)
            if(!sparse || small[i]!=small[i-1])
                large[i]-=small[n/(i*p)]-base;
        for(i=root;i>=sq;i-=2) {
            small[i]-=small[i/p]-base;
            small[i+1]=small[i];
        }
    }
    return large[1];
}
"""
COMPACT = """// Use one slot per pair (odd, even) and a reciprocal multiply
// for the small quotients. Reserve 16 KiB even at the high edge.
template<bool paired>
U compact(U n) {
    if(n<2) return 0;
    U a[2048], b[2048], root=1;
    for(;root*root<=n;root+=2) {
        a[root/2]=root/2+1;
        b[root/2]=(n/root+1)/2;
    }
    root-=2;
    U count=b[0];
    for(U p=3;p<=root;p+=2) {
        U base=a[p/2-1];
        if(a[p/2]==base)continue;
        count-=b[p/2]-base;
        U sq=p*p, limit=n/sq;
        if(limit>root)limit=root;
        U i=p+2;
        for(;i*p<=root;i+=2)b[i/2]-=b[(i*p)/2]-base;
        if(paired) {
            auto subtract=[&](U k){b[k/2]-=a[(n/(k*p)-1)/2]-base;};
            if(i%6==1 && i<=limit) { subtract(i); i+=4; }
            if(i%6==3)i+=2;
            for(;i<=limit;i+=6) {
                subtract(i);
                if(i+2<=limit)subtract(i+2);
            }
        } else {
            for(;i<=limit;i+=2)b[i/2]-=a[(n/(i*p)-1)/2]-base;
        }
        if(sq<=root) {
            U reciprocal=((1u<<18)+p-1)/p;
            for(U j=root/2;j>=sq/2;j--)
                a[j]-=a[((j-p/2)*reciprocal)>>18]-base;
        }
    }
    return count;
}
"""
WHEEL = """// Match the compiler's 210-element pre-sieve and terminal sum.
// Keep the wider version as a second compiler-vectorization control.
struct Rank {
    unsigned char table[105]{};
    constexpr Rank() {
        U rank=3;
        for(U j=0;j<105;++j) {
            table[j]=rank;
            U odd=2*j+1;
            rank += odd%3 && odd%5 && odd%7;
        }
    }
};
constexpr Rank ranks;
inline U start(U z) {
    return 48*(z/105)+ranks.table[z%105];
}
template<typename T> U wheel(U n) {
    if(n<2)return 0;
    if(n<7)return (n+1)/2;
    T a[2048];
    U b[2048],root=1;
    for(;root*root<=n;root+=2) {
        a[root/2]=start(root/2+1);
        b[root/2]=start((n/root+1)/2);
    }
    root-=2;
    U count=b[0];
    for(U p=11;p<=root;p+=2) {
        U base=a[p/2-1];
        if(a[p/2]==base)continue;
        count-=b[p/2]-base;
        U sq=p*p,limit=n/sq;
        if(limit>root)limit=root;
        U i=p+2;
        if(i>limit) {
            for(U j=i/2;j<=root/2;++j)
                count-=(U(a[j])-a[j-1])*(b[j]-a[j-1]);
            break;
        }
        for(;i*p<=root;i+=2)b[i/2]-=b[(i*p)/2]-base;
        U upper=n/p;
        auto subtract=[&](U j){b[j/2]-=a[(upper/j-1)/2]-base;};
        if(i%6==1 && i<=limit) { subtract(i); i+=4; }
        if(i%6==3)i+=2;
        for(;i<=limit;i+=6) {
            subtract(i);
            if(i+2<=limit)subtract(i+2);
        }
        if(sq<=root) {
            U reciprocal=((1u<<18)+p-1)/p;
            for(U j=root/2;j>=sq/2;j--)
                a[j]-=a[((j-p/2)*reciprocal)>>18]-base;
        }
    }
    return count;
}
"""
RANKED = """// Compact columns for residues coprime to 210. Below the
// fourth root update disjoint equal-quotient groups. Above
// it accumulate the remaining pairs over the surviving primes.
template<bool grouped, bool skip=false>
U ranked(U n) {
    if(n<2)return 0;
    if(n<7)return (n+1)/2;
    unsigned short a[2048],column[1024];
    U b[1024],root=1,size=0;
    U phase=0,offset=0;
    for(;root*root<=n;root+=2) {
        if(++phase==105) { phase=0; offset+=48; }
        U rank=skip ? offset+ranks.table[phase] : start(root/2+1);
        a[root/2]=rank;
        if(skip && size==rank-3)continue;
        column[size]=root;
        b[size]=start((n/root+1)/2);
        size=rank-3;
    }
    root-=2;
    U count=b[0],slot=1;
    for(;slot<size;++slot) {
        U p=column[slot],sq=p*p;
        if(sq>root)break;
        U base=slot+3;
        count-=b[slot]-base;
        U i=slot+1;
        for(;i<size && column[i]*p<=root;++i)
            b[i]-=b[start((column[i]*p+1)/2)-4]-base;
        U top=n/p;
        for(;i<size;++i)
            b[i]-=a[(top/column[i]-1)/2]-base;
        if(grouped) {
            U end=root/2+1;
            for(U q=(end-1-p/2)/p;q>=p/2;--q) {
                U lo=q*p+p/2,delta=a[q]-base;
                for(U j=lo;j<end;++j)a[j]-=delta;
                end=lo;
            }
        } else {
            U reciprocal=((1u<<18)+p-1)/p;
            for(U j=root/2;j>=sq/2;j--)
                a[j]-=a[((j-p/2)*reciprocal)>>18]-base;
        }
    }
    U total=0,base=slot+3;
    for(U j=slot;j<size;++j) {
        U p=column[j],keep=a[p/2]-base;
        count-=keep*(b[j]-base);
        b[total]=p;
        total+=keep;
        base+=keep;
    }
    for(U j=0;j<total;++j) {
        U p=b[j],top=n/p,stop=top/p;
        if(stop<=p)break;
        U i=j+1;
        for(;i<total && b[i]<=stop;++i)count+=a[(top/b[i]-1)/2];
        count-=(i-(j+1))*(slot+3+j);
    }
    return count;
}
"""
TRIAL = """bool prime(U n) {
    if(n<4)return true;
    if(n%2==0 || n%3==0)return false;
    for(U d=5;d*d<=n;d+=6)
        if(n%d==0 || n%(d+2)==0)return false;
    return true;
}
U trial(U a,U b) {
    U total=0;
    for(U n=a;n<b;n++)total+=prime(n);
    return total;
}
"""
SEGMENTED = """U segmented(U a,U b) {
    U total=0;
    unsigned char marked[32768];
    for(;a<b;a+=sizeof marked) {
        U hi=a+sizeof marked;
        if(hi>b)hi=b;
        __builtin_memset(marked,0,sizeof marked);
        for(U p=2;p*p<hi;p++) {
            U start=((a+p-1)/p)*p;
            if(start<p*p)start=p*p;
            for(U j=start;j<hi;j+=p)marked[j-a]=1;
        }
        for(U i=a;i<hi;i++)total+=1-marked[i-a];
    }
    return total;
}
"""
DRIVER = """
int main() {
    for(;;) {
        U range[2], got=0;
        do {
            long n=read(0,reinterpret_cast<char*>(range)+got,sizeof range-got);
            if(n<=0)return n==0 && !got ? 0 : 65;
            got+=n;
        } while(got<sizeof range);
        U a=range[0], b=range[1];
        if(a<2||a>16777216||b>16777216)return 65;
        U result=a<b ? RUN : 0;
        if(write(1,&result,4)!=4)return 73;
    }
}
"""


def controls():
    return {name: (CPP_BEGIN + impl + DRIVER.replace("RUN", expr)).encode()
            for name, impl, expr in [
                ("cpp-trial", TRIAL, "trial(a,b)"),
                ("cpp-sieve", SEGMENTED, "segmented(a,b)"),
                ("cpp-compact", COMPACT, "compact<false>(b-1)-compact<false>(a-1)"),
                ("cpp-paired", COMPACT, "compact<true>(b-1)-compact<true>(a-1)"),
                ("cpp-quotient", QUOTIENT, "prefix<false>(b-1)-prefix<false>(a-1)"),
                ("cpp-wheel16", WHEEL + SEGMENTED,
                 "b-a<(b>>9) ? segmented(a,b) : wheel<unsigned short>(b-1)-wheel<unsigned short>(a-1)"),
                ("cpp-wheel32", WHEEL + SEGMENTED,
                 "b-a<(b>>9) ? segmented(a,b) : wheel<U>(b-1)-wheel<U>(a-1)"),
                ("cpp-columns", WHEEL + RANKED + SEGMENTED,
                 "b-a<(b>>9) ? segmented(a,b) : ranked<false>(b-1)-ranked<false>(a-1)"),
                ("cpp-groups", WHEEL + RANKED + SEGMENTED,
                 "b-a<(b>>9) ? segmented(a,b) : ranked<true>(b-1)-ranked<true>(a-1)"),
                ("cpp-ranks", WHEEL + RANKED + SEGMENTED,
                 "b-a<(b>>9) ? segmented(a,b) : ranked<true,true>(b-1)-ranked<true,true>(a-1)"),
                ("cpp-sparse", QUOTIENT, "prefix<true>(b-1)-prefix<true>(a-1)")]}


def reference():
    flags = bytearray([1]) * MAXIMUM
    flags[:2] = bytes(2)
    for k in range(2, math.isqrt(MAXIMUM-1)+1):
        if flags[k]:
            flags[k*k::k] = bytes((MAXIMUM-1-k*k)//k+1)
    if flags.count(1, 2, 8000000) != 539777:
        raise RuntimeError("bad reference count")
    return flags


def measure(paths, args):
    rng = random.Random(args.seed)
    flags = reference()
    guards = [(2, 0), (99, 77), (2, 2), (2, 3), (3, 4), (4, 5), (2, 65),
              (2, 66), (2, 67), (17, 4097), (117, 123456), (MAXIMUM-101, MAXIMUM),
              (3, 211), (4, 419), (6, 420), (7, 421), (2, MAXIMUM),
              (MAXIMUM-32768, MAXIMUM), (MAXIMUM-32767, MAXIMUM)]
    cases = [(2, 8000000)]
    for j in range(args.random):
        lo = rng.randrange(2, 1<<22) if j%2 else 2
        hi = lo + rng.randrange(1<<22, 1<<23)
        cases.append((lo, hi))
    peaks, records = {}, []
    for path in paths.values():
        for malformed in ([bytes(k) for k in range(1, 8)] +
                          [struct.pack("<II", 1, 20), struct.pack("<II", 2, MAXIMUM+1),
                           struct.pack("<II", MAXIMUM+1, MAXIMUM)]):
            done = subprocess.run([path], input=malformed, capture_output=True)
            if done.returncode != 65 or done.stdout:
                raise RuntimeError(f"{path} failed to reject {malformed!r}")
    with ExitStack() as stack:
        children = {key:stack.enter_context(subprocess.Popen(
            [path], stdin=subprocess.PIPE, stdout=subprocess.PIPE)) for key,path in paths.items()}

        def replay(lo, hi):
            answer = flags.count(1, lo, hi)
            sample = struct.pack("<II", lo, hi), struct.pack("<I", answer)
            order = list(children)
            rng.shuffle(order)
            times = {k:exchange(children[k], sample) for k in order}
            return dict(lo=lo, hi=hi, answer=answer, ns=times)

        try:
            for bounds in guards:
                replay(*bounds)
            for run in range(args.rounds):
                rng.shuffle(cases)
                for bounds in cases:
                    records.append(dict(run=run, **replay(*bounds)))
            for key, child in children.items():
                child.stdin.close()
                if child.stdout.read():
                    raise RuntimeError(f"{key} extra output")
                peaks[key] = finish(child)
        finally:
            for child in children.values():
                if child.returncode is None:
                    child.kill()
                    child.wait()

    times = {key:[row["ns"][key] for row in records] for key in paths}
    best = min((k for k in paths if k.startswith("cpp-")), key=lambda k:sum(times[k]))
    ratios = sorted(a/b for a,b in zip(times["ordinary"], times["jalium"]))
    return dict(seed=args.seed, rounds=args.rounds, guards=len(guards), malformed_per_product=10,
                runtime_peak_bytes=peaks, best_cpp=best, ns={k:distribution(t) for k,t in times.items()},
                overall_speedup=sum(times["ordinary"])/sum(times["jalium"]),
                over_best_cpp=sum(times[best])/sum(times["jalium"]),
                median_speedup=statistics.median(ratios),
                p05_speedup=ratios[math.ceil(.05*len(ratios))-1],
                at_least_100x=sum(r>=100 for r in ratios), records=records)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--rounds", type=int, default=3)
    p.add_argument("--random", type=int, default=10)
    p.add_argument("--seed", type=int, default=20261222)
    p.add_argument("--cxx", default=os.getenv("CXX",shutil.which("clang++") or shutil.which("g++")))
    args = p.parse_args()
    if not args.cxx or not target().endswith("-arm64"):
        p.error("requires a native AArch64 host and C++20 compiler")
    if args.rounds<1 or args.random<0:
        p.error("expected positive rounds and nonnegative random count")
    info, paths = build_comparison(args.cxx, "divisors", program(), controls())
    print(json.dumps({**info, **measure(paths, args)}))


if __name__ == "__main__":
    main()
