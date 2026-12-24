"""Run the complete additional screens in a new working directory."""
import argparse
import os
from pathlib import Path
import shutil
import json
import struct
import subprocess
import sys

lab = Path(__file__).resolve().parent
root = lab.parent
base = Path('benchmarks/resident/alternatives')
sys.path.insert(0, str(root/base))
sys.path.insert(0, str(root/'benchmarks/resident/counters'))
import bench
import run
import method


def fresh_copy(work, original, retrain=False):
    for source in (lab, root/'benchmarks'):
        method.require(work != source and source not in work.parents, 'Choose a new directory outside ' + str(source))
    work.mkdir()
    target = work / 'lab'
    # Only the generators and applications are copied. Never alter the
    # delivered samples, nor create timing records beside the input data.
    excluded = ['*.partial', '*.jsonl', 'dicthits.json', 'challenger-fixed.json.gz',
                'routing-fixed.json.gz', 'fold-fixed.json.gz', 'erase-fixed.json.gz', 'vm-fixed.json.gz', 'timelines']
    if retrain:
        # Train on the new runs in their own directory, even if profiles
        # are available in the reference package.
        excluded += ['feedback', 'feedback.json', 'pgo[0-9]-*']
    shutil.copytree(lab, target, ignore=shutil.ignore_patterns(*excluded))
    shutil.copytree(root/'benchmarks', work/'benchmarks')
    shutil.copytree(root/'compiler/self', work/'compiler/self')
    (work/'bin').mkdir()
    shutil.copy2(root/'bin/jalc', work/'bin/jalc')
    for name in ('results.json.gz', 'summary.json', 'access.json.gz', 'access-summary.json',
                 'addresses.json.gz', 'address-summary.json', 'adaptive.json.gz', 'adaptive-summary.json',
                 'feedback.json.gz', 'feedback-summary.json', 'fold.json.gz', 'fold-summary.json',
                 'timeline.json.gz', 'timeline-summary.json', 'reduction.json.gz',
                 'reduction-summary.json', 'traffic.json.gz', 'traffic-summary.json',
                 'topology.json', 'core-summary.json', 'pages.json.gz', 'pages-summary.json',
                 'blocks.json.gz', 'blocks-summary.json', 'short.json.gz'):
        (work/base/name).unlink(missing_ok=True)
    checksums = run.read_json(target/'final3/checksum.json.gz')
    for tag in bench.TAGS:
        path, expected, _ = bench.capture(tag, target, original)
        if original:
            (target/(tag+'.bin')).symlink_to(path)
        method.require(len(expected) % 1040 == 0, 'Output')
        # Reconstruct the checksum reference from the verified frequencies.
        # Match its digest against the original scalar, full-input oracle.
        sums = bytearray()
        for offset in range(0, len(expected), 1040):
            row = expected[offset:offset+1040]
            total = sum(i*n for i,n in enumerate(struct.unpack_from('<256I', row, 16)))
            sums.extend(row + struct.pack('<I', total & 0xffffffff))
        method.require(bench.digest(sums) == checksums['datasets'][tag]['output_sha256'], tag)
        (target/'final3'/(tag+'.sum')).write_bytes(sums)
    return target


