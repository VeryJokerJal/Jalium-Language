"""Exercise the exact distribution, not the toolchain's working example."""
import argparse
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import http.client
import selectors
import json
import re
import platform
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
INPUT = b"+,1,7\r\n+,1,7\n+,2,4\n-,1\n+,1,x\n\xff\n?"
OUTPUT = b"201,3,7\n201,3,7\n422,3,7\n204,10,0\n400,10,0\n400,10,0\n200,10,0\n"


def check(directory):
    files = {p.relative_to(directory).as_posix(): p for p in directory.rglob("*") if p.is_file()}
    sums = files.pop("SHA256SUMS").read_text().splitlines()
    assert sums == [sha256(p.read_bytes()).hexdigest()+"  "+name for name,p in sorted(files.items())]


def extract(src, dest):
    with ZipFile(src) as f:
        assert len(set(f.namelist())) == len(f.namelist())
        for entry in f.infolist():
            path = Path(f.extract(entry,dest))
            if (entry.external_attr >> 16) & 0o111:
                path.chmod(0o755)
    check(dest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--measurements", type=Path, default=ROOT / "docs/stdlib-m13-measurements.json")
    args = parser.parse_args()
    dist = args.directory.resolve()
    measurements = args.measurements.resolve()
    # Only execute products identical to a fresh build with this checkout.
    subprocess.run([sys.executable, "-IB", "tools/release-stdlib.py", "--check", dist,
                    "--measurements", measurements],
                   cwd=ROOT, check=True)
    check(dist)
    with TemporaryDirectory(prefix="Jalium release ") as tmp:
        root = Path(tmp).resolve()
        lib = root / "source"
        apps = root / "apps"
        extract(dist / "Jalium-Std2-M13.zip", lib)
        assert (lib / "docs/stdlib-m13-measurements.json").read_bytes() == measurements.read_bytes()
        extract(dist / "Jalium-Orders-M13.zip", apps)
        service = root / "service"
        extract(dist / "Jalium-HTTP-M13.zip", service)
        demo = root / "data"
        extract(dist / "Jalium-Data-M13.zip", demo)
        for doc in lib.rglob("*.md"):
            for link in re.findall(r"\]\(([^)]+)\)", doc.read_text()):
                if not link.startswith(("#","https://","http://")):
                    assert (doc.parent / link.split("#")[0]).exists(), (doc,link)
        subprocess.run(["node", "tools/pack-stdlib.mjs", "--check"], cwd=lib,check=True)
        # Give the isolated installation only the CLI, host compiler and package.
        install = root / "offline install"
        for name in ["jal","bin/jalc","stdlib/Std.jalpkg"]:
            source = (lib if name.startswith("stdlib") else ROOT) / name
            (install / name).parent.mkdir(parents=True,exist_ok=True)
            shutil.copy2(source,install / name)
        targets = {"macos-arm64":"orders", "macos-x64":"orders",
                   "linux-arm64":"orders", "linux-x64":"orders",
                   "windows-arm64":"orders.exe", "windows-x64":"orders.exe",
                   "macos-system":"orders", "wasm32":"orders.wasm"}
        before = set(root.rglob("*"))

        def build(output, manifest, *options):
            # On macOS deny even transient intermediate files, including
            # those outside the installation and output directories.
            command = [install/"jal", "build", lib/manifest, *options, "--release", "-o", output]
            if sys.platform == "darwin":
                profile = ('(version 1)(allow default)(deny file-write*)'
                           '(allow file-write* (literal "/dev/null") (literal ' +
                           json.dumps(str(output)) + '))')
                command = ["/usr/bin/sandbox-exec", "-p", profile, *command]
            subprocess.run(command, cwd=root, check=True)
            assert set(root.rglob("*")) == before | {output}

        sample = root / "path-check"
        build(sample, "examples/standard/path.jalproj")
        assert subprocess.check_output([sample], cwd=root) == "说明.txt\n".encode()
        sample.unlink()
        assert set(root.rglob("*")) == before
        build(sample, "examples/standard/system/main.jal")
        assert subprocess.check_output([sample], cwd=lib) == b"# Jalium\n"
        sample.unlink()
        assert set(root.rglob("*")) == before
        for target, name in targets.items():
            output = root / (target+"-check")
            build(output, "examples/orders/standard.jalproj", "--target", target)
            assert output.read_bytes() == (apps/target/name).read_bytes()
            output.unlink()
            build(output, "examples/standard/data/main.jal", "--target", target)
            assert output.read_bytes() == (demo/target/name.replace("orders","data")).read_bytes()
            output.unlink()
            build(output, "examples/standard/http/main.jal", "--target", target)
            assert output.read_bytes() == (service/target/name.replace("orders","http")).read_bytes()
            output.unlink()
        shutil.rmtree(install)
        shutil.rmtree(lib)
        assert set(root.iterdir()) == {apps,demo,service}
        assert not list(apps.rglob("*.jalpkg"))
        os_name = {"darwin":"macos","linux":"linux"}[sys.platform]
        cpu = {"aarch64":"arm64","arm64":"arm64","x86_64":"x64"}[platform.machine()]
        target = os_name+"-"+cpu
        programs = [[apps/target/"orders"], [shutil.which("node"), apps/"wasm32/run.mjs"]]
        sandbox = []
        if sys.platform=="darwin":
            programs.append([apps/"macos-system/orders"])
            profile = '(version 1)(allow default)(deny file-read* (subpath '+json.dumps(str(ROOT))+'))'
            sandbox = ["/usr/bin/sandbox-exec","-p",profile]
            assert subprocess.run([*sandbox,"/bin/test","-r",ROOT/"stdlib/Std.jalpkg"]).returncode == 1
        for command in programs:
            for data, expected in [(INPUT,OUTPUT),(b"?",b"200,10,0\n"),(b"",b"")]:
                result = subprocess.run([*sandbox,*command], input=data, cwd=apps, timeout=20,
                                        capture_output=True, env={"PATH":"/usr/bin:/bin","HOME":tmp})
                assert result.returncode==0 and result.stdout==expected, (command,result)
        for i,program in enumerate(programs):
            folder = root / ("data-" + str(i))
            folder.mkdir()
            # Keep the same runtime choice as the verified order program.
            image = [shutil.which("node"), demo/"wasm32/run.mjs"] if len(program)==2 else [demo/program[0].parent.name/"data"]
            first = subprocess.run([*sandbox,*image], cwd=folder, timeout=20, capture_output=True)
            assert first.returncode==0 and first.stdout==b"12345678901234567890.000000000001\n2024-03-01T00:00:00Z\n", first
            path = folder / "海湾.jdata"
            content = path.read_bytes()
            assert len(content)-4==int.from_bytes(content[:4],"big")
            duplicate = subprocess.run([*sandbox,*image], cwd=folder, timeout=20, capture_output=True)
            assert duplicate.returncode!=0 and path.read_bytes()==content
            server = [shutil.which("node"), service/"wasm32/run.mjs"] if len(program)==2 else [service/program[0].parent.name/"http"]
            with subprocess.Popen([*sandbox,*server], cwd=folder, stdout=subprocess.PIPE) as proc:
                try:
                    with selectors.DefaultSelector() as selector:
                        selector.register(proc.stdout, selectors.EVENT_READ)
                        assert selector.select(10), "no listener announced"
                    port = int(proc.stdout.readline())
                    for path in ("/", "/stop"):
                        conn = http.client.HTTPConnection("127.0.0.1",port,timeout=5)
                        conn.request("GET",path)
                        response = conn.getresponse()
                        assert response.status == 200 and response.read() == b"Jalium\n"
                        conn.close()
                    assert proc.wait(5) == 0
                finally:
                    if proc.poll() is None:
                        proc.kill()
        check(service)
        check(demo)
        check(apps)
        print("ok  verified distribution, 24 identical clean builds, standalone runs:",target,
              "wasm32", "macos-system" if sandbox else "")


if __name__ == "__main__":
    main()
