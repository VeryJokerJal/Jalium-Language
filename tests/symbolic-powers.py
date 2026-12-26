"""Test real binomials with dynamic binary64 coefficients and literal degrees."""
import argparse
from fractions import Fraction
from decimal import Decimal, localcontext
import itertools
import math
import os
from pathlib import Path
import platform
import random
import re
import struct
import sys
import subprocess as sp
import tempfile

ROOT = Path(__file__).resolve().parents[1]
DEGREES = (3,4,5,6,7,8,9,15,16,17,32,63,128,255,512,1023,1024,2049,4095,4096)


def source():
    parts = ["buffer data[16];",
             "show(x:f64)={print bits(x);print bits(x,1);0;}"]
    dispatch = []
    for i,n in enumerate(DEGREES):
        for j,term in enumerate(("a*?x","?x","-?x")):
            k = 3*i+j
            row = f"{term}^{n}=b"
            parts.append(f"roots{k}(a:f64,b:f64)? noalloc = {{count:=0;each {row} "
                         "{do show(x);count->count+1;} count;}")
            parts.append(f"one{k}(a:f64,b:f64)? noalloc = {{{row}; do show(x);1;}}")
            dispatch.append(f"tag=={k}=>{{print roots{k}(a,b) catch e=>e;"
                            f"print one{k}(a,b) catch e=>e;next idx+1;}}")
    parts.append("main [idx=0]={tag=read;tag==256=>0;read into data[0..16]!=16=>65;"
                 "a=f64.fromBits(data[0:le32],data[4:le32]);"
                 "b=f64.fromBits(data[8:le32],data[12:le32]);"
                 "print idx;"+"".join(dispatch)+"66;}")
    return "\n".join(parts).encode()


def bits(v):
    return struct.unpack("<Q",struct.pack("<d",v))[0]


def value(raw):
    return struct.unpack("<d",struct.pack("<Q",raw))[0]


def coefficients(grid,exponential):
    # Remainder of the Taylor polynomial modulo the product of
    # (x-grid[i]). This interpolates the original series through
    # degree 24 using only integers and rational operations.
    den = [Fraction(1)]
    for x in grid:
        den = [a-x*b for a,b in zip([0]+den,den+[0])]
    row = [Fraction(1,math.factorial(j+2) if exponential else 2*j+3)
           for j in range(25)]
    while len(row)>=len(den):
        scale = row[-1]
        for j,c in enumerate(den):
            row[j+len(row)-len(den)] -= c*scale
        assert row[-1]==0
        row.pop()
    return [bits(float(c)) for c in reversed(row)]


