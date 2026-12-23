"""Check a prebuilt toolchain on macOS under a file-write denial.

Run after ./bootstrap/self and ./bootstrap/cross. Scripts must be able to
recheck existing products without rewriting them. All new results here
travel through pipes. Use --measure followed by tools/measure.py options to
run a benchmark under the same denial. This does not trace filesystem events.
"""
from hashlib import sha256
from pathlib import Path
import json
import os
import platform
import struct
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
SANDBOX = "/usr/bin/sandbox-exec"
PROFILE = '(version 1)(allow default)(deny file-write*)(allow file-write* (literal "/dev/null"))'


def run(*args, data=b"", status=0):
    result = subprocess.run([SANDBOX, "-p", PROFILE, *args], cwd=ROOT, input=data,
                            capture_output=True, timeout=120, close_fds=True)
    if result.returncode != status:
        raise RuntimeError((args, result.returncode, result.stderr[:300], result.stdout[:200]))
    return result.stdout


def match(actual, expected, path):
    if actual != expected:
        raise ValueError("output mismatch for " + str(path))


def compare_sessions(example, old, new, source=None, header=b""):
    if source is None:
        source = (ROOT / "examples" / (example + ".jal")).read_bytes()
    at = source.index(old)
    revised = source[:at] + new + source[at + len(old):]
    update = b"+" + struct.pack("<III", at, len(old), len(new)) + new
    checked = 0
    for tag in (b"m", b"d", b"a", b"l", b"w", b"v", b"b", b"j"):
        original = run("./bin/jalc", data=header + tag + source)
        edited = run("./bin/jalc", data=header + tag + revised)
        if not original or not edited or original == edited:
            raise ValueError("missing or stale object code for " + repr(tag))
        transcript = (b"@" + header + tag + struct.pack("<I", len(source)) + source
                      + header + update + b"=Q")
        out = run("./bin/jalc", data=transcript)
        for number, expected in enumerate((original, edited, edited)):
            marker, size, _, _, mode = struct.unpack_from("<cIIIB", out)
            if marker != b"@" or (mode == 3) != (number == 2):
                raise ValueError("unexpected session header")
            match(out[14:14+size], expected, repr(tag))
            out = out[14+size:]
            checked += 1
        if out:
            raise ValueError("unexpected bytes after session")
    print("ok  initial, edited and repeated", example, "images", checked)


def compare_community():
    # No compiler output path is granted. Even the final images travel
    # through stdout and the overflow check must fail with exit 65.
    folder = ROOT / "tests" / "community"
    specs = json.loads((folder / "expected.json").read_text())
    tasks = [(folder / (key + ".jal"), "diagnostic" in test) for key, test in specs.items()]
    for name in ("R07", "R08", "R15", "R15-stream", "decimal"):
        tasks.append((ROOT / "benchmarks" / "community" / (name + ".jal"), False))
    count = 0
    for path, error in tasks:
        source = path.read_bytes()
        for tag in (b"m", b"d", b"a", b"l", b"w", b"v", b"b", b"j"):
            for mode in (b"", b"R"):
                image = run("./bin/jalc", data=mode + tag + source, status=65 if error else 0)
                if error:
                    match(image, b"Jalium line 2: integer overflow\n", path)
                elif not image:
                    raise ValueError("missing image for " + str(path))
                count += 1
    print("ok ", count, "read-only community compilations, including expected rejections", flush=True)


def compare_scale():
    # Keep source generation outside the compiler process. A group
    # import must preserve the full program, also after an actual edit.
    sys.path.insert(0, str(ROOT / "benchmarks"))
    from native_scale import generate, oracle
    package = (ROOT / "stdlib/Std.jalpkg").read_bytes()
    header = b"S%d\n" % len(package) + package
    for n in (100000, 1000000):
        source = generate("Jalium", n)
        grouped = b"use Std;\n" + source
        compare_sessions(f"{n} lines with Std", b"x -> x + 941;", b"x -> x + 942;",
                         grouped, header)
        for tag in b"mdalwvbj":
            goal = b"R" + bytes([tag])
            plain = run("./bin/jalc", data=goal + source)
            imported = run("./bin/jalc", data=header + goal + grouped)
            if not plain:
                raise ValueError("missing scalar release image")
            match(imported, plain, f"release {n} {goal!r}")
            if tag == ord("j"):
                # Exercise the real system bridge while the source and
                # script travel only in memory. Include repeated inputs.
                first, body = plain.split(b"\n", 1)
                match(first, b"#!/usr/bin/osascript -l JavaScript", "system script")
                for data in (bytes(range(256)), os.urandom(256)):
                    actual = run("/usr/bin/osascript", "-l", "JavaScript", "-e",
                                 body.decode("utf-8"), data=data)
                    match(actual, oracle(n, data), f"system output {n}")
        print("ok  read-only release with and without Std", n, "lines, 8 targets, 2 system runs")


