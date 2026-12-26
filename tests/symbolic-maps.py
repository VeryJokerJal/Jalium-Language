"""Cross-check symbolic linear maps of powers against rational elimination."""
import argparse
from decimal import Decimal, localcontext
from fractions import Fraction
from functools import lru_cache
import itertools
import math
import os
from pathlib import Path
import platform
import random
import struct
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]


def matrices(seed, large):
    rng = random.Random(seed)
    # Neither the order of occurrence of names nor that of the equations
    # need match the columns in the independent elimination below.
    yield (2, 3), [[2, 3], [5, -2]]
    yield (3, 4), [[Fraction(1, 3), Fraction(1, 2)], [1, -1]]
    yield (2, 3, 4), [[1, 1, 1], [2, -1, 0], [0, 1, -1]]
    yield (4096, 1, 4095), [[1, 1, 0], [0, 1, -1], [1, 0, -1]]
    for n in (2, 3, 4, 5, 6, 8, 10, 12):
        for k in range(6 if large else 2):
            degrees = [rng.choice((1, 3, 5, 9, 31, 127, 255, 4095)) for _ in range(n)]
            for j in range(min(3, 1 + k % 3, n)):
                degrees[j] = rng.choice((2, 4, 6, 16, 32, 1024, 4096))
            rng.shuffle(degrees)
            if k == 1:
                degrees = [3 + 2 * (j % 3) for j in range(n)]
            matrix = []
            for i in range(n):
                if n<=6:
                    row = [rng.randint(-2, 2) for _ in range(n)]
                    row[i] = 1 + sum(map(abs, row))
                else:
                    row = [int(j == i) for j in range(n)]
                    for j in range(max(0, i-2), i):
                        row[j] = rng.choice((-2, -1, 1, 2))
                scale = Fraction(rng.choice((-1, 1)), rng.choice((1, 2, 3, 4)))
                matrix.append([v*scale for v in row])
            rng.shuffle(matrix)
            yield tuple(degrees), matrix


def inverse(matrix):
    n = len(matrix)
    rows = [list(map(Fraction, row)) + [Fraction(i == j) for j in range(n)]
            for i, row in enumerate(matrix)]
    for i in range(n):
        pivot = max(range(i, n), key=lambda j: abs(rows[j][i]))
        rows[i], rows[pivot] = rows[pivot], rows[i]
        rows[i] = [v/rows[i][i] for v in rows[i]]
        for j in range(n):
            if j != i:
                rows[j] = [x-y*rows[j][i] for x, y in zip(rows[j], rows[i])]
    return [row[n:] for row in rows]


def program(cases):
    parts = ["buffer data[96];", "show(x:f64)={print bits(x);print bits(x,1);0;}"]
    dispatch = []
    for k, (degrees, matrix) in enumerate(cases):
        n = len(degrees)
        names = [f"v{i}" for i in range(n)]
        args = [f"b{i}" for i in range(n)]
        lines = []
        for row, rhs in zip(matrix, args):
            terms = []
            for x, d, q in zip(names, degrees, row):
                if q:
                    terms.append(f"{q.numerator:+d}?{x}^{d}/{q.denominator}")
            lines.append("".join(terms).lstrip("+")+"="+rhs+";")
        eq = "{" + "".join(lines) + "}"
        params = ",".join(a+":f64" for a in args)
        emit = "".join(f"do show({x});" for x in names)
        parts.append(f"all{k}({params})? noalloc={{num:=0;each {eq} {{{emit}num->num+1;}}num;}}")
        parts.append(f"one{k}({params})? noalloc={{solve {eq} {emit}1;}}")
        load = "".join(f"{a}=f64.fromBits(data[{i*8}:le32],data[{i*8+4}:le32]);"
                       for i, a in enumerate(args))
        use = ",".join(args)
        dispatch.append(f"tag=={k}=>{{{load}print all{k}({use}) catch e=>e;"
                        f"print one{k}({use}) catch e=>e;next idx+1;}}")
    parts.append("main [idx=0]={tag=read;tag==256=>0;read into data[0..96]!=96=>65;"
                 "print idx;"+"".join(dispatch)+"66;}")
    return "\n".join(parts).encode()


