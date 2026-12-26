"""Cross-check fast symbolic statements against the general solver.

Only the tests need Python. The application consumes little-endian binary64
values and returns raw words or the propagating error status.
"""
import argparse
from decimal import Decimal, localcontext
from fractions import Fraction
import hashlib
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
APP = b"""buffer input[16];
emitNum(x:f64) = { print bits(x);print bits(x,1);0; }
line(a:f64,b:f64)? noalloc = {
    solve { ?x+?y=a; ?x-?y=b; }
    do emitNum(x); do emitNum(y); 0;
}
poly(a:f64,b:f64)? noalloc = {
    n := 0;
    each ?x^2+a*?x+b=0 {do emitNum(x);n->n+1;}
    n;
}
pairs(a:f64,b:f64)? noalloc = {
    n := 0;
    each { ?x+?y=a; ?x?y=b; } {do emitNum(x);do emitNum(y);n->n+1;}
    n;
}
main [i=0] = {
    m=read into input[0..16];
    m==0=>0;
    m!=16=>65;
    a=f64.fromBits(input[0:le32],input[4:le32]);
    b=f64.fromBits(input[8:le32],input[12:le32]);
    print i;
    print line(a,b) catch e=>e;
    print poly(a,b) catch e=>e;
    print pairs(a,b) catch e=>e;
    next i+1;
}
"""


CIRCLE = APP[:APP.index(b"line(")]+b"""
line(s:f64,t:f64)? noalloc = {
    solve { ?x-?y=s; ?y^2+?x^2=t; }
    do emitNum(x); do emitNum(y); 0;
}
poly(s:f64,t:f64)? noalloc = {
    n:=0;
    each { ?x+?y=s; ?x^2+?y^2=t; } {do emitNum(x);do emitNum(y);n->n+1;}
    n;
}
pairs(s:f64,t:f64)? noalloc = {
    n:=0;
    each { t-?y^2=?x^2; ?y+s=?x; } {do emitNum(x);do emitNum(y);n->n+1;}
    n;
}
"""+APP[APP.index(b"main ["):]


def circle_cases(large):
    rng = random.Random(0xa915)
    for e in range(-537,512,1 if large else 29):
        # Float neighbours of a tangent and of an axis crossing.
        for s in (2.**e, math.ldexp(rng.uniform(1,2),e)):
            for t in (s*s, s*s*.5):
                for v in (math.nextafter(t, -math.inf), t, math.nextafter(t, math.inf)):
                    yield fl(s)+fl(v)
                    yield fl(-s)+fl(v)


def circle_points(s,t):
    if not math.isfinite(s) or not math.isfinite(t):
        return 65,[]
    # Classify with exact rational arithmetic even in the subnormal
    # range. Use a high-precision quotient for the small coordinate.
    a,b = Fraction(s), Fraction(t)
    d = 2*b-a*a
    if d < 0:
        return 0,[]
    if not d:
        return 1,[(s*.5,s*.5)]
    def number(q):
        return Decimal(q.numerator)/Decimal(q.denominator)
    with localcontext() as ctx:
        ctx.prec = 96
        w = number(d).sqrt()
        q = number(a)+(-w if s<0 else w)
        x,y = float(q/2),float(number(a*a-b)/q)
    return 2,[(x,y),(y,x)]


def check_circle(path,inputs):
    worst = 0
    for at in range(0,len(inputs),2048):
        chunk = inputs[at:at+2048]
        words = iter(map(int,subprocess.check_output([path],input=b"".join(chunk)).split()))
        def value():
            return struct.unpack("<d",struct.pack("<II",next(words),next(words)))[0]
        for i,item in enumerate(chunk):
            s,t = struct.unpack("<dd",item)
            count,points = circle_points(s,t)
            assert next(words)==i
            for use in ("unique","sum","difference"):
                code = count
                wanted = points if use=="sum" else [(x,-y) for x,y in points]
                if use=="unique":
                    code = {0:80,1:0,2:81}.get(count,count)
                    if code:
                        wanted = []
                rows = [(value(),value()) for _ in wanted]
                status = next(words)
                assert status==code,(use,s,t,status,code,rows,wanted)
                for row,reference in zip(sorted(rows),sorted(wanted)):
                    for x,y in zip(row,reference):
                        error = abs(x-y)/math.ulp(y)
                        assert error<=3,(use,s,t,x,y,error)
                        worst = max(worst,error)
        assert next(words,None) is None
    return worst


