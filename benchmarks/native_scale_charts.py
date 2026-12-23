"""Render or verify the README charts and the separate 256-input comparison."""
import argparse
import json
import math
import random
import re
import sys
from pathlib import Path
from statistics import median

sys.path.insert(0, str(Path(__file__).resolve().parent))
import native_scale as scale

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--check", action="store_true", help="verify original data, SVGs and README labels")
parser.add_argument("--batch", action="store_true", help="render only the separate 256-input chart")
args = parser.parse_args()
readmes = {Path(name): Path(name).read_text() for name in
           ("README.md", "README.zh-CN.md", "README.ja.md", "README.ko.md")}

languages = ['Jalium', 'C', 'C++', 'Go', 'Rust', 'C#']
sizes = [100000, 1000000]


def index(path, keys, expected):
    data = {}
    for row in map(json.loads, Path(path).read_text().splitlines()):
        address = tuple(row[k] for k in keys)
        if address in data:
            raise ValueError(f"duplicate record {address} in {path}")
        data[address] = row
    if data.keys() != expected:
        raise ValueError(f"unexpected or missing records in {path}: {data.keys() ^ expected}")
    return data


def check_samples(samples, count, location):
    if len(samples) != count or not all(
        type(ms) in (int, float) and math.isfinite(ms) and ms > 0 and type(rss) is int and rss >= 0
        for ms, rss in samples
    ):
        raise ValueError(f"invalid samples for {location}")


def image(row, *, runtime=False):
    if runtime:
        size, digest = row["size"], row["sha256"]
    else:
        size, digest = row["binary_bytes"], row["binary_sha256"]
    if type(size) is not int or size <= 0 or not re.fullmatch("[a-f0-9]{64}", digest):
        raise ValueError(f"invalid image metadata for {row['language']} at {row['lines']} lines")
    return size, digest


def read_runtime(path, original, current):
    trials = index(path, ("lines", "language", "mode"), {
        (n, lang, mode) for n in sizes for lang in languages+["old"] for mode in ("fixed", "fresh")
    })
    for (n, lang, mode), trial in trials.items():
        check_samples(trial["samples"], 35, (n, lang, mode))
        times = sorted(ms for ms, _ in trial["samples"])
        product = image(trial, runtime=True)
        if (median(times) != trial["median"] or times[math.ceil(0.95*len(times))-1] != trial["p95"]
                or product != image(trials[n, lang, "fixed"], runtime=True)):
            raise ValueError(f"inconsistent {path} record for {lang} {mode} at {n} lines")
        if lang == "old" and product != image(original[n, "Jalium"]):
            raise ValueError(f"original Jalium binary mismatch at {n} lines")
        if lang == "Jalium" and current and product != image(current[n, lang]):
            raise ValueError(f"current Jalium binary mismatch at {n} lines")
    return {(n, lang): row for (n, lang, mode), row in trials.items() if mode == "fixed"}


# Only the original builds and the 35-run fixed series populate the charts.
pairs = {(n, lang) for n in sizes for lang in languages}
records = index("docs/native-scale.jsonl", ("lines", "language"), pairs)
current = index("docs/native-scale-current.jsonl", ("lines", "language"), pairs) if args.check or args.batch else {}
runtime = read_runtime("docs/native-runtime.jsonl", records, current)
if args.check or args.batch:
    retest = read_runtime("docs/native-retest.jsonl", records, current)

data = bytes(random.Random(7919).sample(range(256), 256))
for n in sizes:
    answer = scale.digest(scale.oracle(n, data)) if args.check else records[n, "Jalium"]["output_sha256"]
    for lang in languages:
        if args.check:
            source = scale.generate(lang, n)
            expected = len(source), scale.digest(source)
            del source
        for series in ([records, current] if args.check else [records]):
            row = series[n, lang]
            image(row)
            check_samples(row["build_ms_rss_bytes"], 3, (n, lang, "build"))
            check_samples(row["run_ms_rss_bytes"], 7, (n, lang, "run"))
            if (row["input_hex"] != data.hex() or row["output_sha256"] != answer
                    or row["command"] != scale.COMMANDS[lang]
                    or args.check and (row["source_bytes"], row["source_sha256"]) != expected):
                raise ValueError(f"invalid benchmark data for {lang} at {n} lines")


