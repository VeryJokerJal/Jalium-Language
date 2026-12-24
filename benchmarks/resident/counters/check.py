#!/usr/bin/env python3
"""Offline validation of all timed samples, diagnostic runs and PMU events."""
import argparse
import collections
import itertools
import json
import math
import random
import shlex
import statistics
import sys
from pathlib import Path

sys.dont_write_bytecode = True
import run
import apple
import bench
import checksum
import eventmap
import locality
import phases
import repeat
import sensitivity
from bench import BASE, CONTROLS, HERE, NEW, PRIOR, PROJECT, STAGES, TAGS, sha


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


# The measured tree also contained a file-aware project reader. The
# memory-only commit intentionally leaves that independent feature out.
# Do not accept arbitrary compiler drift, even for an application replay.
MEASURED_HOST = ('088620687e4b5a8e63c14b600345837cf796178797eeb95212d17f64f3d4badb',
                 '4a3bdd6cc9b35cbe70c75651383e66bb1632d09606013f72540433904d988845')
MEMORY_HOST = ('608696fe54d2552dbd1bc32809743f2262cf14a678898348c4316f918fa4948f',
               'bfb8b6c8bab86941ba1cb54ebe46da5c9095ba0524a7b7ee1c5e20c386894a45')


def verify_source(doc, applications=False):
    source = b''.join(p.read_bytes() for p in sorted((PROJECT / 'compiler/self').glob('*.jal')))
    source_hash = bench.digest(source)
    if applications and source_hash == MEMORY_HOST[0] and source_hash != doc['compiler_source_sha256']:
        require((doc['compiler_source_sha256'], doc['compiler_sha256']) == MEASURED_HOST,
                'Unrecognized measurement for application comparison')
        return MEMORY_HOST
    require(source_hash == doc['compiler_source_sha256'],
            'Compiler source mismatch. For the memory-only revision use --applications.')
    return source_hash, doc['compiler_sha256']


def verify_programs(doc, work, applications=False):
    programs = doc['programs']
    historic = json.loads((STAGES / 'measurements.json').read_bytes())['programs']
    expected = {k for k in historic if k.startswith('c-')}
    require(len(expected) == 48, 'Incomplete historical C family')
    expected.update(CONTROLS)
    for suffix, family, flags in bench.additions():
        k = 'c-shared-' + suffix
        require(k not in expected and programs[k]['family'] == family, k)
        require(programs[k]['flags'] == bench.FLAGS + flags, f'Compiler options {k}')
        expected.add(k)
    require(set(programs) == expected, 'Missing or extra competitors')
    verify_source(doc, applications)
    require(doc['compiler_sha256'] == programs[NEW]['compiler_sha256'], 'Compiler build')
    require(doc['sources'] == run.sources(), 'Harness or workload drift')
    for k, build in programs.items():
        if k in CONTROLS:
            require(build['source_sha256'] == sha(HERE / 'plan.jal') and build['target'] == 'Rm', k)
            if work:
                tool = 'compiler' if k == NEW else k + '-compiler'
                require(sha(work / tool) == build['compiler_sha256'], f'Compiler variant {k}')
            if k == PRIOR:
                require(build['sha256'] == historic[NEW]['sha256'], 'Previous plan changed')
        else:
            if k in historic:
                for field in ('flags', 'sha256', 'unit_sha256'):
                    require(build[field] == historic[k][field], f'Historical mismatch {k} {field}')
            if work:
                unit = (HERE if build['unit'] == 'plan.c' else work) / build['unit']
                require(sha(unit) == build['unit_sha256'], f'Translation unit {k}')
    if work:
        run.verify_files(work, doc)
        for p in [STAGES / 'panels.h', HERE / 'kernels.h', BASE / 'delta.h',
                  BASE / 'schedule.h', BASE / 'finish.h']:
            require(sha(work / p.name) == sha(p), p.name)


