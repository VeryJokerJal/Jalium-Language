#!/usr/bin/env python3
"""Pressure-controlled file advice and data-dependent routing, on complete plans."""
import argparse
from pathlib import Path
import json
import random
import sys

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'counters'))
import bench
import method
import run
import verify
from method import TAGS, CURRENT, require

EXTRA = ['hand1s8r0w0l2b5q0m1u8', 'hand1s64r0w0l3b5q0m2u8']
JAL = [CURRENT, 'byte64k160x0r1s0', 'byte32k224x0r1s1', 'lane2l0k224r1',
       'pump16a20n2s3', 'lead8a8n1s1']
C = method.FOUR + EXTRA
SEED = 431002


def roster(groups, key):
    controls = method.CONTROLS + EXTRA
    if key == 'govern':
        controls = (method.CONTROLS + [JAL[1]] + EXTRA + [JAL[4], 'band0g1w8l2a20s1m1u8'])
    return controls + list(groups[key])


def screen(groups, key, rows):
    names = roster(groups, key)
    require(len(names) == len(set(names)) and len(rows) == len(names)*24, key)
    rng = random.Random(33248)
    result = {}
    i = 0
    for tag in TAGS:
        values = []
        for turn in range(12):
            rng.shuffle(names)
            for k in names:
                dataset, index, sample = rows[i]
                i += 1
                require((dataset, index, sample['program']) == (tag, turn, k), 'Screen ' + key)
                method.validate_sample(sample)
                if turn >= 2:
                    values.append(sample)
        result[tag] = method.stats(values)
    return result


def finalists(groups, screens):
    # For each policy family and language, reserve the best from each input.
    # Add a resident-memory candidate if within 15% of the current compiler
    # on both inputs. Fill remaining positions by worst-case time ratio.
    names = []
    for reference, language in [(JAL, 'J'), (C, 'C')]:
        names.extend(reference)
        for key in ('govern', 'modal'):
            metrics = screens[key]
            choices = [k for k in groups[key] if k.startswith(language)
                       and (key != 'modal' or not k.startswith(language+'sample0q'))]
            def ratio(k):
                return max(metrics[t][k]['ms']/metrics[t][CURRENT]['ms'] for t in TAGS)
            def memory(k):
                return max(metrics[t][k]['rss'] for t in TAGS)
            first = [min(choices, key=lambda k: (metrics[t][k]['ms'], k)) for t in TAGS]
            low = sorted((k for k in choices if ratio(k) <= 1.15 and k not in first),
                         key=lambda k: (memory(k), k))
            all_times = sorted(choices, key=lambda k: (ratio(k), k))
            names.extend(list(dict.fromkeys(first + low[:1] + all_times))[:3])
    require(len(names) == len(set(names)) == 24, 'Adaptive roster')
    return names


def record(lab, path):
    sys.path.insert(0, str(lab))
    import study
    require(study.t == lab, 'Lab path')
    data = study.official
    groups = {k: run.read_json(lab/(k+'.json')) for k in ('govern', 'modal')}
    screens = {}
    rows = {}
    hashes = {}
    for k in groups:
        rows[k] = [json.loads(v) for v in (lab/(k+'.jsonl')).read_bytes().splitlines()]
        screens[k] = screen(groups, k, rows[k])
        hashes.update(study.sources(roster(groups, k)))
        for key, v in groups[k].items():
            require(v['sha256'] == hashes[key], key)
    names = finalists(groups, screens)
    hashes.update(study.sources(names))
    print('fixed roster', names, flush=True)
    if not (lab/'adaptive-trial.json.gz').exists():
        study.newtime(names, 'adaptive-trial', SEED)
    if not (lab/'adaptive-fixed.json.gz').exists():
        study.fixed(names, 'adaptive-fixed')
    result = dict(inputs={t: {f:d['dataset'][f] for f in ('data_sha256', 'output_sha256')}
                          for t, d in data['datasets'].items()}, screens=rows,
                  environment=data['environment'], compiler=data['compiler_sha256'],
                  programs=dict(hashes=hashes, groups=groups),
                  confirmation=study.readfile('adaptive-trial'), fixed=study.readfile('adaptive-fixed'))
    run.write_json(path, result)


def validate(doc, lab=None):
    primary = run.read_json(HERE/'results.json.gz')
    for key in ('environment', 'compiler', 'inputs'):
        require(doc[key] == primary[key], 'Input ' + key)
    groups = doc['programs']['groups']
    hashes = doc['programs']['hashes']
    require({k:len(v) for k, v in groups.items()} == {'govern':64, 'modal':42}, 'Programs')
    screens = {}
    keys = set(JAL+C)
    for key, g in groups.items():
        for k, v in g.items():
            require(v['sha256'] == hashes[k], k)
            require(k.startswith('C') == bool(v['flags']), 'Flags ' + k)
        keys.update(roster(groups, key))
        screens[key] = screen(groups, key, doc['screens'][key])
    require(keys == set(hashes), 'Roster')
    for k, digest in hashes.items():
        if k not in groups['modal'] and k not in groups['govern']:
            require(digest == primary['programs']['hashes'][k], 'Control ' + k)
        if lab:
            require(bench.sha(lab/k) == digest, 'Build ' + k)
    print('OK', sum(len(v) for v in doc['screens'].values()), 'adaptive screening processes')
    selected = finalists(groups, screens)
    report = verify.check_schedule(doc, screens, [('confirmation', selected, SEED)])
    report.update(verify.check_fixed(doc, [('fixed', 'confirmation')]))
    report['screens'] = screens
    return report


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--source', type=Path, default=HERE/'adaptive.json.gz')
    ap.add_argument('--lab', type=Path)
    ap.add_argument('--record', action='store_true')
    ap.add_argument('--json', type=Path)
    args = ap.parse_args()
    lab = args.lab.resolve() if args.lab else None
    if args.record:
        require(lab and not args.source.exists(), 'Choose a new results file')
        record(lab, args.source)
    result = validate(run.read_json(args.source), lab)
    for tag, v in result['confirmation'].items():
        print(tag, v['fastest_c'], v['ratio'], v['interval'])
        for k, s in sorted(v['metrics'].items(), key=lambda pair: pair[1]['ms']):
            print(tag, k, 'ms', s['ms'], 'MiB', round(s['rss'], 2))
    if args.json:
        run.write_json(args.json, result)


if __name__ == '__main__':
    main()
