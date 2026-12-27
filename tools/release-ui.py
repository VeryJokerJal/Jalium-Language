"""Assemble and verify the UI add-on and per-target UI examples offline."""
from pathlib import Path
import argparse
import json
import os
import posixpath
import re
import runpy
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
shared = runpy.run_path(str(ROOT / "tools/release-stdlib.py"))
archive, checksums = shared["archive"], shared["checksums"]
targets = [t for t in shared["TARGETS"] if t != "macos-system"]


# The lookup table and the acceptance matrix link directly to the examples,
# hosts and tests. Use the same set in the add-on and in the starter kit.
ui_sources = [
    "stdlib/Std.UI.jalpkg", "stdlib/Std.UI.index.json", "stdlib/ui/*.jal", "stdlib/unicode/LICENSE.txt",
    "jal", "jal.ps1", "bootstrap/io.ps1", "bootstrap/line-feed", "tools/standard-package.mjs", "tools/pack-ui.mjs",
    "tools/ui-*.mjs", "tools/ui-desktop.py", "tools/c-abi.mjs", "tools/pipe.mjs",
    "web/compiler.mjs", "web/wasm-transport.mjs", "web/system.mjs", "ui/render/*.jal", "ui/scene/*.jal",
    "tools/host/heap.h", "ui/native/*", "ui/shaders/*", "ui/web/*", "ui/mobile/*",
    "gallery.jalproj", "gallery/README.md", "gallery/**/*.jal", "gallery/course.json",
    "tools/gallery-*.mjs", "tools/gallery-samples/*.mjs", "tools/pack-gallery.mjs", "tools/export-gallery.mjs",
    "examples/ui/*/*.jal", "examples/ui/catalogue.jalproj", "examples/ui/catalogue/src/*.jal",
    "examples/ui/services/ui-services.json", "docs/ui-library.md", "docs/ui-controls.md", "docs/ui-catalogue.tsv",
    "docs/ui-acceptance.md", "docs/ui-interactions.md", "docs/ui-render.md", "docs/jal-grammar.zh-CN.md",
    "docs/jal-course.zh-CN.md", "docs/stdlib-m16.md",
    "tests/isa/*.mjs", "tests/ui-*.jal", "tests/ui.mjs", "tests/ui-*.mjs", "tests/ui-*.cpp",
    "tests/ui-*.py", "tests/ui_win32.py", "tests/ui_win32_desktop.py", "tests/gallery*.mjs",
]
ui_previews = (
    "gallery", "workspace", "studio", "services", "catalogue",
    "interactions", "intervals", "ranges", "series", "inbox", "quantities", "workbook", "text-box",
)
executable_names = {"jal", "metal", "vulkan", "build", "build-metal", "build-d3d12", "build-vulkan"}


def library():
    patterns = ui_sources + [
        "docs/stdlib-m11.md", "docs/stdlib-m14.md", "docs/stdlib-m15.md", "docs/stdlib-m17-windows.md",
        "tests/ui-reference.mm", "tools/release-mobile.py", "tests/ui-ios/Probe.swift",
        "tests/ui-ios/Probe.xcodeproj/project.pbxproj", "bin/ui/verification/m14/edited-900.png",
        "bin/ui/verification/m16/*.png", "bin/ui/verification/m16/*.json",
        "bin/ui/verification/m15/*.png", "bin/ui/verification/m15/*.json",
    ]
    files = ui_inputs(patterns, targets)
    executable = {name for name in files if Path(name).name in executable_names}
    return archive(files, executable)


def ui_inputs(patterns, platforms):
    names = set()
    for pattern in patterns:
        matches = {p.relative_to(ROOT).as_posix() for p in ROOT.glob(pattern)
                   if p.is_file() and not p.name.startswith(".")}
        if not matches:
            raise ValueError("Missing UI package input " + pattern)
        names.update(matches)
    for target in platforms:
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
    return {name: (ROOT / name).read_bytes() for name in names}


def ui_reference(files):
    """Link every exported UI signature to the exact source line in this package."""
    index = json.loads(files["stdlib/Std.UI.index.json"])
    modules = {k: m for k, m in index["modules"].items() if k == "Std.UI" or k.startswith("Std.UI.")}
    count = sum(len(m["functions"]) for m in modules.values())
    rows = ["# Std.UI 函数签名", "",
            f"包括 {len(modules)} 个模块和 {count} 个公开函数。单击函数名查看定义，也可[按控件名查找用法](ui-library.md)。",
            "", "## 模块", ""]
    for name in sorted(modules):
        anchor = name.lower().replace(".", "")
        rows.append(f"[{name[4:]}](#{anchor})")
    for name, module in sorted(modules.items()):
        path = "stdlib/ui/" + name.rsplit(".", 1)[-1] + ".jal"
        lines = files[path].decode().splitlines()
        rows.extend(["", "## " + name, "", f"[模块源码](../{path})", ""])
        if module["records"]:
            rows.extend(["记录类型有 " + "、".join(f"`{r}`" for r in module["records"]) + "。", ""])
        for signature in module["functions"]:
            line = next(i for i, text in enumerate(lines, 1) if text.startswith("    " + signature))
            rows.append(f"- [`{signature}`](../{path}#L{line})")
    return ("\n".join(rows) + "\n").encode()


