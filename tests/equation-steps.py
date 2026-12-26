"""Compare every Newton step count and coordinate with dense partial pivoting.

The reference never uses the sparse column index or the chain factorization.
Use exact powers of two for the generated input fractions. The operation
order of the dense evaluator is explicit, including all roundings.
"""
import argparse
from collections import Counter
import math
import os
from pathlib import Path
import platform
import random
import struct
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
PROGRAM = b"""use Std.Equations as E;
buffer msg[65536];
buffer x[255]:f64;
buffer w[68000]:f64;
buffer offsets[256]:u32;
buffer c[1024]:f64;
buffer p[261120]:u32;

load(at)=f64.fromBits(msg[at:le32],msg[at+4:le32]);
main [more=true]={
    m=read into msg[0..4];
    m==0=>0;
    m!=4=>65;
    pair=msg[0]==0; n={pair=>2;msg[0];}; width={pair=>4;n;}; terms=msg[1]+256*msg[2]; limit=msg[3];
    header=8*width+n; bytes=header+24*terms;
    read into msg[0..bytes]!=bytes=>65;
    each i<width {x[i]->load(8*i);}
    each i<n {offsets[i+1]->offsets[i]+msg[8*width+i];}
    offsets[n]!=terms=>65;
    each i<terms*n {p[i]->0;}
    each i<terms {
        at=header+24*i;
        c[i]->load(at);
        each j<4 {
            k=at+8+4*j;
            col=msg[k];
            when col<n {p[n*i+col]->msg[k+1]+256*msg[k+2];}
        }
    }
    need=E.workspace(width,width)?;
    res={
        pair=>E.solveComplex(edit x[0..width],edit w[0..need],offsets[0..n+1],c[0..terms],p[0..terms*n],1e-12,limit) catch err=>err+1000;
        E.solve(edit x[0..width],edit w[0..need],offsets[0..n+1],c[0..terms],p[0..terms*n],1e-12,limit) catch err=>err+1000;
    };
    msg[0:le32]->res;
    each i<width {msg[4+8*i:le32]->bits(x[i]);msg[8+8*i:le32]->bits(x[i],1);}
    write from msg[0..4+8*width];
    next more;
}
"""


def encode(x, rows, limit):
    n = len(x)
    terms = sum(map(len, rows))
    data = bytearray(struct.pack("<BHB", n if len(rows) == n else 0, terms, limit))
    data.extend(struct.pack("<%dd"%n, *x))
    data.extend(bytes(map(len, rows)))
    for row in rows:
        for a, factors in row:
            data.extend(struct.pack("<d", a))
            for j, e in factors + [(255, 0)]*(4-len(factors)):
                data.extend(struct.pack("<BHx", j, e))
    return data


def evaluate(x, rows):
    n = len(x)
    system = []
    for row in rows:
        work = [0.0]*n
        value = 0.0
        for a, factors in row:
            if not a:
                continue
            before = []
            for j, degree in factors:
                v = x[j]
                lower = (1.0, v, v*v, v*(v*v))[degree-1]
                before.append((j, a*degree*lower, lower*v))
                a = a*lower*v
            value += a
            suffix = 1.0
            for j, term, power in reversed(before):
                work[j] += suffix*term
                suffix *= power
        system.append(work + [0.0-value])
    norm = max(abs(v[-1]) for v in system)
    return norm, system


def complex_values(x, rows):
    # Expand each complex derivative into the two rows of the real
    # Jacobian. Construct the prefix and suffix independently of the
    # two-coordinate evaluator in the standard library.
    def mul(u, v):
        a, b = u
        r, s = v
        return a*r-b*s, a*s+b*r

    def add(u, v):
        return u[0]+v[0], u[1]+v[1]

    one = (1., 0.)
    point = list(zip(x[::2], x[1::2]))
    work = []
    for terms in rows:
        total = (0., 0.)
        partial = [(0., 0.) for _ in point]
        for coeff, factors in terms:
            if not coeff:
                continue
            value = (coeff, 0.)
            before = []
            for j, e in factors:
                a = point[j]
                lower = one
                power = a
                k = e-1
                while k:
                    if k&1:
                        lower = mul(lower, power)
                    if k>1:
                        power = mul(power, power)
                    k >>= 1
                prev = mul(value, lower)
                before.append((j, (prev[0]*e, prev[1]*e), mul(lower, a)))
                value = mul(prev, a)
            total = add(total, value)
            after = one
            for j, derivative, power in reversed(before):
                partial[j] = add(partial[j], mul(derivative, after))
                after = mul(after, power)
        work.append([d for p, q in partial for d in (p, 0.-q)]+[0.-total[0]])
        work.append([d for p, q in partial for d in (q, p)]+[0.-total[1]])
    return max(abs(row[-1]) for row in work), work


