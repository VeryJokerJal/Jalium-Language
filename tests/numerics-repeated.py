"""Native tests of multiplicities and one-ulp perturbations. Python 3.9+, standard library only."""

import argparse
import itertools
import math
import os
from pathlib import Path
import random
import struct
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]
# Transport binary64 coefficients without a decimal conversion. Check
# the bit pattern after decoding, including all subnormal inputs.
PROBE = """use Std.Polynomial as P;
buffer word[8];
buffer c[129]:f64;
buffer re[130]:f64;
buffer im[130]:f64;
scale(v:f64,u:f64,n) pure [x=v,a=u,k=n] = {
    k==0=>x;
    k==1=>x*a;
    (k&1)==0=>next x,a*a,k>>1;
    next x*a,a*a,k>>1;
}
number(low,high) pure = {
    e=(high>>20)&2047;
    m={e==0=>high&1048575;(high&1048575)|1048576;};
    raw=f64.cast(m)*4294967296.0+f64.cast(low);
    v={
        e==0=>raw*f64.fromBits(0x0000000000000001);
        e<=1075=>scale(raw,0.5,1075-e);
        scale(raw,2.0,e-1075);
    };
    (high>>31)==0=>v;
    0.0-v;
}
main noalloc [seq=0] = {
    used=read into word[0..4];
    used==0=>0;
    used!=4=>95;
    n=word[0:le32];
    n==0 or n>128=>96;
    each i<n+1 {
        read into word[0..8]!=8=>97;
        l=word[0:le32]; h=word[4:le32];
        c[i]->number(l,h);
        bits(c[i])!=l or bits(c[i],1)!=h=>98;
    }
    re[0]->2.0; im[0]->3.0; re[n+1]->5.0; im[n+1]->7.0;
    count=P.roots(edit re[1..n+1],edit im[1..n+1],c[0..n+1]) catch e=>e+10000;
    re[0]!=2.0 or im[0]!=3.0 or re[n+1]!=5.0 or im[n+1]!=7.0=>99;
    print count;
    when count==n {
        each j in 1..n+1 {print bits(re[j]);print bits(re[j],1);print bits(im[j]);print bits(im[j],1);}
    }
    next seq+1;
}
"""