def main():
    if sys.platform != "darwin" or not Path(SANDBOX).is_file():
        raise SystemExit("Requires macOS with sandbox-exec")
    measure = sys.argv[1:2] == ["--measure"]
    if len(sys.argv) > 1 and not measure:
        raise SystemExit("usage: tests/readonly.py [--measure <tools/measure.py options>]")
    # Check the permission difference without creating or modifying a probe.
    probe = ROOT / "bin/jalc.wasm"
    if not probe.is_file() or not os.access(probe, os.W_OK):
        raise SystemExit("Run ./bootstrap/self in a writable checkout first")
    run("/bin/test", "-r", str(probe))
    run("/bin/test", "-w", str(probe), status=1)
    run("/bin/test", "-w", str(probe.parent), status=1)
    run("/bin/sh", "-c", 'test -r "$1" && ! test -w "$1"', "probe", str(probe))
    print("ok  sandbox denies write access to tool and output directory", flush=True)
    if measure:
        # The observer, compiler, reference builds and image checks all
        # inherit this profile. Sandbox startup precedes the timed region.
        os.execv(SANDBOX, [SANDBOX, "-p", PROFILE, sys.executable, "-IBu",
                           str(ROOT / "tools/measure.py"), *sys.argv[2:]])
    # Transcribe the original bytes into a pipe, not a second executable.
    cpu = {"x86_64": "x64", "arm64": "arm64"}[platform.machine()]
    target = "macos-" + cpu
    listing = "bootstrap/" + target + ".hex"
    seed = run("/usr/bin/xxd", "-r", listing)
    hashes = {name: digest for digest, name in (line.split() for line in
              (ROOT / "bootstrap/SHA256SUMS").read_text().splitlines())}
    match(sha256(seed).hexdigest(), hashes[target], listing)
    match(seed, (ROOT / "bin/j0").read_bytes(), "bin/j0")
    for script in ("./bootstrap/self", "./bootstrap/cross"):
        print(run(script).decode("utf-8").strip(), flush=True)
    run("./jal", "check", "examples/standard/core.jalproj")
    run("./jal", "check", "examples/standard/path.jalproj")
    match(run("./jal", "run", "examples/standard/path.jalproj", "--release"),
          "说明.txt\n".encode(), "Std.IO.Path")
    match(run("./jal", "run", "examples/standard", "--release"), b"5\n", "Std.Math")
    match(run("./jal", "run", "examples/standard/core.jalproj", data=b"3\n42\n7\n"),
          b"42\n", "Std core")
    run("./jal", "check", "examples/orders/server.jalproj")
    orders = "examples/orders/standard.jalproj"
    run("./jal", "check", orders)
    for options in ([], ["--release"]):
        match(run("./jal", "run", orders, *options, data=b"+,1,4\r\n+,2,x\n-,1\n?"),
              b"201,6,4\n400,6,4\n204,10,0\n200,10,0\n", "Std orders")
    run("./jal", "check", "examples/conflict.invalid.jal", status=65)
    compare_scale()
    compare_community()
    # A changed import must be re-bound even when the target signatures
    # are identical. The candidate library only exists in the input pipe.
    compare_sessions("use", b"use Prices.net", b"use Prices.tax",
                     b"module Rates[T]{net(x:T)=x*2;tax(x:T)=x+3;}"
                     b"use Rates[u32] as Prices;use Prices.net as rate;main=rate(21);")
    compare_sessions("settlement", b"balance() > 10", b"balance() > 9")
    compare_sessions("budget", b"spare < 5", b"spare < 4")
    compare_sessions("clip", b"ticks -> ?", b"start -> ?")
    compare_sessions("pipeline", b"> 10 => fail 44", b"> 15 => fail 44")
    compare_sessions("capacity", b"cache.resize(9, 6)", b"cache.resize(8, 6)")
    compare_sessions("reel", b"clip.trim(76)", b"clip.trim(77)")
    compare_sessions("pickup", b"bill.due()", b"bill.due()-1")
    for example in ("checkout", "settlement", "budget", "clip", "pipeline", "pickup", "capacity", "reel"):
        path = ROOT / "examples" / (example + ".jal")
        expected = run("./bin/" + example)
        match(run("./jal", "run", str(path), "--release"), expected, example)
    print("ok  macOS read-only rebuild, checks and eight object applications")
    print("Existing products, no installation or filesystem event trace.")


if __name__ == "__main__":
    main()
