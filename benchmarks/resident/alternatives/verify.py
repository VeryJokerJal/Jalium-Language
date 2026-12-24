#!/usr/bin/env python3
"""Verify additional full-archive trials and reconstruct the reported ratios."""
import argparse
import random
import shlex
import statistics as st
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'counters'))
import apple
import bench
import check
import run
import sensitivity
import summarize
import method
from method import TAGS, CURRENT, FOUR, require


def is_c(k):
    return k.startswith(('final3/c-', 'hand', 'band', 'Cflow', 'Csample', 'pgo',
                         'Cfold', 'Cimage', 'Cerase', 'Cvm'))


def time_diagnostics(rows, c):
    # Keep every timed launch. Assess sensitivity with *matched* pairs
    # only, never choose a baseline from the low-fault subset.
    pairs = [{s['program']: s for s in row} for row in rows]
    clean = [p for p in pairs if max(p[c]['major'], p[CURRENT]['major']) <= 2]
    values = [s for row in rows for s in row]
    return dict(runs=len(values), max_ms=max(s['ns'] for s in values)/1e6,
                major_over_two=sum(s['major'] > 2 for s in values),
                major_max=max(s['major'] for s in values),
                wins=sum(p[CURRENT]['ns'] < p[c]['ns'] for p in pairs),
                paired=st.median(p[c]['ns']/p[CURRENT]['ns'] for p in pairs),
                paired_low_fault=st.median(p[c]['ns']/p[CURRENT]['ns'] for p in clean)
                if clean else None, pairs_low_fault=len(clean))


def check_schedule(doc, results, stages=None):
    programs = doc['programs']
    if stages is None:
        select = method.select(programs['groups'], results)
        stages = [('confirmation', method.STAGE_ONE, 45140), ('challenge', select, 45907)]
    cases = {}
    for stage, names, seed in stages:
        trials = doc[stage]
        require(trials['names'] == names and len(set(names)) == len(names), stage)
        require(trials['seed'] == seed and trials['warmup'] == 2 and
                trials['blocks'] == bench.BLOCKS, 'Settings ' + stage)
        require(trials['builds'] == {k: programs['hashes'][k] for k in names}, 'Builds ' + stage)
        require(list(trials['datasets']) == list(TAGS), stage)
        total = 0
        for j, tag in enumerate(TAGS):
            entry = trials['datasets'][tag]
            require(entry['output_sha256'] == doc['inputs'][tag]['output_sha256'], tag)
            orders = list(bench.balanced(names, random.Random(seed+j)))
            rows = entry['rows']
            require(len(rows) == len(orders) == len(entry['load']), 'Rounds ' + tag)
            for row, order, load in zip(rows, orders, entry['load']):
                require([q['program'] for q in row] == order, 'Order ' + tag)
                require(len(load) == 3 and min(load) >= 0, 'Load ' + tag)
                for sample in row:
                    method.validate_sample(sample)
                    total += 1
            stats = method.stats(s for row in rows[2:] for s in row)
            ordered = sorted(stats, key=lambda k: (stats[k]['ms'], k))
            c = next(k for k in ordered if is_c(k))
            fast = next(k for k in ordered if not is_c(k))
            # Resample whole blocks. The roster is fixed. For this ratio
            # only, every resample selects its fastest C against the
            # single released compiler. Never pick the fastest experimental
            # compiler in place of the one under test.
            def rename(k):
                if k == CURRENT:
                    return bench.NEW
                return 'c-' + k if is_c(k) else k
            converted = dict(finalists=list(map(rename, names)), confirmation=[
                [dict(program=rename(s['program']), ns=s['ns']) for s in row] for row in rows[2:]])
            cases.setdefault(stage, {})[tag] = dict(
                metrics=stats, fastest_c=c, best_experiment=fast,
                ratio=stats[c]['ms']/stats[CURRENT]['ms'], interval=check.interval(converted),
                experiment_ratio=stats[c]['ms']/stats[fast]['ms'],
                sensitivity=time_diagnostics(rows[2:], c),
                load_median=st.median(x[0] for x in entry['load'][2:]))
        print(f'OK {stage} {total} independent processes including warm-ups')
    return cases


