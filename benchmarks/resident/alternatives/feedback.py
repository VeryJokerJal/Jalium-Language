#!/usr/bin/env python3
"""Train Apple Clang on the exact corpora and compare the resulting hand-written C plans."""
import argparse
from functools import lru_cache
import json
import os
import random
import re
import subprocess
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'counters'))
import adaptive
import bench
import method
import run
import verify
from method import require, TAGS, CURRENT

# Keep both corpus-specific winners and both winners of the original repeat.
PARENTS = adaptive.C + ['Csample1024q0b0s1', 'Csample256q0b0s1', 'Csample1024q1b0s1']
JAL = [CURRENT, 'byte64k160x0r1s0', 'Jsample1024q0b0s1', 'final3/jal-prior']
POLICIES = ['hint', 'tools', 'sdk', 'mix']
INSTRUMENT = ['-fprofile-instr-generate', '-fprofile-update=atomic']
SEED = 621807


def candidates():
    return [f'pgo{i}-{kind}' for i in range(len(PARENTS)) for kind in POLICIES]


def parent(lab, key):
    if key.startswith('final3/'):
        item = run.read_json(lab/'final3/measurements.json.gz')['programs'][key.split('/')[1]]
        source = lab/'final3'/item['unit']
        require(bench.sha(source) == item['unit_sha256'], key)
        flags = item['flags']
    else:
        source = lab/(key+'.c')
        if key.startswith('hand'):
            flags = run.read_json(lab/'manual-flags.json')[key]
        else:
            flags = run.read_json(lab/'modal.json')[key]['flags']
    return source, flags


def cc(lab, src, flags, output):
    # Use the same basename as the existing source for each profile.
    subprocess.run(['clang', *flags, '-Ifinal3', str(src.relative_to(lab)), '-o', str(output)],
                   cwd=lab, check=True, timeout=120)


def train(lab, src, flags, i, data):
    folder = lab/'feedback'
    tool = folder/f'instrument{i}'
    cc(lab, src, flags + INSTRUMENT, tool)
    raw = {}
    for tag in TAGS:
        path = folder/f'{i}-{tag}.profraw'
        raw[tag] = path
        if path.exists():
            raise FileExistsError(path)
        env = dict(os.environ, LLVM_PROFILE_FILE=str(path))
        datafile, answer = data(tag)
        print(run.now(), 'training', i, tag, flush=True)
        with datafile.open('rb') as f:
            p = subprocess.run([tool], env=env, stdin=f, capture_output=True,
                               timeout=420, check=True)
        require(p.stdout == answer and not p.stderr and path.stat().st_size > 0, 'Profile ' + tag)
    for kind in POLICIES[1:]:
        inputs = [raw[tag] for tag in (TAGS if kind == 'mix' else [kind])]
        profile = folder/f'{i}-{kind}.profdata'
        subprocess.run(['xcrun', 'llvm-profdata', 'merge', *inputs, '-o', profile], check=True)


def branches(image):
    dis = bench.run('xcrun', 'llvm-objdump', '-d', image).decode()
    return {op: len(re.findall(r'\b'+op+r'\s+w[0-9]+,\s*#(?:0x)?8,', dis))
            for op in ('tbz', 'tbnz')}


