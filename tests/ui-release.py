"""Test detached UI archives with only the installed compiler and core package."""
from pathlib import Path
import json
import platform
import re
import runpy
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
shared = runpy.run_path(str(ROOT / "tests/stdlib-release.py"))
dist = Path(sys.argv[1]).resolve()
controls = sys.argv[2:] == ["--controls"]
mini = sys.argv[2:] == ["--mini"]
options = ["--mini"] if mini else ["--controls"] if controls else []
subprocess.run([sys.executable, "-IB", "tools/release-ui.py", dist, "--check", *options], cwd=ROOT, check=True)
shared["check"](dist)


def check_mini():
    with tempfile.TemporaryDirectory(prefix="Jalium UI 离线验收 ") as tmp:
        root = Path(tmp)
        lib = root / "UI install"
        examples = root / "Gallery Examples"
        shared["extract"](dist / "Std.UI.zip", lib)
        shared["extract"](dist / "Gallery-Examples.zip", examples)
        for file in examples.rglob("*"):
            if file.is_file() and file.name != "SHA256SUMS":
                relative = file.relative_to(examples)
                copy = lib / "tutorials" / relative
                if relative == Path("README.md"):
                    assert copy.read_bytes() == file.read_bytes().replace(b"](gallery", b"](../gallery")
                else:
                    assert file.read_bytes() == (copy if copy.is_file() else lib / relative).read_bytes()
        assert (examples / "gallery.jalproj").is_file() and not (examples / "Gallery.jal").exists()
        assert not (lib / "tutorials/gallery.jalproj").exists()
        assert not (lib / "tutorials/gallery").exists()
        assert (examples / "gallery/README.md").is_file()
        names = {line.split("\t")[0] for line in (lib / "docs/ui-catalogue.tsv").read_text("utf8").splitlines()[1:]}
        assert {p.stem for p in (examples / "controls").glob("*.jal")} == names
        index = json.loads((lib / "stdlib/Std.UI.index.json").read_bytes())
        guide = (lib / "docs/ui-api.md").read_text("utf8")
        exported = set()
        sources = {}
        for name, module in index["modules"].items():
            if name == "Std.UI" or name.startswith("Std.UI."):
                path = "stdlib/ui/" + name.rsplit(".", 1)[-1] + ".jal"
                sources[path] = (lib / path).read_text("utf8").splitlines()
                exported.update((path, signature) for signature in module["functions"])
        links = re.findall(r"^- \[`(.+?)`\]\(\.\./(stdlib/ui/\w+\.jal)#L(\d+)\)$", guide, re.MULTILINE)
        assert len(links) == len(exported)
        for signature, path, number in links:
            exported.remove((path, signature))
            assert sources[path][int(number)-1].startswith("    " + signature)
        assert not exported
        for cmd in [["tools/pack-ui.mjs", "--check"], ["tools/pack-gallery.mjs", "--check"],
                    ["tests/ui-coverage.mjs"], ["tests/gallery-project.mjs"], ["tests/gallery-samples.mjs"], ["tests/stdlib-capacity.mjs", "--wide"]]:
            subprocess.run(["node", *cmd], cwd=lib, check=True)
        inputs = ("tutorials/controls/Heatmap.jal", "gallery.jalproj", "gallery", examples / "gallery.jalproj")
        lesson = examples / "lessons/01.jal"
        expected = json.loads((lib / "gallery/course.json").read_bytes())[0][3]
        if sys.platform == "win32":
            tool = [shutil.which("pwsh") or "powershell", "-NoProfile", "-ExecutionPolicy", "Bypass",
                    "-File", str(lib / "jal.ps1")]
            for src in inputs:
                subprocess.run([*tool, "check", src, "-UI"], cwd=lib, check=True)
            assert subprocess.check_output([*tool, "run", lesson, "-Release"], cwd=lib).decode().strip() == expected
        elif sys.platform == "linux" and platform.machine() == "x86_64":
            for src in inputs:
                subprocess.run([lib / "jal", "ui", "check", src], cwd=lib, check=True)
            assert subprocess.check_output([lib / "jal", "run", lesson, "--release"], cwd=lib).decode().strip() == expected
        for src, target, output, built, reference in [
            ("gallery.jalproj", "windows-x64", "Gallery.exe", "", "JaliumGallery.exe"),
            (examples / "gallery.jalproj", "wasm32", "GalleryWeb", "index.html", "Gallery.html"),
            ("examples/ui/workspace", "wasm32", "Web", "index.html", "workspace.html"),
        ]:
            dest = root / output
            subprocess.run(["node", "tools/ui-package.mjs", src, "--release", "--target", target, "-o", dest],
                           cwd=lib, check=True)
            assert (dest / built).read_bytes() == (lib / "preview" / reference).read_bytes()
        print("ok  Mini kit and tutorials, checksums, installed compiler, independent Web and Windows builds")


