"""Test detached UI archives with only the installed compiler and core package."""
from pathlib import Path
import json
import platform
import runpy
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
shared = runpy.run_path(str(ROOT / "tests/stdlib-release.py"))
dist = Path(sys.argv[1]).resolve()
controls = sys.argv[2:] == ["--controls"]
options = ["--controls"] if controls else []
subprocess.run([sys.executable, "-IB", "tools/release-ui.py", dist, "--check", *options], cwd=ROOT, check=True)
shared["check"](dist)

with tempfile.TemporaryDirectory(prefix="Jalium UI 验收 ") as tmp:
    root = Path(tmp)
    lib = root / "UI install"
    extract = shared["extract"]
    version = json.loads((ROOT / "stdlib/Std.UI.index.json").read_bytes())["milestone"]
    extract(dist / f"Jalium-Std.UI-{version}.zip", lib)
    assert not list(lib.rglob("atlas.bin")) and not list(lib.rglob("FontLicense.txt"))
    for name in ["bootstrap/io.ps1", "bootstrap/line-feed"]:
        assert (lib / name).read_bytes() == (ROOT / name).read_bytes()
    for name in ["bin/jalc", "stdlib/Std.jalpkg"]:
        shutil.copy2(ROOT / name, lib / name)
    subprocess.run(["node", "tools/pack-ui.mjs", "--check"], cwd=lib, check=True)
    assert not any(p.suffix.lower() in {".cs",".csproj",".dll",".ttf",".otf",".woff",".woff2",".ttc"} for p in lib.rglob("*"))
    assert not (lib / "compat").exists()
    projects = [("Catalogue","index.html"), ("Controls","wave.html"), ("Desktop","form.html")] if controls else [
        ("Bay","index.html"), ("Postcard","postcard.html"), ("Prism","prism.html")]
    for title,page in projects:
        assert len(list(dist.glob(f"Jalium-{title}-*.zip")))==5
        assert len(list(dist.glob(f"Jalium-{title}-windows-*.exe")))==2
        project = "examples/ui/" + title.lower()
        tool = [lib / "jal", "ui"]
        subprocess.run([*tool, "check", project], cwd=lib, check=True)
        for package in sorted(dist.glob(f"Jalium-{title}-*.*")):
            target = package.stem[len(title)+8:]
            app = root / (title + target)
            if package.suffix==".zip":
                extract(package, app)
            fresh = root / ("rebuild " + title + target)
            build = [*tool, "package", project, "--release", "--target", target, "-o", fresh]
            subprocess.run(build, cwd=lib, check=True)
            before = {p.name: p.read_bytes() for p in fresh.iterdir()}
            assert not {"atlas.bin","FontLicense.txt"} & before.keys()
            if package.suffix==".exe":
                assert before=={"Jalium.exe":package.read_bytes()}
            else:
                assert before == {p.name: p.read_bytes() for p in app.iterdir() if p.name != "SHA256SUMS"}
            assert subprocess.run(build, cwd=lib, capture_output=True).returncode
            assert before == {p.name: p.read_bytes() for p in fresh.iterdir()}
            if target != "wasm32" and not target.startswith("windows-"):
                material = {"macos":"materials.inc", "windows":"materials.dxbc", "linux":"materials.spv"}[target.split("-")[0]]
                assert (material in before) == (title in ("Prism","Catalogue"))
            if target == "wasm32":
                assert before["index.html"] == (dist / page).read_bytes()
            elif target.startswith("windows-"):
                exe=before["Jalium.exe"]
                assert all(dep not in exe.lower() for dep in [b"mscoree.dll",b"coreclr.dll",b"hostfxr",b"jalium.ui.managed",b"start.cmd"])
                assert exe.startswith(b"MZ") and b"Jalium.UI/1" in exe
                assert all(name in exe.lower() for name in [b"d3d12.dll",b"dxgi.dll"])
                assert b"d3dcompiler" not in exe.lower() and b"atlas.bin" not in exe
                pe=int.from_bytes(exe[60:64],"little")
                assert exe[pe+4:pe+6]==(b"\x64\x86" if target=="windows-x64" else b"\x64\xaa")
                assert exe[pe+92:pe+94]==b"\x02\0"
                # Moving descriptors must not discard the read-only host IAT.
                import struct
                host=(lib/"bin/ui"/target/"d3d12.exe").read_bytes()
                header=struct.unpack_from("<I",host,60)[0]
                iat,size=struct.unpack_from("<II",exe,pe+24+208)
                assert (iat,size)==struct.unpack_from("<II",host,header+24+208)
                assert iat and size and size%8==0
                count=struct.unpack_from("<H",exe,pe+6)[0]
                table=pe+24+240
                for i in range(count):
                    section=table+i*40
                    start=struct.unpack_from("<I",exe,section+12)[0]
                    if exe[section:section+8]==b".jaliat\0":
                        flags=struct.unpack_from("<I",exe,section+36)[0]
                        assert (flags & 0xe0000000)==0xc0000000 and start>=iat+size
                        break
                else:
                    raise AssertionError("scene import thunks missing")
                for name in ["bay.vert.dxbc","bay.frag.dxbc","materials.dxbc"]:
                    assert ((lib/"bin/ui"/target/name).read_bytes() in exe)==(name!="materials.dxbc" or title in ("Prism","Catalogue"))
                direct=root/(title+" 中文 "+target+".exe")
                subprocess.run([*build[:-1],direct],cwd=lib,check=True)
                assert direct.read_bytes()==exe
                assert subprocess.run([*build[:-1],direct],cwd=lib,capture_output=True).returncode
                assert direct.read_bytes()==exe
            else:
                script = app / ("Start.command" if target.startswith("macos-") else "start")
                subprocess.run(["sh", "-n", script], check=True)
                assert script.stat().st_mode & 0o111
            if sys.platform == "darwin" and target == "macos-" + ("arm64" if platform.machine() == "arm64" else "x64"):
                if title in ("Controls","Desktop","Catalogue"):
                    # Metal's --verify drives fixed IDs belonging to the three older scenes.
                    # Exercise the packaged native event loop with this scene's actual IDs.
                    import struct
                    def event(kind, x=0, y=0, state=1):
                        return struct.pack("<8I", 0x31554a00 + kind, 900, 560, x, y, 1000, 0, state)
                    text = "海潮".encode()
                    field, action = (3, 6) if title == "Desktop" else (10, 19)
                    tokens = ["山海之间".encode(), text, b"70%"] if title == "Desktop" else ["潮汐".encode(), text, b"75%"]
                    if title == "Catalogue":
                        text = b"Calendar"
                        field, action = 5, 30
                        tokens = [b"LineChart", text, b"2026-12-22"]
                    data = event(1, state=0) + event(7,field,len(text)) + text + event(6,action) + event(4)
                    frames = subprocess.check_output([app / "scene"], input=data, timeout=10)
                    for token in tokens:
                        length = int.from_bytes(frames[:4], "little")
                        assert frames[4:8] == b"JUI1" and token in frames[:length]
                        frames = frames[length:]
                    assert not frames
                    continue
                subprocess.run([app / "metal", app / "scene", "--verify", root / "frame"],
                               cwd=root, check=True, timeout=30)
                if title=="Prism":
                    for width,state in [(900,66),(900,65),(375,66)]:
                        assert (root / f"frame-{width}-{state}.png").read_bytes().startswith(b"\x89PNG")
                    continue
                if title=="Postcard":
                    for width,state in [(900,12),(900,13),(375,13)]:
                        assert (root / f"frame-{width}-{state}.png").read_bytes().startswith(b"\x89PNG")
                    continue
                for width in [900, 360]:
                    for state in [0, 1]:
                        assert (root / f"frame-{width}-{state}.png").read_bytes().startswith(b"\x89PNG")
    # A hidden source is ignored by both compilers and by resource selection.
    bay = lib / "examples/ui/bay"
    (bay / ".unused.jal").write_text("draw mesh surface")
    basic = root / "hidden source"
    subprocess.run([*tool, "package", bay, "--target", "windows-x64", "-o", basic], cwd=lib, check=True)
    assert (lib/"bin/ui/windows-x64/materials.dxbc").read_bytes() not in (basic/"Jalium.exe").read_bytes()
    # Select the effect through a nested BOM/CRLF manifest. The package
    # builder must remove its own partial output when that resource is absent.
    manifest = lib / "prism.jalproj"
    manifest.write_bytes(b"\xef\xbb\xbfexamples/ui/prism/main.jal\r\n")
    command = [*tool, "package", manifest, "--target", "windows-x64", "-o"]
    full = root / "nested manifest"
    subprocess.run([*command, full], cwd=lib, check=True)
    path = lib / "bin/ui/windows-x64/materials.dxbc"
    assert path.read_bytes() in (full / "Jalium.exe").read_bytes()
    path.write_bytes(path.read_bytes()[:-1])
    corrupt = root / "invalid shader.exe"
    assert subprocess.run([*command, corrupt], cwd=lib, capture_output=True).returncode
    assert not corrupt.exists()
    path.unlink()
    failed = root / "missing shader"
    result = subprocess.run([*command, failed], cwd=lib, capture_output=True)
    assert result.returncode and b"materials.dxbc" in result.stderr and not failed.exists()
    for source, target in [(project, "macos-system"), ("bad.jal", "wasm32")]:
        (lib / "bad.jal").write_text("main=;")
        dest = root / "failed"
        result = subprocess.run([*tool, "package", source, "--target", target, "-o", dest],
                                cwd=lib, capture_output=True)
        assert result.returncode and not dest.exists()
    print("ok  UI archives, detached installation, rebuilds, paths with spaces, no clobber and failure cleanup")