def solve(x, rows, limit):
    n = len(x)
    normalized = []
    for row in rows:
        scale = max(abs(a) for a, _ in row)
        if not scale:
            return 1065, x, set()
        normalized.append([(a/scale, factors) for a, factors in row])
    old = x
    swaps = set()
    values = complex_values if len(rows) != n else evaluate
    norm, work = values(x, normalized)
    for count in range(limit+1):
        if norm <= 1e-12:
            return count, x, swaps
        if count == limit:
            break
        for k in range(n):
            pivot = max(range(k, n), key=lambda j: abs(work[j][k]))
            if pivot != k:
                swaps.add(k)
                work[k], work[pivot] = work[pivot], work[k]
            src = work[k]
            if not src[k]:
                return 1081, old, swaps
            for i in range(k+1, n):
                dst = work[i]
                if dst[k]:
                    ratio = dst[k]/src[k]
                    for j in range(k+1, n+1):
                        dst[j] -= ratio*src[j]
        delta = [0.0]*n
        for i in reversed(range(n)):
            value = work[i][-1]
            for j in range(i+1, n):
                if work[i][j]:
                    value -= work[i][j]*delta[j]
            delta[i] = value/work[i][i]
        step = 1.0
        for _ in range(24):
            trial = [v+step*d for v, d in zip(x, delta)]
            after, candidate = values(trial, normalized)
            if after < norm:
                norm, work, x = after, candidate, trial
                break
            step *= 0.5
        else:
            break
    return 1080, old, swaps


