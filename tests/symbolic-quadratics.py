"""Compare symbolic quadratic roots with exact midpoint tests over binary64.

Unlike the compiler this oracle never takes a square root. Bisect the
ordered set of binary64 magnitudes and compare the adjacent midpoint
directly with p +/- sqrt(d), using unbounded integer fractions.
"""
import argparse
from fractions import Fraction as F
import os
from pathlib import Path
import platform
import random
import struct
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SIGN = 1 << 63


def bits(x):
    return struct.unpack("<Q",struct.pack("<d",float(x)))[0]


def value(raw):
    return F.from_float(struct.unpack("<d",struct.pack("<Q",raw))[0])


def rounded(p,sign,d):
    def compare(v):
        diff = (v-p)*sign
        if diff < 0:
            return sign
        square = diff*diff
        return sign*((d > square)-(d < square))
    direction = compare(0)
    if direction == 0:
        return 0
    lo, hi = 0, bits(2.0**260)
    while lo+1 < hi:
        mid = (lo+hi)//2
        if compare(direction*value(mid))*direction > 0:
            lo = mid
        else:
            hi = mid
    test = compare(direction*(value(lo)+value(hi))/2)*direction
    result = hi if test>0 or test==0 and lo&1 else lo
    return result | (SIGN if direction<0 else 0)


def roots(a,b,c,complex_result):
    p = -b/(2*a)
    d = p*p-c/a
    if d < 0:
        if not complex_result:
            return [],0
        im = rounded(F(),1,-d)
        return [bits(p),im,bits(p),im^SIGN],0
    if d == 0:
        return [bits(p),0] if complex_result else [bits(p)],0
    sign = 1 if p>0 else -1
    x,y = (rounded(p,s,d) for s in (sign,-sign))
    if x==y:
        return [],75
    return [x,0,y,0] if complex_result else [x,y],0


def samples(n):
    rng = random.Random(339116)
    for i in range(n):
        mode = i%12
        sign = rng.choice([-1,1])
        if mode==0:
            # Perfect squares and either side of a multiple root.
            m = rng.randrange(1,1 << rng.randrange(2,65))*sign
            a,b,c = 1,-2*m,m*m+rng.randrange(-10,11)
        elif mode==1:
            a,b,c = [rng.randrange(-99999,99999) or 1 for _ in range(3)]
        elif mode==2:
            m = rng.randrange(1<<60,1<<63)
            a,b,c = 1,-2*m,m*m-rng.choice([1,2,3])
        elif mode==3:
            a,b,c = 1,0,F(rng.randrange(1,1<<128)*sign,rng.randrange(1,1<<128))
        elif mode==4:
            a,b,c = F(1,2**127-1),sign*2**127,F(sign,2**127-3)
        elif mode==5:
            a,b,c = 2**127-1,F(1,2**127-1),sign*(2**127-3)
        elif mode==6:
            m = rng.randrange(1,1<<63)
            d = rng.randrange(1,1<<63)
            a,b,c = d*d,-2*d*m*sign,m*m
        elif mode==7:
            # Exactly at a binary64 midpoint or one numerator unit away.
            m = 2**53+2*rng.randrange(1<<47)+1
            a,b,c = 2**106,0,-(m*m+rng.choice([-1,0,1]))
        elif mode==8:
            a,b,c = F(1,2**126+1),F(sign*(2**127+1),7),0
        else:
            def ratio():
                return F(rng.choice([-1,1])*rng.randrange(1,1<<rng.randrange(1,129)),
                         rng.randrange(1,1<<rng.randrange(1,129)))
            a,b,c = ratio(),ratio(),ratio()
        yield F(a),F(b),F(c)


def check(compiler,packet,seed,app,cases):
    functions,calls,expected = [],[],[]
    for i,((a,b,c),mode) in enumerate(cases):
        expr = f"({a})*?x^2+({b})*?x+({c})=0"
        prefix = "complex " if mode else ""
        out = "do show(x.re);do show(x.im);" if mode else "do show(x);"
        functions.append(f"test{i}()?={{each {prefix}{expr}{{{out}}} 0;}}")
        calls.append(f"print test{i}() catch e=>e;")
        result,status = roots(a,b,c,mode)
        expected.append((prefix+expr,result,status))
    show = "show(x:f64)={print bits(x);print bits(x,1);0;}"
    main = "main={"+"".join(calls)+"0;}"
    source = ("\n".join([show]+functions+[main])).encode()
    buf = packet+source
    image = subprocess.run([compiler],input=buf,stdout=subprocess.PIPE)
    if image.returncode:
        raise AssertionError((image.stdout[:200],source.splitlines()[int(image.stdout.split(b" ")[2].rstrip(b":"))-1]))
    if seed:
        machine,code = seed
        verify = subprocess.run([machine],input=code+buf,stdout=subprocess.PIPE)
        assert verify.returncode==0,verify.stdout[:200]
        assert image.stdout==verify.stdout,"J0 and native quadratic images differ"
    app.write_bytes(image.stdout)
    app.chmod(0o700)
    words = list(map(int,subprocess.check_output([app]).split()))
    app.unlink()
    pos = 0
    for expr,reference,status in expected:
        end = pos+2*len(reference)
        row = words[pos:end]
        actual = [a | b << 32 for a,b in zip(row[::2],row[1::2])]
        assert actual==reference and words[end]==status,(
            expr,[hex(x) for x in actual],[hex(x) for x in reference],words[end:end+1],status)
        pos = end+1
    assert pos==len(words)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--large",action="store_true")
    parser.add_argument("--seed",action="store_true",help="compare every image with the J0 seed")
    args = parser.parse_args()
    arm = platform.machine().lower() in ("arm64","aarch64")
    tag = {"Darwin":b"m" if arm else b"d","Windows":b"v" if arm else b"w",
           "Linux":b"a" if arm else b"l"}[platform.system()]
    std = (ROOT/"stdlib/Std.jalpkg").read_bytes()
    packet = b"S%d\n"%len(std)+std
    suffix = ".exe" if os.name=="nt" else ""
    compiler = ROOT/("bin/jalc"+suffix)
    seed = ((ROOT/("bin/j0-self"+suffix),(ROOT/"bin/jalc.j0").read_bytes()+b"\0")
            if args.seed else None)
    cases = [(case,complex_result) for case in samples(4096 if args.large else 128)
             for complex_result in (False,True)]
    with tempfile.TemporaryDirectory(prefix="jalium-quadratics-") as temp:
        app = Path(temp)/("verify"+suffix)
        for i in range(0,len(cases),32):
            for mode in (b"",b"R"):
                check(compiler,packet+mode+tag,seed,app,cases[i:i+32])
    print("ok ",len(cases),"real/complex quadratics in both modes, bit exact",
          "with seed parity" if seed else "")


if __name__=="__main__":
    main()
