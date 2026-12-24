#!/usr/bin/env python3
"""Validate xctrace event groups against this host's system KPEP event catalog."""
import argparse
import itertools
import plistlib
import sys
from pathlib import Path

sys.dont_write_bytecode = True
import apple
import bench
import run


def catalog():
    # Use unsigned hardware identifiers even where sysctl prints signed ints.
    cpu = [int(bench.run('sysctl', '-n', 'hw.'+name)) & 0xffffffff
           for name in ('cputype', 'cpusubtype', 'cpufamily')]
    path = Path('/usr/share/kpep/cpu_{:x}_{:x}_{:x}.plist'.format(*cpu))
    plist = plistlib.loads(path.read_bytes())
    group = plist['system']['cpu']
    mask = group['config_counters']
    events = group['events']
    definitions = {}
    for key in list(apple.FIXED) + list(itertools.chain.from_iterable(apple.EVENTS.values())):
        item = events[key]
        definitions[key] = {k: item[k] for k in ['number', 'fixed_counter', 'counters_mask'] if k in item}
    return dict(file=path.name, sha256=bench.sha(path), name=plist['name'], version=plist['version'],
                config_counters=mask, definitions=definitions)


def verify(data):
    events = data['definitions']
    if (events['FIXED_INSTRUCTIONS']['fixed_counter'], events['FIXED_CYCLES']['fixed_counter']) != (1, 0):
        raise ValueError('Wrong fixed counters')
    mask = data['config_counters']
    available = [i for i in range(mask.bit_length()) if mask >> i & 1]
    for kind, keys in apple.EVENTS.items():
        if len(set(events[k]['number'] for k in keys)) != len(keys):
            raise ValueError(f'Event aliases in {kind}')
        # Verify feasibility only. The actual counter assignment belongs
        # to Instruments. The recorded event vector is checked separately.
        for assignment in itertools.permutations(available, len(keys)):
            if all(events[k].get('counters_mask', mask) >> slot & 1 for k, slot in zip(keys, assignment)):
                break
        else:
            raise ValueError(f'No simultaneous assignment in {kind}')


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--output', type=Path)
    args = ap.parse_args()
    data = catalog()
    verify(data)
    if args.output:
        run.write_json(args.output, data)
    print('OK', data['file'], data['sha256'], len(data['definitions']), 'events')
