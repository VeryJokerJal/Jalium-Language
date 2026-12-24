"""Rebuild the M17 offline candidate from the measured toolchain, or verify it."""
import argparse, base64, io, json, os, runpy, subprocess, tempfile
from pathlib import Path
from zipfile import ZipFile

root = Path(__file__).resolve().parents[1]
p = runpy.run_path(str(root/"tools/phase2-report.py"))
shared = p["shared"]
archive, checksums = shared["archive"],shared["checksums"]
sha, require = p["sha"],p["require"]


def include(files, executables, library):
    with ZipFile(io.BytesIO(library)) as z:
        for item in z.infolist():
            name = item.filename
            if name in ("SHA256SUMS","README.md"):
                continue
            files[name] = z.read(name)
            if item.external_attr>>16 & 0o111:
                executables.add(name)


def source_kit(ui):
    files, executable = {},set()
    include(files,executable,ui)
    for folder in ["bootstrap","compiler","runtime","web","docs","stdlib","tests","tools","examples","benchmarks","gallery/works","bin/hosts"]:
        for f in (root/folder).rglob("*"):
            name = f.relative_to(root)
            if not f.is_file() or f.is_symlink() or any(s.startswith(".") or s=="__pycache__" for s in name.parts):
                continue
            if f.suffix not in ("",".txt",".json",".md",".sh",".py",".mjs",".js",".ps1",".S",".jas",".j0",".hex",
                                ".jal",".jalproj",".jalpkg",".cpp",".mm",".swift",".pbxproj",".html",".exe"):
                continue
            files[name.as_posix()] = f.read_bytes()
            if f.stat().st_mode & 0o111:
                executable.add(name.as_posix())
    products = ["jalc","jalc.j0","jalc.wasm","j0","j0-self","jas","j0.wasm"]
    if (root/"bin/jal-input").is_file():
        products.append("jal-input")
    for part in products:
        name = "bin/"+part
        files[name]=(root/name).read_bytes()
        if "." not in part:
            executable.add(name)
    # Keep all measured inputs even when the runtime kit only ships compiled shaders.
    for name in p["identities"]():
        if name not in files:
            files[name]=(root/name).read_bytes()
    files["README.md"] = (root/"README.md").read_bytes()
    files["START.md"] = (root/"docs/stdlib-m17.md").read_bytes()
    return archive(files,executable)


def applications(data, tmp):
    files = {k+".jal":v for k,v in p["sources"]().items()}
    for name,encoded in data["fixtures"].items():
        require(Path(name).name==name and name.endswith((".in",".out")),name)
        files[name]=base64.b64decode(encoded,validate=True)
    executable=set()
    for row in data["images"]:
        app,target,kind = row["app"],row["target"],row["type"]
        suffix = ".exe" if target.startswith("windows") else ".wasm" if target=="wasm32" else ""
        path = kind+"/"+target+"/"+app+suffix
        require(path==row["relative"],path)
        src = files[app+".jal"]
        require(sha(src)==row["sourceSha256"],app)
        selector = ("R" if kind=="release" else "") + p["tags"][target]
        image = subprocess.check_output([root/"bin/jalc"],input=selector.encode()+src)
        require(sha(image)==row["sha256"] and len(image)==row["bytes"],"image drift "+path)
        files[path]=image
        single={Path(path).name:image}
        if suffix==".wasm":
            single.update(p["runner"](app=="orders"))
        payload=archive(single,[] if suffix==".wasm" else list(single))
        require(sha(payload)==row["zipSha256"] and len(payload)==row["deliveryZip"],path)
        files["individual/"+path+".zip"]=payload
        if suffix!=".wasm":
            executable.add(path)
        else:
            (tmp/path).parent.mkdir(exist_ok=True,parents=True)
            (tmp/path).write_bytes(image)
    files.update({"host/"+name:content for name,content in p["runner"](True).items()})
    subprocess.run(["node","tools/phase2-web.mjs",tmp,tmp/"web"],check=True,cwd=root)
    for name,meta in data["pages"].items():
        b = (tmp/"web"/name).read_bytes()
        require(len(b)==meta["bytes"] and sha(b)==meta["sha256"],"page drift "+name)
        files["web/"+name]=b
    files["README.md"]=(root/"examples/phase2/README.md").read_bytes()
    return {"Jalium-Apps-M17.zip":archive(files,executable),
            "workbench.html":files["web/release-self.html"],
            "workbench-system.html":files["web/release-system.html"]}


def build():
    data = json.loads(p["report"].read_bytes())
    require(data["version"]=="M17-rc" and data["releaseGate"]=="blocked","candidate status")
    require(data["commonSuite"] and set(data["deep"])==set(p["desktop"]),"complete all six deep checks first")
    return assemble(data)


def assemble(data):
    require(p["identities"]()==data["sha256"],"Use the exact M17 SDK or collect new evidence")
    for name in ["stdlib","ui"]:
        subprocess.run(["node","tools/pack-"+name+".mjs","--check"],cwd=root,check=True)
    outputs=p["tables"](data)
    with tempfile.TemporaryDirectory(prefix="Jalium M17 ") as tmp:
        outputs.update(applications(data,Path(tmp)))
    kit=runpy.run_path(str(root/"tools/release-ui.py"))["build"]()
    ui=kit.pop("Jalium-Std.UI-M16.zip")
    kit.pop("SHA256SUMS")
    outputs["Jalium-UI-Examples-M17.zip"]=archive(kit)
    outputs["Jalium-SDK-M17.zip"]=source_kit(ui)
    for label,library in [("Std",shared["library"]()),("Std.UI",ui)]:
        files,executable = {},set()
        include(files,executable,library)
        files["README.md"]=("Jalium "+label+" · M17 RC\n\n使用同版 SDK。模块格式和功能里程碑保持不变，"
                            "以 stdlib/"+label+".index.json 为准。M13 和 M16 文档数据仅作历史对照。\n").encode()
        outputs["Jalium-"+label+"-M17.zip"]=archive(files,executable)
    if "mobile" in data:
        outputs["MOBILE-SHA256SUMS"]="".join(v["sha256"]+"  "+name+"\n" for name,v in sorted(data["mobile"].items())).encode()
    outputs["REPORT.md"]=(root/"docs/stdlib-m17.md").read_bytes()
    outputs["acceptance.json"]=p["report"].read_bytes()
    outputs["SHA256SUMS"]=checksums(outputs)
    return outputs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory",type=Path)
    parser.add_argument("--check",action="store_true")
    args = parser.parse_args()
    dest = args.directory.absolute()
    if args.check:
        outputs = build()
        require(set(os.listdir(dest))==set(outputs),"unexpected or missing release entries")
        for name,content in outputs.items():
            require(not (dest/name).is_symlink() and (dest/name).read_bytes()==content,"mismatch "+name)
    else:
        if dest.exists() or dest.is_symlink():
            parser.error("Refusing to overwrite "+str(dest))
        dest.parent.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(dir=dest.parent,prefix=".M17-") as tmp:
            stage = Path(tmp)/"candidate"
            stage.mkdir()
            for name,content in build().items():
                (stage/name).write_bytes(content)
            if dest.exists() or dest.is_symlink():
                raise FileExistsError(dest)
            stage.rename(dest)
    print("ok  M17 reproducible candidate",dest)


if __name__=="__main__":
    main()
