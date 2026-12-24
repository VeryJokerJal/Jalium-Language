#!/usr/bin/env python3
"""Rebuild every contender in a fresh directory. Optionally replay both full inputs."""
import argparse
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True
import check
from check import bench, checksum, phases, run, require


def execute(path, data, answer):
    with data.open('rb') as f:
        output = bench.run(path, stdin=f)
    require(output == answer, f'Wrong answer from {path.name}')


def compare_programs(actual, recorded, hosts):
    require(actual.keys() == recorded.keys(), 'Changed application roster')
    for name, rec in recorded.items():
        got = actual[name]
        # Keep the original measurements intact. Pin both tool digests
        # for each variant and require identical applications in both trees.
        if name in hosts:
            pair = hosts[name]
            require(rec['compiler_sha256'] == pair['measured'], 'Unknown host for ' + name)
            rec = dict(rec, compiler_sha256=pair['memory'])
        require(got == rec, 'Rebuild changed ' + name)


def rebuild(args, work):
    original = run.read_json(args.results / 'measurements.json.gz')
    extra = run.read_json(args.results / 'checksum.json.gz')
    applications = getattr(args, 'applications', False)
    check.verify_programs(original, None, applications)
    source_hash, host_hash = check.verify_source(original, applications)
    different_host = host_hash != original['compiler_sha256']
    hosts = {}
    if different_host:
        hosts = run.read_json(bench.BASE / 'compiler-builds.json')
        require(set(hosts) == set(bench.CONTROLS) | set(checksum.JAL) | set(check.locality.CASES),
                'Variant compiler list')
        require(hosts[bench.NEW] == dict(measured=original['compiler_sha256'], memory=host_hash),
                'Reference compiler identities')
    check.check_sum(original, extra)
    compiler = args.compiler.resolve()
    require(bench.sha(compiler) == host_hash, 'Compiler changed')
    src = b''.join(p.read_bytes() for p in sorted((bench.PROJECT / 'compiler/self').glob('*.jal')))
    bench.jal(compiler, src, work / 'rebuilt')
    require(bench.sha(work / 'rebuilt') == host_hash, 'Self-host mismatch')
    doc = run.prepare(work, compiler, args.cc)
    require((doc['compiler_source_sha256'], doc['compiler_sha256']) == (source_hash, host_hash),
            'Compiler changed during build')
    for key in ('diagnostics', 'sources'):
        require(doc[key] == original[key], 'Rebuild changed ' + key)
    compare_programs(doc['programs'], original['programs'], hosts)
    sums = checksum.build(work, dict(doc, datasets=original['datasets']), args.cc)
    compare_programs(sums, extra['programs'], hosts)
    run.verify_files(work, doc)
    if different_host:
        print('Measured compiler', original['compiler_sha256'], 'memory-only compiler', host_hash)
    print('OK compiler fixed point and identical application builds', len(doc['programs']),
          'planners,', len(sums), 'checksum planners,', len(doc['diagnostics']), 'diagnostic images',
          flush=True)
    if (args.results / 'locality.json.gz').exists():
        observed = check.locality.build(work, doc)
        saved = run.read_json(args.results / 'locality.json.gz')
        compare_programs(observed, saved['programs'], hosts)
        print('OK', len(observed), 'identical page diagnostic images', flush=True)
    if not args.replay:
        return
    for tag, entry in original['datasets'].items():
        data, ref, _ = bench.capture(tag, work, args.inputs)
        expected = bytearray()
        # Rebuild the checksum reference directly from payload bytes
        # without using the histogram to derive the extra value.
        with data.open('rb') as stream:
            stream.seek(bench.corpus.HEADER)
            for offset in range(0, len(ref), 1040):
                row = ref[offset:offset+1040]
                size = int.from_bytes(row[:4], 'little')
                total = sum(stream.read(size)) & 0xffffffff
                expected.extend(row + total.to_bytes(4, 'little'))
            require(not stream.read(1), 'Incomplete checksum reference')
        require(bench.digest(expected) == extra['datasets'][tag]['output_sha256'], 'Checksum reference')
        for name in doc['programs']:
            execute(work / name, data, ref)
        for name in extra['datasets'][tag]['finalists']:
            execute(work / ('sum-' + name), data, expected)
        records, pages = phases.read_segments(work, data, ref, entry['dataset'])
        require(records == entry['diagnostic']['segments'], 'Changed reads')
        # The last task in a completion window can differ across runs.
        def windows(samples):
            return sorted((p, n, rank//32, error) for p, n, rank, error in samples)
        require(windows(pages) == windows(entry['diagnostic']['pages']), 'Changed protection windows')
        require(run.roundtrip(work, data, ref, tag) == entry['untimed_roundtrip'], 'Changed archive')
        print('OK', tag, 'all archive plans, finalists with sums, reads, protections and round trip',
              flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--results', type=Path, default=bench.BASE)
    ap.add_argument('--compiler', type=Path, default=bench.PROJECT / 'bin/jalc')
    ap.add_argument('--cc', default='clang')
    ap.add_argument('--applications', action='store_true',
                    help='Compare every application image using the pinned memory-only compiler')
    ap.add_argument('--replay', action='store_true', help='Also verify every output on each real input')
    ap.add_argument('--inputs', type=Path, help='Reuse existing .bin and .ref files for --replay')
    args = ap.parse_args()
    for name in ('measurements.json.gz', 'checksum.json.gz'):
        if not (args.results/name).is_file():
            ap.error(f'Missing local {name}. Pass --results DIR with the original records.')
    with tempfile.TemporaryDirectory(prefix='jal-rebuild-') as tmp:
        rebuild(args, Path(tmp))


if __name__ == '__main__':
    main()