def rerun(work, target, include_access, include_addresses, include_adaptive, include_feedback,
          include_fold, include_timeline, include_reduction, include_traffic, include_pages):
    sys.path.insert(0, str(target))
    os.chdir(work)
    import study
    import wave2
    import dictprobe
    pack = run.read_json(target/'programs.json')
    baseline = run.read_json(target/'final3/measurements.json.gz')
    method.require(run.environment('clang') == baseline['environment'],
                   'Hardware, OS or tool versions differ from the measured environment')
    for k in ('fixed', 'observe', 'launch'):
        method.require(bench.sha(target/'final3'/k) == baseline['diagnostics'][k], k)
    groups = pack['groups']
    for k, digest in pack['hashes'].items():
        method.require(bench.sha(target/k) == digest, 'Program ' + k)
    wave2.test_gpu_detail()
    dictprobe.inspect(groups['dict'])
    results = {}

    def record(key):
        print('Starting', key, flush=True)
        ref = {tag: (target/(tag+'.ref')).read_bytes() for tag in method.TAGS}
        values = []
        with (target/(key+'.jsonl')).open('x') as out:
            for tag, i, k in method.schedule(key, groups):
                trial = bench.trial(target/'final3', str(target/k), target/(tag+'.bin'), ref[tag])
                trial['program'] = k
                value = [tag, i, trial]
                print(json.dumps(value), file=out)
                values.append(value)
        results[key] = method.screen(key, groups, values)

    for key in method.SCREENS:
        if key == 'byte1':
            study.newtime(method.STAGE_ONE, 'confirm')
            study.fixed(method.STAGE_ONE)
        record(key)
    names = method.select(groups, results)
    study.newtime(names, 'challenge', 45907)
    study.fixed(names, 'challenge-fixed')
    study.profile(method.PMU)
    for script, args in [('lab/collect.py', []), (base/'verify.py', ['--lab', target, '--json', base/'summary.json'])]:
        subprocess.run([sys.executable, '-B', script, *args], check=True)
    if include_access:
        subprocess.run([sys.executable, '-B', base/'access.py', '--record', target/'final3',
                        '--lab', target, '--inputs', target, '--json', base/'access-summary.json'], check=True)

    if include_addresses:
        subprocess.run([sys.executable, '-B', base/'addresses.py', '--lab', target, '--record',
                        '--json', base/'address-summary.json'], check=True)

    if include_adaptive:
        subprocess.run([sys.executable, '-B', target/'govern.py', 'test'], check=True)
        subprocess.run([sys.executable, '-B', target/'modal.py', 'test'], check=True)
        subprocess.run([sys.executable, '-B', base/'adaptive.py', '--lab', target, '--record',
                        '--json', base/'adaptive-summary.json'], check=True)

    if include_feedback:
        subprocess.run([sys.executable, '-B', base/'feedback.py', '--record', '--lab', target,
                        '--json', base/'feedback-summary.json'], check=True)

    if include_fold:
        subprocess.run([sys.executable, '-B', base/'fold.py', '--record', '--lab', target,
                        '--json', base/'fold-summary.json'], check=True)

    if include_timeline:
        subprocess.run([sys.executable, '-B', base/'timeline.py', '--record', target/'timelines',
                        '--lab', target, '--inputs', target, '--json', base/'timeline-summary.json'],
                       check=True)

    if include_reduction:
        subprocess.run([sys.executable, '-B', base/'reduction.py', '--record', '--lab', target,
                        '--json', base/'reduction-summary.json'], check=True)

        subprocess.run([sys.executable, '-B', base/'cores.py', '--record', '--lab', target,
                        '--json', base/'core-summary.json'], check=True)

    if include_pages:
        subprocess.run([sys.executable, '-B', base/'pages.py', '--record', '--lab', target,
                        '--json', base/'pages-summary.json'], check=True)
        subprocess.run([sys.executable, '-B', base/'blocks.py', '--record', '--inputs', target,
                        '--json', base/'blocks-summary.json'], check=True)

    if include_pages and include_access:
        subprocess.run([sys.executable, '-B', base/'short.py', '--traces', target], check=True)

    if include_traffic:
        subprocess.run([sys.executable, '-B', base/'traffic.py', '--record', '--lab', target,
                        '--inputs', target, '--json', base/'traffic-summary.json'], check=True)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--work', type=Path, required=True)
    ap.add_argument('--inputs', type=Path)
    ap.add_argument('--access', action='store_true', help='Also capture access and SME event groups')
    ap.add_argument('--addresses', action='store_true', help='Compare identical code with different keys')
    ap.add_argument('--adaptive', action='store_true', help='Measure adaptive layouts and scheduling')
    ap.add_argument('--feedback', action='store_true', help='Train and test hand-tuned C with Clang')
    ap.add_argument('--fold', action='store_true', help='Measure symmetric keys, includes adaptive and feedback')
    ap.add_argument('--timeline', action='store_true', help='Record dispatch and worker timestamps')
    ap.add_argument('--reduction', action='store_true', help='Test register compaction, includes fold and addresses')
    ap.add_argument('--pages', action='store_true', help='Include per-job page policies and translation PMU groups')
    ap.add_argument('--traffic', action='store_true', help='Read PMP states, includes fold and addresses')
    args = ap.parse_args()
    dest = args.work.resolve()
    original = args.inputs.resolve() if args.inputs else None
    reduced = args.reduction or args.pages
    folded = args.fold or reduced or args.traffic
    rerun(dest, fresh_copy(dest, original, args.feedback or folded), args.access,
          args.addresses or args.traffic or reduced, args.adaptive or folded, args.feedback or folded, folded,
          args.timeline, reduced, args.traffic, args.pages)
