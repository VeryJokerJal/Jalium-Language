#!/usr/bin/env python3
"""Paired dynamic real roots. Exhaust the input alphabet before timing."""
import argparse
import contextlib
from decimal import Decimal, localcontext
import io
import itertools
import json
import math
from pathlib import Path
import platform
import struct
import subprocess as sp
import sys
import tempfile

sys.path.insert(0,str(Path(__file__).resolve().parent))
import compare

DEGREES = (3,4,7,16,63,256,4095,4096)
PROGRESSION = (4,6,8,14,64,512,4094,4096)
COUPLED = ((2,2),(3,4),(3,3),(5,6),(16,32),(127,255),(1024,4096),(4095,4096))
MAPPED = ((2,2,2),(2,3,4),(3,3,3),(7,9,11),(16,32,64),(3,5,4096))
ALPHABET = 65536


def degrees(domain):
    if domain=="progression":
        return PROGRESSION
    if domain=="mapped":
        return ["x".join(map(str,dims)) for dims in MAPPED]
    return [f"{m}x{n}" for m,n in COUPLED] if domain=="coupled" else DEGREES


def coupled_jalium(label,sample,trace):
    m,n = label.split("x")
    show = "print bits(x); print bits(x,1); print bits(y); print bits(y,1);" if trace else ""
    return f"""
root{label}(seed,count)? noalloc = {{
    hash := seed;
    each i<count {{
        w = (i+%seed)*%2654435769;
        j = {sample};
        a = 2.0+f64.cast(j&65535)/32768.0;
        b = 0.5+f64.cast((j*%40503)&65535)/65536.0;
        each {{ ?x^{m}+?y^{n}=a; ?x^{m}-?y^{n}=b; }} {{
            {show}
            hx = bits(x,1)+%(bits(x)>>31);
            hy = bits(y,1)+%(bits(y)>>31);
            hash -> hash+%((hx*%2654435769)^(hy>>11)^(hy<<21));
        }}
    }}
    hash;
}}"""


def mapped_jalium(label,sample,trace):
    m,n,p = label.split("x")
    show = " ".join(f"print bits({x}); print bits({x},1);" for x in "xyz") if trace else ""
    return f"""
root{label}(seed,count)? noalloc = {{
    hash := seed;
    each i<count {{
        w = (i+%seed)*%2654435769;
        j = {sample};
        a = 2.0+f64.cast(j&65535)/65536.0;
        b = 2.0+f64.cast((j*%40503)&65535)/65536.0;
        c = 2.0+f64.cast((j*%6387)&65535)/65536.0;
        each {{ ?x^{m}+?y^{n}=a; ?y^{n}+?z^{p}=b; ?z^{p}+?x^{m}=c; }} {{
            {show}
            hx = bits(x,1)+%(bits(x)>>31);
            hy = bits(y,1)+%(bits(y)>>31);
            hz = bits(z,1)+%(bits(z)>>31);
            hash -> hash+%((hx*%2654435769)^(hy>>11)^(hy<<21)^(hz>>7)^(hz<<25));
        }}
    }}
    hash;
}}"""


def jalium(trace,domain='unit'):
    rhs = ('1.0+f64.cast(j&65535)/65536.0' if domain=='unit' else
           'f64.fromBits(0,0x3ef00100+%((j&65535)<<9))')
    lines = ["buffer req[9];"]
    sample = "i" if trace else "w^(w>>16)"
    show = "print bits(x); print bits(x,1);" if trace else ""
    for n in degrees(domain):
        if domain=="progression":
            lines.append(f"""
root{n}(seed,count)? noalloc = {{
    hash := seed;
    each i<count {{
        w = (i+%seed)*%2654435769;
        j = {sample};
        b = 4.0+f64.cast(j&255)/512.0;
        c = 1.5+f64.cast((j>>8)&255)/512.0;
        each ?x^{n} - b?x^{n//2} + c = 0 {{
            {show}
            hash -> hash+%bits(x,1)+%(bits(x)>>31);
        }}
    }}
    hash;
}}""")
            continue
        if domain in ("coupled","mapped"):
            creator = coupled_jalium if domain=="coupled" else mapped_jalium
            lines.append(creator(n,sample,trace))
            continue
        lines.append(f"""
root{n}(seed,count)? noalloc = {{
    hash := seed;
    each i<count {{
        w = (i+%seed)*%2654435769;
        j = {sample};
        v = {rhs};
        each ?x^{n} = v {{
            {show}
            hash -> hash+%bits(x,1)+%(bits(x)>>31);
        }}
    }}
    hash;
}}""")
    lines.append("""main [ready=false] = {
    !ready => { write 1; next true; }
    size = read into req[0..9];
    size == 0 => 0;
    size != 9 => 65;
    op = req[0]; seed = req[1:le32]; n = req[5:le32];
    total = {""")
    for op,n in enumerate(degrees(domain),1):
        lines.append(f"        op == {op} => root{n}(seed,n)?;")
    lines.append("""        0;
    };
    print total;
    next true;
}""")
    return "\n".join(lines).encode()


