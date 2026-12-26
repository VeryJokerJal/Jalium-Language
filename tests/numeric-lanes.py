"""Compare generated numeric loops in native debug and release executables.

All input and output words, including the unwritten suffix of each array,
are checked. No dependency on a numerical Python package.
"""
import argparse
from pathlib import Path
import platform
import random
import struct
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
HEADER = """buffer request[24];
buffer input[257]:f64;
buffer b[257]:f64;
buffer words[257]:u32;
buffer by[257];
buffer out[257]:f64;
buffer other[257]:f64;
buffer reply[5409];

prepare(seed,d:f64,e:f64) = {
    each i<257 {
        j=(seed+%i)*%0x9e3779b9;
        v=f64.cast((j^(j>>16))&65535)/131072.0;
        input[i]->v+d;
        b[i]->v-e;
        words[i]->j;
        by[i]->j&255;
        out[i]->f64.fromBits(j,0xfff00000);
        other[i]->f64.fromBits(0,j);
    }
    0;
}
dump(status,lo,hi) = {
    reply[0:le32]->status;
    reply[4:le32]->lo;
    reply[8:le32]->hi;
    each i<257 {
        p=12+i*21;
        reply[p:le32]->bits(out[i]);
        reply[p+4:le32]->bits(out[i],1);
        reply[p+8:le32]->bits(other[i]);
        reply[p+12:le32]->bits(other[i],1);
        reply[p+16:le32]->words[i];
        reply[p+20]->by[i];
    }
    write from reply[0..5409];
    0;
}
"""
MAIN = """main [again=true] = {
    size=read into request[0..24];
    size==0=>0;
    size!=24=>65;
    seed=request[0:le32];
    n=request[4:le32];
    d=f64.fromBits(request[8:le32],request[12:le32]);
    e=f64.fromBits(request[16:le32],request[20:le32]);
@calls
    next again;
}
"""
FIXED = [
    """x=input[i]; y=b[i];
        each { ?r^5+?s^6=x; ?r^5-?s^6=y; } {
            out[i]->r; other[i]->s;
            hash->hash+%(bits(r)^bits(s))+%bits(r,1)+%bits(s,1);
        }""",
    """x=input[i]; y=b[i];
        solve { ?r^127+?s^255=x; ?r^127-?s^255=y; }
        out[i]->r; other[i]->s;""",
    """j=(i+%seed)*%0x9e3779b9;
        x=f64.cast(j&65535)/65536.0;
        y=x+0.5;
        each { ?r^2+?s^2=y; ?r^2-?s^2=x; } {
            a=bits(r,1)+%(bits(r)>>31);
            c=bits(s,1)+%(bits(s)>>31);
            hash->hash+%((a*%73)^(c>>11)^(c<<21));
        }""",
    """u=input[i]; v=b[i];
        solve { ?r+?s=u; ?r-?s=v; }
        out[i]->r; other[i]->s;
        words[i]->bits(r)^bits(s,1); by[i]->bits(r,1)&255;""",
    """u=input[i];
        ?r+4=u;
        out[i]->r; words[i]->bits(r);
        sum->sum+r;""",
    """u=input[i]; v=b[i];
        each ?r^2+u*?r+v=0 {
            sum->sum+r;
            out[i]->r;
        }""",
    """x=f64.cast(words[i])/65536.0;
        y=f64.cast(by[i])/128.0;
        v=input[i]-y; w=f64.sqrt(v);
        out[i]->x+w; other[i]->w;
        words[i]->bits(v,1); by[i]->bits(x)&255;""",
    """u=f64.fromBits((i+%seed)*%3,0x7ff00000);
        other[i]->u;
        v=f64.fromBits(0,(i+%seed)<<20);
        out[i]->f64.sqrt(v-u);""",
    """u=input[i]; v=b[i];
        out[i]->v+u;
        other[i]->out[i]-d;""",
    """j=(seed+%i)*%73;
        x=f64.cast((j>>1)&15)/16.0-d;
        each ?r^2=x { hash->hash+%bits(r)+%bits(r,1); }""",
    """j=(seed+%i)*%73;
        w=0.25+f64.cast((j>>9)&31)/16.0;
        ?r+d=w;
        hash->hash+%(bits(r,1)^bits(r));""",
]


