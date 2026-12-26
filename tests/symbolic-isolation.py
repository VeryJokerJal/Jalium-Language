"""Cross-check real roots and affine coordinates using independent rational Sturm chains."""
import argparse
from decimal import Decimal, localcontext
from fractions import Fraction
import math
import os
from pathlib import Path
import platform
import random
import runpy
import tempfile

ROOT = Path(__file__).resolve().parents[1]
# Share the binary64 output and bootstrap image comparison harness.
check = runpy.run_path(str(Path(__file__).with_name("symbolic-factors.py")))["check"]


def trim(p):
    while p and p[-1] == 0:
        p.pop()
    return p


def divide(a,b):
    a = a[:]
    quotient = [0]*(len(a)-len(b)+1)
    while len(a)>=len(b):
        offset = len(a)-len(b)
        c = a[-1]/b[-1]
        quotient[offset] = c
        for j,x in enumerate(b):
            a[offset+j] -= c*x
        trim(a)
    return quotient,a


def sequence(p):
    # Strip the gcd of P and its derivative. For the square-free
    # quotient the variation at a root is the right-hand limit.
    p = list(map(Fraction,p))
    a,b = p,[i*p[i] for i in range(1,len(p))]
    while b:
        a,b = b,divide(a,b)[1]
    p,r = divide(p,a)
    assert not r
    a,b = p,[i*p[i] for i in range(1,len(p))]
    while a:
        scale = math.lcm(*(v.denominator for v in a))
        yield [int(c*scale) for c in reversed(a)]
        if not b:
            break
        a,b = b,[-v for v in divide(a,b)[1]]


def evaluate(row,x):
    # Only signs matter. Multiply the polynomial by denominator^degree.
    y,den = row[0],1
    for c in row[1:]:
        den *= x.denominator
        y = y*x.numerator+c*den
    return y


def variations(chain,x):
    signs = [v<0 for v in (evaluate(row,x) for row in chain) if v]
    return sum(a!=b for a,b in zip(signs,signs[1:]))


def roots(p,axes):
    chain = list(sequence(p))
    bound = 2+max(abs(Fraction(c,p[-1])) for c in p[:-1])
    right = Fraction(1<<math.ceil(bound).bit_length())
    left = -right
    cells = [(left,variations(chain,left),right,variations(chain,right))]
    while cells:
        lo,a,hi,b = cells.pop()
        if a == b:
            continue
        if a-b == 1:
            # Work in exact rationals up to conversion of each output.
            # Include non-dyadic t with m*t+c exactly zero or exactly
            # halfway between two binary64 numbers.
            exact = hi if evaluate(chain[0],hi) == 0 else None
            rounded = True
            for m,c in axes:
                l,h = sorted((float(m*lo+c),float(m*hi+c)))
                if l == h or exact is not None:
                    continue
                rounded = False
                if l <= 0 <= h:
                    cut = Fraction(-c,m)
                elif math.nextafter(l,h) == h:
                    cut = ((Fraction(l)+Fraction(h))/2-c)/m
                else:
                    continue
                if lo < cut <= hi and evaluate(chain[0],cut) == 0:
                    exact = cut
            if rounded or exact is not None:
                t = exact if exact is not None else hi
                yield [float(m*t+c) for m,c in axes]
                continue
        mid = (lo+hi)/2
        v = variations(chain,mid)
        assert a>=v>=b and mid.denominator.bit_length() < 1600
        cells.extend(((mid,v,hi,b),(lo,a,mid,v)))


def multiply(a,b):
    result = [0]*(len(a)+len(b)-1)
    for i,v in enumerate(a):
        for j,w in enumerate(b):
            result[i+j] += v*w
    return result


def term(c,i):
    if i == 0:
        return str(c)
    suffix = "?x"+(f"^{i}" if i != 1 else "")
    return str(c)+suffix