def metric(row, key):
    trial = runtime[row['lines'], row['language']]
    if key == 'size':
        return trial['size']/1024
    samples = row['build_ms_rss_bytes'] if key.startswith('build') else trial['samples']
    if key.endswith('rss'):
        return median(x[1] for x in samples)/1048576
    return median(x[0] for x in samples)


def render(key, unit, precision, *, batch=False):
    names = languages + ["old"] if batch else languages
    title = "256 inputs · Linux ARM64 · median whole process time · ms" if batch else f"{key} · {unit}"
    accent = {"old": "#ffca86", "Jalium": "#72edab"}
    height = 68 + 59*len(names) + (38 if batch else 0)
    svg = [f'<svg xmlns="http://www.w3.org/2000/svg" width="720" height="{height}" viewBox="0 0 720 {height}">',
           f'  <title>{title}</title>',
           f'  <rect width="720" height="{height}" rx="16" fill="#10272a"/>',
           '  <g font-family="Arial, sans-serif" font-size="23" fill="#f5fffa">',
           f'    <text x="20" y="39" fill="#bbd6cf">{unit}</text>']
    for i, name in enumerate(names):
        lang = "26ff1f4" if name == "old" else name
        color = accent.get(name, '#f5fffa')
        svg.append(f'    <text x="20" y="{91+i*59}" font-weight="bold" fill="{color}">{lang}</text>')
    for j, n in enumerate(sizes):
        x = 126+j*296
        svg.append(f'    <text x="{x}" y="39" font-weight="bold">{n:,} LOC</text>')
        values = [retest[n, lang]["median"] if batch else metric(records[n, lang], key) for lang in names]
        for i, value in enumerate(values):
            y = 86+i*59
            color = accent.get(names[i], '#adc2ff')
            width = 262*value/max(values)
            svg.append(f'    <text x="{x}" y="{y}">{value:,.{precision}f}</text>')
            svg.append(f'    <rect x="{x}" y="{y+9}" width="262" height="10" fill="#284448"/>')
            svg.append(f'    <rect x="{x}" y="{y+9}" width="{width:.3f}" height="10" fill="{color}"/>')
        print(key, n, values)
    if batch:
        svg.append(f'    <text x="20" y="{height-22}" fill="#bbd6cf" font-size="18">'
                   '256 inputs · 35 runs · Linux ARM64 · 26ff1f4 = earlier Jalium</text>')
    path = Path(f'docs/assets/native-{key}.svg')
    body = '\n'.join(svg+['  </g>', '</svg>', ''])
    if args.check:
        if path.read_text() != body:
            raise ValueError(f"stale figure {path}")
    else:
        path.write_text(body)
    if batch:
        return
    labels = ['100K / 1M']
    for lang in languages:
        pair = [f'{metric(records[n, lang], key):,.{precision}f}' for n in sizes]
        labels.append(lang + ' ' + ' / '.join(pair))
    image = f"![{' · '.join(labels)}]({path})"
    pattern = r'!\[[^\n]*?\]\(' + re.escape(str(path)) + r'\)'
    for doc, text in readmes.items():
        updated, count = re.subn(pattern, lambda _: image, text)
        if count != 1 or args.check and updated != text:
            raise ValueError(f"missing or stale label for {path} in {doc}")
        readmes[doc] = updated


if args.batch or args.check:
    render("run-256", "ms", 4, batch=True)
if not args.batch:
    for item in [('build','ms',2), ('build-rss','MiB',2), ('run','ms',3),
                 ('run-rss','MiB',2), ('size','KiB',2)]:
        render(*item)

if not args.check and not args.batch:
    for path, text in readmes.items():
        if path.read_text() != text:
            path.write_text(text)