def verify_order(entry, programs, tag):
    rng = random.Random(bench.SEED + TAGS.index(tag))
    sweep = entry['warmups'] + entry['screen']
    require(len(entry['warmups']) == bench.WARMUPS, 'Warm-up count')
    require(len(entry['screen']) == bench.SCREEN, 'Screen count')
    finalists = bench.winners(programs, entry['screen'])
    require(entry['finalists'] == finalists and len(set(finalists)) == len(CONTROLS)+8, 'Selection')
    confirm = entry['confirmation_warmups'] + entry['confirmation']
    require(len(entry['confirmation_warmups']) == bench.WARMUPS, 'Confirmation warm-ups')
    require(len(entry['confirmation']) == bench.BLOCKS*len(finalists), 'Confirmation length')
    orders = list(bench.screening(programs, rng)) + list(bench.balanced(finalists, rng))
    count = 0
    for row, order in zip(sweep+confirm, orders):
        require([s['program'] for s in row] == order, 'Nonreproducible order')
        for sample in row:
            require(all(isinstance(sample[f], int) and sample[f] > 0 for f in ('ns', 'rss')), sample)
            require(min(sample['major'], sample['minor']) >= 0, sample)
        count += len(row)
    n = len(finalists)
    for i in range(0, len(entry['confirmation']), n):
        block = entry['confirmation'][i:i+n]
        rows = [[s['program'] for s in row] for row in block]
        for col in zip(*rows):
            require(len(set(col)) == n, 'Unbalanced slot')
        pairs = [ab for row in rows for ab in zip(row, row[1:])]
        require(set(pairs) == set(itertools.permutations(finalists, 2)), 'Unbalanced predecessor')
    require(entry['fastest_c'] == run.fastest(entry), 'Winning C variant')
    return count


def verify_diagnostics(doc, entry):
    diag = entry['diagnostic']
    phases.check_segments(diag['segments'], entry['dataset'])
    phases.check_pages(diag['pages'], entry['dataset'])
    require(sum(s[1]+s[3] for s in diag['segments']) == 1 << 30, 'Incomplete payload')
    names = set(entry['finalists']) | {k for k in doc['diagnostics'] if k.startswith('phase-')}
    require(set(diag['samples']) == names, 'Fixed-counter coverage')
    for k, group in diag['samples'].items():
        require(len(group) == phases.WARM + phases.SAMPLES, 'Counter rounds')
        n = 4 if k == 'phase-touch' else 3 if k.startswith('phase-') else 0
        for sample in group:
            require(len(sample['markers']) == n and min(sample['timebase']) > 0, k)
            require(sample['instructions'] > 0 and sample['cycles'] > 0, k)
            require(all(min(d.values()) >= 0 for d in phases.deltas(sample)), f'Phase order {k}')
            require(min(phases.lifetime(sample)) >= 0, f'Observer order {k}')
    return len(names)*(phases.WARM+phases.SAMPLES)


def check(doc, work=None, applications=False):
    verify_programs(doc, work, applications)
    require(set(doc['datasets']) == set(TAGS), 'Corpora')
    expected = dict(seed=bench.SEED, warmups=bench.WARMUPS, screen=bench.SCREEN,
                    blocks=bench.BLOCKS, counter_warmups=phases.WARM, counter_samples=phases.SAMPLES)
    require(all(doc[k] == v for k, v in expected.items()), 'Measurement settings')
    timed = fixed = 0
    for tag in TAGS:
        entry = doc['datasets'][tag]
        old = json.loads((HERE / f'fusion-{tag}.json').read_bytes())
        for field in ('dataset', 'untimed_roundtrip'):
            require(entry[field] == old[field], f'{tag} {field}')
        if work:
            for ext in ('.plan', '.ref'):
                require(sha(work / (tag+ext)) == entry['dataset']['output_sha256'], tag+ext)
        timed += verify_order(entry, doc['programs'], tag)
        fixed += verify_diagnostics(doc, entry)
    print(f'OK {timed} timed processes including warm-ups, {fixed} fixed-counter runs, '
          'two complete input traces and two round trips')


