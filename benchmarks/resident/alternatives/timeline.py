#!/usr/bin/env python3
"""Trace actual callback overlap in the full archive planner. Never use these runs for speed ratios."""
import argparse
from collections import Counter
from functools import lru_cache
from itertools import groupby
from pathlib import Path
import random
import re
import statistics as stats
import struct
import sys
import time
import tempfile
import subprocess

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent/'counters'))
import bench
import compact
import run
from method import require, TAGS

SEED = 187042
ROUNDS = 25
MiB = 1 << 20
NAMES = ('released','no-advice','compact','bounded','spread')
ROLES = ('single','leader','follower','small')
once = bench.once


def primary():
    path = HERE.parent/'counters/measurements.json.gz'
    if not path.exists():
        path = HERE.parents[2]/'lab/final3/measurements.json.gz'
    return run.read_json(path)


@lru_cache(None)
def emit(code):
    with tempfile.TemporaryDirectory(prefix='jalium-time-code-') as tmp:
        output = Path(tmp)/'snippet.o'
        bench.run('clang','-mcpu=native','-x','assembler','-c','-o',output,'-',
                  input=('.text\n'+code+'\n').encode())
        dump = bench.run('xcrun','llvm-objdump','-d',output).decode()
        encodings = re.findall(r'\w+: ([0-9a-f]{8})\s', dump)
        require(len(encodings) == len(code.strip().splitlines()), 'Encoding length')
        return ''.join(f'    do word32(0x{s});\n' for s in encodings)


# In addition to the standard 0x20a040 bytes after the dispatch context,
# reserve a header and 2048 64-byte records. The timestamps all use the
# same user-accessible virtual counter. No syscall is made by the timer in
# any callback. Only offsets relative to the input and dispatch are kept.
TICK = 'isb\nmrs x15,cntvct_el0\nisb\n'
BEFORE = '''add x10,x9,#0x20b,lsl #12
str x0,[x10]
''' + TICK + 'str x15,[x10,#8]'
AFTER = TICK + '''ldr x1,[sp,#24]
add x1,x1,#0x20b,lsl #12
str x15,[x1,#16]
ldr x2,[x1]
add x2,x2,#1
lsl x2,x2,#6
mov x0,#2
mov x16,#4
svc #0x80'''
# X0 and X1 are callback arguments, even when a follower has no
# counting work. A stack pair keeps those original values across the
# worker and retirement code which can visit several peers.
RECORD = '''add x10,x0,#0x20b,lsl #12
add x10,x10,x1,lsl #6
'''
ENTER = '''stp x0,x1,[sp,#-16]!
''' + TICK + RECORD + '''stp x1,x15,[x10,#64]
add x11,x0,#64
add x11,x11,#2,lsl #12
add x11,x11,x1,lsl #4
ldp x6,x7,[x11]
ldr x5,[x0,#32]
sub x6,x6,x5
stp x6,x7,[x10,#104]
str xzr,[x10,#120]'''
READY = TICK + RECORD + 'str x15,[x10,#80]'
COUNTED = TICK + '''add x10,x12,#0x20b,lsl #12
add x10,x10,x9,lsl #6
str x15,[x10,#88]'''
FINISH = TICK + 'ldp x0,x1,[sp],#16\n' + RECORD + 'str x15,[x10,#96]'
CLAIM = '''add x3,x12,#0x20b,lsl #12
add x3,x3,x13,lsl #6
lsr x4,x5,#0
add x4,x4,#1
str x4,[x3,#120]'''


def policies():
    base = ''.join(p.read_text() for p in sorted((bench.PROJECT/'compiler/self').glob('*.jal')))
    low = compact.transform(base)
    def pairs(s):
        a = s.index('armHistogramPairs() = {')
        b = s.index('\n}', a)+2
        return s[a:b]
    bounded = once(low, pairs(low), pairs(base))
    spread = once(base, pairs(base), pairs(low))
    marker = 'armHistogramResetPages() = {'
    spread = once(spread, marker, (HERE/'compact.jal').read_text()+'\n'+marker)
    return {'released':base, 'no-advice':once(base,'when mapped { do armHistogramAdvise(); }',''),
            'compact':low, 'bounded':bounded, 'spread':spread}


