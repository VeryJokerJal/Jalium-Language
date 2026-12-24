"""Build the original archive workload, controls and C competitors."""
import hashlib
import json
import random
import statistics
import subprocess
import sys
from pathlib import Path
from variants import extra_flags, retire_flags, with_peers, with_retirement

sys.dont_write_bytecode = True
BASE = Path(__file__).resolve().parent
_previous_path = sys.path[:]
sys.path.insert(0, str(BASE.parent / 'stages'))
from build import PROJECT, HERE, STAGES, FLAGS, PANEL_FLAGS, compile_c, fusion, jal, once, run, sha
import confirm
import corpus
import loads
sys.path[:] = _previous_path

SEED = 248619
WARMUPS = 2
SCREEN = 11
BLOCKS = 6
TAGS = ('tools', 'sdk')
PRIOR = 'jal-prior'
SHARED = 'jal-shared'
TEAM = 'jal-team'
GROUPED = 'jal-grouped'
TUNED = 'jal-tuned'
NEW = 'jal-new'
CONTROLS = (PRIOR, SHARED, TEAM, GROUPED, TUNED, NEW)
C_FAMILIES = ('prior', 'pair', 'panel', 'delta', 'retire', 'group')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def capture(tag, work, existing):
    old = json.loads((HERE / f'fusion-{tag}.json').read_bytes())
    manifest = old['dataset']
    if existing:
        data = existing / (tag + '.bin')
        expected = (existing / (tag + '.ref')).read_bytes()
    else:
        data = work / (tag + '.bin')
        expected, actual = corpus.prepare(Path(old['root']), data)
        if actual != manifest:
            raise ValueError(f'Changed files in {tag}')
    confirm.verify_input(data, expected, manifest)
    if len(expected) != 1040 * len(manifest['members']):
        raise ValueError('Invalid reference length')
    (work / (tag + '.ref')).write_bytes(expected)
    return data, expected, old


def compilers(src):
    # Disable only page retirement, then restore the original job
    # directory, number of readers, group size and comparison threshold.
    tuned = once(src, 'lastUse = { mapped => armHistogramLastUse(at,outer,owner,index); 0; };',
                 'lastUse = 0;')
    grouped = tuned
    for new, old in [('2048*(16+1024)', '1024*(16+1024)'),
                     ('do armLiteral(17,0); do armLiteral(7,1048576);',
                      'do armLiteral(17,0); do armLiteral(7,4194304);'),
                     ('0x9140_2929', '0x9140_1929'), ('0x9140_2000', '0x9140_1000'),
                     ('0x7218_2c3f', '0x7218_343f'), ('0xf100_0c3f', '0xf100_083f'),
                     ('0x914c_0108', '0x9148_0108'),
                     ('do word32(0x7100_14bf); do word32(0x1a85_03e5);', 'do word32(0x1200_04a5);')]:
        grouped = once(grouped, new, old)
    team = grouped
    for site in ['do word32(0x1280_0008);', 'do armHistogramDeltaRange();',
                 'do armHistogramDeltaTag();', 'do armHistogramDeltaEnter();',
                 'compare = position(); do word32(0);\n    do word32(0x4e08_3c05);',
                 'finish = position(); do word32(0); do word32(0xd65f_03c0);',
                 'do armHistogramDeltaCompare(compare);']:
        replacement = site[site.rindex('do word32'):] if site.startswith(('compare', 'finish')) else ''
        team = once(team, site, replacement)
    team = once(team, 'armHistogramDeltaFinish(finish,normal);', 'normal;')
    team = once(team, 'do word32(0x2901_15a2);', 'do word32(0xb900_09a2);')
    shared = once(team, 'mapped = armHistogramMapped(owner);', 'mapped = false;')
    prior = once(shared, 'shared = armStreamSingle(owner) == at+10;', 'shared = false;')
    return {PRIOR: prior, SHARED: shared, TEAM: team, GROUPED: grouped, TUNED: tuned, NEW: src}


