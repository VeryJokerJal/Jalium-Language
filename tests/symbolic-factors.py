"""Check zero products, affine sections and coupled polynomial systems against independent roots."""
import argparse
from fractions import Fraction
from itertools import product
from decimal import Decimal, getcontext
import math
from pathlib import Path
import os
import platform
import random
import struct
import subprocess as sp
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def products(large):
    rng = random.Random(219671)
    for degree in ([9,31,64,257,1024,4096] if large else [9,31,257]):
        terms = [f"(?x-{i})" for i in range(1,degree+1)]
        yield "", "".join(terms)+"=0", list(range(1,degree+1))
        yield "", "0="+"(?x-1)"*degree, [1]
    for i in range(2048 if large else 128):
        degree = 3+rng.randrange(14)
        roots = []
        factors = []
        declarations = []
        for j in range(degree):
            if i%4==0:
                x = rng.randrange(-12,13)
                declarations.append(f"v{j}={x}.0;")
                factor = f"(?x-v{j})"
                root = x
            else:
                if j and not rng.randrange(4):
                    root = rng.choice(roots)
                else:
                    n = rng.choice([8,30,48,63,95,120])
                    root = Fraction(rng.randrange(-(1<<n), 1<<n),rng.randrange(1,1<<rng.randrange(2,95)))
                a = root.denominator
                b = root.numerator
                factor = rng.choice([f"({a}?x-({b}))",f"(({b})-{a}?x)",
                                     f"(?x-({b})/{a})",f"(({b})/{a}-?x)"])
            if not rng.randrange(4):
                factor += "^"+str(rng.randrange(2,20))
            if j and rng.randrange(2):
                factor = "*"+factor
            factors.append(factor)
            if root not in roots:
                roots.append(root)
        side = "".join(factors)
        yield "".join(declarations), ("0="+side if i&1 else side+"=0"), roots


def curves(large):
    # Parameterize X_j = m_j*t + d_j. Add multiples of any affine
    # equations to the quadratic and then permute the rows so the
    # compiler's pivot order need not match our chosen parameter.
    rng = random.Random(578913)
    for i in range(2048 if large else 128):
        n = 2+rng.randrange(11)
        slopes = [Fraction(1)]
        offsets = [Fraction(0)]
        rows = []
        for j in range(1,n):
            z = rng.randrange(1,10)
            u = rng.randrange(-8,9)
            v = rng.randrange(-12,13)
            slopes.append(Fraction(u,z))
            offsets.append(Fraction(v,z))
            k = rng.randrange(j)
            # Eliminate t from two line coordinates without rounding.
            l = slopes[k] or 1
            if not slopes[k]:
                k = 0
            a, b = slopes[j]/l, offsets[j]-offsets[k]*slopes[j]/l
            rows.append(f"?x{j}-({a})?x{k}-({b})")
        x = rng.choice([rng.randrange(-64,65),rng.randrange(10**8,10**9),0])
        q = rng.choice([1,2,3,9,13,17])
        r = rng.choice([0,-1,1,2,3,4,5,9,11,-5,-9,-25])
        show = rng.randrange(2)
        center = Fraction(x,q)
        curve = f"({q}?x0-({x}))^2-({r})"
        for _ in range(rng.randrange(1,4)):
            curve += f"+({rng.choice(rows)})*?x{rng.randrange(n)}"
        rows.append(curve)
        rng.shuffle(rows)
        expr = ("complex " if show else "")+"{"+";".join(f"{s}=0" for s in rows)+";}"
        parts = [f"x{j}"+part for j in range(n) for part in ([".re",".im"] if show else [""])]
        solutions = []
        if r>=0 or show:
            for sign in ([1] if r==0 else [-1,1]):
                step = Decimal(abs(r)).sqrt() * sign / q
                coords = []
                for m,d in zip(slopes,offsets):
                    # Use exact fractions for rational roots and for
                    # the cancellation of the center in every coordinate.
                    p = m*center+d
                    val = dec(p)
                    delta = dec(m)*step
                    if math.isqrt(abs(r))**2==abs(r):
                        delta = m*Fraction(sign*math.isqrt(abs(r)),q)
                        val = p
                    coords.append(val if r<0 else val+delta)
                    if show:
                        coords.append(delta if r<0 else 0)
                solutions.append(coords)
        yield "",expr,parts,solutions


