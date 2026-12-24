#!/usr/bin/env python3
"""Hold every instruction constant and vary only the addresses used for zero pairs."""
import argparse
import random
import statistics
import struct
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'counters'))
import bench
import method
import run
import verify
from method import require, TAGS, CURRENT, FIRST, OTHER

STRIPES = [0, 1, 2, 4, 8]
PROBES = ['stripe'+str(n) for n in STRIPES]
ROSTER = PROBES + [CURRENT, FIRST, OTHER]
COUNTERS = [PROBES[0], PROBES[1], PROBES[-1]]
GROUPS = ('pressure', 'stalls')
SEED = 819230


def keys(count):
    return bytes(v for i in range(8) for v in [224+i % count if count else 0]*2)


def modified(source, count):
    # Sum actual per-lane substitutions, then restore each diagonal cell
    # separately. This remains exact for repeated aliases, including (0,0).
    # These instructions execute once per job after the final input load.
    start = source.index('armHistogramUnbias() = {')
    end = source.index('\n}', start)
    code = """armHistogramUnbias() = {
    do word32(0x5280_0003);
    each i < 8 {
        do word32(0x0e04_3e01+(i&3)*524288+i/4*32);
        do word32(0x0e02_3ce2+i*262144);
        do word32(0x1200_1c42); do word32(0xb862_7880);
        do word32(0x4b01_0400); do word32(0xb822_7880);
        do word32(0x0b01_0463);
    }
    do word32(0xb940_0080); do word32(0x0b03_0000); word32(0xb900_0080);"""
    data = ' '.join(f'do word32(0x{x:08x});' for x in struct.unpack('<4I', keys(count)))
    return bench.once(source[:start]+code+source[end:],
                      'do word32(0xe1e1_e0e0); do word32(0xe3e3_e2e2);\n'
                      '    do word32(0xe5e5_e4e4); do word32(0xe7e7_e6e6);', data)


def unsigned(image):
    # The linker derives the UUID and ad hoc code signature from the image.
    # Normalize only this metadata. Keep the header and every instruction.
    uuid = None
    require(image[:4] == b'\xcf\xfa\xed\xfe', 'Mach-O header')
    pos = 32
    for _ in range(struct.unpack_from('<I', image, 16)[0]):
        cmd, size = struct.unpack_from('<II', image, pos)
        if cmd == 0x1b:
            require(size == 24 and uuid is None, 'UUID')
            uuid = pos+8
        if cmd == 0x1d:
            off, length = struct.unpack_from('<II', image, pos+8)
            require(off > pos and off+length == len(image), 'Signature size')
            require(uuid is not None, 'Missing UUID')
            return image[:uuid]+bytes(16)+image[uuid+16:off]
        pos += size
    raise ValueError('Missing code signature')


def verify_images(folder):
    ref = unsigned((folder/PROBES[-1]).read_bytes())
    require(ref.count(keys(8)) == 1, 'Ambiguous data')
    pos = ref.index(keys(8))
    for k, n in zip(PROBES, STRIPES):
        image = unsigned((folder/k).read_bytes())
        require(image == ref[:pos]+keys(n)+ref[pos+16:], 'Changed code ' + k)
    return dict(offset=pos, length=len(ref), reference=bench.digest(ref))


def build(folder, work):
    folder.mkdir(parents=True, exist_ok=True)
    primary = run.read_json(work/'measurements.json.gz')
    compiler = bench.PROJECT/'bin/jalc'
    source = ''.join(p.read_text() for p in sorted((bench.PROJECT/'compiler/self').glob('*.jal')))
    require(bench.sha(compiler) == primary['compiler_sha256'] and
            bench.digest(source.encode()) == primary['compiler_source_sha256'], 'Compiler source')
    app = (HERE.parent/'plan.jal').read_bytes()
    for k, n in zip(PROBES, STRIPES):
        tool = folder/(k+'-compiler')
        bench.jal(compiler, modified(source, n).encode(), tool)
        bench.jal(tool, app, folder/k)
    print('OK constant code', verify_images(folder), flush=True)


