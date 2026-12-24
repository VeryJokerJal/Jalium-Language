"""Same bounded prefetch windows and page-return barriers for hand C."""
import json, subprocess
from rearrange import replace
from sweep import t


def manual_low(g,w,lead,ahead,shift,method,batch=0,width=8):
    source=f'hand{g}s8r0w16l2b3q0m2u8'
    key=f'band{batch}g{g}w{w}l{lead}a{ahead}s{shift}m{method}u{width}'
    args=json.loads((t/'manual-flags.json').read_bytes())[source]
    src=(t/(source+'.c')).read_text()
    src=replace(src,'from+GRAIN+32','from+GRAIN+'+str(ahead))
    src=replace(src,'from?from+32:0','from?from+'+str(ahead)+':0')
    if batch:
        src=replace(src,'#include "finish.h"','static unsigned position;')
        src=replace(src,'    struct job *job =','    rank+=position;\n    struct job *job =')
        src=replace(src,'    dispatch_apply_f(tasks,DISPATCH_APPLY_AUTO,jobs,count_range);','''    for(position=0;position<tasks;position+=BARRIER) {
        unsigned span=tasks-position < BARRIER ? tasks-position : BARRIER;
        dispatch_apply_f(span,DISPATCH_APPLY_AUTO,jobs,count_range);
        uintptr_t start=(uintptr_t)(data+jobs[position].lo)&~(uintptr_t)16383;
        uintptr_t limit=(uintptr_t)(data+jobs[position+span-1].hi)&~(uintptr_t)16383;
        if(limit>start){
#if METHOD==2
          (void)mprotect((void*)start,limit-start,PROT_NONE);
#elif METHOD==1
          (void)munmap((void*)start,limit-start);
#endif
        }
    }''')
        src='\n'.join(s for s in src.splitlines() if 'finish('not in s)+'\n'
        args.append('-DBARRIER='+str(batch))
    path=t/(key+'.c')
    path.write_text(src)
    for k,val in dict(GRAIN=w,LEADERS=lead,WINDOW=1<<(20+shift),METHOD=method,WIDTH=width).items():
        args=[s if not s.startswith('-D'+k+'=') else '-D'+k+'='+str(val) for s in args]
    subprocess.run(['clang',*args,'-I',t/'final3',path,'-o',t/key],check=True)
    return key,args


def prepare_band():
    records={}
    for g in [0,1]:
        for method in [1,2]:
            for w in [4,8,16,32]:
                for a in ([8,20]if w!=32 else [0,16]):
                    for shift in ([1,2,3]if w==8 else [2,3]):
                        key,args=manual_low(g,w,2,a,shift,method)
                        records[key]=args
            for batch in [16,32,64,128]:
                for w,a in [(batch,0),(batch,16),(8,16)]:
                    key,args=manual_low(g,w,2,a,3,method,batch)
                    records[key]=args
    (t/'band-names').write_text(' '.join(records))
    (t/'band-flags.json').write_text(json.dumps(records))
    print('built',len(records),flush=True)
