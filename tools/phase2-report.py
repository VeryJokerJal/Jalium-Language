"""Collect observed M17 evidence. Missing evidence is never promoted to a pass."""
import argparse, base64, csv, hashlib, io, itertools, json, os, re, runpy, subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
shared = runpy.run_path(str(ROOT/"tools/release-stdlib.py"))
tags = shared["TARGETS"]
desktop = [t for t in tags if t not in ("macos-system","wasm32")]
platforms = desktop + ["wasm32","ios-arm64","android-arm64","android-x64"]
apps = ["documents","timeline","frames","orders"]
variants = ["debug","release"]
modes = ["self","system"]
report = ROOT/"docs/stdlib-m17-measurements.json"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def require(value, detail):
    if not value:
        raise ValueError(detail)


def sources():
    folder = ROOT/"examples"
    parts = (folder/"orders/server.jalproj").read_text().splitlines()
    return dict(documents=(folder/"documents.jal").read_bytes(), timeline=(folder/"timeline.jal").read_bytes(),
                frames=(folder/"phase2/frames.jal").read_bytes(),
                orders=b"\n".join((folder/"orders"/p).read_bytes() for p in parts))


def runner(tcp):
    paths = ["examples/phase2/run.mjs","web/console.mjs","web/system.mjs"]
    if tcp:
        paths.extend(["web/tcp.mjs","tools/node-tcp.mjs"])
    return {Path(p).name:(ROOT/p).read_bytes() for p in paths}


def identities():
    paths = ["bin/jalc","bin/jalc.wasm","bin/jalc.j0","bin/j0.wasm","stdlib/Std.jalpkg","stdlib/Std.UI.jalpkg",
             "stdlib/Std.index.json","stdlib/Std.UI.index.json"]
    for part in ["bin/hosts/*/jalc*","bin/ui/*-*/*","compiler/self/*.jal","examples/phase2/*",
                 "ui/web/*.wasm","ui/web/*.mjs","ui/web/*.html","tools/ui-package.mjs","tools/ui-windows.mjs","ui/mobile/*","ui/native/*","tools/node-tcp.mjs","web/*.mjs"]:
        paths.extend(p.relative_to(ROOT).as_posix() for p in ROOT.glob(part) if p.is_file() and not p.name.startswith(".") and p.name!="atlas.bin")
    return {p:sha((ROOT/p).read_bytes()) for p in sorted(paths)}


def performance(path, compiler):
    text = path.read_text()
    require("compiler_sha256 "+compiler in text and "lines 100000 " in text and text.count("matched separate full builds")==2,path)
    rows = []
    for line in text.splitlines():
        if line.startswith(("median_ms ","edit_median_ms ","under_limit_ms ")):
            words = line.replace("edit_median_ms","median_ms").replace("edit_p95_ms","p95_ms").split()
            row = {k:float(v) if "." in v else int(v) for k,v in zip(words[::2],words[1::2])}
            if "median_ms" in row:
                rows.append(row)
            else:
                rows[-1].update(row)
    require(len(rows)==3 and [r["under_limit_ms"] for r in rows]==[100,10,100] and
            all(r["trials"]==100 for r in rows),path)
    return dict(sourceSha256=text.split("source_sha256 ")[1].split()[0],
                **dict(zip(["full","local","publicType"],rows)),raw=text.splitlines())


