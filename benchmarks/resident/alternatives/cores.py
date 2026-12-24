#!/usr/bin/env python3
"""Split the measured EL0 events by the logical CPU IDs from the device tree."""
from collections import defaultdict
from pathlib import Path
import argparse
import plistlib
import shlex
import statistics as st
import subprocess
import sys

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'counters'))
import apple
import bench
import run
from method import TAGS, require

STAGES = ('results', 'addresses', 'fold', 'reduction')


def capture():
    # Keep only the core number, cluster tag and logical cluster number.
    # Do not save the full device tree, serial numbers or hardware IDs.
    tree = plistlib.loads(subprocess.check_output(
        ['ioreg', '-alp', 'IODeviceTree', '-r', '-n', 'cpus']))
    cpus = []
    for node in tree[0]['IORegistryEntryChildren']:
        kind = node['cluster-type'].rstrip(b'\0').decode('ascii')
        cpus.append([node['logical-cpu-id'], kind, node['logical-cluster-id']])
    return dict(architecture=run.environment('clang'), cpus=sorted(cpus))


def summarize(rec, classes):
    names = shlex.split(rec['attributes']['pmc-events'])
    require(names[:2] == apple.FIXED and len(set(names)) == len(names) == 8, 'Event schema')
    groups = defaultdict(list)
    total = 0
    for row in rec['samples']:
        require(len(row) == 2+len(names) and row[1] in classes, 'Unclassified core')
        groups[classes[row[1]]].append(row[2:])
        total += row[2]
    result = {}
    for kind, rows in groups.items():
        events = dict(zip(names, map(sum, zip(*rows))))
        ins, cyc = (events[k] for k in apple.FIXED)
        require(ins > 0 and cyc > 0, 'Insufficient samples')
        # All rates use denominators from the same trace and same core class.
        values = dict(ipc=ins/cyc, share=ins/total)
        divisor = cyc if rec['kind'] == 'stalls' else ins
        for event in names[2:]:
            values[event] = events[event]/divisor
        result[kind] = values
    require(set(classes.values()) == set(result), 'Missing cluster type')
    return result


def combine(records, classes):
    grouped = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))
    for rec in records:
        for core, metrics in summarize(rec, classes).items():
            for key,v in metrics.items():
                grouped[rec['program']][core][key].append(v)
    result = {}
    for name, types in grouped.items():
        result[name] = {}
        for kind, metrics in types.items():
            result[name][kind] = {k: st.median(values) for k,values in metrics.items()}
    return result


def validate(topology, lab, stages=STAGES):
    classes = {cpu: kind for cpu,kind,_ in topology['cpus']}
    require(len(classes) == len(topology['cpus']) == topology['architecture']['cores']
            and sorted(classes) == list(range(len(classes))), 'Logical CPUs')
    report = {}
    for name in stages:
        src = HERE/(name+'.json.gz')
        doc = run.read_json(src)
        require(doc['environment'] == topology['architecture'], 'Different host')
        pmu = doc['profiles']
        if lab:
            for k,h in pmu['builds'].items():
                require(bench.sha(lab/k)==h, k)
        group = report[name] = dict(sha256=bench.sha(src), datasets={})
        for tag in TAGS:
            # Each source has a separate verifier that reconstructs trial
            # ordering, fixed-counter quality controls and retry selection.
            runs = pmu['datasets'][tag]
            require(len(runs)==len(pmu['builds'])*len(pmu['groups'])*pmu['reps'], 'Recording count')
            cases = group['datasets'][tag] = {}
            for mode, idx in [('first',0), ('selected',-1)]:
                records = [entry[idx] for entry in runs.values()]
                require(len({(r['program'],r['kind'],r['repetition']) for r in records}) == len(records),
                        'Duplicate measurement')
                cases[mode] = combine(records,classes)
                require(set(cases[mode]) == set(pmu['builds']), 'Measured programs')
            print('OK', name, tag, len(runs), 'recordings split by core type')
    return report


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--record', action='store_true', help='Query core topology only')
    parser.add_argument('--source', type=Path, default=HERE/'topology.json')
    parser.add_argument('--json', type=Path)
    parser.add_argument('--lab', type=Path)
    args = parser.parse_args()
    if args.record:
        require(not args.source.exists(), 'Choose a new topology file')
        run.write_json(args.source, capture())
    data = validate(run.read_json(args.source), args.lab)
    if args.json:
        run.write_json(args.json, data)
