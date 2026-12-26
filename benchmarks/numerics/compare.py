#!/usr/bin/env python3
"""Single-threaded, paired native benchmarks. Python only drives and verifies the processes."""
import argparse
from collections import Counter
import contextlib
import hashlib
import json
import math
import mmap
import os
import platform
import random
import re
import statistics
import struct
import subprocess as sp
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
MIB = 1 << 20
GIB = 1 << 30
TAGS = {("Darwin","arm64"): b"Rm", ("Darwin","x86_64"): b"Rd",
        ("Linux","aarch64"): b"Ra", ("Linux","x86_64"): b"Rl"}
FLAGS = ["-std=c11", "-O3", "-mcpu=native" if platform.machine() in ("arm64","aarch64")
         else "-march=native", "-ffp-contract=off", "-fno-math-errno", "-Wall", "-Wextra", "-Werror"]
INDEX_GRID = [(d,k) for d in (64,96,112,128,144,160,192,224,288,384) for k in (4,8,16)]
PREFETCH_GRID = [(d,k) for d in (96,128,144,160,176,192,256) for k in (0,4,8,16)]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def metadata(path):
    buf = path.read_bytes()
    return dict(bytes=len(buf), sha256=sha(buf))


def legacy(src):
    # The prior SDK has no arena API. Never time that operation on this image.
    src = src.replace(b"permute(i) pure", (HERE / "previous.jal").read_bytes()+b"permute(i) pure")
    src = src.replace(b"u32.popcount",b"oldPop").replace(b"u32.clz",b"oldLeading").replace(b"u32.ctz",b"oldTrailing")
    src = src.replace(b"radical(seed,n) =",b"radical(seed,n)? =")
    src = src.replace(b"y[i]->f64.sqrt(x[i]*a+0.25);",b"v=Math.sqrtF64(x[i]*a+0.25)?; y[i]->v;")
    src = src.replace(b"=>radical(seed,n);",b"=>radical(seed,n)?;")
    src = src[:src.index(b"temporary(value,count)")] + src[src.index(b"main [ready="):]
    return src.replace(b"op==12=>region(seed,n)?;",b"op==12=>65;").replace(
        b"op==17=>restartMany(seed,n)?;",b"op==17=>65;")


def compile_native(folder, args, name, size, ahead, unroll, only_tuned=False, source_bytes=None):
    paths, info = {}, {}
    if not only_tuned:
        for label, compiler, package in [
            ("jal",args.compiler,args.stdlib),("previous",args.previous,args.previous_stdlib)
        ]:
            if not compiler or (label=="previous" and name not in ("kernels","conversions")
                                and not (getattr(args,"previous_math",False) and name in ("solvers","dense"))
                                and not (name==args.only=="primes")
                                and not (name=="index" and args.only in ("index","batches"))):
                continue
            src = source_bytes if source_bytes is not None else (HERE/(name+".jal")).read_bytes()
            src = src.replace(b"67108864",str(size).encode())
            if label=="previous" and name=="kernels" and not getattr(args,"same_source",False):
                src = legacy(src)
            pkg = package.read_bytes()
            request = b"S%d\n"%len(pkg) + pkg + args.tag + src
            result = sp.run([compiler],input=request,stdout=sp.PIPE)
            if result.returncode:
                raise RuntimeError(f"{compiler} {name}: {result.stdout[:500]!r}")
            dest = folder/(name+"-"+label)
            dest.write_bytes(result.stdout)
            dest.chmod(0o700)
            paths[label] = dest
            info[label] = {**metadata(dest),"source":sha(src),"target":args.tag.decode()}
    if name in ("solvers","automatic","dense","conversions") or args.previous_only:
        return paths,info
    src = HERE/"reference.c"
    controls=["tuned"] if only_tuned else ["c","tuned"]
    if name=="index" and not only_tuned:
        controls.append("tiled")
        if args.only=="batches":
            controls.append("compact")
    for label in controls:
        flags = FLAGS+({"primes":["-DPRIME"],"index":["-DFULL_INDEX"]}.get(name,[f"-DSIZE={size}"]))
        if name=="index":
            flags += [f"-DAHEAD={ahead}"]
        if label in ("tuned","tiled","compact"):
            flags += ["-DTUNED"]
            if label in ("tiled","compact"):
                flags += ["-DTILED"]
            if label=="compact":
                flags += ["-DCOMPACT_CHAINS"]
            if name=="kernels":
                flags += [f"-DAHEAD={ahead}"]
            if name in ("kernels","index") and unroll:
                flags += [f"-DUNROLL={unroll}"]
        dest = folder/(name+"-"+label)
        sp.run([args.cc,*flags,src,"-o",dest],check=True)
        paths[label] = dest
        info[label] = {**metadata(dest),"source":metadata(src)["sha256"],"flags":flags}
    return paths,info


