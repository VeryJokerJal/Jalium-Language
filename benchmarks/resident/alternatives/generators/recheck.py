"""Rebuild experimental full archive applications in a temporary directory."""
import argparse
import base64
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

lab = Path(__file__).resolve().parent
project = lab.parent
os.chdir(project)
sys.path.insert(0, str(project / 'benchmarks/resident/counters'))
import bench
sys.path.insert(0, str(project / 'benchmarks/resident/alternatives'))
import addresses
import compact
import fold
import timeline
import feedback
import run
import symmetric
import reduction
import erase
import vm
import pages


def require(cond, what):
    if not cond:
        raise ValueError(what)


def generate(folder, populate=False):
    # Run generators in a scratch directory with no pre-existing candidate
    # binaries. The 4 C controls come from the primary experiment.
    scratch = folder / 'lab'
    scratch.mkdir()
    (scratch / 'final3').mkdir()
    for name in ['previous.jal', 'second.jal', 'dict.h']:
        shutil.copy2(lab / name, scratch / name)
    for pattern in ['*.c', '*.h']:
        for file in (lab / 'final3').glob(pattern):
            shutil.copy2(file, scratch / 'final3' / file.name)
    for file in lab.glob('*.py'):
        shutil.copy2(file, scratch / file.name)
    sys.path.insert(0, str(scratch))
    src = b''.join(p.read_bytes() for p in sorted((project / 'compiler/self').glob('*.jal')))
    require(src == (scratch / 'second.jal').read_bytes(), 'Wrong working source')
    bench.jal(project/'bin/jalc', (scratch/'previous.jal').read_bytes(), scratch/'previous')
    require(bench.sha(scratch/'previous') ==
            run.read_json(lab/'programs.json')['hashes']['previous'], 'Historical compiler')
    import sweep
    import window
    import rearrange
    import lanes
    import keys
    import stores
    import directmatrix
    import bitslice
    import sm
    import gpu
    import ring
    import wave2
    import producer
    import dictprobe
    import colour
    import manualextra
    import ribbons
    import cband
    import govern
    import modal
    require(sweep.t == scratch, 'Generator path')
    sweep.build('second', src.decode())
    require(bench.sha(scratch/'tool') == bench.sha(project/'bin/jalc'), 'Self-host')
    print('OK reference compilers', flush=True)
    yield None, ['second', 'previous']
    for group, factory in [('win', window.prepare), ('rearrange', rearrange.makeall),
                           ('lane', lanes.prepare_lanes), ('key', keys.make_keys),
                           ('store', stores.experiment)]:
        yield group, factory()
    directmatrix.build_matrix()
    for k in [0, 1]:
        sm.mk('bs'+str(k), sm.h, asm=bitslice.generate(k), w=0, edit=ring.edit)
    sm.mk('bm', sm.h, asm=sm.gen())
    gpu.gen()
    yield 'accel', wave2.prepare_accel()
    yield None, ['gpu']
    yield 'producer', producer.prepare_window()
    d = dictprobe.prepare_dict()
    yield 'dict', d
    yield None, [k+'diag' for k in d]
    yield 'byte', colour.make_colour()
    yield 'joint', colour.make_joint()
    for group, factory in [('manual', manualextra.prepare_manual), ('low', ribbons.build_low),
                           ('band', cband.prepare_band)]:
        factory()
        yield group, (scratch / (group + '-names')).read_text().split()
    for group, factory in [('govern', govern.prepare), ('modal', modal.prepare_modal)]:
        expected = json.loads((lab / (group+'.json')).read_bytes())
        require(factory() == expected, 'Changed builds or C flags ' + group)
        for key, v in expected.items():
            require(bench.sha(scratch/key) == v['sha256'], key)
            if not populate:
                require(bench.sha(lab/key) == v['sha256'], key)
        print('OK regenerated', group, len(expected), flush=True)