def check_record(doc, entry, rec, work):
    app, kind = rec['program'], rec['kind']
    require(rec['sha256'] == doc['programs'][app]['sha256'], app)
    require(rec['output_sha256'] == entry['dataset']['output_sha256'], 'Profiled answer')
    attrs = rec['attributes']
    require(attrs['target-pid'] == 'SINGLE', 'Unfiltered process')
    if kind == 'pc':
        require(attrs['schema'] == 'cpu-profile' and attrs['high-frequency-sampling'] == '1', kind)
        if work:
            require(rec['ranges'] == apple.ranges((work / app).read_bytes()), app)
    else:
        require(attrs['schema'] == 'counters-profile' and attrs['trigger'] == 'time'
                and attrs['sample-rate-micro-seconds'] == '100', kind)
        require(shlex.split(attrs['pmc-events']) == apple.FIXED + apple.EVENTS[kind], kind)
    require(2 <= len(rec['warmups']) <= 5, app)
    require(all(s[0] >= 0 and -1 <= s[1] < doc['environment']['cores'] for s in rec['samples']), app)
    require(all(v['instructions'] > 0 and v['cycles'] > 0 and not v['markers']
                for v in rec['warmups']), 'Invalid warm-up')
    require(rec['ignored'] >= 0 and rec['incomplete_attempts'] >= 0, 'Invalid trial counts')
    apple.summarize(rec)


def check_profiles(doc, profiles, work=None):
    require(set(profiles['datasets']) == set(TAGS) and profiles['repetitions'] == apple.REPEATS,
            'Profile coverage')
    require(set(profiles['configs']) == set(apple.EVENTS) | {'pc'}, 'Profile configurations')
    for kind, events in apple.EVENTS.items():
        cfg = profiles['configs'][kind]['CPU Counters']
        require(cfg['countingLevel'] == 'EL0' and cfg['configurationType'] == {'manual': {}}
                and cfg['sampleByTime'] and cfg['useHighFrequencyForManualMode'], kind)
        require(cfg['allEventsAndFormulas'] == [apple.descriptor(k) for k in apple.FIXED+events], kind)
    pc = profiles['configs']['pc']['CPU Profiler']
    require(pc['highFrequency'] and pc['recordKernelCallstacks'], 'CPU Profiler')
    n = samples = 0
    for tag, entry in doc['datasets'].items():
        records = profiles['datasets'][tag]
        order = [(r['program'], r['kind'], r['repetition']) for r in records]
        require(order == run.profile_order(tag, entry), 'Trace order')
        for rec in records:
            check_record(doc, entry, rec, work)
            n += 1
            samples += len(rec['samples'])
    print(f'OK {n} independent Instruments recordings, {samples} target samples')


def check_incomplete(profiles, extra, partial):
    # Some interrupted traces only yield a few samples. A partial
    # recording may document a retry but can never contribute to a rate.
    expected = collections.Counter()
    for tag, group in profiles['datasets'].items():
        for rec in group:
            expected[tag, rec['program'], rec['kind'], rec['repetition'], None] += rec['incomplete_attempts']
        for index, attempts in extra['datasets'][tag].items():
            for j, rec in enumerate(attempts):
                key = tag, rec['program'], rec['kind'], rec['repetition'], (int(index), j)
                expected[key] += rec['incomplete_attempts']
    for rec in partial:
        tag, app, kind, rep = (rec[k] for k in ('dataset', 'program', 'kind', 'repetition'))
        retry = tuple(rec['retry']) if rec['retry'] is not None else None
        key = tag, app, kind, rep, retry
        require(expected[key] > 0, 'Unexplained partial recording')
        expected[key] -= 1
        accepted = next(r for r in profiles['datasets'][tag] if
                        (r['program'], r['kind'], r['repetition']) == (app, kind, rep))
        for field in ('attributes', 'output_sha256', 'sha256'):
            require(rec[field] == accepted[field], 'Partial recording mismatch')
        require(rec['reason'] == 'Too few target samples' and len(rec['samples']) < 100,
                'Unexpected incomplete recording')
        width = 4 if kind == 'pc' else 2 + len(apple.FIXED) + len(apple.EVENTS[kind])
        require(all(len(row) == width for row in rec['samples']), 'Incomplete event columns')
    require(not any(expected.values()), 'Missing partial recording')
    print(f'OK {len(partial)} partial recordings excluded from both PMU summaries')