def samples(idx, matrix, large):
    rng = random.Random(1703+idx)
    n = len(matrix)
    yield [0.0]*n
    # Exact f64 right-hand sides even for the denominator three.
    for k in range(20 if large else 8):
        z = [3*rng.randint(0, 16)/32 for _ in range(n)]
        if k%3 == 0:
            z[k%n] = 0.0
        yield [float(sum(q*Fraction(v) for q, v in zip(row, z))) for row in matrix]
    for v in (math.inf, -math.inf, math.nan):
        for i in range(n):
            yield [v if j == i else 0.0 for j in range(n)]
    # These dyadic inputs leave enough bits to form all integer-weighted
    # numerators exactly. Only the final rational division is rounded.
    for _ in range(512 if large else 32):
        scale = rng.choice((-520,-21,-7,0,95,480))
        yield [math.ldexp(rng.randint(-1024, 1024), scale) for _ in range(n)]


@lru_cache(maxsize=65536)
def roots(v, degree):
    if v==0 or degree==1:
        return (v,)
    if v<0 and not degree%2:
        return ()
    with localcontext() as ctx:
        ctx.prec = 80
        r = float((Decimal(abs(v)).ln()/degree).exp())
    return (math.copysign(r,v),) if degree%2 else (-r,r)


def bits(v):
    return struct.unpack("<Q",struct.pack("<d",v))[0] if v else 0


def check(out, cases, samples):
    it = iter(map(int, out.split()))
    peak = count = total = 0
    inverses = [inverse(mat) for _, mat in cases]
    for i, (k, rhs) in enumerate(samples):
        assert next(it)==i
        degrees = cases[k][0]
        answers = []
        if all(map(math.isfinite, rhs)):
            values = [sum(q*Fraction(b) for q,b in zip(row,rhs)) for row in inverses[k]]
            options = [roots(float(v), d) for v,d in zip(values,degrees)]
            answers = list(itertools.product(*options))
            many = len(answers)
            single = 1 if many==1 else 81 if many else 80
        else:
            many = single = 65
        for code, expected in ((many,answers),(single,answers if single==1 else [])):
            actual = []
            for _ in expected:
                actual.append(tuple(struct.unpack("<d",struct.pack("<II",next(it),next(it)))[0]
                                    for _ in degrees))
            got = next(it)
            assert got==code,(i,k,rhs,code,got)
            assert len(set(actual))==len(expected)
            for a,b in zip(sorted(actual), sorted(expected)):
                gap = max(abs(bits(x)-bits(y)) for x,y in zip(a,b))
                assert gap<=1,(i,k,rhs,a,b,gap)
                peak = max(peak,gap)
                total += len(degrees)
                count += 1
    assert next(it,None) is None
    return count,total,peak


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--large",action="store_true")
    parser.add_argument("--seed",action="store_true")
    args = parser.parse_args()
    arm = platform.machine().lower() in ("arm64","aarch64")
    tag = {"Darwin":b"m" if arm else b"d","Windows":b"v" if arm else b"w",
           "Linux":b"a" if arm else b"l"}[platform.system()]
    std = (ROOT/"stdlib/Std.jalpkg").read_bytes()
    prefix = b"S%d\n"%len(std)+std
    suffix = ".exe" if os.name=="nt" else ""
    all_cases = list(matrices(261211,args.large))
    systems = tuples = coordinates = worst = 0
    with tempfile.TemporaryDirectory(prefix="jal-maps-") as folder:
        for first in range(0,len(all_cases),4):
            cases = all_cases[first:first+4]
            rows = [(k,rhs) for k,(_,mat) in enumerate(cases)
                    for rhs in samples(first+k,mat,args.large)]
            packet = b"".join(struct.pack("<B12d",k,*(row+[0.]*(12-len(row)))) for k,row in rows)
            baseline = None
            for mode in (tag,b"R"+tag):
                request = prefix+mode+program(cases)
                app = subprocess.run([ROOT/("bin/jalc"+suffix)],input=request,stdout=subprocess.PIPE)
                assert app.returncode==0,(first,app.stdout[:180])
                if args.seed:
                    source = (ROOT/"bin/jalc.j0").read_bytes()+b"\0"+request
                    assert subprocess.check_output([ROOT/("bin/j0-self"+suffix)],input=source)==app.stdout
                path = Path(folder)/("app"+suffix)
                path.write_bytes(app.stdout)
                path.chmod(0o700)
                out = subprocess.check_output([path],input=packet)
                path.unlink()
                if baseline is None:
                    count,words,peak = check(out,cases,rows)
                    tuples += count
                    coordinates += words
                    worst = max(worst,peak)
                    systems += len(rows)
                    baseline = out
                else:
                    assert out==baseline,"release output differs"
    print("ok",len(all_cases),"maps,",systems,"systems,",tuples,"tuples,",coordinates,
          "coordinates, max",worst,"ULP")


if __name__=="__main__":
    main()
