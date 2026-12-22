"""Assemble and verify offline mobile examples with the installed SDKs."""
import argparse
import hashlib
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("directory", type=Path)
dest = parser.parse_args().directory.resolve()
if dest.exists():
    parser.error("Output already exists")


def run(*cmd):
    subprocess.run(cmd, cwd=ROOT, check=True)


def package(title, target, out, tmp):
    project = title.lower()
    name = f"Jalium-{title}-{target}"
    app = tmp / name
    run(ROOT / "jal", "ui", "package", "examples/ui/" + project, "--release", "--target", target, "-o", app)
    if target.startswith("android"):
        apk = app / "Jalium.apk"
        abi, machine = ("arm64-v8a", 183) if target.endswith("arm64") else ("x86_64", 62)
        with ZipFile(apk) as z:
            assert not any(Path(n).name in {"atlas.bin","FontLicense.txt"} for n in z.namelist())
            elf = z.read(f"lib/{abi}/libjalium.so")
            assert elf[:4] == b"\x7fELF" and int.from_bytes(elf[18:20], "little") == machine
            assert not z.testzip() and z.read("classes.dex")[:4] == b"dex\n"
        shutil.copy(apk, out / (name + ".apk"))
        return
    bundle = app / "Jalium.app"
    assert not (bundle/"atlas.bin").exists() and not (bundle/"FontLicense.txt").exists()
    info = plistlib.loads((bundle / "Info.plist").read_bytes())
    assert info["UIDeviceFamily"] == [1, 2] and info["CFBundleIdentifier"] == "org.jalium.m16." + project
    run("xcrun", "lipo", bundle / "Jalium", "-verify_arch", "arm64")
    if (app / "Jalium.ipa").exists():
        run("codesign", "--verify", bundle)
        shutil.copy(app / "Jalium.ipa", out / (name + ".ipa"))
        return
    if "simulator" in target:
        run("codesign", "--verify", bundle)
    else:
        name += "-unprovisioned"
    with ZipFile(out / (name + ".zip"), "w", ZIP_DEFLATED) as z:
        for path in sorted(bundle.rglob("*")):
            if path.is_file():
                z.write(path, path.relative_to(app))


with tempfile.TemporaryDirectory(dir=dest.parent) as temp:
    tmp = Path(temp)
    out = tmp / "release"
    out.mkdir()
    for title in ("Prism", "Postcard", "Bay"):
        for target in ("ios-simulator-arm64", "android-arm64", "android-x64", "ios-arm64"):
            package(title, target, out, tmp)
    (out / "SHA256SUMS").write_text("".join(
        hashlib.sha256(f.read_bytes()).hexdigest() + "  " + f.name + "\n" for f in sorted(out.iterdir())))
    if dest.exists():
        raise FileExistsError(dest)
    out.rename(dest)
