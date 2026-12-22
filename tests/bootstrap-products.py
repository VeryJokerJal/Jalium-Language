"""Run the POSIX bootstrap writer against real, live native products.

Only the requested destination is produced inside the test directory.
Keep each previous executable running while the next replaces it.
"""
from pathlib import Path
import os
import platform
import select
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]
TAGS = {("Darwin", "arm64"): "m", ("Darwin", "x86_64"): "d",
        ("Linux", "x86_64"): "l", ("Linux", "aarch64"): "a", ("Linux", "arm64"): "a"}
DRIVER = """
set -eu -o pipefail
. bootstrap/products.sh
replace=$1
compile() { printf '%s' "$1" | bin/jalc; }
write_product "$2" executable compile "$3"
"""


def build(dest, number, replace=True, status=0):
    text = "main={write 1;n=read;n+" + str(number) + ";}"
    source = TAGS[platform.system(), platform.machine()] + text
    run = subprocess.run(["bash", "-c", DRIVER, "writer", "--replace" if replace else "",
                          dest, source], cwd=ROOT, capture_output=True, timeout=15)
    if run.returncode != status:
        raise AssertionError((source, run.returncode, run.stderr[:200]))


def launch(dest):
    child = subprocess.Popen([dest], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    if not select.select([child.stdout], [], [], 5)[0] or child.stdout.read(1) != b"\x01":
        child.kill()
        child.communicate()
        raise AssertionError("new product did not start")
    return child


def finish(child, value):
    try:
        output, _ = child.communicate(b"\x07", timeout=5)
        assert (child.returncode, output) == (7 + value, b"")
    finally:
        if child.poll() is None:
            child.kill()
            child.wait()


def main():
    with tempfile.TemporaryDirectory(dir=ROOT / "bin", prefix="product-test-") as folder:
        dest = Path(folder) / "app"
        build(dest, 1, replace=False)
        old = dest.stat()
        build(dest, 1, replace=False)
        build(dest, 2, replace=False, status=73)
        build(dest, "(", status=65)
        assert os.path.samestat(old, dest.stat()) and old.st_mtime_ns == dest.stat().st_mtime_ns
        child = launch(dest)
        try:
            for n in range(2, 10):
                with dest.open("rb") as live:
                    data = live.read()
                    build(dest, n)
                    assert not os.path.samestat(os.fstat(live.fileno()), dest.stat())
                    live.seek(0)
                    assert live.read() == data and dest.read_bytes() != data
                    assert list(Path(folder).iterdir()) == [dest]
                    finish(child, n-1)
                    child = launch(dest)
            finish(child, 9)
        finally:
            if child.poll() is None:
                child.kill()
                child.communicate()
        link = Path(folder) / "link"
        link.symlink_to(dest.name)
        build(link, 1, status=73)
        assert link.is_symlink()
        finish(launch(dest), 9)
    print("ok  8 replacements of running products, unchanged, invalid, protected and linked destinations")


if __name__ == "__main__":
    main()