def samples(large):
    r = random.Random(261212)
    for n in (2, 3, 4, 5, 6, 7, 9, 16, 33):
        for t in range(192 if large else 24):
            rows = []
            for i in range(n):
                j = (i+1)%n
                row = [(r.choice([1., -1., 2., 4.]), [(i, r.randint(1, 4))]),
                       (r.choice([-.5, .25, 0., 1.]), [(j, r.randint(1, 3))])]
                if t%5 == 1:
                    row.append((.25, sorted([(i, 1), (j, 2)])))
                if t%5 == 2 and n >= 3:
                    row.append((-.125, sorted([(i, 1), (j, 1), ((j+1)%n, 2)])))
                if t%5 == 3 and n >= 3 and i == n-1:
                    row.extend((.125, [(k, 1)]) for k in range(1, n-1))
                if t%5 == 4 and n >= 3:
                    row.append((.5, [((i+2)%n, 1)]))
                # An independently known solution with every coordinate 1.
                row.append((-sum(a for a, _ in row), []))
                r.shuffle(row)
                rows.append(row)
            start = [r.uniform(.8, 1.2) for _ in rows]
            if t%9 == 0:
                start[t%n] = 0.
            yield start, rows, 1 if t%11 == 0 else 10
    # Sparse, missing or zero terms and every active column in the
    # two-row quadratic path. Reordering and repetition force the
    # general solver. Use binary fractions and compare all f64 bits.
    gen = random.Random(772319)
    forms = [[(0, 2)], [(0, 1), (1, 1)], [(1, 2)], [(0, 1)], [(1, 1)]]
    for idx in range(8192 if large else 192):
        rows = []
        for i in range(2):
            coeff = [gen.choice([-.5, 0., 0., .125, .375, -.25, 1., 3., -4.]) for _ in forms]
            if not any(coeff):
                coeff[3+i] = 1.
            row = [(a, col) for a, col in zip(coeff, forms) if a or idx%3 == 0]
            row.append((-sum(coeff), []))
            if idx%11 == 1:
                gen.shuffle(row)
            if idx%13 == 0:
                row.extend([(.5, [(0, 1)]), (-.5, [(0, 1)])])
            rows.append(row)
        if idx%19 == 1:
            rows[1] = rows[0].copy()
        point = [gen.uniform(-5., 5.) for _ in rows]
        if idx%7 == 1:
            point = [0., -0.]
        if idx%7 == 2:
            point = [1., 1.]
        yield point, rows, [0, 1, 2, 8, 18, 24, 32][idx%7]
    # A zero size marker in the wire format denotes two interleaved
    # complex variables (four real coordinates). Force exact zeros,
    # repeated rows, constants, mixed products and both row orders.
    for idx in range(4096 if large else 96):
        rows = []
        for i in range(2):
            row = []
            for a, b in [(1, 0), (0, 1), (1, 1), (2, 0), (0, 2),
                         (gen.randint(1, 5), gen.randint(0, 4))]:
                if gen.getrandbits(1):
                    row.append((gen.choice([1., -2., .25, -.125, -.75]),
                                [(j, e) for j, e in enumerate((a, b)) if e]))
            if not row:
                row.append((1., [(i, 1)]))
            row.append((-sum(a for a, _ in row), []))
            gen.shuffle(row)
            rows.append(row)
        if idx%17 == 0:
            rows[1] = rows[0].copy()
        point = [gen.uniform(-1.5, 1.5) for _ in range(4)]
        if idx%5 == 0:
            point[idx%4] = 0.
        if idx%11 == 0:
            point = [1., -0., 1., 0.]
        yield point, rows, [1, 2, 4, 9, 17][idx%5]
    # Dense four-row matrices, including all permutations of each
    # pivot stage after the first.
    for idx in range(2048 if large else 96):
        rows = []
        for i in range(4):
            row = [(gen.choice([-4., -3., -.125, 0., 1., 2., 6.]), [(j, 1)]) for j in range(4)]
            row.append((-sum(a for a, _ in row), []))
            rows.append(row)
        yield [gen.uniform(-2., 2.) for _ in rows], rows, 8
    # Shared powers, arbitrary pairwise products and missing columns.
    # A duplicate, an out-of-order term, a conflicting exponent, or a
    # product of three variables must retain the general evaluation.
    for idx in range(6144 if large else 144):
        exponents = [gen.randint(1, 4) for j in range(3)]
        forms = [[(j, e)] for j, e in enumerate(exponents)]
        forms += [[(0, 1), (1, 1)], [(0, 1), (2, 1)], [(1, 1), (2, 1)]]
        rows = []
        for j in range(3):
            row = [(gen.choice([-2., -.5, -.125, .25, 1., 3., 4.]), f)
                   for k, f in enumerate(forms) if k == j or gen.getrandbits(1)]
            if idx%13 == 1:
                row.append(row[0])
            if idx%13 == 2:
                gen.shuffle(row)
            if idx%13 == 3 and j == 2:
                row[0] = (1., [(0, exponents[0]%4+1)])
            if idx%13 == 4:
                row.append((.5, [(0, 1), (1, 1), (2, 1)]))
            row.append((-sum(a for a, _ in row), []))
            rows.append(row)
        point = [gen.uniform(.5, 1.5) for _ in rows]
        if idx%7 == 0:
            point[idx%3] = -0.
        yield point, rows, [0, 1, 6, 12, 25][idx%5]
    # Force each possible first row swap, including a late one after
    # elimination of earlier columns, and exercise both ends of the index.
    for n in [3, 6, 7, 12, 32] + ([127, 255] if large else []):
        for k in range(n-1) if n <= 32 else (0, n//2, n-2):
            rows = [[(1., [(i, 1)]), (.125, [(i+1, 1)]), (-1.125, [])] for i in range(n-1)]
            rows[k] = [(.125, [(k, 1)]), (1., [(k+1, 1)]), (-1.125, [])]
            rows.append([(1., [(k, 1)]), (.25, [(n-1, 1)]), (-1.25, [])])
            yield [0.]*n, rows, 5
        rows = [[(1., [(i, 1)]), (-1., [(i+1, 1)])] for i in range(n-1)]
        yield [0.]*n, rows+[[(1., [(0, 1)]), (-1., [(n-1, 1)]), (1., [])]], 5


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--large", action="store_true")
    parser.add_argument("--seed", action="store_true", help="also check J0 image parity")
    args = parser.parse_args()
    tag = {"Darwin":b"dm", "Windows":b"wv", "Linux":b"la"}[platform.system()]
    arch = int(platform.machine().lower() in ("aarch64", "arm64"))
    suffix = ".exe" if os.name == "nt" else ""
    std = (ROOT/"stdlib/Std.jalpkg").read_bytes()
    cases = list(samples(args.large))
    packet = b"".join(encode(*case) for case in cases)
    expected = [solve(*case) for case in cases]
    swaps = set().union(*(s for _, _, s in expected))
    assert set(range(31)) <= swaps
    assert any(code == 1081 for code, _, _ in expected)
    with tempfile.TemporaryDirectory(prefix="jal-steps-") as temp:
        for mode in (b"", b"R"):
            src = b"S%d\n"%len(std)+std+mode+tag[arch:arch+1]+PROGRAM
            out = subprocess.run([ROOT/("bin/jalc"+suffix)],input=src,stdout=subprocess.PIPE)
            assert out.returncode == 0, out.stdout[:160]
            if args.seed:
                seed = (ROOT/"bin/jalc.j0").read_bytes()+b"\0"+src
                assert out.stdout == subprocess.check_output([ROOT/("bin/j0-self"+suffix)],input=seed)
            app = Path(temp)/("numerics"+suffix)
            app.write_bytes(out.stdout)
            app.chmod(0o700)
            data = subprocess.check_output([app], input=packet)
            at = 0
            for index, (code, x, _) in enumerate(expected):
                fmt = "<I%dd"%len(x)
                answer = struct.pack(fmt, code, *x)
                if answer != data[at:at+len(answer)]:
                    actual = struct.unpack_from(fmt, data, at)
                    raise AssertionError((mode, index, code, actual[0], x[:8], actual[1:9]))
                at += len(answer)
            assert at == len(data)
    print("ok",len(cases),"systems per mode,",sum(len(x) for _, x, _ in expected),
          "coordinates,",len(swaps),"pivot columns,",Counter(k for k, _, _ in expected if k>=1000))


if __name__ == "__main__":
    main()