def trace(source, policy):
    source = once(source,'area+4160+512*16+2048*(16+1024);',
                  'area+4160+512*16+2048*(16+1024)+135168;')
    a = source.index('armHistogramBatch(outer,owner,area,direct,at) = {')
    b = source.index('\n}', a)
    body = source[a:b]
    call = '    do word32(0xd63f_0200);'
    body = once(body, call, emit(BEFORE)+call+'\n'+emit(AFTER))
    site = '    do word32(0x9101_0000); do word32(0x9140_0800);'
    body = once(body, site, emit(READY)+site)
    source = source[:a]+body+source[b:]
    label = 'armHistogramRetire(count) = {'
    a = source.index(label)
    b = source.index('\n}', a)
    body = once(source[a:b], label, label+'\n'+emit(ENTER))
    end = '    word32(0xd65f_03c0);'
    body = once(body, end, emit(FINISH)+end)
    restored = '    do word32(0xa941_27ec); do word32(0xa8c2_7bfd);'
    body = once(body, restored, restored+'\n'+emit(COUNTED))
    source = source[:a]+body+source[b:]
    if policy in ('compact','bounded'):
        site = '    do word32(0xaa06_03e0); do word32(0xcb06_0161); do word32(0xd280_0970);'
        source = once(source, site, emit(CLAIM)+site)
    return source


def build(work, reference, lab=None):
    work.mkdir()
    app = (HERE.parent/'plan.jal').read_bytes()
    result = {}
    compiler = bench.PROJECT/'bin/jalc'
    require(bench.sha(compiler) == reference['compiler_sha256'], 'Unexpected compiler')
    for k, src in policies().items():
        pair = {}
        for debug in (False, True):
            code = trace(src,k) if debug else src
            stem = ('time-' if debug else 'plain-')+k
            tool = work/(stem+'-compiler')
            bench.jal(compiler, code.encode(), tool)
            bench.jal(tool, app, work/stem)
            pair[stem] = dict(source=bench.digest(code.encode()), compiler=bench.sha(tool),
                              plan=bench.sha(work/stem))
        result[k] = pair
    require(result['released']['plain-released']['plan'] ==
            reference['programs']['jal-new']['sha256'], 'Baseline')
    if lab:
        for policy, name in [('compact', compact.NAME),('bounded','Jflow16l3g8s3b1f0'),
                             ('spread','byte64k160x0r1s0')]:
            require(bench.sha(lab/name) == result[policy]['plain-'+policy]['plan'], policy)
    return result


def read(work,k,inp,ref):
    with inp.open('rb') as f:
        start = time.monotonic_ns()
        proc = subprocess.run([work/('time-'+k)],stdin=f,capture_output=True,timeout=60,check=True)
        elapsed = time.monotonic_ns() - start
    require(proc.stdout == ref and len(proc.stderr) >= 64, 'Incorrect output or missing timestamps '+k)
    n, origin, final = struct.unpack_from('<3Q',proc.stderr)
    require(0 < n <= 2048 and len(proc.stderr) == (n+1)*64, 'Callback record length')
    jobs = []
    for rank, row in enumerate(struct.iter_unpack('<8Q',proc.stderr[64:])):
        index, a, b, c, d, offset, spec, claim = row
        require(rank == index and origin <= a <= b <= c <= d <= final, 'Timestamp order '+k)
        jobs.append([a-origin,b-origin,c-origin,d-origin,offset,spec & 0xffffffff,spec>>32,claim])
    return dict(program=k, elapsed_ns=elapsed, ticks=final-origin, jobs=jobs)


def sequence():
    rng = random.Random(SEED)
    for tag in TAGS:
        for i in range(ROUNDS+2):
            order = list(NAMES)
            rng.shuffle(order)
            for k in order:
                yield tag, i, k


