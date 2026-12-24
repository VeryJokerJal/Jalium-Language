"""Assemble and verify the UI add-on and per-target UI examples offline."""
from pathlib import Path
import argparse
import json
import os
import runpy
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
shared = runpy.run_path(str(ROOT / "tools/release-stdlib.py"))
archive, checksums = shared["archive"], shared["checksums"]
targets = [t for t in shared["TARGETS"] if t != "macos-system"]


def library():
    patterns = [
        "stdlib/Std.UI.jalpkg", "stdlib/Std.UI.index.json", "stdlib/ui/*.jal",
        "stdlib/unicode/LICENSE.txt", "jal", "jal.ps1", "bootstrap/io.ps1", "bootstrap/line-feed", "bootstrap/unit-separator", "tools/pack-ui.mjs",
        "tools/ui-package.mjs", "tools/ui-windows.mjs", "tools/project.mjs", "docs/stdlib-m17-windows.md", "tools/standard-package.mjs", "web/compiler.mjs",
        "web/wasm-transport.mjs", "web/system.mjs", "docs/stdlib-m11.md", "docs/stdlib-m14.md", "bin/ui/verification/m14/edited-900.png",
        "examples/ui/postcard/main.jal", "tests/ui-controls.jal", "tests/ui-postcard.mjs", "tests/ui-atspi.py",
        "ui/layers.hpp", "docs/stdlib-m15.md", "examples/ui/prism/main.jal", "tests/ui-animation.jal",
        "tests/ui-reference.mm", "tests/ui-materials.mjs", "tests/ui-prism.mjs", "tests/ui-prism-win32.cpp",
        "tests/ui-prism-profile.mjs", "tests/ui-compare.py", "tests/ui-pipeline.py",
        "ui/mobile/*", "tools/release-mobile.py", "docs/stdlib-m16.md", "tests/ui-mobile.mjs",
        "tests/ui-ios/Probe.swift", "tests/ui-ios/Probe.xcodeproj/project.pbxproj", "tests/ui-mobile-profile.py",
        "bin/ui/verification/m16/*.png", "bin/ui/verification/m16/*.json",
        "bin/ui/verification/m15/*.png", "bin/ui/verification/m15/*.json",
        "ui/scene.hpp", "ui/native/*", "ui/shaders/*", "ui/web/*",
        "examples/ui/controls/main.jal", "examples/ui/desktop/main.jal", "examples/ui/catalogue/*.jal",
        "tests/ui-widgets.jal", "tests/ui-widgets.mjs",
        "docs/ui-controls.md", "tools/ui-desktop.py", "tests/ui-catalogue.mjs", "tests/ui-catalogue.jal", "docs/ui-catalogue.tsv",
        "examples/ui/bay/main.jal", "tests/ui.mjs", "tests/ui-browser.mjs",
    ]
    names = set()
    for pattern in patterns:
        matches = {p.relative_to(ROOT).as_posix() for p in ROOT.glob(pattern)
                   if p.is_file() and not p.name.startswith(".")}
        if not matches:
            raise ValueError("Missing UI package input " + pattern)
        names.update(matches)
    for target in targets:
        if target == "wasm32":
            continue
        host, *shaders = {
            "macos": ("metal", "bay.metal"),
            "windows": ("d3d12.exe", "bay.vert.dxbc", "bay.frag.dxbc"),
            "linux": ("vulkan", "bay.vert.spv", "bay.frag.spv"),
        }[target.split("-")[0]]
        folder = "bin/ui/" + target + "/"
        names.add(folder + host)
        if target.startswith("linux-"):
            names.add(folder + "controls.so")
        effects = {"macos":"materials.inc", "windows":"materials.dxbc", "linux":"materials.spv"}[target.split("-")[0]]
        for name in [*shaders, effects]:
            source = "ui/shaders/" + name
            if (ROOT / source).read_bytes() != (ROOT / folder / name).read_bytes():
                raise ValueError("Rebuild outdated UI host resources for " + target)
            names.add(folder + name)
    files = {name: (ROOT / name).read_bytes() for name in names}
    executable = {name for name in names if Path(name).name in
                  {"jal", "metal", "vulkan", "build", "build-metal", "build-d3d12", "build-vulkan"}}
    return archive(files, executable)


def build(controls=False):
    subprocess.run(["node", "tools/pack-ui.mjs", "--check"], cwd=ROOT, check=True)
    version = json.loads((ROOT / "stdlib/Std.UI.index.json").read_bytes())["milestone"]
    output = {f"Jalium-Std.UI-{version}.zip": library()}
    with tempfile.TemporaryDirectory(prefix="Jalium UI ") as tmp:
        projects = [("catalogue", "Catalogue", "index.html"), ("controls", "Controls", "wave.html"),
                    ("desktop", "Desktop", "form.html")] if controls else [
            ("bay", "Bay", "index.html"), ("postcard", "Postcard", "postcard.html"),
            ("prism", "Prism", "prism.html")]
        for project, title, page in projects:
            for target in targets:
                dest = Path(tmp) / project / target
                dest.parent.mkdir(exist_ok=True)
                subprocess.run(["node", "tools/ui-package.mjs", "examples/ui/" + project, "--target",
                                target, "--release", "-o", dest], cwd=ROOT, check=True)
                files = {path.name: path.read_bytes() for path in dest.iterdir()}
                if target == "wasm32":
                    output[page] = files["index.html"]
                if target.startswith("windows-"):
                    if set(files)!={"Jalium.exe"}:
                        raise ValueError("Windows must produce exactly one executable")
                    output[f"Jalium-{title}-{target}.exe"] = files["Jalium.exe"]
                    continue
                output[f"Jalium-{title}-{target}.zip"] = archive(
                    files, {"metal", "vulkan", "scene", "start", "Start.command"})
    output["SHA256SUMS"] = checksums(output)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--controls", action="store_true", help="package the independent controls demo")
    args = parser.parse_args()
    if args.check:
        outputs = build(args.controls)
        if set(outputs) != set(os.listdir(args.directory)):
            raise ValueError("Unexpected UI release contents")
        for name, data in outputs.items():
            if (args.directory / name).read_bytes() != data:
                raise ValueError("UI release differs for " + name)
        print("ok  reproducible UI release")
    else:
        outputs = build(args.controls)
        args.directory.mkdir(parents=True, exist_ok=False)
        for name, data in outputs.items():
            with (args.directory / name).open("xb") as f:
                f.write(data)
            print(name, len(data))
