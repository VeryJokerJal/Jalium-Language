"""Real sparse powers, multiplicities and conjugate branches with runtime coefficients.

Use exact rational arithmetic for the discriminant and a high precision
decimal radical for independent reference values. No Python at runtime.
"""
import argparse
import cmath
import collections
from decimal import Decimal, localcontext
from fractions import Fraction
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
ORDERS = (2,3,4,5,7,8,13,16,31,32,33,63,128,257,511,1023,1024,2047,2048)
MIN = math.ulp(0.)
MAX = sys.float_info.max
HEAD = """buffer data[24];
show(x:f64) = {print bits(x);print bits(x,1);0;}
"""
MAIN = """main [idx=0] = {
    tag=read;
    tag==256=>0;
    read into data[0..24]!=24=>65;
    a=f64.fromBits(data[0:le32],data[4:le32]);
    b=f64.fromBits(data[8:le32],data[12:le32]);
    c=f64.fromBits(data[16:le32],data[20:le32]);
    print idx;
"""


def source(forms):
    parts = [HEAD]
    dispatch = []
    for i,(n,shift,style) in enumerate(forms):
        lead = "a" if style==0 else ""
        terms = ([f"{lead}?x^{2*n+shift}"] if style!=1 else [])+[f"b?x^{n+shift}","c" if not shift else f"c?x^{shift}"]
        row = ("+".join(terms[::-1]) if i%2 else "+".join(terms))+"=0"
        parts.append(f"roots{i}(a:f64,b:f64,c:f64)? noalloc = {{count:=0;each {row} "
                     "{do show(x);count->count+1;} count;}")
        parts.append(f"one{i}(a:f64,b:f64,c:f64)? noalloc = {{{row};do show(x);1;}}")
        dispatch.append(f"tag=={i}=>{{print roots{i}(a,b,c) catch e=>e;"
                        f"print one{i}(a,b,c) catch e=>e;next idx+1;}}")
    return "\n".join(parts+[MAIN]+dispatch+["65;}"]).encode()


def coefficients(large):
    for row in itertools.product((0.,1.,-1.,2.,-2.),repeat=3):
        yield row
    for x in (MAX,MIN,math.nextafter(sys.float_info.min,0),2.**-500,1.):
        for y in (MIN,1.,MAX):
            for a,b,c in ((x,1.,y),(x,MAX,y),(x,MIN,y),(x,0.,y),(x,y,x)):
                for sb,sc in ((-1,-1),(1,1),(-1,1),(1,-1)):
                    yield a,b*sb,c*sc
    for z in (0.,1.,MIN,-1.,float("inf"),float("-inf"),float("nan")):
        yield z,2.,1.
        yield 1.,z,1.
        yield 1.,2.,z
    rng = random.Random(36059)
    def draw():
        v = math.ldexp(rng.uniform(1.,2.),rng.randint(-1074,1023))
        return rng.choice([v,-v])
    for _ in range(1400 if large else 60):
        yield draw(),draw(),draw()
    for _ in range(500 if large else 24):
        e,f = (rng.randint(-500,500) for j in range(2))
        a = math.ldexp(rng.uniform(1.,2.),2*e)
        c = math.ldexp(rng.uniform(1.,2.),2*f)
        b = -2*math.ldexp(math.sqrt(math.ldexp(a,-2*e)*math.ldexp(c,-2*f)),e+f)
        for x in (b,math.nextafter(b,0.),math.nextafter(b,-math.inf)):
            yield a,x,c


def bits(x):
    return struct.unpack("<Q",struct.pack("<d",x))[0]


def number(a):
    return Decimal(a.numerator)/Decimal(a.denominator)


def levels(a,b,c):
    # Handle the degenerate quadratic and the zero level separately.
    if not a:
        return [] if not b or not c else [number(-Fraction(c)/Fraction(b))]
    if not c:
        return [] if not b else [number(-Fraction(b)/Fraction(a))]
    x,y,z = map(Fraction,(a,b,c))
    d = y*y-4*x*z
    if d<0:
        return []
    if not d:
        return [number(-y/(2*x))]
    r = number(d).sqrt()
    q = -(number(y)+(r if y>=0 else -r))/2
    return [q/number(x),number(z)/q]


