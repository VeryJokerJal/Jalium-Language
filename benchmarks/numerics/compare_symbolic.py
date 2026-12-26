#!/usr/bin/env python3
"""Measure source-level equations with dynamic coefficients against specialized C."""
import argparse
import contextlib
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

CASES = [
    ("affine", 1048613, 1),
    ("square", 524325, 2),
    ("quadratic", 524325, 2),
    ("lines", 1048613, 2),
    ("sum-product", 524325, 4),
    ("triangle", 524325, 3)
]


SCENARIOS = ("mixed", "array", "periodic", "intersections")
INTERSECTIONS = [("circle-sum",524325,4), ("circle-difference",524325,4),
                 ("product-difference",524325,4)]


def tasks(scenario):
    return INTERSECTIONS if scenario=="intersections" else CASES


def source(scenario, trace):
    if scenario=="intersections":
        src = (HERE/"intersections.jal").read_bytes()
        return src.replace(b"// @coordinates ", b"") if trace else src
    src = (HERE/"symbolic.jal").read_bytes()
    pattern = b"raw = (seed+%i)*%2654435769;\n        j = raw^(raw>>16);"
    if src.count(pattern) != len(CASES) or src.count(b"3.0*r;") != 2:
        raise ValueError("unexpected input generator")
    if scenario == "array":
        src = src.replace(b"// @array ", b"").replace(pattern, b"j = data[i]+%seed;")
        # The product term uses the other half of the input word. It is
        # independent of the sum, so direct recovery is not possible.
        src = src.replace(b"3.0*r;", b"0.25+f64.cast(j>>16)/131072.0;")
    elif scenario == "periodic":
        src = src.replace(pattern, b"j = seed+%i;")
    if trace:
        src = src.replace(b"// @coordinates ", b"")
    return src


def build(folder, args, scenario, trace):
    folder.mkdir()
    src = source(scenario,trace)
    paths, metadata = {}, {}
    for label, compiler, stdlib in (("jal", args.compiler, args.stdlib),
                                    ("previous", args.previous, args.previous_stdlib)):
        if not compiler:
            continue
        package = stdlib.read_bytes()
        output = subprocess.run([compiler], input=b"S%d\n" % len(package)+package+args.tag+src,
                                stdout=subprocess.PIPE)
        if output.returncode:
            raise ValueError(output.stdout[:500])
        path = folder/label
        path.write_bytes(output.stdout)
        path.chmod(0o700)
        paths[label] = path
        metadata[label] = dict(**compare.metadata(path), source=compare.sha(src),
                               compiler=compare.metadata(compiler), stdlib=compare.metadata(stdlib),
                               target=args.tag.decode())
    if scenario=="intersections":
        reference,options,labels = HERE/"intersections.c",[],("tuned","direct")
    else:
        reference = HERE/"symbolic_reference.c"
        options = {"mixed":[], "array":["-DINPUT_ARRAY"], "periodic":["-DPERIODIC"]}[scenario]
        labels = ("tuned",) if scenario=="array" else ("tuned","shortcut")
    for label in labels:
        flags = compare.FLAGS + options + (["-DCOORDINATES"] if trace else [])
        if label=="direct":
            flags += ["-DDIRECT"]
        if label=="shortcut":
            flags += ["-DSHORTCUTS"]
        paths[label] = folder/label
        subprocess.run([args.cc,*flags,reference,"-lm","-o",paths[label]],check=True)
        metadata[label] = dict(**compare.metadata(paths[label]), flags=flags+["-lm"],
                               source=compare.metadata(reference)["sha256"])
    return paths,metadata


def coordinate_errors(lines,reference):
    # One positive and one negative x per sample. Sort the pairs by that
    # sign, keeping y with x. Nonzero finite values in this domain have
    # matching signs and exponents close enough for raw ULP distances.
    def pairs(words):
        values = [int(lo)+(int(hi)<<32) for lo,hi in zip(words[0::2],words[1::2])]
        a,b = values[:2],values[2:]
        if (a[0]^b[0])>>63 != 1 or any(v>>52&2047 in (0,2047) for v in values):
            raise ValueError(("missing opposite signs or nonnormal coordinate",values))
        return b+a if a[0]>>63 else a+b

    if lines[-1]!=reference[-1]:
        raise ValueError("coordinate checksum differs")
    return max(abs(a-b) for i in range(0,len(lines)-1,8)
               for a,b in zip(pairs(lines[i:i+8]),pairs(reference[i:i+8])))


