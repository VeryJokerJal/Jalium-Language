import json, statistics as st
from sweep import t
import gpu,sys,subprocess,re


def prepare_accel():
    a=[]
    for split,lanes,k in [(1,256,17),(4,256,17),(8,128,17),(8,256,17),(8,512,17),(16,256,17),(8,256,15),(8,256,18)]:
        n=f'metal{split}t{lanes}b{k}'
        gpu.gen(n,split,lanes,k,False);a.append(n)
    names=['matrix1','matrix2','bs1','bs0','bm',*a]
    (t/'accel-names').write_text(' '.join(names))
    return names


def test_gpu_detail(n=7):
    with (t/'device-frequency.jsonl').open('x') as log:
        for tag in ['tools','sdk']:
            ans=(t/(tag+'.ref')).read_bytes()
            rows=[]
            for i in range(n+2):
                with (t/(tag+'.bin')).open('rb') as f:
                    p=subprocess.run([t/'gpu'],stdin=f,capture_output=True,check=True,timeout=45)
                    if p.stdout!=ans:raise ValueError('GPU output')
                    metrics=dict((k,float(v))for k,v in re.findall(r'(device|pipeline|setup|commit|wait|gpu|totd) ([0-9.]+)',p.stderr.decode()))
                    assert len(metrics)==7
                    print(json.dumps([tag,i,metrics]),file=log)
                    if i>=2:rows.append(metrics)
            print(tag,'device details',{k:st.median(v[k]for v in rows)for k in rows[0]},flush=True)
