#!/usr/bin/env python3
"""Check the saved measurements without running compilers or timed programs."""
import gzip
import json
import subprocess
import sys
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
BENCH = ROOT / "benchmarks"
REPORT = BENCH / "benchlang/dispatch.json.gz"
sys.path.insert(0, str(BENCH))
import verify
import compare
import development
from community import compute, scale_c


def requires_records(*paths):
    missing = [str(p) for p in paths if not (BENCH / p).is_file()]
    return unittest.skipIf(bool(missing), "missing local measurements: " + ", ".join(missing))


class ReportSelection(unittest.TestCase):
    @requires_records("results-native.json.gz", "results.json")
    def test_default_and_legacy(self):
        cmd = [sys.executable, "-IB", str(BENCH / "verify.py")]
        reports = []
        for name, args in (("results-native.json.gz", []), ("results.json", [str(BENCH / "results.json")])):
            data = verify.read_report(BENCH / name)
            result = subprocess.check_output(cmd + args, cwd=ROOT / "tests")
            self.assertEqual(json.loads(result), verify.evaluate(data))
            reports.append(data["compiler"]["native"])
        self.assertNotEqual(*reports)

    def test_missing_report(self):
        result = subprocess.run([sys.executable, "-IB", BENCH / "verify.py", BENCH / "not-a-report"],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("missing local report", result.stderr)
        self.assertNotIn("Traceback", result.stderr)

    def test_read_report(self):
        raw = b'{"items":[1,2]}'
        compressed = gzip.compress(raw, mtime=0)
        path = Mock(spec=Path)
        for payload in (raw, compressed):
            path.read_bytes.return_value = payload
            self.assertEqual(verify.read_report(path), {"items": [1, 2]})
        for payload in (b"", b"\x1f\x8b", compressed[:-5], compressed[:10]+b"\x07"+compressed[11:]):
            path.read_bytes.return_value = payload
            with self.assertRaises(ValueError):
                verify.read_report(path)


@requires_records("development.json.gz")
class PairedDevelopment(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = verify.read_report(BENCH / "development.json.gz")

    @requires_records("results-native.json.gz", "wire/x64-batch.json.gz")
    def test_paired_replay(self):
        self.assertIn(self.data["previous_revision"], (development.REVISION, development.LEGACY_REVISION))
        runs = self.data["runs"]
        results = development.check(runs)
        self.assertEqual(len(results), 12)
        current = verify.read_report(BENCH / "results-native.json.gz")["compiler"]
        x64 = verify.read_report(BENCH / "wire/x64-batch.json.gz")["builds"]["resident"]
        hashes = {"macos-arm64": current["native"], "linux-arm64": current["linux"],
                  "linux-x64": x64["compiler_sha256"]}
        for run in runs:
            self.assertEqual(run[0]["compiler_sha256"], hashes[run[0]["target"]])
        for r in results:
            self.assertIn("jalium-dev-previous", r["results"])
            self.assertEqual("cpp-feedback" in r["results"], r["mode"] == "dependent")
        with self.assertRaisesRegex(ValueError, "incomplete"):
            development.check([])
        with self.assertRaisesRegex(ValueError, "duplicate"):
            development.check([runs[0], runs[0]])

    def test_reject_modified_development_data(self):
        rows = self.data["runs"][0]

        def change_phase(records):
            records[1]["feed_ms"] += 1
            name = records[1]["built"]
            match = next(r for r in records if r.get("result") == name)
            match["raw"][0]["feed_ms"] += 1

        with self.assertRaisesRegex(ValueError, "empty"):
            development.check_run([])
        for change, message in (
            (change_phase, "build timing split"),
            (lambda r: r[0]["flags"].append("-O0"), "toolchain"),
            (lambda r: r[0].update(table_generation_ms=-1), "table generation"),
            (lambda r: r[-1]["raw"][-1].update(rss_method="wrong"), "memory counter"),
            (lambda r: r[0].update(previous_compiler_sha256="a"*64), "previous compiler"),
            (lambda r: r[0]["source_sha256"].update({"jalium-dev-previous": "b"*64}), "variant sources"),
            (lambda r: r[1].update(built="unpaired"), "order"),
            (lambda r: next(a for a in r if "verified_per_variant" in a).update(stream_sha256="c"*64), "inputs"),
            (lambda r: r[-1]["raw"][-1].update(kernel_ns=0), "invalid kernel_ns"),
            (lambda r: r[-1]["raw"][-1].update(batch_us=0), "batch units"),
            (lambda r: r[-1]["kernel_us"].update(median=0), "summary"),
        ):
            with self.subTest(message=message):
                updated = deepcopy(rows)
                change(updated)
                with self.assertRaisesRegex(ValueError, message):
                    development.check_run(updated)


class DevelopmentOptions(unittest.TestCase):
    def test_previous_requires_an_executable_and_a_jalium_variant(self):
        command = [sys.executable, "-IB", ROOT / "tools/compare_dynamic.py",
                   "--cxx", ROOT / "tests/no-such-compiler", "--lines", "2000", "--previous"]
        for path, variant, message in ((ROOT, "jalium-dev", "executable compiler"),
                                       (sys.executable, "cpp", "Jalium variant")):
            run = subprocess.run([*command, path, "--variants", variant], text=True, capture_output=True)
            self.assertEqual(run.returncode, 2)
            self.assertIn(message, run.stderr)
        for key in ("jalium-dev", "jalium-dev-previous"):
            product = ROOT / "bin" / ("compare-dynamic-reels-" + key)
            run = subprocess.run([*command, sys.executable, "--variants", "jalium-dev",
                                  "--compiler", product], text=True, capture_output=True)
            self.assertEqual(run.returncode, 2)
            self.assertIn("must be distinct", run.stderr)


class CompilationSamples(unittest.TestCase):
    def test_scale_reference(self):
        records = json.loads((BENCH / "community/scale-summary.json").read_bytes())
        self.assertEqual([item["lines"] for item in records], [100000, 1000000])
        for item in records:
            self.assertEqual(sorted(bytes.fromhex(item["input_hex"])), list(range(256)))
            for key in ("source_sha256", "binary_sha256", "output_sha256"):
                self.assertEqual(len(bytes.fromhex(item[key])), 32)
        archive = BENCH / "community/samples.json.gz"
        if archive.is_file():
            measured = [r for r in verify.read_report(archive)["scale"] if r["language"] == "Jalium"]
            self.assertEqual(records, [{k: row[k] for k in records[0]} for row in measured])

    def test_only_reels_requires_the_example(self):
        with patch.object(Path, "read_bytes", side_effect=FileNotFoundError) as read:
            for kind in ("project", "objects", "proposals"):
                self.assertTrue(list(compare.stages(kind, 10000)))
            read.assert_not_called()
            with self.assertRaises(FileNotFoundError):
                list(compare.stages("reels", 10000))
            read.assert_called_once()

    @requires_records("results-native.json.gz", "community/samples.json.gz",
                      "scalar-linux-arm64.jsonl", "scalar-macos-arm64.jsonl",
                      "wasm-batch.jsonl", "scalar-edits.jsonl")
    def test_shared_build_and_workloads(self):
        # Timing sessions run separately. Each one must identify the host
        # compiler that actually produced its programs.
        def rows(filename):
            return [json.loads(s) for s in (BENCH / filename).read_text().splitlines()]

        def archive(filename):
            return json.loads(gzip.decompress((BENCH / filename).read_bytes()))

        cc = archive("results-native.json.gz")["compiler"]
        community = archive("community/samples.json.gz")
        hosts = {"Darwin": cc["native"], "Linux": cc["linux"]}
        self.assertEqual({r["host"][0] for r in community["runs"]}, set(hosts))
        for run in community["runs"]:
            self.assertEqual(run["jalc_sha256"], hosts[run["host"][0]])

        sizes = [100000, 1000000]
        scale = {r["lines"]: r for r in community["scale"] if r["language"] == "Jalium"}
        self.assertEqual(sorted(scale), sizes)
        for host, key in (("linux", "linux"), ("macos", "native")):
            native = rows(f"scalar-{host}-arm64.jsonl")
            self.assertEqual([r["lines"] for r in native], sizes)
            for r in native:
                reference = scale[r["lines"]]
                self.assertEqual(r["target"], host + "-arm64")
                self.assertEqual(r["compiler"]["current"], cc[key])
                self.assertEqual(r["source_sha256"], reference["source_sha256"])
                if host == "linux":
                    self.assertEqual(r["products"]["current"],
                                     dict(size=reference["binary_bytes"], sha256=reference["binary_sha256"]))

        wasm = rows("wasm-batch.jsonl")
        self.assertEqual([r["lines"] for r in wasm], sizes)
        for r in wasm:
            self.assertEqual(r["source"], scale[r["lines"]]["source_sha256"])
            self.assertEqual(r["compiler"], cc["native"])
            self.assertEqual((r["rounds"], r["requests"]), (101, 128))

        edits = rows("scalar-edits.jsonl")
        self.assertEqual(len(edits), 32)
        for n in sizes:
            answers = set()
            for std in (False, True):
                part = [r for r in edits if (r["lines"], r["std"]) == (n, std)]
                self.assertEqual(len({r["target"] for r in part}), 8)
                for r in part:
                    self.assertEqual(r["compiler_sha256"], cc["native"])
                    self.assertEqual(len(r["edits"]), 100 if n == 100000 else 9)
                    self.assertEqual(r["checked"], 1 + len(r["edits"]))
                    if not std:
                        self.assertEqual(r["source_sha256"], scale[n]["source_sha256"])
                    answers.add(r["answers_sha256"])
            self.assertEqual(len(answers), 1)

    @requires_records("community/scale-c11.json", "community/samples.json.gz")
    def test_optimized_c_scale(self):
        data = verify.read_report(BENCH / "community/scale-c11.json")
        base = verify.read_report(BENCH / "community/samples.json.gz")
        rows = scale_c.check(data, base)
        self.assertEqual({(r["lines"], r["variant"]) for r in rows},
                         {(n, v) for n in (100000, 1000000) for v in ("Jalium", "C11", "C11-LTO")})
        for name, change in (
            ("missing", lambda d: d["rows"].pop()),
            ("duplicate", lambda d: d["rows"].append(d["rows"][0])),
            ("compiler", lambda d: d.update(compiler="0"*64)),
            ("command", lambda d: d["rows"][1].update(command="gcc input.c")),
            ("input", lambda d: d["rows"][-1].update(input_hex="00")),
            ("output", lambda d: d["rows"][-1].update(output_sha256="0"*64)),
            ("image", lambda d: d["rows"][0].update(binary_sha256="0"*64)),
            ("elapsed", lambda d: d["rows"][0]["run_ms_rss_bytes"][0].__setitem__(0, -1)),
        ):
            with self.subTest(name=name):
                altered = deepcopy(data)
                change(altered)
                with self.assertRaises(ValueError):
                    scale_c.check(altered, base)

    @requires_records("community/compute.json.gz", "community/samples.json.gz")
    def test_resident_community(self):
        path = BENCH / "community/compute.json.gz"
        measured = compute.check_archive(path)
        records = json.loads(gzip.decompress(path.read_bytes()))
        community = json.loads(gzip.decompress((BENCH / "community/samples.json.gz").read_bytes()))
        compilers = {d["host"][0]: d["compilers"] for d in community["traffic"]}
        for target, record in records.items():
            hosts = compilers[record["system"]]
            self.assertEqual(record["compiler_sha256"], hosts["jalc"])
            self.assertEqual(record["previous_sha256"], hosts["previous"])
            for name, case in record["cases"].items():
                samples = case["samples"]
                self.assertEqual(len(samples), 30)
                for key, cost in measured[target][name].items():
                    times = sorted(sample["total_ns"][key] for sample in samples)
                    self.assertEqual(cost, (times[14] + times[15]) / 512)
                    for position in range(6):
                        self.assertEqual(sum(s["order"][position] == key for s in samples), 5)

    @requires_records("community/compute.json.gz")
    def test_reject_bad_community_samples(self):
        path = BENCH / "community/compute.json.gz"
        record = json.loads(gzip.decompress(path.read_bytes()))["linux-arm64"]
        for title, change in (
            ("driver", lambda d, c, s: d.update(driver_sha256="0"*64)),
            ("optimization", lambda d, c, s: d["flags"]["C11-tuned"].remove("-O3")),
            ("program", lambda d, c, s: c["builds"]["C++20-tuned"].update(source_sha256="0"*64)),
            ("probe", lambda d, c, s: c.update(checks=0)),
            ("repeat", lambda d, c, s: s.update(input_sha256=c["samples"][1]["input_sha256"])),
            ("digest", lambda d, c, s: s.update(output_sha256="")),
            ("rotation", lambda d, c, s: s["order"].reverse()),
            ("invalid duration", lambda d, c, s: s["total_ns"].update(Jalium=True)),
            ("missing control", lambda d, c, s: s["total_ns"].pop("C11")),
            ("missing round", lambda d, c, s: c["samples"].pop()),
            ("summary", lambda d, c, s: c["median_ns_per_256"].update(Previous=0)),
        ):
            with self.subTest(case=title):
                data = deepcopy(record)
                case = data["cases"]["R07"]
                change(data, case, case["samples"][0])
                with self.assertRaises((ValueError, RuntimeError)):
                    compute.verify_record(data)

    @requires_records("results-native.json.gz")
    def test_import_timings(self):
        data = json.loads(gzip.decompress((BENCH / "results-native.json.gz").read_bytes()))
        rows = data["imports"]
        compiler = data["compiler"]
        targets = {r["target"] for r in rows}
        self.assertEqual(verify.check_imports(rows, targets, compiler)["builds"], 1440)
        repeat = verify.check_imports(data["imports_installed"], targets, compiler)
        self.assertEqual(repeat["builds"], 1440)
        trial = data["imports_concurrent"]
        self.assertEqual([r["image_sha256"] for r in trial],
                         [r["image_sha256"] for r in data["imports_installed"]])
        launch = data["import_first_use"]
        usage = verify.check_first_uses(launch, trial, False)
        self.assertEqual(set(usage), {"first", "second", "installed"})
        for mode in usage:
            times = [row[mode]["ms"] for row in launch["trials"]]
            self.assertEqual(usage[mode]["builds"], len(times))
            self.assertEqual(usage[mode]["under_100_ms"], sum(t < 100 for t in times))
            self.assertEqual(usage[mode]["max_ms"], max(times))
        truncated = dict(launch, trials=launch["trials"][:-1])
        with self.assertRaisesRegex(ValueError, "launch coverage"):
            verify.check_first_uses(truncated, trial, False)
        launch["trials"][0]["second"]["finish_ms"] += 1
        with self.assertRaisesRegex(ValueError, "import timing split"):
            verify.check_first_uses(launch, trial, False)
        sample = rows[0]["samples"]["explicit"][0]
        with self.assertRaisesRegex(ValueError, "import timing split"):
            sample["feed_ms"] += 1
            verify.check_imports(rows, targets, compiler)
        sample["feed_ms"] -= 1
        for row in rows:
            for group in row["samples"].values():
                group.pop()
        with self.assertRaisesRegex(ValueError, "samples"):
            verify.check_imports(rows, targets, compiler)

    @requires_records("results-native.json.gz")
    def test_every_round_counts(self):
        data = json.loads(gzip.decompress((BENCH / "results-native.json.gz").read_bytes()))
        comparison = verify.evaluate(data)
        paired = []
        for trial in data["resident"]["trials"]:
            costs = {s["name"]: sum(s["times_ns"]) for s in trial["samples"]}
            paired.append(costs["ordinary"] / costs["jalium"])
        self.assertEqual(len(paired), 11)
        self.assertAlmostEqual(min(paired), comparison["resident"]["min_speedup"])
        self.assertEqual(sum(r >= 100 for r in paired), comparison["resident"]["rounds_100"])
        self.assertEqual(all(r >= 100 for r in paired), comparison["goals"]["resident_every_round_100x"])
        for name in ("resident", "wide"):
            with self.subTest(name=name):
                partial = deepcopy(data)
                partial[name]["trials"].pop(0)
                partial[name]["args"]["rounds"] -= 1
                # This must be rejected before scoring any recomputed summary.
                with self.assertRaisesRegex(ValueError, name + " campaign coverage"):
                    verify.evaluate(partial)


@requires_records("wire/x64-batch.json.gz")
class X64Batches(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.path = BENCH / "wire/x64-batch.json.gz"
        cls.data = json.loads(gzip.decompress(cls.path.read_bytes()))

    @requires_records("benchlang/dispatch.json.gz")
    def test_measured_batches(self):
        build = self.data["builds"]["resident"]
        dispatch = json.loads(gzip.decompress(REPORT.read_bytes()))["platforms"]["linux-x64"]
        self.assertEqual(dispatch["compiler_sha256"], build["compiler_sha256"])
        score = verify.verify_x64_batch(self.data)
        row = score["x64_batch256"]
        times = [{s["name"]: s["times_ns"][0] for s in t["samples"]} for t in self.data["trials"]]
        costs = {k: sorted(t[k] for t in times)[17] for k in times[0]}
        candidates = {k for k in costs if k.startswith("cpp-")}
        self.assertEqual((len(times), len(candidates), row["checked"]), (35, 18, 8960))
        best = min(candidates, key=costs.get)
        self.assertEqual(best, row["cpp"])
        self.assertEqual(costs, {k: v["median"] for k, v in row["batch_ns"].items()})
        self.assertEqual(row["wins"], sum(t["jalium"] < t[best] for t in times))
        self.assertEqual(row["wins_against_all"], sum(all(t["jalium"] < t[k] for k in candidates) for t in times))
        self.assertEqual(row["rounds_100"], sum(t["ordinary"] >= t["jalium"] * 100 for t in times))
        self.assertEqual(row["over_single"], costs["single"] / costs["jalium"])
        cmd = [sys.executable, "-IB", str(BENCH / "verify.py"), str(self.path)]
        run = subprocess.run(cmd + ["--goals"], capture_output=True)
        self.assertEqual(run.returncode, int(bool(score["failed"])), run.stderr)
        self.assertEqual(json.loads(run.stdout), score)
        self.assertEqual(subprocess.run(cmd + ["--rebuild-imports"], capture_output=True).returncode, 2)

    def test_batch_evidence(self):
        for field, change in (
            ("batch", lambda d, b, t: d["args"].update(batch=128)),
            ("rounds", lambda d, b, t: d["trials"].pop()),
            ("target", lambda d, b, t: b.update(target="linux-arm64")),
            ("vector widths", lambda d, b, t: b.update(x64_lanes=[16])),
            ("flags", lambda d, b, t: b["flags"].append("-O0")),
            ("duplicate", lambda d, b, t: t["samples"].append(t["samples"][0])),
            ("order", lambda d, b, t: t["samples"].reverse()),
            ("control", lambda d, b, t: b.update(single_control_wasm_sha256=b["control_wasm_sha256"])),
            ("candidate", lambda d, b, t: b["products"].pop("cpp-32x4")),
            ("signed candidate", lambda d, b, t: b["products"].pop("cpp-signed-16x1")),
            ("source", lambda d, b, t: b["products"]["cpp-16x1"].update(source_sha256="0"*64)),
            ("warmup", lambda d, b, t: t["samples"][0].update(warmup_checked=0)),
            ("timing", lambda d, b, t: t["samples"][0].update(times_ns=[0])),
            ("coverage", lambda d, b, t: d["summary"]["resident"].update(extra={})),
            ("summary", lambda d, b, t: d["summary"]["resident"]["jalium"]["1"]["ns"].update(median=1)),
        ):
            with self.subTest(field=field):
                invalid = deepcopy(self.data)
                change(invalid, invalid["builds"]["resident"], invalid["trials"][0])
                with self.assertRaises(ValueError):
                    verify.verify_x64_batch(invalid)


@requires_records("benchlang/dispatch.json.gz")
class DispatchReports(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads(gzip.decompress(REPORT.read_bytes()))

    def test_all_requests_count_once(self):
        score = verify.verify_dispatch(self.data)
        failures = []
        for name, row in self.data["platforms"].items():
            actual = score["dispatch"][name]
            zero, others = (actual["groups"][k] for k in ("zero_seed", "other_seeds"))
            self.assertEqual((3, 48), (zero["samples"], others["samples"]))
            for k, ns in actual["total_ns"].items():
                self.assertEqual(ns, zero["total_ns"][k] + others["total_ns"][k])
            for group, is_zero in ((zero, True), (others, False)):
                times = [r["ns"] for r in row["records"] if (r["seed"] == 0) == is_zero]
                winner = min((k for k in times[0] if k.startswith("cpp-")),
                             key=lambda k: sum(t[k] for t in times))
                self.assertEqual(winner, group["best_cpp"])
                self.assertEqual(sum(t["jalium"] < t[winner] for t in times), group["wins"])
            totals = actual["total_ns"]
            if totals["ordinary"] < 100 * totals["jalium"]:
                failures.append(name + " cycle_100x")
            if totals[actual["best_cpp"]] <= totals["jalium"]:
                failures.append(name + " cycle_faster_than_cpp")
        self.assertEqual(failures, score["failed"])

    def test_reject_changed_evidence(self):
        # Use a fresh copy for each mutation so every failure has one cause.
        for field, change in (
            ("duration", lambda d, r: r["ns"].update(ordinary=r["ns"]["ordinary"] + 1)),
            ("answer", lambda d, r: r.update(answer=r["answer"] + 1)),
            ("seed", lambda d, r: r.update(seed=r["seed"] ^ 1)),
            ("time zero", lambda d, r: r["ns"].update(previous=0)),
            ("missing time", lambda d, r: r["ns"].pop("previous")),
            ("unscored time", lambda d, r: r["ns"].update(unlisted=1)),
            ("run type", lambda d, r: r.update(run=False)),
            ("seed type", lambda d, r: r.update(seed=float(r["seed"]))),
            ("request order", lambda d, r: d["records"].reverse()),
            ("program order", lambda d, r: r["order"].reverse()),
            ("missing order", lambda d, r: r.pop("order")),
            ("stage", lambda d, r: d.update(rounds=1)),
            ("calls", lambda d, r: d.update(calls=d["calls"] + 1)),
            ("target", lambda d, r: d.update(target="macos-arm64")),
            ("candidate", lambda d, r: d["products"].pop("cpp-128")),
            ("flags", lambda d, r: d["flags"].append("-O0")),
            ("peak", lambda d, r: d["runtime_peak_bytes"].update(jalium=0)),
            ("source", lambda d, r: d.update(source_sha256="0" * 64)),
            ("C++ source", lambda d, r: d["products"]["cpp-cycle"].update(source_sha256="0" * 64)),
            ("compiler", lambda d, r: d.update(previous_compiler_sha256=d["compiler_sha256"])),
            ("size", lambda d, r: d["products"]["ordinary"].update(size=0)),
            ("file", lambda d, r: d["products"]["previous"].update(sha256="bad")),
            ("control", lambda d, r: d["products"]["jalium"].update(sha256=d["products"]["ordinary"]["sha256"])),
            ("speedup", lambda d, r: d["summary"].update(previous_at_least_100x=52)),
            ("winner", lambda d, r: d["by_seed"][str(r["seed"])].update(best_cpp="jalium")),
            ("coverage", lambda d, r: d["by_seed"].pop("0")),
        ):
            with self.subTest(field=field):
                bad = deepcopy(self.data)
                run = bad["platforms"]["linux-x64"]
                change(run, run["records"][0])
                with self.assertRaises(ValueError):
                    verify.verify_dispatch(bad)

    @requires_records("results-native.json.gz", "wire/transport-native.json")
    def test_agreement_between_archives(self):
        data = json.loads(gzip.decompress((BENCH / "results-native.json.gz").read_bytes()))
        self.assertEqual(data["cycle"], self.data["platforms"]["macos-arm64"])
        full = verify.evaluate(data)
        self.assertEqual(len(full["goals"]), 45)
        control = verify.read_report(BENCH / "wire/transport-native.json")
        self.assertEqual(control["compiler_sha256"], data["compiler"]["native"])
        self.assertEqual(control["control_sha256"], data["wire"]["pipe_control"]["sha256"])
        self.assertEqual(control["seed"], data["batch256"]["seed"])
        self.assertEqual((control["record_bytes"], control["records_per_batch"]), (23688, 256))
        self.assertEqual((control["checked"], control["warmup_checked"]), (8960, 8960))
        self.assertEqual(len(control["samples_ns"]), 35)
        self.assertTrue(all(type(x) is int and x > 0 for x in control["samples_ns"]))
        self.assertEqual(verify.wire.distribution(control["samples_ns"]), control["transport_ns"])
        pipe = next(r["batch_ns"] for r in full["batch256"] if r["channel"] == "pipe")
        self.assertEqual(control["original_batch_ns"], pipe["jalium"])
        self.assertEqual(control["target_ns"], pipe["ordinary"]["median"] / 100)
        score = verify.verify_dispatch(self.data)["dispatch"]["macos-arm64"]
        for field, value in full["cycle"].items():
            self.assertEqual(value, score[field])
        data["cycle"]["by_seed"]["0"]["over_previous"] = -1
        with self.assertRaisesRegex(ValueError, "previous compiler summary"):
            verify.evaluate(data)

    def test_command_status(self):
        # Valid samples can miss an objective. Invalid input has a separate exit code.
        cmd = [sys.executable, "-IB", str(BENCH / "verify.py"), str(REPORT)]
        expected = verify.verify_dispatch(self.data)
        for flags, code in (([], 0), (["--goals"], int(bool(expected["failed"]))), (["--rebuild-imports"], 2)):
            run = subprocess.run(cmd + flags, capture_output=True)
            self.assertEqual(run.returncode, code, run.stderr)
            if code != 2:
                self.assertEqual(json.loads(run.stdout), expected)


if __name__ == "__main__":
    unittest.main()
