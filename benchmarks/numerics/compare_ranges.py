#!/usr/bin/env python3
"""Compare integer range loops with direct C and hand-summed C."""
import argparse
import contextlib
import json
from pathlib import Path
import platform
import random
import struct
import subprocess as sp
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import compare

MASK = (1<<32)-1
PERIOD = 65536
CASES = (
    ("popcount","","popcount",False),("popcount-xor","^","popcount",False),
    ("popcount-and","&","popcount",False),("popcount-or","|","popcount",False),
    ("clz","","clz",False),("ctz","","ctz",False),
    ("clz-xor","^","clz",False),("ctz-xor","^","ctz",False),
    ("sum-xor","^","",False),("sum-and","&","",False),("sum-or","|","",False),
    ("span-popcount-xor","^","popcount",True),("span-clz-xor","^","clz",True),
    ("span-ctz-xor","^","ctz",True),("span-sum-and","&","",True),
)


def jalium():
    code = ["buffer req[9];"]
    for op,(_,combine,fn,span) in enumerate(CASES,1):
        term = "i"+(combine+"key" if combine else "")
        value = "u32."+fn+"("+term+")" if fn else "("+term+")"
        initial = "lo=key>>1; end=lo+size;" if span else ""
        bound = " in lo..end" if span else "<size"
        code.append(f"""run{op}(seed,n)? noalloc = {{
    hash := seed;
    each j<n {{
        key = ((j+%seed)&65535)*%2654435769;
        size = 16384+(key>>18);
        {initial}
        s := 0;
        each i{bound} {{s->s{'+' if fn else '+%'}{value};}}
        hash -> hash+%s;
    }}
    hash;
}}""")
    code.append("""main [ready=false] = {
    !ready=>{write 1;next true;}
    got=read into req[0..9];
    got==0=>0;
    got!=9=>65;
    op=req[0];seed=req[1:le32];n=req[5:le32];
    value={""")
    for op in range(1,len(CASES)+1):
        code.append(f"        op=={op}=>run{op}(seed,n)?;")
    code.append("        0;}; print value; next true;}")
    return "\n".join(code).encode()


def fold(combine,fn,span):
    # C gets the same mathematical reductions, with fixed parameters
    # resolved while generating the source. All intermediates are u32.
    if fn=="ctz":
        prefix = "xor_tz" if combine else "plain_tz"
        return f"s = {prefix}(end,key)-{prefix}(lo,key);"
    if fn=="clz" and not combine:
        return "s = plain_lz(end)-plain_lz(lo);"
    if fn=="clz":
        return "s = xor_lz(end,key)-xor_lz(lo,key);"
    else:
        hi,low = {
            "":("end","b-1"),
            "^":("(end^key)&-b","b-1"),
            "|":("end|key","(b-1)&~key"),
            "&":("end&key","(b-1)&key")}[combine]
        if fn:
            hi = f"popcount({hi})"
            low = f"popcount({low})" if combine in ("|","&") else "ctz(b)"
        term = f"b*({hi}) + (b>>1)*({low})"
    upper = f"""while(end!=split) {{
                U b=end&-end;
                end-=b;
                s+={term};
            }}"""
    if not span:
        return "U split=0;"+upper
    lower = term.replace("end","lo")
    return f"""U split=-((-lo)&(UINT32_MAX<<(31-clz(lo^end))));
            {upper}
            while(lo!=split) {{
                U b=lo&-lo;
                s+={lower};
                lo+=b;
            }}"""


def reference(folded):
    code = [r"""#include <stdint.h>
#include <stdio.h>
#include <unistd.h>
#include <string.h>
typedef uint32_t U;
static inline U clz(U v){return v?(U)__builtin_clz(v):32;}
static inline U ctz(U v){return v?(U)__builtin_ctz(v):32;}
static inline U popcount(U v){return __builtin_popcount(v);}"""]
    if folded:
        code.append("""static inline U plain_tz(U n,U k){
    (void)k;
    return n ? 31+n-popcount(n-1) : 0;
}
static inline U plain_lz(U n){
    U z=clz(n|1);
    return n*z+(UINT32_MAX>>z)-(n==0);
}
static inline U xor_lz(U n,U k){
    U h=clz((n^k)|1),mask=UINT32_MAX>>h,v=n&~mask;
    return h*(n&mask)+(k<n?mask:0)+(v&0x55555555u)+((v&0x33333333u)<<1)
            +((v&0x0f0f0f0fu)<<2)+((v&0x00ff00ffu)<<3)+((v&65535)<<4);
}
static inline U xor_tz(U n,U k){
    return n-popcount(n)+popcount((k-n)^n^k)+(k<n);
}""")
    code.append("static U run(U op,U seed,U n){U hash=seed;switch(op){")
    for op,(_,combine,fn,span) in enumerate(CASES,1):
        direct = "i"+(combine+"key" if combine else "")
        body = fold(combine,fn,span) if folded else f"for(U i=lo;i<end;i++)s+={fn}({direct});"
        code.append(f"""    case {op}:
        for(U j=0;j<n;j++) {{
            U key=((seed+j)&65535u)*2654435769u,size=16384+(key>>18);
            U lo={'key>>1' if span else '0'},end=lo+size,s=0;
            {body}
            hash+=s;
        }}
        break;""")
    code.append(r"""    }
    return hash;
}
int main(void){
    if(write(1,"\1",1)!=1)return 73;
    for(;;){
        uint8_t request[9];
        for(size_t used=0;used<sizeof request;){
            ssize_t got=read(0,request+used,sizeof request-used);
            if(!got && !used)return 0;
            if(got<=0)return 65;
            used+=(size_t)got;
        }
        U seed,n;
        memcpy(&seed,request+1,4);
        memcpy(&n,request+5,4);
        printf("%u\n",run(request[0],seed,n));
        fflush(stdout);
    }
}""")
    return "\n".join(code).encode()


