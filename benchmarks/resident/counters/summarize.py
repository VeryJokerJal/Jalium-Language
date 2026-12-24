#!/usr/bin/env python3
"""Recompute timings, instructions, aggregate cycles, phase splits and PMU rates."""
import argparse
import statistics as st
import sys
from pathlib import Path

sys.dont_write_bytecode = True
import check
import run
from bench import BASE, CONTROLS, NEW, PRIOR, TAGS, TUNED, medians
import apple
import locality
import phases


def scores(entry):
    rows = entry['confirmation']
    med = medians(rows)
    fastest = entry['fastest_c']
    ci = check.interval(entry)
    paired = [{s['program']: s['ns'] for s in row} for row in rows]
    report = {}
    for k in entry['finalists']:
        samples = [s for row in rows for s in row if s['program'] == k]
        report[k] = dict(median_ms=med[k]/1e6, rss_mib=st.median(s['rss'] for s in samples)/2**20,
                         min_ms=min(s['ns'] for s in samples)/1e6,
                         max_ms=max(s['ns'] for s in samples)/1e6,
                         major_max=max(s['major'] for s in samples),
                         minor_median=st.median(s['minor'] for s in samples))
    return dict(times=report, fastest_c=fastest, ratio=med[fastest]/med[NEW], interval=ci,
                wins=sum(row[NEW] < row[fastest] for row in paired),
                paired_median=st.median(row[fastest]/row[NEW] for row in paired),
                vs_prior=med[PRIOR]/med[NEW], saving=1-med[NEW]/med[PRIOR])


def fixed(entry):
    result = {}
    for k, records in entry['diagnostic']['samples'].items():
        samples = records[phases.WARM:]
        data = {key: st.median(s[key] for s in samples) for key in
                ('instructions', 'cycles', 'minor_faults', 'major_faults', 'user_us', 'sys_us',
                 'diskio_bytesread')}
        data['lifetime_ms'] = [st.median(values)/1e6 for values in zip(*map(phases.lifetime, samples))]
        if k.startswith('phase-'):
            stages = zip(*(phases.deltas(s) for s in samples))
            data['stages'] = [{f: st.median(v[f] for v in stage) for f in stage[0]} for stage in stages]
        result[k] = data
    return result


def hardware(records, k):
    result = {}
    for kind in [*apple.EVENTS, 'pc']:
        recs = [r for r in records if r['program'] == k and r['kind'] == kind]
        if not recs:
            continue
        metrics = [apple.summarize(r) for r in recs]
        # Compute every ratio within one recording. Event groups are
        # never subtracted or divided by unrelated runs' counters.
        names = sorted(set().union(*metrics))
        if kind == 'pc':
            divisor = [sum(m.values()) for m in metrics]
        else:
            event = 'FIXED_CYCLES' if kind == 'stalls' else 'FIXED_INSTRUCTIONS'
            divisor = [m[event] for m in metrics]
        result[kind] = dict(samples=sum(len(r['samples']) for r in recs),
                            medians={name: st.median(m.get(name, 0) for m in metrics)
                                     for name in names},
                            rates={name: st.median(m.get(name, 0)/n for m, n in zip(metrics, divisor))
                                   for name in names})
        if kind == 'pc':
            # Attribution to a sampled PC can skid. These distributions
            # describe where the profiler landed, not instruction latency.
            loops = []
            for r in recs:
                start, end = next((a, b) for a, b, label in r['ranges'] if label == 'increment')
                if end-start != 32*20:
                    raise ValueError('Unknown increment loop')
                weight = [0]*5
                for _, _, count, pc in r['samples']:
                    if start <= pc < end:
                        weight[(pc-start)//4 % 5] += count
                loops.append([c/sum(weight) for c in weight])
            result[kind]['increment_distribution'] = dict(zip(
                ('umov', 'ldrb', 'add', 'strb', 'tbnz'), map(st.median, zip(*loops))))
    return result


def summary(data, profiles=None, checksum=None, repeat=None):
    report = {}
    for tag in TAGS:
        entry = data['datasets'][tag]
        fastest = entry['fastest_c']
        segments = entry['diagnostic']['segments']
        pages = entry['diagnostic']['pages']
        report[tag] = s = dict(archive=scores(entry), fixed=fixed(entry),
                               primary_bytes=sum(row[1] for row in segments),
                               peer_bytes=sum(row[3] for row in segments),
                               protected_bytes=sum(row[1] for row in pages), protections=len(pages),
                               changed_blocks=sum(row[4] for row in segments))
        if profiles:
            s['hardware'] = {k: hardware(profiles['datasets'][tag], k) for k in (PRIOR, TUNED, NEW, fastest)}
        if checksum:
            s['checksum'] = scores(checksum['datasets'][tag])
        if repeat:
            s['repeat'] = scores(repeat['datasets'][tag])
    return report


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--results', type=Path, default=BASE)
    ap.add_argument('--json', type=Path)
    ap.add_argument('--sensitivity', action='store_true',
                    help='Use the first qualifying recording for each flagged Instruments run')
    args = ap.parse_args()
    source = args.results

    def load(name):
        p = source / (name+'.json.gz')
        return run.read_json(p) if p.exists() else None
    doc, profiles = load('measurements'), load('profiles')
    if doc is None:
        ap.error('Missing local measurements.json.gz. Pass --results DIR or consult summary.json.')
    if args.sensitivity:
        extra = load('sensitivity')
        if profiles is None or extra is None:
            ap.error('--sensitivity also requires profiles.json.gz and sensitivity.json.gz')
        profiles = check.sensitivity.filtered(doc, profiles, extra)
    report = summary(doc, profiles, load('checksum'), load('repeat'))
    control = load('locality')
    if control:
        for tag, metrics in locality.medians(control).items():
            report[tag]['locality'] = metrics
    if args.json:
        run.write_json(args.json, report)
    for tag, data in report.items():
        print(tag, 'input', data['primary_bytes'], '+', data['peer_bytes'],
              'changed blocks', data['changed_blocks'], 'protected bytes', data['protected_bytes'],
              'in', data['protections'], 'calls')
        for job in ('archive', 'repeat', 'checksum'):
            if job not in data:
                continue
            info = data[job]
            print(job, 'fastest C', info['fastest_c'], 'ratio', round(info['ratio'], 4),
                  'CI', [round(x, 4) for x in info['interval']], 'wins', info['wins'])
            for k, m in info['times'].items():
                print(f'  {k:45s} {m["median_ms"]:8.4f} ms   [{m["min_ms"]:.3f}, {m["max_ms"]:.3f}]')
        for k in (*CONTROLS, data['archive']['fastest_c']):
            f = data['fixed'][k]
            print(k, 'M instructions, M cycles, user ms, system ms',
                  *[round(f[key]/n, 2) for key, n in [('instructions', 1e6), ('cycles', 1e6),
                                                       ('user_us', 1e3), ('sys_us', 1e3)]])
            print('  before, active, exit to waitid, observer ms', *[round(x, 3) for x in f['lifetime_ms']])
            for group, metrics in data.get('hardware', {}).get(k, {}).items():
                unit = 100 if group in ('pc', 'stalls') else 1000
                print(' ', group, '% cycles' if unit == 100 else 'per 1000 instructions',
                      {n: round(r*unit, 3) for n, r in metrics['rates'].items() if n not in apple.FIXED})
        for k, metrics in data['fixed'].items():
            if 'stages' in metrics:
                print(k, 'ms', *[round(s['at']/1e6, 3) for s in metrics['stages']])


if __name__ == '__main__':
    main()