AXES = APP[:APP.index(b"line(")]+b"""
real(s:f64,p:f64)? noalloc = {
    n := 0;
    each { ?x^2+?y^2=s; ?x?y=p; } { do emitNum(x); do emitNum(y); n->n+1; }
    n;
}
pairs(s:f64,p:f64)? noalloc = {
    n := 0;
    each complex { p=?x?y; s=?x^2+?y^2; } {
        do emitNum(x.re); do emitNum(x.im); do emitNum(y.re); do emitNum(y.im);
        n->n+1;
    }
    n;
}
one(s:f64,p:f64)? noalloc = {
    solve { ?x^2+?y^2=s; ?x?y=p; }
    do emitNum(x); do emitNum(y); 0;
}
"""+APP[APP.index(b"main ["):].replace(b"line(",b"one(").replace(b"poly(",b"real(")


def coordinates(s,p,show):
    # Independent binary64 evaluation of the specified arithmetic, with
    # all subnormals retained. Generate the orbit with list operations.
    if not math.isfinite(s) or not math.isfinite(p):
        return 65,[]
    a,b = abs(s),abs(p)
    if not show and s<2*b:
        return 0,[]
    if a==b==0:
        return 1,[(0.,0.,0.,0.)]
    hi = a+2*b
    u = math.sqrt(hi)*.5 if math.isfinite(hi) else math.sqrt(a*.25+b*.5)
    if a>=2*b:
        x = u+math.sqrt(a-2*b)*.5
        y = x if a==2*b else b/x
        if y==0 and p:
            return 75,[]
        if p<0:
            y = 0.-y
        row = (x,0.,y,0.) if s>0 else (0.,x,0.,0.-y)
    else:
        v = math.sqrt(2*b-a)*.5 if math.isfinite(2*b) else math.sqrt(.5*b-a*.25)
        x,y = (u,v) if s>=0 else (v,u)
        row = (x,y,x,-y) if p>=0 else (x,y,-x,y)
    rows = [row]
    if a!=2*b:
        rows.append(row[2:]+row[:2])
    rows += [tuple(0.-x for x in values) for values in rows]
    return len(rows),rows


def check_axes(path,inputs):
    for at in range(0,len(inputs),2048):
        chunk = inputs[at:at+2048]
        words = iter(map(int,subprocess.check_output([path],input=b"".join(chunk)).split()))
        for i,item in enumerate(chunk):
            s,p = struct.unpack("<dd",item)
            assert next(words)==i
            for use in ("unique","real","complex"):
                code,rows = coordinates(s,p,use=="complex")
                if use=="unique" and code<5:
                    code = 80 if code==0 else (0 if code==1 else 81)
                    if code:
                        rows = []
                for row in rows:
                    for value in (row if use=="complex" else row[::2]):
                        got = struct.pack("<II",next(words),next(words))
                        assert got==fl(value),(use,item.hex(),s,p,value,got.hex(),fl(value).hex())
                status = next(words)
                assert status==code,(use,item.hex(),s,p,status,code)
        assert next(words,None) is None


def raw(n):
    return struct.pack("<Q",n)


def fl(x):
    return struct.pack("<d",x)


def cases(large):
    rng = random.Random(0x51be)
    ends = [0,1,2,3,(1<<52)-1,1<<52,0x0010000000000001,0x7ff0000000000000,
            0x7ff0000000000001,0x7ff800000000001a,0x7fefffffffffffff]
    ends.extend((e<<52)+k for e in (0x2c0,0x300,0x3ff,0x400,0x500,0x540) for k in (-1,0,1))
    values = [raw(x+s) for x in ends for s in (0,1<<63)]
    yield from itertools.product(values,repeat=2)
    for _ in range(15000 if large else 64):
        yield fl(rng.uniform(-100,100)),fl(rng.uniform(-100,100))
    for _ in range(24000 if large else 64):
        yield raw(rng.getrandbits(64)),raw(rng.getrandbits(64))
    for _ in range(30000 if large else 64):
        yield tuple(raw((rng.getrandbits(1)<<63)|(rng.randrange(768,1280)<<52)|rng.getrandbits(52))
                    for _ in range(2))
    # Perturb either side of a repeated root by one or two binary64 units.
    for power in range(-511,512,1 if large else 64):
        r = 2.**power
        square = struct.unpack("<Q",fl(r*r))[0]
        for d in (-2,-1,0,1,2):
            for m in (-1,1):
                yield fl(2*m*r),raw(square+d)