def record(work, lab, inputs, path):
    ref = primary()
    freq = int(bench.run('sysctl','-n','hw.tbfrequency'))
    require(ref['environment'] == run.environment('clang'), 'Changed hardware or tools')
    images = build(work, ref, lab)
    data = {tag: bench.capture(tag,work,inputs)[:2] for tag in TAGS}
    doc = dict(start=run.now(), environment=ref['environment'], frequency=freq,
               programs=images, output={tag: bench.digest(val[1]) for tag,val in data.items()},
               data={tag: ref['datasets'][tag]['dataset']['data_sha256'] for tag in TAGS}, rows=[])
    for tag, i, k in sequence():
        entry = read(work,k,*data[tag])
        doc['rows'].append([tag,i,entry])
    doc['end'] = run.now()
    run.write_json(path,doc)


def expected_jobs(manifest):
    # Rebuild boundaries from the original directory. Tails smaller than
    # 256 KiB have independent owners even in a candidate group.
    jobs = []
    offset = 0
    prev, followers = None, 0
    for m in manifest['members']:
        n = m['bytes']
        key = n if (n & (MiB-256)) == 0 else n & ~255
        followers = followers+1 if key == prev and followers < 4 else 0
        count = (n+MiB-1)//MiB
        if followers:
            for idx in range(len(jobs)-followers*count, len(jobs)-(followers-1)*count):
                jobs[idx][2] = (followers<<16) | count
        for pos in range(0,n,MiB):
            jobs.append([offset+pos,min(MiB,n-pos),followers])
        offset += n
        prev = key
    require(offset == 1<<30, 'Payload size')
    return jobs


def role(n, tag):
    if n < 1 << 18:
        return 'small'
    if tag >> 16:
        return 'leader'
    return 'follower' if tag else 'single'


def analyze(sample, expected, freq):
    t = sample['ticks']
    jobs = sample['jobs']
    policy = sample['program']
    require(0 < t and t*10**9 <= sample['elapsed_ns']*freq, 'Virtual counter duration')
    require([v[4:7] for v in jobs] == expected, 'Measured directory '+policy)
    intervals = []
    duration = Counter()
    roles = Counter()
    claims = []
    hints = []
    owners = {}
    for i, (arrival, ready, done, finish, pos, n, tag, claim) in enumerate(jobs):
        require(0 <= arrival <= ready <= done <= finish <= t, 'Timestamp order')
        r = role(n,tag)
        roles[r] += 1
        if r == 'leader':
            for j in range(1,(tag>>16)+1):
                member = i+j*(tag&65535)
                require(member not in owners, 'Repeated follower')
                owners[member] = i
        duration[r] += done-ready
        if policy in ('released','spread') and i < 3:
            hints.append((arrival,ready))
        if claim:
            require(policy in ('compact','bounded') and
                    0 <= claim-1 < min(1024, (pos>>20)+16), 'Invalid advice range')
            claims.append(claim-1)
            hints.append((arrival,ready))
        for left,right,label in [(arrival,ready,0),(ready,done,1),(done,finish,2)]:
            if right > left:
                intervals.append((left,label,1))
                intervals.append((right,label,-1))
                duration[label] += right-left
    require(set(owners) == {i for i,job in enumerate(jobs) if role(*job[5:7]) == 'follower'},
            'Follower assignments')
    require(sorted(claims) == list(range(0, len(claims)*8, 8)), 'Advice claims')
    if policy in ('bounded', 'compact'):
        require(claims, 'Missing bounded advice')
    # Count simultaneous callback intervals. They include preemption and
    # page faults. No CPU utilization or bus traffic is inferred.
    active = [0,0,0]
    last = 0
    wall = Counter()
    for here,changes in groupby(sorted(intervals),key=lambda v:v[0]):
        delta = here-last
        wall[tuple(active)] += delta
        for _,idx,step in changes:
            active[idx] += step
        require(min(active) >= 0, 'Negative callback count')
        last = here
    wall[tuple(active)] += t-last
    require(not any(active) and sum(wall.values()) == t, 'Interval union')
    for i in range(3):
        require(duration[i] == sum(level[i]*d for level,d in wall.items()), 'Area check')
    def ms(x):
        return x*1000/freq
    def total(rule):
        return ms(sum(v for (a,c,r),v in wall.items() if rule(a,c,r)))
    largest = max(jobs,key=lambda row:row[2])
    result = dict(ms=ms(t),start=ms(min(row[0] for row in jobs)),
                  return_gap=ms(t-max(row[3] for row in jobs)),
                  count_union=total(lambda a,c,r:c>0), overlap=total(lambda a,c,r:a>0 and c>0),
                  count_8plus=total(lambda a,c,r:c>=8), count_12plus=total(lambda a,c,r:c>=12),
                  average_count=duration[1]/t, average_concurrent=sum(duration[i] for i in range(3))/t,
                  last_count_end=ms(largest[2]), after_last_count=ms(t-largest[2]),
                  advice_task_ms=ms(duration[0]), count_task_ms=ms(duration[1]),
                  retire_task_ms=ms(duration[2]), last_hint=ms(max((b for a,b in hints),default=0)),
                  hints=len(hints), retired_tail=total(lambda a,c,r:c==0 and r>0),
                  single_task_ms=ms(duration['single']), leader_task_ms=ms(duration['leader']),
                  follower_task_ms=ms(duration['follower']), small_task_ms=ms(duration['small']))
    return result


