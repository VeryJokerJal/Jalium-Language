"""Run the M17 collection pipeline in a new disposable workspace on macOS ARM64."""
import argparse, runpy, shutil, subprocess, sys
from pathlib import Path

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument("directory",type=Path)
parser.add_argument("--arm-image",required=True,help="preinstalled Linux ARM64 Docker image")
parser.add_argument("--x64-image",required=True,help="preinstalled Linux AMD64 Docker image")
parser.add_argument("--mobile",action="store_true",help="generate fresh development-signed mobile archives")
args=parser.parse_args()
src=Path(__file__).resolve().parents[1]
out=args.directory.resolve()
if not __debug__ or src in out.parents or sys.platform!="darwin":
    parser.error("Use a new directory outside the checkout on macOS, without -O")
out.mkdir()
root=out/"kit"
root.mkdir()
for folder in ["bootstrap","compiler","runtime","web","docs","stdlib","ui","tests","tools","examples",
               "benchmarks","gallery/works","bin/ui"]:
    shutil.copytree(src/folder,root/folder,ignore=shutil.ignore_patterns(".*","__pycache__","xcuserdata"))
for name in ["jal","jal.ps1","README.md"]:
    shutil.copy2(src/name,root/name)
py=[sys.executable,"-IB"]


def run(log,*cmd):
    print(log,flush=True)
    with (out/log).open("wb") as f:
        subprocess.run(cmd,cwd=root,stdout=f,stderr=None if log.endswith(".json") or log=="m13-refresh"
                       else subprocess.STDOUT,check=True)


for name in ("stdlib","ui"):
    run("pack-"+name,"node","tools/pack-"+name+".mjs","--check")
run("self","./bootstrap/self")
run("cross","./bootstrap/cross")
run("shardlog",*py,"tests/phase2-deep.py",out/"deep-hosts")
run("reg",*py,"tests/phase2-regression.py",out/"suite")
run("net-containers",*py,"tests/net-containers.py",args.arm_image,args.x64_image)
run("m13-refresh",*py,"tools/measure-stdlib.py")
# The historical release script pins a different digest. Touch only the disposable kit.
metrics=root/"docs/stdlib-m13-measurements.json"
prior=metrics.read_bytes()
try:
    shutil.copyfile(out/"m13-refresh",metrics)
    run("std-build",*py,"tools/release-stdlib.py",out/"std")
    run("stdlog",*py,"tests/stdlib-release.py",out/"std")
finally:
    metrics.write_bytes(prior)
run("ui-build",*py,"tools/release-ui.py",out/"uikit")
run("re-ui",*py,"tests/ui-release.py",out/"uikit")
run("matrixlog","node","tests/phase2.mjs",out/"images")
run("hostslog","node","tests/phase2-hosts.mjs",out/"images",args.arm_image,args.x64_image)
run("embed","node","tools/phase2-web.mjs",out/"images",out/"web")
run("wlog","node","tests/phase2-web.mjs",out/"web",out/"screens")
run("touchlog","node","tests/ui-mobile.mjs",out/"uikit",out/"m17touch","edge")
run("prism.json","node","tests/ui-prism-profile.mjs",out/"uikit/prism.html")
run("rlog",*py,"tools/measure-phase2.py",out)
run("profile.json",*py,"tests/phase2-metal.py",out/"uikit/Jalium-Prism-macos-arm64.zip")
(out/"perf").mkdir()
for target in runpy.run_path(str(root/"tools/release-stdlib.py"))["TARGETS"]:
    run("perf/"+target+".log",*py,"tools/measure.py","--suite","--lines","100000",
        "--workload","project","--repeat","100","--target",target)
if args.mobile:
    run("mobilelog",*py,"tools/release-mobile.py",out/"mobile")
    (out/"Std2-M17-Mobile").symlink_to("mobile",target_is_directory=True)
    for device in ["iPhone-17-Pro","iPad-Pro-11-inch-M5-12GB"]:
        run(device+".log",*py,"tests/phase2-ios.py",out/"mobile",out/device,"--device",device)
run("collect",*py,"tools/phase2-report.py",out)
print("New measurements:",root/"docs/stdlib-m17-measurements.json")
print("Review measurements and update the copy of docs/stdlib-m17.md before packaging.")
