#!/usr/bin/env python3
"""Separate page preparation and counting in verified full planners, without scoring them."""
import argparse
import json
import random
import statistics as st
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True
import run
import phases
import bench

CASES = {
    # enable early page protection, issue concurrent advice, pre-touch
    'current': (True, True, False),
    'fault': (True, False, False),
    'ready': (True, False, True),
    'retained': (False, False, True),
    'advised': (True, True, True),
}
SEED = bench.SEED + 3010
ROUNDS = 21


def build(work, doc):
    complete = (work / 'compiler.jal').read_text()
    programs = {}
    for name, (protect, advise, touch) in CASES.items():
        src = complete if protect else bench.compilers(complete)[bench.TUNED]
        if not advise:
            src = bench.once(src, 'when mapped { do armHistogramAdvise(); }', '')
        tool = work / ('pages-' + name + '-compiler')
        image = work / ('pages-' + name)
        bench.jal(work / 'compiler', phases.instrument(src, touch).encode(), tool)
        code = bench.jal(tool, (bench.HERE / 'plan.jal').read_bytes(), image)
        if ((bytes.fromhex('700980d2011000d4') in code) != advise or
                (bytes.fromhex('500980d2011000d4') in code) != protect):
            raise ValueError(f'Missing transformation {name}')
        programs[name] = dict(sha256=bench.sha(image), compiler_sha256=bench.sha(tool))
    if programs['current']['sha256'] != doc['diagnostics']['phase-' + bench.NEW]:
        raise ValueError('The reference diagnostic program changed')
    return programs


def order():
    # Each round executes the same five archive tasks once, in random order.
    rng = random.Random(SEED)
    for _ in range(phases.WARM + ROUNDS):
        row = list(CASES)
        rng.shuffle(row)
        yield row


def verify(doc, report, work=None):
    for key, value in [('script', bench.sha(Path(__file__))), ('rounds', ROUNDS),
                       ('seed', SEED), ('warmups', phases.WARM)]:
        if report[key] != value:
            raise ValueError(f'Unexpected page diagnostic {key}')
    if set(report['programs']) != set(CASES) or set(report['datasets']) != set(bench.TAGS):
        raise ValueError('Missing controls')
    for name, info in report['programs'].items():
        if work and (bench.sha(work / ('pages-' + name)) != info['sha256'] or
                     bench.sha(work / ('pages-' + name + '-compiler')) != info['compiler_sha256']):
            raise ValueError(f'Changed page diagnostic {name}')
        if name == 'current' and doc['diagnostics']['phase-' + bench.NEW] != info['sha256']:
            raise ValueError('Changed reference')
    for tag, entry in report['datasets'].items():
        if (doc['datasets'][tag]['dataset']['output_sha256'] != entry['output_sha256'] or
                len(entry['rows']) != phases.WARM + ROUNDS):
            raise ValueError('Missing data or changed output')
        for row, expected in zip(entry['rows'], order()):
            if list(row) != expected:
                raise ValueError('Order changed')
            for name, r in row.items():
                if len(r['markers']) != 3+CASES[name][2] or min(phases.lifetime(r)) < 0:
                    raise ValueError('Invalid timeline')
                if any(min(d.values()) < 0 for d in phases.deltas(r)):
                    raise ValueError('Invalid phase counts')


def medians(report):
    stats = {}
    for tag, entry in report['datasets'].items():
        stats[tag] = {}
        for name in CASES:
            group = [row[name] for row in entry['rows'][phases.WARM:]]
            stages = zip(*(phases.deltas(s) for s in group))
            stats[tag][name] = [{k: st.median(v[k] for v in stage) for k in stage[0]} for stage in stages]
    return stats


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--work', type=Path, required=True)
    ap.add_argument('--inputs', type=Path)
    args = ap.parse_args()
    work = args.work.resolve()
    path = work / 'locality.json.gz'
    doc = run.read_json(work / 'measurements.json.gz')
    run.verify_files(work, doc)
    if path.exists():
        raise FileExistsError(path)
    report = dict(start=run.now(), programs=build(work, doc), script=bench.sha(Path(__file__)),
                  rounds=ROUNDS, warmups=phases.WARM, seed=SEED, datasets={})
    for tag in bench.TAGS:
        data, answer, _ = bench.capture(tag, work, args.inputs or work)
        rows = []
        for names in order():
            row = {}
            for name in names:
                with data.open('rb') as f:
                    r = subprocess.run([work / 'fixed', '--markers', work / ('pages-' + name)],
                                       stdin=f, capture_output=True, timeout=90, check=True)
                if r.stdout != answer:
                    raise ValueError(f'Incorrect answer {tag} {name}')
                row[name] = json.loads(r.stderr)
            rows.append(row)
        report['datasets'][tag] = dict(output_sha256=bench.digest(answer), rows=rows)
    report['finish'] = run.now()
    verify(doc, report, work)
    run.write_json(path, report)
    for tag, groups in medians(report).items():
        for name, stages in groups.items():
            print(tag, name, 'ms', [round(s['at']/1e6, 3) for s in stages])


if __name__ == '__main__':
    main()
