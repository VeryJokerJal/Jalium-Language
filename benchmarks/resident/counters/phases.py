"""Separate binaries for phase experiments. Never use them for the score."""
import random
import struct
import subprocess
import json

from bench import CONTROLS, HERE, NEW, PRIOR, SEED, compilers, jal, loads, once, sha

# Write one byte to the parent's socket and wait for an acknowledgement.
# Save X0..X3, X16 and LR. syscalls only run between stages, never per job.
MARK = loads.emit('a9bc07e0 a9010fe2 a9027bf0 f9001bff '
                  'd28006e0 9100c3e1 d2800022 d2800090 d4001001 '
                  'd28006e0 9100c3e1 d2800022 d2800070 d4001001 '
                  'a9427bf0 a9410fe2 a8c407e0')
# Extra dispatch for one diagnostic control. The same directory supplies
# the rank and bounds. Touch one byte per 16 KiB with LDRB WZR,[X13].
TOUCH = loads.emit('a9bd07e0 a9010fe2 a9027bf0 100000c3 d63f0200 '
                   'a9427bf0 a9410fe2 a8c307e0 1400000c '
                   '91010000 91400800 8b011002 f940004d b940084f '
                   '340000af 394001bf 914011ad 714011ef 54ffffa8 d65f03c0 d503201f')
WARM = 2
SAMPLES = 15


def trace_loads(src):
    # Extend the original per-load instrumentation. W3 counts leader
    # bytes, W15 peer bytes and W16 changed peer blocks. Unrelated
    # SIMD registers V3/V16/V15 still hold their usual values.
    body = loads.trace(src, False)
    allocate = 'd10103ff a9007fff a9017fff a9027fff a9037fff '
    body = once(body, loads.emit('52800003') + 'block = position();',
                loads.emit('52800003 ' + allocate + '5280000f 52800010') + 'block = position();')
    peer = 'do word32(0xad40_6418); do word32(0xad41_6c1a);'
    # The current X0 is the actual start of the last peer vector pair.
    # W12 counts down from the number of peers to one.
    body = once(body, peer, peer + loads.emit('f82c7be0 110101ef'))
    body = once(body, 'do word32(0x5100_0b18); do word32(0xd102_03ff);',
                loads.emit('11000610 51000b18 d10203ff'))
    # fd 2 gets one atomic record of 64 bytes. Include the actual X8
    # end pointer. Only relative offsets are kept in the published log.
    end = 'd2800040 910003e1 d2800802 d2800090 d4001001 910103ff'
    pair = loads.emit('f90003e8 7100023f 1a9f12a0 290503e3 290643ef ' + end)
    small = loads.emit(allocate + 'f90003e8 b9002bf1 ' + end)
    tail = loads.emit(allocate + 'f90003e8 b9002bf0 ' + end)
    body = once(body, loads.write(3), pair)
    body = once(body, loads.write(17), small)
    loop = 'do word32(0x3840_1500); do word32(0xb860_7ae1); do word32(0x1100_0421);'
    body = once(body, loop, loads.emit('52800010 11000610') + loop)
    last = 'do word32(0xb820_7ae1); do word32(0x7100_04c6); do word32(0x54ff_ff61);'
    body = once(body, last, loads.emit('b8207ae1 710004c6 54ffff41') + tail)
    # Save start, length and ordinal before the syscall, then report
    # X0 and the error flag. The record tag is one plus Darwin's carry.
    call = 'do word32(0xd280_0950); do word32(0xd400_1001);'
    before = loads.emit('d10103ff a90007e0 a9017fe9 a9027fff a9037fff')
    after = loads.emit('f9000fe0 1a9f37e0 11000400 f9001fe0 ' + end)
    size = 4 + (before+after).count('word32')
    body = once(body, 'do word32(0x5400_0089); do word32(0xd280_0002);',
                loads.emit(f'{0x54000009 + size*32:08x} d2800002'))
    return once(body, call, before + call + after)


