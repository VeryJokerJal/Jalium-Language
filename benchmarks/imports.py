#!/usr/bin/env python3
"""Compare whole and explicit Std imports on a macOS or Linux host. Images stay in pipes."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import statistics
import struct
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "benchmarks"), str(ROOT / "tools")]
import compare
import measure
from wire import matrix

# Exercise native image interpreters and Wasm outside the timed interval.
# The system target carries a Wasm module inside its desktop launch script.
RUN = r"""
import {readFileSync} from "node:fs"
import {machine} from "./tests/isa/host.mjs"
import {strict as assert} from "node:assert"
const [target,bytes]=process.argv.slice(1)
const input=Buffer.from(bytes,"hex"), packet=readFileSync(0)
assert(packet.length>0)
for (let pos=0;pos<packet.length;) {
  const size=packet.readUInt32LE(pos), length=packet.readUInt32LE(pos+4)
  pos+=8
  assert(size>0 && pos+size+length<=packet.length)
  let image=packet.subarray(pos,pos+size)
  const expected=packet.toString("utf8",pos+size,pos+size+length)
  pos+=size+length
  if(target==="macos-system"){
    const payload=/initWithBase64EncodedStringOptions\("([A-Za-z0-9+/]+=*)",0\)/.exec(image.toString())
    assert(payload)
    image=Buffer.from(payload[1],"base64")
  }
  if(target==="wasm32"||target==="macos-system"){
    const out=[]
    let index=0
    const env={read:()=>input[index++]??256, write:n=>out.push(n&255)}
    const instance=new WebAssembly.Instance(new WebAssembly.Module(image),{env})
    assert.equal(instance.exports.main(),0)
    assert.equal(Buffer.from(out).toString(),expected)
  }else{
    const result=machine(target,image)(input,{chunk:1,maxSteps:30000000})
    assert.equal(result.status,0)
    assert.equal(result.stdout.toString(),expected)
  }
}
"""


def program(name, lines):
    # Match package order so the development linker sees the same frame order.
    if name == "core":
        src = (ROOT / "examples/standard/core/main.jal").read_bytes()
        names = ("Collections", "IO.Console", "Convert", "Math", "Memory", "Text")
        return src, names, b"3\n42\n7\n", "42\n"
    src, answer = measure.project_source(lines, True, objects=name == "objects",
                                          proposals=name == "proposals", reels=name == "reels")
    before, marker, end = src.rpartition(b"main = { print ")
    if not marker or not end.endswith(b"; 0; }\n"):
        raise ValueError("unexpected application entry")
    call = end.split(b";", 1)[0]
    src = (before + b'main = { n = Convert.parseU32("5")?; do Console.writeU32(Math.max(n, ' +
           call + b')); 0; }\n')
    if src.count(b"\n") != lines or b"(read)" not in call:
        raise ValueError("line count or runtime input changed")
    return src, ("IO.Console", "Convert", "Math"), b"\x07", str(max(5, answer))


def build(compiler, request):
    start = time.perf_counter_ns()
    child = compare.measured_process([compiler], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    spawned = time.perf_counter_ns()
    with child.stdin as stream:
        stream.write(request)
    fed = time.perf_counter_ns()
    with child.stdout as stream:
        image = stream.read()
    phases = {}
    try:
        peak = compare.finish(child, phases)
    except RuntimeError as exc:
        raise RuntimeError(image[:300]) from exc
    end = time.perf_counter_ns()
    # A blocking write can overlap the child's initial reads. Keep it
    # inside the wall time and record CPU separately from all three spans.
    phases.update(spawn_ms=(spawned-start)/1e6, feed_ms=(fed-spawned)/1e6, finish_ms=(end-fed)/1e6)
    return image, dict(ms=(end-start)/1e6, peak_bytes=peak, **phases)


def sources(src, names):
    prefixes = {"explicit": "".join("use Std."+name+";" for name in names).encode(),
                "group": b"use Std;", "star": b"use Std.*;"}
    return {key: prefix+src for key, prefix in prefixes.items()}


def test(compiler, header, case, target, release, rounds):
    src, names, data, expected = case
    tag = (b"R" if release else b"") + measure.TAGS[target]
    units = sources(src, names)
    inputs = {key: header + tag + unit for key, unit in units.items()}
    reference = None
    samples = {key: [] for key in inputs}
    keys = list(inputs)
    for iteration in range(rounds):
        for key in keys:
            image, sample = build(compiler, inputs[key])
            sample["image_sha256"] = sha256(image).hexdigest()
            samples[key].append(sample)
            if reference is None:
                reference = image
            elif image != reference:
                raise RuntimeError(f"{target} {release=} {key} image differs from explicit imports")
        keys = keys[1:] + keys[:1]
    execute(target, data, [(reference, expected)])
    return dict(target=target, release=release, lines=src.count(b"\n"), expected=expected,
                source_sha256={k: sha256(v).hexdigest() for k, v in units.items()},
                input_sha256=sha256(data).hexdigest(), image_bytes=len(reference), image_sha256=sha256(reference).hexdigest(),
                median_ms={k: statistics.median(s["ms"] for s in group) for k, group in samples.items()},
                samples=samples)


def execute(target, data, images):
    packet = bytearray()
    for image, answer in images:
        expected = answer.encode()
        packet.extend(struct.pack("<II", len(image), len(expected)))
        packet.extend(image)
        packet.extend(expected)
    subprocess.run(["node", "--input-type=module", "-e", RUN, target, data.hex()],
                   cwd=ROOT, input=packet, check=True, timeout=120)


def sessions(header, case, target, count):
    src, names, data, answer = case
    unit = sources(src, names)["group"]
    _, _, baseline = matrix.build(header + measure.TAGS[target], unit)
    for kind, edit in (("local", measure.local_edits), ("public", measure.project_edits)):
        changes = list(edit(unit, count))
        answers = [str(max(5, (int(answer) + delta) & 0xffffffff)) for _, _, delta in changes]
        batch = []

        def collect(index, image):
            # Verify each image outside the timed edit, including intermediate
            # permutations. Bound the harness memory for long sessions.
            batch.append((image, answers[index]))
            if len(batch) == 64:
                execute(target, data, batch)
                batch.clear()

        session, final, _ = matrix.edit_session(
            target, unit, baseline, ((offset, value) for offset, value, _ in changes),
            package=header, on_edit=collect)
        if batch:
            execute(target, data, batch)
        for event, expected in zip(session["edits"], answers):
            event["expected"] = expected
        yield dict(target=target, kind=kind, lines=unit.count(b"\n"), expected=answers[-1],
                   source_sha256=sha256(unit).hexdigest(), final_sha256=sha256(final).hexdigest(),
                   input_sha256=sha256(data).hexdigest(), image_sha256=sha256(baseline).hexdigest(),
                   session=session)


def first_uses(compiler, header, copies, target):
    """Measure independently prepared copies. Do not create or modify any files."""
    src, names, _, _ = program("project", 100_000)
    unit = sources(src, names)["explicit"]
    request = header + measure.TAGS[target] + unit
    original = compiler.read_bytes()
    seen = set()
    for exe in [compiler, *copies]:
        stat = exe.stat()
        key = (stat.st_dev, stat.st_ino)
        if key in seen or exe.is_symlink() or not exe.is_file() or exe.read_bytes() != original:
            raise ValueError("need distinct, byte-identical compiler copies")
        seen.add(key)
    trials, expected = [], None
    for copy in copies:
        trial = {}
        for mode, path in (("first", copy), ("second", copy), ("installed", compiler)):
            image, sample = build(path, request)
            if expected is None:
                expected = image
            if not image or image != expected:
                raise RuntimeError("different import image at launch")
            trial[mode] = sample
        trials.append(trial)
    return dict(target=target, compiler_sha256=sha256(original).hexdigest(),
                request_sha256=sha256(request).hexdigest(), image_sha256=sha256(expected).hexdigest(),
                trials=trials, rss_method=compare.rss_method())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    targets = [key for key in measure.TAGS if key != "check"]
    parser.add_argument("--target", choices=targets+["all"], default=compare.target())
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--rounds", type=int, default=3)
    group.add_argument("--edits", type=int, help="measure this many local and public edits with use Std;")
    group.add_argument("--first-use", type=Path, nargs="+", metavar="COPY",
                       help="compare first and second launches of distinct pre-existing compiler copies")
    parser.add_argument("--require-limits", action="store_true")
    args = parser.parse_args()
    if args.rounds < 1:
        parser.error("positive rounds required")
    if args.edits is not None and not 1 <= args.edits <= 5039:
        parser.error("expected 1..5039 edits")
    compiler = ROOT / "bin/jalc"
    identity = sha256(compiler.read_bytes()).hexdigest()
    lib = (ROOT / "stdlib/Std.jalpkg").read_bytes()
    header = b"S%d\n" % len(lib) + lib
    failed = False
    if args.first_use:
        if args.target != compare.target() or args.require_limits:
            parser.error("--first-use only measures the native host, without --require-limits")
        try:
            result = first_uses(compiler, header, [p.absolute() for p in args.first_use], args.target)
        except (ValueError, OSError) as exc:
            parser.error(str(exc))
        print(json.dumps(result))
        return 0
    projects = measure.PROJECTS if args.edits else (*measure.PROJECTS, "core")
    for name in projects:
        case = program(name, 100_000)
        for target in targets if args.target == "all" else [args.target]:
            if args.edits:
                rows = sessions(header, case, target, args.edits)
            else:
                rows = (test(compiler, header, case, target, release, args.rounds) for release in (False, True))
            for row in rows:
                row.update(project=name, compiler_sha256=identity, stdlib_sha256=sha256(lib).hexdigest(),
                           rss_method=compare.rss_method())
                if args.edits:
                    session = row["session"]
                    limit = 10 if row["kind"] == "local" else 100
                    failed |= (session["ms"]["max"] >= limit or session["open"]["ms"] >= 100
                               or session["peak_bytes"] > 32*1024*1024 or session["max_idle_bytes"] > 8*1024*1024)
                else:
                    failed |= any(s["ms"] >= 100 or s["peak_bytes"] > 32*1024*1024
                                  for samples in row["samples"].values() for s in samples)
                print(json.dumps(row), flush=True)
    if (ROOT / "stdlib/Std.jalpkg").read_bytes() != lib:
        raise RuntimeError("standard library changed during measurement")
    if sha256(compiler.read_bytes()).hexdigest() != identity:
        raise RuntimeError("compiler changed during measurement")
    return int(failed and args.require_limits)


if __name__ == "__main__":
    sys.exit(main())
