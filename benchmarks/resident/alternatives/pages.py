#!/usr/bin/env python3
"""Compare page-fault, translation and complete process costs at fixed input size."""
from contextlib import contextmanager
from pathlib import Path
import argparse
import statistics as st
import struct
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'counters'))
import apple
import bench
import compact
import eventmap
import fold
import fold_checks
import method
import run
import timeline
import verify
import vm
from method import require, TAGS, CURRENT

SEED = 975226
MiB = 1 << 20
NEW = list(vm.JOBS)+['C'+k[1:] for k in vm.JOBS]
PAGE = ['L1D_TLB_MISS_NONSPEC','L1D_TLB_FILL','L2_TLB_MISS_DATA',
        'MMU_TABLE_WALK_DATA','PL2_CACHE_ACCESS_MMU','PL2_CACHE_MISS_MMU']
SENSORS = [CURRENT,'Jvmplain','Jvmadvice','Jvmwire','Jvmown','Jvmfault']


@contextmanager
def events():
    original = apple.EVENTS
    apple.EVENTS = dict(page=PAGE, stalls=original['stalls'])
    try:
        yield
    finally:
        apple.EVENTS = original


def controls():
    # Every policy is timed. Add the four principal C winners plus all
    # fastest C programs from each prior confirmation. Balance requires
    # even roster size. Include both fastest new compaction methods.
    trial = run.read_json(HERE/'reduction.json.gz')
    known, _ = fold.references()
    names = [k for k in known if k!='lead8a8n1s1']
    recent = []
    for basename in ('fold','reduction'):
        d = run.read_json(HERE/(basename+'.json.gz'))['confirmation']
        for tag in TAGS:
            vals = method.stats(v for row in d['datasets'][tag]['rows'][2:] for v in row)
            name = min((k for k in vals if verify.is_c(k)), key=lambda k:(vals[k]['ms'],k))
            if name not in names:
                names.append(name)
            if basename=='reduction':
                recent.append(name)
                best = min((k for k in vals if k.startswith('Jerase')),key=lambda k:(vals[k]['ms'],k))
                if best not in names:
                    names.append(best)
    if len(names)%2:
        names.append('lead8a8n1s1')
    hashes = trial['programs']['hashes']
    return {k:hashes[k] for k in names},list(dict.fromkeys(SENSORS+recent))


def expected(manifest, spec):
    team, local, _ = spec
    rows = []
    if team!='none':
        rows.extend([i*MiB,MiB,i%3,0] for i in range(1024))
    if local!='none':
        jobs = timeline.expected_jobs(manifest)
        for i,(_,n,tag) in enumerate(jobs):
            kind = timeline.role(n,tag)
            if kind=='follower':
                continue
            for j in range(1+((tag>>16) if kind=='leader' else 0)):
                pos,size,_ = jobs[i+j*(tag&65535)]
                lo,hi = (pos+16383)&~16383,(pos+size)&~16383
                if hi>lo:
                    rows.append([lo,hi-lo,i,1])
    return sorted(rows)


def check_units(registry,lab=None):
    require(list(registry)==NEW,'Page build order')
    if not lab:
        return
    for k,r in registry.items():
        require(bench.sha(lab/k)==r['sha256'],k)
        if k in vm.JOBS:
            require(bench.sha(lab/(k+'.s'))==r['assembly'] and
                    bench.sha(lab/(k+'-compiler'))==r['compiler'],k)
            if 'diagnostic' in r:
                require(bench.sha(lab/(k+'-pages'))==r['diagnostic'],k)
        else:
            require(bench.sha(lab/(k+'.c'))==r['source'] and
                    r['flags'][:len(bench.FLAGS)]==list(bench.FLAGS),k)


def probes(lab, inputs, registry):
    rows = {}
    with tempfile.TemporaryDirectory(prefix='jal-page-probe-') as folder:
        for tag in TAGS:
            inp,answer,_ = bench.capture(tag,Path(folder),inputs)
            measured = rows[tag] = {}
            for k,spec in vm.JOBS.items():
                if 'diagnostic' not in registry[k]:
                    continue
                with inp.open('rb') as stream:
                    p = subprocess.run([lab/(k+'-pages')], stdin=stream,capture_output=True,timeout=90)
                require(not p.returncode and p.stdout==answer,(tag,k,p.returncode,len(p.stdout)))
                measured[k] = sorted(list(v) for v in struct.iter_unpack('<4Q',p.stderr))
    return rows


def verify_ranges(primary, records):
    report = {}
    for tag in TAGS:
        data = report[tag] = {}
        require(set(records[tag])=={k for k,v in vm.JOBS.items() if v[:2]!=('none','none')},tag)
        for k,rows in records[tag].items():
            require(rows==expected(primary['datasets'][tag]['dataset'],vm.JOBS[k]), (tag,k,'Page owners'))
            data[k] = {kind:dict(calls=sum(v[3]==slot for v in rows),
                                 bytes=sum(v[1] for v in rows if v[3]==slot))
                       for slot,kind in enumerate(('team','local'))}
        print('OK',tag,len(data),'page probes',data['Jvmown']['local'],flush=True)
    return report


def replay(lab,inputs,registry):
    fold_checks.check(lab,NEW)
    fold.replay(lab,inputs,registry,variants=vm.JOBS,make_source=vm.source)
    rows = probes(lab,inputs,registry)
    verify_ranges(timeline.primary(),rows)
    return rows