def collect(folder):
    def read(path):
        return json.loads((folder/path).read_bytes())
    def lines(path):
        return (folder/path).read_text().splitlines()
    pkg = identities()
    data = dict(version="M17-rc",releaseGate="blocked",limitBytes=10000,
                platform=read("m13-refresh")["platform"],node=read("m13-refresh")["node"],
                compilerHost="macos-arm64",sha256=pkg,
                examples={k:sha(v) for k,v in sources().items()},images=read("images/images.json"),
                rebuilds=read("images/hosts.json"),suite=read("suite/results.json"),
                timings={t:performance(folder/"perf"/(t+".log"),pkg["bin/jalc"]) for t in tags},
                runtime=read("runtime.json"),metalTrace=read("profile.json"),edgePrism=read("prism.json"),
                edgeTouch=read("m17touch/edge.json"),browserTests=lines("wlog"),
                http=lines("net-containers"),fixtures={},pages={},deep={},coreRefresh=read("m13-refresh"),
                independent=[lines("stdlog")[-1],lines("re-ui")[-1]])
    for item in data["suite"].values():
        item["command"]=[Path(c).name if c.startswith("/") else c for c in item["command"]]
    require(len(data["suite"])>=30 and not any(r["exit"] for r in data["suite"].values()),"regression")
    require(len(data["browserTests"])==4 and all(s.startswith("ok ") for s in data["browserTests"]),"browser")
    require(all(s.startswith("ok ") for s in data["independent"]) and len(data["http"])==2,"packaging")
    require(data["coreRefresh"]["sha256"]["stdlib/Std.jalpkg"]==pkg["stdlib/Std.jalpkg"],"core")
    if (folder/"mobile").is_dir():
        runpy.run_path(str(ROOT/"tests/stdlib-release.py"))["check"](folder/"mobile")
        data["mobile"] = {p.name:dict(bytes=p.stat().st_size,sha256=sha(p.read_bytes()))
                          for p in sorted((folder/"mobile").iterdir()) if p.name!="SHA256SUMS"}
        require(len(data["mobile"])==12,"expected 12 mobile artifacts")
        data["simulators"] = [json.loads(p.read_bytes()) for p in sorted(folder.glob("*/result.json"))]
    common = False
    for host in desktop:
        path = folder/"deep-hosts"/(host+".log")
        if path.exists():
            result = path.read_text().splitlines()
            if result and "unchanged project file list" in result[-1] and any(
                    host+" simulated seed, two self-rebuilds" in s for s in result):
                data["deep"][host]=result[-5:]
                common |= "available native samples" in result[-1] and any("worker full builds" in s for s in result)
    data["commonSuite"] = common
    for p in sorted((folder/"images").iterdir()):
        if p.suffix in (".in",".out"):
            data["fixtures"][p.name]=base64.b64encode(p.read_bytes()).decode()
    require(len(data["fixtures"])==14,"fixtures")
    for typ,mode in itertools.product(variants,modes):
        name = typ+"-"+mode+".html"
        b = (folder/"web"/name).read_bytes()
        data["pages"][name] = dict(bytes=len(b),sha256=sha(b))
    for row in data["images"]:
        image = (folder/"images"/row["relative"]).read_bytes()
        require(sha(image)==row["sha256"] and len(image)==row["bytes"] and
                row["sourceSha256"]==data["examples"][row["app"]],row["relative"])
        require(set(row["simulations"])==set(desktop),row["relative"])
        for host in ["wasm32","linux-arm64","linux-x64"]:
            require(data["rebuilds"][host]["images"][row["relative"]]["sha256"]==row["sha256"],host)
        files = {Path(row["relative"]).name:image}
        if row["target"]=="wasm32":
            files.update(runner(row["app"]=="orders"))
        zip_data = shared["archive"](files,[] if row["target"]=="wasm32" else list(files))
        row.update(installed=sum(map(len,files.values())),deliveryZip=len(zip_data),zipSha256=sha(zip_data),
                   unpackedWithChecksum=sum(map(len,files.values()))+len(shared["checksums"](files)))
    data["gates"] = {
        "release":"blocked",
        "allTargetsAndTwoModes":"unverified",
        "unassisted180sPerApp":"unverified",
        "sizeLimit":"failed" if any(r["installed"]>data["limitBytes"] or r["deliveryZip"]>data["limitBytes"]
                                    for r in data["images"] if r["type"]=="release") else "unverified",
        "zeroIntermediateFiles":"failed-mobile-object-files",
        "deviceSignaturesAndHardware":"unverified",
        "allProcessTreeMemory":"unverified",
        "compilerProcessOnly":"passed" if all(r["accepted"]>=95 and r["peak_bytes"]<=32*1024**2 and
             r.get("idle_bytes",0)<=8*1024**2 for t in data["timings"].values()
             for r in [t["full"],t["local"],t["publicType"]]) else "failed",
    }
    return data


def tables(data):
    index = {(r["target"],r["app"],r["type"]):r for r in data["images"]}
    require(len(index)==len(data["images"])==64,"expected 64 unique outputs")
    paths,rows = [],[]
    for host,target in itertools.product(platforms,repeat=2):
        verified = target in tags and host in tags
        build = ({"macos-arm64":"native","linux-arm64":"container","linux-x64":"translated-container",
                  "wasm32":"offline-edge"}.get(host,"isa") if verified else "unverified")
        paths.append([host,target,build,"macos-arm64" if verified and host=="macos-arm64" else "unverified"])
        for app,mode in itertools.product(apps,modes):
            out = target
            runtime = {"macos-arm64":"native","linux-arm64":"container","linux-x64":"translated-container",
                       "wasm32":"node-jspi" if app=="orders" else "offline-edge"}.get(target,"isa")
            if mode=="system":
                if target.startswith("macos-"):
                    out="macos-system"
                    runtime="osascript" if target=="macos-arm64" else "unverified"
                elif target!="wasm32" or app in ("orders","frames"):
                    out=None
            reason = []
            if target not in tags:
                reason.append("mobile-target")
            if host not in tags:
                reason.append("mobile-host")
            if not out and target in tags:
                reason.append("no-separate-system-implementation")
            if build=="isa" or runtime=="isa":
                reason.append("simulated")
            if app in ("documents","timeline") and target in desktop:
                reason.append("cli-only")
            if target=="wasm32" and app=="orders":
                reason.append("browser-no-listener")
            if target=="wasm32" and app in ("documents","timeline","frames"):
                reason.append("shared-web-bundle")
            active = verified and out is not None
            values = []
            for typ in variants:
                r = index[out,app,typ] if active else None
                if not r:
                    values.extend([""]*7)
                    continue
                size,zip_size = r["installed"],r["deliveryZip"]
                total = max(size,zip_size)
                page = data["pages"][typ+"-"+mode+".html"]["bytes"] if target=="wasm32" and app!="orders" else ""
                values.extend([r["relative"],r["bytes"],zip_size,size,r["unpackedWithChecksum"],page,"over" if total>data["limitBytes"] else "within"])
            rows.append([host,target,app,mode,data["examples"][app],build if active else "unverified",
                         runtime if active else "unverified",*values,"unverified",";".join(reason) or "manual-and-trace-pending"])
    def csv_bytes(header,items):
        f = io.StringIO()
        csv.writer(f,lineterminator="\n").writerows([header,*items])
        return f.getvalue().encode()
    sizes = [v+"_"+k for v in variants for k in ("file","image","zip","installed","with_checksums","shared_html","cli_size")]
    return {"paths.csv":csv_bytes(["host","target","compile","timing_host"],paths),
            "matrix.csv":csv_bytes(["host","target","app","mode","source_sha256","compile","runtime",
                                    *sizes,"manual_180s","limitations"],rows)}


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("evidence",type=Path)
    parser.add_argument("--draft",action="store_true")
    args = parser.parse_args()
    data = collect(args.evidence)
    if not args.draft:
        require(len(data["deep"])==6 and data["commonSuite"],"incomplete deep suite")
    tables(data)
    report.write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n")
    print("recorded",len(data["deep"]),"deep hosts and",len(data["images"]),"images")