def coordinates(paths,n,scenario):
    checks = {}
    for op,(name,_,width) in enumerate(tasks(scenario),1):
        packet = struct.pack("<BII",op,0,n)
        traces = {}
        for key,path in paths.items():
            raw = subprocess.check_output([path], input=packet)
            if raw[:1] != b"\x01":
                raise ValueError((name,key,"missing ready"))
            lines = raw[1:].splitlines()
            if len(lines) != 2*width*n+1:
                raise ValueError((name,key,"incomplete trace",len(lines)))
            # Order within a set is unspecified. Preserve the coordinates
            # of a pair together when sorting the two system solutions.
            if name in ('square','quadratic','sum-product'):
                for i in range(0,n*width*2,width*2):
                    if lines[i:i+width] > lines[i+width:i+2*width]:
                        lines[i:i+2*width] = lines[i+width:i+2*width]+lines[i:i+width]
            traces[key] = lines
        expected = traces["tuned"]
        errors = {}
        for key,lines in traces.items():
            if scenario=="intersections":
                errors[key] = coordinate_errors(lines,expected)
                if errors[key] > (0 if key=="jal" else 8):
                    raise ValueError((name,key,"ULP error",errors[key]))
            elif lines != expected:
                i = next(i for i in range(len(lines)) if lines[i]!=expected[i])
                raise ValueError((name,key,i//(2*width),i,lines[i],expected[i]))
        checks[name] = dict(count=n, values=width, sha256=compare.sha(b"\n".join(expected)))
        if errors:
            checks[name]["max_ulp"] = errors
        print(name, n, "coordinate sets checked",errors,flush=True)
    return checks


def verify(report):
    compare.verify(report)
    if not 1<=report["trace_count"]<=65536 or not report["groups"].keys()<=set(SCENARIOS):
        raise ValueError("invalid scenarios")
    for scenario,group in report["groups"].items():
        expected = {"jal","tuned"}
        if scenario!="array":
            expected.add("direct" if scenario=="intersections" else "shortcut")
        if report.get("previous"):
            expected.add("previous")
        if (set(group["programs"])!=expected or set(group["validation"])!=expected or
            len(group["records"])!=len(tasks(scenario))):
            raise ValueError("invalid programs "+scenario)
        for op,(name,count,width) in enumerate(tasks(scenario),1):
            check=group["coordinates"][name]
            if (check["count"]!=report["trace_count"] or check["values"]!=width or
                len(bytes.fromhex(check["sha256"]))!=32):
                raise ValueError("incomplete trace "+name)
            if scenario=="intersections":
                errors=check["max_ulp"]
                if (set(errors)!=expected or errors["jal"] or errors["tuned"] or
                    not all(type(e) is int and 0<=e<=8 for e in errors.values())):
                    raise ValueError("coordinate error "+name)
            rec=group["records"][op-1]
            if rec["name"]!=name or rec["items"]!=count:
                raise ValueError("incorrect case "+name)
            for row in rec["warmup"]+rec["samples"]:
                code,_,n=struct.unpack("<BII",bytes.fromhex(row["packet"]))
                if (code,n)!=(op,count):
                    raise ValueError("incorrect packet "+name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compiler",type=Path,default=compare.ROOT/"bin/jalc")
    parser.add_argument("--stdlib",type=Path,default=compare.ROOT/"stdlib/Std.jalpkg")
    parser.add_argument("--previous",type=Path)
    parser.add_argument("--previous-stdlib",type=Path)
    parser.add_argument("--cc",default="clang")
    parser.add_argument("--seed",type=int,default=9383)
    parser.add_argument("--warmup",type=int,default=3)
    parser.add_argument("--rounds",type=int,default=21)
    parser.add_argument("--trace-count",type=int,default=65536)
    parser.add_argument("--output",type=Path)
    parser.add_argument("--scenario",choices=SCENARIOS+("all",),default="all")
    actions=parser.add_mutually_exclusive_group()
    actions.add_argument("--check",type=Path)
    actions.add_argument("--summarize",nargs="+",type=Path)
    args = parser.parse_args()
    if args.check:
        verify(json.loads(args.check.read_text()))
        return
    if args.output and args.output.exists():
        parser.error("output already exists")
    if args.summarize:
        if not args.output:
            parser.error("--summarize needs --output")
        for path in args.summarize:
            verify(json.loads(path.read_text()))
        args.output.write_text(json.dumps(compare.summarize(args.summarize),indent=2)+"\n")
        return
    if bool(args.previous) != bool(args.previous_stdlib):
        parser.error("supply both --previous and --previous-stdlib")
    if args.warmup < 0 or args.rounds < 1 or not 1<=args.trace_count<=65536:
        parser.error("invalid repetition count")
    args.tag = compare.TAGS[(platform.system(),platform.machine())]
    cpu=platform.processor()
    if platform.system()=="Darwin":
        cpu=subprocess.check_output(["sysctl","-n","machdep.cpu.brand_string"],text=True).strip()
    report = dict(version=1,host=platform.platform(),cpu=cpu,cc=subprocess.check_output(
        [args.cc,"--version"],text=True).splitlines()[0],seed=args.seed,
        warmup=args.warmup,rounds=args.rounds,trace_count=args.trace_count,
        driver_sha256=compare.sha(Path(__file__).read_bytes()+Path(compare.__file__).read_bytes()),
        compiler=compare.metadata(args.compiler),stdlib=compare.metadata(args.stdlib),groups={})
    if args.previous:
        report["previous"]=dict(compiler=compare.metadata(args.previous),
                                stdlib=compare.metadata(args.previous_stdlib))
    for scenario in SCENARIOS if args.scenario=="all" else [args.scenario]:
        print(scenario,flush=True)
        group = report["groups"][scenario] = dict(records=[])
        with tempfile.TemporaryDirectory(prefix="jal-equations-") as temp:
            folder = Path(temp)
            trace,group["validation"] = build(folder/"coordinates",args,scenario,True)
            group["coordinates"] = coordinates(trace,args.trace_count,scenario)
            paths,group["programs"] = build(folder/"timed",args,scenario,False)
            with contextlib.ExitStack() as suite:
                procs = {key:suite.enter_context(compare.session(path)) for key,path in paths.items()}
                for op,(name,n,_) in enumerate(tasks(scenario),1):
                    result = compare.measure(args,paths,scenario,name,n,compare.kernel_packet(op,n),procs)
                    group["records"].append(result)
    verify(report)
    if args.output:
        args.output.write_text(json.dumps(report,indent=2)+"\n")


if __name__=="__main__":
    main()