def populate(folder, pack):
    """Called once by materialize.py in a new directory, with no input files."""
    require(not (lab/'previous').exists() and not (lab/'second').exists(), 'Use a new lab')
    src = folder/'lab'
    names = set()
    for group, files in generate(folder, populate=True):
        if group:
            require(pack['groups'][group] == files, 'Registry changed '+group)
        for name in files:
            require(bench.sha(src/name) == pack['hashes'][name], name)
        names.update(files)
        print('OK built', group or 'controls', len(files), flush=True)
    for group in ('govern', 'modal'):
        names.update(run.read_json(lab/(group+'.json')))
    for name in names:
        for suffix in ('', '.s', '.c', '.m'):
            path = src/(name+suffix)
            if path.exists():
                shutil.copy2(path, lab/path.name)
    for name in ('manual-flags.json', 'band-flags.json'):
        shutil.copy2(src/name, lab/name)
    alternatives = project/'benchmarks/resident/alternatives'
    profile_dir = lab/'feedback'
    profile_dir.mkdir()
    trained = run.read_json(lab/'feedback.json')
    profiles = run.read_json(alternatives/'profiles.json.gz')
    for i in range(len(feedback.PARENTS)):
        for kind in feedback.POLICIES[1:]:
            path = profile_dir/f'{i}-{kind}.profdata'
            path.write_bytes(base64.b64decode(profiles[path.name], validate=True))
            require(bench.sha(path) == trained[f'pgo{i}-{kind}']['profile_sha256'], path.name)
    require(feedback.build(lab, lab, write_hints=True) == trained, 'Profiled applications')
    addresses.build(lab, lab/'final3')
    compact_dir = project/'bin/resident-compact'
    compact_dir.mkdir()
    compact.compile_pair(compact_dir, lab)
    traces = timeline.build(lab/'timelines', timeline.primary(), lab)
    require(traces == run.read_json(alternatives/'timeline.json.gz')['programs'], 'Timed callbacks')
    registry = symmetric.build(lab, lab)
    require(registry == run.read_json(lab/'fold.json'), 'Symmetric applications')
    fold.unitcheck(lab, registry)
    reduced = erase.build(lab, lab)
    require(reduced == run.read_json(lab/'erase.json'), 'Compacted applications')
    reduction.check_units(reduced, lab)
    page_builds = vm.build(lab, lab)
    require(page_builds == run.read_json(lab/'vm.json'), 'Page preparation applications')
    pages.check_units(page_builds, lab)


def validate(pack, scratch):
    candidates = pack['hashes']
    for k, sha in candidates.items():
        require(bench.sha(lab/k) == sha, 'Unexpected binary ' + k)
    print('OK packaged', len(candidates), 'files', flush=True)
    print('OK address probes', addresses.verify_images(lab), flush=True)
    trained = json.loads((lab/'feedback.json').read_bytes())
    require(list(trained) == feedback.candidates(), 'Feedback roster')
    for k, cfg in trained.items():
        require(bench.sha(lab/k) == cfg['sha256'], k)
    if not scratch:
        return
    require(feedback.build(lab, scratch/'pgo') == trained, 'C feedback rebuild')
    print('OK rebuilt', len(trained), 'branch-hint and PGO programs', flush=True)
    addresses.build(scratch/'probes', lab/'final3')
    for k in addresses.PROBES:
        for suffix in ('', '-compiler'):
            require(bench.sha(scratch/'probes'/(k+suffix)) == bench.sha(lab/(k+suffix)), k+suffix)
    checked = set()
    for group, files in generate(scratch):
        if group:
            require(files == pack['groups'][group], 'Registry changed ' + group)
        for key in files:
            actual = bench.sha(scratch/'lab'/key)
            require(actual == candidates[key], f'Rebuild changed {key} {actual}')
            checked.add(key)
        print('OK regenerated', group or 'controls', len(files), flush=True)
    require(checked == {k for k in candidates if not k.startswith('final3/')}, 'Missing programs')


def replay(folder, pack, inputs):
    import run
    rec = run.read_json(lab / 'final3' / 'measurements.json.gz')
    names = sum(pack['groups'].values(), []) + ['second', 'gpu'] + addresses.PROBES
    names += [k for k in pack['hashes'] if k.startswith('final3/') or k.endswith('diag')]
    for group in ('govern', 'modal'):
        names += list(json.loads((lab / (group+'.json')).read_bytes()))
    names += feedback.candidates() + ['final3/jal-prior']
    require(len(names) == len(set(names)) == 800, 'Replay roster')
    features = subprocess.check_output(['sysctl', '-n', 'hw.optional.arm.SME_BI32I32',
                                        'hw.optional.arm.FEAT_SME2', 'hw.optional.arm.sme_max_svl_b'])
    require(features.split() == [b'1', b'1', b'64'], 'Replay requires SME2, BMOPA and 64-byte SVL')
    for tag in bench.TAGS:
        data, ref, _ = bench.capture(tag, folder, inputs)
        require(bench.digest(ref) == rec['datasets'][tag]['dataset']['output_sha256'], tag)
        for key in names:
            app = lab / key
            with data.open('rb') as f:
                result = subprocess.run([app], stdin=f, capture_output=True, check=True, timeout=90)
            require(result.stdout == ref, tag + ' ' + key)
        print('OK', tag, len(names), 'complete applications', len(ref), 'bytes compared per run', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--build', action='store_true')
    parser.add_argument('--populate', action='store_true', help=argparse.SUPPRESS)
    parser.add_argument('--replay', action='store_true')
    parser.add_argument('--inputs', type=Path)
    args = parser.parse_args()
    pack = json.loads((lab / 'programs.json').read_bytes())
    with tempfile.TemporaryDirectory(prefix='jal-rebuild-alternatives-') as tmp:
        if args.populate:
            require(not args.build and not args.replay, 'Use materialize.py')
            populate(Path(tmp), pack)
        validate(pack, Path(tmp) if args.build else None)
        if args.replay:
            replay(Path(tmp), pack, args.inputs)