def coefficients(roots):
    """Convolve integer factors with a shared power-of-two denominator."""
    roots = list(roots)
    c, shift = [1], 0
    while roots:
        z = roots.pop()
        x, den = z.real.as_integer_ratio()
        if z.imag:
            roots.remove(z.conjugate())
            y, d = z.imag.as_integer_ratio()
            s = max(den, d)
            x, y = x*(s//den), y*(s//d)
            c = [(x*x+y*y)*a - 2*s*x*b + s*s*f
                 for a,b,f in zip(c+[0,0], [0]+c+[0], [0,0]+c)]
            shift += 2*(s.bit_length()-1)
        else:
            c = [den*a-x*b for a,b in zip([0]+c, c+[0])]
            shift += den.bit_length()-1
    result = []
    for v in c:
        # Inexact input would change the problem. Compare integer
        # significands before converting to the binary64 test input.
        bits = abs(v).bit_length()
        zeros = (v & -v).bit_length()-1 if v else 0
        if v and (bits-zeros > 53 or zeros-shift < -1074 or bits-shift > 1024):
            return None
        result.append(math.ldexp(v >> zeros, zeros-shift))
    return result


def fixed():
    for r in [1,3,0.125,3.75,1/32,-2,3/128,-7,-9.75,100,-1.5,0.375,2j,1+2j,3+4j]:
        for n in range(3,59):
            roots = ([r,r.conjugate()] if r.imag else [r])*n
            if coefficients(roots) is None and n>15:
                break
            yield roots
    both = [-4,0.75,1,-1.5,7,3,5]
    for r,s in itertools.product([-1,1,-3,5,0.5],both):
        for f,n in itertools.product([-1,1,0.25,-0.5],[2,3,5,7,9]):
            yield [r]*n+[s]*n+[f]
    for r,s in itertools.product([-1,1,-3,0.125],both):
        for n in [2,3,4,5,6,7,8,9,12,15]:
            yield [r]*n+[s]*(n+2)
    for z in [1j,1+1j,1+2j,-2+1j,1.5+0.25j,1/32+0.5j]:
        for v,n in itertools.product([-1,1,2,3,0.5],range(2,15)):
            yield [z,z.conjugate()]*n+[v]
        for v,n in itertools.product([1j,-1+2j,-1,1,2,3,0.5],range(2,13)):
            yield [z,z.conjugate(),v,v.conjugate()]*n


def sampled(rng, count):
    def value():
        return math.ldexp(rng.choice([-1,1])*rng.randint(1,13),rng.randint(-2,1))

    for group in ("real","both","pairs","dyadic","scales","small"):
        seen = set()
        accepted = 0
        for _ in range(count*6):
            if accepted == count:
                break
            if group == "real":
                roots = [value()]*rng.randint(2,18)+[value()]*rng.randint(2,14)+[value()]*rng.randint(0,3)
            elif group == "both":
                z = complex(value(),value())
                roots = [z,z.conjugate()]*rng.randint(2,12)+[value()]*rng.randint(1,10)
            elif group == "pairs":
                z, w = complex(value(),value()), complex(value(),value())
                roots = [z,z.conjugate()]*rng.randint(2,7)+[w,w.conjugate()]*rng.randint(2,7)
            elif group == "dyadic":
                roots = [math.ldexp(value(),rng.randint(-47,32))]*rng.randint(3,42)
            elif group == "scales":
                z = math.ldexp(value(),rng.randint(-4,5))
                roots = [z]*rng.randint(2,14)+[value()]*rng.randint(2,12)+[value()]*rng.randint(1,5)
            else:
                z = complex(rng.randint(-6,5),math.ldexp(1.0,rng.randint(-8,1)))
                roots = [z,z.conjugate()]*rng.randint(2,16)
                if rng.randrange(2):
                    roots += [rng.randint(-3,3)]*rng.randint(1,6)
            key = tuple(roots)
            if key not in seen:
                seen.add(key)
                c = coefficients(roots)
                if c is not None:
                    yield c,roots
                    accepted += 1
        assert accepted == count


def perturbed(rng):
    def originals():
        yield [2,-3,0,1], 1.0
        yield [4,0,-3,1], 2.0
        for r,n,extra in itertools.product([1.,-1.,0.25,-4.,2.],[2,3,4,6,8,12,17,24,32,40],[[],[5.],[-2.,-3.]]):
            c = coefficients([r]*n+extra)
            if c is not None and len(c)>3:
                yield c,r

    for c,r in originals():
        for j in [0,1,len(c)//2,len(c)-2,len(c)-1]:
            if c[j]:
                for side in [math.inf,-math.inf]:
                    v = c.copy()
                    v[j] = math.nextafter(c[j],side)
                    yield v,r
    if rng:
        for n in range(3,57):
            for _ in range(2):
                r = math.ldexp(rng.choice([1.,-1.]),rng.randint(-3,3))
                c = coefficients([r]*n+[rng.choice([-5,-3,2,5]) for _ in range(rng.randrange(3))])
                if c is None:
                    continue
                for j in range(0,len(c),max(1,len(c)//7)):
                    if c[j]:
                        v = c.copy()
                        v[j] = math.nextafter(c[j],rng.choice([-math.inf,math.inf]))
                        yield v,r


def solve(app, cases):
    it = iter(cases)
    while True:
        batch = list(itertools.islice(it,512))
        if not batch:
            return
        data = b"".join(struct.pack("<I%dd"%len(c),len(c)-1,*c) for c,_ in batch)
        words = iter(map(int,subprocess.check_output([app],input=data).split()))
        for c,expected in batch:
            n = next(words)
            assert n == len(c)-1, (c,n)
            roots = [complex(*struct.unpack("<dd",struct.pack("<4I",*(next(words) for _ in range(4)))))
                     for _ in range(n)]
            assert all(math.isfinite(abs(z)) for z in roots)
            yield c,expected,roots
        assert next(words,None) is None


def check(app, large):
    rng = random.Random(950023645) if large else None

    def direct():
        for roots in fixed():
            c = coefficients(roots)
            if c is not None:
                yield c,roots
        if large:
            yield from sampled(random.Random(608392),1200)
            yield from sampled(rng,2100)

    worst = total = 0
    for c,expected,roots in solve(app,direct()):
        for z in sorted(expected,key=abs):
            r = min(roots,key=lambda v:abs(v-z))
            roots.remove(r)
            error = abs(r-z)/max(abs(z),1e-300)
            assert error <= 1e-7, (c,z,r,error)
            worst = max(worst,error)
        total += 1
    print("ok ",total,"known root sets including multiplicities, maximum relative coordinate error",worst)
    total = worst = 0
    for c,old,roots in solve(app,perturbed(rng)):
        # Changing one nonzero coefficient by one ulp removes this
        # nonzero root. Rebuild the whole polynomial, including scale.
        assert old not in roots, (c,old,roots)
        p = [complex(c[-1])]
        for z in roots:
            p = [a-z*b for a,b in zip([0]+p,p+[0])]
        error = max(abs(a-b) for a,b in zip(c,p))/max(map(abs,c))
        assert error <= 1e-7, (c,error,roots)
        worst = max(worst,error)
        total += 1
    print("ok ",total,"one-ulp changes, maximum relative coefficient error",worst)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--large",action="store_true",help="include both seeded randomized sets")
    parser.add_argument("--dev",action="store_true",help="use the development compiler mode")
    args = parser.parse_args()
    cli = ["powershell.exe","-NoProfile","-File",ROOT/"jal.ps1"] if os.name=="nt" else [ROOT/"jal"]
    flags = [] if args.dev else ["-Release" if os.name=="nt" else "--release"]
    with tempfile.TemporaryDirectory(prefix="jal-roots-") as folder:
        app = Path(folder)/("roots.exe" if os.name=="nt" else "roots")
        source = Path(folder)/"probe.jal"
        source.write_text(PROBE,encoding="utf-8")
        subprocess.run([*cli,"build",source,*flags,"-o",app],cwd=ROOT,check=True)
        check(app,args.large)


if __name__ == "__main__":
    main()