def expected(form,row):
    n,j,style = form
    a,b,c = row
    if style:
        a = 0. if style==1 else 1.
    if not all(map(math.isfinite,(a,b,c))):
        return 65,[]
    if not (a or b or c):
        return 81,[]
    roots = [0.] if not c or j else []
    for t in levels(a,b,c):
        if t<0 and n%2==0:
            continue
        r = float(abs(t)**(Decimal(1)/n))
        if not math.isfinite(r) or not r:
            return 75,[]
        roots.append(-r if t<0 else r)
        if n%2==0:
            roots.append(-r)
    if len(set(roots))!=len(roots):
        return 75,[]
    return len(roots),sorted(roots)


def check(lines,forms,rows):
    output = iter(map(int,lines.split()))
    worst = (0,)
    counts = collections.Counter()
    for idx,(tag,a,b,c) in enumerate(rows):
        assert next(output)==idx
        form = forms[tag]
        code,roots = expected(form,(a,b,c))
        counts[code]+=1
        unique = 80 if not code else 81 if 2<=code<=5 else code
        for status,values in ((code,roots),(unique,roots if unique==1 else [])):
            raw = [next(output) | next(output)<<32 for _ in values]
            nums = sorted(struct.unpack("<d",struct.pack("<Q",v))[0] for v in raw)
            actual = next(output)
            assert status==actual,(idx,form,(a,b,c),status,actual,nums,values)
            for got,want in zip(nums,values):
                distance = abs(bits(got)-bits(want))
                if distance>worst[0]:
                    worst = (distance,form,(a,b,c),got,want)
    assert next(output,None) is None
    assert worst[0]<=3,worst
    print("real maximum error",worst[0],"ULP",dict(counts),flush=True)


def compile_run(program,rows,args,label):
    arm = platform.machine().lower() in ("arm64","aarch64")
    tag = {"Darwin":b"m" if arm else b"d","Windows":b"v" if arm else b"w",
           "Linux":b"a" if arm else b"l"}[platform.system()]
    std = (ROOT/"stdlib/Std.jalpkg").read_bytes()
    prefix = b"S%d\n"%len(std)+std
    suffix = ".exe" if os.name=="nt" else ""
    compiler = ROOT/("bin/jalc"+suffix)
    data = b"".join(struct.pack("<Bddd",*r) for r in rows)
    with tempfile.TemporaryDirectory(prefix="jal-trinomials-") as d:
        previous = None
        for mode in (tag,b"R"+tag):
            packet = prefix+mode+program
            result = sp.run([compiler],input=packet,stdout=sp.PIPE)
            assert result.returncode==0,result.stdout[:260]
            if args.seed:
                seed = (ROOT/"bin/jalc.j0").read_bytes()+b"\0"
                other = sp.check_output([ROOT/("bin/j0-self"+suffix)],input=seed+packet)
                assert result.stdout==other,"J0 mismatch"
            path = Path(d)/("app"+suffix)
            path.write_bytes(result.stdout)
            path.chmod(0o700)
            lines = sp.check_output([path],input=data)
            path.unlink()
            if previous is not None:
                assert previous==lines,"release changed the output"
            previous = lines
            print("ok",mode.decode(),len(rows),label,flush=True)
        return previous


def complex_source(forms):
    parts = ["use Std.Polynomial as P;","""buffer terms[4097]:f64;
buffer re[4097]:f64;
buffer im[4097]:f64;""",HEAD,"""full(a:f64,b:f64,c:f64,m,j)? noalloc = {
    n=2*m+j;
    each i<n+1 {terms[i]->0.0;}
    terms[n]->a; terms[m+j]->b; terms[j]->c;
    re[n]->19.0; im[n]->23.0;
    k=P.roots(edit re[0..n],edit im[0..n],terms[0..n+1])?;
    k!=n or re[n]!=19.0 or im[n]!=23.0=>fail 99;
    each i<k {do show(re[i]);do show(im[i]);}
    k;
}"""]
    dispatch = []
    for i,(m,j) in enumerate(forms):
        f = f"a?x^{2*m+j}+b?x^{m+j}+"+("c" if not j else f"c?x^{j}")
        parts.append(f"roots{i}(a:f64,b:f64,c:f64)? noalloc = {{n:=0;each complex {f}=0 "
                     "{do show(x.re);do show(x.im);n->n+1;} n;}")
        dispatch.append(f"tag=={i}=>{{print full(a,b,c,{m},{j}) catch e=>e;"
                        f"print roots{i}(a,b,c) catch e=>e;next idx+1;}}")
    return "\n".join(parts+[MAIN]+dispatch+["65;}"]).encode()