def chunks(dataset):
    if dataset.get("synthetic"):
        # Use the same bytes independent of Python's random generator version.
        for i in range(dataset["size"]//MIB):
            yield hashlib.shake_256(struct.pack("<I",i)).digest(MIB)
        return
    with dataset["path"].open("rb") as f:
        f.seek(dataset["offset"])
        for _ in range(dataset["size"]//MIB):
            block=f.read(MIB)
            if len(block)!=MIB:
                raise ValueError("truncated input")
            yield block


def dataset_info(label, path, mib):
    if path is None:
        d = dict(size=mib*MIB,offset=0,synthetic=True)
    else:
        length = path.stat().st_size
        offset = 16384 if length==GIB+16384 else 0
        d = dict(path=path,size=length-offset,offset=offset)
    size=d["size"]
    if not MIB<=size<=GIB or size&(size-1):
        raise ValueError("input must have power-of-two length from 1 MiB to 1 GiB")
    h=hashlib.sha256()
    for data in chunks(d):
        h.update(data)
    d["sha256"]=h.hexdigest()
    if label in ("sdk","tools"):
        record = ROOT/"benchmarks"/"resident"/"references"/(label+".json")
        ds = json.loads(record.read_text())["dataset"]
        if (ds["data_sha256"],ds["payload_bytes"])!=(d["sha256"],size):
            raise ValueError("input does not match "+str(record))
        d["members"]=len(ds["members"])
    return d


@contextlib.contextmanager
def session(path,dataset=None):
    proc=sp.Popen([path],stdin=sp.PIPE,stdout=sp.PIPE)
    try:
        if dataset:
            h=hashlib.sha256()
            for data in chunks(dataset):
                h.update(data)
                proc.stdin.write(data)
            proc.stdin.flush()
            if h.hexdigest()!=dataset["sha256"]:
                raise ValueError("input changed during run")
        if proc.stdout.read(1)!=b"\x01":
            raise RuntimeError(f"no ready byte from {path}, exit {proc.poll()}")
        yield proc
        proc.stdin.close()
        if proc.wait(timeout=10):
            raise RuntimeError(f"{path} exited with status {proc.returncode}")
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        proc.stdin.close()
        proc.stdout.close()


def send(proc,packet):
    start=time.perf_counter_ns()
    proc.stdin.write(packet)
    proc.stdin.flush()
    result=proc.stdout.readline()
    ns=time.perf_counter_ns()-start
    if not result:
        raise RuntimeError(f"{proc.args} exited {proc.poll()} on {packet.hex()}")
    return int(result),ns


def quantile(v,q):
    a=sorted(v)
    x=q*(len(a)-1)
    return a[int(x)]+(a[math.ceil(x)]-a[int(x)])*(x-int(x))


def stats(samples):
    out={}
    for k in samples[0]["ns"]:
        t=[r["ns"][k] for r in samples]
        out[k]=dict(p10=quantile(t,.1),p50=statistics.median(t),p90=quantile(t,.9))
        if k!="jal" and "jal" in samples[0]["ns"]:
            ratios=[r["ns"][k]/r["ns"]["jal"] for r in samples]
            rand=random.Random(4172)
            boot=[statistics.median(rand.choices(ratios,k=len(ratios))) for _ in range(2000)]
            out[k].update(paired=statistics.median(ratios),wins=sum(r>1 for r in ratios),
                          interval=[quantile(boot,.025),quantile(boot,.975)])
    return out


def measure(args, paths, kind, name, n, command, procs=None, warm=None, check=None,prepare=None):
    # Use the same seed across builds, rotate first position in randomized blocks.
    rand=random.Random(f"{args.seed}-{kind}-{name}")
    labels=list(paths)
    rows=[]
    warm=args.warmup if warm is None else warm
    for rep in range(warm+args.rounds):
        if rep%len(labels)==0:
            rand.shuffle(labels)
        else:
            labels=labels[1:]+labels[:1]
        packet=command(rand)
        ns,results={},{}
        for key in labels:
            ctx=session(paths[key]) if procs is None else contextlib.nullcontext(procs[key])
            with ctx as proc:
                if prepare:
                    prepare(proc,packet)
                value,ns[key]=send(proc,packet)
                extra=check(proc,packet) if check else None
                results[key]=(value,extra)
        if len(set(results.values()))!=1:
            raise ValueError(f"{name} {packet.hex()} mismatch: {results}")
        rows.append({"packet":packet.hex(),"ns":ns,"outputs":results})
    info=dict(name=name,items=n,warmup=rows[:warm],samples=rows[warm:],summary=stats(rows[warm:]))
    show(info)
    return info


def show(info):
    text=[f"{info['name']:23s}"]
    for k,x in info["summary"].items():
        speed="" if "paired" not in x else f" ({x['paired']:.3f}x)"
        text.append(f"{k} {x['p50']/1e6:.4f} ms{speed}")
    print("  ".join(text),flush=True)


def kernel_packet(op,n):
    return lambda rng:struct.pack("<BII",op,rng.getrandbits(32),n)


OWNER_CASES = {
    "reuse-64k-1": (31,32768,16384,1,0),
    "reuse-1m-4": (32,8192,250000,4,0),
    "reuse-1m-16": (33,4096,250000,16,0),
    "reuse-variable": (34,4096,245760,16,4095),
    "overwrite-1m": (35,8,250000,0,0),
}


def owner_value(name,packet):
    op,seed,n=struct.unpack("<BII",bytes.fromhex(packet))
    number,limit,count,writes,mask=OWNER_CASES[name]
    if op!=number or n<1 or n>limit:
        raise ValueError("invalid allocation command")
    total=seed
    for i in range(n):
        if not writes:
            total+=(seed^i)+(seed^i^(count-1))
            continue
        q=(seed+i*0x9e3779b9)&0xffffffff
        size=count+(q&mask)
        entries={}
        for _ in range(writes):
            q=(1664525*q+1013904223)&0xffffffff
            k=(q^(q>>13))%size
            total+=entries.get(k,0)+q
            entries[k]=q
        total+=entries.get(0,0)+entries.get(size-1,0)
    return total&0xffffffff


def prepare_uniform(proc,packet):
    _,seed,n=struct.unpack("<BII",packet)
    if send(proc,struct.pack("<BII",18,seed,n))[0]!=(seed&255):
        raise ValueError("failed to prepare a uniform input")


def verify_output(proc,packet):
    op,seed,n=struct.unpack("<BII",packet)
    if op in (40,41):
        return "".join("%08x"%send(proc,struct.pack("<BII",42,i,1))[0] for i in range(3))
    if op in (37,38):
        return "".join("%08x"%send(proc,struct.pack("<BII",39,i,1))[0] for i in range(48))
    if op in (27,28):
        return "".join("%08x"%send(proc,struct.pack("<BII",i,seed,n))[0] for i in (29,30))
    if op==18:
        bad=send(proc,struct.pack("<BII",19,seed,n))[0]
        if bad:
            raise ValueError("wrong full-buffer fill")
        return bad
    if op==19:
        # Prove the checker can see a mismatch in the final byte.
        # The next sample starts with another complete fill.
        send(proc,struct.pack("<BII",18,seed^1,n-1))
        bad=send(proc,struct.pack("<BII",19,seed^1,n))[0]
        if bad!=1:
            raise ValueError("missed a mismatch in the final byte")
        return bad
    if op in (3,4,9,20,21,36):
        out=send(proc,struct.pack("<BII",11 if op in (9,21) else 10,seed,n))[0]
        if op==9 and out!=(seed*(n+1))&0xffffffff:
            raise ValueError("wrong fill checksum")
        if op==21 and out!=(seed*(n+1)-4591*n*(n-1)//2)&0xffffffff:
            raise ValueError("wrong progression checksum")
        return out


def pilot(folder,args,dataset):
    # Pilot and timed samples never overlap. Build and run one candidate
    # at a time so the pilot never requires N copies of a 1 GiB input.
    index=dataset is None
    candidates=(INDEX_GRID if index else PREFETCH_GRID).copy()
    random.Random(args.seed).shuffle(candidates)
    trials=[]
    expected=None
    for ahead,unroll in candidates:
        paths,_=compile_native(folder,args,"index" if index else "kernels",
                               0 if index else dataset["size"],ahead,unroll,True)
        ns=[]
        rng=random.Random(args.seed+27)
        with session(paths["tuned"],dataset) as proc:
            answers=[]
            if index and send(proc,struct.pack("<BII",1,0,1))[0]!=203280221:
                raise ValueError("incorrect pilot directory")
            for _ in range(7):
                request=kernel_packet(8 if index else 6,4194304)(rng)
                if index:
                    # Fill all keys outside the timed sample. The tuned
                    # control always issues hints on the op=8 path.
                    send(proc,b"\x02"+request[1:])
                value,elapsed=send(proc,request)
                ns.append(elapsed)
                answers.append(value)
        if expected is not None and expected!=answers:
            raise ValueError("prefetch pilot mismatch")
        expected=answers
        trials.append(dict(ahead=ahead,unroll=unroll,ns=ns,outputs=answers,median=statistics.median(ns[2:])))
    best=min(trials,key=lambda d:d["median"])
    print("C prefetch pilot",best["ahead"],best["unroll"],flush=True)
    return trials,best["ahead"],best["unroll"]


def process_meter():
    """Two out-of-band snapshots per timed request. No filtering or retries."""
    if platform.system()=="Darwin":
        import ctypes
        # rusage_info_v0 in the macOS SDK's sys/resource.h.
        class Usage(ctypes.Structure):
            _fields_=[("uuid",ctypes.c_ubyte*16)]+[
                (name,ctypes.c_uint64) for name in
                ("user","system","pkg_wakeups","irq_wakeups","pageins","wired",
                 "resident","footprint","start_time","exit_time")]
        query=ctypes.CDLL(None,use_errno=True).proc_pid_rusage
        query.argtypes=[ctypes.c_int,ctypes.c_int,ctypes.POINTER(Usage)]
        query.restype=ctypes.c_int
        def sample(pid):
            u=Usage()
            if query(pid,0,ctypes.byref(u)):
                raise OSError(ctypes.get_errno(),"proc_pid_rusage")
            return u.pageins,u.resident
        return "ri_pageins",sample
    page=os.sysconf("SC_PAGE_SIZE")
    def sample(pid):
        fields=Path(f"/proc/{pid}/stat").read_text().rsplit(")",1)[1].split()
        return int(fields[9]),int(fields[21])*page  # majflt (12), rss (24)
    return "majflt",sample


def run_order(keys,seed,rounds):
    # Balance launch position even if there is a slow drift in load.
    keys=sorted(keys)
    rng=random.Random(f"{seed}-process-order")
    for i in range(rounds):
        if i%len(keys)==0:
            rng.shuffle(keys)
        else:
            keys=keys[1:]+keys[:1]
        yield keys.copy()


def isolated_kernels(paths,args,dataset,tasks,out,check=verify_output):
    # Exactly one full-size input is live at once. Each child reads it
    # before the ready byte, runs every kernel and then exits. Only the
    # command / result exchange is timed, just as in measure().
    metric,sample=process_meter()
    schedule=list(run_order(paths,args.seed,args.rounds))
    out["isolation"]=dict(schedule=schedule,fault_counter=metric)
    rng={name:random.Random(f"{args.seed}-isolated-{name}") for name,_,_ in tasks}
    records={name:dict(name=name,items=n,warmup=[],samples=[]) for name,_,n in tasks}
    for i,order in enumerate(schedule):
        print("isolated",i+1," ".join(order),flush=True)
        requests=[]
        for name,op,n in tasks:
            rec=records[name]
            for j in range(args.warmup+1):
                timed=j==args.warmup
                packet=kernel_packet(op,n)(rng[name])
                row=dict(packet=packet.hex(),ns={},outputs={},trial=i)
                if timed:
                    row["memory"]={}
                rec["samples" if timed else "warmup"].append(row)
                requests.append((name,op,packet,row,timed))
        for key in order:
            with session(paths[key],dataset) as proc:
                for name,op,packet,row,timed in requests:
                    if op==19:
                        prepare_uniform(proc,packet)
                    if timed:
                        before,resident=sample(proc.pid)
                    value,elapsed=send(proc,packet)
                    if timed:
                        after,end=sample(proc.pid)
                        row["memory"][key]=[after-before,resident,end]
                    result=(value,check(proc,packet))
                    if any(x!=result for x in row["outputs"].values()):
                        raise ValueError((name,key,packet.hex(),result,row["outputs"]))
                    row["outputs"][key]=result
                    row["ns"][key]=elapsed
    for record in records.values():
        record["summary"]=stats(record["samples"])
        out["records"].append(record)
        show(record)
    return out


def kernel_tasks(size,legacy_sqrt=False,sweeps=True,walks=True,words=True):
    tasks=[
        ("popcount-bytes",1,size),("popcount-xor",2,4194304),
        ("clz",13,4194304),("ctz-and",14,4194304),
        ("channels-8",22,4194304),("shift-sum",23,4194304),("inverse-sum",24,4194304),
        ("channels-10",25,4194304),("zero-mix",26,4194304),
        ("float-quartic",3,2097152),("float-sqrt",4,2097152),
        ("sum-bytes",5,size),("stats-separate",27,size),("stats-together",28,size),
        ("fill-words",9,4194304),("ramp-words",21,4194304),
        ("gather",6,4194304),("dependent-byte",15,262144),
        ("permutation-chase",7,262144),("allocate",8,800000),
        ("allocate-256-live",16,131072),("arena",12,800000),("arena-start",17,800000)]
    tasks.extend((name,spec[0],spec[1]) for name,spec in OWNER_CASES.items())
    # Identical checked standard-library call on both SDK versions.
    tasks.append(("sqrt-checked",20,32768 if legacy_sqrt else 2097152))
    if sweeps:
        tasks.append(("float-sweeps",36,2097152))
    if walks:
        tasks.extend([("dependent-48",37,48*8192),("permutation-48",38,48*8192)])
    if words:
        tasks.extend([("word-stats-separate",40,size//4),("word-stats-together",41,size//4)])
    tasks.extend([("fill-bytes",18,size),("uniform-bytes",19,size)])
    return tasks


def verify_isolation(report,group):
    keys=set(group["programs"])
    expected={"jal","c","tuned"} if report["cc"] else {"jal"}
    if "previous" in report:
        if not report.get("same_source"):
            raise ValueError("different sources in isolated run")
        expected.add("previous")
    if report["version"] not in (4,5,6,7) or keys!=expected or len(keys)<2:
        raise ValueError("incomplete isolated comparison")
    tasks=kernel_tasks(group["input"]["size"],sweeps=report["version"]>=5,
                       walks=report["version"]>=6,words=report["version"]>=7)
    verify_schedule(report,group,tasks)


def verify_schedule(report,group,tasks):
    isolation=group["isolation"]
    keys=set(group["programs"])
    rounds=report["rounds"]
    if [(r["name"],r["items"]) for r in group["records"]]!=[(k,n) for k,_,n in tasks]:
        raise ValueError("incomplete or reordered kernel list")
    if (isolation["schedule"]!=list(run_order(keys,report["seed"],rounds))
            or isolation["fault_counter"] not in ("ri_pageins","majflt")):
        raise ValueError("invalid process schedule or counter")
    for rec,(name,op,n) in zip(group["records"],tasks):
        for field,mult in (("warmup",report["warmup"]),("samples",1)):
            rows=rec[field]
            if [r["trial"] for r in rows]!=[i for i in range(rounds) for _ in range(mult)]:
                raise ValueError("missing isolated trial for "+rec["name"])
        # Reconstruct the exact order of warm and timed inputs, including
        # the effects of earlier mutations on the shared buffer.
        rng=random.Random(f"{report['seed']}-isolated-{name}")
        warm=iter(rec["warmup"])
        packet=kernel_packet(op,n)
        for row in rec["samples"]:
            for _ in range(report["warmup"]):
                if next(warm)["packet"]!=packet(rng).hex():
                    raise ValueError("changed warmup input for "+name)
            if row["packet"]!=packet(rng).hex():
                raise ValueError("changed timed input for "+name)
            m=row["memory"]
            if set(m)!=keys or any(len(v)!=3 or any(type(i)!=int or i<0 for i in v) for v in m.values()):
                raise ValueError("invalid child memory reading for "+rec["name"])
    faults={key:sum(row["memory"][key][0] for rec in group["records"]
                    for row in rec["samples"]) for key in sorted(keys)}
    print(isolation["fault_counter"],"during measured requests",faults,flush=True)


def kernels(folder,args,label,dataset):
    size=dataset["size"]
    out=dict(input={k:v for k,v in dataset.items() if k!="path"},records=[])
    ahead,unroll=args.ahead,args.unroll
    if args.pilot:
        out["pilot"],ahead,unroll=pilot(folder,args,dataset)
    paths,out["programs"]=compile_native(folder,args,"kernels",size,ahead,unroll)
    print(label,size,dataset["sha256"],flush=True)
    tasks=kernel_tasks(size,legacy_sqrt="previous" in paths and not args.same_source)
    if args.isolated:
        return isolated_kernels(paths,args,dataset,tasks,out)
    with contextlib.ExitStack() as stack:
        procs={k:stack.enter_context(session(p,dataset)) for k,p in paths.items()}
        for name,op,n in tasks:
            active={k:v for k,v in paths.items() if k!="previous"
                    or args.same_source or op not in (4,12,17)}
            if args.previous_only and "previous" not in active:
                continue
            out["records"].append(measure(args,active,"kernels",name,n,kernel_packet(op,n),
                                          procs,check=verify_output,
                                          prepare=prepare_uniform if op==19 else None))
    return out


def primes(folder,args):
    paths,programs=compile_native(folder,args,"primes",0,0,0)
    # Give optimized C the identical packed bytes, compiled into its image.
    # A byte array avoids C trigraphs, long string limits and escape ambiguity.
    literal=re.search(rb'\b_ranks\s*=\s*(".*?")\s*;',args.stdlib.read_bytes())
    if literal:
        data=json.loads(literal[1]).encode("ascii")
        if len(data)!=28692 or not all(35<=x<=126 for x in data):
            raise ValueError("unexpected prime rank encoding")
        (folder/"prime-directory.inc").write_text("".join(
            ",".join(map(str,data[i:i+48]))+",\n" for i in range(0,len(data),48)))
        flags=FLAGS+["-DPRIME","-DTUNED","-DPRIME_DIRECTORY"]
        src=HERE/"reference.c"
        dest=folder/"primes-directory"
        sp.run([args.cc,*flags,"-I",folder,src,"-o",dest],check=True)
        paths["directory"]=dest
        programs["directory"]={**metadata(dest),"source":metadata(src)["sha256"],
                               "flags":flags,"table_bytes":len(data),"table_sha256":sha(data)}
    records=[]
    packet=lambda n,count: struct.pack("<II",n,count)
    records.append(measure(args,paths,"primes","prime-cold",1,
                           lambda _:packet(0xffffffff,1),warm=0))
    for name,count,flags in [("uniform",1,0),("cluster",64,0),("batch",64,0x80000000),
                             ("spread",64,0x40000000)]:
        records.append(measure(args,paths,"primes","prime-cold-"+name,count,
                               lambda r:packet(r.randrange(1<<24,1<<32),count|flags),warm=0))
    # Separate first-use page construction from repeated queries.
    records.append(measure(args,paths,"primes","prime-cold-window",768,
                           lambda r:packet(0xffffffff-r.randrange(1<<30),768|0x80000000),warm=0))
    records.append(measure(args,paths,"primes","build-rank-index",16777216,
                           lambda _:packet(16777215,0),warm=0))
    with contextlib.ExitStack() as stack:
        procs={k:stack.enter_context(session(p)) for k,p in paths.items()}
        for p in procs.values():
            if send(p,packet(0xffffffff,1))[0]!=203280221:
                raise ValueError("wrong prime count at UINT32_MAX")
        # Separate uncorrelated counts, unseen clusters and cache reuse.
        # The long hot runs compare implementations with page
        # directories. A scalar sieve without that cache is timed above
        # and on every fresh or scattered request.
        for name,top,count,flags,repeats,window in [
            ("prime-spread",0xffffffff,64,0x40000000,1,1<<32),
            ("prime-fresh",0xffffffff,64,0,1,1<<30),
            ("batch-fresh",0xffffffff,64,0x80000000,1,1<<30),
            ("prime-8m",8000000,512,0,64,65536),("prime-100m",100000000,256,0,128,65536),
            ("prime-1b",1000000000,128,0,256,65536),("prime-high",0xffffffff,64,0,512,65536),
            ("prime-batch",0xffffffff,64,0x80000000,512,65536),
            ("prime-window-512",0xfc00ffff,512,0x80000000,128,65536),
            ("prime-window-640",0xef00ffff,640,0x80000000,128,65536),
            ("prime-window-768",0xdd00ffff,768,0x80000000,128,65536),
            ("prime-window-850",0xcb00ffff,850,0x80000000,128,65536),
            ("prime-window-900",0xba00ffff,900,0x80000000,128,65536),
            ("prime-window-1024",0xe100ffff,1024,0x80000000,128,65536),
            ("indexed-high",0xffffffff,64,0,512,65536),
            ("indexed-spread",0xffffffff,64,0x40000000,1,1<<32)
        ]:
            if name=="indexed-high":
                for p in procs.values():
                    if send(p,packet(16777215,0))[0]!=16777215:
                        raise ValueError("rank preparation failed")
            def command(rng):
                return packet(top-rng.randrange(window),count|flags|((repeats-1)<<16))
            active=paths if repeats==1 else {k:v for k,v in paths.items() if k!="c"}
            records.append(measure(args,active,"primes",name,count*repeats,command,procs))
    return dict(programs=programs,records=records)


def full_index(folder,args):
    trials=None
    ahead,unroll=args.ahead,args.unroll
    if args.pilot and args.only=="index":
        trials,ahead,unroll=pilot(folder,args,None)
    paths,programs=compile_native(folder,args,"index",0,ahead,unroll)
    def packet(op,seed=0,n=1):
        return struct.pack("<BII",op,seed,n)
    def digest(p,request):
        op,seed,n=struct.unpack("<BII",request)
        if op==1:
            return send(p,packet(6,seed))[0]
        if op in (3,9):
            return send(p,packet(5,seed,n))[0]
    def fill(p,request):
        _,seed,n=struct.unpack("<BII",request)
        x=((n-1+seed)*0x9e3779b9)&0xffffffff
        y=((x^(x>>16))*0x85ebca6b)&0xffffffff
        if send(p,packet(2,seed,n))[0]!=(y^(y>>13)):
            raise ValueError("index key generation mismatch")
    if args.only=="batches":
        # First request after generating the keys, no pre-existing index.
        # Time the complete countMany operation. Hash every output outside it.
        records=[measure(args,paths,"batches",f"direct-batch-{n}",n,kernel_packet(9,n),
                         warm=0,check=digest,prepare=fill) for n in (131072,1048576,4194304)]
        return dict(programs=programs,records=records)
    cold=measure(args,paths,"index","full-index-build",1<<32,kernel_packet(1,1),warm=0,check=digest)
    if any(row["outputs"]["jal"][0]!=203280221 for row in cold["samples"]):
        raise ValueError("incorrect full index")
    records=[cold]
    with contextlib.ExitStack() as stack:
        procs={k:stack.enter_context(session(p)) for k,p in paths.items()}
        for p in procs.values():
            if send(p,packet(1))[0]!=203280221:
                raise ValueError("index initialization failed")
        probes=[0,1,2,3,63,64,65,127,128,129,0x7fffffff,0x80000000,0xffffffff]
        rng=random.Random(args.seed)
        for i in range(2048):
            probes.append(rng.getrandbits(32))
            boundary=rng.randrange(1,8192)<<19
            probes.extend([boundary-1,boundary,boundary+1])
        for n in probes:
            if len({send(p,packet(7,n))[0] for p in procs.values()})!=1:
                raise ValueError("prime index mismatch at "+str(n))
        for op,name in [(4,"full-index-scalar"),(8,"full-index-hinted"),(3,"full-index-batch")]:
            records.append(measure(args,paths,"index",name,4194304,kernel_packet(op,4194304),
                                   procs,check=digest,prepare=fill))
    group=dict(programs=programs,records=records,probes=len(probes))
    if trials is not None:
        group["pilot"]=trials
    return group


def solvers(folder,args,kind):
    paths,programs=compile_native(folder,args,kind,0,0,0)
    tasks={
        "solvers":[("quadratic",50000),("degree-8",512),("binomial-128",256),
                   ("system-2x2",5000),("system-3x3",2048),("degree-128",8),
                   ("system-16x16",64),("complex-2x2",1024),("binomial-4096",128),
                   ("degree-512",1),("degree-1024",1),("degree-4096",1),
                   ("quadratic-varied",524325),("trinomial-4094",128),("trinomial-4096",128)],
        "automatic":[("auto-circle",1024),("auto-cycle",512),("auto-separate",384),
                     ("auto-coupled",512),("auto-general",4)]
    }
    records=[]
    with session(paths["jal"]) as p:
        for op,(name,n) in enumerate(tasks[kind],1):
            records.append(measure(args,paths,kind,name,n,kernel_packet(op,n),{"jal":p}))
    return dict(programs=programs,records=records)


def byte_totals(group):
    """Remove the independent seeds before comparing different loop shapes."""
    ops={"sum-bytes":5, "popcount-bytes":1, "stats-separate":27, "stats-together":28,
         "word-stats-separate":40, "word-stats-together":41}
    totals={}
    mask=(1<<32)-1
    for rec in group["records"]:
        name=rec["name"]
        if name not in ops:
            continue
        for row in rec["samples"]+rec["warmup"]:
            op,seed,n=struct.unpack("<BII",bytes.fromhex(row["packet"]))
            value,extra=row["outputs"]["jal"]
            words=op in (40,41)
            if (op!=ops[name] or n!=rec["items"] or
                    "input" in group and n*(4 if words else 1)!=group["input"]["size"]):
                raise ValueError("wrong scan request "+name)
            numbers={"ones" if op==1 else "sum":(value-seed)&mask}
            if words:
                if (not isinstance(extra,str) or len(extra)!=24 or
                        any(d not in "0123456789abcdef" for d in extra)):
                    raise ValueError("missing word totals "+name)
                numbers={"words":(value-seed)&mask,
                         "ones":(int(extra[:8],16)-(seed^0xa5a5a5a5))&mask,
                         "leading":(int(extra[8:16],16)+seed+1)&mask,
                         "trailing":(int(extra[16:],16)-seed*31)&mask}
            if op in (27,28):
                if (not isinstance(extra,str) or len(extra)!=16 or
                        any(d not in "0123456789abcdef" for d in extra)):
                    raise ValueError("missing scan outputs "+name)
                numbers["ones"]=(int(extra[:8],16)-(seed^0xa5a5a5a5))&mask
                numbers["squares"]=(int(extra[8:],16)+seed+1)&mask
            for field,number in numbers.items():
                if totals.setdefault(field,number)!=number:
                    raise ValueError("inconsistent "+field+" for "+name)
    return totals


def check_reads(report, group, data, offset, size):
    """Recompute addresses directly, without the resident key or chain arrays."""
    def gather_index(i):
        a = i * 0x9e3779b9 % (1 << 32)
        b = (a ^ (a >> 16)) * 0x85ebca6b % (1 << 32)
        return offset + (b ^ (b >> 13)) % size

    def permutation(i):
        a = i * 0x9e3779b9 % (1 << 24)
        b = (a ^ (a >> 13)) * 0x85ebca6b % (1 << 24)
        return b ^ (b >> 11)

    spec = {"gather": (6, 4194304), "dependent-byte": (15, 262144),
            "permutation-chase": (7, 262144), "dependent-48": (37, 48*8192),
            "permutation-48": (38, 48*8192)}
    # Every gather adds the same data to a different initial sum. For
    # dependent reads the seed changes the whole address sequence.
    total = sum(data[gather_index(i)] for i in range(spec["gather"][1]))
    counts = Counter()
    for trial in group.get("trials", [group]):
        names = {r["name"] for r in trial["records"]}
        if not {"gather", "dependent-byte"} <= names:
            raise ValueError("missing random read measurement")
        for rec in trial["records"]:
            name = rec["name"]
            if name not in spec:
                continue
            for row in rec["warmup"] + rec["samples"]:
                op, seed, n = struct.unpack("<BII", bytes.fromhex(row["packet"]))
                if (op, n) != spec[name] or n != rec["items"]:
                    raise ValueError("wrong random read request " + name)
                extra = None
                if op in (37,38):
                    results = []
                    for j in range(48):
                        v = (seed+0x9e3779b9*j) & 0xffffffff
                        if op==38:
                            v = permutation(v+n//48)
                        else:
                            for _ in range(n//48):
                                byte = data[offset + v % size]
                                v = ((1664525*v+1013904223)&0xffffffff)^byte
                        results.append(v)
                    expected = (seed+sum(results)) & 0xffffffff
                    extra = "".join("%08x"%v for v in results)
                elif op == 6:
                    expected = (seed + total) % (1 << 32)
                elif op == 7:
                    # The initialized successor of permute(i) is permute(i+1).
                    expected = permutation(seed + n)
                else:
                    expected = seed
                    for _ in range(n):
                        byte = data[offset + expected % size]
                        expected = (1664525 * expected + 1013904223) % (1 << 32) ^ byte
                if any(tuple(v) != (expected, extra) for v in row["outputs"].values()):
                    raise ValueError("independent random read mismatch " + name)
                counts[name] += 1
    if report["version"] >= 2 and "pilot" in group:
        rng = random.Random(report["seed"] + 27)
        expected = [(rng.getrandbits(32) + total) % (1 << 32) for _ in range(7)]
        for candidate in group["pilot"]:
            if candidate["outputs"] != expected:
                raise ValueError("independent prefetch pilot mismatch")
            counts["pilot"] += len(expected)
    return dict(counts)


def check_bytes(report,entry):
    # This optional independent check is outside every timed process.
    label,sep,path=entry.partition("=")
    if not sep or not path or label not in report["groups"]:
        raise ValueError("use --input LABEL=FILE for a measured dataset")
    dataset=dataset_info(label,Path(path),None)
    group=report["groups"][label]
    if {k:v for k,v in dataset.items() if k!="path"}!=group.get("input"):
        raise ValueError("dataset changed "+label)
    counts=Counter()
    trials=group.get("trials",[group])
    with_words=any(rec["name"]=="word-stats-separate" for trial in trials for rec in trial["records"])
    total=leading=trailing=0
    for block in chunks(dataset):
        counts.update(block)
        if with_words:
            # Decode the original file independently, including the all-
            # zero word. The inputs are whole MiB and blocks are aligned.
            for (value,) in struct.iter_unpack("<I",block):
                total+=value
                leading+=32-value.bit_length()
                trailing+=(value&-value).bit_length()-1 if value else 32
    expected={key:sum(f(v)*count for v,count in counts.items())&0xffffffff
              for key,f in (("sum",lambda v:v), ("ones",lambda v:bin(v).count("1")),
                            ("squares",lambda v:v*v))}
    if with_words:
        expected.update(words=total&0xffffffff,leading=leading&0xffffffff,trailing=trailing&0xffffffff)
    if not trials:
        raise ValueError("no measurements "+label)
    for trial in trials:
        totals=byte_totals({**trial,"input":group["input"]})
        if not {"sum","ones"}<=totals.keys() or any(expected[k]!=v for k,v in totals.items()):
            raise ValueError("independent scan mismatch "+label)
    print(label,"independent histogram",totals,flush=True)
    with dataset["path"].open("rb") as f, mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ) as data:
        checked=check_reads(report,group,data,dataset["offset"],dataset["size"])
    print(label,"independent random reads",checked,flush=True)


def verify_index(report, group):
    # Recreate the command stream, including the generator advances for
    # the balanced order. Timed samples and held-out pilot keys must differ.
    expected=[("full-index-build",1),("full-index-scalar",4),
              ("full-index-hinted",8),("full-index-batch",3)]
    if [r["name"] for r in group["records"]]!=[name for name,_ in expected]:
        raise ValueError("incomplete index measurements")
    if group.get("probes")!=13+2048*4:
        raise ValueError("incomplete full-index checks")
    pilot_keys=set()
    if "pilot" in group:
        rng=random.Random(report["seed"]+27)
        pilot_keys={rng.getrandbits(32) for _ in range(7)}
    for rec,(name,op) in zip(group["records"],expected):
        n=1 if op==1 else 4194304
        if rec["items"]!=(1<<32 if op==1 else n):
            raise ValueError("wrong index length "+name)
        rng=random.Random(f"{report['seed']}-index-{name}")
        order=list(group["programs"])
        if not order:
            raise ValueError("no index programs")
        for i,row in enumerate(rec["warmup"]+rec["samples"]):
            if i%len(order)==0:
                rng.shuffle(order)
            packet=kernel_packet(op,n)(rng)
            _,key,_=struct.unpack("<BII",packet)
            if row["packet"]!=packet.hex() or (op!=1 and key in pilot_keys):
                raise ValueError("wrong index input "+name)
            value,extra=row["outputs"]["jal"]
            if ((op==3 and value!=n) or (op in (1,3))!=(extra is not None)
                    or extra is not None and not 0<=extra<=0xffffffff):
                raise ValueError("wrong index checksum "+name)


def verify(report,check_isolation=verify_isolation):
    if not report["groups"] or report["rounds"]<1 or report["warmup"]<0:
        raise ValueError("no valid measurements")
    if report.get("version") in (4,5,6,7) and report.get("isolated") is not True:
        raise ValueError("missing process isolation marker")
    for label,group in report["groups"].items():
        if bool(report.get("isolated"))!=("isolation" in group):
            raise ValueError("inconsistent isolated run metadata")
        if "isolation" in group:
            check_isolation(report,group)
        if report.get("same_source") and "previous" in group["programs"]:
            prior=group["programs"]["previous"]
            current=group["programs"]["jal"]
            if not prior["source"] or prior["source"]!=current["source"] or prior["target"]!=current["target"]:
                raise ValueError("previous source or target differs "+label)
        if label=="index" and "input" not in group:
            verify_index(report,group)
        if "pilot" in group:
            trials=group["pilot"]
            for trial in trials:
                if (len(trial["ns"])!=7 or min(trial["ns"])<=0 or
                    trial["median"]!=statistics.median(trial["ns"][2:])):
                    raise ValueError("pilot timing mismatch "+label)
                if report["version"]>=2 and (len(trial["outputs"])!=7 or
                                              trial["outputs"]!=trials[0]["outputs"]):
                    raise ValueError("pilot results mismatch "+label)
            grid=INDEX_GRID if label=="index" and "input" not in group else PREFETCH_GRID
            if report["version"]>=2 and sorted((t["ahead"],t["unroll"]) for t in trials)!=grid:
                raise ValueError("incomplete pilot "+label)
            best=min(trials,key=lambda t:t["median"])
            flags=group["programs"]["tuned"]["flags"]
            if (f"-DAHEAD={best['ahead']}" not in flags or
                [f for f in flags if f.startswith("-DUNROLL=")]!=
                ([f"-DUNROLL={best['unroll']}"] if best["unroll"] else [])):
                raise ValueError("pilot selection mismatch "+label)
            if grid is INDEX_GRID:
                for name in ("c","tuned","tiled"):
                    expected=[f"-DAHEAD={best['ahead']}"]
                    if name!="c":
                        expected+=[f"-DUNROLL={best['unroll']}"]
                    actual=[f for f in group["programs"][name]["flags"]
                            if f.startswith(("-DAHEAD=","-DUNROLL="))]
                    if actual!=expected:
                        raise ValueError("index pilot selection mismatch "+name)
        if not group["records"] or len({r["name"] for r in group["records"]})!=len(group["records"]):
            raise ValueError("missing or duplicate measurement "+label)
        for rec in group["records"]:
            rows=rec["samples"]
            expected=set(group["programs"])
            if not report.get("same_source") and rec["name"] in ("arena","arena-start","float-sqrt"):
                expected.discard("previous")
            if label=="primes" and (rec["items"]==32768 or rec["name"].startswith("prime-window-")):
                expected.discard("c")
            warm=0 if (rec["name"].startswith(("prime-cold","direct-batch-")) or
                       rec["name"] in ("build-rank-index","full-index-build")) else report["warmup"]
            if "isolation" in group:
                warm*=report["rounds"]
            if (len(rows)!=report["rounds"] or len(rec["warmup"])!=warm or
                rec["summary"]!=stats(rows)):
                raise ValueError("summary mismatch "+rec["name"])
            for row in rows+rec["warmup"]:
                if (set(row["ns"])!=expected or set(row["ns"])!=set(row["outputs"]) or
                    len({tuple(x) for x in row["outputs"].values()})!=1 or
                    any(ns<=0 for ns in row["ns"].values())):
                    raise ValueError("mismatched results "+rec["name"])
                value,extra=row["outputs"]["jal"]
                if rec["name"] in OWNER_CASES and value!=owner_value(rec["name"],row["packet"]):
                    raise ValueError("owner result mismatch "+rec["name"])
                if rec["name"].startswith("prime-window-") or rec["name"]=="prime-cold-window":
                    cold=rec["name"]=="prime-cold-window"
                    count=768 if cold else int(rec["name"].rsplit("-",1)[-1])
                    repeats=1 if cold else 128
                    top,mode=struct.unpack("<II",bytes.fromhex(row["packet"]))
                    if (mode!=0x80000000+((repeats-1)<<16)+count or count*repeats!=rec["items"]
                            or top<(1<<24)+count*4591+65536):
                        raise ValueError("invalid prime window "+rec["name"])
                if rec["name"] in ("prime-cold","full-index-build") and value!=203280221:
                    raise ValueError("incorrect upper-end prime count")
                if rec["name"].startswith("direct-batch-"):
                    op,_,size=struct.unpack("<BII",bytes.fromhex(row["packet"]))
                    if (op,size,value)!=(9,rec["items"],rec["items"]) or extra is None:
                        raise ValueError("incomplete one-shot countMany result")
                if rec["name"] in ("dependent-48","permutation-48"):
                    op,seed,size=struct.unpack("<BII",bytes.fromhex(row["packet"]))
                    want=37 if rec["name"]=="dependent-48" else 38
                    if (op!=want or size!=48*8192 or rec["items"]!=size or
                            not isinstance(extra,str) or len(extra)!=48*8 or len(bytes.fromhex(extra))!=48*4 or
                            value!=(seed+sum(int(extra[i:i+8],16) for i in range(0,48*8,8)))&0xffffffff):
                        raise ValueError("invalid end values for independent walks")
                if rec["name"]=="fill-bytes" and extra!=0:
                    raise ValueError("wrong full-buffer fill")
                if rec["name"]=="uniform-bytes" and (value,extra)!=(0,1):
                    raise ValueError("uniform scan or last-byte mismatch failed")
        byte_totals(group)
        print(label,"verified",len(group["records"]),"measurements")


def summarize(paths):
    """Validate raw samples before dropping per-request detail for the repository."""
    runs={}
    for path in paths:
        raw=path.read_bytes()
        report=json.loads(raw)
        verify(report)
        if path.name in runs:
            raise ValueError("duplicate report name "+path.name)
        if runs:
            first=next(iter(runs.values()))
            for key in ("host","cpu","compiler","stdlib","driver_sha256"):
                if first.get(key)!=report.get(key):
                    raise ValueError("different "+key+" in "+path.name)
        report["raw_sha256"]=sha(raw)
        for group in report["groups"].values():
            if "pilot" in group:
                trials=group.pop("pilot")
                best=min(trials,key=lambda t:t["median"])
                group["pilot"]={k:best[k] for k in ("ahead","unroll","median")}
                group["pilot"]["candidates"]=len(trials)
            if "isolation" in group:
                usage={}
                for key in group["programs"]:
                    readings=[r["memory"][key] for rec in group["records"] for r in rec["samples"]]
                    rss=[v for row in readings for v in row[1:]]
                    usage[key]=dict(faults=sum(r[0] for r in readings),requests=len(readings),
                                    min_resident=min(rss),max_resident=max(rss))
                group["isolation"]["measured"]=usage
            for record in group["records"]:
                record["warmup"]=len(record["warmup"])
                record["samples"]=len(record["samples"])
        runs[path.name]=report
    return dict(time_unit="ns",paired="median(other / jal)",runs=runs)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compiler",type=Path,default=ROOT/"bin/jalc")
    parser.add_argument("--stdlib",type=Path,default=ROOT/"stdlib/Std.jalpkg")
    parser.add_argument("--previous",type=Path)
    parser.add_argument("--previous-stdlib",type=Path)
    parser.add_argument("--same-source",action="store_true",
                        help="build identical sources on a prior compiler with current Std interfaces")
    parser.add_argument("--previous-only",action="store_true",
                        help="compare two Jalium builds without loading either C process")
    parser.add_argument("--cc",default="clang")
    parser.add_argument("--rounds",type=int,default=15)
    parser.add_argument("--warmup",type=int,default=2)
    parser.add_argument("--seed",type=int,default=43267)
    parser.add_argument("--input",action="append",default=[],metavar="LABEL=FILE")
    parser.add_argument("--mib",type=int,default=64,help="synthetic input size if --input is omitted")
    parser.add_argument("--isolated",action="store_true",
                        help="one kernel process at a time, fresh processes and warmup per round")
    parser.add_argument("--pilot",action="store_true",help="select C prefetch parameters on separate samples")
    parser.add_argument("--ahead",type=int,help="C prefetch distance (kernels 160, index 224)")
    parser.add_argument("--unroll",type=int,default=8,choices=[0,4,8,16])
    parser.add_argument("--only",choices=["kernels","primes","solvers","index","batches"],
                        help="index and batches are opt-in. The full directory is 512 MiB per process")
    parser.add_argument("--output",type=Path)
    actions=parser.add_mutually_exclusive_group()
    actions.add_argument("--check",type=Path)
    actions.add_argument("--summarize",nargs="+",type=Path,metavar="REPORT")
    args=parser.parse_args()
    if args.check:
        report=json.loads(args.check.read_text())
        verify(report)
        for entry in args.input:
            check_bytes(report,entry)
        return
    if args.summarize:
        if not args.output:
            parser.error("--summarize needs --output")
        summary=summarize(args.summarize)
        with args.output.open("x") as f:
            json.dump(summary,f,indent=2)
            f.write("\n")
        return
    if args.isolated and (args.only!="kernels" and not (args.previous_only and args.only is None) or (args.previous and not args.same_source)):
        parser.error("--isolated requires --only kernels and identical sources for a previous build")
    if args.ahead is None:
        args.ahead=224 if args.only=="index" else 160
    args.tag=TAGS.get((platform.system(),platform.machine()))
    if not args.tag:
        parser.error("native macOS or Linux, ARM64 or x86-64 required")
    if bool(args.previous)!=bool(args.previous_stdlib):
        parser.error("supply --previous and --previous-stdlib together")
    if args.same_source and not args.previous:
        parser.error("--same-source needs a previous compiler and standard package")
    if args.previous_only:
        if not args.previous or args.only not in (None,"kernels") or args.pilot:
            parser.error("--previous-only needs the previous build, kernels and no C pilot")
        args.only="kernels"
    if args.rounds<1 or args.warmup<0 or not 1<=args.ahead<=2048:
        parser.error("invalid sample count or prefetch distance")
    if args.output and args.output.exists():
        parser.error("output already exists")
    cpu=platform.processor()
    if platform.system()=="Darwin":
        cpu=sp.check_output(["sysctl","-n","machdep.cpu.brand_string"],text=True).strip()
    elif Path("/proc/cpuinfo").exists():
        cpu=next((line.split(":",1)[-1].strip() for line in Path("/proc/cpuinfo").read_text().splitlines()
                  if line.startswith("model name")),cpu)
    report=dict(version=3,host=platform.platform(),cpu=cpu,cores=os.cpu_count(),
                driver_sha256=metadata(Path(__file__))["sha256"],
                python=platform.python_version(),
                cc=None if args.previous_only or args.only=="solvers" else sp.check_output([args.cc,"--version"],text=True).splitlines()[0],
                started=time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime()),seed=args.seed,
                compiler=metadata(args.compiler),stdlib=metadata(args.stdlib),
                rounds=args.rounds,warmup=args.warmup,groups={})
    if args.isolated:
        report.update(version=7,isolated=True)
    if args.previous:
        report.update(previous=metadata(args.previous),previous_stdlib=metadata(args.previous_stdlib),
                      same_source=args.same_source)
    print(report,flush=True)
    with tempfile.TemporaryDirectory(prefix="jal-numeric-") as tmp:
        folder=Path(tmp)
        if args.only in (None,"primes"):
            report["groups"]["primes"]=primes(folder,args)
        if args.only in (None,"solvers"):
            for name in ("solvers","automatic"):
                report["groups"][name]=solvers(folder,args,name)
        if args.only in ("index","batches"):
            report["groups"][args.only]=full_index(folder,args)
        if args.only in (None,"kernels"):
            for entry in args.input or ["synthetic="]:
                label,sep,path=entry.partition("=")
                if not label or not sep or label in report["groups"] or (not path and args.input):
                    parser.error("use unique LABEL=FILE inputs")
                data=dataset_info(label,Path(path) if path else None,args.mib)
                report["groups"][label]=kernels(folder,args,label,data)
    if metadata(args.compiler)!=report["compiler"] or metadata(args.stdlib)!=report["stdlib"]:
        raise RuntimeError("compiler or library changed during measurements")
    if args.previous and (metadata(args.previous)!=report["previous"] or
                          metadata(args.previous_stdlib)!=report["previous_stdlib"]):
        raise RuntimeError("previous build changed during measurements")
    report["finished"]=time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime())
    verify(report)
    if args.output:
        with args.output.open("x") as f:
            json.dump(report,f,separators=(",",":"))
            f.write("\n")


if __name__=="__main__":
    main()