def check_sum(doc, result, work=None):
    history = json.loads((STAGES / 'measurements.json').read_bytes())
    require(sha(BASE / 'checksum.py') == result['checksum_script'], 'Checksum harness')
    require(sha(STAGES / 'run.py') == result['oracle'], 'Checksum oracle')
    require(set(result['datasets']) == set(TAGS), 'Checksum datasets')
    require(result['programs'][PRIOR]['sha256'] == history['programs']['sum-new']['sha256'],
            'Previous checksum planner')
    code = checksum.checksum_jal((HERE / 'plan.jal').read_text()).encode()
    count = 0
    used = set()
    for tag, entry in result['datasets'].items():
        old = history['datasets'][tag]
        require(entry['output_sha256'] == old['checksum_output_sha256'], 'Checksum answer')
        expected = list(checksum.order(doc['datasets'][tag], tag))
        require(entry['finalists'] == expected[0] and entry['fastest_c'] == run.fastest(entry),
                'Checksum roster')
        used.update(entry['finalists'])
        rows = entry['confirmation_warmups'] + entry['confirmation']
        require(len(rows) == len(expected) and len(entry['confirmation_warmups']) == bench.WARMUPS,
                'Checksum rounds')
        for row, names in zip(rows, expected):
            require([s['program'] for s in row] == names, 'Checksum order')
            for s in row:
                require(min(s['ns'], s['rss']) > 0 and min(s['minor'], s['major']) >= 0, s)
            count += len(row)
        if work:
            require(sha(work / (tag + '.sum')) == entry['output_sha256'], 'Checksum reference')
    require(set(result['programs']) == used, 'Checksum builds')
    for k, rec in result['programs'].items():
        if k in checksum.JAL:
            require(rec['source_sha256'] == bench.digest(code), 'Checksum Jalium source')
            if work:
                tool = 'compiler' if k == NEW else k + '-compiler'
                require(sha(work / tool) == rec['compiler_sha256'], f'Checksum compiler {k}')
                require((work / 'checksum.jal').read_bytes() == code, 'Checksum source changed')
        else:
            require(rec['flags'] == doc['programs'][k]['flags'], k)
            if work:
                require(sha(work / rec['unit']) == rec['unit_sha256'], rec['unit'])
        if work:
            require(sha(work / ('sum-' + k)) == rec['sha256'], 'Checksum binary ' + k)
    print(f'OK {count} separate checksum processes including warm-ups')


def check_repeat(doc, result):
    require(sha(BASE / 'repeat.py') == result['script'] and result['seed_offset'] == repeat.SEED_OFFSET,
            'Confirmation repeat settings')
    require(list(result['datasets']) == list(reversed(TAGS)), 'Repeat dataset order')
    count = 0
    for tag, entry in result['datasets'].items():
        original = doc['datasets'][tag]
        require(entry['finalists'] == original['finalists'], 'Changed finalists')
        require(entry['output_sha256'] == original['dataset']['output_sha256'], 'Repeat answer')
        expected = list(repeat.order(tag, original))
        rows = entry['confirmation_warmups'] + entry['confirmation']
        require(len(rows) == len(expected) == len(entry['load']) and
                len(entry['confirmation_warmups']) == bench.WARMUPS, 'Repeat rounds')
        for row, names, load in zip(rows, expected, entry['load']):
            require([s['program'] for s in row] == names, 'Repeat order')
            require(len(load) == 3 and min(load) >= 0, 'Missing load sample')
            for s in row:
                require(min(s['ns'], s['rss']) > 0 and min(s['minor'], s['major']) >= 0, s)
            count += len(row)
        require(entry['fastest_c'] == run.fastest(entry), 'Repeat winner')
    print(f'OK {count} independent archive processes including warm-ups')


