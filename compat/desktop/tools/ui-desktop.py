"""Run a trusted Std.UI.Desktop project against a locally built Jalium.UI runtime."""
import argparse
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile

legacy = Path(__file__).resolve().parents[1]
root = legacy.parents[1]
mac = sys.platform == "darwin"
windows = os.name == "nt"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("project", type=Path, nargs="?")
parser.add_argument("--test", action="store_true")
parser.add_argument("--app", type=Path, help="create a local macOS .app using the installed .NET runtime")
args = parser.parse_args()
if args.test == bool(args.project) or args.app and (not mac or args.test or args.app.suffix != ".app"):
    parser.error("use PROJECT [--app NEW.app] or --test")
dotnet = shutil.which("dotnet")
if not dotnet:
    sys.exit("Std.UI.Desktop requires .NET SDK 10")
runtime = os.environ.get("JALIUM_UI_BIN")
if not runtime and mac:
    runtime = root.parent / "Jalium.UI/tests/Jalium.UI.MacOS.Tests/bin/Release/net10.0"
if not runtime or not (Path(runtime) / "Jalium.UI.Xaml.dll").is_file():
    sys.exit("Set JALIUM_UI_BIN to your Jalium.UI build directory including native libraries")
env = dict(os.environ, JALIUM_UI_BIN=str(Path(runtime).resolve()),
           DOTNET_ROOT=str(Path(dotnet).resolve().parent), DOTNET_CLI_TELEMETRY_OPTOUT="1")


def run(command):
    subprocess.run(command, env=env, check=True)


def build(tmp):
    std = tmp / "compat.jalpkg"
    with std.open("wb") as out:
        subprocess.run(["node", legacy / "pack.mjs"], stdout=out, check=True)
    env["JALIUM_COMPAT_PACKAGE"] = str(std)
    package = tmp / "Jalium.app"
    out = package / "Contents/MacOS" if mac else tmp / "desktop"
    scene = out / ("scene.exe" if windows else "scene")
    host = out / ("Jalium.Desktop.exe" if windows else "Jalium.Desktop")
    if args.project:
        out.mkdir(parents=True)
        if windows:
            run(["powershell.exe", "-NoProfile", "-File", root / "jal.ps1", "build",
                 args.project, "-UI", "-Release", "-o", scene])
        else:
            run([root / "jal", "ui", "build", args.project, "--release", "-o", scene])
    standalone = mac and args.app and os.environ.get("JALIUM_DESKTOP_SELF_CONTAINED") == "1"
    build_args = ["publish", "--self-contained", "true", "--use-current-runtime"] if standalone else ["build"]
    run([dotnet, *build_args, legacy / "ui/desktop", "-c", "Release", "-o", out,
         "--artifacts-path", tmp / "artifacts", "--nologo", "-v:q"])
    if args.test:
        run([sys.executable, legacy / "tests/ui-desktop.py", host])
        return
    if mac:
        # A CLI dotnet process cannot take keyboard focus on macOS.
        info = dict(CFBundleIdentifier="dev.jalium.desktop", CFBundleExecutable=host.name,
                    CFBundleName=args.app.stem if args.app else "Jalium", CFBundlePackageType="APPL",
                    NSHighResolutionCapable=True, LSEnvironment={"DOTNET_ROOT": env["DOTNET_ROOT"]})
        if standalone:
            del info["LSEnvironment"]
        (out.parent / "Info.plist").write_bytes(plistlib.dumps(info))
    if args.app:
        for path in out.iterdir():
            if path.suffix in {".pdb", ".xml"}:
                path.unlink()
        # Non-Mach-O signatures are stored in extended attributes. Sign in
        # place on the destination volume so a copy cannot discard them.
        shutil.copytree(package, args.app)
        run(["codesign", "--force", "--deep", "--sign", "-", args.app])
        run(["codesign", "--verify", "--deep", "--strict", args.app])
        print(args.app.resolve())
    else:
        run([host, scene])


if args.app and args.app.exists():
    sys.exit("Choose a new .app path")
try:
    with tempfile.TemporaryDirectory(prefix="Jalium Desktop ") as tmp:
        build(Path(tmp))
except subprocess.CalledProcessError as exc:
    sys.exit(exc.returncode)
