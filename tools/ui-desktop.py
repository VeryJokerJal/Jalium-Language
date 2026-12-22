"""Build a JUI1 app for the local machine and optionally keep a macOS bundle."""
import argparse
import hashlib
from pathlib import Path
import platform
import plistlib
import shutil
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("project", type=Path)
parser.add_argument("--app", type=Path, help="create a new local macOS .app")
args = parser.parse_args()
system = {"darwin": "macos", "win32": "windows", "linux": "linux"}.get(sys.platform)
arch = {"arm64": "arm64", "aarch64": "arm64", "amd64": "x64", "x86_64": "x64"}.get(platform.machine().lower())
if not arch or not system:
    parser.error("Unsupported desktop platform")
if args.app and (system != "macos" or args.app.suffix != ".app" or args.app.exists()):
    parser.error("--app requires a new .app path on macOS")
with tempfile.TemporaryDirectory(prefix="Jalium ") as temp:
    out = Path(temp) / "native"
    subprocess.run(["node", root / "tools/ui-package.mjs", args.project,
                    "--release", "--target", f"{system}-{arch}", "-o", out], check=True)
    if args.app:
        dest = args.app / "Contents"
        args.app.mkdir(parents=True, exist_ok=False)
        try:
            shutil.copytree(out, dest / "MacOS")
            info = dict(CFBundleIdentifier="dev.jalium." + hashlib.sha256(args.app.stem.encode()).hexdigest()[:16],
                        CFBundleExecutable="Start.command", CFBundleName=args.app.stem,
                        CFBundlePackageType="APPL", NSHighResolutionCapable=True)
            (dest / "Info.plist").write_bytes(plistlib.dumps(info))
            subprocess.run(["codesign", "--force", "--deep", "--sign", "-", args.app], check=True)
            subprocess.run(["codesign", "--verify", "--deep", "--strict", args.app], check=True)
        except BaseException:
            shutil.rmtree(args.app)
            raise
        print(args.app.resolve())
    else:
        command = [out / "Jalium.exe"] if system == "windows" else [
            out / ("metal" if system == "macos" else "vulkan"), out / "scene"]
        sys.exit(subprocess.run(command).returncode)
