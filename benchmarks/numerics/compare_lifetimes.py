#!/usr/bin/env python3
"""Compare private temporary lifetimes with unrestricted, reusable and folded C."""
import argparse
from collections import Counter
import json
from pathlib import Path
import platform
import struct
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import compare

MASK = (1<<32)-1
NAMES = ("owned-range","arena-range","owned-input","arena-input")
RANGE = 800000


def build(folder,args,size):
    src = (HERE/"lifetimes.jal").read_bytes()
    paths,meta = compare.compile_native(folder,args,"kernels",size,0,0,source_bytes=src)
    reference = HERE/"lifetimes.c"
    for key in ("c","tuned","folded"):
        flags = compare.FLAGS+[f"-DSIZE={size}"]
        if key!="c":
            flags.append("-D"+key.upper())
        image = paths[key] = folder/key
        subprocess.run([args.cc,*flags,reference,"-o",image],check=True)
        meta[key] = dict(**compare.metadata(image),flags=flags,source=compare.metadata(reference)["sha256"])
    return paths,meta


def range_answer(n,seed):
    # Decompose the interval into aligned power-of-two blocks. This is
    # independent of the per-bit formula used by the native programs.
    result = seed
    while n:
        size = n&-n
        n -= size
        result += size*((n^seed)&-size)+size*(size-1)//2
    return result&MASK


def arena_answer(n,seed,last):
    value = seed
    for word in [8+((n-1)&31),last^seed]+[0]*63:
        value = (value*31+word)&MASK
    return value


def tasks(words):
    return [(name,op,RANGE if op<=2 else words) for op,name in enumerate(NAMES,1)]


