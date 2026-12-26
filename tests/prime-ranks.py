"""Validate every compressed prime rank and independent cold and hot requests.

The reference walks [0, 2**32) in small odd-only blocks. It uses no
adaptive pages, partial-sieve recurrence, bit vectors, or prime table.
"""
import argparse
from bisect import bisect_right
import json
import os
from pathlib import Path
import platform
import random
import re
import struct
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
MAX = (1 << 32)-1
STEP = 1 << 18
PAGE = 1 << 17


def unpack(literal):
    raw = json.loads(literal)
    assert len(raw) == 255*92 + 1308*4
    digits = [ord(c)-35 for c in raw]
    assert min(digits) >= 0 and max(digits) < 92

    def read(at, size):
        value = 0
        for d in digits[at:at+size]:
            value = 92*value+d
        return value

    table = {}
    for group in range(1,256):
        start = (group-1)*92
        value = read(start,5)
        header = read(start+5,3)
        delta = header>>5
        slope = (header&31)-16
        for j in range(64):
            midpoint = (64*group+j)*STEP+STEP//2
            table[midpoint] = value
            if j<63:
                triple = read(start+8+(j//3)*4,4)
                assert triple < 415**3
                residual = (triple//415**(2-j%3))%415
                value += delta-j*slope+residual
    # Decode all short gaps, including the sentinel. Every recovered
    # number and its predecessor must straddle an increment in pi.
    gaps = {}
    prime = 3
    for i in range(1308):
        word = read(255*92+4*i,4)
        assert word<1<<26
        for j,shift in enumerate([0,5,10,15,21]):
            half = (word>>shift)&(63 if j==3 else 31)
            assert half
            prime += 2*half
            gaps[prime] = 3+5*i+j
    assert prime==65521 and len(gaps)==6540
    return table,gaps


def reference(points):
    # One byte for each odd, starting at 1. Reserve the count of 2.
    small = bytearray(65536)
    primes = []
    for p in range(3,65536,2):
        if not small[p]:
            primes.append(p)
            small[p*p::2*p] = b"\1"*len(range(p*p,65536,2*p))
    points = sorted(set(points))
    assert 0 <= points[0] and points[-1] <= MAX
    result = {}
    width = 1 << 23
    rank = 1
    i = 0
    for first in range(1,MAX+1,width):
        flags = bytearray(width//2)
        if first == 1:
            flags[0] = 1
        for p in primes:
            if p*p >= first+width:
                break
            hit = max(p*p,((first+p-1)//p)*p)
            if not hit%2:
                hit += p
            j = (hit-first)//2
            flags[j::p] = b"\1"*len(range(j,len(flags),p))
        end = bisect_right(points,first+width-2,i)
        used = 0
        for k in range(i,end):
            value = points[k]
            last = (value+2-first)//2
            rank += flags.count(0,used,last)
            used = last
            result[value] = 0 if value < 2 else rank
        rank += flags.count(0,used)
        i = end
    assert i == len(points) and rank == 203280221
    return result


PROGRAM = b"""use Std.Primes as P;
buffer input[4];
buffer points[96]:u32;
buffer out[96]:u32;
main noalloc = {
    each j < 96 {
        size=read into input[0..4];
        size!=4=>65;
        n=input[0:le32];
        points[j]->n;
        when j==2 { do P.prepare(8191)?; }
        when j==13 { do P.prepare(65535)?; }
        when j==79 { do P.prepare(16777215)?; }
        print P.count(n);
    }
    do P.countMany(edit out,points)?;
    each x in out {print x;}
    do P.countMany(edit out,points[0..64])?;
    each i<64 {print out[i];}
    0;
}"""


def requests(large):
    rng = random.Random(783293)
    starts = [0,1,2,3,8191,65535,1<<24,(1<<24)-1,MAX-1,MAX]
    for k in (32,33,39,62,63,64,65,96,101,8191,8189,4096,16383,16381,8192):
        starts.extend(k*STEP+d for d in (0,1,STEP//2-1,STEP//2,STEP//2+1,STEP-1))
    starts.extend(rng.randrange(1<<24,1<<32) for _ in range(1024 if large else 20))
    # Keep a scattered sequence that crosses the cube-root boundary in
    # the partial-sieve recurrence. A cutoff above cbrt(n) overcounts
    # the final terms once the transposed ranks are populated.
    yield [(0x1918aea6 - i*0x9e3779b9) & MAX for i in range(96)]
    # Keep enough unrelated requests for both sides of the adaptive
    # threshold, and both edges of the near-landmark fast path.
    for off in (-24577,-24576,-1,0,1,24575,24576):
        yield [((i*739+185)%16320+64)*STEP+STEP//2+off for i in range(96)]
    for n in starts:
        near = [n,n]+[(n+sign*d)&MAX for d in
                       (1,2,63,64,65537,PAGE-1,PAGE,PAGE+1,2*PAGE,2*PAGE+1)
                       for sign in (-1,1)]
        near.extend((n+rng.randint(-200000,200000))&MAX for _ in range(64-len(near)))
        near.extend([n&8191,n&65535,n^(32*PAGE),n,n^(64*PAGE),n,MAX,0])
        near.extend(rng.getrandbits(32) for _ in range(96-len(near)))
        yield near


BATCH = b"""use Std.Primes as P;
buffer input[4];
buffer points[64]:u32;
buffer out[64]:u32;
main noalloc = {
    each j < 64 {
        size=read into input[0..4];
        size!=4=>65;
        points[j]->input[0:le32];
    }
    do P.countMany(edit out,points)?;
    each x in out {print x;}
    each n in points {print P.count(n);}
    0;
}"""


def clusters(large):
    # Vary the page parity at the left edge of one- to
    # four-page requests. Also hit the five-page fallback with a
    # span strictly below 2^19, and the full-width fallback at 2^19.
    rng = random.Random(157421)
    starts = [31,32,33,126,127,128,129,130,131,4095,4096,4097,4098,4099,
              32762,32763,32764,32765,32766,32767]
    if large:
        starts.extend(rng.randrange(32,32768) for _ in range(96))
    for page in starts:
        for span in (PAGE//2,PAGE-1,PAGE,2*PAGE,3*PAGE,4*PAGE-1,4*PAGE):
            lo = page*PAGE+(int(span==4*PAGE-1) or rng.randrange(PAGE//3))
            hi = min(MAX,lo+span)
            row = [lo,hi,hi,lo]+[rng.randint(lo,hi) for _ in range(60)]
            rng.shuffle(row)
            yield row


BULK = b"""use Std.Primes as P;
buffer input[4];
buffer points[65538]:u32;
buffer out[65539]:u32;
buffer index[262144]:u32;
take()? noalloc = {
    size=read into input[0..4];
    size!=4=>fail 65;
    input[0:le32];
}
main noalloc [round=0] = {
    n=take()?;
    n==0=>0;
    n>65536=>65;
    each i<n {
        v=take()?;
        points[i+1]->v;
        out[i+1]->0xabcdeff1;
    }
    out[0]->47;out[n+1]->123;
    failCode=P.countMany(edit out[1..n],points[1..n+1]) catch e=>e;
    failCode!=75=>77;
    each i<n {out[i+1]!=0xabcdeff1=>78;}
    written=P.countMany(edit out[1..n+2],points[1..n+1])?;
    written!=n or out[0]!=47 or out[n+1]!=123=>79;
    each i<n {print out[i+1];}
    // Reverse the warm query. No sortedness or identical key order
    // may be assumed, even on a page hit.
    each i<n/2 {
        t=points[i+1];
        points[i+1]->points[n-i];
        points[n-i]->t;
    }
    do P.countMany(edit out[1..n+1],points[1..n+1])?;
    each i<n {print out[n-i];}
    out[0]!=47 or out[n+1]!=123=>79;
    // Alternate a short index (overwrites six page slots) with a long
    // index (also borrows the extended directory). Verify the same
    // batch immediately so a stale tag cannot hide behind a cold miss.
    when round%7==0 {
        through={round%2==0=>8388607;1048575;};
        limit=P.buildIndex(edit index,through)?;
        limit!=through=>80;
        do P.countMany(edit out[1..n+1],points[1..n+1])?;
        each i<n {print out[n-i];}
        out[0]!=47 or out[n+1]!=123=>79;
    }
    // Force both the short and the transposed tables between batches.
    // A borrowed page must not survive with its original tag.
    when round==0 {do P.prepare(1023)?;}
    print P.between(1031*1031,1031*1031);
    each i<112 { print P.count((i+%197)*%0x9e3779b9); }
    each i<32 {
        hi=((32000+i)<<17)+241;
        print P.count(hi); print P.count(hi+2);
    }
    print P.count(points[n]); print P.count(points[1]);
    next round+%1;
}"""


def dense(large):
    # Each list is one process. Exercise cold, prepared and page-hit
    # paths, both sides of the sweep threshold, large offsets, a partial
    # tail and a degenerate distribution in which one lane finishes last.
    rng = random.Random(195937)
    block = 1 << 21

    def row(lo,hi,delta=0,skew=False):
        n = 512+24*((hi>>21)-(lo>>21)+1)+delta
        edge = [lo,hi,hi,lo]
        for k in (0,1,2,3,63,64,65,65535,65536,STEP-1,STEP,block-1,block):
            for v in (lo+k,hi-k):
                if lo<=v<=hi:
                    edge.append(v)
        values = edge+[rng.randint(lo,hi) for _ in range(n-len(edge))]
        rng.shuffle(values)
        if skew:
            for i in range(len(edge),n):
                if i%16:
                    values[i] = hi
            values[:len(edge)] = edge
        return values

    # Include slot zero in the cache, wrap the tag array, cross the
    # first landmark and cover both sides of a direct-map collision.
    for first in (32,117,32000,32639,32735):
        windows=[]
        for width in (1,2,4,5,15,16,23,31,32,33,34,63,64,65,97,127,128,129):
            if first+width>32768:
                continue
            lo=first*PAGE
            hi=lo+width*PAGE-1
            for n in (width*4-1,width*4,768):
                q=[lo,hi,lo]+[rng.randint(lo,hi) for _ in range(n-3)]
                for k in range(width):
                    if 3+2*k+1<len(q):
                        q[3+2*k:5+2*k]=[lo+k*PAGE,lo+(k+1)*PAGE-1]
                rng.shuffle(q)
                windows.append(q)
        yield windows
    yield [row(0,5*block+62),row(MAX-2*block+37,MAX,1),
           row(2*block+19,7*block+2),row(2*block,8*block,1)]
    yield [row(MAX-4*PAGE,MAX),row(MAX-4*PAGE,MAX,1),
           row(2*block-1,6*block+1),row(0,4*PAGE)]
    yield [row(block+1,3*block+2,d) for d in (-1,0,1)]+[
        row(57*block-17,63*block+59,d) for d in (-1,0,1)]
    yield [row(4097,9*block-1,333,True),row(8193,18*block+61,1000,True)]
    # Occupied blocks above and below the first directory landmark.
    # The last one sometimes ends before its local anchor. Leave 31
    # chains empty in all but the hottest block.
    def islands(parts,tail,extra=0,stride=32):
        lo,hi = parts[0]*block,parts[-1]*block+tail
        n = 512+24*(1+parts[-1]-parts[0])+extra
        values = [lo,hi]
        for i in range(2,n):
            k = parts[(i//stride)%len(parts)] if i%stride==0 else parts[1]
            values.append(k*block+rng.randint(0,tail if k==parts[-1] else block-1))
        return values

    yield [islands([0,2,8,25],63),islands([7,8,17,24],0),
           islands([8,27,31,42],PAGE-2),islands([8,27,31,42],PAGE-1),
           islands([1833,1834,1989,2047],PAGE),islands([0,3,7,16],1)]
    # Move the active heads past gaps, including a partial last round.
    yield [islands([4,13,23,37,50],32+step,step,step) for step in (2,16,31,32,33,64)]
    if large:
        yield [islands([0,1,7,9,512,2047],block-1,15872),
               islands([6,9,567,1800,2047],2)]
        yield [row(0,MAX),row(0,MAX,15872,True),row(1024*block+3,MAX,37)]
        yield [row(0,4*block+d,4000) for d in (-1,0,1,63,64,65)]


def probes(query):
    for i in range(112):
        yield ((i+197)*0x9e3779b9)&MAX
    for i in range(32):
        hi = ((32000+i)<<17)+241
        yield hi
        yield hi+2
    yield query[0]
    yield query[-1]


RANGES = b"""use Std.Primes as P;
buffer input[8];
main noalloc [i=0] = {
    got = read into input[0..8];
    got == 0 => 0;
    got != 8 => 65;
    a = input[0:le32]; b = input[4:le32];
    print P.between(a,b);
    print P.count(a);
    print P.count(b);
    next i+%1;
}"""


def intervals(large):
    rng = random.Random(82197)
    # Stay alive across the transition from direct interval marks to
    # the full tables. This probe never calls prepare().
    for i in range(12000 if large else 512):
        a = rng.randrange(1<<32)
        b = rng.randrange(1<<32)
        if i<192 or i%4==0:
            yield a,b
        elif i%4==1:
            delta = rng.choice([0,1,65535,65536,65537,131071,131072,131073,
                                262143,262144,262145,524287,524288,524289])
            yield a,min(MAX,a+delta)
        elif i%4==2:
            # Start near a prime square. A progression may begin well
            # beyond the first period when p*p is inside the window.
            p = rng.choice([769,1021,8191,16381,32749,65519,65521])
            length = rng.choice([1,2,3,4])*p*2+rng.randrange(-2,3)
            b = min(MAX,p*p+rng.randrange(0,length))
            yield max(0,b-length),b
        else:
            center = rng.randrange(64,16384)*STEP+STEP//2
            offset = rng.choice([-24577,-24576,-1,0,1,24575,24576])
            yield center+offset, min(MAX,center+offset+rng.randrange(1,2*PAGE))
    for limit in [0,1,2,3,65535,(1<<22)-1,1<<22,(1<<24)-1,1<<24,MAX]:
        for left in [0,1,max(0,limit-524288),max(0,limit-1),limit,MAX]:
            yield left,limit


# Fold calls to the actual library, including the header guard and
# status propagation after a nonempty prefix. Use a partial directory.
FOLD = b"""use Std.Primes as P;
buffer table[32768]:u32;
buffer keys[1033]:u32;
reduce(lo,n,seed)? noalloc={
    total:=seed;
    each i in lo..n {
        v=P.countIndexed(table,keys[i])?;
        total->total+%v;
    }
    total;
}
main noalloc={
    top=P.buildIndex(edit table,1048575)?;
    each j<96 {
        lo=j%7;
        n={j<16=>lo+126+j;1033;};
        seed=j*%0x9e3779b9+%0xfff8005b;
        each i<n {keys[i]->(seed+%i*%0x85ebca6b)&1048575;}
        table[0]->top;
        print reduce(lo,n,seed)?;
        at=lo+(j*13)%(n-lo);
        keys[at]->j%66;
        print reduce(lo,n,seed)?;
        keys[at]->top+1;
        print reduce(lo,n,seed) catch e=>e;
        table[0]->top-1;
        print reduce(lo,n,seed) catch e=>e;
        table[0]->top+64;
        print reduce(lo,n,seed) catch e=>e;
        print reduce(lo,lo,seed)?;
    }
    0;
}
"""


def reductions():
    for j in range(96):
        lo=j%7
        n=lo+126+j if j<16 else 1033
        seed=(j*0x9e3779b9+0xfff8005b)&MAX
        keys=[(seed+i*0x85ebca6b)&1048575 for i in range(lo,n)]
        changed=keys.copy()
        changed[(j*13)%(n-lo)]=j%66
        yield seed,keys,changed


def check_native(root, cases, batches, dense_batches, ranges, expected, literal, seed, large):
    suffix = ".exe" if os.name == "nt" else ""
    arm = platform.machine().lower() in ("arm64","aarch64")
    tag = {"Darwin":b"m" if arm else b"d","Windows":b"v" if arm else b"w",
           "Linux":b"a" if arm else b"l"}[platform.system()]
    package = (ROOT/"stdlib/Std.jalpkg").read_bytes()
    compiler = ROOT/("bin/jalc"+suffix)

    def build(name, src, mode):
        packet = b"S%d\n"%len(package)+package+mode+tag+src
        image = subprocess.check_output([compiler],input=packet)
        if seed:
            machine = ROOT/("bin/j0-self"+suffix)
            data = (ROOT/"bin/jalc.j0").read_bytes()+b"\0"+packet
            assert image == subprocess.check_output([machine],input=data)
        exe = root/(name+suffix)
        exe.write_bytes(image)
        exe.chmod(0o700)
        return exe

    for mode in (b"",b"R"):
        app = build("probe"+mode.decode(),PROGRAM,mode)
        for query in cases:
            raw = struct.pack("<96I",*query)
            got = list(map(int,subprocess.check_output([app],input=raw).split()))
            assert len(got)==256
            for n,answer in zip(query+query+query[:64],got):
                assert answer==expected[n],(mode,query[0],n,answer,expected[n])
        batch = build("batch"+mode.decode(),BATCH,mode)
        for query in batches:
            raw = struct.pack("<64I",*query)
            got = list(map(int,subprocess.check_output([batch],input=raw).split()))
            assert len(got)==128
            for n,answer in zip(query*2,got):
                assert answer==expected[n],(mode,min(query),max(query),n,answer,expected[n])
        sweep = build("sweep"+mode.decode(),BULK,mode)
        for rows in dense_batches:
            raw = b"".join(struct.pack("<%dI"%(len(q)+1),len(q),*q) for q in rows)+bytes(4)
            got = iter(map(int,subprocess.check_output([sweep],input=raw).split()))
            for j,query in enumerate(rows):
                copies=3 if j%7==0 else 2
                for i,n in enumerate(query*copies):
                    answer = next(got)
                    assert answer==expected[n],(mode,len(query),i,n,answer,expected[n])
                assert next(got)==0
                for n in probes(query):
                    answer = next(got)
                    assert answer==expected[n],("after",mode,len(query),n,answer,expected[n])
            assert next(got,None) is None
        fold = build("fold"+mode.decode(),FOLD,mode)
        got = iter(map(int,subprocess.check_output([fold]).split()))
        for seed_value,keys,changed in reductions():
            for query in (keys,changed):
                want = (seed_value+sum(expected[k] for k in query))&MAX
                assert next(got)==want,(mode,"fold",seed_value,len(keys))
            assert [next(got) for _ in range(4)]==[75,65,75,seed_value]
        assert next(got,None) is None
        probe = build("ranges"+mode.decode(),RANGES,mode)
        raw = b"".join(struct.pack("<II",a,b) for a,b in ranges)
        got = iter(map(int,subprocess.check_output([probe],input=raw).split()))
        for a,b in ranges:
            want = 0 if b<a else expected[b]-expected.get(a-1,0)
            actual = (next(got),next(got),next(got))
            assert actual==(want,expected[a],expected[b]),(mode,a,b,want,actual)
        assert next(got,None) is None
    if large:
        generator = build("gen",(ROOT/"tools/prime-ranks.jal").read_bytes(),b"R")
        assert subprocess.check_output([generator]).decode().strip()==literal


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--large",action="store_true",help="more starts and full 512 MiB regeneration")
    parser.add_argument("--seed",action="store_true",help="compare J0 and self-hosted output")
    args = parser.parse_args()
    src = (ROOT/"stdlib/src/Primes.jal").read_text()
    literal = re.search(r'^    _ranks = (".*");$',src,re.MULTILINE)[1]
    table,gaps = unpack(literal)
    cases = list(requests(args.large))
    batches = list(clusters(args.large))
    dense_batches = list(dense(args.large))
    ranges = list(intervals(args.large))
    values = set(table)|set(gaps)|{p-1 for p in gaps}
    for a,b in ranges:
        values.update((max(0,a-1),a,b))
    for row in cases+batches:
        values.update(row)
    folds = 0
    for _,keys,changed in reductions():
        values.update(keys)
        values.update(changed)
        folds += 6
    swept = 0
    for rows in dense_batches:
        for j,query in enumerate(rows):
            assert 0<len(query)<=65536
            values.update(query)
            values.update(probes(query))
            swept += (3 if j%7==0 else 2)*len(query)+1+len(list(probes(query)))
    expected = reference(values)
    for p,i in gaps.items():
        assert expected[p]==i and expected[p-1]==i-1,p
    for n,answer in table.items():
        assert answer==expected[n],(n,answer,expected[n])
    with tempfile.TemporaryDirectory(prefix="prime-ranks-") as d:
        check_native(Path(d),cases,batches,dense_batches,ranges,expected,literal,args.seed,args.large)
    print("ok ",len(table),"prime ranks,",len(gaps),"gaps,",len(cases),"scalar starts and",
          len(batches),"batch starts,",len(ranges),"ranges per mode,",
          swept,"sweep and reuse answers and",folds,"fold checks per mode,",
          len(cases)*512+len(batches)*256+len(ranges)*6+2*(swept+folds),"total answers"+(", generator reproduced" if args.large else ""))


if __name__=="__main__":
    main()
