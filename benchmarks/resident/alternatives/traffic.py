#!/usr/bin/env python3
"""Measure controller bandwidth state distributions, separately from application timing."""
from pathlib import Path
import argparse
import json
import random
import statistics as st
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'counters'))
import bench
import compact
import run
import timeline
from method import require, TAGS

FLAGS = ['-std=c11','-O2','-Wall','-Wextra','-Werror','-framework','CoreFoundation','-lIOReport']
SEED = 82953
REPEATS = 31
PREP = 2
LABELS = [(name+' '+op, 4 if name=='AMCC' else 1, 32)
          for name in ('AMCC','EACC0','PACC0') for op in ('RD','WR','RD+WR')]
WINDOWS = ('before','application','after')
SUMS = ('final3/sum-jal-two-scans','final3/sum-jal-tuned')


def build(target):
    exe = target/'traffic'
    subprocess.run(['clang',*FLAGS,HERE/'traffic.c','-o',exe],check=True,timeout=60)
    return exe


def registry():
    control = timeline.primary()
    pair = run.read_json(HERE/'addresses.json.gz')['programs']['hashes']
    prior = run.read_json(HERE/'fold.json.gz')
    baseline = run.read_json(HERE/'fold-summary.json')
    entry = (HERE.parent/'counters'/'checksum.json.gz')
    if not entry.exists():
        entry = HERE.parents[2]/'lab/final3/checksum.json.gz'
    sums = run.read_json(entry)
    names = ['final3/jal-prior','second',compact.NAME,'byte64k160x0r1s0',
             'stripe0', 'stripe8','Jfold0p1920x0r1','Jfold2p1920x1r1', *SUMS]
    # Retain fastest C of each preceding independent confirmation.
    for tag in TAGS:
        names.append(baseline['confirmation'][tag]['fastest_c'])
    builds = dict(prior['programs']['hashes'])
    for k in pair:
        require(builds.setdefault(k,pair[k])==pair[k], k)
    for k in SUMS:
        builds[k] = sums['programs'][k.split('sum-')[1]]['sha256']
    require(builds['second']==control['programs']['jal-new']['sha256'],'Baseline')
    refs = {tag:dict(payload=control['datasets'][tag]['dataset']['data_sha256'],
                     output=control['datasets'][tag]['dataset']['output_sha256'],
                     checksum=sums['datasets'][tag]['output_sha256']) for tag in TAGS}
    return {k:builds[k] for k in names}, refs


def order(names):
    rng = random.Random(SEED)
    for j in range(PREP+REPEATS):
        for tag in (TAGS if j%2 else TAGS[::-1]):
            row = list(names)
            rng.shuffle(row)
            for k in row:
                yield tag, j, k


def sample(exe, app, data, ref):
    with data.open('rb') as source:
        p = subprocess.run([exe,app],stdin=source,capture_output=True,timeout=90)
    require(p.returncode==0 and p.stdout==ref, (app.name, p.returncode, len(p.stdout)))
    return dict(json.loads(p.stderr), output=bench.digest(ref))


def answers(folder, lab, inputs, refs):
    result = {}
    for tag in TAGS:
        path, ref, _ = bench.capture(tag,folder,inputs)
        # Reconstruct the checksum results as in the rerun script. The
        # independent byte-by-byte reference digest must match exactly.
        from struct import unpack_from, pack
        sums = bytearray()
        for index in range(0,len(ref),1040):
            total = sum(i*x for i,x in enumerate(unpack_from('<256I',ref,index+16)))
            sums.extend(ref[index:index+1040]+pack('<I',total & 0xffffffff))
        require(bench.digest(sums)==refs[tag]['checksum'] and
                bench.digest(ref)==refs[tag]['output'], tag)
        result[tag] = path,ref,bytes(sums)
    return result


def record(folder, lab, inputs, path):
    exe = build(folder)
    details = json.loads(bench.run(exe,'--probe'))
    require(details['histograms']==[list(x) for x in LABELS], 'Status')
    programs,refs = registry()
    for k,h in programs.items():
        require(bench.sha(lab/k)==h, k)
    env = run.environment('clang')
    require(env==timeline.primary()['environment'], 'Changed environment')
    data = answers(folder,lab,inputs,refs)
    doc = dict(start=run.now(),environment=env,compiler=bench.sha(bench.PROJECT/'bin/jalc'),
               programs=programs, inputs=refs, observer=bench.sha(exe), flags=FLAGS,
               source=bench.sha(HERE/'traffic.c'), catalog=details, seed=SEED, rows=[])
    for tag, turn, k in order(programs):
        inp, ref, sums = data[tag]
        row = sample(exe,lab/k,inp,sums if k in SUMS else ref)
        doc['rows'].append([tag,turn,k,row])
        if len(doc['rows'])%(len(programs)*2)==0:
            print('controller round',turn+1,flush=True)
    for k,h in programs.items():
        require(bench.sha(lab/k)==h, k)
    doc['end']=run.now()
    run.write_json(path,doc)


