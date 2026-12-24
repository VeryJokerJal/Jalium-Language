#!/usr/bin/env python3
"""Inspect saved measurements without a compiler or the original corpus."""
import argparse
import collections
import hashlib
import itertools
import json
import random
import statistics
from pathlib import Path

HERE = Path(__file__).resolve().parent
GIB = 1 << 30


def require(test, message):
    if not test:
        raise ValueError(message)


def audit_confirmation(path, doc):
    require(doc['script_sha256'] == hashlib.sha256((HERE/'confirm.py').read_bytes()).hexdigest(),
            'Confirmation script changed')
    require([s['sweep'] for s in doc['confirmation']] == ['fusion-tools.json','fusion-sdk.json'],
            'Missing confirmation set')
    for group in doc['confirmation']:
        source = (path.parent/group['sweep']).read_bytes()
        require(hashlib.sha256(source).hexdigest() == group['sweep_sha256'], 'Different sweep')
        sweep = json.loads(source)
        original = json.loads((HERE/sweep['original']).read_bytes())
        programs = sweep['programs']
        winners = [min((k for k in pool if k.startswith('c-')), key=lambda k:programs[k]['median_ns'])
                   for pool in (programs,original['programs'])]
        names = list(dict.fromkeys(['jal-map','jal-per-file-map',*winners]))
        require(group['programs'] == names, 'Wrong C finalists')
        orders = [tuple(s['program'] for s in row) for row in group['rounds']]
        expected = list(itertools.permutations(names))
        require(len(orders) == 48 and collections.Counter(orders) ==
                collections.Counter(expected*(48//len(expected))), 'Unbalanced sequence')
        require([[s['program'] for s in row] for row in group['warmups']] ==
                [names,names[::-1]], 'Incorrect warmups')
        require(all(s['ns'] > 0 and s['peak_rss_bytes'] > 0 for row in
                    group['warmups']+group['rounds'] for s in row), 'Invalid confirmation sample')
        rows = [{s['program']:s['ns']/1e6 for s in row} for row in group['rounds']]
        print(f"{group['sweep']}   balanced confirmation")
        for name in names:
            values = [r[name] for r in rows]
            wins = sum(r['jal-map'] < r[name] for r in rows)
            ratio = statistics.median(r['jal-map']/r[name] for r in rows)
            comparison = '' if name=='jal-map' else f'   paired Jalium ratio {ratio:.4f}, wins {wins}/48'
            print(f"{name:<24} {statistics.median(values):8.3f} ms{comparison}")


def audit(path):
    doc = json.loads(path.read_text())
    require(not doc.get('reference_only'), f'No trial data in {path}. Supply a recorded run.')
    if 'confirmation' in doc:
        return audit_confirmation(path, doc)
    data = doc['dataset']
    programs = doc['programs']
    for name, expected in doc['sources'].items():
        source = (HERE.parents[1]/name).resolve()
        require(HERE.parent in source.parents and hashlib.sha256(source.read_bytes()).hexdigest() == expected,
                f'Source changed since measurement: {name}')
    size = compressed = count = 0
    for m in data['members']:
        require(0 < m['bytes'] <= 1<<27 and 0 <= m['bits'] <= m['bytes']*8, m['name'])
        stored = min(m['bytes'], 1024 + (m['bits']+7)//8)
        require(m['offset'] == size and m['stored'] == stored, m['name'])
        compressed += stored < m['bytes']
        count += m['bytes']
        size += (stored+4095) & -4096
    require(count == data['payload_bytes'] == GIB and size == data['planned_bytes'], 'Inconsistent plan')
    require(doc['untimed_roundtrip'] == dict(members=len(data['members']), huffman_members=compressed,
            decoded_bytes=count, archive_bytes=size), 'Inconsistent round trip')
    if 'original' in doc:
        require(doc['original'] in ('results.json','platforms.json'), 'Unknown original')
        original = json.loads((HERE/doc['original']).read_text())
        require(data == original['dataset'], 'Different input manifest or reference output')
        for mode in ('read','map'):
            per_file = programs['jal-per-file-'+mode]
            old = original['programs']['jal-'+mode]
            require(per_file['sha256'] == old['sha256'], 'Different per-file machine code')
            for prefix in ('jal-','jal-per-file-','jal-fused-byte-'):
                require(programs[prefix+mode]['source_sha256'] == old['source_sha256'],
                        'Different planner source')
        for name,info in original['programs'].items():
            if name.startswith('c-'):
                require(info['flags'] == programs[name]['flags'], 'Changed C option '+name)
        lengths = [m['bytes'] for m in data['members']]
        expected = {'per-file':[128 for n in lengths if n >= 524288],
                    'fused':[sum((n+(4<<20)-1)//(4<<20) for n in lengths)]}
        require(doc['untimed_dispatch_tasks'] == expected, 'Unexpected dispatch trace')
        print(f"{len(expected['per-file'])} submissions -> 1, {expected['fused'][0]} jobs")
    rng = random.Random(doc['random_seed'])
    for group in ('warmups','rounds'):
        require(doc[group], f'Missing {group}')
        for row in doc[group]:
            require(sorted(r['program'] for r in row) == sorted(programs), 'Missing or repeated trial')
            order = list(programs)
            rng.shuffle(order)
            require([r['program'] for r in row] == order, 'Changed trial order')
            require(all(r['ns'] > 0 and r['peak_rss_bytes'] > 0 for r in row), 'Invalid sample')
    rows = [{trial['program']:trial for trial in row} for row in doc['rounds']]
    times = {name:[row[name]['ns'] for row in rows] for name in programs}
    medians = {k:statistics.median(v) for k,v in times.items()}
    for name, program in programs.items():
        rss = [row[name]['peak_rss_bytes'] for row in rows]
        require(medians[name] == program['median_ns'] and statistics.median(rss) == program['median_rss_bytes']
                and sum(r<GIB for r in rss) == program['rss_below_payload'], name)
    print(f"{path.name}   {len(data['members'])} files   {len(rows)} rounds   {len(programs)} programs")
    print(f"{'program':<24} {'min ms':>9} {'median ms':>10} {'max ms':>9} {'RSS MiB':>10}")
    for name in sorted(medians,key=medians.get):
        values = times[name]
        print(f"{name:<24} {min(values)/1e6:9.3f} {medians[name]/1e6:10.3f} {max(values)/1e6:9.3f}"
              f" {programs[name]['median_rss_bytes']/(1<<20):10.3f}")
    for policy in ('read','map'):
        winner = min((n for n in programs if n.startswith('c-'+policy+'-')), key=medians.get)
        jal = 'jal-'+policy
        wins = sum(a < b for a,b in zip(times[jal],times[winner]))
        print(f'{jal} / {winner} = {medians[jal]/medians[winner]:.4f} elapsed, Jalium faster in {wins}/{len(rows)}')
    print(f"control / mapped Jalium = {medians['jal-control']/medians['jal-map']:.3f} elapsed")
    if 'original' in doc:
        jal = 'jal-map'
        legacy = min((k for k in original['programs'] if k.startswith('c-')), key=medians.get)
        best = min((k for k in programs if k.startswith('c-')), key=medians.get)
        for name in ('jal-per-file-map','jal-fused-byte-map',legacy,best):
            wins = sum(a < b for a,b in zip(times[jal],times[name]))
            print(f"{name} / {jal} = {medians[name]/medians[jal]:.4f} elapsed, "
                  f"Jalium faster in {wins}/{len(rows)}")


def prepare_references():
    """Supply input metadata at the paths expected by the original, digest-pinned harness."""
    references = HERE/'references'
    files = {}
    stages = json.loads((references/'stages.json').read_bytes())
    for name, original in (('tools', 'results'), ('sdk', 'platforms')):
        info = json.loads((references/(name+'.json')).read_bytes())
        prior = info.pop('original_programs')
        fused = info.pop('fusion_programs')
        data = info['dataset']
        require(sum(m['bytes'] for m in data['members']) == data['payload_bytes'] == GIB, name)
        stage = stages['datasets'][name]
        require(data['data_sha256'] == stage['payload_sha256'] and
                data['output_sha256'] == stage['output_sha256'] and
                len(data['members']) == stage['members'], 'Stage reference mismatch for '+name)
        files[HERE/(original+'.json')] = dict(info, programs=prior)
        files[HERE/('fusion-'+name+'.json')] = dict(info, programs=fused, original=original+'.json')
    files[HERE/'stages/measurements.json'] = stages
    for path, record in files.items():
        if path.exists():
            # The user may already have the full measurements. Never replace them.
            print('Kept', path)
            continue
        with path.open('x', encoding='utf-8') as stream:
            json.dump(dict(record, reference_only=True), stream, ensure_ascii=False, sort_keys=True)
        print('Prepared reference only', path)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--prepare', action='store_true',
                        help='Prepare local input manifests for new runs without overwriting existing records')
    parser.add_argument('files', type=Path, nargs='*')
    args = parser.parse_args()
    if args.prepare:
        if args.files:
            parser.error('--prepare cannot be combined with recorded runs')
        prepare_references()
    else:
        files = args.files or sorted(HERE.glob('*.json'))
        if not files:
            parser.error('Supply local measurement files to audit. Use --prepare to set up a new run.')
        for result in files:
            try:
                audit(result)
            except (OSError, ValueError) as error:
                parser.error(str(error))
