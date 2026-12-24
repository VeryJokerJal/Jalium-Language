#!/usr/bin/env python3
"""Build the opt-in low-RSS compiler, leaving the installed compiler untouched."""
from pathlib import Path
import argparse
import json
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'counters'))
import bench
from check import MEASURED_HOST, MEMORY_HOST
from method import require

NAME = 'Jflow16l3g8s3b1f1'


def transform(source):
    """Use the same proof and callback patching as the default policy."""
    once = bench.once
    require(bench.digest(source.encode()) in (MEASURED_HOST[0], MEMORY_HOST[0]),
            'This policy targets another compiler revision')
    marker = 'armHistogramResetPages() = {'
    source = once(source, '// Reuse the idle serial scratch. There are at most 2048 jobs and\n'
                  '// one 32-bit completion count for each group of 32 consecutive jobs.\n'+marker,
                  (HERE/'compact.jal').read_text()+'\n// One counter per eight consecutive jobs.\n'+marker)
    a = source.index(marker)
    b = source.index('\n}', source.index('armHistogramRetire(count) = {',a))
    retire = source[a:b]
    # Same acquire/release protocol and page rounding. 256 counters now
    # occupy 1 KiB of the available 4 KiB scratch.
    for old, new in [('0x5280_0081', '0x5280_0201'), ('0x5305_7d2e','0x5303_7d2e'),
                     ('0x7100_80df','0x7100_20df'), ('0x8b0e_258e','0x8b0e_1d8e'),
                     ('0xa95f_09c1','0xa947_09c1'), ('before the 32nd','before the eighth'),
                     ('armHistogramRetire(count) = {',
                      'armHistogramRetire(count) = {\n    do armCompactAdvice();')]:
        retire = once(retire, old, new)
    source = source[:a]+retire+source[b:]
    source = once(source, 'when mapped { do word32(0xa902_392b); }',
                  'when mapped { do word32(0xa902_392b); do word32(0xf900_1d3f); }')
    source = once(source, 'when mapped { do armHistogramAdvise(); }',
                  'when mapped and !retire { do armHistogramAdvise(); }')
    a = source.index('armHistogramPairs() = {')
    b = source.index('\n}',a)
    body = source[a:b]
    def replace(start, end, emitted):
        nonlocal body
        lo = body.index(start)
        hi = body.index(end, lo)
        body = body[:lo]+emitted+body[hi:]
    body = once(body,'    do word32(0xd140_43ff);','    do armCompactSave();\n    do word32(0xd140_43ff);')
    replace('    keys = position();','    do word32(0x5101_00c6);','    keys = armCompactRoutes();\n')
    replace('    do word32(0x4e08_3c05);','    first = position();','    do armCompactMasks();\n')
    replace('    do armHistogramUnbias();','    do word32(0x9100_03bf);',
            '    do armCompactUnbias();\n    do armHistogramProject();\n    do armCompactRestore();\n')
    replace('    // Four equal halfwords','    do armHistogramDeltaCompare(compare);',
            '    do armCompactLiterals(keys);\n')
    body = body.replace('Two LDPs supply the run check, zero masks and every increment.',
                        'Two LDPs supply the comparisons, zero masks and every increment.')
    return source[:a]+body+source[b:]


def compiler_source():
    files = sorted((bench.PROJECT/'compiler/self').glob('*.jal'))
    source = b''.join(p.read_bytes() for p in files)
    return bench.digest(source), transform(source.decode()).encode()


def compile_pair(directory, lab=None):
    base, source = compiler_source()
    tool = directory/'jalc-compact'
    plan = directory/'plan-compact'
    compiler = bench.PROJECT/'bin/jalc'
    require((base, bench.sha(compiler)) in (MEASURED_HOST, MEMORY_HOST), 'Compiler mismatch')
    code = (HERE.parent/'plan.jal').read_bytes()
    first = bench.jal(compiler, source, tool)
    with tempfile.TemporaryDirectory(prefix='compact-host-') as tmp:
        require(bench.jal(tool, source, Path(tmp)/'recompiled') == first, 'Self-host mismatch')
    binary = bench.jal(tool, code, plan)
    if lab:
        require(binary == (lab/NAME).read_bytes(), 'Generated application differs from the trial')
    raw = HERE/'adaptive.json.gz'
    if raw.exists():
        import run
        digest = run.read_json(raw)['programs']['hashes'][NAME]
        require(bench.digest(binary) == digest, 'Recorded application differs from the new build')
    manifest = dict(base=base, compiler=bench.sha(compiler), source=bench.digest(source),
                    self_host=bench.sha(tool), application=bench.sha(plan), name=NAME)
    (directory/'source.jal').write_bytes(source)
    (directory/'build.json').write_text(json.dumps(manifest,indent=2)+'\n')
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, help='Use a new directory instead of a temporary build')
    parser.add_argument('--lab', type=Path, help='Check the measured application image')
    args = parser.parse_args()
    if args.output:
        args.output.mkdir()
        print(compile_pair(args.output, args.lab))
    else:
        with tempfile.TemporaryDirectory(prefix='jal-compact-') as temp:
            print(compile_pair(Path(temp), args.lab))


if __name__ == '__main__':
    main()