def check_fixed(doc, sets=(('fixed', 'confirmation'), ('additional_fixed', 'challenge'))):
    summary = {}
    for key, stage in sets:
        samples = doc[key]
        require(samples['names'] == doc[stage]['names'] and
                samples['builds'] == doc[stage]['builds'], 'Fixed programs ' + key)
        rng = random.Random(866011)
        total = 0
        for tag in ('tools', 'sdk'):
            entry = samples['datasets'][tag]
            require(entry['answer'] == doc['inputs'][tag]['output_sha256'], tag)
            require(set(entry['samples']) == set(samples['names']) and
                    len(entry['order']) == 19, 'Fixed programs')
            for row in entry['order']:
                order = list(samples['names'])
                rng.shuffle(order)
                require(row == order, 'Fixed order')
            for k, values in entry['samples'].items():
                require(len(values) == 19 and
                        all(min(s['cycles'], s['instructions'], s['rss']) > 0
                            and not s['markers'] for s in values), k)
                total += len(values)
            summary.setdefault(key, {})[tag] = summarize.fixed(dict(diagnostic=entry))
        print(f'OK {key} {total} fixed-counter measurements including warm-ups')
    return summary


def check_profiles(doc, names=method.PMU, groups=('memory', 'pressure', 'stalls')):
    pm = doc['profiles']
    require(pm['fixed'] == doc['reference_sha256'] and pm['reps'] == 3 and
            pm['groups'] == list(groups), 'Profile settings')
    require(set(pm['configs']) == set(pm['groups']), 'PMU groups')
    for g, v in pm['configs'].items():
        cfg = v['CPU Counters']
        require(cfg['sampleByTime'] and cfg['countingLevel'] == 'EL0' and
                cfg['configurationType'] == {'manual': {}} and cfg['useHighFrequencyForManualMode']
                and cfg['allEventsAndFormulas'] ==
                [apple.descriptor(k) for k in apple.FIXED + apple.EVENTS[g]], 'PMU settings ' + g)
    hashes = {k: doc['programs']['hashes'][k] for k in names}
    require(pm['builds'] == hashes and set(pm['datasets']) == set(TAGS), 'PMU programs')
    result = {}
    for tag, trials in pm['datasets'].items():
        order = []
        for i in range(pm['reps']):
            labels = [(k, g, i) for k in names for g in pm['groups']]
            random.Random(47642+100*i+len(tag)).shuffle(labels)
            order.extend(labels)
        require(set(trials) == {str(i) for i in range(len(order))}, tag)
        reference = dict(diagnostic=doc['fixed']['datasets'][tag])
        first, filtered = [], []
        for i, (k, g, rep) in enumerate(order):
            attempts = trials[str(i)]
            require(attempts, 'No samples')
            for j, rec in enumerate(attempts):
                require((rec['program'], rec['kind'], rec['repetition']) == (k, g, rep),
                        'PMU order')
                require(rec['sha256'] == hashes[k] and
                        rec['output_sha256'] == doc['inputs'][tag]['output_sha256'], k)
                cfg = rec['attributes']
                require(cfg['schema'] == 'counters-profile' and cfg['target-pid'] == 'SINGLE'
                        and cfg['sample-rate-micro-seconds'] == '100' and cfg['trigger'] == 'time'
                        and shlex.split(cfg['pmc-events']) == apple.FIXED + apple.EVENTS[g], g)
                require(2 <= len(rec['warmups']) <= 5 and rec['ignored'] >= 0
                        and rec['incomplete_attempts'] >= 0
                        and all(w['instructions'] > 0 and w['cycles'] > 0 and not w['markers']
                                for w in rec['warmups'])
                        and all(r[0] >= 0 and -1 <= r[1] < doc['environment']['cores']
                                for r in rec['samples']), 'Target PMU')
                quality = sensitivity.compare(rec, reference)
                require(quality['accepted'] == (j == len(attempts)-1), 'Retry policy')
            first.append(attempts[0])
            filtered.append(attempts[-1])
        recordings = sum(trials.values(), [])
        result[tag] = dict(
            complete=len(recordings), rows=sum(len(r['samples']) for r in recordings),
            incomplete=sum(r['incomplete_attempts'] for r in recordings),
            initial={k: summarize.hardware(first, k) for k in names},
            filtered={k: summarize.hardware(filtered, k) for k in names})
        print(f'OK {tag} {len(recordings)} recordings, {len(filtered)} selected')
    return result


