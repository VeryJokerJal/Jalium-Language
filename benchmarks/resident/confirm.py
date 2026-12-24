#!/usr/bin/env python3
"""Freeze the fastest C from the sweep and confirm with balanced execution order."""
import argparse
import datetime
import hashlib
import itertools
import json
import random
import struct
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
import fusion
from measure import HERE, PROJECT, corpus, sha, trial


def verify_input(path, expected, manifest):
    header = bytearray(corpus.HEADER)
    members = manifest['members']
    struct.pack_into('<I',header,0,len(members))
    offset = 0
    with path.open('rb') as stream:
        prefix = stream.read(len(header))
        payload = hashlib.sha256()
        for i, member in enumerate(members,1):
            block = stream.read(member['bytes'])
            if hashlib.sha256(block).hexdigest() != member['sha256']:
                raise ValueError(member['name'])
            payload.update(block)
            offset += len(block)
            struct.pack_into('<I',header,4*i,offset)
        if prefix != header or offset != corpus.GIB or stream.read(1):
            raise ValueError('Unexpected input layout')
    if (payload.hexdigest() != manifest['data_sha256'] or
            hashlib.sha256(expected).hexdigest() != manifest['output_sha256']):
        raise ValueError('Different payload or reference answer')


def confirm(work, sweep, data, expected):
    doc = json.loads(sweep.read_bytes())
    old = json.loads((HERE/doc['original']).read_bytes())
    if old['dataset'] != doc['dataset']:
        raise ValueError('Changed input set')
    verify_input(data,expected,doc['dataset'])
    variant = doc['programs']

    def best(pool):
        return min((k for k in pool if k.startswith('c-')), key=lambda k:variant[k]['median_ns'])

    programs = list(dict.fromkeys(['jal-map','jal-per-file-map',best(variant),best(old['programs'])]))
    for app in programs:
        if sha(work/app) != variant[app]['sha256']:
            raise ValueError(f'Build changed since the sweep: {app}')
    rng = random.Random(93127)
    order = list(itertools.permutations(programs))
    repeats = 48//len(order)
    record = dict(sweep=sweep.name, sweep_sha256=sha(sweep), programs=programs,
                  date=datetime.datetime.now().astimezone().isoformat(), warmups=[], rounds=[])

    def run(row):
        return [trial(work,app,data,expected) for app in row]

    record['warmups'] = [run(programs),run(reversed(programs))]
    for _ in range(repeats):
        rng.shuffle(order)
        record['rounds'].extend(run(row) for row in order)
    print(sweep.name, programs, len(record['rounds']),flush=True)
    return record


def save(dest, records):
    with dest.open('x') as f:
        json.dump(dict(confirmation=records, script_sha256=sha(HERE/'confirm.py')), f, indent=2)
        f.write('\n')


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--sweeps', type=Path, default=HERE)
    ap.add_argument('--output', type=Path, required=True)
    args = ap.parse_args()
    if args.output.exists():
        ap.error('Choose a new path')
    with tempfile.TemporaryDirectory(prefix='jalium-confirm-') as tmp:
        work = Path(tmp)
        fusion.build(work, PROJECT/'bin/jalc', 'clang')
        records = []
        for tag in ('tools','sdk'):
            sweep = args.sweeps/f'fusion-{tag}.json'
            data = work/'archive-input'
            expected, _ = corpus.prepare(Path(json.loads(sweep.read_bytes())['root']), data)
            records.append(confirm(work,sweep,data,expected))
        save(args.output,records)
