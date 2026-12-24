#!/usr/bin/env python3
"""Retest both original inputs, with the per-file binaries and stronger C kernels."""
import argparse
import datetime
import hashlib
import json
import os
import platform
import random
import statistics
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
import corpus
import measure
from measure import FLAGS, HERE, PROJECT, SEED, jal, run, sha

# A test-only Darwin write(2, &task_count, 4) before each BLR X16.
# Preserve the call arguments, import pointer, return address and stack
# alignment. No executable with these instructions enters the timer.
TRACE = b''.join(f'do word32(0x{word}); '.encode() for word in (
    'a9bd07e0 a9010fe2 a9027bf0 d2800040 910003e1 d2800082 d2800090 d4001001 '
    'a9427bf0 a9410fe2 a8c307e0').split())


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise ValueError(f'Expected exactly one occurrence of {old!r}')
    return source.replace(old, new)


def build(work, compiler, cc):
    variants = measure.build(work, compiler, cc)
    source = (HERE/'plan.jal').read_bytes()
    copied = replace_once(source, b'read file into', b'read into')
    release = b''.join(p.read_bytes() for p in sorted((PROJECT/'compiler/self').glob('*.jal')))
    per_file = replace_once(release, b'outer = armHistogramOuter(at,cur,owner);', b'outer = 0;')
    # Same directory, dispatch, 4 MiB jobs, private output and reduction.
    # Every job goes straight to the original four-bank worker.
    bytewise = replace_once(release, b'do armHistogramPairs();', b'')
    for tag, backend in [('per-file', per_file), ('fused-byte', bytewise)]:
        tool = work/(tag+'-compiler')
        jal(compiler, backend, tool)
        for policy, src in [('map',source), ('read',copied)]:
            name = f'jal-{tag}-{policy}'
            jal(tool, src, work/name)
            variants[name] = dict(sha256=sha(work/name), compiler_sha256=sha(tool),
                                  source_sha256=hashlib.sha256(src).hexdigest(), target='Rm')
    for tag, backend in [('per-file',per_file), ('fused',release)]:
        start = backend.index(b'armHistogramParallel(area) = {')
        stop = backend.index(b'armHistogramUpdate(at,cur) = {', start)
        call = b'do word32(0xd63f_0200);'
        if backend[start:stop].count(call) != 2:
            raise ValueError('Expected a per-file and a fused dispatch site')
        traced = backend[:start] + backend[start:stop].replace(call, TRACE+call) + backend[stop:]
        tool = work/(tag+'-trace-compiler')
        jal(compiler, traced, tool)
        jal(tool, source, work/(tag+'-trace'))

    # Reuse the original file reader, job directory, dispatch and Huffman
    # code verbatim. Only the per-job counter changes, even for the runs test.
    src = (HERE/'plan.c').read_text()
    start = src.index('    _Alignas(128) uint32_t banks')
    end = src.index('\n}', start)
    alt = work/'alternative.c'
    alt.write_text('#include "kernels.h"\n'+src[:start]+'    resident_count(data+i,hi-i,job->count);'+src[end:])
    (work/'kernels.h').write_bytes((HERE/'kernels.h').read_bytes())

    def kernel(name, mib, *defines):
        flags = FLAGS + ['-DIO=2', '-DPARALLEL=1', f'-DCHUNK={mib<<20}', *defines]
        run(cc, *flags, alt, '-o', work/name)
        variants[name] = dict(sha256=sha(work/name), flags=flags, translation_unit_sha256=sha(alt))

    for banks in (4,8,16):
        kernel(f'c-map-wide-{banks}', 1, f'-DBANKS={banks}', '-DGROUP=32')
    for bits in (8,16,32):
        for group in (32,64):
            for mib in (1,4):
                kernel(f'c-map-pair{bits}-{group}-{mib}m', mib, f'-DPAIR_BITS={bits}',
                       f'-DGROUP={group}', f'-DSTRIPES={group//2}')
    for bits in (8,16,32):
        kernel(f'c-map-run{bits}-64-4m', 4, f'-DPAIR_BITS={bits}', '-DGROUP=64', '-DSTRIPES=8', '-DRUNS')
    for bits in (8,16):
        for mib in (1,4):
            kernel(f'c-map-neon{bits}-64-{mib}m', mib, f'-DPAIR_BITS={bits}', '-DGROUP=64',
                   '-DSTRIPES=8', '-DRUNS', '-DCLASSIFY')
    return variants, hashlib.sha256(release).hexdigest()


