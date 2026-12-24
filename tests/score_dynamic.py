#!/usr/bin/env python3
"""Check the performance gates without starting compilers or writing artifacts."""
from contextlib import redirect_stderr
from copy import deepcopy
import io
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import measure  # noqa: E402
import score_dynamic as gate  # noqa: E402


class LocalInputs(unittest.TestCase):
    def test_live_sizes_does_not_need_saved_measurements(self):
        with patch.object(gate, "EVIDENCE", ROOT / "tests" / "no-such-baseline"), \
                patch.object(sys, "argv", ["score_dynamic.py", "--check", "sizes", "--stdin"]), \
                patch.object(sys, "stdin", io.StringIO("{}\n")):
            with self.assertRaisesRegex(ValueError, "incomplete dynamic image matrix"):
                gate.main()

    def test_missing_baseline(self):
        errors = io.StringIO()
        with patch.object(gate, "EVIDENCE", ROOT / "tests" / "no-such-baseline"), \
                patch.object(sys, "argv", ["score_dynamic.py"]), redirect_stderr(errors):
            with self.assertRaises(SystemExit) as failure:
                gate.main()
        self.assertEqual(failure.exception.code, 2)
        self.assertIn("missing local baseline", errors.getvalue())


@unittest.skipUnless(gate.EVIDENCE.is_file(), "requires local docs/performance.json")
class PerformanceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.saved = json.loads(gate.EVIDENCE.read_text(encoding="utf-8"))

    def command(self, *flags, data=None, expected=0):
        proc = subprocess.run([sys.executable, "-IB", gate.__file__, *flags],
                              input=data, text=True, capture_output=True)
        self.assertEqual(proc.returncode, expected, proc.stderr or proc.stdout)
        self.assertNotIn("Traceback", proc.stderr)
        return proc

    def test_recorded_pairs(self):
        for key in ("paired", "development"):
            for pair in self.saved[key].values():
                row = gate.compare(**pair, runtime_only=key == "development")
                before, after = row["bytes_before_after"]
                self.assertAlmostEqual(row["reduction_percent"], (1 - after / before) * 100)
                self.assertLess(row["reduction_percent"], 100)
                for k, (old, new) in row["median_before_after"].items():
                    self.assertEqual(row["speedup"][k], old / new)

    def test_different_input_or_mode(self):
        pair = self.saved["paired"]["reels"]
        for key, replacement in (("seed", 17), ("target", "other"), ("sha256", "f"*64)):
            after = deepcopy(pair["after"])
            after["config"][key] = replacement
            with self.assertRaisesRegex(ValueError, "mismatched"):
                gate.compare(pair["before"], after)
        with self.assertRaisesRegex(ValueError, "modes"):
            gate.compare(pair["before"], dict(pair["after"], variant="jalium-dev"))
        after = deepcopy(pair["after"])
        after["verified"]["stream_sha256"] = "0"*64
        with self.assertRaisesRegex(ValueError, "inputs or outputs"):
            gate.compare(pair["before"], after)

    def test_invalid_native_readings(self):
        for v in (0, -1, True, float("inf"), float("nan")):
            after = deepcopy(self.saved["paired"]["proposals"]["after"])
            after["samples"]["ns"][-1] = v
            with self.assertRaises(ValueError):
                gate.validate(after)
        after = deepcopy(self.saved["paired"]["reels"]["after"])
        after["verified"]["kernel_verified_per_variant"] -= 1
        with self.assertRaisesRegex(ValueError, "verified results"):
            gate.validate(after)

    def test_calls(self):
        for pair in self.saved["calls"].values():
            gate.call_result(**pair)
            for key, val in (("verified", 0), ("warm_sha256", "0"*64), ("node", "other"),
                             ("overflows", 0), ("release", True), ("wall_ns", 0)):
                with self.assertRaises(ValueError):
                    gate.call_result(pair["before"], dict(pair["after"], **{key: val}))

    def test_compile_limits(self):
        peak, idle = 32 * 1024**2, 8 * 1024**2
        ok = measure.limits_met
        self.assertTrue(ok("full", [1, 99.99999], peak))
        self.assertTrue(ok("local", [9.99999], peak, 99.99999, [idle]))
        self.assertTrue(ok("public", [10, 99], peak, 1, [idle, idle]))
        with redirect_stderr(io.StringIO()):
            self.assertFalse(ok("full", [1, 100, 2], peak))
            self.assertFalse(ok("full", [1], peak + 1))
            self.assertFalse(ok("local", [10], peak, 1, [idle]))
            self.assertFalse(ok("local", [1], peak, 100, [idle]))
            self.assertFalse(ok("public", [1], peak, 1, [idle + 1]))
            self.assertFalse(ok("public", [1, 2], peak, 1, [idle]))
            self.assertFalse(ok("public", [100], peak, 1, [idle]))
            self.assertFalse(ok("full", [float("nan")], peak))

    def test_same_source(self):
        # Synthetic pair metadata exercises both threshold boundaries.
        rows = []
        for name, pair in self.saved["calls"].items():
            old, new = deepcopy(pair["before"]), deepcopy(pair["after"])
            old.update(bytes=100 * new["bytes"], wall_ns=10000)
            new["wall_ns"] = 100
            rows.append({"selection": "all", "order": ["ordinary", "compact"],
                         "workload": name, "ordinary": old, "compact": new})
        results = gate.paired_results(rows)
        self.assertEqual(len(results), 4)
        self.assertTrue(all(all(row["checks"].values()) for row in results))
        for subset in ([], rows[1:], rows + rows[:1]):
            with self.assertRaises(ValueError):
                gate.paired_results(subset)
        for field in ("stream_sha256", "source_sha256", "warm_sha256", "compiler_sha256"):
            broken = deepcopy(rows)
            broken[2]["compact"][field] = "1" * 64
            with self.assertRaisesRegex(ValueError, field):
                gate.paired_results(broken)
        single = rows[0]
        single["selection"] = single["workload"]
        self.command("--check", "paired", "--stdin", data=json.dumps(single))
        single["ordinary"]["bytes"] -= 1
        single["compact"]["wall_ns"] += 1
        checks = gate.paired_results([single], 1)[0]["checks"]
        self.assertFalse(any(checks.values()))
        self.command("--check", "paired", "--stdin", data=json.dumps(single), expected=1)
        single["ordinary"]["compiler_sha256"] = single["compact"]["compiler_sha256"]
        with self.assertRaisesRegex(ValueError, "distinct"):
            gate.paired_results([single])
        self.command("--development", "--check", "paired", expected=2)

    def test_wrapping_pairs(self):
        rows = deepcopy(self.saved["wrapping_source"])
        scores = gate.paired_results(rows, wrapping=True)
        self.assertEqual(len(scores), 4)
        self.assertTrue(all(r["overflows"] == 0 and r["arithmetic"] == "wrapping" for r in scores))
        with self.assertRaisesRegex(ValueError, "arithmetic"):
            gate.paired_results(rows)
        with self.assertRaisesRegex(ValueError, "arithmetic"):
            gate.paired_results(self.saved["same_source"], wrapping=True)
        for key, value in (("stream_sha256", "0"*64), ("warm_sha256", "f"*64),
                           ("source_sha256", "a"*64), ("overflows", 1), ("source_lines", 42)):
            changed = deepcopy(rows)
            for compiler in ("ordinary", "compact"):
                changed[0][compiler][key] = value
            with self.assertRaises(ValueError):
                gate.paired_results(changed, wrapping=True)

    def test_new_inputs(self):
        for wrapping in (False, True):
            with self.subTest(wrapping=wrapping):
                scores = gate.stored_pairs(self.saved, wrapping=wrapping)
                self.assertEqual(len(scores), 8)
                self.assertEqual(len({row["seed"] for row in scores}), 2)
        repeated = {**self.saved, "other_inputs": {"same_source": self.saved["same_source"]}}
        with self.assertRaisesRegex(ValueError, "different random input"):
            gate.stored_pairs(repeated)

    def test_loop_controls_and_inputs(self):
        rows = self.saved["loops"]
        self.assertEqual({row["workload"] for row in rows}, {"affine", "checked"})
        for report in rows:
            group = next(item for item in report["results"] if item["min_rounds"] == 4194304)
            score = gate.loop_result(report)
            self.assertEqual(score["speedup"], group["speedup"])
            self.assertEqual(score["checks"]["paired_p05_100x"], group["paired_p05"] >= 100)
            with self.assertRaisesRegex(ValueError, "inputs or outputs"):
                gate.loop_result(dict(report, seed=report["seed"]+1))
            broken = deepcopy(report)
            broken["results"][-1]["raw_ns"]["ordinary"].pop()
            with self.assertRaisesRegex(ValueError, "timings"):
                gate.loop_result(broken)
            broken = deepcopy(report)
            broken["results"][0]["paired_p05"] *= 2
            with self.assertRaisesRegex(ValueError, "statistics"):
                gate.loop_result(broken)
            broken = deepcopy(report)
            broken["products"]["jalium"]["sha256"] = broken["products"]["ordinary"]["sha256"]
            with self.assertRaisesRegex(ValueError, "identical"):
                gate.loop_result(broken)
            self.command("--check", "loops", "--stdin", "--max-bytes", "1",
                         data=json.dumps(report), expected=1)
        duplicate = "\n".join(map(json.dumps, [rows[0], rows[0]]))
        failure = self.command("--check", "loops", "--stdin", data=duplicate, expected=1)
        self.assertIn("duplicate", failure.stderr)
        self.command("--development", "--check", "loops", expected=2)

    def test_cli_strict_limit(self):
        item = self.saved["cli"]["runs"][0]
        gate.cli_result(item)
        for value, passed in ((99.999, True), (100, False), (100.001, False)):
            record = dict(item, samples_ms=[value], under_100ms=int(passed),
                          n=1, p95=value, median=value, max=value)
            self.assertEqual(gate.cli_result(record)["checks"]["build_under_100_ms"], passed)
            with self.assertRaisesRegex(ValueError, "inconsistent"):
                gate.cli_result(dict(record, under_100ms=int(not passed)))

    def test_cli_suite(self):
        saved = {"cli": deepcopy(self.saved["cli"]), "current": self.saved["current"]}
        self.assertEqual(sum(r["n"] for r in gate.cli_suite(saved)), 1174)
        saved["cli"]["stress"]["sha256"] = "0"*64
        with self.assertRaisesRegex(ValueError, "sha256"):
            gate.cli_suite(saved)
        del saved["cli"]["runs"][0]
        with self.assertRaisesRegex(ValueError, "incomplete"):
            gate.cli_suite(saved)

    def test_native_options(self):
        for cpu, correct, wrong in (("x64", "-march=native", "-mcpu=native"),
                                    ("arm64", "-mcpu=native", "-march=native")):
            config = {"target": "linux-" + cpu, "flags": ["-O3", correct]}
            self.assertTrue(gate.native_optimized(config))
            config["flags"] = ["-O3", wrong]
            self.assertFalse(gate.native_optimized(config))

    def test_cpp_best_per_metric(self):
        for group in self.saved["comparisons"].values():
            row = gate.cpp_result(group)
            for k, score in row["scores"].items():
                def measure(name):
                    sample = group["variants"][name][k]
                    return sample if k == "size" else sample["max" if k == "compiler_peak_bytes" else "median"]

                best = min(map(measure, gate.CPP))
                self.assertEqual(score["cpp"], best)
                self.assertEqual(score["best_cpp"], [key for key in gate.CPP if measure(key) == best])
                self.assertEqual(k in row["failed"], measure("jalium") >= best)
        modified = deepcopy(self.saved["comparisons"]["reels_4096"])
        for record in modified["variants"].values():
            record["size"] = 48
        self.assertIn("size", gate.cpp_result(modified)["failed"])
        modified["variants"]["jalium"]["size"] = 47
        self.assertNotIn("size", gate.cpp_result(modified)["failed"])
        self.assertIn("image_within_46_bytes", gate.cpp_result(modified, 46)["failed"])
        del modified["variants"]["cpp-feedback"]
        with self.assertRaisesRegex(ValueError, "incomplete"):
            gate.cpp_result(modified)

    def test_cpp_paired_samples(self):
        group = deepcopy(self.saved["comparisons"]["reels_4096"])
        scores = gate.cpp_result(group)["scores"]
        for name in ("launch_ms", "single_us", "ns", "kernel_ns"):
            self.assertEqual(list(scores[name]["paired"]), scores[name]["best_cpp"])
            for choice, counts in scores[name]["paired"].items():
                a = group["variants"]["jalium"]["samples"][name]
                b = group["variants"][choice]["samples"][name]
                self.assertEqual(counts["faster"], sum(x < y for x, y in zip(a, b)))
                self.assertEqual(counts["slower"], sum(x > y for x, y in zip(a, b)))
                self.assertEqual(counts["tied"], sum(x == y for x, y in zip(a, b)))
        sample = group["variants"]["cpp-table"]
        sample["samples"]["ns"].pop()
        with self.assertRaisesRegex(ValueError, "raw C"):
            gate.cpp_result(group)

    def test_streams(self):
        for group in self.saved["independent_input"]:
            result = gate.stream_result(group)
            edits = result["metric"] == "ns"
            variants = group["variants"]
            best = (min if edits else max)(v[result["metric"]]["median"]
                                           for k, v in variants.items() if k.startswith("cpp"))
            self.assertEqual(best, result["cpp"])
            self.assertEqual(result["checks"]["faster_than_cpp"], result["speedup"] > 1)
            self.assertFalse(gate.stream_result(group, 1)["checks"]["image_within_1_bytes"])
        group = deepcopy(self.saved["independent_input"][0])
        group["verified"]["attempts"] -= 1
        with self.assertRaisesRegex(ValueError, "edit counters"):
            gate.stream_result(group)
        group = deepcopy(self.saved["independent_input"][-1])
        variant = group["variants"]["cpp"]
        variant["samples"]["start"][0] += 1
        with self.assertRaisesRegex(ValueError, "stream ranges"):
            gate.stream_result(group)
        variant["samples"]["start"][0] -= 1
        variant["samples"]["gib_per_s"][0] *= 2
        with self.assertRaisesRegex(ValueError, "stream samples|throughput"):
            gate.stream_result(group)
        variant["gib_per_s"] = gate.statistics_for(variant["samples"]["gib_per_s"])
        with self.assertRaisesRegex(ValueError, "throughput"):
            gate.stream_result(group)
        del group["variants"]["cpp-simd"]
        with self.assertRaisesRegex(ValueError, "protocol"):
            gate.stream_result(group)

    def test_stream_replay(self):
        for original in (self.saved["independent_input"][0], self.saved["independent_input"][2]):
            group = deepcopy(original)
            sample = group["verified"]["inputs"][0]
            group["verified"]["inputs"] = [sample]
            if group["config"]["workload"] == "stream-edits":
                from compare_edits import reference
                import random
                rng = random.Random(group["config"]["seed"])
                order = list(group["variants"])
                for _ in range(1 + len(group["variants"]["jalium"]["samples"]["build_ms"])):
                    rng.shuffle(order)
                data = rng.randbytes(group["config"]["bytes"])
                _, rejected = reference(data, sample[0], sample[1], True)
                group["verified"]["rejected"] = rejected
            gate.replay_stream(group)
            for i in (0, 1, 2, 3):
                old = sample[i]
                sample[i] = "0"*64 if i == 3 else old ^ 1
                with self.assertRaisesRegex(ValueError, "input stream"):
                    gate.replay_stream(group)
                sample[i] = old
        self.command("--check", "calls", "--replay-inputs", expected=2)

    def test_stream_live(self):
        group = self.saved["independent_input"][1]
        rows = [group["config"], group["verified"]]
        for name, record in group["variants"].items():
            samples = record["samples"]
            raw = []
            for i in range(len(samples["build_ms"])):
                build = {k: samples[k][i] for k in gate.BUILD}
                build.update(size=record["size"], sha256=record["image"])
                rows.append(dict(build, built=name))
                raw.append(build)
            raw.extend({k: v[i] for k, v in samples.items() if k not in gate.BUILD}
                       for i in range(len(samples["batch_us"])))
            rows.append({"result": name, "raw": raw})

        def parse():
            return gate.live_stream(io.StringIO("\n".join(map(json.dumps, rows))))

        self.assertEqual(gate.stream_result(parse()), gate.stream_result(group))
        del rows[-1]["raw"][-1]["load_ms"]
        with self.assertRaisesRegex(ValueError, "incomplete"):
            parse()
        rows.pop()
        with self.assertRaisesRegex(ValueError, "incomplete"):
            parse()

    def test_matrix(self):
        rows = deepcopy(self.saved["compile_matrix"]["reference"])
        score = gate.matrix_result(rows, 10000)
        self.assertEqual(score["groups"], 32)
        self.assertEqual(score["full"]["trials"], 3200)
        self.assertFalse(score["checks"]["image_within_10000_bytes"])
        self.assertEqual(score["idle_bytes"], max(r[k]["idle_bytes"]
                         for r in rows for k in ("local", "public")))
        with self.assertRaisesRegex(ValueError, "exactly once"):
            gate.matrix_result(rows[:-1]+[rows[0]])
        rows[0]["local"].update(accepted=99, max_ms=10.0, idle_bytes=8*1024**2+1)
        rows[1]["public"]["session_open_ms"] = 100
        rows[2]["full"]["peak_bytes"] = 32*1024**2+1
        data = "\n".join(map(json.dumps, rows))
        result = self.command("--check", "matrix", "--stdin", data=data, expected=1)
        checks = json.loads(result.stdout)["checks"]
        for key in ("local", "idle_within_8_mib", "open_under_100_ms", "peak_within_32_mib"):
            self.assertFalse(checks[key])
        rows[0]["hash"] = "0"*64
        with self.assertRaisesRegex(ValueError, "matrix input"):
            gate.matrix_result(rows)

    def test_sizes(self):
        rows = deepcopy(self.saved["image_sizes"])
        result = gate.image_sizes(rows, self.saved, 10000)
        self.assertEqual(sum(r["programs"] for r in result), 64)
        for r in result:
            self.assertEqual(r["at_most_one_percent"], sum(b*100 <= a for a, b in zip(r["before"], r["after"])))
            self.assertEqual(r["checks"]["image_within_10000_bytes"], max(r["after"]) <= 10000)
        with self.assertRaisesRegex(ValueError, "image matrix"):
            gate.image_sizes(rows[:-1])
        row = next(r for r in rows if r["dependent"])
        row["images"]["wasm32"]["ordinary"]["bytes"] += 1
        with self.assertRaisesRegex(ValueError, "Wasm size"):
            gate.image_sizes(rows, self.saved)
        row["control_reply"] = "00"
        with self.assertRaisesRegex(ValueError, "control probe"):
            gate.image_sizes(rows)

    def test_workers(self):
        rows = deepcopy(self.saved["workers"])
        groups = gate.worker_results(self.saved, rows)
        self.assertEqual([r["full"]["trials"] for r in groups], [800, 800, 100])
        for row in rows:
            for phase in ("full", "local", "public"):
                for key in ("samples", "limit", "accepted", "trials", "max", "first", "p95"):
                    self.assertIn(key, row[phase])
        with self.assertRaisesRegex(ValueError, "worker matrix"):
            gate.worker_results(self.saved, rows[:-1])
        v = rows[0]["local"]
        v.update(samples=[0] * 99 + [10], accepted=99, first=0, p95=0, max=10)
        data = "\n".join(map(json.dumps, rows))
        out = self.command("--check", "workers", "--stdin", data=data, expected=1)
        reports = [json.loads(line) for line in out.stdout.splitlines()]
        self.assertFalse(next(g for g in reports if g["host"] == rows[0]["host"] and
                              g["visibility"] == rows[0].get("visibility"))["checks"]["local"])
        v["accepted"] = 100
        with self.assertRaisesRegex(ValueError, "worker summary"):
            gate.worker_results(self.saved, rows)
        v["accepted"] = 99
        rows[0]["image_sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "worker reference"):
            gate.worker_results(self.saved, rows)

    def test_cpp_raw(self):
        group = self.saved["comparisons"]["reels_4096"]
        verified = dict(group["verified"], verified_per_variant=4098,
                        kernel_verified_per_variant=4096, batch_overflows=1, kernel_overflows=2)
        rows = [group["config"]]
        for name, variant in group["variants"].items():
            build = {k: variant[k]["median"] for k in gate.BUILD}
            build.update(size=variant["size"], sha256=variant["image"])
            run = {k: variant[k]["median"] for k in gate.RUN}
            rows.extend([dict(build, built=name), {"result": name, "raw": [build, run]}])
        rows.append(verified)

        def parse():
            return gate.live_cpp(io.StringIO("\n".join(map(json.dumps, rows))))

        summary = gate.cpp_result(parse())
        self.assertEqual((summary["builds"], summary["batches"]), (1, 1))
        rows[1]["size"] += 1
        with self.assertRaisesRegex(ValueError, "build samples"):
            parse()
        rows[1]["size"] -= 1
        del rows[2]["raw"][1]["ns"]
        with self.assertRaisesRegex(ValueError, "incomplete"):
            parse()
        rows.pop(2)
        with self.assertRaisesRegex(ValueError, "all four"):
            parse()

    def test_command_status(self):
        # Exercise automatic failure, including a request list with duplicate entries.
        current = self.saved["calls"]["reels"]["after"]
        reference = self.saved["calls"]["reels"]["before"]
        line = json.dumps(dict(current, wall_ns=reference["wall_ns"])) + "\n"
        result = self.command("--check", "calls", "--stdin", data=line, expected=1)
        self.assertFalse(json.loads(result.stdout)["checks"]["calls_100x"])
        result = self.command("--check", "calls", "--stdin", data=line + line, expected=1)
        self.assertIn("duplicate", result.stderr)
        result = self.command("--check", "cpp", "--stdin", data="[]", expected=1)
        self.assertIn("Cannot compare runs", result.stderr)
        self.command("--development", "--check", "cpp", expected=2)
        self.command("--check", "cli", "--max-bytes", "0", expected=2)
        self.command("--development")
        self.command()


if __name__ == "__main__":
    unittest.main()
