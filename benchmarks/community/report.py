#!/usr/bin/env python3
"""Recalculate per-task medians and rankings from the recorded samples."""
import argparse
import gzip
import hashlib
import json
import math
from pathlib import Path
from statistics import median
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from compare import CASES, ROOT, summary

ARCHIVE = HERE / "samples.json.gz"


def require(test, detail):
    if not test:
        raise ValueError(detail)


def fingerprint():
    digest = hashlib.sha256()
    for folder, globs in [(ROOT / "compiler", ("*.jas", "self/*.jal")),
                          (ROOT, ("jal", "benchmarks/native_scale.py", "benchmarks/native_scale_meter.c")),
                          (CASES, ("*.jal", "expected.json")),
                          (HERE, ("*.c", "*.jal", "kaula/*.kl", "compare.py", "kaula.py", "dynamic.py", "traffic.py"))]:
        for pattern in globs:
            for path in sorted(folder.glob(pattern)):
                if path.name.startswith("."):
                    continue
                digest.update(path.relative_to(ROOT).as_posix().encode() + b"\0")
                digest.update(hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def check_verdict(key, wanted, lang, observed, file_size):
    """Recompute the semantic label independently of the timing summary."""
    state = observed["state"]
    if "status" in observed:
        status, out = observed["status"], observed["stdout"]
        require(isinstance(file_size, int) and file_size > 0, key+" ran without an executable")
        expected = "unexpected"
        if key == "R16":
            if (status, out) == (0, "44\n"):
                expected = "wrapped"
            elif (status, out) == (-6, ""):
                expected = "trapped"
        elif (status, out) == (wanted["status"], wanted["stdout"]):
            expected = "matched"
        elif key == "R12" and (status, out) == (1, "1\n"):
            expected = "assertion status 1"
        # Failed runtime diagnostics may have the same status and stdout as
        # the expected trap. The measuring process also checked stderr.
        valid = state == expected or (state == "unexpected" and expected in ("trapped", "assertion status 1"))
    elif state == "no image":
        valid = file_size is None
    else:
        valid = (file_size is None and type(observed.get("artifact")) is bool and
                 isinstance(observed["build_code"], int) and observed["build_code"] != 0 and
                 (state == "rejected" or (state == "overflow" and key == "R16" and
                                          observed["build_code"] == 65 and not observed["artifact"])))
    passed = state in ("matched", "overflow", "wrapped", "trapped", "assertion status 1")
    require(valid and observed["passed"] is passed, key+" inconsistent "+lang+" verdict")
    if lang == "Jalium":
        require(state == ("overflow" if key == "R16" else "matched"), key+" Jalium regression")


def check(run):
    dynamic = run.get("dynamic", False)
    kaula = "kaulac_sha256" in run
    peer = "Kaula" if kaula else "C"
    cases = json.loads((CASES / "expected.json").read_text())
    require(all(type(run[k]) is int and run[k] > 0 for k in ("runs", "builds")),
            "invalid sample count")
    require(len(bytes.fromhex(run["jalc_sha256"])) == 32, "missing compiler hash")
    if kaula:
        require(len(bytes.fromhex(run["kaulac_sha256"])) == 32, "missing Kaula hash")
    if dynamic:
        require(type(run["frames"]) is int and run["frames"] > 0 and
                type(run["stream_runs"]) is int and run["stream_runs"] >= 0, "invalid stream dimensions")
    rows = run["rows"]
    ids = ["R07", "R08", "R15"] if dynamic else list(cases)
    if run.get("coalesce"):
        require(dynamic, "coalescing requires a dynamic run")
        ids = ["R15"]
    require([row["id"] for row in rows] == ids, "incomplete case list")
    comparable = []
    for row in rows:
        key = row["id"]
        require(set(row["samples"]) == {"Jalium", peer}, key + " invalid competitors")
        if kaula and not dynamic:
            require(set(row["checks"]) == {"Jalium", peer}, key+" missing verdict")
            for lang, verdict in row["checks"].items():
                check_verdict(key, cases[key], lang, verdict, row["samples"][lang]["bytes"])
            pair = all(x["state"] == "matched" for x in row["checks"].values())
            require(pair == row["paired"], key + " inconsistent pairing")
        else:
            pair = key != "R16"
        if pair:
            comparable.append(row)
        for lang in ("Jalium", peer):
            raw = row["samples"][lang]
            real = pair or (not kaula and lang == "C")
            lengths = dict(build_ns=run["builds"], build_rss=run["builds"],
                           run_ns=run["runs"] if real else 0, run_rss=run["runs"] if real else 0)
            if dynamic:
                sessions = run.get("sessions", 1)
                require(type(sessions) is int and sessions > 0, "invalid session count")
                lengths["batch_ns"] = run["runs"] * sessions
                if run.get("resident_rss"):
                    lengths["idle_rss"] = sessions
                if run["stream_runs"]:
                    lengths["stream_batch_ns"] = run["stream_runs"] * sessions
            require(set(raw) == set(lengths) | {"bytes"}, key + " unexpected fields")
            for field, size in lengths.items():
                values = raw[field]
                require(len(values) == size, key + " sample count for " + field)
                require(all(type(n) in (int, float) and math.isfinite(n) and n >= 0 and
                            (n or field.endswith("rss"))
                            for n in values), key + " invalid sample for " + field)
            if real:
                require(type(raw["bytes"]) is int and raw["bytes"] > 0, key + " missing executable")
            if key == "R16" and lang == "Jalium":
                require(raw["bytes"] is None, "rejected build left an executable")
    if kaula and not dynamic:
        for lang in ("Jalium", peer):
            passed = sum(row["checks"][lang]["passed"] for row in rows)
            require(passed == run["scores"][lang], lang + " inconsistent semantic score")
        require(len(comparable) == run["pairs"], "pair count")
    stats = summary(comparable, peer) if comparable else {}
    require(stats == run["summary"], "summary differs from raw measurements")
    return comparable, peer, stats


def series(row, lang, metric):
    values = row["samples"][lang][metric]
    return median(values) if isinstance(values, list) else values


def differences(row, peer, metric, count):
    a, b = (row["samples"][lang][metric] for lang in ("Jalium", peer))
    width = len(a) // count
    return [median(b[i:i+width]) - median(a[i:i+width]) for i in range(0, len(a), width)]


def directions(row, peer, metric, count):
    return "".join("+" if x > 0 else "-" if x < 0 else "="
                   for x in differences(row, peer, metric, count))


def semantic_table(runs):
    pairs = [run for run in runs if "scores" in run]
    if not pairs:
        return
    expected = json.loads((CASES / "expected.json").read_text())
    labels = ("打印", "优先级", "位运算", "移位与取反", "奇偶与绝对值", "循环求和",
              "冒泡排序", "递归", "可变全局量", "连续数组", "记录与成员", "断言", "标签跳转",
              "一元取负", "带符号除法与余数", "窄整数溢出", "四层嵌套")
    names = {"matched": "通过", "overflow": "编译拒绝，退出 65", "wrapped": "输出 44",
             "trapped": "运行时中止", "assertion status 1": "通过，退出 1",
             "rejected": "编译失败", "unexpected": "结果不同", "no image": "未生成文件"}
    for group in pairs:
        check(group)
    def header(run):
        return " ".join(run["host"])+(" 发布" if run["release"] else " 开发")
    def result(row, lang):
        state = row["checks"][lang]["state"]
        link = "../../tests/community/"+row["id"]+".jal" if lang == "Jalium" else "kaula/"+row["id"]+".kl"
        return "["+names[state]+"]("+link+")"
    print("## 逐关功能复核\n")
    print("各结果链接到对应源码。输出列用空格分隔各行，末尾换行也参与核对。"
          "R12 还要求假断言之后的语句不执行，R16 分别检查各语言的溢出策略。\n")
    print("| 关卡 | 行为 | Jalium 输出或诊断 | Jalium 各轮 | "+
          " | ".join("Kaula "+header(run) for run in pairs)+" |")
    print("|"+" --- |"*(4+len(pairs)))
    for label, rows in zip(labels, zip(*(run["rows"] for run in pairs))):
        key = rows[0]["id"]
        test = expected[key]
        text = test["diagnostic"] if "diagnostic" in test else " ".join(test["stdout"].splitlines())
        if test["status"] == 57:
            text += " · 退出 57"
        statuses = [result(rows[0], "Jalium")]+[result(row, "Kaula") for row in rows]
        print(f"| {key} | {label} | `{text}` | "+" | ".join(statuses)+" |")
    print()


def markdown(runs, scale):
    print("# 社区关卡实测明细\n")
    print("每格依次列出 Jalium 和同机对照的中位数，较小值加粗。"
          "胜数按未舍入的原始数值计算，平局不计胜。"
          "单次运行包含启动、输入输出和退出。RSS 以 KiB 计。"
          "编译失败或退出行为不同的配对单独列出，不进入耗时和体积排名。\n")
    print("控制条件、功能差异和复测命令见[测试说明](README.md)。\n")
    semantic_table(runs)
    for run in runs:
        rows, peer, stats = check(run)
        system, cpu = run["host"]
        host = ("macOS" if system == "Darwin" else system) + " " + cpu
        mode = "发布版" if run.get("release", True) else "开发版"
        group = "动态输入" if run.get("dynamic") else "固定关卡"
        if run.get("coalesce"):
            group += " · 双帧缓冲"
        label = "C11" if peer == "C" else peer
        print(f"## {host} · {label} · {mode} · {group}\n")
        print(f"每项构建 {run['builds']} 次，单次运行测 {run['runs']} 次。"
              f"启动方式为 `{run.get('launcher', 'posix_spawn')}`。"
              f"编译器为 `{run['jalc_sha256'][:12]}`，对照使用 `{run['cc']}`。\n")
        if "scores" in run:
            score = run["scores"]
            print(f"语义通过数为 Jalium {score['Jalium']}/{len(run['rows'])}，"
                  f"Kaula {score['Kaula']}/{len(run['rows'])}。\n")
            for item in run["rows"]:
                if not item["paired"]:
                    a, b = (item["checks"][lang]["state"] for lang in ("Jalium", peer))
                    print(f"- {item['id']} 记录为 `{a}` 和 `{b}`。")
            print()
        elif not run.get("dynamic"):
            print("R16 在 Jalium 编译期被拒绝。C11 窄化后输出 44。\n")

        def pair(row, key):
            a, b = (series(row, lang, key) for lang in ("Jalium", peer))
            unit = 1e6 if key == "build_ns" else 1e3 if key.endswith("_ns") else 1024 if key.endswith("rss") else 1
            digits = 4 if key == "stream_batch_ns" else 3
            x, y = (f"{int(v):,}" if key == "bytes" else f"{v/unit:,.{digits}f}" for v in (a, b))
            if a < b:
                x = f"**{x}**"
            if b < a:
                y = f"**{y}**"
            return f"{x} / {y}"

        print("| 关卡 | 编译 ms | 编译 RSS | 单次运行 µs | 运行 RSS | 文件 B |")
        print("| --- | ---: | ---: | ---: | ---: | ---: |")
        for row in rows:
            fields = ("build_ns", "build_rss", "run_ns", "run_rss", "bytes")
            values = " | ".join(pair(row, field) for field in fields)
            print(f"| {row['id']} | {values} |")
        print()
        if run.get("dynamic"):
            count = run.get("sessions", 1)
            print(f"每批 256 组输入，共 {count} 组独立进程。"
                  f"每组测 {run['runs']} 次往返和 {run['stream_runs']} 次连续传输，"
                  f"每次连续传输 {run['frames']} 批。组内符号依次表示 Jalium 更快 `+`、"
                  "持平 `=` 或更慢 `-`。常驻 RSS 在最后一批完成后采集。\n")
            print("| 关卡 | 往返 µs/批 | 各组 | 连续 µs/批 | 各组 | 常驻 RSS |")
            print("| --- | ---: | --- | ---: | --- | ---: |")
            for row in rows:
                cells = [row["id"]]
                for metric in ("batch_ns", "stream_batch_ns"):
                    if metric in stats:
                        cells.extend([pair(row, metric), "`"+directions(row, peer, metric, count)+"`"])
                    else:
                        cells.extend(["—", "—"])
                cells.append(pair(row, "idle_rss") if "idle_rss" in stats else "—")
                print("| " + " | ".join(cells) + " |")
            print()
            if count > 1 and "stream_batch_ns" in stats:
                print("下表先在各组内用对照中位数减去 Jalium 中位数，再汇总组间差值，单位为纳秒。"
                      "正数表示 Jalium 更快。各组差值的中位数可能与全部样本的中位数之差方向相反。\n")
                print("| 关卡 | 往返最小值 | 中位数 | 最大值 | 连续最小值 | 中位数 | 最大值 |")
                print("| --- | ---: | ---: | ---: | ---: | ---: | ---: |")
                for row in rows:
                    cells = [row["id"]]
                    for metric in ("batch_ns", "stream_batch_ns"):
                        values = differences(row, peer, metric, count)
                        cells.extend(f"{v:,.2f}" for v in (min(values), median(values), max(values)))
                    print("| " + " | ".join(cells) + " |")
                print()
        wins, ties, losses = (sum(s[k] for s in stats.values()) for k in ("wins", "ties", "losses"))
        print(f"按关卡和指标逐格统计，Jalium 领先 {wins} 项，持平 {ties} 项，落后 {losses} 项。\n")
    if scale:
        print("## Linux ARM64 · 规模测试\n")
        print("三次完整构建分别列出。进程处理 256 个输入，时间和峰值内存取中位数，"
              "其中运行测七次。编译与运行的 RSS 均以 MiB 计。\n")
        print("| 行数 | 语言 | 三次完整构建 ms | 编译 RSS | 运行 ms | 运行 RSS | 文件 B |")
        print("| ---: | --- | ---: | ---: | ---: | ---: | ---: |")
        for record in scale:
            b, r = record["build_ms_rss_bytes"], record["run_ms_rss_bytes"]
            times = " / ".join(f"{t:,.3f}" for t, _ in b)
            peak_b, peak_r = (median(peak for _, peak in seq)/2**20 for seq in (b, r))
            print(f"| {record['lines']:,} | {record['language']} | {times} | {peak_b:.3f} | "
                  f"{median(t for t, _ in r):.6f} | {peak_r:.3f} | {record['binary_bytes']:,} |")


def show(run):
    comparable, peer, stats = check(run)
    mode = "dev" if not run.get("release", True) else "release"
    group = "dynamic" if run.get("dynamic") else "static"
    if run.get("coalesce"):
        group += "-two-frames"
    print(*run["host"], mode, group, peer, run["jalc_sha256"][:12],
          run.get("launcher", "posix_spawn"))
    if "scores" in run:
        print("  semantic", run["scores"])
    for metric, values in stats.items():
        units = "us" if metric.endswith("_ns") else "bytes"
        scale = 1000 if units == "us" else 1
        lost = [p["id"] for p in comparable if series(p, "Jalium", metric) > series(p, peer, metric)]
        tied = [p["id"] for p in comparable if series(p, "Jalium", metric) == series(p, peer, metric)]
        print(" ", metric, *(round(values[k]/scale, 4) for k in ("Jalium", peer)), units,
              "wins", values["wins"], "ties", tied, "losses", lost)
    if run.get("dynamic"):
        for row in comparable:
            for metric in ("batch_ns", "stream_batch_ns"):
                if metric in stats:
                    times = [median(row["samples"][k][metric]) for k in ("Jalium", peer)]
                    count = run.get("sessions", 1)
                    print(" ", row["id"], metric, *times, "ns", directions(row, peer, metric, count))


def verify_compilers(runs):
    names = {"Darwin": "macos", "Linux": "linux", "arm64": "arm64",
             "aarch64": "arm64", "x86_64": "x64"}
    for run in runs:
        host = "-".join(names[k] for k in run["host"])
        exe = ROOT / "bin" / "hosts" / host / "jalc"
        require(hashlib.sha256(exe.read_bytes()).hexdigest() == run["jalc_sha256"],
                host + " compiler does not match the samples")


def verify_scale(records, check_source, quiet=False):
    sys.path.insert(0, str(HERE.parent))
    import native_scale as scale
    import random

    wanted = {(n, lang) for n in (100_000, 1_000_000) for lang in ("Jalium", "C", "Kaula")}
    inputs = bytes(random.Random(7919).sample(range(256), 256))
    outputs = {n: scale.digest(scale.oracle(n, inputs)) for n in (100_000, 1_000_000)}
    for record in records:
        n, lang = record["lines"], record["language"]
        require((n, lang) in wanted, "unexpected or duplicate scale case")
        wanted.remove((n, lang))
        require(record["command"] == scale.command(lang), "scale command changed")
        require(record["input_hex"] == inputs.hex(), "scale inputs differ")
        require(record["output_sha256"] == outputs[n], "scale output mismatch")
        require(record["binary_bytes"] > 0, "scale executable missing")
        if check_source:
            source = scale.generate(lang, n)
            require(len(source) == record["source_bytes"] and
                    scale.digest(source) == record["source_sha256"], "scale source mismatch")
        build, run = record["build_ms_rss_bytes"], record["run_ms_rss_bytes"]
        require(len(build) == 3 and len(run) == 7, "incomplete scale measurements")
        require(all(math.isfinite(ms) and ms > 0 and rss >= 0 for ms, rss in build + run),
                "invalid scale measurements")
        if quiet:
            continue
        print("Linux aarch64 scale", lang, n, "lines", record["binary_bytes"], "bytes")
        for name, samples in [("build", build), ("run", run)]:
            print(" ", name, median(ms for ms, _ in samples), "ms",
                  median(rss for _, rss in samples), "bytes RSS")
    require(not wanted, "missing scale cases")


def verify_traffic(records, runs, replay):
    import random
    import traffic

    # Hosts with the same seed consume the same bytes. Check each distinct
    # sequence once even when both Darwin and Linux results are present.
    known = {}
    for record in records:
        host = record["host"]
        runs_here = [run for run in runs if run["host"] == host]
        compilers = record["compilers"]
        require(set(compilers) <= {"jalc", "previous", "kaulac"} and "jalc" in compilers,
                "unexpected profile compiler")
        require(record["cc"] in {r["cc"] for r in runs_here}, "I/O profile uses a different C compiler")
        require(type(record["sessions"]) is int and type(record["seed"]) is int,
                "invalid process count or seed")
        require({r["jalc_sha256"] for r in runs_here} == {compilers["jalc"]},
                "I/O profile uses a different Jalium compiler")
        if "kaulac" in compilers:
            require({r["kaulac_sha256"] for r in runs_here if "kaulac_sha256" in r} == {compilers["kaulac"]},
                    "I/O profile uses a different Kaula compiler")
        require(all(len(bytes.fromhex(v)) == 32 for v in compilers.values()), "invalid compiler digest")
        for name in ("decimal", "R15"):
            data = record[name]
            frames, rows = data["frames"], data["rows"]
            require(type(frames) is int and frames > 0 and len(rows) == record["sessions"] > 0,
                    "invalid number of profile samples")
            expected = {"Jalium"}
            if "previous" in compilers:
                expected.add("previous")
            if name == "R15":
                expected.update(("C11", "echo"))
                if "kaulac" in compilers:
                    expected.add("Kaula")
            require(set(data["bytes"]) == expected and
                    all(type(v) is int and v > 0 for v in data["bytes"].values()),
                    "missing profile executable")
            require(data["seed"] == record["seed"], "unexpected profile seed")
            rng = random.Random(data["seed"])
            def next_frame():
                return traffic.decimal(rng) if name == "decimal" else traffic.packet(name, rng)
            if replay:
                next_frame()  # warm-up
            sequence = (name, frames, data["seed"], len(rows))
            ids = []
            for row in rows:
                require(set(row["samples"]) == expected, "incomplete process group")
                for sample in row["samples"].values():
                    require(set(sample) == {"wall_ns", "user_ns", "system_ns"} and
                            all(type(v) is int and v >= 0 for v in sample.values()) and sample["wall_ns"],
                            "invalid CPU timing")
                pair = row["input_sha256"], row["output_sha256"]
                require(all(len(bytes.fromhex(v)) == 32 for v in pair), "invalid frame digest")
                if replay and sequence not in known:
                    actual, answer = hashlib.sha256(), hashlib.sha256()
                    for _ in range(frames):
                        src, dst = next_frame()
                        actual.update(src)
                        answer.update(dst)
                    require(pair == (actual.hexdigest(), answer.hexdigest()), "profile data mismatch")
                ids.append(pair)
            require(len({v[0] for v in ids}) == len(ids), "profile reused an input")
            require(known.setdefault(sequence, ids) == ids, "profile inputs differ across hosts")


def show_traffic(records, as_markdown):
    if as_markdown:
        print("\n## 输入输出诊断\n")
        print("表中时间是进程组中位数，按每批 256 组输入折算为微秒。管道计时从发送到收齐结果，"
              "用户态与内核态时间由子进程退出时的 `wait4` 统计，包含启动和退出。"
              "三列的测量边界不同，不相加或相减。每轮输入和预期输出都另存摘要。\n")
        print("十进制程序每组输出五行，依次按 i32、i64、u64、i128、u128 解释。"
              "回传程序只复制 R15 的输入。每组所用的新旧编译器由下方的文件摘要标识。\n")
    for record in records:
        label = " ".join(record["host"])
        hashes = record["compilers"]
        if as_markdown:
            prior = "，旧版 `"+hashes["previous"][:12]+"`" if "previous" in hashes else ""
            print(f"### {label} · {record['sessions']} 组进程\n")
            print(f"当前编译器 `{hashes['jalc'][:12]}`{prior}。\n")
            print("| 工作负载 | 每组批数 | 程序 | 管道 µs | 用户态 µs | 内核态 µs | 文件 B |")
            print("| --- | ---: | --- | ---: | ---: | ---: | ---: |")
        for key, title in (("decimal", "十进制"), ("R15", "R15")):
            data = record[key]
            n = data["frames"]
            for lang, size in data["bytes"].items():
                name = {"echo": "回传", "previous": "Jalium 旧版"}.get(lang, lang)
                times = [median(row["samples"][lang][metric] for row in data["rows"])/(1000*n)
                         for metric in ("wall_ns", "user_ns", "system_ns")]
                if as_markdown:
                    cells = " | ".join(f"{t:,.3f}" for t in times)
                    print(f"| {title} | {n:,} | {name} | {cells} | {size:,} |")
                else:
                    print(label, key, lang, "wall/user/system us per batch", *[round(t, 4) for t in times])
        if as_markdown and record is not records[-1]:
            print()


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("files", nargs="*", type=Path, help="raw JSON results, default is the archive")
    cli.add_argument("--save", type=Path, help="save validated JSON samples to a new gzip archive")
    cli.add_argument("--markdown", action="store_true", help="render the per-task Chinese tables")
    cli.add_argument("--check-source", action="store_true", help="also check this checkout's sources")
    cli.add_argument("--check-binaries", action="store_true", help="match bin/hosts compiler hashes")
    cli.add_argument("--archive", type=Path, help="read a different archive")
    cli.add_argument("--scale", type=Path, help="add the Linux Jalium/C/Kaula scale JSONL to raw files")
    cli.add_argument("--traffic", type=Path, action="append", help="attach a traffic.py JSON run by host")
    cli.add_argument("--replay-traffic", action="store_true", help="regenerate I/O data and reference answers")
    args = cli.parse_args()
    if args.files and args.archive or (args.scale or args.traffic) and not args.files:
        cli.error("pass either an archive or a list of raw files with an optional scale log")
    if args.files:
        if args.check_source:
            cli.error("--check-source needs a recorded archive")
        runs = [json.loads(path.read_text()) for path in args.files]
        profiles = [json.loads(path.read_text()) for path in args.traffic or []]
        scale = [json.loads(line) for line in args.scale.read_text().splitlines()] if args.scale else None
    else:
        if args.save:
            cli.error("pass raw JSON files when creating an archive")
        archive = args.archive or ARCHIVE
        if not archive.is_file():
            cli.error(f"missing local archive {archive}. Pass --archive or provide run files.")
        data = json.loads(gzip.decompress(archive.read_bytes()))
        if args.check_source:
            require(data["source_sha256"] == fingerprint(), "source tree changed since this run")
        runs = data["runs"]
        scale = data.get("scale")
        profiles = data.get("traffic", [])
    require(bool(runs), "empty archive")
    if args.replay_traffic and not profiles:
        cli.error("no I/O profiles to replay")
    if profiles:
        verify_traffic(profiles, runs, args.replay_traffic)
    if args.check_binaries:
        verify_compilers(runs)
    if scale is not None:
        verify_scale(scale, args.check_source or bool(args.save), quiet=args.markdown)
    if args.markdown:
        markdown(runs, scale)
    else:
        for run in runs:
            show(run)
    if profiles:
        show_traffic(profiles, args.markdown)
    if args.save:
        payload = dict(source_sha256=fingerprint(), runs=runs, scale=scale, traffic=profiles)
        with args.save.open("xb") as output:
            with gzip.GzipFile(fileobj=output, filename="", mode="wb", mtime=0) as z:
                z.write(json.dumps(payload, separators=(",", ":")).encode())


if __name__ == "__main__":
    main()