def formula(n,tuned,v="v"):
    if not tuned:
        return f"pow({v},1.0/{n})"
    if n==3:
        return f"cbrt({v})"
    if not n&(n-1):
        k = n.bit_length()-1
        return "sqrt("*k+v+")"*k
    return f"exp2(log2({v})*(1.0/{n}))"


def coupled_c(m,n,tuned):
    # Here the two powers are strictly positive. Give C the reduced
    # formula and known multiplicities before entering the timed loop.
    lines = [
        "double a=2.0+(double)(j&65535u)/32768.0;",
        "double b=0.5+(double)((j*40503u)&65535u)/65536.0;",
        "double u=(a+b)*0.5,v=(a-b)*0.5;",
        f"double x={formula(m,tuned,'u')},y={formula(n,tuned)};",
    ]
    for i in range(2-n%2):
        for j in range(2-m%2):
            lines.append(f"{{ U hx=add({'-' if j else ''}x); U hy=add({'-' if i else ''}y);")
            lines.append("  total+=(hx*2654435769u)^(hy>>11)^(hy<<21); }")
    return ["            "+line for line in lines]


def mapped_c(m,n,p,tuned):
    # The matrix, signs and multiplicities are known to this C control.
    # These dyadic inputs make each half sum exact, in either order.
    lines = [
        "double a=2.0+(double)(j&65535u)/65536.0;",
        "double b=2.0+(double)((j*40503u)&65535u)/65536.0;",
        "double c=2.0+(double)((j*6387u)&65535u)/65536.0;",
        "double s=(a+b+c)*0.5,u=s-b,v=s-c,t=s-a;",
        f"double x={formula(m,tuned,'u')},y={formula(n,tuned)},z={formula(p,tuned,'t')};",
    ]
    for sx,sy,sz in itertools.product(*(range(2-d%2) for d in (m,n,p))):
        lines.append(f"{{ U hx=add({'-' if sx else ''}x); U hy=add({'-' if sy else ''}y); U hz=add({'-' if sz else ''}z);")
        lines.append("  total+=(hx*2654435769u)^(hy>>11)^(hy<<21)^(hz>>7)^(hz<<25); }")
    return ["            "+line for line in lines]


