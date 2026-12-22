"""Run from the repo root to render the five README charts from saved samples."""
import json
from pathlib import Path
from statistics import median

rows = [json.loads(line) for line in Path('docs/native-scale.jsonl').read_text().splitlines()]
languages = ['Jalium', 'C', 'C++', 'Go', 'Rust', 'C#']
sizes = [100000, 1000000]
records = {(r['lines'], r['language']): r for r in rows}
assert len(records) == len(rows) == len(sizes)*len(languages)
for n in sizes:
    group = [records[n, lang] for lang in languages]
    assert len({r['output_sha256'] for r in group}) == 1
    assert all(bytes.fromhex(r['input_hex']) and sorted(bytes.fromhex(r['input_hex'])) == list(range(256)) for r in group)
    assert len({r['input_hex'] for r in group}) == 1
    assert all(len(r['build_ms_rss_bytes']) == 3 and len(r['run_ms_rss_bytes']) == 7 for r in group)


# Build metrics and the runtime retest were captured with different compilers.
runtime = {}
for line in Path('docs/native-runtime.jsonl').read_text().splitlines():
    trial = json.loads(line)
    if trial['mode'] != 'fixed' or trial['language'] == 'old':
        continue
    pair = trial['lines'], trial['language']
    assert pair not in runtime and len(trial['samples']) == 35
    assert median(ms for ms, rss in trial['samples']) == trial['median']
    runtime[pair] = trial
assert runtime.keys() == records.keys()


def metric(row, key):
    trial = runtime[row['lines'], row['language']]
    if key == 'size':
        return trial['size']/1024
    samples = row['build_ms_rss_bytes'] if key.startswith('build') else trial['samples']
    if key.endswith('rss'):
        return median(x[1] for x in samples)/1048576
    return median(x[0] for x in samples)


def render(key, unit, precision):
    height = 68 + 59*len(languages)
    svg = [f'<svg xmlns="http://www.w3.org/2000/svg" width="720" height="{height}" viewBox="0 0 720 {height}">',
           f'  <title>{key} · {unit}</title>',
           f'  <rect width="720" height="{height}" rx="16" fill="#10272a"/>',
           '  <g font-family="Arial, sans-serif" font-size="23" fill="#f5fffa">',
           f'    <text x="20" y="39" fill="#bbd6cf">{unit}</text>']
    for i, lang in enumerate(languages):
        color = '#72edab' if i == 0 else '#f5fffa'
        svg.append(f'    <text x="20" y="{91+i*59}" font-weight="bold" fill="{color}">{lang}</text>')
    for j, n in enumerate(sizes):
        x = 126+j*296
        svg.append(f'    <text x="{x}" y="39" font-weight="bold">{n:,} LOC</text>')
        values = [metric(records[n, lang], key) for lang in languages]
        for i, value in enumerate(values):
            y = 86+i*59
            color = '#72edab' if i == 0 else '#adc2ff'
            width = 262*value/max(values)
            svg.append(f'    <text x="{x}" y="{y}">{value:,.{precision}f}</text>')
            svg.append(f'    <rect x="{x}" y="{y+9}" width="262" height="10" fill="#284448"/>')
            svg.append(f'    <rect x="{x}" y="{y+9}" width="{width:.3f}" height="10" fill="{color}"/>')
        print(key,n,values)
    Path(f'docs/assets/native-{key}.svg').write_text('\n'.join(svg+['  </g>', '</svg>', '']))


for item in [('build','ms',2), ('build-rss','MiB',2), ('run','ms',3),
             ('run-rss','MiB',2), ('size','KiB',2)]:
    render(*item)