def invariants(large):
    # Solve instead for X^2 by eliminating Y, with much more precision
    # than binary64. For a conjugate pair use the two Cartesian parts.
    rng = random.Random(482963)

    def root(a):
        r = math.isqrt(a.numerator)
        t = math.isqrt(a.denominator)
        if r*r == a.numerator and t*t == a.denominator:
            return Fraction(r,t)
        return dec(a).sqrt()

    def answers(s,p,show):
        if not show and s<2*abs(p):
            return []
        if abs(s)>=2*abs(p):
            diff = root(s*s-4*p*p)
            if isinstance(diff,Fraction):
                x = root((abs(s)+diff)/2)
            else:
                x = ((dec(abs(s))+diff)/2).sqrt()
            y = 0 if p==0 else p/x if isinstance(x,Fraction) else dec(p)/x
            a,b,c,d = (x,0,y,0) if s>=0 else (0,x,0,-y)
        else:
            a = root((2*abs(p)+s)/4)
            b = root((2*abs(p)-s)/4)
            c,d = (a,-b) if p>=0 else (-a,b)
        rows = []
        for x,y,z,t in [[a,b,c,d],[c,d,a,b],[-a,-b,-c,-d],[-c,-d,-a,-b]]:
            row = [x,y,z,t] if show else [x,z]
            if row not in rows:
                rows.append(row)
        return rows

    big = (1<<127)-1
    edge = [(0,0),(0,1),(0,-1),(1,0),(-1,0),(2,1),(-2,-1),(4,2),
            (big,1),(1,big),(big,big),(big,Fraction(1,big)),
            (Fraction(1,big),Fraction(1,big-1)),(1,Fraction(1,big)),
            (2**110+1,2**55), (2*(2**54+1)**2, (2**54+1)**2)]
    for i in range((4096 if large else 256)+len(edge)):
        if i<len(edge):
            s,p = map(Fraction,edge[i])
        elif i%4==0:
            # Construct known rational components, including near a
            # square, and an occasional equal or opposite pair.
            n = rng.randrange(1,63)
            a = rng.randrange(-1<<n,1<<n)
            b = rng.choice([a,-a,a+1,1,rng.randrange(-1<<n,1<<n)])
            t = rng.randrange(1,1<<rng.randrange(1,63))
            s = Fraction(a*a+b*b,t*t)*rng.choice([1,-1])
            p = Fraction(a*b,t*t)
        elif i%4==1:
            s = Fraction(rng.randrange(-90,91),rng.randrange(1,14))
            p = Fraction(rng.randrange(-45,46),rng.randrange(1,14))
        else:
            def value():
                return Fraction(rng.getrandbits(rng.randrange(1,129)),1+rng.getrandbits(rng.randrange(1,128)))
            s = value()*rng.choice([-1,1])
            p = value()*rng.choice([-1,1])
        show = i<len(edge) or bool(rng.randrange(2))
        rows = answers(s,p,show)
        if len({tuple(map(bits,row)) for row in rows}) != len(rows):
            # The language reports status 75 for this case, exercised
            # separately by the architecture tests.
            continue
        if i>=len(edge) and i%4==1:
            a,b = rng.randrange(-20,21) or 1,rng.randrange(-20,21) or 1
            c,d = rng.randrange(-20,21),rng.randrange(-20,21)
            if a*d==b*c:
                d+=1
            equations = [f"({m})(?x^2+?y^2)+({n})?x?y=({m*s+n*p})" for m,n in ((a,b),(c,d))]
        else:
            equations = [f"?x^2+?y^2=({s})", f"?x?y=({p})"]
        rng.shuffle(equations)
        expr = ("complex " if show else "")+"{"+";".join(equations)+";}"
        parts = ["x.re","x.im","y.re","y.im"] if show else ["x","y"]
        yield "",expr,parts,rows


def separated(large):
    """Mix univariate equations with invertible matrices over the rationals.

    Construct roots first. A strictly diagonally dominant integer matrix
    stays invertible under row permutations and nonzero rational scaling.
    The oracle just takes a Cartesian product, including repeated factors
    only once. Never round coefficients via Python floats.
    """
    rng = random.Random(711248)
    for trial in range(1024 if large else 64):
        complex_mode = trial%3 != 1
        n = rng.randint(2,4)
        symbols = ["v"+str(i) for i in range(n)]
        columns = []
        answers = []
        for i,x in enumerate(symbols):
            degree = rng.randint(2,4)
            if trial%11==0 and i==0:
                degree = 5+trial%4
            if trial%5==2 and i>1:
                degree = 1
            factors = []
            roots = set()
            if degree>=2 and (trial+i)%5==0:
                real,imag = rng.randrange(-4,5),rng.randint(1,7)
                factors.append(f"((?{x}-({real}))^2+{imag**2})")
                degree -= 2
                if complex_mode:
                    roots.update([(real,imag),(real,-imag)])
            for _ in range(degree):
                a,b = rng.randint(1,5),rng.randint(-5,5)
                if (i+trial)%13==0:
                    a,b = 3,2
                factors.append(f"({a}?{x}-({b}))")
                roots.add((Fraction(b,a),0))
            columns.append("*".join(factors))
            answers.append(sorted(roots))
        equations = []
        for i in range(n):
            terms = []
            for j,col in enumerate(columns):
                a = 2*n if j==i else rng.randint(-2,2)
                if a:
                    terms.append(f"({a})*({col})")
            rng.shuffle(terms)
            expr = "+".join(terms)
            equations.append(f"({expr})/{rng.randint(1,7)}=0;")
        rng.shuffle(equations)
        group = ("complex " if complex_mode else "")+"{"+"".join(equations)+"}"
        names = [s+t for s in symbols for t in ((".re",".im") if complex_mode else ("",))]
        rows = [[v for pair in sol for v in pair[:1+complex_mode]] for sol in product(*answers)]
        yield "",group,names,rows

    # Every row contains every squared variable. The matrix is I + J.
    # Eight coordinates have two signs, the other four have repeated zero.
    for n in (8,12):
        names = ["a"+str(i) for i in range(n)]
        total = "+".join("?"+x+"^2" for x in names)
        rows = [f"{total}+?{x}^2={8+(i<8)};" for i,x in enumerate(names)]
        solutions = [list(s)+[0]*(n-8) for s in product((-1,1),repeat=8)]
        yield "","{"+"".join(rows)+"}",names,solutions
    for i in range(1,65):
        a = i*73+2
        b = i*379+1
        group = f"{{?x^2+?y^2={a+b};?x^2-?y^2={a-b};}}"
        roots = list(product(*[(Decimal(v).sqrt(),-Decimal(v).sqrt()) for v in (a,b)]))
        yield "",group,["x","y"],roots


