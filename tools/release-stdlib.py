"""Build deterministic offline archives from a verified Std2 checkout, or check existing files."""
import argparse
import hashlib
import io
import json
import posixpath
import re
from pathlib import Path
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[1]
TARGETS = {"macos-arm64": "m", "macos-x64": "d", "linux-arm64": "a", "linux-x64": "l",
           "windows-arm64": "v", "windows-x64": "w", "wasm32": "b", "macos-system": "j"}


def checksums(files):
    return "".join(f"{hashlib.sha256(data).hexdigest()}  {path}\n"
                   for path, data in sorted(files.items())).encode()


def archive(files, executables=()):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as output:
        for path, data in sorted({**files, "SHA256SUMS": checksums(files)}.items()):
            entry = zipfile.ZipInfo(path)
            entry.create_system = 3
            entry.external_attr = (0o100755 if path in executables else 0o100644) << 16
            output.writestr(entry, data, zipfile.ZIP_DEFLATED)
    return buf.getvalue()


def library(measurements):
    patterns = [
        "docs/stdlib-m13.md", "docs/stdlib-m13-summary.json",
        "docs/stdlib-m12.md", "docs/stdlib-m12-summary.json",
        "tests/tasks.jal", "tests/net*.jal", "tests/net.mjs", "tests/net-containers.py",
        "tests/isa/sockets.mjs", "tools/node-tcp.mjs",
        "docs/stdlib-streams.md", "tests/heap.jal", "tests/stream.jal", "tests/stream-random.jal", "tests/stream.mjs",
        "tests/data*.jal", "tests/directory.jal", "tests/data.mjs", "tests/isa/data.mjs",
        "stdlib/Std.jalpkg", "stdlib/Std.index.json", "stdlib/*.jal", "stdlib/src/*.jal",
        "stdlib/unicode/*.txt", "docs/stdlib.md", "docs/stdlib-release.md", "docs/stdlib-m9.md", "docs/stdlib-m9-summary.json", "docs/stdlib-m10.md", "docs/stdlib-m10-summary.json", "docs/language.md", "docs/stdlib-summary.json",
        "examples/standard/**/*.jal", "examples/standard/*.jalproj",
        "examples/orders/**/*.jal", "examples/orders/*.jalproj",
        "tools/pack-stdlib.mjs", "tools/standard-*.mjs", "tools/graphemes.mjs",
        "web/console.mjs", "web/system.mjs", "web/tcp.mjs", "tools/node-system.mjs",
        "tests/system.jal", "tests/system-slots.jal", "tests/system.mjs", "tests/isa/system.mjs", "tests/collections.mjs", "tests/ownership.mjs",
        "tests/exact.mjs", "tests/text-console.mjs", "tests/standard-orders.mjs", "tests/stdlib-paths.mjs"
    ]
    files = {}
    for pattern in patterns:
        matches = list(ROOT.glob(pattern))
        if not matches:
            raise ValueError("Missing release input: " + pattern)
        for path in matches:
            files[path.relative_to(ROOT).as_posix()] = path.read_bytes()
    # Use exactly the record which pins the binaries, without changing
    # the historical record in the working tree.
    files["docs/stdlib-m13-measurements.json"] = measurements
    # The offline handbook retains local section links and Std references.
    # Do not send readers to unrelated chapters outside the distribution.
    for name in files:
        if not name.endswith(".md"):
            continue

        def offline_link(match):
            label, href = match.groups()
            if href.startswith(("#", "https://", "http://")):
                return match.group()
            path = posixpath.normpath(posixpath.join(posixpath.dirname(name), href.split("#")[0]))
            return match.group() if path in files else label

        files[name] = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", offline_link, files[name].decode()).encode()
    files["README.md"] = """# Jalium Std2 · M13

请先阅读[安装与兼容说明](docs/stdlib-m13.md)及[标准库手册](docs/stdlib.md)。
请使用支持文件控制操作 31 和动态内存操作 32–35 的配套编译器及宿主，再将 `stdlib/Std.jalpkg` 放到工具链根目录下的 `stdlib/`。
文件流、内存流及堆块的用法见[字节流与动态内存](docs/stdlib-streams.md)。
本包包含库源、生成器、示例与回归用例源码。完整测试需要工具链源码树。
校验清单为 `SHA256SUMS`，可在本目录执行 `shasum -a 256 -c SHA256SUMS`。
""".encode()
    return archive(files)


def programs(name, text, expected):
    pkg = (ROOT / "stdlib/Std.jalpkg").read_bytes()
    prefix = b"S%d\n" % len(pkg) + pkg + b"R"
    files = {}
    executables = set()
    for target, tag in TARGETS.items():
        args = [ROOT / "bin/jalc"]
        image = subprocess.check_output(args, input=prefix + tag.encode() + text)
        if hashlib.sha256(image).hexdigest() != expected[target]:
            raise ValueError("Revalidate changed " + name + " image: " + target)
        suffix = ".exe" if target.startswith("windows") else ".wasm" if target=="wasm32" else ""
        path = target + "/" + name + suffix
        files[path] = image
        if target != "wasm32":
            executables.add(path)
    files["wasm32/system.mjs"] = (ROOT / "web/system.mjs").read_bytes()
    files["LICENSE-Unicode.txt"] = (ROOT / "stdlib/unicode/LICENSE.txt").read_bytes()
    return files, executables