def toggles():
    # Exercise the sign bit with both odd and even multipliers,
    # shifts near word width, overlapping masks and repeated toggles.
    for k in (0,1,2,3,13,16,30,31):
        for flag in (0x7fffffff,0x80000000,0x80000001):
            yield f"""v=input[i]+b[i];
                a=bits(v,1)^0x80000000;
                u=(a+%seed)^0x80000000;
                w=(a-%i)^bits(v);
                z=(a*%{flag})^(a<<{k})^(a>>{k});
                words[i]->u^w^z;
                by[i]->((a&{flag})^((a|{flag})>>24))&255;"""
    # Reordered, repeated, complemented and partially balanced columns.
    for masks in [(0,0),(0,1),(15,7),(0,7,1,6),(0,1,3,7),(3,3,3),
                  (3,7,15,11),(0,0x80000000,0,0x80000000),(0,1,2),
                  (0,1,2,3,2,1),(0,1,2,3,0,1),(0,0xffffffff),
                  (0,1,0x80000000,0x80000001),(0,0x55555555,0xaaaaaaaa,0xffffffff)]:
        chain="".join(f"+%(x^{mask})" for mask in masks)
        yield f"""v=input[i]+b[i]; x=bits(v,1)^bits(v)^i;
                hash->hash{chain};"""
    yield """v=input[i]+b[i]; x=bits(v,1)^bits(v)^i;
            hash->hash+%(x^3)+%(x^7)+%(x^15)+%((x+%1)^11);"""
    yield """v=input[i]+b[i]; a=bits(v,1); c=bits(v);
            hash->hash+%((a^3)^(c^4))+%((a^1)^(c^7))+%((a^3)^(c^6))+%((a^9)^(c^13));"""


def expression(rand):
    def word(i):
        leaves=["(seed+%i)", "words[i]", "by[i]", "seed", "i"]
        if i==0:
            return rand.choice(leaves)
        op=rand.choice(["*%","+%","-%","^","&","|","<<",">>"])
        rhs=str(rand.randrange(32)) if op in ["<<",">>"] else str(rand.getrandbits(32))
        if op=="&":
            rhs=str((1<<rand.randrange(3,32))-1)
        return "("+word(i-1)+op+rhs+")"
    def fp(i):
        if i==0:
            return rand.choice(["a","x","y","v","w","d","e","0.25","0.0","1.125","3.0"])
        op=rand.choice(["+","-","*","/","sqrt","neg","abs"])
        if op=="sqrt":
            return "f64.sqrt("+fp(i-1)+")"
        if op=="neg":
            return "(0.0-"+fp(i-1)+")"
        if op=="abs":
            return "f64.abs("+fp(i-1)+")"
        return "("+fp(i-1)+op+fp(rand.randrange(i))+")"
    def convert(value):
        num=rand.choice([value,"i32.fromBits("+value+")"])
        return "f64.cast("+num+")/"+str(1<<rand.randint(1,32))+".0"
    first=word(rand.randrange(4))
    second=word(rand.randrange(4))
    expr=fp(rand.randint(1,4))
    expr2=fp(rand.randint(1,3))
    body=f"""u={first}; t={second};
        x={convert("u")}; y={convert("t")};
        v=input[i]; w=b[i]; a=f64.fromBits(u,t);
        r={expr}; s={expr2};
        out[i]->r; other[i]->s;"""
    return body+rand.choice([
        "hash->hash+%(bits(r)^bits(s,1));",
        "sum->sum+r-s;",
        "sum->sum*r+s;",
        "words[i]->bits(s,1); by[i]->bits(r)&255;",
        "r>=s=>17;",
        ""
    ])