def validate(doc, lab=None):
    ref = primary()
    require(doc['environment']==ref['environment'] and doc['frequency']==24000000, 'Environment')
    require(tuple(doc['programs'])==NAMES, 'Policies')
    for k,v in doc['programs'].items():
        require(set(v) == {'time-'+k,'plain-'+k}, 'Builds')
        if lab:
            for name, build_record in v.items():
                for suffix,key in [('', 'plan'),('-compiler','compiler')]:
                    require(bench.sha(lab/'timelines'/(name+suffix)) == build_record[key], name)
    require(doc['programs']['released']['plain-released']['plan'] ==
            ref['programs']['jal-new']['sha256'], 'Baseline')
    answer = {}
    descriptors = {}
    for tag in TAGS:
        data = ref['datasets'][tag]['dataset']
        require(doc['output'][tag] == data['output_sha256'] and
                doc['data'][tag] == data['data_sha256'], 'Input '+tag)
        j = descriptors[tag] = expected_jobs(data)
        answer[tag] = dict(descriptors=len(j), roles=dict(Counter(role(n,g) for off,n,g in j)),
                           metrics={k:[] for k in NAMES})
    rows = list(sequence())
    require(len(rows) == len(doc['rows']), 'Missing timeline')
    total = 0
    for (tag,i,k),(key,turn,row) in zip(rows, doc['rows']):
        require((tag,i,k)==(key,turn,row['program']), 'Order')
        result = analyze(row,descriptors[tag],doc['frequency'])
        total += len(row['jobs'])
        if i>=2:
            answer[tag]['metrics'][k].append(result)
    print('OK', len(rows), 'full applications and', total, 'callback timelines including warm-ups')
    for tag in TAGS:
        for k, values in answer[tag]['metrics'].items():
            require(len(values)==ROUNDS, 'Repetitions')
            m = {name:stats.median(row[name] for row in values) for name in values[0]}
            answer[tag]['metrics'][k] = m
            print(tag,k,'ms',round(m['ms'],3),'active counters',round(m['average_count'],3),
                  'last advice',round(m['last_hint'],3),'after last count',round(m['after_last_count'],3))
    return answer


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--source',type=Path,default=HERE/'timeline.json.gz')
    ap.add_argument('--record',type=Path,help='New directory for instrumented images')
    ap.add_argument('--lab',type=Path)
    ap.add_argument('--inputs',type=Path)
    ap.add_argument('--rebuild',action='store_true')
    ap.add_argument('--json',type=Path)
    args = ap.parse_args()
    lab = args.lab.resolve() if args.lab else None
    if args.record:
        require(not args.source.exists(),'Use a new recording path')
        record(args.record.resolve(),lab,args.inputs,args.source)
    doc = run.read_json(args.source)
    if args.rebuild:
        with tempfile.TemporaryDirectory(prefix='jal-timeline-') as d:
            require(build(Path(d)/'images',primary(),lab)==doc['programs'],'Rebuild')
    report = validate(doc,lab)
    if args.json:
        run.write_json(args.json,report)


if __name__=='__main__':
    main()
