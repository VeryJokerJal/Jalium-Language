"""Rebuild a detached M17 kit on macOS. No source-tree access during app tests."""
import csv, hashlib, json, os, runpy, shutil, subprocess, sys, tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
dist = Path(sys.argv[1]).resolve()
tools = runpy.run_path(str(root/"tests/stdlib-release.py"))
assert sys.platform=="darwin" and __debug__
subprocess.run([sys.executable,"-IB","tools/release-phase2.py",dist,"--check"],cwd=root,check=True)
tools["check"](dist)
report = json.loads((dist/"acceptance.json").read_bytes())
if "mobile" in report:
    mobile = dist.with_name("Std2-M17-Mobile")
    tools["check"](mobile)
    assert (dist/"MOBILE-SHA256SUMS").read_bytes()==(mobile/"SHA256SUMS").read_bytes()
    assert all((mobile/name).stat().st_size==meta["bytes"] for name,meta in report["mobile"].items())
    print("ok  paired mobile kit and checksums")
assert set(report["deep"]) == {r.split()[1] for r in (root/"bootstrap/SHA256SUMS").read_text().splitlines()}
for name,count,keys in [("paths.csv",100,2),("matrix.csv",800,4)]:
    rows = list(csv.reader((dist/name).read_text().splitlines()))[1:]
    assert len(rows)==len({tuple(row[:keys]) for row in rows})==count
with tempfile.TemporaryDirectory(prefix="Jalium 独立安装 ") as tmp:
    base = Path(tmp)
    sdk,apps = base/"SDK",base/"Apps"
    for title in ["SDK","Apps","UI-Examples","Std","Std.UI"]:
        tools["extract"](dist/("Jalium-"+title+"-M17.zip"),base/title)
    for name in ["Std","Std.UI"]:
        for suffix in [".index.json",".jalpkg"]:
            path = "stdlib/"+name+suffix
            assert (base/name/path).read_bytes()==(sdk/path).read_bytes()
    for mode,suffix in [("system","-system"),("self","")]:
        assert (apps/f"web/release-{mode}.html").read_bytes()==(dist/f"workbench{suffix}.html").read_bytes()
    for row in report["images"]:
        path = apps/"individual"/(row["relative"]+".zip")
        assert hashlib.sha256(path.read_bytes()).hexdigest()==row["zipSha256"]
        assert path.stat().st_size==row["deliveryZip"]
        unpack = base/"single"/row["relative"]
        tools["extract"](path,unpack)
        assert sum(f.stat().st_size for f in unpack.iterdir())==row["unpackedWithChecksum"]
        assert (unpack/Path(row["relative"]).name).read_bytes()==(apps/row["relative"]).read_bytes()
    # Check all nested application checksums too.
    for item in (base/"UI-Examples").glob("*.zip"):
        tools["extract"](item,base/item.stem)
    assert len(list((base/"UI-Examples").glob("*.zip")))==15
    assert len(list((base/"UI-Examples").glob("*-windows-*.exe")))==6
    profile = '(version 1)(allow default)(deny file-read* (subpath '+json.dumps(str(root))+'))'
    env = {k:os.environ[k] for k in ("PATH","HOME","TMPDIR","LANG") if k in os.environ}
    env["PATH"] = str(Path(shutil.which("node")).parent)+":/usr/bin:/bin:/usr/sbin:/sbin"
    def run(*args,packet=b"",expected=0,cwd=sdk):
        result = subprocess.run(["/usr/bin/sandbox-exec","-p",profile,*args],cwd=cwd,env=env,
                                input=packet,capture_output=True,timeout=180)
        if expected is None:
            assert result.returncode!=0,args
        elif result.returncode!=expected:
            raise RuntimeError((args,result.returncode,result.stdout[-300:],result.stderr[-600:]))
        return result
    run("/bin/cat",root/"jal",expected=None)
    for tool in ["stdlib","ui"]:
        run("node","tools/pack-"+tool+".mjs","--check")
    run("./jal","ui","check","examples/phase2/window.jal")
    run("./jal","ui","package","examples/ui/prism","--target","wasm32","--release","-o",base/"browser")
    assert (base/"browser/index.html").read_bytes()==(base/"UI-Examples/prism.html").read_bytes()
    # Compare a fresh SDK, including compiler sources, to the extracted installation.
    run(sys.executable,"-IB","tools/release-phase2.py",base/"second")
    for path in dist.iterdir():
        assert (base/"second"/path.name).read_bytes()==path.read_bytes(),path
    print("ok  SDK rebuilt the complete distribution with the original tree denied",flush=True)
    (base/"second/matrix.csv").write_text("corrupted")
    try:
        tools["check"](base/"second")
    except AssertionError:
        pass
    else:
        raise AssertionError("tamper undetected")
    run(sys.executable,"-IB","tools/release-phase2.py",base/"second",expected=None)
    assert (base/"second/matrix.csv").read_text()=="corrupted"
    files = base/"with spaces"
    files.mkdir()
    (files/"imports.jal").write_text("use Std.Math;\n")
    (files/"bad.jal").write_text("main=Math.missing(1);")
    manifest=files/"project.jalproj"
    manifest.write_text("imports.jal\nbad.jal\n")
    for flags in [[],["--release"]]:
        bad=files/"no product"
        result=run("node","tools/phase2-build.mjs",manifest,*flags,"-o",bad,expected=65)
        assert b"bad.jal:1" in result.stderr and b"Math.missing" in result.stderr and not bad.exists()
    count=tcp=0
    for row in report["images"]:
        target,app = row["target"],row["app"]
        image=apps/row["relative"]
        out=base/"built"/row["relative"]
        out.parent.mkdir(parents=True,exist_ok=True)
        flags=["--release"] if row["type"]=="release" else []
        run("./jal","build",apps/(app+".jal"),"--target",target,*flags,"-o",out)
        assert out.read_bytes()==image.read_bytes() and hashlib.sha256(out.read_bytes()).hexdigest()==row["sha256"]
        if target not in ("macos-arm64","macos-system","wasm32"):
            continue
        cmd=["node",apps/"host/run.mjs",image] if target=="wasm32" else [image]
        if app=="orders":
            result = run("node",sdk/"tests/loopback.mjs","--orders-image",*cmd,cwd=apps)
            assert b"150 reconnects" in result.stdout
            tcp+=1
        else:
            for fixture in apps.glob(app+"*.in"):
                assert run(*cmd,packet=fixture.read_bytes(),cwd=apps).stdout==fixture.with_suffix(".out").read_bytes()
                count+=1
    assert (count,tcp)==(42,6)
    tools["check"](apps)
    tools["check"](sdk)
    print("ok  64 identical builds, 42 fixtures, 6 TCP suites, failure diagnostics, tamper and no-clobber checks")
