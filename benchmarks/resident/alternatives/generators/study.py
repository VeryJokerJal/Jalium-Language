"""Compare the actual archive applications. Use alongside the primary measured directory."""
from pathlib import Path
import gzip,sys,random,json,subprocess,statistics as st,os
sys.path.insert(0,'benchmarks/resident/counters')
import run,apple,sensitivity,bench,phases,summarize
t=Path(__file__).parent
w=t/'final3'
official=run.read_json(w/'measurements.json.gz')
original=run.read_json(w/'profiles.json.gz')


def data(tag):
    inp=t/(tag+'.bin')
    ref=(t/(tag+'.ref')).read_bytes()
    bench.confirm.verify_input(inp,ref,official['datasets'][tag]['dataset'])
    return inp,ref


def sources(names):
    return {k:bench.sha(t/k) for k in names}


def readfile(k):return run.read_json(t/(k+'.json.gz'))


def writefile(k,d):run.write_json(t/(k+'.json.gz'),d)


def newtime(names,name,seed=45140):
    assert not (t/(name+'.json.gz')).exists()
    assert len(names)%2==0 and len(set(names))==len(names)
    doc=dict(start=run.now(),warmup=2,blocks=bench.BLOCKS,seed=seed,names=names,builds=sources(names),datasets={})
    for j,tag in enumerate(['sdk','tools']):
        inp,ref=data(tag)
        entry=doc['datasets'][tag]=dict(output_sha256=bench.digest(ref),rows=[],load=[])
        for i,row in enumerate(bench.balanced(names,random.Random(seed+j))):
            entry['load'].append(os.getloadavg())
            s=[]
            for k in row:
                v=bench.trial(w,str(t/k),inp,ref);v['program']=k
                s.append(v)
            entry['rows'].append(s)
            if i%16==1:
                print(name,tag,i+1,'runs per application',flush=True)
                writefile(name+'-partial',doc)
        display(tag,entry)
        assert doc['builds']==sources(names)
    doc['end']=run.now();writefile(name,doc)


def display(tag,entry):
    rows=entry['rows'][2:]
    for k,ns in sorted(bench.medians(rows).items(),key=lambda p:p[1]):
        sig=[s for row in rows for s in row if s['program']==k]
        print(tag,k,round(ns/1e6,4),round(st.median(s['rss'] for s in sig)/2**20,2),max(s['major']for s in sig),flush=True)


def fixed(names,name='challenger-fixed',n=17):
    assert not (t/(name+'.json.gz')).exists()
    rng=random.Random(866011)
    doc=dict(start=run.now(),names=names,builds=sources(names),datasets={})
    for tag in ['tools','sdk']:
        inp,ref=data(tag)
        entries=doc['datasets'][tag]=dict(samples={k:[]for k in names},answer=bench.digest(ref),order=[])
        for i in range(n+2):
            row=list(names);rng.shuffle(row)
            entries['order'].append(row)
            for k in row:
                with inp.open('rb') as f:r=subprocess.run([w/'fixed',t/k],stdin=f,capture_output=True,timeout=90,check=True)
                if r.stdout!=ref:raise ValueError((k,'invalid'))
                entries['samples'][k].append(json.loads(r.stderr))
        for k,values in entries['samples'].items():
            mid=lambda field,unit: round(st.median(q[field]for q in values[2:])/unit,3)
            print(tag,k,*[mid(k,1e6) for k in ['instructions','cycles']],*[mid(k,1e3) for k in ['user_us','sys_us']],mid('rss',2**20),flush=True)
        assert sources(names)==doc['builds']
    doc['end']=run.now();writefile(name,doc)


def profile(names,name='challenger',groups=('memory','pressure','stalls'),reps=3):
    refdoc=readfile(name+'-fixed')
    fixedsha=bench.sha(t/(name+'-fixed.json.gz'))
    path=name+'-profiles'
    doc=readfile(path) if (t/(path+'.json.gz')).exists() else dict(start=run.now(),builds=sources(names),fixed=fixedsha,groups=groups,datasets={},reps=reps)
    assert doc['fixed']==fixedsha and doc['builds']==sources(names)
    assert tuple(doc['groups'])==groups and doc['reps']==reps
    for tag in ['tools','sdk']:
        inp,ref=data(tag)
        fixed={'diagnostic':refdoc['datasets'][tag]}
        controls=doc['datasets'].setdefault(tag,{})
        order=[]
        for i in range(reps):
            j=[(k,g,i)for k in names for g in groups]
            random.Random(47642+100*i+len(tag)).shuffle(j)
            order.extend(j)
        def ok(key):return controls.get(key,[])and sensitivity.compare(controls[key][-1],fixed)['accepted']
        for turn in range(16):
            if all(ok(str(index))for index in range(len(order))):break
            for index,(k,g,i)in enumerate(order):
                key=str(index)
                if ok(key):continue
                group=controls.setdefault(key,[])
                stem=f'{name}-{tag}-{key}-{len(group)}'
                print(run.now(),stem,k,g,i,flush=True)
                try:r=apple.capture(w,inp,ref,t/k,g,stem,original['configs'][g])
                except ValueError as e:
                    if str(e)!='Too few target samples':raise
                    print('incomplete',str(e),flush=True);continue
                if r['program'] != Path(k).name or r['sha256'] != doc['builds'][k]:
                    raise ValueError('Traced image '+k)
                # Keep the same key as the fixed reference for controls
                # in the final3 subdirectory.
                r.update(repetition=i, program=k)
                q=sensitivity.compare(r,fixed)
                group.append(r)
                print(tag,k,g,round(q['span_ms'],2),round(q['ratio'],3),q['accepted'],flush=True)
                writefile(path,doc)
        else:raise ValueError('still missing groups')
        doc['finish']=run.now()
        writefile(path,doc)