def verify_constants(large):
    path = ROOT/"compiler/self/41-powers.jal"
    data = path.read_text()
    for name,scale,nodes in [
        ("Log",2500,(1,8,22,40,60,78,92,99)),
        ("Exp",1000,(-396,-364,-302,-216,-113,0,113,216,302,364,396))
    ]:
        row = data.split(f"eqRealPower{name}Row(s) = {{")[1].split("}")[0]
        words = re.findall(r"eqRealPowerStep\([0s],(0x[0-9a-f]+),(0x[0-9a-f]+)\)",row)
        expected = coefficients([Fraction(x,scale) for x in nodes],name=="Exp")
        assert [int(lo,16) | int(hi,16)<<32 for lo,hi in words]==expected,name
    # Check the cubic interpolant at all prescribed points before
    # rounding its coefficients to the integers used by codegen.
    c = [1940364720,32668865317,46506916595,7133723604]
    for y in (Fraction(10,7),Fraction(4,3),Fraction(7,6)):
        x = y**3
        assert sum(a*x**i for i,a in enumerate(c))==y*sum(a*x**(3-i) for i,a in enumerate(c))
    assert all(str(round(v/16)) in data for v in c)
    for n in (range(3,4097) if large else DEGREES):
        bias = 1023*(n-1)+n//2
        shift = 13+n.bit_length()
        multiplier = ((1<<shift)+n-1)//n
        for exp in range(1,2048):
            q,r = divmod(exp+bias,n)
            if n==3:
                assert q==682+(((exp+1)*2731)>>13)
            elif n>2048:
                assert (q,r-n//2)==(1023,exp-1023)
            else:
                k = exp+bias%n
                assert 0<=k*multiplier<2**32
                assert q==bias//n+((k*multiplier)>>shift)


def inputs(large):
    rng = random.Random(47911)
    ends = [0.,-0.,1.,-1.,2.,-8.,math.inf,-math.inf,math.nan,
            value(1),value((1<<52)-1),value(1<<52),value(0x7fefffffffffffff),
            1e-308,1e308,math.nextafter(1.,0.),math.nextafter(1.,2.)]
    for i,n in enumerate(DEGREES):
        for a,b in itertools.product(ends,ends):
            yield i*3,a,b
        for tag in (3*i+1,3*i+2):
            for b in ends:
                yield tag,1.,b
        # Both signs and the boundaries of the Padé branch, with
        # magnitudes on either side of 1/2, 1 and 2.
        for v in (0.5,1.,2.):
            for b in (math.nextafter(v,0.),v,math.nextafter(v,math.inf)):
                yield 3*i+1,1.,b
                yield 3*i+1,1.,-b
                yield 3*i+2,1.,b
                yield 3*i+2,1.,-b
        for _ in range(1024 if large else 16):
            b = rng.uniform(.5,2.)
            yield 3*i+1,1.,b
            yield 3*i+2,1.,b
        for _ in range(1200 if large else 24):
            a,b = (value(rng.getrandbits(64)) for _ in range(2))
            yield 3*i,a,b
            yield 3*i+1,1.,b
            yield 3*i+2,1.,b


def expected(tag,a,b):
    if tag%3:
        a = 1. if tag%3==1 else -1.
    n = DEGREES[tag//3]
    if not (math.isfinite(a) and math.isfinite(b)):
        return 65,[]
    if a==0:
        return (81 if b==0 else 0),[]
    if b==0:
        return 1,[0.]
    negative = (a<0)!=(b<0)
    if negative and n%2==0:
        return 0,[]
    with localcontext() as ctx:
        ctx.prec = 70
        r = float((Decimal(abs(b))/Decimal(abs(a)))**(Decimal(1)/n))
    if n%2==0:
        return 2,[r,-r]
    return 1,[-r if negative else r]


def check(lines,rows):
    output = iter(map(int,lines.split()))
    worst = {}
    for idx,row in enumerate(rows):
        assert next(output)==idx
        status,roots = expected(*row)
        unique = (80 if status==0 else 81 if status==2 else status)
        for code,values in ((status,roots),(unique,roots if unique==1 else [])):
            for want in values:
                got = next(output) | next(output)<<32
                distance = abs(got-bits(want))
                degree = DEGREES[row[0]//3]
                group = "scaled"
                if row[0]%3:
                    if degree&(degree-1)==0:
                        group = "square roots"
                    elif abs(row[2])>=sys.float_info.min:
                        group = "cube" if degree==3 else "log and exp"
                if group not in worst or distance>worst[group][0]:
                    worst[group] = (distance,row,value(got),want)
            actual = next(output)
            assert code==actual,(idx,row,code,actual)
    assert next(output,None) is None
    return worst


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--large",action="store_true")
    parser.add_argument("--seed",action="store_true")
    args = parser.parse_args()
    verify_constants(args.large)
    arm = platform.machine().lower() in ("arm64","aarch64")
    tag = {"Darwin":b"m" if arm else b"d","Windows":b"v" if arm else b"w",
           "Linux":b"a" if arm else b"l"}[platform.system()]
    std = (ROOT/"stdlib/Std.jalpkg").read_bytes()
    prefix = b"S%d\n"%len(std)+std
    suffix = ".exe" if os.name=="nt" else ""
    compiler = ROOT/("bin/jalc"+suffix)
    rows = list(inputs(args.large))
    data = b"".join(struct.pack("<Bdd",*r) for r in rows)
    with tempfile.TemporaryDirectory(prefix="jal-powers-") as d:
        previous = None
        for mode in (tag,b"R"+tag):
            packet = prefix+mode+source()
            result = sp.run([compiler],input=packet,stdout=sp.PIPE)
            assert result.returncode==0, result.stdout[:200]
            if args.seed:
                seed = (ROOT/"bin/jalc.j0").read_bytes()+b"\0"
                other = sp.check_output([ROOT/("bin/j0-self"+suffix)],input=seed+packet)
                assert result.stdout==other,"J0 mismatch"
            path = Path(d)/("app"+suffix)
            path.write_bytes(result.stdout)
            path.chmod(0o700)
            lines = sp.check_output([path],input=data)
            path.unlink()
            if previous is None:
                worst = check(lines,rows)
                for name,(distance,row,got,want) in worst.items():
                    assert distance<=1,(name,row,got,want,distance)
                    print(name,"maximum error",distance,"ulp",flush=True)
            else:
                assert previous==lines,"release changed the output"
            previous = lines
            print("ok",mode.decode(),2*len(rows),"real binomial statements",flush=True)


if __name__=="__main__":
    main()
