"""Test every return from the archive callback against a distinct register pattern."""
from pathlib import Path
import argparse
import os
import subprocess
import shutil
import tempfile
import sys

ROOT = Path(__file__).resolve().parent.parent
LAB = ROOT/'lab'
HERE = ROOT/'benchmarks/resident'
sys.path.insert(0, str(HERE/'counters'))
import bench


def wrapped(source, encode):
    # This is a diagnostic build. Seed X19-X28 and the low 64 bits of
    # V8-V15 before dispatching the actual callback. A wrong return value
    # terminates the process with status 92. Preserve the caller's values.
    ops = ['stp x29,x30,[sp,#-160]!', 'mov x29,sp']
    restore = []
    checks = []
    for typ, first, length, slot in [('x',19,10,16), ('d',8,8,96)]:
        for i in range(0, length, 2):
            addr = f'{typ}{i+first},{typ}{i+first+1},[sp,#{slot+8*i}]'
            ops.append('stp '+addr)
            restore.append('ldp '+addr)
        for i in range(first, first+length):
            ops += [f'mov x2,#{0x135+i}', 'movk x2,#0xb5a1,lsl #48',
                    f'mov x{i},x2' if typ == 'x' else f'fmov d{i},x2']
            checks += [f'mov x3,#{0x135+i}', 'movk x3,#0xb5a1,lsl #48',
                       f'mov x2,x{i}' if typ == 'x' else f'fmov x2,d{i}',
                       'cmp x2,x3', 'b.ne Lbad']
    ops += ['bl Lactual', 'cmp sp,x29', 'b.ne Lbad'] + checks + restore
    ops += ['ldp x29,x30,[sp],#160', 'ret', 'Lbad:', 'mov x0,#92', 'mov x16,#1',
            'svc #0x80', 'brk #0', 'Lactual:']
    # With retirement disabled the callback points directly at the
    # original worker. The retirement wrapper is never emitted then.
    raw_worker = '    lastUse = 0;' in source
    label = '    worker = position();' if raw_worker else 'armHistogramRetire(count) = {'
    if source.count(label) != 1:
        raise ValueError('Wrong callback')
    return source.replace(label, label+'\n'+encode('\n'.join(ops))+'\n')


def run(args, workspace):
    sys.path.insert(0, str(workspace))
    import lanes
    import colour
    import govern
    import modal
    import ribbons
    data = [bench.capture(tag, workspace, args.inputs)[:2] for tag in bench.TAGS]
    n = 0
    negative = 0
    names = []
    build = lanes.build

    def probe(k, source):
        nonlocal n, negative
        if args.only and k not in args.only:
            return
        app = workspace/k
        build(k, source)
        if bench.sha(app) != bench.sha(LAB/k):
            raise ValueError('Application does not rebuild '+k)
        checked = wrapped(source, lanes.encode)
        build('abi-active', checked)
        if app.read_bytes() == (workspace/'abi-active').read_bytes():
            raise ValueError('Witness omitted '+k)
        for idx, (file, expected) in enumerate(data):
            with file.open('rb') as f:
                res = subprocess.run([workspace/'abi-active'], stdin=f, capture_output=True, timeout=90)
            if res.returncode or res.stdout != expected:
                raise ValueError(('Unexpected callback return', k, idx, res.returncode, len(res.stdout)))
        n += 1
        names.append(k)
        if n % 25 == 0:
            print('OK', n, 'paired probes', flush=True)
        if k == 'second':
            # Negative control. Inject a D8 clobber immediately before the
            # last return in the retirement callback.
            i = checked.index('armHistogramRetire(count) = {')
            at = checked.index('    word32(0xd65f_03c0);', i)
            negative_source = checked[:at]+lanes.encode('fmov d8,xzr')+checked[at:]
            build('abi-negative', negative_source)
            for file, _ in data:
                with file.open('rb') as f:
                    res = subprocess.run([workspace/'abi-negative'], stdin=f, capture_output=True, timeout=90)
                if res.returncode != 92:
                    raise ValueError('D8 clobber was not detected')
                negative += 1

    probe('second', lanes.base)
    lanes.build = probe
    lanes.prepare_lanes()
    lanes.build = build
    colour.build = probe
    colour.make_colour()
    colour.make_joint()
    for k, (language, form, a, active, stride, s, batch) in govern.variants():
        if language == 'J':
            probe(k, govern.govern(govern.jal_shape(form), a, active, stride, s, batch))
    for k, (language, span, pref, flow, form) in modal.modals():
        if language == 'J':
            src = govern.jal_shape(form)
            if span:
                src = modal.modal(src, span, pref)
            if flow:
                src = govern.govern(src,32,2,4,3,0)
            probe(k, src)
    probe('lead8a8n1s1', ribbons.wind(lanes.base,8,8,1,1,1))
    if (not args.only and n != 164) or (args.only and set(args.only) != set(names)):
        raise ValueError(('Probe count', n, names))
    print('OK all', n, 'programs on both real inputs,', negative, 'negative controls caught', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--inputs', type=Path)
    parser.add_argument('--only', nargs='+')
    args = parser.parse_args()
    if args.inputs:
        args.inputs = args.inputs.resolve()
    os.chdir(ROOT)
    with tempfile.TemporaryDirectory(prefix='jal-abi-check-') as d:
        workspace = Path(d)
        for pattern in ('*.py', 'previous', 'previous.jal', 'second.jal'):
            for f in LAB.glob(pattern):
                shutil.copy2(f, workspace/f.name)
        run(args, workspace)


if __name__ == '__main__':
    main()
