#!/usr/bin/env python3
"""Build a self-contained verification tree without the two large inputs.

Use the original Mac and toolchain. Supply --snapshot pointing to the
extracted primary archive or run directly in its exact compiler tree.
--measured reuses the controls from an existing primary experiment.
"""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[2]
BASE = HERE.relative_to(PROJECT)
sys.path.insert(0, str(HERE.parent/'counters'))
import bench
import method
import reproduce
import run
from method import require


def put(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, target)


def previous(lab):
    # Only the source-level difference to the old compiler is needed.
    # Regenerate the old tool and check its digest before using it.
    src = b''.join(p.read_bytes() for p in sorted((lab.parent/'compiler/self').glob('*.jal')))
    primary = run.read_json(bench.BASE/'measurements.json.gz')
    require(bench.digest(src) == primary['compiler_source_sha256'] and
            bench.sha(lab.parent/'bin/jalc') == primary['compiler_sha256'],
            'Use --snapshot with the extracted primary archive for the original compiler')
    (lab/'second.jal').write_bytes(src)
    diff = (HERE/'generators/previous.patch').read_bytes()
    subprocess.run(['patch', '-s', '-o', 'previous.jal', 'second.jal'], cwd=lab, input=diff, check=True)
    require(bench.sha(lab/'previous.jal') ==
            '5278267ea42fcec98b58a1aa386fd8b0547756b7cc654dc730c3781a2d42d6da', 'Prior source')


def sources(root, snapshot):
    lab = root/'lab'
    lab.mkdir()
    put(snapshot/'bin/jalc', root/'bin/jalc')
    for name in ('tests/resident.mjs', 'benchmarks/community/meter.c'):
        put(PROJECT/name, root/name)
    for f in (snapshot/'compiler/self').glob('*.jal'):
        put(f, root/f.relative_to(snapshot))
    for name in ('plan.jal', 'plan.c', 'kernels.h', 'measure.py', 'roundtrip.c', 'fusion.py',
                 'corpus.py', 'confirm.py', 'fusion-tools.json', 'fusion-sdk.json',
                 'stages/measurements.json', 'stages/build.py', 'stages/loads.py',
                 'stages/run.py', 'stages/panels.h'):
        put(HERE.parent/name, root/BASE.parent/name)
    for f in (HERE.parent/'counters').iterdir():
        if f.is_file() and f.suffix in ('.py', '.h', '.c', '.mjs'):
            put(f, root/f.relative_to(PROJECT))
    for f in HERE.iterdir():
        if f.is_file() and f.name != 'materialize.py' and f.suffix in (
                '.md', '.txt', '.py', '.mjs', '.jal', '.h', '.c', '.json', '.gz'):
            put(f, root/BASE/f.name)
    for f in (HERE/'generators').iterdir():
        if f.suffix in ('.py', '.h'):
            put(f, lab/f.name)
    previous(lab)


def controls(lab, measured):
    # Copy only the reference programs and metadata used by these runs.
    target = lab/'final3'
    for name in ('measurements.json.gz', 'profiles.json.gz', 'checksum.json.gz'):
        put(bench.BASE/name, target/name)
    primary = run.read_json(target/'measurements.json.gz')
    sums = run.read_json(target/'checksum.json.gz')
    require(bench.sha(lab/'second.jal') == primary['compiler_source_sha256'], 'Source')
    require(bench.sha(lab.parent/'bin/jalc') == primary['compiler_sha256'], 'Compiler')
    require(run.sources() == primary['sources'], 'Reference sources')
    checks = {name:primary['diagnostics'][name] for name in ('fixed', 'launch', 'observe')}
    for k in ('jal-new', 'jal-prior', *(x.split('/')[-1] for x in method.FOUR)):
        checks[k] = primary['programs'][k]['sha256']
    for k in ('jal-tuned', 'jal-two-scans'):
        checks['sum-'+k] = sums['programs'][k]['sha256']
    for k, sha in checks.items():
        require(bench.sha(measured/k) == sha, 'Primary program '+k)
        put(measured/k, target/k)
    for k in ('retire.c', 'group.c', 'kernels.h', 'panels.h', 'delta.h', 'finish.h', 'schedule.h'):
        put(measured/k, target/k)


def data(lab):
    for stem, observer in [('results', 'challenger'), ('addresses', 'routing'),
                           ('fold', 'fold'), ('reduction', 'erase'), ('pages', 'vm')]:
        doc = run.read_json(HERE/(stem+'.json.gz'))
        ref = lab/(observer+'-fixed.json.gz')
        run.write_json(ref, doc['fixed'])
        require(bench.sha(ref) == doc['reference_sha256'], 'Fixed observations '+observer)
        if stem == 'results':
            run.write_json(lab/'programs.json', doc['programs'])
        if stem in ('fold', 'reduction', 'pages'):
            run.write_json(lab/(observer+'.json'), doc['programs']['registry'])
    groups = run.read_json(HERE/'adaptive.json.gz')['programs']['groups']
    for name in ('govern', 'modal'):
        run.write_json(lab/(name+'.json'), groups[name])
    trained = run.read_json(HERE/'feedback.json.gz')['programs']['builds']
    run.write_json(lab/'feedback.json', trained)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True, help='New directory')
    origin = parser.add_mutually_exclusive_group()
    origin.add_argument('--measured', type=Path, help='Re-use verified primary controls')
    origin.add_argument('--snapshot', type=Path, help='Extracted primary archive, including measured/')
    args = parser.parse_args()
    for path in (HERE/'results.json.gz', bench.BASE/'measurements.json.gz', bench.BASE/'checksum.json.gz',
                 bench.BASE/'profiles.json.gz', HERE.parent/'fusion-tools.json', HERE.parent/'fusion-sdk.json',
                 HERE.parent/'stages/measurements.json'):
        if not path.is_file():
            parser.error(f'Missing local experiment data {path}. Restore the archived runs before rebuilding.')
    root = args.output.resolve()
    require(PROJECT == bench.PROJECT and root != HERE and HERE not in root.parents, 'Invalid root')
    root.mkdir()
    sources(root, args.snapshot.resolve() if args.snapshot else PROJECT)
    data(root/'lab')
    if args.snapshot or args.measured:
        measured = args.snapshot/'measured' if args.snapshot else args.measured
        controls(root/'lab', measured.resolve())
    else:
        with tempfile.TemporaryDirectory(prefix='jal-counters-rebuild-') as folder:
            config = argparse.Namespace(results=bench.BASE, compiler=root/'bin/jalc', cc='clang', replay=False)
            reproduce.rebuild(config, Path(folder))
            controls(root/'lab', Path(folder))
    subprocess.run([sys.executable, '-B', 'lab/recheck.py', '--populate'], cwd=root, check=True)
    subprocess.run([sys.executable, '-B', BASE/'audit.py', '--lab', 'lab'], cwd=root, check=True)
    print('Rebuilt', root)


if __name__ == '__main__':
    main()