def reference(trace,tuned,domain='unit'):
    lines = [r'''#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <unistd.h>
#include <string.h>
typedef uint32_t U;
static U add(double x) {
    uint64_t b;
    memcpy(&b,&x,sizeof b);''']
    if trace:
        lines.append(r'    printf("%u\n%u\n",(U)b,(U)(b>>32));')
    lines.append(r'''    return (U)(b>>32)+((U)b>>31);
}
static U run(U op,U seed,U n) {
    U total=seed;
    switch(op) {''')
    for op,n in enumerate(degrees(domain),1):
        lines.append(f"    case {op}:")
        lines.append("        for(U i=0;i<n;i++) {")
        if trace:
            lines.append("            U j=i;")
        else:
            lines.append("            U w=(i+seed)*2654435769u,j=w^(w>>16);")
        if domain=="progression":
            # Both coordinates given by the quadratic formula are
            # strictly positive. Use the stable root and its quotient.
            lines.extend(["            double h=2.0+(double)(j&255u)/1024.0;",
                          "            double c=1.5+(double)((j>>8)&255u)/512.0;",
                          "            double u=h+sqrt(h*h-c),v=c/u;",
                          f"            double x={formula(n//2,tuned,'u')},y={formula(n//2,tuned)};",
                          "            total+=add(x);"])
            if n%4==0:
                lines.append("            total+=add(-x);")
            lines.append("            total+=add(y);")
            if n%4==0:
                lines.append("            total+=add(-y);")
            lines.append("        }\n        break;")
            continue
        if domain in ("coupled","mapped"):
            fn,family = (coupled_c,COUPLED) if domain=="coupled" else (mapped_c,MAPPED)
            lines.extend(fn(*family[op-1],tuned))
            lines.append("        }\n        break;")
            continue
        if domain=="unit":
            lines.append("            double v=1.0+(double)(j&65535u)/65536.0;")
        else:
            lines.append("            uint64_t word=(uint64_t)(0x3ef00100u+((j&65535u)<<9))<<32;")
            lines.append("            double v; memcpy(&v,&word,sizeof v);")
        lines.append(f"            double x={formula(n,tuned)};")
        lines.append("            total+=add(x);")
        if n%2==0:
            lines.append("            total+=add(-x);")
        lines.append("        }\n        break;")
    lines.append(r'''    }
    return total;
}
int main(void) {
    if(write(1,"\1",1)!=1) return 73;
    for (;;) {
        unsigned char request[9];
        for(size_t used=0;used<sizeof request;) {
            ssize_t got=read(0,request+used,sizeof request-used);
            if(!got && !used) return 0;
            if(got<=0) return 65;
            used+=(size_t)got;
        }
        U seed,n;
        memcpy(&seed,request+1,4);
        memcpy(&n,request+5,4);
        printf("%u\n",run(request[0],seed,n));
        fflush(stdout);
    }
}''')
    return "\n".join(lines).encode()


def build(folder,args,trace):
    folder.mkdir()
    paths,metadata = {},{}
    src = jalium(trace,args.domain)
    for key,compiler,stdlib in (("jal",args.compiler,args.stdlib),
                                ("previous",args.previous,args.previous_stdlib)):
        if not compiler:
            continue
        package = stdlib.read_bytes()
        packet = b"S%d\n"%len(package)+package+args.tag+src
        result = sp.run([compiler],input=packet,stdout=sp.PIPE)
        if result.returncode:
            raise ValueError(result.stdout[:200])
        path = folder/key
        path.write_bytes(result.stdout)
        path.chmod(0o700)
        paths[key] = path
        metadata[key] = dict(**compare.metadata(path),source=compare.sha(src),
                             compiler=compare.metadata(compiler),stdlib=compare.metadata(stdlib),
                             target=args.tag.decode())
    for key in ("pow","tuned"):
        src = reference(trace,key=="tuned",args.domain)
        path = folder/key
        flags = compare.FLAGS+["-x","c","-","-lm"]
        sp.run([args.cc,*flags,"-o",path],input=src,check=True)
        paths[key] = path
        metadata[key] = dict(**compare.metadata(path),flags=flags,source=compare.sha(src))
    return paths,metadata


def arguments(domain):
    if domain=="unit":
        return [Decimal(1)+Decimal(j)/ALPHABET for j in range(ALPHABET)]
    # 32 consecutive exponents. Take the midpoints of the 2048
    # mantissa cells in each bin, including regions outside [0.5,2).
    return [Decimal(4097+2*(j&2047))*(Decimal(2)**((j>>11)-28))
            for j in range(ALPHABET)]


def high(x):
    return (x+(1<<31))>>32


def coordinate_count(*dims):
    return len(dims)*math.prod(2-d%2 for d in dims)


def coupled_values(*dims):
    signs = list(itertools.product(*(range(2-d%2) for d in dims)))
    with localcontext() as ctx:
        ctx.prec = 50
        for j in range(ALPHABET):
            if len(dims)==3:
                a,b,c = (Decimal(2)+Decimal((j*k)&65535)/65536 for k in (1,40503,6387))
                values = ((a-b+c)/2,(a+b-c)/2,(-a+b+c)/2)
            else:
                a = Decimal(2)+Decimal(j)/32768
                b = Decimal("0.5")+Decimal((j*40503)&65535)/65536
                values = ((a+b)/2,(a-b)/2)
            roots = [float((v.ln()/d).exp()) for v,d in zip(values,dims)]
            words = struct.unpack("<"+"Q"*len(dims),struct.pack("<"+"d"*len(dims),*roots))
            yield [tuple(b|(s<<63) for s,b in zip(group,words)) for group in signs]