def http_example(expected):
    files, executables = programs("http", (ROOT / "examples/standard/http/main.jal").read_bytes(), expected)
    for name in ("web/tcp.mjs", "tools/node-system.mjs", "tools/node-tcp.mjs"):
        files["wasm32/" + Path(name).name] = (ROOT / name).read_bytes()
    files["wasm32/run.mjs"] = b"""import fs from "node:fs"
import {runTcp} from "./tcp.mjs"
import {nodeSystem} from "./node-system.mjs"
import {nodeListener,nodeConnector} from "./node-tcp.mjs"
const image = fs.readFileSync(new URL("http.wasm", import.meta.url))
process.exitCode = await runTcp(image,{write:c=>process.stdout.write(String.fromCharCode(c))},
    {listen:nodeListener,connect:nodeConnector,system:nodeSystem([])}) & 255
"""
    files["README.md"] = """# Jalium HTTP
运行本平台的 http、http.exe 或 node wasm32/run.mjs。Wasm 需要支持 JSPI 的 Node。
程序仅监听 127.0.0.1 并打印临时端口。在另一终端访问 http://127.0.0.1:端口/ 。
访问 /stop 后停止接入并等待已有请求结束。明文演示服务仅供本机测试。
""".encode()
    return archive(files, executables)


def data_example(expected):
    files, executables = programs("data", (ROOT / "examples/standard/data/main.jal").read_bytes(), expected)
    files["wasm32/node-system.mjs"] = (ROOT / "tools/node-system.mjs").read_bytes()
    files["wasm32/run.mjs"] = b"""import fs from "node:fs"
import {runSystem} from "./system.mjs"
import {nodeSystem} from "./node-system.mjs"
const module = new WebAssembly.Module(fs.readFileSync(new URL("data.wasm", import.meta.url)))
process.exitCode = runSystem(module, {write:b=>process.stdout.write(Buffer.of(b))}, nodeSystem([])) & 255
"""
    files["README.md"] = """# Jalium Data

请在新建的可写目录中运行对应平台的 data、data.exe 或 node /路径/wasm32/run.mjs。
程序在当前目录独占新建 海湾.jdata，写入 4 字节大端长度与 UTF-8 JSON，按 7 字节分块读回。
预期输出 12345678901234567890.000000000001 和 2024-03-01T00:00:00Z。
同目录再次运行会拒绝覆盖并返回非零退出码。请保留原文件或换一个新目录。
""".encode()
    return archive(files, executables)


def applications(expected):
    folder = ROOT / "examples/orders"
    manifest = (folder / "standard.jalproj").read_text().splitlines()
    text = b"\n".join((folder / name).read_bytes() for name in manifest)
    files, executables = programs("orders", text, expected)
    files["wasm32/console.mjs"] = (ROOT / "web/console.mjs").read_bytes()
    files["wasm32/run.mjs"] = b"""import fs from "node:fs"
import {runConsole} from "./console.mjs"
const image=fs.readFileSync(new URL("orders.wasm",import.meta.url))
process.exitCode=runConsole(new WebAssembly.Module(image), {
  readInto: bytes=>fs.readSync(0,bytes,0,bytes.length,null),
  writeFrom: bytes=>fs.writeSync(1,bytes)
})
"""
    files["README.md"] = """# Jalium Orders

选择当前操作系统和架构下的 orders 或 orders.exe。在 macOS 上也可使用 macos-system/orders。
Wasm 使用 `node wasm32/run.mjs`。无需安装 Jalium 或标准库。若解压器忽略执行权限，请先为对应程序设置执行权限。

初始库存为 10。逐行输入 `+,1,4`、`?`、`-,1`，得到 `201,6,4`、`200,6,4`、`204,10,0`。
各列依次是状态、可用数、已预订数。输入结束后退出。一次运行只维护一份内存账本。
""".encode()
    return archive(files, executables)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--measurements", type=Path,
                        default=ROOT / "docs/stdlib-m13-summary.json",
                        help="pin the package and all 24 images to a measure-stdlib.py report")
    opts = parser.parse_args()
    subprocess.run(["node", "tools/pack-stdlib.mjs", "--check"], cwd=ROOT, check=True)
    measurements = opts.measurements.read_bytes()
    metrics = json.loads(measurements)
    # Host compiler updates are compatible when they produce the same
    # validated application. Pin the actual deliverables, not the host CPU.
    if hashlib.sha256((ROOT/"stdlib/Std.jalpkg").read_bytes()).hexdigest() != metrics["sha256"]["stdlib/Std.jalpkg"]:
        raise ValueError("Revalidate changed Std package with tools/measure-stdlib.py and --measurements")
    outputs = {"Jalium-Std2-M13.zip": library(measurements),
               "Jalium-HTTP-M13.zip": http_example(metrics["http"]["release_sha256"]),
               "Jalium-Data-M13.zip": data_example(metrics["files"]["release_sha256"]),
               "Jalium-Orders-M13.zip": applications(metrics["orders"]["release_sha256"])}
    outputs["SHA256SUMS"] = checksums(outputs)
    if not opts.check:
        opts.directory.mkdir(parents=True, exist_ok=False)
    for name, data in outputs.items():
        path = opts.directory / name
        if opts.check:
            if path.read_bytes() != data:
                raise ValueError("Release differs: " + str(path))
        else:
            with path.open("xb") as out:
                out.write(data)
        print(path, len(data))


if __name__ == "__main__":
    main()