def application(bodies):
    functions=[]
    calls=[]
    for i,body in enumerate(bodies):
        if "sum->" in body:
            start="sum:=e;"
            finish="do dump(0,bits(sum),bits(sum,1));"
        elif "hash->" in body:
            start="hash:=seed;"
            finish="do dump(0,hash,seed);"
        else:
            start=""
            finish="do dump(0,0,0);"
        functions.append(f"""test{i}(seed,n,d:f64,e:f64)? = {{
    {start}
    each i<n {{
        {body}
    }}
    {finish}
    0;
}}""")
        calls.append(f"""    do prepare(seed,d,e);
    rc{i}=test{i}(seed,n,d,e) catch err=>err;
    when rc{i}!=0 {{ do dump(rc{i},0,0); }}""")
    return (HEADER+"\n".join(functions)+"\n"+MAIN.replace("@calls","\n".join(calls))).encode()


def packets(rand,large):
    fixed=[struct.pack("<d",x) for x in (0.,-0.,0.125,-0.25,0.5,1.,-1.,-0.33,3.,7.,1e-299,1e308,
            -1e308,float("inf"),-float("inf"))]
    fixed.extend(struct.pack("<Q",x) for x in (1,2**52-1,0x7ff0000000000003,0xfff812345678abcd))
    def num():
        return rand.choice(fixed) if rand.randrange(3) else rand.getrandbits(64).to_bytes(8,"little")
    for n in [0,1,3,4,15,16,17,18,19,31,32,33,63,64,65,129,255,256,257]:
        for i in range(20 if large else 4):
            d=fixed[i%len(fixed)] if i<len(fixed) else num()
            yield struct.pack("<II",rand.getrandbits(32),n)+d+num()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--large",action="store_true")
    parser.add_argument("--seed",action="store_true")
    args=parser.parse_args()
    arm=platform.machine().lower() in ("aarch64","arm64")
    system=platform.system()
    suffix=".exe" if system=="Windows" else ""
    tag={"Darwin":b"m" if arm else b"d","Windows":b"v" if arm else b"w",
         "Linux":b"a" if arm else b"l"}[system]
    compiler=ROOT/("bin/jalc"+suffix)
    package=(ROOT/"stdlib/Std.jalpkg").read_bytes()
    inputs=b"S%d\n"%len(package)+package
    rand=random.Random(35726)
    images=cases=plans=0
    with tempfile.TemporaryDirectory(prefix="jal-lanes-") as tmp:
        for group in range(33 if args.large else 3):
            bodies=FIXED+list(toggles()) if group==0 else [expression(rand) for _ in range(12)]
            src=application(bodies)
            programs=[]
            for mode in (b"",b"R"):
                packet=inputs+mode+tag+src
                proc=subprocess.run([compiler],input=packet,stdout=subprocess.PIPE)
                if proc.returncode:
                    raise ValueError((group,proc.stdout[:240],src))
                image=proc.stdout
                if args.seed:
                    seed=(ROOT/"bin/jalc.j0").read_bytes()+b"\0"+packet
                    assert image==subprocess.check_output([ROOT/("bin/j0-self"+suffix)],input=seed)
                path=Path(tmp)/(("release" if mode else "debug")+suffix)
                path.write_bytes(image)
                path.chmod(0o700)
                programs.append(path)
                if arm and mode:
                    plans+=image.count(bytes.fromhex("dd1c1c4e"))
            frames=list(packets(rand,args.large))
            data=b"".join(frames)
            a,b=(subprocess.check_output([p],input=data) for p in programs)
            assert len(a)==len(b)==len(frames)*len(bodies)*5409
            if a!=b:
                at=next(i for i,(x,y) in enumerate(zip(a,b)) if x!=y)
                k,r=divmod(at,5409)
                packet,index=divmod(k,len(bodies))
                raise AssertionError((group,index,frames[packet].hex(),r,a[at:at+16].hex(),
                                      b[at:at+16].hex(),bodies[index]))
            cases+=len(bodies)*len(frames)
            images+=len(bodies)
    if arm:
        assert plans>=images//3,(plans,images)
    print("ok ",cases,"native runs,",images,"loop bodies,",plans,"four-lane plans,",cases*5409,
          "bytes matched"+(" with seed parity" if args.seed else ""))


if __name__=="__main__":
    main()