def dispatch_counts(work, data, expected, manifest):
    lengths = [m['bytes'] for m in manifest['members']]
    counts = {}
    for tag, required in [('per-file',[128 for n in lengths if n >= 524288]),
                          ('fused',[sum((n+(4<<20)-1)//(4<<20) for n in lengths)])]:
        with data.open('rb') as stream:
            result = subprocess.run([work/(tag+'-trace')], stdin=stream, capture_output=True,
                                    check=True, timeout=90)
        observed = [n for n, in struct.iter_unpack('<I',result.stderr)]
        if result.stdout != expected or observed != required:
            raise AssertionError((tag, observed, required))
        counts[tag] = observed
    return counts


def measure_one(work, name, previous, variants, compiler_hash, args):
    prior = json.loads((HERE/previous).read_text())
    root = Path(prior['root'])
    data = work/'archive-input'
    expected, manifest = corpus.prepare(root, data)
    if manifest != prior['dataset']:
        raise ValueError(f'{name} differs from the historical manifest')
    for policy in ('map','read'):
        old = prior['programs']['jal-'+policy]
        now = variants['jal-per-file-'+policy]
        if any(old[key] != now[key] for key in ('sha256','source_sha256')):
            raise AssertionError(f'Failed to reproduce the original {policy} binary')
    counts = dispatch_counts(work, data, expected, manifest)
    print(name,manifest['data_sha256'],len(counts['per-file']),'->',len(counts['fused']),flush=True)
    sources = [HERE/p for p in ('plan.jal','plan.c','corpus.py','roundtrip.c','measure.py','fusion.py',
                                 'kernels.h','../community/meter.c',previous)]
    doc = dict(date=datetime.datetime.now().astimezone().isoformat(),
               platform=platform.platform(), os=run('sw_vers').decode().splitlines(),
               cpu=run('sysctl','-n','machdep.cpu.brand_string').decode().strip(),
               cores=os.cpu_count(), memory_bytes=int(run('sysctl','-n','hw.memsize')),
               clang=run(args.cc,'--version').decode().splitlines(), python=sys.version,
               original=previous, root=str(root), dataset=manifest, programs=variants, random_seed=SEED,
               sources={str(p.resolve().relative_to(PROJECT)):sha(p) for p in sources},
               compiler_source_sha256=compiler_hash, untimed_dispatch_tasks=counts,
               method='warm filesystem cache, new process per trial, posix_spawn through wait4, '
                      'including input, plan output and exit, stdout compared byte for byte',
               warmups=[], rounds=[])
    rng = random.Random(SEED)
    for group, n in [('warmups',args.warmups),('rounds',args.rounds)]:
        for i in range(n):
            order = list(variants)
            rng.shuffle(order)
            doc[group].append([measure.trial(work, app, data, expected) for app in order])
            print(name,group,i+1,n,flush=True)
    with data.open('rb') as stream:
        plan = run(work/'jal-map', stdin=stream)
    if plan != expected:
        raise AssertionError('Plan changed on replay')
    (work/'plan').write_bytes(plan)
    with data.open('rb') as stream:
        stats = run(work/'roundtrip', work/'plan', stdin=stream)
    doc['untimed_roundtrip'] = dict(zip(('members','huffman_members','decoded_bytes','archive_bytes'),
                                         map(int,stats.split())))
    if doc['untimed_roundtrip'] != prior['untimed_roundtrip']:
        raise AssertionError('Round trip changed')
    for app, info in variants.items():
        samples = [s for row in doc['rounds'] for s in row if s['program']==app]
        info.update(median_ns=statistics.median(s['ns'] for s in samples),
                    median_rss_bytes=statistics.median(s['peak_rss_bytes'] for s in samples),
                    rss_below_payload=sum(s['peak_rss_bytes'] < corpus.GIB for s in samples))
    with (args.output/(name+'.json')).open('x') as dest:
        json.dump(doc,dest,ensure_ascii=False,indent=2)
        dest.write('\n')


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--compiler', type=Path, default=PROJECT/'bin/jalc')
    ap.add_argument('--cc', default='clang')
    ap.add_argument('--rounds', type=int, default=11)
    ap.add_argument('--warmups', type=int, default=2)
    ap.add_argument('--output', type=Path, required=True)
    args = ap.parse_args()
    if platform.system() != 'Darwin' or platform.machine() != 'arm64':
        ap.error('Requires Darwin arm64')
    if min(args.rounds,args.warmups) < 1:
        ap.error('Need measured and warmup rounds')
    sets = [('fusion-tools','results.json'),('fusion-sdk','platforms.json')]
    args.output.mkdir(exist_ok=True,parents=True)
    if any((args.output/(name+'.json')).exists() for name,_ in sets):
        ap.error('Choose a new output directory to retain previous measurements')
    with tempfile.TemporaryDirectory(prefix='jalium-fusion-') as tmp:
        work = Path(tmp)
        variants, compiler_hash = build(work,args.compiler.resolve(),args.cc)
        run(args.cc,*FLAGS,HERE/'roundtrip.c','-o',work/'roundtrip')
        for name,previous in sets:
            measure_one(work,name,previous,variants,compiler_hash,args)


if __name__ == '__main__':
    main()