def validate_coupled(paths,systems):
    checks = {}
    for op,dims in enumerate(systems,1):
        label = "x".join(map(str,dims))
        checks[label] = {}
        want = list(coupled_values(*dims))
        size = ALPHABET*coordinate_count(*dims)
        checksum = 0
        for answers in want:
            for row in answers:
                x,y = high(row[0]),high(row[1])
                z = high(row[2]) if len(row)==3 else 0
                checksum += (x*2654435769)^(y>>11)^(y<<21)^(z>>7)^(z<<25)
        checksum &= 0xffffffff
        packet = struct.pack("<BII",op,0,ALPHABET)
        for key,path in paths.items():
            data = sp.check_output([path],input=packet)
            if data[:1]!=b"\1" or data.count(b"\n")!=2*size+1:
                raise ValueError((label,key,len(data)))
            words = iter(map(int,io.BytesIO(data[1:])))
            peak = 0
            for j,ref in enumerate(want):
                rows = [tuple(next(words)|(next(words)<<32) for _ in dims) for _ in ref]
                for got,expected in zip(sorted(rows),ref):
                    for x,y in zip(got,expected):
                        peak = max(peak,abs(x-y))
                        if peak>4 or high(x)!=high(y):
                            raise ValueError((label,key,j,got,expected,peak))
            result = next(words)
            if result!=checksum or next(words,None) is not None:
                raise ValueError((label,key,result,checksum))
            checks[label][key] = dict(roots=size,max_ulp=peak,sha256=compare.sha(data))
        print(label,"maximum ulp",{k:v["max_ulp"] for k,v in checks[label].items()},flush=True)
    return checks


def levels():
    for j in range(ALPHABET):
        h = Decimal(2)+Decimal(j&255)/1024
        c = Decimal("1.5")+Decimal(j>>8)/512
        gap = (h*h-c).sqrt()
        yield h+gap
        yield h-gap


def validate(paths,domain):
    if domain in ("coupled","mapped"):
        return validate_coupled(paths,COUPLED if domain=="coupled" else MAPPED)
    # Time a hash of rounded high words. Check both full words of every
    # root for every possible coefficient in a separate invocation.
    checks = {}
    for op,n in enumerate(degrees(domain),1):
        m = n//2 if domain=='progression' else n
        width = 1 if m%2 else 2
        checks[str(n)] = {}
        packet = struct.pack("<BII",op,0,ALPHABET)
        with localcontext() as ctx:
            ctx.prec = 50
            power = Decimal(1)/m
            values = levels() if domain=='progression' else arguments(domain)
            want = [struct.unpack("<Q",struct.pack("<d",float(x**power)))[0]
                    for x in values]
        checksum = (sum(high(x) for x in want)*width)&0xffffffff
        for key,path in paths.items():
            data = sp.check_output([path],input=packet)
            words = list(map(int,data[1:].splitlines()))
            if data[:1]!=b"\1" or len(words)!=2*width*len(want)+1 or words[-1]!=checksum:
                raise ValueError((n,key,len(words),words[-1],checksum))
            maximum = 0
            for j,x in enumerate(want):
                for s in range(width):
                    k = 2*(j*width+s)
                    y = words[k] | (words[k+1]<<32)
                    expected = x | (s<<63)
                    distance = abs(y-expected)
                    if distance>4 or high(y)!=high(expected):
                        raise ValueError((n,key,j,s,y,expected,distance))
                    maximum = max(maximum,distance)
            checks[str(n)][key] = dict(roots=len(want)*width,max_ulp=maximum,sha256=compare.sha(data))
        print(n,"maximum ulp",{k:v["max_ulp"] for k,v in checks[str(n)].items()},flush=True)
    return checks


