import sys
from sweep import t
import random, json, statistics as st
sys.path.insert(0,'benchmarks/resident/counters')
import bench


def read(w='final3'):
    import gzip
    d=json.loads(gzip.decompress((t/w/'measurements.json.gz').read_bytes()))
    return ['second']+sorted({w+'/'+e['fastest_c'] for e in d['datasets'].values()})


def measure(names,logname,n=10):
    names=list(dict.fromkeys(names))
    print(' Measuring',str(len(names)),flush=True)
    rng=random.Random(33248)
    with open(t/(logname+'.jsonl'),'x') as out:
        for tag in ['sdk','tools']:
            data=t/(tag+'.bin')
            ans=(t/(tag+'.ref')).read_bytes()
            samples={k:[] for k in names}
            for rep in range(n+2):
                rng.shuffle(names)
                for k in names:
                    try:s=bench.trial(t/'final3',str(t/k),data,ans)
                    except:print(k,'failed',flush=True);raise
                    s['program']=k
                    print(json.dumps([tag,rep,s]),file=out)
                    if rep>=2:samples[k].append(s)
                out.flush()
            for k in sorted(samples,key=lambda k:st.median(s['ns'] for s in samples[k])):
                get=lambda field,unit=1:round(st.median(s[field] for s in samples[k])/unit,3)
                print(tag,k,get('ns',1e6),get('rss',1048576),get('minor'),get('major'),flush=True)