def interval(entry):
    # Exact percentile bootstrap of six whole balanced blocks. Select
    # the lowest C median again inside every resample. The interval is
    # conditional on the screening roster, on this machine and this run.
    names, rows = entry['finalists'], entry['confirmation']
    n = len(names)
    values = {k: [[s['ns'] for row in rows[i:i+n] for s in row if s['program'] == k]
                  for i in range(0, len(rows), n)] for k in names if k.startswith('c-') or k == NEW}
    distribution = []
    b = bench.BLOCKS
    for indices in itertools.combinations_with_replacement(range(b), b):
        weight = math.factorial(b)
        for f in collections.Counter(indices).values():
            weight //= math.factorial(f)
        times = {k: statistics.median(t for i in indices for t in blocks[i])
                 for k, blocks in values.items()}
        jal = times.pop(NEW)
        distribution.extend([min(times.values()) / jal] * weight)
    require(len(distribution) == b**b, 'Resampling weight')
    distribution.sort()
    return [distribution[int(len(distribution)*q)] for q in (0.025, 0.975)]


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--results', type=Path, default=BASE)
    ap.add_argument('--artifacts', type=Path)
    ap.add_argument('--applications', action='store_true',
                    help='Allow the pinned memory-only source when auditing the original records')
    ap.add_argument('--timing-only', action='store_true')
    ap.add_argument('--checksum', action='store_true')
    args = ap.parse_args()
    if not (args.results / 'measurements.json.gz').is_file():
        ap.error('Missing local measurements.json.gz. Pass --results DIR with the original counter records.')
    doc = run.read_json(args.results / 'measurements.json.gz')
    check(doc, args.artifacts, args.applications)
    if args.applications:
        print('Local compiler source', verify_source(doc, True)[0],
              'measured source', doc['compiler_source_sha256'])
    if (args.results / 'event-map.json').exists():
        metadata = run.read_json(args.results / 'event-map.json')
        eventmap.verify(metadata)
        print(f"OK {len(metadata['definitions'])} KPEP event definitions in {metadata['file']}")
    if (args.results / 'repeat.json.gz').exists():
        check_repeat(doc, run.read_json(args.results / 'repeat.json.gz'))
    if (args.results / 'locality.json.gz').exists():
        locality.verify(doc, run.read_json(args.results / 'locality.json.gz'), args.artifacts)
        print(f'OK {len(TAGS)*len(locality.CASES)*(phases.WARM+locality.ROUNDS)} page diagnostics')
    if not args.timing_only:
        raw = run.read_json(args.results / 'profiles.json.gz')
        check_profiles(doc, raw, args.artifacts)
        extra = args.results / 'sensitivity.json.gz'
        if extra.exists():
            attempts = run.read_json(extra)
            replacement = sensitivity.filtered(doc, raw, attempts)
            incomplete = args.results / 'incomplete.json.gz'
            if incomplete.exists():
                check_incomplete(raw, attempts, run.read_json(incomplete))
            require(set(attempts['datasets']) == set(TAGS), 'Sensitivity datasets')
            n = samples = 0
            for tag, group in attempts['datasets'].items():
                for retries in group.values():
                    # Validate every completed attempt, even if a later
                    # retry was needed for the diagnostic comparison.
                    for rec in retries:
                        check_record(doc, doc['datasets'][tag], rec, args.artifacts)
                        n += 1
                        samples += len(rec['samples'])
            print(f'OK {n} additional recordings, {samples} target samples for the sensitivity check')
            check_profiles(doc, dict(raw, **replacement), args.artifacts)
    if args.checksum:
        check_sum(doc, run.read_json(args.results / 'checksum.json.gz'), args.artifacts)
    for tag, entry in doc['datasets'].items():
        times = bench.medians(entry['confirmation'])
        best = entry['fastest_c']
        lo, hi = interval(entry)
        print(f'{tag}  {best}  C {times[best]/1e6:.3f} ms  Jalium {times[NEW]/1e6:.3f} ms'
              f'  C/Jalium {times[best]/times[NEW]:.4f}  95% [{lo:.4f}, {hi:.4f}]')


if __name__ == '__main__':
    main()