def check_device(doc):
    details = {}
    for tag in TAGS:
        trials = [(i, v) for t, i, v in doc['gpu'] if tag == t]
        require([i for i, _ in trials] == list(range(9)), 'Metal trials')
        keys = ['device', 'pipeline', 'setup', 'commit', 'wait', 'gpu', 'totd']
        require(all(set(v) == set(keys) and min(v.values()) >= 0 for _, v in trials), 'Metal fields')
        details[tag] = dict(metal={k: st.median(v[k] for _, v in trials[2:]) for k in keys})
        hits = doc['hits'][tag]
        require(set(hits) == set(doc['programs']['groups']['dict']), 'Dictionary controls')
        require(all(0 <= x <= n and n > 0 for x, n in hits.values()), tag)
        details[tag]['matches'] = {k: x/n for k, (x, n) in hits.items()}
    return details


def validate(doc, lab=None):
    require(doc['method_sha256'] == bench.sha(HERE / 'method.py'), 'Changed selection rules')
    source = HERE.parent / 'counters' / 'measurements.json.gz'
    if not source.exists():
        source = HERE.parents[2] / 'lab/final3/measurements.json.gz'
    original = run.read_json(source)
    require(doc['compiler'] == original['compiler_sha256'] and
            doc['environment'] == original['environment'], 'Reference compiler')
    for tag in TAGS:
        for field in ('output_sha256', 'data_sha256'):
            require(doc['inputs'][tag][field] == original['datasets'][tag]['dataset'][field],
                    'Reference manifest')
    hashes = doc['programs']['hashes']
    for k in FOUR + [CURRENT]:
        expected = 'jal-new' if k == CURRENT else k.split('/')[1]
        require(original['programs'][expected]['sha256'] == hashes[k], k)
    if lab:
        require(run.read_json(lab/'programs.json') == doc['programs'], 'Program manifest')
        for key in ('observe', 'fixed', 'launch'):
            require(bench.sha(lab/'final3'/key) == original['diagnostics'][key], key)
        for k, expected in hashes.items():
            require(bench.sha(lab/k) == expected, 'Unexpected build ' + k)
        require(bench.sha(lab/'challenger-fixed.json.gz') == doc['reference_sha256'],
                'PMU reference digest')
        require(run.read_json(lab/'challenger-fixed.json.gz') == doc['fixed'], 'Fixed reference')
    groups = doc['programs']['groups']
    require(set(doc['screens']) == set(method.SCREENS), 'Incomplete screens')
    programs = sum(groups.values(), [])
    require(set(groups) == {k for names, _ in method.SCREENS.values() for k in names},
            'Changed groups')
    require(len(programs) == len(set(programs)) == 618 and
            set(hashes) == set(programs + FOUR + [CURRENT, 'previous', 'gpu'] +
                               [k+'diag' for k in groups['dict']]), 'Incomplete experimental roster')
    images = {}
    for k in programs:
        images.setdefault(hashes[k], []).append(k)
    aliases = sorted(sorted(v) for v in images.values() if len(v) > 1)
    print('OK', len(images), 'distinct images,', len(aliases), 'repeated groups')
    screens = {k: method.screen(k, groups, doc['screens'][k]) for k in method.SCREENS}
    print('OK', len(programs), 'candidates and', sum(len(v) for v in doc['screens'].values()),
          'screening processes including warm-ups')
    result = check_schedule(doc, screens)
    result.update(check_fixed(doc))
    result['profiles'] = check_profiles(doc)
    result['device'] = check_device(doc)
    result['screens'] = screens
    result['distinct'] = len(images)
    result['aliases'] = aliases
    return result


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--source', type=Path, default=HERE/'results.json.gz')
    ap.add_argument('--lab', type=Path, help='Check every executable in the experiment package')
    ap.add_argument('--json', type=Path)
    args = ap.parse_args()
    report = validate(run.read_json(args.source), args.lab)
    if args.json:
        run.write_json(args.json, report)
    for stage in ('confirmation', 'challenge'):
        for tag in TAGS:
            entry = report[stage][tag]
            print(stage, tag, 'fastest C', entry['fastest_c'], 'C / released',
                  round(entry['ratio'], 4), '95%', [round(v, 4) for v in entry['interval']])
            for k, row in sorted(entry['metrics'].items(), key=lambda item: item[1]['ms']):
                print(f"  {k:49s} {row['ms']:8.4f} ms  {row['rss']:8.2f} MiB")


if __name__ == '__main__':
    main()
