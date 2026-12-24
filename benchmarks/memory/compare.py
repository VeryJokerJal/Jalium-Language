"""Rebuild and compare native Jalium and C11 on identical runtime inputs."""
import argparse
import hashlib
import json
import os
import platform
import random
import statistics
import struct
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
MIB = 1 << 20
SIZES = {"words": 7, "bytes": 20, "equality": 56, "threshold": 56, "stream": 4}
BATCHES = 256
TAGS = {("Darwin", "arm64"): "m", ("Darwin", "x86_64"): "d",
        ("Linux", "aarch64"): "a", ("Linux", "x86_64"): "l"}
FLAGS = ["-std=c11", "-O3", "-mcpu=native" if platform.machine() in ("aarch64", "arm64") else "-march=native"]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def build(folder, args, name, size, tag):
    paths, info = {}, {}
    query = name in ("threshold", "equality")
    src = (HERE / ("queries.jal" if query else name + ".jal")).read_bytes()
    defines = ["-DSIZE=" + str(size)]
    if name == "stream":
        defines.extend(["-DWORDS", f"-DBATCHES={BATCHES}"])
    else:
        defines.append("-D" + name.upper())
    if name == "equality":
        src = src.replace(b"<= key", b"== key")
    for label, compiler in [("jal", args.compiler), ("prior", args.previous)]:
        if compiler is None:
            continue
        product = folder / label
        data = sp.check_output([compiler], input=b"R" + tag.encode() + src)
        product.write_bytes(data)
        product.chmod(0o700)
        paths[label] = product
        info[label] = {"image": sha(data), "source": sha(src), "bytes": len(data)}
    variants = {"c": []}
    if query:
        for banks in (1, 4, 8):
            variants[f"c{banks}"] = [f"-DBANKS={banks}"]
        variants["cBlocks"] = ["-DBANKS=4", "-DBLOCKS"]
    else:
        variants["cFused"] = ["-DFUSED"]
        if name in ("words", "stream"):
            variants["cSplit"] = ["-DSPLIT"]
        if args.dot:
            variants["cDot"] = ["-DDOT"]
    for label, options in variants.items():
        product = folder / label
        flags = FLAGS + defines + options
        sp.run([args.cc, *flags, HERE / "reference.c", "-o", product], check=True)
        paths[label] = product
        info[label] = {"flags": flags, "image": sha(product.read_bytes()),
                       "bytes": product.stat().st_size}
    return paths, info


def response(name, bins, keys):
    if name in ("threshold", "equality"):
        values = list(bins)
        if name == "threshold":
            for i in range(1, 256):
                values[i] += values[i - 1]
        return b"".join(struct.pack("<I", values[k]) for k in keys)
    seed = keys[0]
    if name == "words":
        terms = [((v * 11 + seed) ^ 157) * 7 for v in range(256)]
    else:
        terms = [((((v ^ seed) + 73) & 255) * 13 - 19) & 255 for v in range(256)]
    total = seed + sum(x * y for x, y in zip(terms, bins))
    return f"{total & 0xffffffff}\n".encode()


def trial(meter, exe, payload, control, expected, input_file, resident):
    with sp.Popen([meter, exe], stdin=sp.PIPE if resident else input_file,
                  stdout=sp.PIPE, stderr=sp.PIPE) as child:
        if resident:
            child.stdin.write(payload)
            child.stdin.flush()
            if child.stdout.read(1) != b"\x01":
                raise RuntimeError(f"{exe.name} failed to load data")
            start = time.perf_counter_ns()
            child.stdin.write(control)
            child.stdin.flush()
            answer = child.stdout.read(len(expected))
            elapsed = time.perf_counter_ns() - start
            child.stdin.close()
            answer += child.stdout.read()
        else:
            answer = child.stdout.read()
        stats = child.stderr.read()
        if child.wait() or answer != expected:
            raise RuntimeError((exe.name, stats, answer[:48], expected[:48]))
    status, ns, rss = map(int, stats.split())
    if status:
        raise RuntimeError((exe.name, status))
    return [elapsed if resident else ns, rss if sys.platform == "darwin" else rss * 1024]


def stream_input(source, data, bins, rng):
    # A different permutation of the byte values per chunk lets us check
    # all 256 sums without making 256 passes over a gigabyte in Python.
    digest = hashlib.sha256()
    answer = bytearray()
    for _ in range(BATCHES):
        table = list(range(256))
        rng.shuffle(table)
        frequencies = [0] * 256
        for i, v in enumerate(table):
            frequencies[v] = bins[i]
        seed = rng.randbytes(1)
        chunk = data.translate(bytes(table)) + seed
        source.write(chunk)
        digest.update(chunk)
        answer.extend(b"\x01" + response("words", frequencies, seed))
    source.flush()
    return digest.hexdigest(), bytes(answer)