def check_segments(records, manifest):
    # Reconstruct the exact intervals. Normal jobs may split once on
    # budget exhaustion, or at a final tail smaller than 64 bytes.
    segments = []
    for start, n, followers, counted, changed in records:
        if (not 0 < n <= 1 << 20 or len(followers) > 4 or counted != n*len(followers)
                or (followers and n % 64) or not 0 <= changed <= counted//64):
            raise ValueError('Bad leader or peer count')
        for pos in [start, *followers]:
            segments.append((pos, pos+n))
    cursor = 0
    stops = set()
    for m in manifest['members']:
        n = m['bytes']
        stops.update(range(cursor + (1 << 20), cursor+n, 1 << 20))
        cursor += n
        stops.add(cursor)
    end = 0
    for lo, hi in sorted(segments):
        if lo != end:
            raise ValueError(f'Gap or overlap at {lo} after {end}')
        stops.discard(hi)
        end = hi
    if end != 1 << 30 or stops:
        raise ValueError('Segment crossed a job boundary or missed input')


def check_pages(pages, manifest):
    ends = [0]
    for m in manifest['members']:
        start = ends[-1]
        ends.extend(range(start+(1 << 20), start+m['bytes'], 1 << 20))
        ends.append(start+m['bytes'])
    expected = {}
    for i in range(32, len(ends), 32):
        lo, hi = (ends[i-32]+16383) & -16384, ends[i] & -16384
        if hi > lo:
            expected[(i-1)//32] = [lo, hi-lo]
    for start, size, rank, error in pages:
        if error or expected.pop(rank//32, None) != [start, size]:
            raise ValueError('Wrong or failed page retirement')
    if expected:
        raise ValueError('Missing page retirements')


def read_segments(work, data, answer, manifest):
    with data.open('rb') as f:
        result = subprocess.run([work / 'loads'], stdin=f, capture_output=True, check=True, timeout=90)
    if result.stdout != answer:
        raise ValueError('Incorrect instrumented output')
    raw = list(struct.iter_unpack('<5Q4IQ', result.stderr))
    base = min(row[0] - row[5] for row in raw if not row[-1])
    records, pages = [], []
    for end, a, b, c, d, n, k, counted, changed, tag in raw:
        if tag:
            if tag not in (1, 2) or (tag == 1) != (c == 0) or any([d, n, k, counted, changed]):
                raise ValueError('Invalid page record')
            pages.append([end - base, a, b, c])
            continue
        pointers = [a, b, c, d]
        if k > 4 or any(pointers[k:]) or not all(pointers[:k]):
            raise ValueError('Invalid peer addresses')
        followers = [p + 64 - n - base for p in reversed(pointers[:k])]
        records.append([end - base - n, n, followers, counted, changed])
    records.sort()
    pages.sort()
    check_segments(records, manifest)
    check_pages(pages, manifest)
    return records, pages


def instrument(source, touch):
    loc = 'do armAddress(9,start); do armLiteral(10,n);'
    source = once(source, loc, loc + MARK)
    start = source.index('armHistogramBatch(outer,owner,area,direct,at) = {')
    end = source.index('armHistogramUpdate(at,cur) = {', start)
    call = 'do word32(0xd63f_0200);'
    patched = MARK + (TOUCH + MARK if touch else '') + call + MARK
    return source[:start] + once(source[start:end], call, patched) + source[end:]


def prepare(work, compiler, src):
    plan = (HERE / 'plan.jal').read_bytes()
    controls = compilers(src)
    marked = {'phase-' + name: instrument(body, False) for name, body in controls.items()}
    marked['phase-touch'] = instrument(controls[PRIOR], True)
    marked['loads'] = trace_loads(src)
    for name, body in marked.items():
        tool = work / (name + '-compiler')
        jal(compiler, body.encode(), tool)
        jal(tool, plan, work / name)
    return {k: sha(work / k) for k in marked}


def observe(work, data, answer, manifest, selected):
    observed, pages = read_segments(work, data, answer, manifest)
    names = list(selected) + ['phase-' + name for name in CONTROLS] + ['phase-touch']
    results = {k: [] for k in names}
    rng = random.Random(SEED + 1)
    for _ in range(WARM + SAMPLES):
        rng.shuffle(names)
        for name in names:
            marked = name.startswith('phase-')
            command = [work / 'fixed'] + (['--markers'] if marked else []) + [work / name]
            with data.open('rb') as f:
                p = subprocess.run(command, stdin=f, capture_output=True, timeout=90, check=True)
            if p.stdout != answer:
                raise ValueError(name)
            sample = json.loads(p.stderr)
            if len(sample['markers']) != (4 if name == 'phase-touch' else 3 if marked else 0):
                raise ValueError(f'Missing markers {name}')
            results[name].append(sample)
    return dict(segments=observed, pages=pages, samples=results)


def deltas(sample):
    # Time fields are Mach ticks. Cycle deltas aggregate active threads,
    # including system time. They are not a wall-clock frequency.
    previous = {'at': sample['proc_start_abstime']}
    ratio = sample['timebase'][0] / sample['timebase'][1]
    fields = ('at', 'user_time', 'system_time', 'instructions', 'cycles')
    for current in sample['markers'] + [dict(sample, at=sample['proc_exit_abstime'])]:
        yield {k: (current[k] - previous.get(k, 0)) * (ratio if k in fields[:3] else 1)
               for k in fields}
        previous = current


def lifetime(sample):
    # Distinguish time inside the process from time until waitid returns.
    # The latter includes teardown and scheduling of the observing parent.
    names = ['begin', 'proc_start_abstime', 'proc_exit_abstime', 'ready', 'end']
    scale = sample['timebase'][0] / sample['timebase'][1]
    return [(sample[b]-sample[a])*scale for a, b in zip(names, names[1:])]
