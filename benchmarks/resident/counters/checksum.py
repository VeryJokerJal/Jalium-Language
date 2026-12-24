#!/usr/bin/env python3
"""Additional archive-and-checksum workload on the original confirmation roster."""
import argparse
import importlib.util
import random
import sys
from pathlib import Path

sys.dont_write_bytecode = True
import run
import bench
from bench import GROUPED, HERE, NEW, PRIOR, SEED, STAGES, TAGS, TEAM, TUNED, compile_c, digest, jal, once, sha
from build import checksum_c, checksum_jal

TWO_SCANS = 'jal-two-scans'
JAL = (PRIOR, TEAM, GROUPED, TUNED, TWO_SCANS, NEW)


def order(entry, tag):
    # Keep all eight C finalists. Compare two scans to TUNED so
    # retirement cannot confound the effect of eliminating a scan.
    names = list(JAL) + [k for k in entry['finalists'] if k.startswith('c-')]
    return bench.balanced(names, random.Random(SEED + 1000 + TAGS.index(tag)))


def build(work, doc, cc):
    src = (work / 'compiler.jal').read_text()
    if digest(src.encode()) != doc['compiler_source_sha256']:
        raise ValueError('Compiler drift')
    compiler = work / 'compiler'
    check = checksum_jal((HERE / 'plan.jal').read_text()).encode()
    (work / 'checksum.jal').write_bytes(check)
    no_reuse = once(bench.compilers(src)[TUNED], 'and armHistogramReuse(at,arg)', 'and false')
    jal(compiler, no_reuse.encode(), work / (TWO_SCANS + '-compiler'))
    paths = {k: work / ('sum-' + k) for k in JAL}
    programs = {}
    for k, path in paths.items():
        tool = compiler if k == NEW else work / (k + '-compiler')
        image = jal(tool, check, path)
        if (bytes.fromhex('217965b80618a19b') in image) != (k != TWO_SCANS):
            raise ValueError('Missing or unexpected reuse')
        if (bytes.fromhex('020080d2500980d2011000d4') in image) != (k == NEW):
            raise ValueError('Missing or unexpected retirement')
        programs[k] = dict(sha256=sha(path), compiler_sha256=sha(tool), source_sha256=digest(check))
    for k in sorted({k for d in doc['datasets'].values() for k in d['finalists'] if k.startswith('c-')}):
        rec = doc['programs'][k]
        source = (HERE if rec['unit'] == 'plan.c' else work) / rec['unit']
        if sha(source) != rec['unit_sha256']:
            raise ValueError(k)
        unit = work / ('sum-' + rec['unit'])
        unit.write_text(checksum_c(source.read_text()))
        programs[k] = compile_c(work, cc, 'sum-' + k, unit, rec['flags'])
    return programs


def measure(work, tag, data, answer, entry):
    observations = []
    for row in order(entry, tag):
        result = []
        for name in row:
            record = bench.trial(work, 'sum-' + name, data, answer)
            record['program'] = name
            result.append(record)
        observations.append(result)
    result = dict(output_sha256=digest(answer), confirmation_warmups=observations[:bench.WARMUPS],
                  confirmation=observations[bench.WARMUPS:])
    result['fastest_c'] = run.fastest(result)
    result['finalists'] = [s['program'] for s in observations[0]]
    return result


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--work', type=Path, required=True)
    ap.add_argument('--inputs', type=Path)
    ap.add_argument('--cc', default='clang')
    args = ap.parse_args()
    work = args.work.resolve()
    doc = run.read_json(work / 'measurements.json.gz')
    run.verify_files(work, doc)
    if run.environment(args.cc) != doc['environment']:
        raise ValueError('Environment changed')
    # Reuse the independent scalar byte sum and original input checks.
    spec = importlib.util.spec_from_file_location('old_stages', STAGES / 'run.py')
    stages = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(stages)
    result = dict(start=run.now(), programs=build(work, doc, args.cc), datasets={},
                  checksum_script=sha(Path(__file__)), oracle=sha(STAGES / 'run.py'))
    for tag in TAGS:
        data, _, answer, _ = stages.inputs(tag, work, args.inputs or work)
        (work / (tag + '.sum')).write_bytes(answer)
        result['datasets'][tag] = measure(work, tag, data, answer, doc['datasets'][tag])
        print(tag, bench.medians(result['datasets'][tag]['confirmation']), flush=True)
    result['finish'] = run.now()
    run.write_json(work / 'checksum.json.gz', result)


if __name__ == '__main__':
    main()