def build(folder,args):
    args.tag = compare.TAGS[platform.system(),platform.machine()]
    args.previous_only = args.same_source = True
    paths,meta = compare.compile_native(folder,args,"kernels",0,0,0,source_bytes=jalium())
    for key in (["folded"] if args.folded_only else ["c","folded"]):
        src = folder/(key+".c")
        src.write_bytes(reference(key=="folded"))
        dest = paths[key] = folder/key
        sp.run([args.cc,*compare.FLAGS,src,"-o",dest],check=True)
        meta[key] = dict(**compare.metadata(dest),flags=compare.FLAGS,source=compare.metadata(src)["sha256"])
    return paths,meta


def total(n,k,combine,fn):
    # Count each bit independently. For clz use matching high prefixes
    # and for ctz count the matching low residues modulo 2^j.
    result = 0
    for j in range(32):
        p = 1<<j
        if fn=="clz":
            result += min(p,max(0,n-(k&-p)))
        elif fn=="ctz":
            result += (n+2*p-1-k%(2*p))//(2*p)
        else:
            q,r = divmod(n,2*p)
            ones = q*p+max(0,r-p)
            if combine=="&" and not k&p:
                ones = 0
            if combine=="|" and k&p:
                ones = n
            if combine=="^" and k&p:
                ones = n-ones
            result += ones if fn else ones*p
    return result


def prefixes(combine,fn,span):
    acc = [0]
    for j in range(PERIOD):
        key = j*2654435769&MASK
        size = 16384+(key>>18)
        lo = key>>1 if span else 0
        k = key if combine else 0
        value = total(lo+size,k,combine,fn)
        if lo:
            value -= total(lo,k,combine,fn)
        acc.append((acc[-1]+value)&MASK)
    return acc


def verify(report,recompute=True):
    compare.verify(report)
    group = report["groups"]["ranges"]
    keys = ["jal"]+(["previous"] if "previous" in report else [])+([] if report["folded_only"] else ["c"])+["folded"]
    if (not report["same_source"] or set(group["programs"])!=set(keys)
            or not 1<=report["count"]<=MASK or len(group["records"])!=len(CASES)):
        raise ValueError("incomplete bit-range report")
    for op,(name,combine,fn,span) in enumerate(CASES,1):
        rec = group["records"][op-1]
        if rec["name"]!=name or rec["items"]!=report["count"]:
            raise ValueError("incorrect test "+name)
        table = prefixes(combine,fn,span) if recompute else None
        rng = random.Random(f"{report['seed']}-ranges-{name}")
        order = keys.copy()
        for rep,row in enumerate(rec["warmup"]+rec["samples"]):
            if rep%len(order)==0:
                rng.shuffle(order)
            else:
                order=order[1:]+order[:1]
            seed=rng.getrandbits(32)
            if row["packet"]!=struct.pack("<BII",op,seed,rec["items"]).hex() or list(row["ns"])!=order:
                raise ValueError("changed request or order "+name)
            if table is not None:
                start = seed%PERIOD
                q,stop = divmod(start+rec["items"],PERIOD)
                expected = (seed+table[-1]*q+table[stop]-table[start])&MASK
                if row["outputs"]["jal"][0]!=expected:
                    raise ValueError("wrong bit sum "+name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compiler",type=Path,default=compare.ROOT/"bin/jalc")
    parser.add_argument("--stdlib",type=Path,default=compare.ROOT/"stdlib/Std.jalpkg")
    parser.add_argument("--previous",type=Path)
    parser.add_argument("--previous-stdlib",type=Path)
    parser.add_argument("--cc",default="clang")
    parser.add_argument("--seed",type=int,default=8623)
    parser.add_argument("--rounds",type=int,default=21)
    parser.add_argument("--warmup",type=int,default=3)
    parser.add_argument("--count",type=int,default=4096)
    parser.add_argument("--folded-only",action="store_true")
    parser.add_argument("--output",type=Path)
    parser.add_argument("--check",type=Path)
    args = parser.parse_args()
    if args.check:
        verify(json.loads(args.check.read_bytes()))
        return
    if not args.output or args.output.exists():
        parser.error("choose an unused --output file")
    if (not 1<=args.count<=MASK or args.rounds<=0 or args.warmup<0
            or bool(args.previous)!=bool(args.previous_stdlib)):
        parser.error("invalid size, round count, or previous compiler and package pair")
    group = dict(records=[])
    with tempfile.TemporaryDirectory(prefix="jal-ranges-") as tmp:
        paths,group["programs"] = build(Path(tmp),args)
        report = dict(version=1,host=platform.platform(),seed=args.seed,count=args.count,rounds=args.rounds,
                      same_source=True,warmup=args.warmup,folded_only=args.folded_only,
                      cc=sp.check_output([args.cc,"--version"],text=True).splitlines()[0],
                      compiler=compare.metadata(args.compiler),stdlib=compare.metadata(args.stdlib),
                      driver=compare.sha(Path(__file__).read_bytes()+Path(compare.__file__).read_bytes()),
                      groups={"ranges":group})
        if args.previous:
            report.update(previous=compare.metadata(args.previous),previous_stdlib=compare.metadata(args.previous_stdlib))
        with contextlib.ExitStack() as stack:
            procs = {key:stack.enter_context(compare.session(path)) for key,path in paths.items()}
            for op,(name,*_) in enumerate(CASES,1):
                group["records"].append(compare.measure(args,paths,"ranges",name,args.count,
                                                        compare.kernel_packet(op,args.count),procs))
        verify(report,False)
    with args.output.open("x") as out:
        json.dump(report,out,indent=2)


if __name__=="__main__":
    main()