def verify(report):
    compare.verify(report)
    domain = report["domain"]
    if domain not in ("unit","scaled","coupled","mapped","progression"):
        raise ValueError("unknown coefficient distribution")
    group = report["groups"]["powers"]
    labels = {"jal","pow","tuned"}
    if report.get("previous"):
        labels.add("previous")
    if (set(group["programs"])!=labels or set(group["validation"])!=labels or
            len(group["records"])!=len(degrees(domain))):
        raise ValueError("unexpected program or test list")
    for op,n in enumerate(degrees(domain),1):
        coords = group["coordinates"][str(n)]
        if set(coords)!=labels:
            raise ValueError("missing coordinates")
        family = MAPPED if domain=="mapped" else COUPLED
        count = coordinate_count(*family[op-1]) if domain in ("coupled","mapped") else 2-n%2
        if domain=="progression":
            count = 2*(2-(n//2)%2)
        for check in coords.values():
            if (check["roots"]!=ALPHABET*count or not 0<=check["max_ulp"]<=4 or
                    len(bytes.fromhex(check["sha256"]))!=32):
                raise ValueError("invalid coordinate check")
        record = group["records"][op-1]
        if record["name"]!="degree-"+str(n) or record["items"]!=report["count"]:
            raise ValueError("incorrect degree or size")
        for row in record["warmup"]+record["samples"]:
            code,_,count = struct.unpack("<BII",bytes.fromhex(row["packet"]))
            if (code,count)!=(op,report["count"]):
                raise ValueError("incorrect packet")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compiler",type=Path,default=compare.ROOT/"bin/jalc")
    parser.add_argument("--stdlib",type=Path,default=compare.ROOT/"stdlib/Std.jalpkg")
    parser.add_argument("--previous",type=Path)
    parser.add_argument("--previous-stdlib",type=Path)
    parser.add_argument("--cc",default="clang")
    parser.add_argument("--seed",type=int,default=43667)
    parser.add_argument("--domain",choices=["unit","scaled","coupled","mapped","progression"],default="unit")
    parser.add_argument("--count",type=int,default=262181)
    parser.add_argument("--rounds",type=int,default=21)
    parser.add_argument("--warmup",type=int,default=3)
    parser.add_argument("--output",type=Path)
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--check",type=Path)
    actions.add_argument("--summarize",type=Path,nargs="+")
    args = parser.parse_args()
    if args.check:
        verify(json.loads(args.check.read_bytes()))
        return
    if args.summarize:
        if not args.output:
            parser.error("--summarize needs --output")
        for path in args.summarize:
            verify(json.loads(path.read_bytes()))
        args.output.write_text(json.dumps(compare.summarize(args.summarize),indent=2)+"\n")
        return
    if bool(args.previous)!=bool(args.previous_stdlib):
        parser.error("supply both --previous and --previous-stdlib")
    if args.rounds<1 or args.warmup<0 or not 1<=args.count<=0xffffffff:
        parser.error("invalid repetition count")
    args.tag = compare.TAGS[(platform.system(),platform.machine())]
    cpu = platform.processor()
    if platform.system()=="Darwin":
        cpu = sp.check_output(["sysctl","-n","machdep.cpu.brand_string"],text=True).strip()
    group = dict(records=[])
    report = dict(version=1,host=platform.platform(),cpu=cpu,
                  cc=sp.check_output([args.cc,"--version"],text=True).splitlines()[0],
                  seed=args.seed,warmup=args.warmup,rounds=args.rounds,count=args.count,
                  domain=args.domain,same_source=True,compiler=compare.metadata(args.compiler),
                  stdlib=compare.metadata(args.stdlib),groups=dict(powers=group),
                  driver_sha256=compare.sha(Path(__file__).read_bytes()+Path(compare.__file__).read_bytes()))
    if args.previous:
        report["previous"] = dict(compiler=compare.metadata(args.previous),
                                  stdlib=compare.metadata(args.previous_stdlib))
    with tempfile.TemporaryDirectory(prefix="jal-powers-") as root:
        folder = Path(root)
        trace,group["validation"] = build(folder/"full",args,True)
        group["coordinates"] = validate(trace,args.domain)
        paths,group["programs"] = build(folder/"timed",args,False)
        with contextlib.ExitStack() as suite:
            procs = {key:suite.enter_context(compare.session(path)) for key,path in paths.items()}
            for op,n in enumerate(degrees(args.domain),1):
                info = compare.measure(args,paths,"powers","degree-"+str(n),args.count,
                                       compare.kernel_packet(op,args.count),procs)
                group["records"].append(info)
    verify(report)
    if args.output:
        args.output.write_text(json.dumps(report,indent=2)+"\n")


if __name__=="__main__":
    main()