def build(lab, out, data=None, *, write_hints=False):
    profile_dir = lab/'feedback'
    if data:
        profile_dir.mkdir(exist_ok=True)
    out.mkdir(exist_ok=True)
    records = {}
    for i, key in enumerate(PARENTS):
        src, flags = parent(lab, key)
        # Before using a different configuration, reproduce the matched control.
        with tempfile.TemporaryDirectory(prefix='jal-feedback-') as tmp:
            app = Path(tmp)/key.split('/')[-1]
            cc(lab, src, flags, app)
            require(bench.sha(app) == bench.sha(lab/key), 'Changed baseline ' + key)
        profile_end = profile_dir/f'{i}-mix.profdata'
        if data and not profile_end.exists():
            train(lab, src, flags, i, data)
        for kind in POLICIES:
            k = f'pgo{i}-{kind}'
            app = out/k
            record = dict(parent=key, flags=flags, kind=kind, source_sha256=bench.sha(src))
            if kind == 'hint':
                text = src.read_text().replace('#include "panels.h"',
                                               (lab/'final3/panels.h').read_text())
                needle = 'if (!++table[k])'
                require(text.count(needle) in (1,2), 'Missing increment')
                hint = profile_dir/(k+'.c')
                content = text.replace(needle, 'if (__builtin_expect(!++table[k], 0))')
                if data or write_hints:
                    hint.write_text(content)
                require(hint.read_text() == content, 'Hint drift')
                cc(lab, hint, flags, app)
                record['hint_sha256'] = bench.sha(hint)
            else:
                profile = profile_dir/f'{i}-{kind}.profdata'
                option = '-fprofile-instr-use='+str(profile.relative_to(lab))
                cc(lab, src, flags+[option], app)
                report = bench.run('xcrun', 'llvm-profdata', 'show', profile).decode()
                require('Total functions:' in report and 'Maximum function count:' in report,
                        'Incomplete profile')
                record.update(profile_sha256=bench.sha(profile), option=option, report=report)
            records[k] = dict(record, sha256=bench.sha(app), branches=branches(app))
        print('OK rebuilt', key, flush=True)
    return records


def screen(rows):
    names = JAL + PARENTS + candidates()
    require(len(rows) == 24*len(names), 'Feedback screen')
    rng = random.Random(33248)
    idx = 0
    output = {}
    for tag in TAGS:
        values = []
        for turn in range(12):
            rng.shuffle(names)
            for k in names:
                t, j, v = rows[idx]
                require((t, j, v['program']) == (tag, turn, k), 'Feedback order')
                method.validate_sample(v)
                idx += 1
                if turn >= 2:
                    values.append(v)
        output[tag] = method.stats(values)
    return output


def finalists(scores):
    selected = JAL + PARENTS
    # Give hints, both corpus-specific profiles, and mixed profiles a place.
    # Keep all nine unmodified C builds in the independent trial.
    for tag in TAGS:
        for rule in POLICIES:
            best = min((k for k in candidates() if k.endswith('-'+rule)),
                       key=lambda k: (scores[tag][k]['ms'], k))
            if best not in selected:
                selected.append(best)
    def loss(k):
        return max(scores[t][k]['ms']/scores[t][CURRENT]['ms'] for t in TAGS)
    selected.extend(sorted((k for k in candidates() if k not in selected), key=lambda k: (loss(k), k)))
    return selected[:22]


def record(lab, path):
    sys.path.insert(0, str(lab))
    import study
    import probes3
    require(study.t == lab and probes3.t == lab, 'Lab path')
    data = lru_cache(None)(study.data)
    for tag in TAGS:
        data(tag)
    metadata = lab/'feedback.json'
    if not metadata.exists():
        run.write_json(metadata, build(lab, lab, data))
    builds = run.read_json(metadata)
    require(list(builds) == candidates(), 'Profile candidate set')
    roster = JAL + PARENTS + candidates()
    hashes = study.sources(roster)
    controls = {k: branches(lab/k) for k in PARENTS}
    for k, item in builds.items():
        require(hashes[k] == item['sha256'], 'Build drift ' + k)
    raw = lab/'feedback-screen.jsonl'
    if not raw.exists():
        probes3.measure(roster, 'feedback-screen', 10)
    rows = [json.loads(v) for v in raw.read_bytes().splitlines()]
    selected = finalists(screen(rows))
    print('fixed roster', selected, flush=True)
    if not (lab/'feedback-trial.json.gz').exists():
        study.newtime(selected, 'feedback-trial', SEED)
    if not (lab/'feedback-fixed.json.gz').exists():
        study.fixed(selected, 'feedback-fixed')
    require(study.sources(roster) == hashes, 'Builds changed during the trial')
    source = study.official
    result = dict(inputs={tag: {f:d['dataset'][f] for f in ('data_sha256', 'output_sha256')}
                          for tag, d in source['datasets'].items()},
                  environment=source['environment'], compiler=source['compiler_sha256'],
                  instrument=INSTRUMENT, controls=controls, screen=rows,
                  programs=dict(hashes=hashes, builds=builds),
                  confirmation=study.readfile('feedback-trial'), fixed=study.readfile('feedback-fixed'))
    run.write_json(path, result)