def verify(report):
    if report.get("isolated") is not True or report.get("version")!=1 or not report.get("same_source"):
        raise ValueError("lifetimes require isolated processes")
    compare.verify(report,lambda r,g: compare.verify_schedule(r,g,tasks(g["input"]["size"]//4)))
    keys = {"jal","c","tuned","folded"}
    if report.get("previous"):
        keys.add("previous")
    for label,g in report["groups"].items():
        source = g["input"]
        words = source["size"]//4
        if (set(g["programs"])!=keys or len(bytes.fromhex(source["sha256"]))!=32 or
                not 0<=source['last']<=MASK or words&(words-1) or
                not compare.MIB<=4*words<=compare.GIB or 4*words!=source["size"] or
                [r["name"] for r in g["records"]]!=list(NAMES)):
            raise ValueError("invalid lifetime run "+label)
        for op,rec in enumerate(g["records"],1):
            n = RANGE if op<=2 else words
            stride = report["warmup"]
            for i,row in enumerate(rec["warmup"]+rec["samples"]):
                # Each process handles one trial in this order.
                repeat = i%stride if i<len(rec["warmup"]) else stride
                cmd,seed,size = struct.unpack("<BII",bytes.fromhex(row["packet"]))
                if (cmd,size,rec["items"])!=(op,n,n):
                    raise ValueError("invalid request "+label)
                result,after = row["outputs"]["jal"]
                if op<=2 and result!=range_answer(n,seed):
                    raise ValueError("wrong range sum "+label)
                if op in (1,3):
                    expected = n*(repeat+1)
                    if op==3:
                        expected += RANGE*(stride+1)
                else:
                    expected=arena_answer(n,seed,n-1 if op==2 else source["last"])
                if not 0<=expected<=MASK or after!=expected:
                    raise ValueError("incorrect lifetime or arena state "+label)


def check_data(report,entry):
    # Replay the sums without executing either kernel. Each output byte
    # contributes to the u32 addition even when the sum carries or wraps.
    label,sep,path = entry.partition("=")
    if not label or not sep or label not in report["groups"]:
        raise ValueError("use --input LABEL=FILE for a measured dataset")
    group = report["groups"][label]
    source = group["input"]
    ds = compare.dataset_info(label,Path(path) if path else None,source["size"]//compare.MIB)
    hist = [Counter() for _ in range(4)]
    for block in compare.chunks(ds):
        for b,counter in enumerate(hist):
            counter.update(block[b::4])
    if dict(**{k:v for k,v in ds.items() if k!="path"},last=int.from_bytes(block[-4:],"little"))!=source:
        raise ValueError("dataset changed "+label)
    count = 0
    for rec in group["records"][2:]:
        for row in rec["samples"]+rec["warmup"]:
            _,seed,_ = struct.unpack("<BII",bytes.fromhex(row["packet"]))
            total = seed
            for b,counter in enumerate(hist):
                digit = (seed>>(8*b))&255
                total += sum((digit^k)*v for k,v in counter.items())<<(8*b)
            if total&MASK!=row["outputs"]["jal"][0]:
                raise ValueError("mismatched input sum "+label)
            count += 1
    print(label,"independent input sums",count,flush=True)


def confirm(proc,request):
    # Issued after the timer. Check allocations and releases or all 65
    # arena words. The arithmetic checksum was already read on the clock.
    op = 5 if request[0] in (1,3) else 6
    return compare.send(proc,bytes([op])+request[1:])[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compiler",type=Path,default=compare.ROOT/"bin/jalc")
    parser.add_argument("--stdlib",type=Path,default=compare.ROOT/"stdlib/Std.jalpkg")
    parser.add_argument("--previous",type=Path)
    parser.add_argument("--previous-stdlib",type=Path)
    parser.add_argument("--input",action="append",metavar="LABEL=FILE")
    parser.add_argument("--mib",type=int,default=8)
    parser.add_argument("--cc",default="clang")
    parser.add_argument("--seed",type=int,default=6447)
    parser.add_argument("--rounds",type=int,default=11)
    parser.add_argument("--warmup",type=int,default=2)
    parser.add_argument("--output",type=Path)
    parser.add_argument("--check",type=Path)
    args = parser.parse_args()
    if args.check:
        report = json.loads(args.check.read_text())
        verify(report)
        for entry in args.input or [k+"=" for k,g in report["groups"].items() if g["input"].get("synthetic")]:
            check_data(report,entry)
        return
    if not args.output or args.output.exists():
        parser.error("specify an unused --output path")
    if bool(args.previous)!=bool(args.previous_stdlib) or args.rounds<1 or args.warmup<0:
        parser.error("pair both previous paths and use valid round counts")
    args.tag = compare.TAGS[platform.system(),platform.machine()]
    args.previous_only = args.same_source = True
    report = dict(version=1,isolated=True,host=platform.platform(),cc=subprocess.check_output(
        [args.cc,"--version"],text=True).splitlines()[0],same_source=True,
        seed=args.seed,warmup=args.warmup,rounds=args.rounds,groups={},
        compiler=compare.metadata(args.compiler),stdlib=compare.metadata(args.stdlib),
        driver=compare.sha(Path(__file__).read_bytes()+Path(compare.__file__).read_bytes()))
    if args.previous:
        report.update(previous=compare.metadata(args.previous),previous_stdlib=compare.metadata(args.previous_stdlib))
    for entry in args.input or ["synthetic="]:
        label,sep,path = entry.partition("=")
        if not sep or not label or label in report["groups"] or (not path and args.input):
            parser.error("use unique LABEL=FILE pairs")
        ds = compare.dataset_info(label,Path(path) if path else None,args.mib)
        words = ds["size"]//4
        if (1+args.warmup)*(words+RANGE)>=MASK:
            parser.error("use fewer warmups to avoid exhausting owner generations")
        for block in compare.chunks(ds):
            last = struct.unpack_from("<I",block,len(block)-4)[0]
        group = report["groups"][label] = dict(
            input=dict(**{k:v for k,v in ds.items() if k!="path"},last=last),records=[])
        print(label,ds["sha256"],flush=True)
        with tempfile.TemporaryDirectory(prefix="jal-life-") as tmp:
            paths,group["programs"] = build(Path(tmp),args,ds["size"])
            compare.isolated_kernels(paths,args,ds,tasks(words),group,check=confirm)

    verify(report)
    with args.output.open("x") as f:
        json.dump(report,f,indent=2)


if __name__=="__main__":
    main()