def mini_kit():
    """Rebuild the desktop/Web starter kit without the historical release evidence or mobile SDKs."""
    patterns = ui_sources + [
        "bootstrap/assembler.j0", "bin/jalc.exe", "bin/jalc.wasm", "bin/jalc.j0", "bin/j0.exe", "bin/j0.wasm",
        "stdlib/Std.jalpkg", "stdlib/Std.index.json", "docs/stdlib.md", "docs/stdlib-m13.md",
        "web/run.mjs", "web/console.mjs", "web/tcp.mjs", "tools/node-system.mjs", "tools/node-tcp.mjs",
        "tests/stdlib-capacity.mjs",
    ]
    files = ui_inputs(patterns, ["windows-x64", "windows-arm64", "linux-x64"])
    files["bin/jalc"] = (ROOT / "bin/hosts/linux-x64/jalc").read_bytes()
    files["docs/ui-api.md"] = ui_reference(files)
    files["README.md"] = (ROOT / "tools/ui-kit.md.in").read_bytes()
    # Keep links to shipped files and directories, and avoid dead links to other releases.
    folders = {posixpath.dirname(path) for path in files}
    for name in list(files):
        if not name.startswith("docs/") or not name.endswith(".md"):
            continue

        def offline_link(match):
            label, href = match.groups()
            if href.startswith(("#", "https://", "http://")):
                return match.group()
            path = posixpath.normpath(posixpath.join("docs", href.split("#")[0]))
            return match.group() if path in files or path in folders else label

        files[name] = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", offline_link, files[name].decode()).encode()
    with tempfile.TemporaryDirectory(prefix="Jalium UI Mini ") as tmp:
        path = Path(tmp)
        for project in ui_previews:
            src = "gallery.jalproj" if project == "gallery" else "examples/ui/" + project
            for target in ["windows-x64", "wasm32"]:
                dest = path / (project + "-" + target)
                subprocess.run(["node", "tools/ui-package.mjs", src, "--target", target, "--release", "-o", dest],
                               cwd=ROOT, check=True)
                if target == "wasm32":
                    page = "Gallery" if project == "gallery" else project
                    files["preview/" + page + ".html"] = (dest / "index.html").read_bytes()
                else:
                    app = "JaliumGallery" if project == "gallery" else project
                    files["preview/" + app + ".exe"] = (dest / "Jalium.exe").read_bytes()
        sources = path / "tutorials"
        subprocess.run(["node", "tools/export-gallery.mjs", sources], cwd=ROOT, check=True)
        tutorials = {file.relative_to(sources).as_posix(): file.read_bytes()
                     for file in sources.rglob("*") if file.is_file()}
    # The kit already includes the live project. Keep a single editable
    # copy here, and include all its units in the standalone tutorial zip.
    for name, data in tutorials.items():
        if name != "README.md" and name in files:
            if files[name] != data:
                raise ValueError("Inconsistent Gallery source " + name)
            continue
        if name == "README.md":
            data = data.replace(b"](gallery", b"](../gallery")
        files["tutorials/" + name] = data
    executable = {name for name in files if Path(name).name in executable_names}
    output = {"Std.UI.zip": archive(files, executable | {"bin/jalc"}),
              "Gallery-Examples.zip": archive(tutorials)}
    output["SHA256SUMS"] = checksums(output)
    return output


def build(controls=False, mini=False):
    subprocess.run(["node", "tools/pack-ui.mjs", "--check"], cwd=ROOT, check=True)
    subprocess.run(["node", "tools/pack-gallery.mjs", "--check"], cwd=ROOT, check=True)
    subprocess.run(["node", "tests/ui-coverage.mjs"], cwd=ROOT, check=True)
    if mini:
        return mini_kit()
    version = json.loads((ROOT / "stdlib/Std.UI.index.json").read_bytes())["milestone"]
    output = {f"Jalium-Std.UI-{version}.zip": library()}
    with tempfile.TemporaryDirectory(prefix="Jalium UI ") as tmp:
        projects = [("catalogue", "Catalogue", "index.html"), ("controls", "Controls", "wave.html"),
                    ("desktop", "Desktop", "desktop.html")] if controls else [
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
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--controls", action="store_true", help="package the independent controls demo")
    mode.add_argument("--mini", action="store_true", help="package the offline Windows/Linux x64 and Web starter kit")
    args = parser.parse_args()
    if args.check:
        outputs = build(args.controls, args.mini)
        if set(outputs) != set(os.listdir(args.directory)):
            raise ValueError("Unexpected UI release contents")
        for name, data in outputs.items():
            if (args.directory / name).read_bytes() != data:
                raise ValueError("UI release differs for " + name)
        print("ok  reproducible UI release")
    else:
        outputs = build(args.controls, args.mini)
        args.directory.mkdir(parents=True, exist_ok=False)
        for name, data in outputs.items():
            with (args.directory / name).open("xb") as f:
                f.write(data)
            print(name, len(data))
