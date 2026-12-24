#!/usr/bin/env python3
"""Check full outputs, time complete processes, and retain every observation."""
import argparse
import datetime
import hashlib
import json
import os
import platform
import random
import statistics
import subprocess
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
import corpus

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[1]
FLAGS = ['-std=c11', '-O3', '-mcpu=native', '-flto', '-DNDEBUG', '-Wall', '-Wextra', '-Werror']
SEED = 174253


def run(*args, **kwargs):
    return subprocess.run(args, capture_output=True, check=True, timeout=120, **kwargs).stdout


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def jal(compiler, src, path):
    image = run(compiler, input=b'Rm' + src)
    if image[:4] != b'\xcf\xfa\xed\xfe':
        raise ValueError(image[:256])
    path.write_bytes(image)
    path.chmod(0o700)
    run('codesign', '--verify', '--strict', path)
    return image


def build(work, compiler, cc):
    meter = work/'meter'
    run(cc, '-O2', HERE.parent/'community/meter.c', '-o', meter)
    source = (HERE/'plan.jal').read_bytes()
    copied = source.replace(b'read file into', b'read into')
    # Same release optimizer, same capacity, just remove the histogram hook.
    # Never edit or replace an installed compiler for the control run.
    hook = b'do armHistogramUpdate(at,arg);'
    compiler_src = b''.join(p.read_bytes() for p in sorted((PROJECT/'compiler/self').glob('*.jal')))
    if compiler_src.count(hook) != 1:
        raise ValueError('Expected one native histogram hook')
    if run(compiler, input=b'Rm'+compiler_src) != compiler.read_bytes():
        raise RuntimeError('Rebuild bin/jalc from this checkout before measuring')
    control = work/'control'
    jal(compiler, compiler_src.replace(hook, b''), control)
    variants = {}
    for name, tool, src in [('jal-control',control,copied), ('jal-read',compiler,copied),
                            ('jal-map',compiler,source)]:
        app = work/name
        image = jal(tool, src, app)
        if (b'_dispatch_apply_f\0' in image) != (tool == compiler):
            raise AssertionError(f'unexpected dispatch lowering for {name}')
        variants[name] = dict(sha256=sha(app), compiler_sha256=sha(tool),
                              source_sha256=hashlib.sha256(src).hexdigest(), target='Rm')
    for policy, io, parallel in [('serial',0,0), ('read',0,1), ('pread',1,1), ('map',2,1)]:
        for banks in (4,8,16):
            for chunk in ([262144,1048576,4194304] if io == 2 else [1048576]):
                name = f'c-{policy}-{banks}-{chunk//1024}k'
                flags = FLAGS + [f'-DBANKS={banks}', f'-DIO={io}', f'-DPARALLEL={parallel}', f'-DCHUNK={chunk}']
                run(cc, *flags, HERE/'plan.c', '-o', work/name)
                variants[name] = dict(sha256=sha(work/name), flags=flags)
    return variants


def trial(work, name, data, expected):
    with data.open('rb') as stream:
        p = subprocess.run([work/'meter', work/name], stdin=stream, capture_output=True, timeout=90, check=True)
    status, elapsed, rss = map(int, p.stderr.split())
    if status or p.stdout != expected:
        raise AssertionError(f'{name} exit={status}, {len(p.stdout)} output bytes, wrong plan')
    # RSS describes observed residency, not the number of bytes read.
    # Retain small samples too, e.g. pages may be reclaimed during the run.
    if rss <= 0:
        raise RuntimeError('No RSS observation')
    return dict(program=name, ns=elapsed, peak_rss_bytes=rss)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--root', type=Path, default=corpus.DEFAULT)
    ap.add_argument('--compiler', type=Path, default=PROJECT/'bin/jalc')
    ap.add_argument('--cc', default='clang')
    ap.add_argument('--rounds', type=int, default=11)
    ap.add_argument('--warmups', type=int, default=2)
    ap.add_argument('--output', type=Path, required=True)
    args = ap.parse_args()
    if platform.system() != 'Darwin' or platform.machine() != 'arm64':
        ap.error('This harness runs the Darwin arm64 backend and Apple libdispatch')
    if args.rounds < 1 or args.warmups < 1:
        ap.error('Provide at least one warmup and one measured round')
    if args.output.exists():
        ap.error('Choose a new output path to keep previous results')
    with tempfile.TemporaryDirectory(prefix='jalium-archive-') as path:
        work = Path(path)
        data = work/'archive-input'
        expected, manifest = corpus.prepare(args.root.resolve(), data)
        print(f"{len(manifest['members'])} files, {manifest['payload_bytes']} payload bytes", flush=True)
        variants = build(work, args.compiler.resolve(), args.cc)
        record = dict(date=datetime.datetime.now().astimezone().isoformat(),
                      platform=platform.platform(), os=run('sw_vers').decode().splitlines(),
                      cpu=run('sysctl','-n','machdep.cpu.brand_string').decode().strip(),
                      cores=os.cpu_count(), memory_bytes=int(run('sysctl','-n','hw.memsize')),
                      clang=run(args.cc,'--version').decode().splitlines(), python=sys.version,
                      root=str(args.root), dataset=manifest, programs=variants, random_seed=SEED,
                      sources={str(p.relative_to(PROJECT)):sha(p) for p in [
                          HERE/'plan.jal',HERE/'plan.c',HERE/'roundtrip.c',HERE/'corpus.py',HERE/'measure.py',
                          HERE.parent/'community/meter.c']},
                      method='warm filesystem cache, new process per trial, posix_spawn through wait4, '
                             'including input, plan output and exit, stdout compared byte for byte',
                      warmups=[], rounds=[])
        rng = random.Random(SEED)
        for group, count in [('warmups',args.warmups), ('rounds',args.rounds)]:
            for i in range(count):
                order = list(variants)
                rng.shuffle(order)
                record[group].append([trial(work, name, data, expected) for name in order])
                print(group,i+1,count,flush=True)
        # Exercise a real downstream consumer with the exact plan emitted
        # by the native executable, independently of the reference heap.
        with data.open('rb') as stream:
            plan = run(work/'jal-map', stdin=stream)
        if plan != expected:
            raise AssertionError('instrument-free result differs')
        (work/'plan').write_bytes(plan)
        run(args.cc, *FLAGS, HERE/'roundtrip.c', '-o', work/'roundtrip')
        with data.open('rb') as stream:
            check = run(work/'roundtrip', work/'plan', stdin=stream)
        members, coded, decoded, stored = map(int, check.split())
        record['untimed_roundtrip'] = dict(members=members, huffman_members=coded,
                                          decoded_bytes=decoded, archive_bytes=stored)
        if (members,decoded,stored) != (len(manifest['members']),corpus.GIB,manifest['planned_bytes']):
            raise AssertionError('roundtrip size mismatch')
        for name, info in variants.items():
            samples = [s for r in record['rounds'] for s in r if s['program']==name]
            info['median_ns'] = statistics.median(s['ns'] for s in samples)
            info['median_rss_bytes'] = statistics.median(s['peak_rss_bytes'] for s in samples)
            info['rss_below_payload'] = sum(s['peak_rss_bytes'] < corpus.GIB for s in samples)
            print(f"{name:24s} {info['median_ns']/1e6:8.3f} ms")
        with args.output.open('x') as out:
            json.dump(record,out,ensure_ascii=False,indent=2)
            out.write('\n')


if __name__ == '__main__':
    main()
