import subprocess
from rearrange import replace
from sweep import t


def compile_case(name,panels,cases,bits=16,run=0,defines=()):
    flags=['clang','-std=c11','-O3','-mcpu=native','-flto','-DNDEBUG','-Wall','-Wextra','-Werror','-DIO=2','-DPARALLEL=1','-DCHUNK=1048576','-DLEADERS=3','-DSPAN=1048576',f'-DWIDTH={bits}',f'-DCHECK_RUN={run}','-DMETHOD=2','-DWINDOW=33554432', *defines]
    for group in (False,True):
        key=name+'g'+str(int(group));fn=t/(key+'.c')
        extra=['-DPEERS=4','-DMASK=1','-DLIMIT=0','-DNEAR=1'] if group else []
        src=(t/'final3'/('group.c' if group else 'retire.c')).read_text()
        src=replace(src,'#include "panels.h"',panels)
        fn.write_text(src)
        ss=subprocess.run([*flags,*extra,'-I',t/'final3',fn,'-o',t/key],capture_output=True)
        if ss.returncode:raise ValueError(ss.stderr[:440])
        cases.append(key)


def panel(f=0,k=0,period=0):
    p=(t/'final3/panels.h').read_text()
    a=p.index('            if (!++table[k]) {')
    b=p.index('        }\n    }\n    for (; i<n;',a)
    if f==0:s='            ++table[k];\n'
    elif f==1:s='            __asm__ volatile("staddh %w1,[%0]"::"r"(table+k),"r"(1u):"memory");\n'
    elif f==2:s='            __asm__ volatile("staddh %w1,[%2]":"+m"(table[k]):"r"(1u),"r"(table+k));\n'
    elif f==3:s='            unsigned prev;__asm__ volatile("ldaddh %w2,%w0,[%3]":"=&r"(prev),"+m"(table[k]):"r"(1u),"r"(table+k));\n'
    else:raise ValueError
    p=p[:a]+s+p[b:]
    if k==1:
        a=p.index('        int16x8_t groups =');b=p.index('#pragma clang loop unroll(full)\n        for (unsigned j=0; j<32;',a)
        p=p[:a]+'''        uint16x8_t words[4];
        (void)keys;
        for (unsigned j=0;j<4;j++)words[j]=vreinterpretq_u16_u8(raw.val[j]);
'''+p[b:]
    if k==2:
        a=p.index('        int16x8_t groups =');b=p.index('            unsigned k = words[j/8][j%8];',a)
        p=p[:a]+'''        (void)keys;(void)raw;
#pragma clang loop unroll(full)
        for (unsigned j=0; j<32; ++j) {
            unsigned short k;memcpy(&k,p+i+j*2,2);
'''+p[b+len('            unsigned k = words[j/8][j%8];'):]
    # A segment of 131008 bytes has at most 65504 pairs. Projection before
    # the next segment makes all increments exact without per-key tests.
    if period==0:
        p=replace(p,'        uint8x16x4_t raw =','''        if(i && i%131008==0) {
            project(table,out);
            memset(table,0,sizeof(table));
        }
        uint8x16x4_t raw =''')
    else:
        p=p.replace('void resident_count','void slice_count')
        p+='''\nstatic inline void resident_count(const uint8_t *restrict p,unsigned n,uint32_t out[restrict static 256]){
    while(n>=131008){
      slice_count(p,131008,out);
      n-=131008;
      p+=131008;
    }
    if(n)slice_count(p,n,out);
}
'''
    return p


def experiment():
    names=[]
    for f in range(4):
        for k in ([0,1,2] if f!=3 else [0]):
            for period in ([0,1] if k==0 else [1]):
                compile_case(f'store{f}k{k}p{period}',panel(f,k,period),names)
    (t/'store-names').write_text(' '.join(names))
    print(len(names),flush=True)
    return names
