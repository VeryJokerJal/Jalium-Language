#!/usr/bin/env python3
"""Build the independent C++ batch controls for wasm_batch.mjs on stdout."""
import argparse
import base64
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import tempfile

SOURCE = Path(__file__).with_name("scalar_table.cpp")
FLAGS = ["--target=wasm32", "-std=c++20", "-O3", "-flto", "-fconstexpr-steps=100000000",
         "-fno-exceptions", "-fno-rtti", "-nostdlib", "-Wl,--no-entry,--export-memory,--strip-all",
         "-Wl,-z,stack-size=0,--initial-memory=65536,--max-memory=65536"]
VERSIONS = {"packed": [], "whole": ["-DWHOLE_ROWS"], "simd": ["-DWHOLE_ROWS", "-msimd128"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cxx", default="clang++")
    args = parser.parse_args()
    compiler = subprocess.check_output([args.cxx, "--version"], text=True).splitlines()[0]
    result = dict(compiler=compiler, source=sha256(SOURCE.read_bytes()).hexdigest(), images={})
    with tempfile.TemporaryDirectory() as folder:
        dest = Path(folder) / "app.wasm"
        for lines in (100000, 1000000):
            builds = result["images"][lines] = {}
            for key, extra in VERSIONS.items():
                flags = [*FLAGS, *extra, f"-DLINES={lines}"]
                subprocess.run([args.cxx, *flags, SOURCE, "-o", dest], check=True)
                data = dest.read_bytes()
                builds[key] = dict(flags=flags, sha256=sha256(data).hexdigest(),
                                   bytes=len(data), wasm=base64.b64encode(data).decode("ascii"))
    print(json.dumps(result))


if __name__ == "__main__":
    main()
