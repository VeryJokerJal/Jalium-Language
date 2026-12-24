#!/usr/bin/env python3
"""Record load/store events on full planners and on the two checksum variants."""
import argparse
import json
import contextlib
import random
import shlex
import statistics as st
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'counters'))
import apple
import bench
import eventmap
import run
import sensitivity
import summarize
from method import require

GROUPS = {
    'access': ['ARM_MEM_ACCESS_RD', 'ARM_MEM_ACCESS_WR', 'LD_UNIT_UOP', 'ST_UNIT_UOP',
               'ARM_L1D_CACHE_REFILL', 'L1D_CACHE_MISS_ST_NONSPEC'],
    'retired': ['INST_INT_LD', 'INST_INT_ST', 'INST_SIMD_LD', 'INST_SIMD_ST',
                'L1D_CACHE_MISS_LD_NONSPEC', 'LD_SRC_STORE_NONSPEC'],
    'engine': ['INST_SME_ENGINE_ALU', 'INST_SME_ENGINE_LD', 'CORE_WAITING_SME_ENGINE_CYCLE',
               'SCHEDULE_WAITING_SME_ENGINE_REG_DATA', 'LDST_UNIT_WAITING_SME_ENGINE_INST_QUEUE_FULL',
               'LDST_UNIT_WAITING_SME_ENGINE_MEM_DATA'],
}
ENGINE = ('bs1', 'matrix1')
CHECKSUM = ('sum-jal-two-scans', 'sum-jal-tuned')
ROUNDS = 3


@contextlib.contextmanager
def events():
    saved = apple.EVENTS
    apple.EVENTS = GROUPS
    try:
        yield
    finally:
        apple.EVENTS = saved


def roster(primary, tag):
    return ['jal-prior', 'jal-new', primary['datasets'][tag]['fastest_c'], *CHECKSUM, *ENGINE]


def sequence(names, tag):
    tasks = []
    for i in range(ROUNDS):
        group = [(k, g, i) for k in names for g in GROUPS if (k in ENGINE) == (g == 'engine')]
        random.Random(1000*len(tag)+568+i).shuffle(group)
        tasks.extend(group)
    return tasks


def warm_baseline(work, images, data, answers):
    samples = {k: [] for k in images}
    rng = random.Random(3562)
    for _ in range(17):
        order = list(images)
        rng.shuffle(order)
        for k in order:
            with data.open('rb') as f:
                p = subprocess.run([work/'fixed', images[k]], stdin=f, capture_output=True,
                                   timeout=90, check=True)
            require(p.stdout == answers[k], k)
            samples[k].append(json.loads(p.stderr))
    return dict(samples=samples)


def capture(work, lab, inputs, path):
    primary = run.read_json(work/'measurements.json.gz')
    checksum = run.read_json(work/'checksum.json.gz')
    require(bench.sha(work/'fixed') == primary['diagnostics']['fixed'] and
            bench.sha(work/'launch') == primary['diagnostics']['launch'], 'Observer hash')
    configs = {k: v for k, v in apple.configurations().items() if k in GROUPS}
    meta = eventmap.catalog()
    eventmap.verify(meta)
    doc = run.read_json(path) if path.exists() else dict(
        start=run.now(), config=configs, events=meta, repetitions=ROUNDS, datasets={})
    require(doc['events'] == meta and doc['config'] == configs, 'Changed event configuration')
    for tag in bench.TAGS:
        original = primary['datasets'][tag]['dataset']
        data = inputs/(tag+'.bin')
        ref = (inputs/(tag+'.ref')).read_bytes()
        bench.confirm.verify_input(data, ref, original)
        sums = (work/(tag+'.sum')).read_bytes()
        require(bench.digest(sums) == checksum['datasets'][tag]['output_sha256'], 'Sum reference')
        names = roster(primary, tag)
        images = {k: (lab if k in ENGINE else work)/k for k in names}
        answers = {k: (sums if k in CHECKSUM else ref) for k in names}
        hashes = {k: bench.sha(app) for k, app in images.items()}
        keys = {k: bench.digest(s) for k, s in answers.items()}
        if tag not in doc['datasets']:
            doc['datasets'][tag] = dict(
                diagnostic=warm_baseline(work, images, data, answers), runs={},
                programs=hashes, answers=keys, payload=original['data_sha256'])
            run.write_json(path, doc)
        entry = doc['datasets'][tag]
        require(entry['programs'] == hashes and entry['answers'] == keys, 'Changed inputs')
        runs = entry['runs']
        for turn in range(16):
            missing = False
            for i, (k, g, rep) in enumerate(sequence(names, tag)):
                attempts = runs.setdefault(str(i), [])
                if attempts and sensitivity.compare(attempts[-1], entry)['accepted']:
                    continue
                missing = True
                stem = f'access-{tag}-{i}-{len(attempts)}'
                print(run.now(), stem, k, g, rep, flush=True)
                try:
                    r = apple.capture(work, data, answers[k], images[k], g, stem, configs[g])
                except ValueError as e:
                    if str(e) != 'Too few target samples':
                        raise
                    print(e, flush=True)
                    continue
                r['repetition'] = rep
                attempts.append(r)
                run.write_json(path, doc)
                print(tag, k, g, sensitivity.compare(r, entry), flush=True)
            if not missing:
                break
        else:
            raise ValueError('Some captures still need retries')
    doc['finish'] = run.now()
    run.write_json(path, doc)


