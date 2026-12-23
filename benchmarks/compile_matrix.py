#!/usr/bin/env python3
"""Repeat the macOS read-only development runs in docs/compile-matrix.jsonl.

The observer emits JSON Lines on stdout. Timing, the sandbox, byte-for-byte
rebuilds and execution checks belong to the original measurement tools.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from measure import PROJECTS, TAGS


def fields(part, tokens):
    if len(tokens) % 2:
        raise ValueError(f"incomplete metric {tokens}")
    for key, value in zip(tokens[::2], tokens[1::2]):
        if key in ("edit_median_ms", "edit_p95_ms"):
            key = key[5:]
        if key in part:
            raise ValueError(f"duplicate {key}")
        part[key] = int(value) if value.isdecimal() else float(value)


def sample(work, target, compiler, stress):
    lines, repeat = (1_000_000, 3) if stress else (100_000, 100)
    cmd = [sys.executable, "-IBu", "tests/readonly.py", "--measure", "--suite",
           "--lines", str(lines), "--workload", work, "--target", target, "--repeat", str(repeat)]
    if not stress:
        cmd.append("--require-limits")
    result = subprocess.run(cmd, cwd=ROOT, stdout=subprocess.PIPE, text=True, timeout=720)
    row = dict(work=work, target=target, exit=result.returncode)
    part = None
    verified = []
    for line in result.stdout.splitlines():
        words = line.split()
        if not words:
            continue
        tag = words[0]
        if tag == "native":
            if words[1:3] != [work, target]:
                raise ValueError("measurement for the wrong workload or target")
            part = row["full"] = {}
            fields(part, words[3:])
        elif tag == "source_sha256":
            row.update(hash=words[1], compiler=words[3])
        elif tag == "sha256":
            row["image"] = words[1]
        elif tag in ("local", "public_type"):
            part = row["local" if tag == "local" else "public"] = {}
            fields(part, words[1:])
        elif tag in ("object_edits", "joint_edits", "reel_edits", "median_ms", "under_limit_ms",
                     "session_open_ms", "edit_median_ms", "slowest_edit"):
            fields(part, words)
        elif line.startswith("All edits matched"):
            verified.append(part)
    if (result.returncode not in (0, 1) or "sandbox denies write access" not in result.stdout
            or "Every complete result checked by" not in result.stdout
            or row.get("compiler") != compiler or row.get("full", {}).get("lines") != lines
            or len(verified) != 2 or verified[0] is not row.get("local") or verified[1] is not row.get("public")
            or any(row[k].get("trials") != repeat for k in ("full", "local", "public"))):
        raise RuntimeError(f"invalid run for {work} {target}\n{result.stdout[-1500:]}")
    return row


def worker_sample(target, host, state, ref, current):
    cmd = [sys.executable, "-IBu", "tests/webkit.py", "--object-runs", "100",
           "--target", target, "--compare-native", "--raw"]
    if host == "Node":
        cmd.append("--node")
    elif state == "visible":
        cmd.append("--visible")
    output = subprocess.check_output(cmd, cwd=ROOT, text=True, timeout=720)
    header, checked, data = output.strip().splitlines()
    prefix = f"{host} worker, milliseconds "
    if (header != f"100000 lines, source sha256 {ref['hash']} compiler sha256 {current['wasm_sha256']}"
            or checked != f"{target} 201 native reference images checked" or not data.startswith(prefix)):
        raise ValueError(f"wrong source, compiler or native reference for {host} {target}")
    stats = json.loads(data[len(prefix):])
    if stats.get("visibility") != state or stats.get("target") != target:
        raise ValueError(f"unexpected worker or visibility for {host} {target}")
    return dict(host=host, source_sha256=ref["hash"], compiler_sha256=current["wasm_sha256"],
                native_sha256=current["native_sha256"], **stats)


def worker_hashes():
    return {k: sha256((ROOT / "bin" / name).read_bytes()).hexdigest()
            for k, name in (("native_sha256", "jalc"), ("wasm_sha256", "jalc.wasm"))}


def workers(check_path, require_limits):
    # Use the current development matrix, leaving historical scores untouched.
    from score_dynamic import matrix_result, read_rows, worker_results

    current = worker_hashes()
    with (ROOT / "docs/compile-matrix.jsonl").open() as file:
        reference = read_rows(file)
    if matrix_result(reference)["compiler_sha256"] != current["native_sha256"]:
        raise ValueError("the native matrix uses another compiler")
    if check_path:
        with check_path.open() as file:
            rows = read_rows(file)
    else:
        refs = [r for r in reference if r["work"] == "proposals"]
        rows = []
        for host, state in (("Node", None), ("WebKit", "visible"), ("WebKit", "hidden")):
            for ref in refs:
                target = ref["target"]
                if state == "hidden" and target != "wasm32":
                    continue
                row = worker_sample(target, host, state, ref, current)
                rows.append(row)
                print(json.dumps(row, separators=(",", ":"), allow_nan=False), flush=True)
    if current != worker_hashes() or any(r["native_sha256"] != current["native_sha256"] for r in rows):
        raise ValueError("worker reference compiler changed")
    saved = dict(current=current, compile_matrix=dict(reference=reference))
    results = worker_results(saved, rows)
    if check_path:
        for summary in results:
            print(json.dumps(summary, allow_nan=False))
    return int(require_limits and any(not all(s["checks"].values()) for s in results))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--stress", action="store_true", help="1M lines, 3 trials, diagnostic only")
    mode.add_argument("--workers", action="store_true",
                      help="run Node, visible WebKit windows and the hidden wasm32 control")
    mode.add_argument("--check-workers", type=Path, help="check saved worker JSON Lines and report limits")
    parser.add_argument("--require-limits", action="store_true",
                        help="also fail if any worker sample misses its time limit")
    args = parser.parse_args()
    if args.workers or args.check_workers:
        return workers(args.check_workers, args.require_limits)
    if args.require_limits:
        parser.error("--require-limits is for worker runs. Native 100K runs already enforce limits.")
    compiler = sha256((ROOT / "bin/jalc").read_bytes()).hexdigest()
    status = 0
    for work in PROJECTS:
        for target in TAGS:
            if target == "check":
                continue
            row = sample(work, target, compiler, args.stress)
            print(json.dumps(row, separators=(",", ":"), allow_nan=False), flush=True)
            # Preserve all 32 groups, including any missed limits.
            status |= row["exit"]
    return status


if __name__ == "__main__":
    sys.exit(main())
