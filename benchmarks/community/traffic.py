#!/usr/bin/env python3
"""Separate child CPU and pipe wall time. Run after the regular paired tests.

The two metrics have different boundaries. Never subtract echo timings to
estimate kernel throughput. CPU includes process start and exit. No user data
is compiled into an image, and every byte returned by each child is checked.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import random
import select
import shutil
from statistics import median
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from compare import HERE, HOSTS, ROOT, require
from dynamic import packet, stream_exchange


def digest(data):
    return hashlib.sha256(data).hexdigest()


def decimal(rng):
    words = [0, -1, 1, -(1 << 127), (1 << 127)-1, -(1 << 63), (1 << 63)-1]
    words.extend(rng.getrandbits(128) for _ in range(256-len(words)))
    rng.shuffle(words)
    data = b"".join((x % (1 << 128)).to_bytes(16, "little") for x in words)
    # Interpret the same bytes independently at each width.
    lines = (str(int.from_bytes(data[i:i+width], "little", signed=signed))
             for i in range(0, len(data), 16)
             for width, signed in ((4, True), (8, True), (8, False), (16, True), (16, False)))
    return data, ("\n".join(lines)+"\n").encode()


def build(args, folder, tag, cpu):
    jobs = {"decimal": {}, "R15": {}}
    env = dict(os.environ, TMPDIR=str(folder))
    for name in jobs:
        source = (HERE / (name+".jal")).read_bytes()
        for version, path in (("Jalium", args.jalc), ("previous", args.previous)):
            if not path:
                continue
            image = subprocess.check_output([path], input=b"R"+tag+source, env=env, timeout=30)
            exe = folder / (name+"-"+version)
            exe.write_bytes(image)
            exe.chmod(0o700)
            jobs[name][version] = exe
    # A separate control echoes each 4 KiB frame intact, with the same
    # partial-read and write policy as the one-frame division program.
    exe = folder / "echo"
    source = b"""buffer data[4096];
        main [n=read into data[0..data.size]]={
            n==0=>0; n!=data.size=>65;
            write from data[0..data.size];
            next read into data[0..data.size];
        }"""
    exe.write_bytes(subprocess.check_output([args.jalc], input=b"R"+tag+source, env=env, timeout=30))
    exe.chmod(0o700)
    jobs["R15"]["echo"] = exe
    exe = folder / "c11"
    flags = ["-std=c11", "-O3", "-pipe", "-DCASE=15",
             "-mcpu=native" if cpu in ("arm64", "aarch64") else "-march=native",
             "-Wl,-x" if sys.platform == "darwin" else "-s"]
    subprocess.run([args.cc, *flags, HERE / "dynamic.c", "-o", exe], env=env, timeout=60, check=True)
    jobs["R15"]["C11"] = exe
    if args.kaulac:
        path = folder / "division.kl"
        path.write_bytes((HERE / "kaula/frames.kl").read_bytes()+b"\n"+
                         (HERE / "kaula/batch15.kl").read_bytes())
        subprocess.run([args.kaulac, "-cc", args.cc, "-release", "-no-cache",
                        "-output-dir", folder, path], check=True, timeout=90,
                       stdout=subprocess.DEVNULL, env=env)
        jobs["R15"]["Kaula"] = path.with_suffix("")
    return jobs


def timed(path, data, answer):
    child = subprocess.Popen([path], stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0)
    try:
        ns = stream_exchange(child, data, answer)
        child.stdin.close()
        if not select.select([child.stdout], [], [], 10)[0]:
            raise TimeoutError("child ignored EOF")
        require("trailing output", child.stdout.read(1), b"")
        _, code, usage = os.wait4(child.pid, 0)
        child.returncode = os.waitstatus_to_exitcode(code)
        require(path.name+" exit", child.returncode, 0)
        return dict(wall_ns=ns, user_ns=round(usage.ru_utime*1e9), system_ns=round(usage.ru_stime*1e9))
    finally:
        if child.returncode is None:
            child.kill()
            child.wait()
        child.stdin.close()
        child.stdout.close()


def measure(name, images, frames, sessions, seed):
    rng = random.Random(seed)
    order_rng = random.Random(seed+1)
    rows = []
    versions = list(images)
    # Warm up each executable, then use new processes with new frames.
    for turn in range(sessions+1):
        size = frames if turn else 1
        pairs = (decimal(rng) if name == "decimal" else packet(name, rng) for _ in range(size))
        data, out = map(b"".join, zip(*pairs))
        if turn % len(versions) == 1:
            order_rng.shuffle(versions)
        outputs = {}
        for version in versions:
            outputs[version] = timed(images[version], data, data if version == "echo" else out)
        if turn:
            rows.append(dict(input_sha256=digest(data), output_sha256=digest(out), samples=outputs))
            versions = versions[1:]+versions[:1]
    return dict(frames=frames, seed=seed, rows=rows,
                bytes={lang: path.stat().st_size for lang, path in images.items()})


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--jalc", type=Path, default=ROOT / "bin/jalc")
    cli.add_argument("--previous", type=Path, help="earlier compiler supporting the same types")
    cli.add_argument("--kaulac", type=Path, help="optional prebuilt Kaula on Linux")
    cli.add_argument("--sessions", type=int, default=9)
    cli.add_argument("--frames", type=int, default=4096)
    cli.add_argument("--decimal-frames", type=int, default=4)
    cli.add_argument("--seed", type=int, default=20261223)
    cli.add_argument("--cc", default=os.environ.get("CC", "cc"))
    cli.add_argument("--json", action="store_true")
    args = cli.parse_args()
    host = platform.system(), platform.machine()
    if host not in HOSTS or not shutil.which(args.cc):
        cli.error("requires Linux or macOS and a C compiler")
    if args.kaulac and host[0] != "Linux":
        cli.error("the Kaula frame reader requires Linux")
    if min(args.sessions, args.frames, args.decimal_frames) < 1:
        cli.error("positive sample counts required")
    result = dict(host=host, sessions=args.sessions, seed=args.seed,
                  cc=subprocess.check_output([args.cc, "--version"], text=True).splitlines()[0],
                  compilers={k: digest(v.read_bytes()) for k,v in vars(args).items() if isinstance(v, Path)})
    with tempfile.TemporaryDirectory(prefix="jalium-traffic-") as temp:
        jobs = build(args, Path(temp), HOSTS[host].encode(), host[1])
        for name, images in jobs.items():
            frames = args.decimal_frames if name == "decimal" else args.frames
            data = measure(name, images, frames, args.sessions, args.seed)
            result[name] = data
            if not args.json:
                print(name, frames, "frames per process, median ns per 256 inputs")
                for version, size in data["bytes"].items():
                    samples = [row["samples"][version] for row in data["rows"]]
                    print(version, size, "bytes", {k: median(s[k] for s in samples)/frames for k in samples[0]})
    if args.json:
        print(json.dumps(result))


if __name__ == "__main__":
    main()
