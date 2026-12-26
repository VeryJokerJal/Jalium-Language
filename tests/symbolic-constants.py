"""Check source equations against exact rationals, including binary64 midpoints."""
import argparse
from fractions import Fraction
import os
from pathlib import Path
import platform
import random
import struct
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def samples(count):
    rng = random.Random(483719)
    for i in range(count):
        sign = rng.choice([-1, 1])
        mode = i % 10
        if mode < 3:
            n = sign*rng.randrange(1, 1 << rng.randrange(1, 129))
            d = rng.randrange(1, 1 << rng.randrange(1, 129))
            yield f"?x=({n})/{d}", Fraction(n,d)
        elif mode < 5:
            # Exactly halfway or a single numerator unit to either side.
            bits = rng.randrange(54, 128)
            d = 1 << bits
            n = d+(2*rng.randrange(1 << 32)+1)*(d >> 53)
            n += rng.choice([-1, 0, 0, 1])
            yield f"?x={sign*n}/{d}", Fraction(sign*n, d)
        elif mode == 5:
            base = rng.randrange(10**25,10**38)
            value = sign*rng.randrange(10**8)
            yield f"?x+{base}={base+value}", value
        elif mode == 6:
            a,b,c,d = [rng.randrange(1,10**7) for _ in range(4)]
            yield f"?x/{a}+?x/{b}={sign*c}/{d}", Fraction(sign*a*b*c,d*(a+b))
        elif mode == 7:
            n = rng.randrange(10**37,10**38)
            s = str(n)
            k = rng.randrange(1,39)
            yield f"?x={sign}*({s[:k]}.{s[k:]}e-{k})", Fraction(sign*n,10**38)
        elif mode == 8:
            n = rng.randrange(1,10**18)
            s = f"{n:018d}"
            yield f"0.{s}1?x-0.{s}?x={sign}", sign*10**19
        else:
            a,b,c = [rng.randrange(1,10**12) for _ in range(3)]
            yield f"{a}*(?x-{b})={sign*c}", Fraction(a*b+sign*c,a)


def matrix_cases(count):
    """Dense exact systems and shuffled bidiagonal systems with dynamic rhs."""
    rng = random.Random(291434)
    for case in range(count):
        parametric = case % 2
        n = 2+(case//2 % (5 if parametric else 7))
        columns = list(range(n))
        rng.shuffle(columns)
        if parametric:
            # Inverse weights are signed powers of two. Include zero
            # entries, row swaps, non-unit scales and negative pivots.
            rows = [[0]*n for _ in range(n)]
            for i, col in enumerate(columns):
                rows[i][col] = rng.choice([-4,-2,-1,1,2,4])
                if i:
                    rows[i][columns[i-1]] = rng.choice([-2,-1,0,1,2])
            rng.shuffle(rows)
        else:
            rows = [[rng.randrange(-2,3) for _ in range(n)] for _ in range(n)]
            for i, col in enumerate(columns):
                rows[i][col] = rng.choice([-1,1])*(1+sum(map(abs,rows[i])))
        rhs = [rng.randrange(-1023,1024) or 1 for _ in range(n)]
        # Exact forward elimination followed by back substitution.
        work = [list(map(Fraction,row+[b])) for row,b in zip(rows,rhs)]
        for col in range(n):
            p = max(range(col,n), key=lambda i: abs(work[i][col]))
            work[p],work[col] = work[col],work[p]
            for i in range(col+1,n):
                f = work[i][col]/work[col][col]
                work[i] = [a-f*b for a,b in zip(work[i],work[col])]
        answers = [Fraction(0)]*n
        for i in reversed(range(n)):
            rest = sum(work[i][j]*answers[j] for j in range(i+1,n))
            answers[i] = (work[i][-1]-rest)/work[i][i]
        names = [f"x{i}" for i in range(n)]
        lines = []
        for i,row in enumerate(rows):
            left = "".join(f"{k:+d}?{name}" for k,name in zip(row,names) if k)
            right = f"r{i}" if parametric else str(rhs[i])
            lines.append(f"{left.lstrip('+')}={right};")
        yield ("solve {"+"".join(lines)+"}",list(zip(names,answers)),rhs if parametric else [])


def check(compiler, packet, seed, app, cases):
    functions, calls, expected = [], [], []
    for i,(expr,results,args) in enumerate(cases):
        params = ",".join(f"r{j}:f64" for j in range(len(args)))
        values = ",".join(f"{v}.0" for v in args)
        output = "".join(f"print bits({k}); print bits({k},1);" for k,_ in results)
        functions.append(f"test{i}({params})={{ {expr} {output} 0; }}")
        calls.append(f"do test{i}({values});")
        expected.extend((expr,args,name,value) for name,value in results)
    main = "main={"+"".join(calls)+"0;}"
    src = ("\n".join(functions)+"\n"+main).encode()
    buf = packet+src
    image = subprocess.run([compiler],input=buf,stdout=subprocess.PIPE)
    if image.returncode:
        raise AssertionError((image.stdout[:200],src.splitlines()[int(image.stdout.split(b" ")[2].rstrip(b":"))-1]))
    if seed:
        machine, code = seed
        verify = subprocess.run([machine],input=code+buf,stdout=subprocess.PIPE)
        assert verify.returncode == 0, verify.stdout[:200]
        assert verify.stdout == image.stdout, "seed and direct compiler disagree"
    app.write_bytes(image.stdout)
    app.chmod(0o700)
    values = list(map(int,subprocess.check_output([app]).split()))
    app.unlink()
    assert len(values) == 2*len(expected)
    for i,(expr,args,name,exact) in enumerate(expected):
        bits = values[i*2] | values[i*2+1]<<32
        want = struct.unpack("<Q",struct.pack("<d",float(exact)))[0]
        assert bits==want,(expr,args,name,hex(bits),hex(want),exact)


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
    cases = [(expr+";",[("x",x)],[]) for expr,x in samples(8192 if args.large else 256)]
    systems = list(matrix_cases(1024 if args.large else 42))
    with tempfile.TemporaryDirectory(prefix="jalium-exact-") as temp:
        app = Path(temp)/("verify"+suffix)
        for group,size in ((cases,64),(systems,16)):
            for i in range(0,len(group),size):
                for mode in (b"",b"R"):
                    check(compiler,packet+mode+tag,seed,app,group[i:i+size])
    print("ok ",len(cases),"equations and",len(systems),"systems in both modes, bit exact",
          "with seed parity" if seed else "")


if __name__=="__main__":
    main()
