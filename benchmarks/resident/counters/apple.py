"""Per-process PMU and weighted program-counter samples from macOS Instruments.

Use the counter instrument alone, and validate its actual TOC before
interpreting any columns. Never treat a time sample as a process total.
"""
import base64
import collections
import json
import plistlib
import shlex
import struct
import subprocess
import xml.etree.ElementTree as ET

from bench import run, sha

FIXED = ['FIXED_INSTRUCTIONS', 'FIXED_CYCLES']
EVENTS = {
    'memory': ['INST_INT_LD', 'INST_INT_ST', 'INST_SIMD_LD', 'BRANCH_MISPRED_NONSPEC',
               'ARM_L1D_CACHE_LMISS_RD', 'L1D_CACHE_MISS_LD_NONSPEC'],
    'stalls': ['ARM_STALL_BACKEND', 'ARM_STALL_FRONTEND', 'ARM_STALL', 'MAP_STALL',
               'LDST_UNIT_WAITING_OLD_L1D_CACHE_MISS', 'PL2_CACHE_MISS_LD'],
    'pressure': ['MAP_STALL_DISPATCH', 'MAP_RECOVERY', 'MAP_LDST_UOP',
                 'LD_SRC_STORE_NONSPEC', 'ST_MEM_ORDER_VIOL_LD_NONSPEC', 'RETIRE_UOP'],
    'translation': ['LD_SRC_MEMSYS_NONSPEC', 'LD_SRC_PL2_CACHE_NONSPEC', 'L1D_TLB_MISS_NONSPEC',
                    'L2_TLB_MISS_DATA', 'MMU_TABLE_WALK_DATA', 'LDST_XPG_UOP'],
}
REPEATS = 3


def descriptor(name):
    # xctrace 27.3 stores each manual event in the recording-options
    # JSON as a base64 binary property list (NSKeyedArchiver).
    uid = plistlib.UID
    cls = 'XRCountersSetupEventOrFormula'
    obj = {'$class': uid(3), '_formulaEvaluator': uid(0), '_formulaText': uid(0),
           '_beingEdited': False, '_explanation': uid(2), '_mnemonic': uid(2),
           '_displayName': uid(2), '_aliasOrMnemonic': uid(2)}
    root = {'$version': 100000, '$archiver': 'NSKeyedArchiver',
            '$top': {'root': uid(1)},
            '$objects': ['$null', obj, name, {'$classname': cls, '$classes': [cls, 'NSObject']}]}
    return base64.b64encode(plistlib.dumps(root, fmt=plistlib.FMT_BINARY)).decode()


def configurations():
    instrument = 'CPU Counters'
    options = json.loads(run('xcrun', 'xctrace', 'record', '--instrument', instrument,
                             '--show-recording-options'))[instrument]
    options.update(sampleByTime=True, configurationType={'manual': {}}, countingLevel='EL0',
                   useHighFrequencyForManualMode=True)
    return {k: {instrument: dict(options, allEventsAndFormulas=[descriptor(v) for v in FIXED + fields])}
            for k, fields in EVENTS.items()} | {
                'pc': {'CPU Profiler': {'highFrequency': True, 'recordKernelCallstacks': True}}}


def ranges(image):
    # Locate code by instruction signatures, never by a hardcoded PC.
    # Mach-O __TEXT starts at file offset zero in these native images.
    def find(*opcodes):
        key = struct.pack('<' + 'I'*len(opcodes), *opcodes)
        if image.count(key) != 1:
            raise ValueError(f'Ambiguous code site {key.hex()}')
        return image.index(key)
    inc = find(0x0e023c00, 0x38606922, 0x11000442, 0x38206922)
    carry = find(0x12001c01, 0x53087c00)
    run_check = find(0x4e080cb8)
    block = find(0x510100c6, 0xad400500, 0xad410d02) + 4
    fold = find(0x910e008a, 0xad400540)
    sites = [[block, inc, 'classify'], [inc, inc+32*20, 'increment'],
             [inc+32*20, fold, 'tail'], [fold, carry, 'projection'],
             [carry, run_check, 'carry'], [run_check, run_check+80, 'runs']]
    if struct.pack('<III', 0xaa1303ea, 0xcb160107, 0xaa0403eb) in image:
        start = find(0xaa1303ea, 0xcb160107, 0xaa0403eb)
        stop = find(0xa8c57bfd, 0xd65f03c0)+8
        sites.append([start, stop, 'delta'])
    if any(a >= b or (i and sites[i-1][1] > a) for i, (a, b, _) in enumerate(sites)):
        raise ValueError('Inconsistent code ranges')
    return sites


def table(toc, kind):
    schema = 'cpu-profile' if kind == 'pc' else 'counters-profile'
    tables = toc.findall(f'.//run/data/table[@schema="{schema}"]')
    if len(tables) != 1 or tables[0].get('target-pid') != 'SINGLE':
        raise ValueError(f'Expected one process-specific {schema} table')
    attributes = tables[0].attrib
    if kind == 'pc':
        if attributes.get('high-frequency-sampling') != '1':
            raise ValueError(attributes)
    elif (attributes.get('trigger') != 'time' or attributes.get('sample-rate-micro-seconds') != '100'
          or shlex.split(attributes.get('pmc-events', '')) != FIXED + EVENTS[kind]):
        raise ValueError(f'Counter event vector mismatch: {attributes}')
    return attributes