if mini:
    check_mini()
    sys.exit(0)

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
    subprocess.run(["node", "tools/pack-gallery.mjs", "--check"], cwd=lib, check=True)
    subprocess.run(["node", "tests/ui-coverage.mjs"], cwd=lib, check=True)
    assert not any(p.suffix.lower() in {".cs",".csproj",".dll",".ttf",".otf",".woff",".woff2",".ttc"} for p in lib.rglob("*"))
    assert not (lib / "compat").exists()
    projects = [("Catalogue","index.html"), ("Controls","wave.html"), ("Desktop","desktop.html")] if controls else [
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
                # The supplied examples import View. Composite controls
                # can reveal clipped shapes and waves on interaction.
                assert material in before
            if target == "wasm32":
                assert before["index.html"] == (dist / page).read_bytes()
            elif target.startswith("windows-"):
                exe=before["Jalium.exe"]
                assert all(dep not in exe.lower() for dep in [b"mscoree.dll",b"coreclr.dll",b"hostfxr",b"jalium.ui.managed",b"start.cmd"])
                assert exe.startswith(b"MZ") and b"Jalium.UI/2" in exe
                assert all(name in exe.lower() for name in [b"d3d12.dll",b"dxgi.dll",b"dwrite.dll"])
                assert not any(name in exe.lower() for name in [b"d3d11.dll",b"d3d11on12",b"d2d1.dll"])
                assert b"d3dcompiler" not in exe.lower() and b"atlas.bin" not in exe
                pe=int.from_bytes(exe[60:64],"little")
                assert exe[pe+4:pe+6]==(b"\x64\x86" if target=="windows-x64" else b"\x64\xaa")
                assert exe[pe+92:pe+94]==b"\x02\0"
                # Linking a scene adds no imports or writable executable pages.
                import struct
                host=(lib/"bin/ui"/target/"d3d12.exe").read_bytes()
                header=struct.unpack_from("<I",host,60)[0]
                iat,size=struct.unpack_from("<II",exe,pe+24+208)
                assert (iat,size)==struct.unpack_from("<II",host,header+24+208)
                assert iat and size and size%8==0
                count=struct.unpack_from("<H",exe,pe+6)[0]
                table=pe+24+240
                assert exe[pe+24+120:pe+24+128]==host[header+24+120:header+24+128]
                assert not any(symbol in exe for symbol in (b"CreatePipe",b"PeekNamedPipe",b"CreateProcessW"))
                assert b".jaliat" not in exe and "--jalium-scene".encode("utf-16le") not in exe
                sections={exe[p:p+8].rstrip(b"\0"):p for p in range(table,table+count*40,40)}
                scene=sections[b".jaltext"]
                raw=struct.unpack_from("<I",exe,scene+20)[0]
                flags=struct.unpack_from("<I",exe,scene+36)[0]
                assert exe[raw:raw+4]==b"JSC2" and (flags&0xe0000000)==0x60000000
                length=struct.unpack_from("<I",exe,scene+8)[0]
                tag=ord("w" if target=="windows-x64" else "v")
                assert struct.unpack_from("<I",exe,raw+28)[0]==length*128+tag
                for name in ["bay.vert.dxbc","bay.frag.dxbc","materials.dxbc"]:
                    assert ((lib/"bin/ui"/target/name).read_bytes() in exe)==(name!="materials.dxbc" or title in ("Prism","Catalogue"))
                direct=root/(title+" 中文 "+target+".exe")
                subprocess.run([*build[:-1],direct],cwd=lib,check=True)
                assert direct.read_bytes()==exe
                assert subprocess.run([*build[:-1],direct],cwd=lib,capture_output=True).returncode
                assert direct.read_bytes()==exe
            else:
                assert before["scene"][:4]==b"JSC2"
                script = app / ("Start.command" if target.startswith("macos-") else "start")
                subprocess.run(["sh", "-n", script], check=True)
                assert script.stat().st_mode & 0o111
            if sys.platform == "darwin" and target == "macos-" + ("arm64" if platform.machine() == "arm64" else "x64"):
                if title in ("Controls","Desktop","Catalogue"):
                    runner=root/"scene-test"
                    if not runner.exists():
                        subprocess.run(["node","tools/ui-render.mjs",target,root],cwd=lib,check=True)
                        subprocess.run(["c++","-std=c++17","-O2","-I",root,root/"ui-jal.cpp",
                            "ui/native/bindings.cpp","tests/ui-scene.cpp","-o",runner],cwd=lib,check=True)
                    subprocess.run([runner,app/"scene",title],check=True,timeout=10)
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