def setup(work, cc):
    # The old clock and launch boundary are unchanged. Emit two extra
    # wait4 fields only after both clock_gettime calls have completed.
    meter = (HERE.parent / 'community/meter.c').read_text()
    meter = once(meter, r'"%d %lld %ld\n", result, ns, usage.ru_maxrss',
                 r'"%d %lld %ld %ld %ld\n", result, ns, usage.ru_maxrss, usage.ru_minflt, usage.ru_majflt')
    (work / 'observe.c').write_text(meter)
    for name, file in [('observe', work / 'observe.c'), ('fixed', BASE / 'fixed.c'),
                       ('launch', BASE / 'launch.c'), ('roundtrip', HERE / 'roundtrip.c')]:
        run(cc, '-O2', '-Wall', '-Wextra', '-Werror', file, '-o', work / name)


def additions():
    # Vary the mapping, page scheduling, counter width, zero handling,
    # run detection, task size and unrolling independently of Jalium.
    for width in (8, 16):
        for mb in (1, 4):
            for unroll in (32, 64):
                for leaders in (0, 1, 2, 3):
                    sched = [f'-DLEADERS={leaders}', '-DSPAN=1048576']
                    common = ['-DIO=2', '-DPARALLEL=1', f'-DCHUNK={mb<<20}', *sched]
                    stripe = f'pair{width}-g{unroll}-{mb}m-l{leaders}'
                    yield stripe, 'pair', common + [f'-DPAIR_BITS={width}', f'-DGROUP={unroll}',
                                                    f'-DSTRIPES={unroll//2}']
                    # NEON panels always use 64-byte groups, with two
                    # additional choices for the full run comparison.
                    run_test = int(unroll == 64)
                    neon = f'panel{width}-r{run_test}-{mb}m-l{leaders}'
                    yield neon, 'panel', common + [f'-DWIDTH={width}', f'-DCHECK_RUN={run_test}']
    yield from extra_flags()
    yield from retire_flags()


def build(work, compiler, cc):
    # The first 40 variants use fusion.py's exact build, including
    # serial, read, concurrent pread, mmap and the hand-paired tables.
    original, source_hash = fusion.build(work, compiler, cc)
    programs = {}
    src = ''.join(p.read_text() for p in sorted((PROJECT / 'compiler/self').glob('*.jal')))
    if digest(src.encode()) != source_hash:
        raise ValueError('Compiler source changed')
    for name, rec in original.items():
        if name.startswith('c-'):
            unit = 'alternative.c' if 'translation_unit_sha256' in rec else 'plan.c'
            unit_file = (HERE if unit == 'plan.c' else work) / unit
            programs[name] = dict(rec, unit=unit, unit_sha256=sha(unit_file), family='prior')
    alt = (work / 'alternative.c').read_text()
    panels = once(alt, '#include "kernels.h"', '#include "panels.h"')
    (work / 'panels.h').write_bytes((STAGES / 'panels.h').read_bytes())
    (work / 'panels.c').write_text(panels)
    for name, opts in PANEL_FLAGS.items():
        info = compile_c(work, cc, name, work / 'panels.c', FLAGS + opts)
        programs[name] = dict(info, family='prior')
    plan = (HERE / 'plan.jal').read_bytes()
    for name, source in compilers(src).items():
        tool = compiler if name == NEW else work / (name + '-compiler')
        if name != NEW:
            jal(compiler, source.encode(), tool)
        image = jal(tool, plan, work / name)
        programs[name] = dict(sha256=digest(image), compiler_sha256=sha(tool),
                              source_sha256=digest(plan), target='Rm', family='jal')
    history = json.loads((STAGES / 'measurements.json').read_bytes())['programs']
    for name, info in programs.items():
        if info['family'] == 'prior' or name == PRIOR:
            key = NEW if name == PRIOR else name
            if info['sha256'] != history[key]['sha256']:
                raise ValueError(f'Historical image changed {key}')
    (work / 'schedule.h').write_bytes((BASE / 'schedule.h').read_bytes())
    (work / 'delta.h').write_bytes((BASE / 'delta.h').read_bytes())
    (work / 'finish.h').write_bytes((BASE / 'finish.h').read_bytes())
    for group, unit in [('pair', alt), ('panel', panels)]:
        unit = once(unit, 'PROT_READ,MAP_PRIVATE', 'PROT_READ,MAP_SHARED')
        unit = once(unit, '    resident_count(data+i,hi-i,job->count);',
                    '    prepare_pages(data,bytes,rank,i,hi);\n    resident_count(data+i,hi-i,job->count);')
        (work / (group + '.c')).write_text('#include "schedule.h"\n' + unit)
    delta = with_peers((work / 'panel.c').read_text(), (work / 'panels.h').read_text(), once)
    (work / 'delta.c').write_text(delta)
    (work / 'retire.c').write_text(with_retirement((work / 'panel.c').read_text(), once))
    (work / 'group.c').write_text(with_retirement(delta, once))
    for suffix, family, opts in additions():
        name = 'c-shared-' + suffix
        info = compile_c(work, cc, name, work / (family + '.c'), FLAGS + opts)
        programs[name] = dict(info, family=family)
    setup(work, cc)
    return programs, src