def parse(app, kind, toc_file, xml_file):
    toc = ET.parse(toc_file)
    attributes = table(toc, kind)
    target = toc.find('.//target/process')
    if target.get('return-exit-status') != '0':
        raise ValueError('Traced process failed')
    root = ET.parse(xml_file)
    ids = {v.get('id'): v for v in root.iter() if v.get('id')}

    def get(v):
        return ids[v.get('ref')] if v is not None and v.get('ref') else v

    samples = []
    ignored = 0
    for row in root.iter('row'):
        proc = get(row.find('process'))
        if proc is None or get(proc.find('pid')).text != target.get('pid'):
            ignored += 1
            continue
        at = int(get(row.find('sample-time')).text)
        core = get(row.find('core'))
        cpu = int(core.text) if core is not None else -1
        if kind == 'pc':
            frame_stack = get(row.find('tagged-backtrace'))
            frame = get(frame_stack.find('frame')) if frame_stack is not None else None
            binary = get(frame.find('binary')) if frame is not None else None
            weight = int(get(row.find('cycle-weight')).text)
            pc = -1
            if binary is not None and binary.get('name') == app.name:
                pc = (int(frame.get('addr'), 16) - int(binary.get('load-addr'), 16)) & ~3
            elif binary is not None and 'kernel' in binary.get('name', ''):
                pc = -2
            samples.append([at, cpu, weight, pc])
        else:
            values = get(row.find('pmc-events'))
            if values is None and row[-1].tag == 'sentinel':
                ignored += 1
                continue
            samples.append([at, cpu, *map(int, values.text.split())])
    result = dict(program=app.name, sha256=sha(app), kind=kind, ignored=ignored,
                  attributes=attributes, samples=samples)
    if kind == 'pc':
        result['ranges'] = ranges(app.read_bytes())
    summarize(result)
    return result


def summarize(record):
    samples, kind = record['samples'], record['kind']
    if len(samples) < 100:
        raise ValueError('Too few target samples')
    if kind == 'pc':
        weights = collections.Counter()
        for _, _, w, pc in samples:
            if w < 0 or pc < -2:
                raise ValueError('Invalid cycle sample')
            label = 'other' if pc == -1 else 'kernel' if pc == -2 else 'program'
            for start, end, stage in record['ranges']:
                if start <= pc < end:
                    label = stage
                    break
            weights[label] += w
        if not weights['increment']:
            raise ValueError('No samples from the target pair loop')
        return dict(weights)
    names = FIXED + EVENTS[kind]
    if any(len(s) != len(names)+2 or min(s[2:]) < 0 for s in samples):
        raise ValueError('Unexpected counter values')
    data = dict(zip(names, [sum(col) for col in list(zip(*samples))[2:]]))
    if not all(data[k] for k in FIXED):
        raise ValueError('Instruments returned no events')
    return data


def capture(work, data, answer, app, kind, stem, config):
    location = work / stem
    # A failed record or export has no completed JSON. Keep the original
    # artifacts and start a new attempt on resume, even after a timeout.
    attempts = 0
    while location.exists():
        attempts += 1
        location = work / f'{stem}-retry{attempts}'
    location.mkdir()
    trace, result = location / 'app.trace', location / 'plan.bin'
    toc, xml = location / 'toc.xml', location / 'samples.xml'
    options = location / 'options.json'
    options.write_text(json.dumps(config))
    instrument = ['--template', 'CPU Profiler'] if kind == 'pc' else ['--instrument', 'CPU Counters']
    schema = 'cpu-profile' if kind == 'pc' else 'counters-profile'
    warm = []
    for _ in range(5):
        with data.open('rb') as f:
            p = subprocess.run([work / 'fixed', app], stdin=f, capture_output=True, check=True, timeout=90)
        if p.stdout != answer:
            raise ValueError('Incorrect warm-up')
        warm.append(json.loads(p.stderr))
        if len(warm) >= 2 and not warm[-1]['diskio_bytesread'] and warm[-1]['major_faults'] <= 2:
            break

    def trace_command(*args):
        p = subprocess.run(['xcrun', 'xctrace', *args], capture_output=True, timeout=480)
        with (location / 'log').open('ab') as f:
            f.write(p.stdout + p.stderr)
        if p.returncode:
            raise RuntimeError((p.stdout + p.stderr)[-512:])

    trace_command('record', *instrument, '--recording-options', options, '--no-prompt',
                  '--time-limit', '20s', '--output', trace, '--launch', '--',
                  work / 'launch', app, data, result)
    if result.read_bytes() != answer:
        raise ValueError('Incorrect traced output')
    trace_command('export', '--input', trace, '--toc', '--output', toc)
    trace_command('export', '--input', trace, '--xpath',
                  f'//trace-toc/run/data/table[@schema="{schema}"]', '--output', xml)
    record = parse(app, kind, toc, xml)
    record.update(warmups=warm, output_sha256=sha(result), incomplete_attempts=attempts)
    return record