def separated(app):
    # Prescribed dyadic roots make every intermediate exact. Independently
    # check both high/low words and keep coordinates of each solution together.
    roots = [(r/64,s/64) for r in range(-32,33) if r for s in (-257,-193,197,256)]
    payload = b"".join(fl(-r-s)+fl(r*s) for r,s in roots)
    words = iter(map(int,subprocess.check_output([app],input=payload).split()))

    def number():
        return struct.pack("<II",next(words),next(words))

    for i,(r,s) in enumerate(roots):
        a,b = -r-s,r*s
        assert next(words)==i
        assert (number(),number())==(fl((a+b)*0.5),fl((a-b)*0.5)),(i,r,s)
        assert next(words)==0
        assert {number(),number()}=={fl(r),fl(s)},(i,r,s)
        assert next(words)==2
        assert {(number(),number()),(number(),number())}=={(fl(-r),fl(-s)),(fl(-s),fl(-r))},(i,r,s)
        assert next(words)==2
    assert next(words,None) is None
    return len(roots)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--large",action="store_true")
    parser.add_argument("--seed",action="store_true")
    args = parser.parse_args()
    suffix = ".exe" if os.name=="nt" else ""
    arm = platform.machine().lower() in ("arm64","aarch64")
    tag = {"Darwin":b"m" if arm else b"d","Windows":b"v" if arm else b"w",
           "Linux":b"a" if arm else b"l"}[platform.system()]
    package = (ROOT/"stdlib/Std.jalpkg").read_bytes()
    compiler = ROOT/("bin/jalc"+suffix)
    inputs = [a+b for a,b in cases(args.large)]
    circles = inputs + list(circle_cases(args.large))
    # Leave enough locals to use each statement but too few to inline its
    # guarded temporaries. The library call is then required for all inputs.
    locals_ = "".join("hold%d=0;"%i for i in range(115)).encode()
    control = APP.replace(b"noalloc = {",b"noalloc = {"+locals_)
    with tempfile.TemporaryDirectory(prefix="jal-pairs-") as tmp:
        digest = None
        for mode in (b"",b"R"):
            programs = []
            for label,source in (("circle",CIRCLE),("axes",AXES),("fast",APP),("fallback",control)):
                packet = b"S%d\n"%len(package)+package+mode+tag+source
                image = subprocess.check_output([compiler],input=packet)
                if args.seed:
                    machine = ROOT/("bin/j0-self"+suffix)
                    data = (ROOT/"bin/jalc.j0").read_bytes()+b"\0"+packet
                    assert image==subprocess.check_output([machine],input=data)
                path = Path(tmp)/(label+mode.decode()+suffix)
                path.write_bytes(image)
                path.chmod(0o700)
                if label=="circle":
                    error = check_circle(path,circles)
                    print("ok",len(circles)*3,"circle intersections, maximum",error,"ULP")
                    continue
                if label=="axes":
                    check_axes(path,inputs)
                    continue
                programs.append(path)
                count = separated(path)
            h = hashlib.sha256()
            for at in range(0,len(inputs),4096):
                rows = inputs[at:at+4096]
                data = b"".join(rows)
                a,b = (subprocess.check_output([p],input=data) for p in programs)
                if a!=b:
                    for i,item in enumerate(rows):
                        x,y = (subprocess.check_output([p],input=item) for p in programs)
                        if x!=y:
                            raise AssertionError((mode,at+i,item.hex(),x,y))
                    raise AssertionError(("state-dependent result",mode,at))
                h.update(a)
            assert digest is None or digest==h.digest(),"release changed the output"
            digest = h.digest()
    print("ok ",len(inputs)*6,"dynamic equations and",count*3,
          "independent exact answers per mode, fast and fallback")


if __name__=="__main__":
    main()