def benchmark(folder, meter, args, name, tag):
    size = SIZES[name] * MIB
    paths, images = build(folder, args, name, size, tag)
    rng = random.Random(0x4A414C + size)
    data = rng.randbytes(size) if not args.skew else bytes([93]) * size
    # Compute all 256 frequencies independently, once, outside the timers.
    bins = [data.count(v) for v in range(256)]
    rows = []
    variants = list(paths)
    stream = name == "stream"
    with tempfile.TemporaryFile(dir=folder) as source:
        if stream:
            digest, expected = stream_input(source, data, bins, rng)
            control = b""
        else:
            source.write(data)
            digest = sha(data)
        for mode in (["process"] if stream else args.mode):
            for i in range(-args.warmups, args.rounds):
                if not stream:
                    control = (rng.randbytes(1) if name in ("words", "bytes")
                               else b"\x00\xff\x00" + rng.randbytes(253))
                    expected = response(name, bins, control)
                    if mode == "process":
                        expected = b"\x01" + expected
                    source.seek(size)
                    source.write(control)
                    source.flush()
                shift = i % len(variants)
                order = variants[shift:] + variants[:shift]
                if (i // len(variants)) % 2:
                    order.reverse()
                samples = {}
                for label in order:
                    source.seek(0)
                    samples[label] = trial(meter, paths[label], data, control, expected, source,
                                           mode == "resident")
                if i >= 0:
                    rows.append({"mode": mode, "round": i, "control": control.hex(),
                                 "result": sha(expected), "measurements": samples})
            series = [x["measurements"] for x in rows if x["mode"] == mode]
            print(name, mode, "median ms / peak MiB", flush=True)
            for label in variants:
                ns, rss = [statistics.median(row[label][j] for row in series) for j in (0, 1)]
                print(f"  {label:>8} {ns / 1e6:9.3f} {rss / MIB:8.3f}", flush=True)
    return {"size": size, "batches": BATCHES if stream else 1,
            "data": digest, "images": images, "samples": rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compiler", type=Path, default=ROOT / "bin/jalc")
    parser.add_argument("--previous", type=Path)
    parser.add_argument("--cc", default=os.environ.get("CC", "clang"))
    parser.add_argument("--warmups", type=int, default=1)
    parser.add_argument("--rounds", type=int, default=9)
    parser.add_argument("--case", nargs="+", choices=SIZES,
                        default=["words", "bytes", "equality", "threshold"])
    parser.add_argument("--mode", nargs="+", choices=["resident", "process"], default=["resident", "process"])
    parser.add_argument("--skew", action="store_true", help="use one repeated input byte")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    tag = TAGS.get((platform.system(), platform.machine()))
    if not tag or sys.byteorder != "little" or args.rounds < 1 or args.warmups < 0:
        parser.error("require native macOS/Linux, positive rounds and nonnegative warm-ups")
    if "stream" in args.case and ("process" not in args.mode or args.skew):
        parser.error("stream measures whole processes and requires random input")
    macros = sp.check_output([args.cc, *FLAGS, "-dM", "-E", "-x", "c", "-"], input=b"")
    args.dot = b"__ARM_FEATURE_DOTPROD" in macros
    cpu = (sp.check_output(["sysctl", "-n", "machdep.cpu.brand_string"], text=True).strip()
           if sys.platform == "darwin" else platform.processor() or platform.machine())
    report = {"host": platform.platform(), "cpu": cpu, "target": "R" + tag,
              "compiler": sha(args.compiler.read_bytes()), "cpu_count": os.cpu_count(),
              "ram": os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE"),
              "cc": sp.check_output([args.cc, "--version"], text=True).strip(),
              "python": platform.python_version(), "driver": sha(Path(__file__).read_bytes()),
              "reference": sha((HERE / "reference.c").read_bytes()),
              "previous": sha(args.previous.read_bytes()) if args.previous else None,
              "warmups": args.warmups, "rounds": args.rounds, "skew": args.skew,
              "units": ["elapsed_ns", "peak_rss_bytes"], "workloads": {}}
    with tempfile.TemporaryDirectory(prefix="jal-memory-") as tmp:
        folder = Path(tmp)
        meter = folder / "meter"
        sp.run([args.cc, "-O2", HERE.parent / "community/meter.c", "-o", meter], check=True)
        for name in args.case:
            report["workloads"][name] = benchmark(folder, meter, args, name, tag)
            if args.output:
                args.output.write_text(json.dumps(report, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