def polar(a,b,c,m):
    x,y,z = map(Fraction,(a,b,c))
    d = y*y-4*x*z
    if d>=0:
        return [(float(abs(v)**(Decimal(1)/m)),math.pi if v<0 else 0.) for v in levels(a,b,c)]
    ratio = float(number(z/x)**(Decimal(1)/(2*m)))
    # atan2 with scaled components also covers extreme exponents.
    u = number(-y/(2*x))
    v = number(-d/(4*x*x)).sqrt()
    mag = max(abs(u),v)
    theta = math.atan2(float(v/mag),float(u/mag))
    return [(ratio,theta),(ratio,-theta)]


def check_complex(lines,forms,rows):
    it = iter(map(int,lines.split()))
    def read():
        return struct.unpack("<d",struct.pack("<II",next(it),next(it)))[0]
    count = 0
    worst = 0.
    for idx,(tag,a,b,c) in enumerate(rows):
        assert next(it)==idx
        m,j = forms[tag]
        coords = polar(a,b,c,m)
        for symbolic in (False,True):
            # A double level and x^j each contribute a single distinct
            # orbit in the symbolic loop. P.roots keeps multiplicity.
            zeros = min(1,j) if symbolic else j
            want = coords if symbolic or len(coords)==2 else coords*2
            n = zeros+m*len(want)
            points = [complex(read(),read()) for _ in range(n)]
            assert next(it)==n,(tag,a,b,c,n)
            table = collections.Counter(points)
            assert table[0]==zeros,(tag,a,b,c,table[0],zeros)
            assert all(table[v]==table[v.conjugate()] for v in points)
            assert not symbolic or len(table)==n
            used = set()
            for z in points:
                if z==0:
                    continue
                choices = []
                for h,(r,theta) in enumerate(want):
                    phase = (m*cmath.phase(z)-theta)/math.tau
                    k = round(phase)%m
                    expected = cmath.rect(1.,(theta+k*math.tau)/m)
                    if (h,k) not in used:
                        choices.append((abs(z/r-expected),h,k))
                assert choices,(tag,a,b,c,z)
                err,h,k = min(choices)
                assert err<8e-15,(tag,m,a,b,c,z,want,err)
                worst = max(worst,err)
                used.add((h,k))
            assert len(used)==m*len(want)
            count += n
    assert next(it,None) is None
    print("ok",count,"real and complex coordinates, max relative error",worst,flush=True)


def complex_rows(large):
    forms = [(m,0) for m in (2,3,4,5,7,8,10,11,15,16,17,31,32,127,256,1023,2047,2048)]
    forms += [(m,j) for m,j in ((2,13),(3,4),(17,3),(341,13))]
    grid = [(1.,-5.,4.),(1.,4.,4.),(1.,-2.,1.),(-1.,-2.,5.),
            (1.,-1.,1.),(1.,1.,2.),(-1.,-5.,-10.),(-5.,9.,-10.),
            (MIN,MIN,MAX),(MAX,-1.,MAX),(MIN,1.,MAX),(MAX,1.,MIN),
            (1.,math.nextafter(2.,0.),1.),(1.,math.nextafter(-2.,0.),1.)]
    rows = []
    for i,(m,j) in enumerate(forms):
        for a,b,c in grid if large or m<=32 else grid[:5]:
            if m==2 and any(v==MIN for v in (a,b,c)):
                continue
            rows.append((i,a,b,c))
    return forms,rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--large",action="store_true")
    parser.add_argument("--seed",action="store_true")
    args = parser.parse_args()
    forms = ([(n,0,style) for n in ORDERS for style in (0,2)]
             +[(n,1+n%8,style) for n in (2,3,9,256,2043) for style in (0,2)]
             +[(n,4096-n,1) for n in (2,3,7,32,511,4095)])
    grid = list(coefficients(args.large))
    rows = [(i,*row) for i in range(len(forms)) for row in grid]
    lines = compile_run(source(forms),rows,args,"real equations in both forms")
    with localcontext() as ctx:
        ctx.prec = 94
        check(lines,forms,rows)
        shapes,batch = complex_rows(args.large)
        out = compile_run(complex_source(shapes),batch,args,"complex forms and full multisets")
        check_complex(out,shapes,batch)


if __name__=="__main__":
    main()