def quantile(bins,step,p):
    target = p*sum(bins)
    n = 0
    for i,b in enumerate(bins):
        n += b
        if n>=target:
            return (i+1)*step
    raise ValueError('Quantile')


def stats_of(hist, step):
    n=sum(hist)
    if not n:
        return {}
    return dict(events=n, p50=quantile(hist,step,0.5),p90=quantile(hist,step,0.9),
                p99=quantile(hist,step,0.99), top=hist[-1]/n,
                from_10=sum(hist[9:])/n,from_20=sum(hist[19:])/n,
                label_mean=sum((i+1)*step*v for i,v in enumerate(hist))/n)


def check_sample(row,expected):
    require(row['output']==expected and row['major']>=0 and row['elapsed_ns']>0, 'Run')
    points = row['sample_ns']
    require(len(points)==4 and points[0][0]==0 and all(
        0<=start<=end for start,end in points), 'Snapshot timestamps')
    windows = [points[i+1][0]-points[i][1] for i in range(3)]
    require(windows[0]>=30000000 and windows[1]>=row['elapsed_ns']
            and windows[2]>=row['elapsed_ns'], 'Measurement windows')
    require(len(row['events'])==3,'Need a before, active and after sample')
    results = {}
    for key,duration,channels in zip(WINDOWS,windows,row['events']):
        require(len(channels)==len(LABELS),'Histogram channels')
        metrics = {}
        for bins,(name,step,size) in zip(channels,LABELS):
            require(len(bins)==size and all(isinstance(n,int) and n>=0 for n in bins), name)
            metrics[name]=stats_of(bins,step)
        results[key]=metrics
    durations=[b-a for a,b in points]
    return results, windows, durations


def validate(doc, lab=None, rebuild=False):
    programs, refs = registry()
    primary=timeline.primary()
    require(doc['environment']==primary['environment'] and doc['compiler']==primary['compiler_sha256'],
            'Environment')
    require(doc['catalog']['histograms']==[list(x) for x in LABELS] and doc['seed']==SEED and
            doc['inputs']==refs and doc['programs']==programs, 'Controller, order, or builds')
    require(doc['source']==bench.sha(HERE/'traffic.c') and doc['flags']==FLAGS, 'Observer')
    if lab:
        for k,h in programs.items():
            require(bench.sha(lab/k)==h, k)
    if rebuild:
        with tempfile.TemporaryDirectory(prefix='jal-control-') as tmp:
            require(bench.sha(build(Path(tmp)))==doc['observer'], 'Observer build')
    samples = {tag:{k:[] for k in programs} for tag in TAGS}
    costs, gaps, coverage = [],[],[]
    schedule = list(order(programs))
    require(len(schedule)==len(doc['rows']), 'Controller launches')
    for pos,(tag,i,k,row) in enumerate(doc['rows']):
        require(schedule[pos]==(tag,i,k), 'Controller launch order')
        metrics,windows,durations=check_sample(row,refs[tag]['checksum' if k in SUMS else 'output'])
        if i<PREP:
            continue
        samples[tag][k].append(metrics)
        costs.extend(durations)
        gaps.append(windows[1]-row['elapsed_ns'])
        for key,duration in zip(WINDOWS,windows):
            n=metrics[key]['AMCC RD'].get('events',0)
            coverage.append(n*1e6/duration)
    report = dict(launches=len(schedule), snapshot_ns=st.median(costs),
                  active_extra_ns=st.median(gaps),median_events_per_ms=st.median(coverage),
                  missing_windows=coverage.count(0), channels=doc['catalog'], inputs={})
    for tag in TAGS:
        out=report['inputs'][tag]={}
        for k,rows in samples[tag].items():
            require(len(rows)==REPEATS,'Controller coverage')
            cases=out[k]={}
            for window in WINDOWS:
                case=cases[window]={}
                for name,step,_ in LABELS:
                    entries=[row[window][name] for row in rows if row[window][name]]
                    # Missing controller updates stay in the raw document.
                    # A missing snapshot cannot be interpreted as zero traffic.
                    values=({q:st.median(item[q] for item in entries) for q in entries[0]}
                            if entries else {})
                    case[name]=dict(values, samples=len(entries))
            act=cases['application']['AMCC RD']
            print(tag,k,'AMCC read p50/p90 labels',act.get('p50'),act.get('p90'),
                  'valid',act['samples'])
    return report


if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--source',type=Path,default=HERE/'traffic.json.gz')
    ap.add_argument('--json',type=Path)
    ap.add_argument('--record',action='store_true')
    ap.add_argument('--rebuild',action='store_true')
    ap.add_argument('--lab',type=Path)
    ap.add_argument('--inputs',type=Path)
    args=ap.parse_args()
    lab=args.lab.resolve() if args.lab else None
    if args.record:
        require(lab and not args.source.exists(),'New recording path and lab required')
        with tempfile.TemporaryDirectory(prefix='jal-measure-controller-') as tmp:
            record(Path(tmp),lab,args.inputs,args.source)
    report=validate(run.read_json(args.source),lab,args.rebuild)
    if args.json:
        run.write_json(args.json,report)