def record(lab, path):
    sys.path.insert(0, str(lab))
    import study
    require(study.t == lab, 'Experiment directory')
    baseline = study.official
    for k in ('fixed', 'observe', 'launch'):
        require(bench.sha(study.w/k) == baseline['diagnostics'][k], k)
    if not (lab/'routing.json.gz').exists():
        study.newtime(ROSTER, 'routing', SEED)
    if not (lab/'routing-fixed.json.gz').exists():
        study.fixed(ROSTER, 'routing-fixed')
    study.profile(COUNTERS, 'routing', groups=GROUPS)
    data = dict(inputs={k: {f: d['dataset'][f] for f in ('data_sha256', 'output_sha256')}
                        for k, d in baseline['datasets'].items()},
                compiler=baseline['compiler_sha256'], environment=baseline['environment'],
                programs=dict(hashes=study.sources(ROSTER)), comparison=verify_images(lab),
                confirmation=study.readfile('routing'), fixed=study.readfile('routing-fixed'),
                profiles=study.readfile('routing-profiles'), reference_sha256=bench.sha(lab/'routing-fixed.json.gz'))
    data['profiles']['configs'] = {g: study.original['configs'][g] for g in GROUPS}
    run.write_json(path, data)


def validate(doc, lab=None):
    source = HERE.parent/'counters/measurements.json.gz'
    if not source.is_file():
        source = HERE.parents[2]/'lab/final3/measurements.json.gz'
    baseline = run.read_json(source)
    require(doc['environment'] == baseline['environment'] and
            doc['compiler'] == baseline['compiler_sha256'], 'Reference environment')
    trials = doc['confirmation']
    hashes = doc['programs']['hashes']
    require(set(hashes) == set(ROSTER) and trials['names'] == ROSTER and
            hashes == trials['builds'] and trials['seed'] == SEED and trials['warmup'] == 2 and
            trials['blocks'] == bench.BLOCKS, 'Timing programs')
    for k in [CURRENT, FIRST, OTHER]:
        key = 'jal-new' if k == CURRENT else k.split('/')[-1]
        require(hashes[k] == baseline['programs'][key]['sha256'], k)
    if lab:
        require(verify_images(lab) == doc['comparison'], 'Addresses')
        for k, sha in hashes.items():
            require(bench.sha(lab/k) == sha, 'Timing image ' + k)
        require(bench.sha(lab/'routing-fixed.json.gz') == doc['reference_sha256']
                and run.read_json(lab/'routing-fixed.json.gz') == doc['fixed'], 'Fixed reference')
    results = {}
    require(list(trials['datasets']) == list(TAGS), 'Trial order')
    for j, tag in enumerate(TAGS):
        expected = baseline['datasets'][tag]['dataset']
        entry = trials['datasets'][tag]
        for k in ('data_sha256', 'output_sha256'):
            require(doc['inputs'][tag][k] == expected[k], k)
        require(entry['output_sha256'] == expected['output_sha256'], tag)
        orders = list(bench.balanced(ROSTER, random.Random(SEED+j)))
        require(len(orders) == len(entry['rows']) == len(entry['load']), 'Rounds')
        for order, row in zip(orders, entry['rows']):
            require([s['program'] for s in row] == order, 'Order')
            for s in row:
                method.validate_sample(s)
        timed = entry['rows'][2:]
        metrics = method.stats(s for row in timed for s in row)
        pairs = [{s['program']: s['ns'] for s in row} for row in timed]
        ratio = {k: statistics.median(p[k]/p[PROBES[-1]] for p in pairs) for k in PROBES}
        results[tag] = dict(metrics=metrics, paired_to_eight=ratio)
        print('OK', tag, len(timed), 'rounds', {k:v['ms'] for k, v in metrics.items()})
    results.update(verify.check_fixed(doc, [('fixed', 'confirmation')]))
    results['profiles'] = verify.check_profiles(doc, COUNTERS, GROUPS)
    return results


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--lab', type=Path)
    p.add_argument('--build', type=Path, help='Recompile probes into this new directory')
    p.add_argument('--record', action='store_true', help='Capture in a fresh lab with verified inputs')
    p.add_argument('--source', type=Path, default=HERE/'addresses.json.gz')
    p.add_argument('--json', type=Path)
    a = p.parse_args()
    lab = a.lab.resolve() if a.lab else None
    if a.build:
        require(lab and not a.build.exists(), 'Specify --lab and a new build directory')
        build(a.build, lab/'final3')
        for k in PROBES:
            require(bench.sha(a.build/k) == bench.sha(lab/k), k)
    if a.record:
        require(lab and not a.source.exists(), 'Specify --lab and a new results file')
        record(lab, a.source)
    report = validate(run.read_json(a.source), lab)
    if a.json:
        run.write_json(a.json, report)


if __name__ == '__main__':
    main()
