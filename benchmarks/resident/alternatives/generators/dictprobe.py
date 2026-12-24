import json, re, subprocess
from sweep import t


def compile_dict(w,b,h,filter=0,diag=False,u=0):
    name=f'dict{w}b{b}h{h}f{filter}u{u}'+('diag' if diag else '')
    src=(t/'final3/retire.c').read_text().replace('#include "panels.h"','#include "dict.h"')
    f=t/(name+'.c')
    f.write_text(src)
    opts=['-std=c11','-O3','-mcpu=native','-flto','-DNDEBUG','-Wall','-Wextra','-Werror','-DIO=2','-DPARALLEL=1','-DCHUNK=1048576','-DLEADERS=3','-DSPAN=1048576','-DMETHOD=2','-DWINDOW=33554432',f'-DWIDE={w}',f'-DBITS={b}',f'-DHASH={h}',f'-DFILTER={filter}',f'-DDIAG={int(diag)}',f'-DUNROLL={u}']
    subprocess.run(['clang','-I',t/'final3',*opts,f,'-o',t/name],check=True)
    return name


def scenarios():
    for w in (0,1,2):
        for b in ([12,14] if w==0 else [11,13] if w==1 else [10,12]):
            for h in ([3] if not w else [0,1,2]):
                for f in ([0,2]if w else [0,2]):
                    yield w,b,h,f


def prepare_dict():
    names=[]
    for a in scenarios():
        n=compile_dict(*a)
        names.append(n)
        compile_dict(*a,diag=True)
    (t/'dict-names').write_text(' '.join(names))
    return names


def inspect(names):
    out={}
    for tag in ['tools','sdk']:
        ref=(t/(tag+'.ref')).read_bytes()
        out[tag]={}
        for k in names:
            with (t/(tag+'.bin')).open('rb') as f:
                r=subprocess.run([t/(k+'diag')],stdin=f,capture_output=True,check=True,timeout=25)
            if r.stdout!=ref:raise ValueError((tag,k))
            m=re.search(r'hits (\d+) queries (\d+)',r.stderr.decode())
            assert m
            out[tag][k]=list(map(int,m.groups()))
        print(tag,'fraction',[(k,round(x/y,3)) for k,(x,y) in sorted(out[tag].items(),key=lambda x:-x[1][0]/x[1][1])[:4]],flush=True)
    (t/'dicthits.json').write_text(json.dumps(out))