def trial(work, name, data, answer):
    with data.open('rb') as fd:
        result = subprocess.run([work / 'observe', work / name], stdin=fd, capture_output=True,
                                timeout=90, check=True)
    status, ns, rss, minor, major = map(int, result.stderr.split())
    if status or result.stdout != answer or min(ns, rss) <= 0:
        raise ValueError(f'Failed {name} with status {status}, {len(result.stdout)} output bytes')
    return dict(program=name, ns=ns, rss=rss, minor=minor, major=major)


def medians(rows):
    return {p['program']: statistics.median(q['ns'] for row in rows for q in row
                                         if p['program'] == q['program']) for p in rows[0]}


def winners(programs, rows):
    times = medians(rows)
    by_time = sorted(times, key=lambda k: (times[k], k))
    families = [next(k for k in by_time if programs[k]['family'] == f) for f in C_FAMILIES]
    other = [k for k in by_time if k not in CONTROLS and k not in families]
    return list(CONTROLS) + families + other[:8-len(families)]


def screening(names, rng):
    for _ in range(WARMUPS + SCREEN):
        row = sorted(names)
        rng.shuffle(row)
        yield row


def balanced(names, rng):
    # Even-sized Williams design. Each slot and ordered predecessor
    # occurs once per block. Randomize both labels and row order.
    yield list(names)
    yield names[::-1]
    n = len(names)
    if n % 2:
        raise ValueError('An even number of finalists is required')
    shifts = [0] + [(i+1)//2 if i % 2 else -i//2 for i in range(1, n)]
    for _ in range(BLOCKS):
        labels, order = list(names), list(range(n))
        rng.shuffle(labels)
        rng.shuffle(order)
        for i in order:
            yield [labels[(i+j) % n] for j in shifts]


def measure(work, programs, data, answer, tag):
    rng = random.Random(SEED + TAGS.index(tag))

    def timed(order):
        return [trial(work, k, data, answer) for k in order]

    sweep = []
    for i, row in enumerate(screening(programs, rng)):
        sweep.append(timed(row))
        print(tag, 'screen', i + 1, flush=True)
    selected = winners(programs, sweep[WARMUPS:])
    for k in selected:
        if sha(work / k) != programs[k]['sha256']:
            raise ValueError(f'Finalist changed {k}')
    print(tag, 'frozen', selected, flush=True)
    fixed = [timed(row) for row in balanced(selected, rng)]
    print(tag, 'confirmed', medians(fixed[WARMUPS:]), flush=True)
    return dict(warmups=sweep[:WARMUPS], screen=sweep[WARMUPS:], finalists=selected,
                confirmation_warmups=fixed[:WARMUPS], confirmation=fixed[WARMUPS:])
