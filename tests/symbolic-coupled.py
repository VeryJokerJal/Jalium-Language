"""Check coupled real powers, solution sets, statuses and J0 reproducibility."""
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
import subprocess as sp
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[1]
DEGREES = ((2,2),(2,3),(3,1),(1,4),(3,3),(5,6),(7,9),(16,32),
           (33,63),(255,1024),(1024,2049),(4095,4096))


def source(triangular):
    parts = ["buffer data[16];", "show(x:f64)={print bits(x);print bits(x,1);0;}"]
    dispatch = []
    for i,(m,n) in enumerate(DEGREES):
        x,y = f"?x^{m}",f"?y^{n}"
        if triangular:
            forms = (f"{x}=a;{x}+{y}=b;",f"{x}+{y}=b;{y}=a;",
                     f"{x}=a;{x}-{y}=b;",f"{y}=a;{y}-{x}=-b;")
        else:
            forms = (f"{x}=a;{y}=b;",f"{x}+{y}=a;{x}-{y}=b;",
                     f"{y}-{x}=-b;a={y}+{x};",f"0-{y}=-b;a={x};")
        for j,expr in enumerate(forms):
            k = 4*i+j
            parts.append(f"roots{k}(a:f64,b:f64)? noalloc = {{count:=0;each {{{expr}}} "
                         "{do show(x);do show(y);count->count+1;} count;}")
            parts.append(f"one{k}(a:f64,b:f64)? noalloc = {{solve {{{expr}}}"
                         "do show(x);do show(y);1;}")
            dispatch.append(f"tag=={k}=>{{print roots{k}(a,b) catch e=>e;"
                            f"print one{k}(a,b) catch e=>e;next idx+1;}}")
    parts.append("main [idx=0]={tag=read;tag==256=>0;read into data[0..16]!=16=>65;"
                 "a=f64.fromBits(data[0:le32],data[4:le32]);"
                 "b=f64.fromBits(data[8:le32],data[12:le32]);"
                 "print idx;"+"".join(dispatch)+"66;}")
    return "\n".join(parts).encode()


def bits(x):
    return struct.unpack("<Q",struct.pack("<d",x))[0] if x else 0


def value(b):
    return struct.unpack("<d",struct.pack("<Q",b))[0]


def inputs(large):
    rng = random.Random(261208)
    h = sys.float_info.max
    t = sys.float_info.min
    u = value(1)
    grid = [0.,-0.,1.,-1.,-8.,16.,u,-u,3*u,t,-t,t/2,h,-h,h/2,math.inf,-math.inf,math.nan]
    for k in range(4*len(DEGREES)):
        for a,b in itertools.product(grid,repeat=2):
            yield k,a,b
        for _ in range(1536 if large else 64):
            a,b = (value(rng.getrandbits(64)) for _ in range(2))
            yield k,a,b
        for _ in range(384 if large else 8):
            a = rng.uniform(0.5,1.)
            b = value(bits(a)+rng.randrange(-16,17))
            yield k,a,b


@lru_cache(maxsize=2048)
def roots(a,n):
    if not a:
        return [0.]
    if n==1:
        return [a]
    if a<0 and n%2==0:
        return []
    with localcontext() as ctx:
        ctx.prec = 80
        x = float((Decimal(abs(a)).ln()/n).exp())
    return [-x,x] if n%2==0 else [math.copysign(x,a)]


def expected(triangular,tag,a,b):
    if not math.isfinite(a) or not math.isfinite(b):
        return 65,[]
    if triangular:
        s,d = Fraction(a),Fraction(b)
        try:
            x,y = ((s,d-s),(d-s,s),(s,s-d),(s+d,s))[tag%4]
            a,b = float(x),float(y)
        except OverflowError:
            return 75,[]
    elif tag%4 in (1,2):
        # One rounding after the sum and difference in rational arithmetic.
        s,d = Fraction(a),Fraction(b)
        a,b = float((s+d)/2),float((s-d)/2)
        if (not a and s!=-d) or (not b and s!=d):
            return 75,[]
    m,n = DEGREES[tag//4]
    result = list(itertools.product(roots(a,m),roots(b,n)))
    return len(result),result


def check(lines,rows,triangular):
    out = iter(map(int,lines.split()))
    peak = 0
    size = 0
    for idx,row in enumerate(rows):
        assert next(out)==idx,row
        status,answers = expected(triangular,*row)
        size += len(answers)
        single = status if status>4 or status==1 else 80 if status==0 else 81
        for code,want in [(status,answers),(single,answers if single==1 else [])]:
            actual = []
            for _ in want:
                x = value(next(out)|next(out)<<32)
                y = value(next(out)|next(out)<<32)
                actual.append((x,y))
            result = next(out)
            assert result==code,(idx,row,code,result)
            for got,ref in zip(sorted(actual),sorted(want)):
                gap = max(abs(bits(x)-bits(y)) for x,y in zip(got,ref))
                assert gap<=1,(idx,row,got,ref,gap)
                peak = max(peak,gap)
    assert next(out,None) is None
    return size,peak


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
    rows = list(inputs(args.large))
    data = b"".join(struct.pack("<Bdd",*row) for row in rows)
    with tempfile.TemporaryDirectory(prefix="jal-coupled-") as d:
        for triangular in (True,False):
            baseline = None
            for mode in (tag,b"R"+tag):
                packet = prefix+mode+source(triangular)
                binary = sp.run([ROOT/("bin/jalc"+suffix)],input=packet,stdout=sp.PIPE)
                assert binary.returncode==0,binary.stdout[:200]
                if args.seed:
                    seed = (ROOT/"bin/jalc.j0").read_bytes()+b"\0"
                    assert sp.check_output([ROOT/("bin/j0-self"+suffix)],input=seed+packet)==binary.stdout
                path = Path(d)/("app"+suffix)
                path.write_bytes(binary.stdout)
                path.chmod(0o700)
                lines = sp.check_output([path],input=data)
                path.unlink()
                if baseline is None:
                    size,peak = check(lines,rows,triangular)
                    baseline = lines
                else:
                    assert baseline==lines,"release output differs"
                print("ok",mode.decode(),"triangular" if triangular else "direct/mixed",len(rows),"coupled powers,",size,
                      "real tuples, at most",peak,"ULP per coordinate",flush=True)


if __name__=="__main__":
    main()