def dec(x):
    return Decimal(x.numerator)/x.denominator


def bits(x):
    if x == 0:
        return 0
    return struct.unpack("<Q",struct.pack("<d",float(x)))[0]


def check(compiler, packet, seed, path, batch):
    definitions = []
    calls = []
    for i,(declarations,expr,parts,_) in enumerate(batch):
        show = "".join(f"print bits({p});print bits({p},1);" for p in parts)
        definitions.append(f"case{i}()={{ {declarations} each {expr} {{{show}}} 0;}}")
        calls.append(f"do case{i}();")
    data = packet+("\n".join(definitions)+"\nmain={"+"".join(calls)+"0;}").encode()
    result = sp.run([compiler],input=data,stdout=sp.PIPE)
    assert result.returncode==0, (result.stdout[:200],data[-124:])
    if seed:
        driver,header = seed
        other = sp.run([driver],input=header+data,stdout=sp.PIPE)
        assert other.returncode==0 and result.stdout==other.stdout, ("J0 mismatch",other.stdout[:100])
    path.write_bytes(result.stdout)
    path.chmod(0o700)
    output = sp.run([path],stdout=sp.PIPE)
    path.unlink()
    assert output.returncode==0,(output.returncode,output.stdout[-100:])
    raw = list(map(int,output.stdout.split()))
    assert len(raw)==sum(2*len(parts)*len(roots) for _,_,parts,roots in batch), (len(raw),batch[0][1])
    index = 0
    for _,expr,parts,roots in batch:
        values = []
        for _ in roots:
            row = []
            for _ in parts:
                word = raw[index] | raw[index+1]<<32
                index += 2
                row.append(0 if word==1<<63 else word)
            values.append(row)
        want = sorted([bits(x) for x in row] for row in roots)
        assert sorted(values)==want, (expr[:610],values[:4],want[:4])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--large",action="store_true")
    parser.add_argument("--seed",action="store_true")
    parser.add_argument("--only",choices=["products","curves","invariants","separated"])
    args = parser.parse_args()
    getcontext().prec = 320
    arm = platform.machine().lower() in ("arm64","aarch64")
    tag = {"Darwin":b"m" if arm else b"d","Windows":b"v" if arm else b"w",
           "Linux":b"a" if arm else b"l"}[platform.system()]
    std = (ROOT/"stdlib/Std.jalpkg").read_bytes()
    prefix = b"S%d\n"%len(std)+std
    suffix = ".exe" if os.name=="nt" else ""
    compiler = ROOT/("bin/jalc"+suffix)
    seed = ((ROOT/("bin/j0-self"+suffix),(ROOT/"bin/jalc.j0").read_bytes()+b"\0")
            if args.seed else None)
    with tempfile.TemporaryDirectory(prefix="jal-factors-") as d:
        for name in ["products","curves","invariants","separated"]:
            if args.only and args.only != name:
                continue
            cases = ([(s,e,["x"],[[x] for x in roots]) for s,e,roots in products(args.large)]
                     if name=="products" else list({"curves":curves,"invariants":invariants,"separated":separated}[name](args.large)))
            for mode in (tag,b"R"+tag):
                for i in range(0,len(cases),24):
                    check(compiler,prefix+mode,seed,Path(d)/("app"+suffix),cases[i:i+24])
                print("ok",mode.decode(),len(cases),name,
                      sum(len(roots) for _,_,_,roots in cases),"distinct solutions",
                      sum(len(p)*len(r) for _,_,p,r in cases),"components",flush=True)


if __name__ == "__main__":
    main()
