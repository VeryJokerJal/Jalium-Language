#!/usr/bin/env python3
"""Measure register compaction against the preceding full-application winners."""
import argparse
import json
from pathlib import Path
import struct
import subprocess
import sys
import tempfile

sys.dont_write_bytecode=True
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'counters'))
import bench
import erase
import fold
import fold_checks
import method
import phases
import run
import timeline
import verify
from method import require, TAGS, CURRENT

JOBS = dict(erase.cases())
NATIVE_C = {'C'+k[1:]:v for k,v in JOBS.items()}
NEW = list(JOBS)+list(NATIVE_C)
SEED = 819843
GROUPS = ('memory','stalls')


def reference():
    # Repeat all controls used for the folded pair study, including previous
    # C winners. Include its best measured new C and new Jalium as well.
    ref = run.read_json(HERE/'fold.json.gz')
    stats = run.read_json(HERE/'fold-summary.json')
    kept,sensors = fold.references()
    require(list(kept)==stats['controls'],'Controls')
    names = list(kept)
    for tag in TAGS:
        rows=ref['confirmation']['datasets'][tag]['rows'][2:]
        m=method.stats(e for row in rows for e in row)
        c=min((k for k in m if verify.is_c(k)),key=lambda k:(m[k]['ms'],k))
        require(c==stats['confirmation'][tag]['fastest_c'],'Previous C winner')
        names.append(c)
        for prefix in ('Jfold','Cfold'):
            names.append(min((k for k in m if k.startswith(prefix)),key=lambda k:(m[k]['ms'],k)))
    return {k:ref['programs']['hashes'][k] for k in names}


def check_units(registry,lab=None):
    require(list(registry)==NEW,'Roster')
    if not lab:
        return
    for k,r in registry.items():
        require(bench.sha(lab/k)==r['sha256'], k)
        if k in JOBS:
            require(bench.sha(lab/(k+'.s'))==r['assembly'] and
                    bench.sha(lab/(k+'-visited'))==r['probe'],k)
        else:
            require(bench.sha(lab/(k+'.c'))==r['source'] and
                    r['flags'][:len(bench.FLAGS)]==list(bench.FLAGS), k)


def choose(controls, scores):
    # Take the best worst-case time for each of the five network shapes
    # in both languages. Keep two no-compaction controls. Fill remaining
    # places from the two datasets in turn, independently of confirmation.
    def loss(k):
        return max(scores[t][k]['ms']/scores[t][CURRENT]['ms'] for t in TAGS)
    names = list(controls)
    for methods in (JOBS, NATIVE_C):
        for shape in range(6):
            names.append(min((k for k,s in methods.items() if s[0]==shape),key=lambda k:(loss(k),k)))
    require(len(names)<=32,'Too many controls')
    for i in range(32-len(names)):
        tag=TAGS[i%2]
        names.append(min((k for k in NEW if k not in names),key=lambda k:(scores[tag][k]['ms'],k)))
    sensors=[CURRENT,'byte64k160x0r1s0']
    sensors.extend(min((k for k in names if k in adj and adj[k][0]!=0),key=lambda k:(loss(k),k))
                   for adj in (JOBS,NATIVE_C))
    return names,sensors


def dispatches(dataset):
    phases.check_segments(dataset['diagnostic']['segments'],dataset['dataset'])
    small = {pos for pos,n,_ in timeline.expected_jobs(dataset['dataset']) if n<1<<18}
    items=[]
    # A short job uses the scalar histogram. A leader's unresolved
    # suffix uses the pair routine again if at least 256 bytes remain.
    for start,n,followers,_,_ in dataset['diagnostic']['segments']:
        if start not in small and (followers or n>=256):
            items.append([start,n,len(followers)])
    return items


def probes(lab,inputs):
    records={}
    with tempfile.TemporaryDirectory(prefix='jal-reduction-') as tmp:
        for tag in TAGS:
            path,answer,_=bench.capture(tag,Path(tmp),inputs)
            group=records[tag]={}
            for k in JOBS:
                with path.open('rb') as f:
                    p=subprocess.run([lab/(k+'-visited')],stdin=f,capture_output=True,timeout=90)
                require(not p.returncode and p.stdout==answer,('Count probe',k,tag,p.returncode))
                raw=list(struct.iter_unpack('<4Q',p.stderr))
                base=min(row[0] for row in raw)
                group[k]=sorted([a-base,b-a,peers>>16,kept] for a,b,kept,peers in raw)
    return records


