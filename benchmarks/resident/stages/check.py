#!/usr/bin/env python3
"""Offline validation and summary. Does not require the original Xcode data."""
import argparse
import collections
import hashlib
import itertools
import json
import random
import statistics
import struct
import sys
from pathlib import Path

sys.dont_write_bytecode = True
from build import STAGES, HERE, PROJECT, PANEL_FLAGS, FLAGS, checksum_jal, sha
from run import WARMUPS, REPEATS, SEED, CORPORA, digest


def require(test,message):
    if not test:
        raise ValueError(message)


def verify_programs(doc,original,artifacts):
    programs=doc['programs']
    old=original['programs']
    c={name:info['flags'] for name,info in old.items() if name.startswith('c-')}
    c.update({k:FLAGS+v for k,v in PANEL_FLAGS.items()})
    c.update({'sum-'+k:v for k,v in c.items() if '-DIO=2' in v})
    expected=set(c)|{'jal-old','jal-new','sum-old','sum-new','sum-two-scans'}
    require(set(programs)==expected,'Unexpected strategies')
    for name,flags in c.items():
        require(programs[name]['flags']==flags,'Changed flags for '+name)
        if name in old:
            require(programs[name]['sha256']==old[name]['sha256'],'Changed C control '+name)
    require(programs['jal-old']['sha256']==old['jal-map']['sha256'],'Previous Jalium image changed')
    source=(HERE/'plan.jal').read_text()
    for k in expected-set(c):
        text=source if k.startswith('jal-') else checksum_jal(source)
        require(programs[k]['source_sha256']==digest(text.encode()),'Changed planner '+k)
        if k.endswith('-new'):
            require(programs[k]['compiler_sha256']==doc['compiler_sha256'],'Wrong compiler')
    if artifacts:
        for name,info in programs.items():
            require(sha(artifacts/name)==info['sha256'],'Changed file '+name)
            if 'unit' in info:
                unit=info['unit']
                require(Path(unit).name==unit,'Unexpected translation unit')
                path=(HERE if unit=='plan.c' else artifacts)/unit
                require(sha(path)==info['unit_sha256'],'Changed source '+unit)


def records(entry,key,names,orders):
    rows=entry[key]
    require(len(rows)==len(orders),'Wrong trial count')
    for samples,order in zip(rows,orders):
        require([s['program'] for s in samples]==list(order),'Missing, duplicated or reordered trial')
        require(all(isinstance(s[x],int) and s[x]>0 for s in samples for x in ('ns','peak_rss_bytes')),
                'Invalid elapsed time or RSS')
    return {name:[s['ns'] for row in rows for s in row if s['program']==name] for name in names}


def validate_phase(phase,entry,names):
    rng=random.Random(SEED)
    orders=[]
    for _ in range(WARMUPS+REPEATS):
        row=sorted(names)
        rng.shuffle(row)
        orders.append(row)
    records(entry,'warmups',names,orders[:WARMUPS])
    sweep=records(entry,'rounds',names,orders[WARMUPS:])
    times={k:statistics.median(v) for k,v in sweep.items()}
    def first(prefix,exclude=None):
        return min((k for k in names if k.startswith(prefix) and not (exclude and k.startswith(exclude))),
                   key=lambda k:(times[k],k))
    if phase=='archive':
        selected=['jal-new','jal-old',first('c-','c-panel'),first('c-panel')]
    else:
        selected=['sum-new','sum-old','sum-two-scans',first('sum-c-')]
    require(selected==entry['finalists'],'Wrong finalists')
    records(entry,'confirmation_warmups',selected,[selected,selected[::-1]])
    orders=list(itertools.permutations(selected))
    all_orders=[]
    for _ in range(2):
        rng.shuffle(orders)
        all_orders.extend(orders)
    fixed=records(entry,'confirmation',selected,all_orders)
    print(phase, len(names),'programs, 11 randomized and 48 balanced rounds')
    winner=min((k for k in selected if '-c-' in k or k.startswith('c-')),key=lambda k:(times[k],k))
    for k,values in fixed.items():
        values=[v/1e6 for v in values]
        print(f'{k:26} sweep {times[k]/1e6:9.4f}  fixed {statistics.median(values):9.4f} ms'
              f'  [{min(values):.3f}, {max(values):.3f}]')
    ours=selected[0]
    for k in selected[1:]:
        ratio=statistics.median(fixed[ours])/statistics.median(fixed[k])
        paired=[a/b for a,b in zip(fixed[ours],fixed[k])]
        print(f'  {ours} vs {k}{" (sweep winner)" if k==winner else ""}:'
              f' elapsed {(ratio-1)*100:+.2f}%, paired median {statistics.median(paired):.4f},'
              f' wins {sum(r<1 for r in paired)}/48')
    return (WARMUPS+REPEATS)*len(names)+50*len(selected)


def validate(doc,artifacts=None):
    require(doc['seed']==SEED and tuple(doc['datasets'])==CORPORA,'Unexpected inputs')
    for name,h in doc['sources'].items():
        path=(PROJECT/name).resolve()
        require(HERE.parent in path.parents and sha(path)==h,'Different harness or history '+name)
    samples=0
    for tag,data in doc['datasets'].items():
        prior=json.loads((HERE/f'fusion-{tag}.json').read_bytes())
        verify_programs(doc,prior,artifacts)
        dataset=prior['dataset']
        sizes=[m['bytes'] for m in dataset['members']]
        require(sum(sizes)==1<<30 and len(sizes)==data['members'],'Invalid input size')
        require(data['payload_sha256']==dataset['data_sha256'] and
                data['output_sha256']==dataset['output_sha256'],'Wrong input or plan')
        require(data['untimed_roundtrip']==prior['untimed_roundtrip'],'Round trip changed')
        if artifacts:
            ref=(artifacts/(tag+'.ref')).read_bytes()
            extended=bytearray()
            for row in struct.iter_unpack('<260I',ref):
                total=sum(i*v for i,v in enumerate(row[4:])) & 0xffffffff
                extended.extend(struct.pack('<261I',*row,total))
            require(digest(ref)==data['output_sha256'] and digest(extended)==data['checksum_output_sha256']
                    and (artifacts/(tag+'.sum')).read_bytes()==extended,'Wrong checksum output')
        jobs=[min(4<<20,n-i) for n in sizes for i in range(0,n,4<<20)]
        counters=data['untimed_loads']
        require(collections.Counter(counters['new'])==collections.Counter(jobs),'Duplicate input load')
        require(len(counters['old'])==len(jobs) and all(0<v<=8<<20 for v in counters['old'])
                and sum(counters['old'])>sum(jobs),'Invalid previous load trace')
        print(tag,len(jobs),'jobs, loaded bytes',sum(counters['old']),'->',sum(counters['new']))
        for phase in ('archive','checksum'):
            names=[k for k in doc['programs'] if k.startswith('sum-')==(phase=='checksum')]
            samples+=validate_phase(phase,data[phase],names)
    print(samples,'verified process samples, including warmups')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('result',type=Path,nargs='?',default=STAGES/'measurements.json')
    parser.add_argument('--artifacts',type=Path)
    args=parser.parse_args()
    if not args.result.is_file():
        parser.error('Pass a local result JSON from stages/run.py.')
    result = json.loads(args.result.read_bytes())
    if result.get('reference_only'):
        parser.error('The input manifest contains no measurements. Pass a result from stages/run.py.')
    validate(result,args.artifacts)