def cases(large):
    rng = random.Random(2156509)
    a = 2**53
    # Low coefficient first. Include repeated, clustered, sparse and
    # ill-conditioned roots, and translated outputs at a rounding tie.
    special = [
        [-1,9,-27,27],[-8,0,12,0,-6,0,1],[-6,11,-6,1],
        [0,-1,0,1],[2,-3,0,1],[1,0,0,0,1],[-1]+[0]*7+[10**38],
        [-10**38]+[0]*6+[1],[-1,0,0,1<<126],[1,0,0,-1<<126],
        [0,a*(a+1),-2*a-1,1],[-a-1,-1,-a-1,1],
        multiply([-a-1,1],[1,0,1]),multiply([-1,3],[1,0,1]),
    ]
    for index in range(len(special)+(1024 if large else 48)):
        axes = [(1,0)]
        complex_ = False
        if index<len(special):
            p = special[index]
            if index == 10:
                axes += [(1,-a),(-2,2*a)]
            if index == 12:
                axes += [(1,-a)]
            if index in (0,13):
                axes += [(3,-1)]
            complex_ = index in (1,2,3,4)
        else:
            degree = rng.randrange(3,9)
            scale = (8,1000,10**8)[index%3]
            p = [rng.randint(-scale,scale) for _ in range(degree+1)]
            p[-1] = p[-1] or 1
            if index%8 == 1:
                p = [1]
                for i in range(degree):
                    p = multiply(p,[rng.randrange(-7,8),rng.randrange(1,5)])
                complex_ = True
            if index%4 == 2:
                for j in range(1,degree):
                    if rng.randrange(3):
                        p[j] = 0
            if index%3 != 0:
                for _ in range(rng.randrange(1,3 if complex_ else 6)):
                    axes.append((rng.randrange(-6,7),rng.randrange(-10,11)))
        names = "xyzuvw"[:len(axes)]
        rows = [f"?{var}=({m})?x+({b})" for var,(m,b) in zip(names[1:],axes[1:])]
        terms = [term(c,i) for i,c in enumerate(p) if c]
        if index>=len(special):
            rng.shuffle(terms)
            # Introduce real cross terms without changing the
            # univariate polynomial restricted to the line.
            if rows and index%5 == 0:
                m,b = axes[1]
                terms.append(f"?x^2?y-({m})?x^3-({b})?x^2")
        rows.append("+".join(terms).replace("+-","-")+"=0")
        if index>=len(special):
            rng.shuffle(rows)
        expr = ("{"+";".join(rows)+";}" if len(rows)>1 else rows[0])
        result = list(roots(p,axes))
        parts = list(names)
        if complex_:
            expr = "complex "+expr
            result = [[v for value in row for v in (value,0)] for row in result]
            parts = [f"{name}.{part}" for name in parts for part in ("re","im")]
        assert len(result)==len(set(map(tuple,result))), expr
        yield "",expr,parts,result


def conjugates(large):
    # Prescribed rational real roots (with repetitions) and one
    # conjugate pair. Each output is evaluated before binary64 rounding.
    rng = random.Random(312378)
    for i in range(384 if large else 16):
        a,b,k = rng.randrange(1,6),rng.randrange(-9,10),rng.randrange(1,32)
        p = [b*b+k,-2*a*b,a*a]
        real = set()
        for _ in range(1+i%6):
            n,d = rng.randrange(-6,7),rng.randrange(1,6)
            p = multiply(p,[-n,d])
            real.add(Fraction(n,d))
        axes = [(1,0)]+[(rng.randrange(-4,5),rng.randrange(-5,6)) for _ in range(i%3)]
        names = "xyz"[:len(axes)]
        rows = [f"?{var}=({m})?x+({c})" for var,(m,c) in zip(names[1:],axes[1:])]
        rows.append("+".join(term(c,j) for j,c in enumerate(p) if c).replace("+-","-")+"=0")
        rng.shuffle(rows)
        expr = "complex "+("{"+";".join(rows)+";}" if len(rows)>1 else rows[0])
        actual = [[v for m,c in axes for v in (m*t+c,0)] for t in real]
        with localcontext() as ctx:
            ctx.prec = 180
            for sign in (-1,1):
                actual.append([v for m,c in axes for v in
                               (m*Fraction(b,a)+c,sign*m*Decimal(k).sqrt()/a)])
        yield "",expr,[f"{name}.{part}" for name in names for part in ("re","im")],actual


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
    compiler = ROOT/("bin/jalc"+suffix)
    seed = ((ROOT/("bin/j0-self"+suffix),(ROOT/"bin/jalc.j0").read_bytes()+b"\0")
            if args.seed else None)
    data = list(cases(args.large))+list(conjugates(args.large))
    with tempfile.TemporaryDirectory(prefix="jal-isolation-") as d:
        for mode in (tag,b"R"+tag):
            for i in range(0,len(data),12):
                check(compiler,prefix+mode,seed,Path(d)/("app"+suffix),data[i:i+12])
            print("ok",mode.decode(),len(data),"Sturm and conjugate cases",
                  sum(len(r) for _,_,_,r in data),"distinct solutions",
                  sum(len(p)*len(r) for _,_,p,r in data),"components",flush=True)


if __name__ == "__main__":
    main()
