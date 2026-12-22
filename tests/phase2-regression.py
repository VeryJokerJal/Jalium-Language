"""Run the M17 regression suite in a disposable checkout with bootstrapped tools."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("output", type=Path)
parser.add_argument("--deep", action="store_true")
out = parser.parse_args()
out.output.mkdir(parents=True, exist_ok=False)
checks = {}
def run(name, *cmd):
    with (out.output / (name + ".log")).open("wb") as log:
        result = subprocess.run(cmd, cwd=root, stdout=log, stderr=subprocess.STDOUT)
    checks[name] = dict(command=list(map(str, cmd)), exit=result.returncode)
    (out.output / "results.json").write_text(json.dumps(checks, indent=2)+"\n")
    print(name, result.returncode, flush=True)

if out.deep:
    run("self", "./bootstrap/self")
    run("cross", "./bootstrap/cross")
    run("deep", "node", "tests/verify.mjs", "--deep")
for pkg in ("stdlib", "ui"):
    run("pack-"+pkg, "node", "tools/pack-"+pkg+".mjs", "--check")
for example in ("checkout","settlement","budget","clip","pipeline","pickup","capacity","reel","echo","orders-server"):
    src = "examples/orders/server.jalproj" if example=="orders-server" else f"examples/{example}.jal"
    for prefix, target in [("",[]),("system-",["--target","macos-system"])]:
        if prefix and example not in ("echo","orders-server"):
            continue
        run("build-"+prefix+example,"./jal","build",src,"--release",*target,"-o","bin/"+prefix+example)
for variant in ("", "release", "native", "system"):
    run("loopback-"+(variant or "debug"), "node", "tests/loopback.mjs", *(["--"+variant] if variant else []))
for test in ("stdlib-cli","stdlib-hosts","stdlib","large-session","system","system-sessions","data","net","ui"):
    run(test,"node",f"tests/{test}.mjs")
run("materials","node","tests/ui-materials.mjs",out.output.resolve()/"frames")
if sys.platform=="darwin":
    for test in ("webkit","readonly"):
        run(test,sys.executable,"-IB",f"tests/{test}.py")
sys.exit(int(any(x["exit"] for x in checks.values())))