def validate(doc, lab=None):
    primary = run.read_json(HERE/'results.json.gz')
    source = HERE.parent/'counters/measurements.json.gz'
    if not source.exists():
        source = HERE.parents[2]/'lab/final3/measurements.json.gz'
    original = run.read_json(source)
    for key in ('environment', 'compiler', 'inputs'):
        require(doc[key] == primary[key], 'Input ' + key)
    hashes = doc['programs']['hashes']
    builds = doc['programs']['builds']
    require(list(builds) == candidates() and list(hashes) == JAL + PARENTS + candidates(),
            'Changed candidate set')
    require(doc['instrument'] == INSTRUMENT and list(doc['controls']) == PARENTS, 'Controls')
    controls = dict(primary['programs']['hashes'])
    controls['final3/jal-prior'] = original['programs']['jal-prior']['sha256']
    for k in JAL + PARENTS:
        if 'sample' in k:
            continue
        require(controls[k] == hashes[k], 'Baseline ' + k)
    if (HERE/'adaptive.json.gz').exists():
        adaptive_results = run.read_json(HERE/'adaptive.json.gz')
        for k in JAL + PARENTS:
            if 'sample' in k:
                require(adaptive_results['programs']['hashes'][k] == hashes[k], 'Control ' + k)
    for i, main in enumerate(PARENTS):
        for kind in POLICIES:
            name = f'pgo{i}-{kind}'
            v = builds[name]
            require(v['kind'] == kind and v['parent'] == main and v['sha256'] == hashes[name],
                    'Candidate ' + name)
            require(v['flags'][:len(bench.FLAGS)] == list(bench.FLAGS), 'Flags ' + name)
            require(set(v['branches']) == {'tbz','tbnz'} and min(v['branches'].values()) >= 0,
                    'Branch counts ' + name)
            if kind == 'hint':
                require('option' not in v and 'profile_sha256' not in v, name)
            else:
                require(v['option'] == f'-fprofile-instr-use=feedback/{i}-{kind}.profdata' and
                        'Total functions:' in v['report'] and 'Maximum function count:' in v['report'],
                        'Profile ' + name)
            if lab:
                src, flags = parent(lab, main)
                require(v['source_sha256'] == bench.sha(src) and v['flags'] == flags, name)
                if kind == 'hint':
                    require(bench.sha(lab/'feedback'/(name+'.c')) == v['hint_sha256'], name)
                else:
                    require(bench.sha(lab/'feedback'/f'{i}-{kind}.profdata') == v['profile_sha256'], name)
    if lab:
        require(builds == run.read_json(lab/'feedback.json'), 'Build record')
        for k, h in hashes.items():
            require(h == bench.sha(lab/k), 'Executable ' + k)
    scores = screen(doc['screen'])
    print('OK', len(doc['screen']), 'screening launches, including warm-ups')
    selected = finalists(scores)
    report = verify.check_schedule(doc, scores, [('confirmation', selected, SEED)])
    report.update(verify.check_fixed(doc, [('fixed', 'confirmation')]))
    report['screens'] = scores
    report['branches'] = dict(doc['controls'], **{k: v['branches'] for k, v in builds.items()})
    return report


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--source', type=Path, default=HERE/'feedback.json.gz')
    ap.add_argument('--lab', type=Path)
    ap.add_argument('--record', action='store_true')
    ap.add_argument('--rebuild', action='store_true', help='Rebuild C from the recorded Clang profiles')
    ap.add_argument('--json', type=Path)
    args = ap.parse_args()
    lab = args.lab.resolve() if args.lab else None
    if args.record:
        require(lab and not args.source.exists(), 'Choose a new results file')
        record(lab, args.source)
    doc = run.read_json(args.source)
    result = validate(doc, lab)
    if args.rebuild:
        require(lab, 'Specify --lab')
        with tempfile.TemporaryDirectory(prefix='jal-feedback-build-') as folder:
            require(build(lab, Path(folder)) == doc['programs']['builds'], 'Rebuild')
    for tag, v in result['confirmation'].items():
        print(tag, v['fastest_c'], v['ratio'], v['interval'])
        for k, s in sorted(v['metrics'].items(), key=lambda pair: pair[1]['ms']):
            print(tag, k, 'ms', s['ms'], 'MiB', round(s['rss'], 2))
    if args.json:
        run.write_json(args.json, result)


if __name__ == '__main__':
    main()