def inspect_probes(sets,primary):
    answer={}
    for tag in TAGS:
        visits=sets[tag]
        require(list(visits)==list(JOBS),'Key coverage')
        expected=dispatches(primary['datasets'][tag])
        total=sum(n//64*32 for _,n,_ in expected)
        report=answer[tag]=dict(invocations=len(expected), full_updates=total, updates={})
        counts={}
        for k,(shape,perm,route) in JOBS.items():
            rows=visits[k]
            require([v[:3] for v in rows]==expected,(tag,k,'Input partition'))
            require(all(0<=n<=r//64*64 and n%4==0 for _,r,_,n in rows),'Kept bytes')
            # Changing the physical destinations cannot change the
            # compaction of any block. Compare every invocation.
            require(counts.setdefault((shape,perm),rows)==rows,'Different skips for matched keys')
            updates=sum(n//2 for _,_,_,n in rows)
            require(shape or updates==total,'Control lost keys')
            report['updates'][k]=updates
        winner = min(report['updates'],key=report['updates'].get)
        print('OK',tag,len(expected),'calls per probe, fewest updates',winner,
              report['updates'][winner], 'of',total,flush=True)
    return answer


def replay(lab,inputs,reg):
    fold_checks.check(lab,NEW)
    fold.replay(lab,inputs,reg,variants=JOBS,emitter=erase)
    result=probes(lab,inputs)
    inspect_probes(result,timeline.primary())
    return result


def prepare(lab):
    p=lab/'erase.json'
    if not p.exists():
        run.write_json(p,erase.build(lab,lab))
    reg=run.read_json(p)
    check_units(reg,lab)
    return reg


def record(lab,path):
    sys.path.insert(0,str(lab))
    import study
    import probes3
    primary=timeline.primary()
    require(study.t==lab and probes3.t==lab and study.official==primary,'Lab path')
    require(run.environment('clang')==primary['environment'],'Environment')
    controls=reference()
    require(study.sources(controls)==controls, 'Changed controls')
    registry=prepare(lab)
    builds=study.sources(list(controls)+NEW)
    probe=lab/'erase-visited.json.gz'
    if not probe.exists():
        run.write_json(probe,replay(lab,lab,registry))
    screen=lab/'erase-screen.jsonl'
    if not screen.exists():
        probes3.measure(builds,'erase-screen',10)
    rows=[json.loads(line) for line in screen.read_bytes().splitlines()]
    scores=fold.screen(controls,rows,NEW)
    selected,sensors=choose(controls,scores)
    print('Finalists',selected,'counters',sensors,flush=True)
    if not (lab/'erase-trial.json.gz').exists():
        study.newtime(selected,'erase-trial',SEED)
    if not (lab/'erase-fixed.json.gz').exists():
        study.fixed(selected,'erase-fixed')
    study.profile(sensors,'erase',groups=GROUPS)
    profiles=study.readfile('erase-profiles')
    profiles['configs']={k:study.original['configs'][k] for k in GROUPS}
    require(study.sources(builds)==builds,'Programs changed')
    out=dict(environment=primary['environment'],compiler=primary['compiler_sha256'],
             inputs={t:{k:d['dataset'][k] for k in ('data_sha256','output_sha256')}
                     for t,d in primary['datasets'].items()},
             programs=dict(hashes=builds,registry=registry),probes=run.read_json(probe),
             screen=rows,confirmation=study.readfile('erase-trial'),fixed=study.readfile('erase-fixed'),
             profiles=profiles,reference_sha256=bench.sha(lab/'erase-fixed.json.gz'))
    run.write_json(path,out)


def validate(doc,lab=None):
    primary=timeline.primary()
    for k in TAGS:
        for f in ('data_sha256','output_sha256'):
            require(doc['inputs'][k][f]==primary['datasets'][k]['dataset'][f],f)
    require(doc['environment']==primary['environment'] and
            doc['compiler']==primary['compiler_sha256'],'Environment')
    reg=doc['programs']['registry']
    check_units(reg,lab)
    controls=reference()
    require(doc['programs']['hashes']==dict(controls,**{k:v['sha256'] for k,v in reg.items()}),'Controls')
    if lab:
        for k,h in controls.items():
            require(bench.sha(lab/k)==h,k)
        require(run.read_json(lab/'erase.json')==reg,'Program manifest')
        fixed=lab/'erase-fixed.json.gz'
        require(bench.sha(fixed)==doc['reference_sha256'] and run.read_json(fixed)==doc['fixed'],
                'Reference')
    counts=inspect_probes(doc['probes'],primary)
    scores=fold.screen(controls,doc['screen'],NEW)
    print('OK',len(doc['screen']),'screening processes')
    names,sensors=choose(controls,scores)
    report=verify.check_schedule(doc,scores,[('confirmation',names,SEED)])
    report.update(verify.check_fixed(doc,[('fixed','confirmation')]))
    report.update(counts=counts,controls=list(controls),screens=scores,sensors=sensors,
                  profiles=verify.check_profiles(doc,sensors,GROUPS))
    return report


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--source',type=Path,default=HERE/'reduction.json.gz')
    ap.add_argument('--lab',type=Path)
    ap.add_argument('--json',type=Path)
    ap.add_argument('--inputs',type=Path)
    ap.add_argument('--record',action='store_true')
    ap.add_argument('--rebuild',action='store_true')
    ap.add_argument('--replay',action='store_true')
    args=ap.parse_args()
    lab=args.lab.resolve() if args.lab else None
    if args.record:
        require(lab and not args.source.exists(),'Lab and new measurement file required')
        record(lab,args.source)
    doc=run.read_json(args.source)
    report=validate(doc,lab)
    if args.rebuild:
        with tempfile.TemporaryDirectory(prefix='jal-reductions-') as tmp:
            require(erase.build(lab,Path(tmp))==doc['programs']['registry'],'Rebuild')
    if args.replay:
        require(replay(lab,args.inputs,doc['programs']['registry'])==doc['probes'],'Recomputed counts')
    for tag,v in report['confirmation'].items():
        print(tag,v['fastest_c'],v['ratio'],v['interval'])
        for k,x in sorted(v['metrics'].items(),key=lambda p:p[1]['ms']):
            print(tag,k,x['ms'],'ms',round(x['rss'],2),'MiB')
    if args.json:
        run.write_json(args.json,report)


if __name__=='__main__':
    main()