def reference():
    base = HERE.parent/'counters'
    if not (base/'measurements.json.gz').exists():
        base = HERE.parents[2]/'lab/final3'
    return [run.read_json(base/(n+'.json.gz')) for n in ('measurements', 'checksum')]


def validate(doc, engine_digests):
    primary, checksum = reference()
    eventmap.verify(doc['events'])
    require(doc['repetitions'] == ROUNDS and set(doc['datasets']) == set(bench.TAGS), 'Missing corpus')
    for name, keys in GROUPS.items():
        config = doc['config'][name]['CPU Counters']
        require(config['sampleByTime'] and config['countingLevel'] == 'EL0' and
                config['configurationType'] == {'manual': {}} and config['useHighFrequencyForManualMode']
                and config['allEventsAndFormulas'] == [apple.descriptor(k) for k in apple.FIXED + keys],
                'Configuration ' + name)
    output = {}
    for tag, d in doc['datasets'].items():
        names = roster(primary, tag)
        original = primary['datasets'][tag]['dataset']
        require(d['payload'] == original['data_sha256'], 'Input')
        require(set(d['programs']) == set(d['answers']) == set(d['diagnostic']['samples']) == set(names),
                'Coverage')
        for k in names:
            if k in CHECKSUM:
                digest = checksum['programs'][k[4:]]['sha256']
                answer = checksum['datasets'][tag]['output_sha256']
            else:
                digest = engine_digests[k] if k in ENGINE else primary['programs'][k]['sha256']
                answer = original['output_sha256']
            require(d['programs'][k] == digest and d['answers'][k] == answer, 'Unexpected build ' + k)
            records = d['diagnostic']['samples'][k]
            require(len(records) == 17 and all(min(r['instructions'], r['cycles']) > 0
                                               for r in records), 'Fixed coverage')
        seq = sequence(names, tag)
        require(set(d['runs']) == {str(i) for i in range(len(seq))}, tag)
        first, selected = [], []
        for i, (k, g, rep) in enumerate(seq):
            attempts = d['runs'][str(i)]
            require(attempts, 'Missing ' + k)
            for j, r in enumerate(attempts):
                require((r['program'], r['kind'], r['repetition']) == (k, g, rep), 'Wrong order')
                require(r['sha256'] == d['programs'][k] and r['output_sha256'] == d['answers'][k],
                        'Wrong result')
                a = r['attributes']
                require(a['trigger'] == 'time' and a['schema'] == 'counters-profile'
                        and a['sample-rate-micro-seconds'] == '100' and a['target-pid'] == 'SINGLE'
                        and shlex.split(a['pmc-events']) == apple.FIXED + GROUPS[g], 'Column mismatch')
                require(2 <= len(r['warmups']) <= 5 and r['ignored'] >= 0
                        and r['incomplete_attempts'] >= 0
                        and all(w['instructions'] > 0 and w['cycles'] > 0 and not w['markers']
                                for w in r['warmups']) and
                        all(v[0] >= 0 and -1 <= v[1] < primary['environment']['cores']
                            for v in r['samples']), 'Target samples')
                require(sensitivity.compare(r, d)['accepted'] == (j == len(attempts)-1), 'Retry policy')
            first.append(attempts[0])
            selected.append(attempts[-1])
        records = sum(d['runs'].values(), [])
        report = dict(complete=len(records), qualified=len(selected),
                      incomplete=sum(r['incomplete_attempts'] for r in records),
                      rows=sum(len(r['samples']) for r in records), fixed=summarize.fixed(d))
        for label, group in [('first', first), ('selected', selected)]:
            info = {}
            for k in names:
                metrics = summarize.hardware(group, k)
                if k in ENGINE:
                    samples = [apple.summarize(r) for r in group if r['program'] == k]
                    metrics['engine']['per_cycle'] = {
                        field: st.median(m[field]/m['FIXED_CYCLES'] for m in samples)
                        for field in GROUPS['engine']}
                info[k] = metrics
            report[label] = info
        output[tag] = report
        print('OK', tag, len(records), 'recordings,', report['rows'], 'target rows')
    return output


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--source', type=Path, default=HERE/'access.json.gz')
    ap.add_argument('--record', type=Path, help='Directory holding the primary measured images')
    ap.add_argument('--inputs', type=Path)
    ap.add_argument('--lab', type=Path)
    ap.add_argument('--json', type=Path)
    args = ap.parse_args()
    with events():
        if args.record:
            require(args.lab and args.inputs, 'Need --lab and --inputs for recording')
            capture(args.record.resolve(), args.lab.resolve(), args.inputs.resolve(), args.source)
        if args.lab:
            engines = {k: bench.sha(args.lab/k) for k in ENGINE}
        else:
            engines = run.read_json(HERE/'results.json.gz')['programs']['hashes']
        report = validate(run.read_json(args.source), engines)
        if args.json:
            run.write_json(args.json, report)


if __name__ == '__main__':
    main()
