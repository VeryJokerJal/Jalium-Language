#!/usr/bin/env python3
"""Review observer records. This checker neither traces files nor runs a build."""
import json
import math
import sys
from collections import defaultdict

LIMITS = {"full": 100, "local": 10, "public_type": 100}
MIB = 1024 * 1024


def path_key(row):
    return tuple(row[name] for name in ("device", "host", "target"))


def number(v):
    return type(v) in (int, float) and math.isfinite(v) and v >= 0


def inspect(row):
    """Record times on the same clock. Missing evidence is never a pass."""
    fail, missing = set(), set()
    for key, maximum in (("peak_bytes", 32 * MIB), ("idle_bytes", 8 * MIB)):
        value = row.get(key)
        if not number(value):
            missing.add(key)
        elif value > maximum:
            fail.add(key)
    if not number(row.get("elapsed_ms")):
        missing.add("elapsed_ms")
    for key in ("offline", "output_matches", "reference_matches", "signature_ok"):
        if row.get(key) is False:
            fail.add(key)
        elif row.get(key) is not True:
            missing.add(key)
    for name in ("whole_tree_measured", "writes_traced", "timing_complete"):
        if row.get(name) is not True:
            missing.add(name)
    if row.get("source_lines") != 100000 or not row.get("fixture_id"):
        missing.add("fixture")
    writes, final = row.get("writes"), row.get("final_files")
    if not isinstance(writes, list) or not isinstance(final, list) or not final:
        missing.add("writes")
        return fail, missing
    seen = set()
    for event in writes:
        path = event.get("path")
        kind = event.get("kind")
        if not path or not kind:
            missing.add("event")
        elif kind == "final" and path in final:
            seen.add(path)
        elif kind == "browser_temp" and row.get("browser") is True and event.get("writer") == "browser":
            times = [row.get("ready_at"), row.get("manual_save_at"), event.get("at"), row.get("saved_at")]
            if not all(map(number, times)):
                missing.add("manual_save")
            elif times != sorted(times):
                fail.add("early_browser_write")
        else:
            fail.add("intermediate_file")
    if set(final) != seen:
        missing.add("missing_output_write")
    return fail, missing


def gate(plan):
    # Declare the reference-device matrix before the first run. Do not infer
    # required paths from successful results, which would hide missing paths.
    paths = {path_key(p) for p in plan["paths"]}
    if not paths:
        raise ValueError("empty device matrix")
    records = defaultdict(list)
    for event in plan["runs"]:
        key = path_key(event)
        if key not in paths or event["change"] not in LIMITS:
            raise ValueError("unknown path or change")
        records[key, event["change"]].append(event)
    report = []
    for path in sorted(paths):
        for change, limit in LIMITS.items():
            rows = records[path, change]
            errors, missing, fast = set(), set(), 0
            if len(rows) < 100:
                missing.add("fewer_than_100_trials")
            for row in rows:
                bad, unknown = inspect(row)
                errors.update(bad)
                missing.update(unknown)
                if number(row.get("elapsed_ms")) and row["elapsed_ms"] <= limit:
                    fast += 1
            if "elapsed_ms" not in missing and fast * 100 < 95 * len(rows):
                errors.add("time_limit")
            status = "FAIL" if errors else "UNVERIFIED" if missing else "PASS"
            report.append(dict(path=path, change=change, status=status, within_limit=fast,
                               total=len(rows), failures=sorted(errors), missing=sorted(missing)))
    return report


def replay():
    path = dict(device="lab-A", host="local", target="one")
    second = dict(path, target="two")
    row = dict(path, source_lines=100000, fixture_id="replay-only", change="full",
               elapsed_ms=95, peak_bytes=32 * MIB, idle_bytes=8 * MIB,
               offline=True, output_matches=True, reference_matches=True, signature_ok=True,
               timing_complete=True, whole_tree_measured=True, writes_traced=True,
               final_files=["app"], writes=[dict(kind="final", path="app")])
    def change(**kwargs):
        return dict(row, **kwargs)
    assert not any(inspect(row))
    assert "peak_bytes" in inspect(change(peak_bytes=32 * MIB + 1))[0]
    assert "idle_bytes" in inspect(change(idle_bytes=8 * MIB + 1))[0]
    assert "output_matches" in inspect(change(output_matches=False))[0]
    assert "writes_traced" in inspect(change(writes_traced=False))[1]
    transient = dict(path="out.o", kind="create_then_delete", writer="child")
    assert "intermediate_file" in inspect(change(writes=[transient] + row["writes"]))[0]
    temp = dict(kind="browser_temp", writer="browser", path="out.part", at=3)
    manual = change(browser=True, ready_at=1, manual_save_at=2, saved_at=4,
                    writes=[temp] + row["writes"])
    assert not any(inspect(manual))
    assert "early_browser_write" in inspect(dict(manual, manual_save_at=3.5))[0]
    assert "intermediate_file" in inspect(dict(manual, browser=False))[0]
    trials = [change(target=t, elapsed_ms=100 if i < n else 101)
              for t, n in (("one", 97), ("two", 94)) for i in range(100)]
    report = gate(dict(paths=[path, second], runs=trials))
    assert [item["status"] for item in report] == ["PASS", "UNVERIFIED", "UNVERIFIED",
                                                 "FAIL", "UNVERIFIED", "UNVERIFIED"]
    print("PASS synthetic observer replay only; no platform claims")


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        replay()
    else:
        result = gate(json.load(sys.stdin))
        print(json.dumps(result, indent=2, ensure_ascii=False))
        sys.exit(0 if all(r["status"] == "PASS" for r in result) else 1)