def prepare(lab):
    path = lab/'vm.json'
    if not path.exists():
        run.write_json(path,vm.build(lab,lab))
    items = run.read_json(path)
    check_units(items,lab)
    return items


def record(lab, source):
    sys.path.insert(0,str(lab))
    import study
    primary = timeline.primary()
    require(study.t==lab and study.official==primary and
            run.environment('clang')==primary['environment'], 'Changed environment')
    for tag in TAGS:
        study.data(tag)
    previous,sensors = controls()
    require(study.sources(previous)==previous,'Changed control')
    registry = prepare(lab)
    names = list(previous)+NEW
    builds = study.sources(names)
    trace = lab/'vm-ranges.json.gz'
    if not trace.exists():
        run.write_json(trace,replay(lab,lab,registry))
    verify_ranges(primary,run.read_json(trace))
    print('Programs',names,'PMU',sensors,flush=True)
    if not (lab/'vm-trial.json.gz').exists():
        study.newtime(names,'vm-trial',SEED)
    if not (lab/'vm-fixed.json.gz').exists():
        study.fixed(names,'vm-fixed')
    with events():
        catalog=eventmap.catalog()
        eventmap.verify(catalog)
        configs={k:v for k,v in apple.configurations().items() if k in apple.EVENTS}
        before=study.original
        try:
            study.original = dict(before,configs=configs)
            study.profile(sensors,'vm',groups=tuple(apple.EVENTS))
        finally:
            study.original=before
    pmu = study.readfile('vm-profiles')
    pmu['configs'] = configs
    require(study.sources(names)==builds,'Programs changed')
    doc = dict(environment=primary['environment'],compiler=primary['compiler_sha256'],
               inputs={t:{k:d['dataset'][k] for k in ('data_sha256','output_sha256')}
                       for t,d in primary['datasets'].items()},
               programs=dict(hashes=builds,registry=registry),ranges=run.read_json(trace),
               confirmation=study.readfile('vm-trial'),fixed=study.readfile('vm-fixed'),
               profiles=pmu,events=catalog,reference_sha256=bench.sha(lab/'vm-fixed.json.gz'))
    run.write_json(source,doc)


def validate(doc,lab=None):
    ref=timeline.primary()
    require(doc['environment']==ref['environment'] and
            doc['compiler']==ref['compiler_sha256'],'Different compiler')
    for tag in TAGS:
        for key in ('data_sha256','output_sha256'):
            require(doc['inputs'][tag][key]==ref['datasets'][tag]['dataset'][key],key)
    previous, sensors=controls()
    reg=doc['programs']['registry']
    check_units(reg,lab)
    require(doc['programs']['hashes']=={**previous,**{k:v['sha256'] for k,v in reg.items()}},'VM builds')
    if lab:
        for k,h in previous.items():
            require(bench.sha(lab/k)==h,k)
        fixed=lab/'vm-fixed.json.gz'
        require(bench.sha(fixed)==doc['reference_sha256'] and run.read_json(fixed)==doc['fixed']
                and run.read_json(lab/'vm.json')==reg, 'Reference')
    regions=verify_ranges(ref,doc['ranges'])
    names = list(previous)+NEW
    out=verify.check_schedule(doc,{},[('confirmation',names,SEED)])
    out.update(verify.check_fixed(doc,[('fixed','confirmation')]))
    for tag in TAGS:
        rows=doc['confirmation']['datasets'][tag]['rows'][2:]
        for k,v in out['confirmation'][tag]['metrics'].items():
            v['minor']=st.median(x['minor'] for row in rows for x in row if x['program']==k)
    with events():
        eventmap.verify(doc['events'])
        out['profiles']=verify.check_profiles(doc,sensors,tuple(apple.EVENTS))
    out.update(sensors=sensors,controls=list(previous),ranges=regions)
    return out


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--record',action='store_true')
    parser.add_argument('--rebuild',action='store_true')
    parser.add_argument('--replay',action='store_true')
    parser.add_argument('--source',type=Path,default=HERE/'pages.json.gz')
    parser.add_argument('--json',type=Path)
    parser.add_argument('--lab',type=Path)
    parser.add_argument('--inputs',type=Path)
    args=parser.parse_args()
    lab=args.lab.resolve() if args.lab else None
    if args.record:
        require(lab and not args.source.exists(), 'New measurement path and lab required')
        record(lab,args.source)
    doc=run.read_json(args.source)
    report=validate(doc,lab)
    if args.rebuild:
        require(lab, 'Lab required')
        with tempfile.TemporaryDirectory(prefix='jal-vm-build-') as tmp:
            require(vm.build(lab,Path(tmp))==doc['programs']['registry'],'VM reconstruction')
    if args.replay:
        require(lab and replay(lab,args.inputs,doc['programs']['registry'])==doc['ranges'],'VM replay')
    for tag,r in report['confirmation'].items():
        print(tag,r['fastest_c'],r['ratio'],r['interval'])
        for k,v in sorted(r['metrics'].items(),key=lambda pair:pair[1]['ms']):
            print(tag,k,v['ms'],'ms',round(v['rss'],2),'MiB',v['minor'],'minor')
    if args.json:
        run.write_json(args.json,report)
