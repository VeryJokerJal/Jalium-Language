#!/usr/bin/env python3
"""Measure archive planning and a separate additive-checksum variant."""
import argparse
import datetime
import hashlib
import itertools
import json
import os
import platform
import random
import statistics
import struct
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
from build import HERE, PROJECT, STAGES, make, run, sha
import loads
import measure
import corpus
import confirm

SEED = 671809
REPEATS = 11
WARMUPS = 2
CORPORA = ('tools','sdk')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def inputs(tag,work,existing):
    historical = json.loads((HERE/f'fusion-{tag}.json').read_bytes())
    reference = historical['dataset']
    if existing:
        data = existing/(tag+'.bin')
        expected = (existing/(tag+'.ref')).read_bytes()
    else:
        data = work/'archive-input'
        expected, manifest = corpus.prepare(Path(historical['root']),data)
        if manifest != reference:
            raise ValueError(f'{tag} input files changed')
    confirm.verify_input(data,expected,reference)
    extra = bytearray()
    with data.open('rb') as stream:
        stream.seek(corpus.HEADER)
        for row in struct.iter_unpack('<260I',expected):
            # Independently sum the actual bytes, then validate the identity.
            value = sum(stream.read(row[0])) & 0xffffffff
            if value != sum(i*n for i,n in enumerate(row[4:])) & 0xffffffff:
                raise ValueError('Inconsistent checksum')
            extra.extend(struct.pack('<261I',*row,value))
    return data,expected,bytes(extra),historical


def best(phase,medians):
    keys = sorted(medians,key=lambda k:(medians[k],k))
    if phase=='archive':
        return ['jal-new','jal-old',
                next(k for k in keys if k.startswith('c-') and not k.startswith('c-panel')),
                next(k for k in keys if k.startswith('c-panel'))]
    return ['sum-new','sum-old','sum-two-scans',next(k for k in keys if k.startswith('sum-c-'))]


def schedule(names,rng):
    for _ in range(WARMUPS+REPEATS):
        row = list(names)
        rng.shuffle(row)
        yield row


def balanced(names,rng):
    yield names
    yield names[::-1]
    orders = list(itertools.permutations(names))
    for _ in range(2):
        rng.shuffle(orders)
        yield from orders


def medians(rows):
    return {k:statistics.median(s['ns'] for row in rows for s in row if s['program']==k)
            for k in sorted(s['program'] for s in rows[0])}


def measure_one(work,programs,data,expected,phase):
    names = sorted(k for k in programs if k.startswith('sum-') == (phase=='checksum'))
    rng = random.Random(SEED)
    def timed(row):
        return [measure.trial(work,name,data,expected) for name in row]
    samples = []
    for i,row in enumerate(schedule(names,rng)):
        samples.append(timed(row))
        print(phase,'sweep',i+1,flush=True)
    times = medians(samples[WARMUPS:])
    finalists = best(phase,times)
    for name in finalists:
        if sha(work/name)!=programs[name]['sha256']:
            raise ValueError('Binary changed between sweep and confirmation')
    print(phase,'frozen',[(k,times[k]) for k in finalists],flush=True)
    fixed = [timed(row) for row in balanced(finalists,rng)]
    print(phase,'confirmed',medians(fixed[WARMUPS:]),flush=True)
    return dict(warmups=samples[:WARMUPS],rounds=samples[WARMUPS:],finalists=finalists,
                confirmation_warmups=fixed[:WARMUPS],confirmation=fixed[WARMUPS:])


def run_all(work,compiler,cc,output,existing=None):
    programs,compiler_source=make(work,compiler,cc)
    sources=[STAGES/name for name in ('run.py','build.py','loads.py','panels.h','previous-pairs.jal')]
    sources += [HERE/name for name in ('plan.jal','plan.c','kernels.h','corpus.py','roundtrip.c',
                    'measure.py','fusion.py','confirm.py','fusion-tools.json','fusion-sdk.json',
                    '../community/meter.c')]
    doc=dict(start=datetime.datetime.now().astimezone().isoformat(),system=platform.platform(),
             os=run('sw_vers').decode().splitlines(),cpu=run('sysctl','-n','machdep.cpu.brand_string').decode().strip(),
             cores=os.cpu_count(),memory_bytes=int(run('sysctl','-n','hw.memsize')),
             clang=run(cc,'--version').decode().splitlines(),python=sys.version,seed=SEED,
             method='warm filesystem cache, fresh process, posix_spawn to wait4, complete output compared',
             sources={str(s.resolve().relative_to(PROJECT)):sha(s) for s in sources},programs=programs,
             compiler_source_sha256=compiler_source,compiler_sha256=sha(compiler),datasets={})
    for tag in CORPORA:
        data,ref,extended,historical=inputs(tag,work,existing)
        baseline=historical['programs']
        if programs['jal-old']['sha256'] != baseline['jal-map']['sha256']:
            raise ValueError('Previous planner did not reproduce')
        for name,info in baseline.items():
            if name.startswith('c-') and programs[name]['sha256']!=info['sha256']:
                raise ValueError(f'Historical C image changed: {name}')
        manifest=historical['dataset']
        entry=dict(payload_sha256=manifest['data_sha256'],output_sha256=digest(ref),
                   checksum_output_sha256=digest(extended),members=len(manifest['members']))
        entry['untimed_loads']=loads.observe(work,data,ref,manifest)
        print(tag, 'payload load bytes', {k:sum(v) for k,v in entry['untimed_loads'].items()},flush=True)
        (work/(tag+'.ref')).write_bytes(ref)
        (work/(tag+'.sum')).write_bytes(extended)
        with data.open('rb') as f:
            stats=run(work/'roundtrip',work/(tag+'.ref'),stdin=f)
        entry['untimed_roundtrip']=dict(zip(('members','huffman_members','decoded_bytes','archive_bytes'),
                                            map(int,stats.split())))
        if entry['untimed_roundtrip']!=historical['untimed_roundtrip']:
            raise ValueError('Round trip changed')
        for phase,answer in [('archive',ref),('checksum',extended)]:
            entry[phase]=measure_one(work,programs,data,answer,phase)
        doc['datasets'][tag]=entry
        (work/'partial.json').write_text(json.dumps(doc))
    doc['finish']=datetime.datetime.now().astimezone().isoformat()
    with output.open('x') as stream:
        json.dump(doc,stream,separators=(',',':'))
        stream.write('\n')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--compiler',type=Path,default=PROJECT/'bin/jalc')
    parser.add_argument('--cc',default='clang')
    parser.add_argument('--output',required=True,type=Path)
    parser.add_argument('--artifacts',type=Path,help='retain executables in a new directory')
    parser.add_argument('--inputs',type=Path,help='use existing tools/sdk .bin + .ref after manifest validation')
    args=parser.parse_args()
    if platform.system()!='Darwin' or platform.machine()!='arm64':
        parser.error('Requires macOS ARM64')
    if args.output.exists() or args.artifacts and args.artifacts.exists():
        parser.error('Choose a new output path and artifact directory')
    args.output.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='jalium-stages-') as folder:
        run_all((args.artifacts or Path(folder)).resolve(),args.compiler.resolve(),args.cc,args.output,args.inputs)
