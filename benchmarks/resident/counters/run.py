#!/usr/bin/env python3
"""Time two verified 1 GiB plans. Profile the finalists in independent processes."""
import argparse
import datetime
import gzip
import json
import os
import platform
import random
import sys
from pathlib import Path

sys.dont_write_bytecode = True
import apple
import bench
import phases
from bench import BASE, HERE, NEW, PRIOR, PROJECT, SEED, STAGES, TAGS, TUNED, run, sha


def write_json(file, data):
    content = (json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n').encode()
    if file.suffix == '.gz':
        content = gzip.compress(content, compresslevel=6, mtime=0)
    tmp = file.with_name(file.name + '.partial')
    tmp.write_bytes(content)
    tmp.replace(file)


def read_json(file):
    content = file.read_bytes()
    return json.loads(gzip.decompress(content) if file.suffix == '.gz' else content)


def now():
    return datetime.datetime.now().astimezone().isoformat()


def sources():
    files = [HERE / k for k in ('plan.jal', 'plan.c', 'roundtrip.c', 'kernels.h', 'corpus.py',
                                 'measure.py', 'fusion.py', 'confirm.py', 'fusion-tools.json',
                                 'fusion-sdk.json', '../community/meter.c')]
    files += [STAGES / k for k in ('measurements.json', 'build.py', 'loads.py', 'panels.h')]
    files += [BASE / k for k in ('bench.py', 'variants.py', 'delta.h', 'schedule.h', 'finish.h', 'fixed.c',
                                  'apple.py', 'phases.py', 'launch.c', 'run.py')]
    return {str(f.resolve().relative_to(PROJECT)): sha(f) for f in files}


def environment(cc):
    def text(*args):
        return run(*args).decode().strip()

    def hw(name):
        return text('sysctl', '-n', name)

    return dict(system=platform.platform(), os=text('sw_vers').splitlines(),
                cpu=hw('machdep.cpu.brand_string'), cores=os.cpu_count(), page=os.sysconf('SC_PAGE_SIZE'),
                levels=[dict(name=hw(f'hw.perflevel{i}.name'), cores=int(hw(f'hw.perflevel{i}.physicalcpu')),
                             l1d=int(hw(f'hw.perflevel{i}.l1dcachesize')))
                        for i in range(int(hw('hw.nperflevels')))],
                memory_bytes=int(hw('hw.memsize')), clang=text(cc, '--version').splitlines(),
                python=sys.version, instruments=text('xcrun', 'xctrace', 'version'))


def prepare(work, compiler, cc):
    env = environment(cc)
    programs, src = bench.build(work, compiler, cc)
    diag = phases.prepare(work, compiler, src)
    diag.update({k: sha(work / k) for k in ('observe', 'roundtrip', 'fixed', 'launch')})
    doc = dict(start=now(), environment=env, sources=sources(), programs=programs, diagnostics=diag,
               compiler_source_sha256=bench.digest(src.encode()), compiler_sha256=sha(compiler),
               seed=SEED, warmups=bench.WARMUPS, screen=bench.SCREEN, blocks=bench.BLOCKS,
               counter_warmups=phases.WARM, counter_samples=phases.SAMPLES,
               method='Warm file cache. New process via posix_spawn through wait4. '
                      'Includes input, full plan output and exit. Every output verified. '
                      'No tracing, prefix caching or pre-touch in timed programs.',
               datasets={})
    (work / 'compiler.jal').write_text(src)
    (work / 'compiler').write_bytes(compiler.read_bytes())
    (work / 'compiler').chmod(0o700)
    return doc


def roundtrip(work, data, answer, tag):
    path = work / (tag + '.plan')
    with data.open('rb') as stream:
        path.write_bytes(run(work / NEW, stdin=stream))
    if path.read_bytes() != answer:
        raise ValueError('Replay differed')
    with data.open('rb') as stream:
        raw = run(work / 'roundtrip', path, stdin=stream)
    return dict(zip(('members', 'huffman_members', 'decoded_bytes', 'archive_bytes'), map(int, raw.split())))


def fastest(entry):
    medians = bench.medians(entry['confirmation'])
    return min((k for k in medians if k.startswith('c-')), key=lambda k: (medians[k], k))


def profile_order(tag, entry):
    order = []
    for i in range(apple.REPEATS):
        group = [(k, kind, i) for k in (PRIOR, TUNED, NEW, fastest(entry))
                 for kind in list(apple.EVENTS) + (['pc'] if k.startswith('jal-') else [])]
        random.Random(SEED + 100*i + TAGS.index(tag)).shuffle(group)
        order.extend(group)
    return order


def profiles(work, inputs, doc):
    # Keep traces and export XML private. Publish only filtered, relative
    # samples, event names and hashes of the target executable and output.
    configs = apple.configurations()
    meta = dict(start=now(), repetitions=apple.REPEATS, configs=configs, datasets={})
    for tag in TAGS:
        entry = doc['datasets'][tag]
        data, answer, _ = bench.capture(tag, work, inputs)
        recs = []
        for k, kind, i in profile_order(tag, entry):
            stem = f'trace-{tag}-{k}-{kind}-{i}'
            path = work / (stem + '.json.gz')
            if not path.exists():
                print(now(), stem, flush=True)
                rec = apple.capture(work, data, answer, work / k, kind, stem, configs[kind])
                rec['repetition'] = i
                write_json(path, rec)
            rec = read_json(path)
            if (rec['program'], rec['kind'], rec['sha256'], rec['output_sha256'], rec['repetition']) != (
                    k, kind, doc['programs'][k]['sha256'], bench.digest(answer), i):
                raise ValueError(f'Trace mismatch {stem}')
            apple.summarize(rec)
            recs.append(rec)
        meta['datasets'][tag] = recs
    meta['finish'] = now()
    return meta


def verify_files(work, doc):
    if doc['sources'] != sources():
        raise ValueError('Sources changed during run')
    files = {k: p['sha256'] for k, p in doc['programs'].items()}
    files.update(doc['diagnostics'])
    files.update({'compiler': doc['compiler_sha256'], 'compiler.jal': doc['compiler_source_sha256']})
    for name, digest in files.items():
        if sha(work / name) != digest:
            raise ValueError(f'Artifact changed {name}')


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--work', required=True, type=Path, help='New private directory for images and traces')
    ap.add_argument('--inputs', type=Path, help='Optional directory of archived .bin/.ref pairs')
    ap.add_argument('--compiler', type=Path, default=PROJECT / 'bin/jalc')
    ap.add_argument('--cc', default='clang')
    ap.add_argument('--resume', action='store_true', help='Continue a completed measurement or profile stage')
    ap.add_argument('--build-only', action='store_true', help='Prepare and verify images, then use --resume')
    ap.add_argument('--timing-only', action='store_true', help='Stop before the separate Instruments runs')
    args = ap.parse_args()
    work = args.work.resolve()
    inputs = args.inputs.resolve() if args.inputs else None
    results = work / 'measurements.json.gz'
    if args.resume:
        doc = read_json(results)
        verify_files(work, doc)
        if doc['environment'] != environment(args.cc):
            raise ValueError('Machine or toolchain changed')
    else:
        work.mkdir(mode=0o700, parents=True)
        doc = prepare(work, args.compiler.resolve(), args.cc)
        write_json(results, doc)
    if args.build_only:
        verify_files(work, doc)
        print(len(doc['programs']), 'programs ready', doc['compiler_sha256'])
        return
    for tag in TAGS:
        if tag in doc['datasets']:
            continue
        data, answer, old = bench.capture(tag, work, inputs)
        print(now(), tag, old['dataset']['data_sha256'], len(doc['programs']), flush=True)
        entry = bench.measure(work, doc['programs'], data, answer, tag)
        entry.update(dataset=old['dataset'], fastest_c=fastest(entry), measured=now())
        entry['diagnostic'] = phases.observe(work, data, answer, entry['dataset'], entry['finalists'])
        stats = roundtrip(work, data, answer, tag)
        if stats != old['untimed_roundtrip']:
            raise ValueError('Roundtrip changed')
        entry['untimed_roundtrip'] = stats
        bench.confirm.verify_input(data, answer, old['dataset'])
        doc['datasets'][tag] = entry
        verify_files(work, doc)
        doc['finish'] = now()
        write_json(results, doc)
        print(now(), tag, 'checked', stats, flush=True)
    if not args.timing_only:
        raw = profiles(work, inputs or work, doc)
        verify_files(work, doc)
        write_json(work / 'profiles.json.gz', raw)
        print(raw['finish'], 'complete', flush=True)


if __name__ == '__main__':
    main()
