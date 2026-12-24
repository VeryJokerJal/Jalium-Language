"""Choose the physical counters from a prefix already added to the output."""
import json, subprocess, sys
from hashlib import sha256
from govern import govern, helper, jal_shape
from lanes import encode
from manualextra import rewrite
from probes3 import measure, read
from rearrange import replace
from sweep import build, t


def modal(source,span,prefer):
    a=source.index('armHistogramPairs() = {'); z=source.index('    do armHistogramDeltaCompare(compare);',a)
    unit=source[a:z]
    begin=f'''movi v7.16b,#0
cbnz w17,Lready
cmp w6,#{span+64}
b.lo Lready
sub w6,w6,#{span}
mov w7,#{span//8}
Lsample:
'''
    for i in range(8):begin+=f'''ldrb w1,[x8,#{i}]
ldr w0,[x4,x1,lsl #2]
add w0,w0,#1
str w0,[x4,x1,lsl #2]
'''
    begin+='''add x8,x8,#8
subs w7,w7,#1
b.ne Lsample
ldr w2,[x4]
mov w1,#0
mov w3,#1
'''
    if prefer:begin+=f'lsl w2,w2,#{prefer}\n'
    begin+='''Lmax:
ldr w5,[x4,x3,lsl #2]
cmp w5,w2
csel w1,w3,w1,hi
csel w2,w5,w2,hi
add w3,w3,#1
cmp w3,#256
b.ne Lmax
dup v7.16b,w1
Lready:
nop'''
    edge='    do word32(0x5101_00c6);'
    unit=replace(unit,edge,encode(begin)+edge)
    for i in range(4):
        unit=replace(unit,encode(f'cmeq v{20+i}.16b,v{i}.16b,#0'),encode(f'cmeq v{20+i}.16b,v{i}.16b,v7.16b'))
    tail=encode('ldr w1,[x4]\nadd w1,w1,w0\nstr w1,[x4]')
    unit=replace(unit,tail,encode('umov w2,v7.b[0]\nldr w1,[x4,x2,lsl #2]\nadd w1,w1,w0\nstr w1,[x4,x2,lsl #2]'))
    return source[:a]+unit+source[z:]


def cmodal(k,span,prefer,prof):
    def rewrite64(source):
        q=rewrite(source,64)
        for v in range(192,256,16):
            q=replace(q,','.join(map(str,range(v,v+16))),','.join(map(str,range(v-32,v-16))))
        return replace(q,'out[192+j*8+b]','out[160+j*8+b]')
    src=rewrite64((t/'final3/group.c').read_text())
    header=rewrite64((t/'final3/panels.h').read_text())
    if span:
        head='    unsigned i=0;'
        patch="""    unsigned hot=0;
    if(n>=PREFIX+64){
       for(;i<PREFIX;++i) out[p[i]]++;
       unsigned weight=out[0]<<PREFER;
       for(unsigned j=1;j<256;j++){
          if(out[j]>weight){weight=out[j];hot=j;}
       }
    }
""".replace('PREFIX',str(span)).replace('PREFER',str(prefer))
        header=replace(header,head,head+'\n'+patch)
        header=replace(header,'vceqzq_u8(raw.val[j])','vceqq_u8(raw.val[j],vdupq_n_u8(hot))')
        header=replace(header,'out[0]+=hits[j][b]','out[hot]+=hits[j][b]')
    src=replace(src,'#include "panels.h"',header)
    if prof:src=replace(src,'#include "schedule.h"',helper)
    unit=t/(k+'.c')
    unit.write_text(src)
    flags=['-std=c11','-O3','-mcpu=native','-flto','-DNDEBUG','-Wall','-Wextra','-Werror',
                                '-DIO=2','-DPARALLEL=1','-DCHUNK=1048576','-DPEERS=4','-DMASK=1','-DLIMIT=0','-DNEAR=1',
                                '-DWIDTH=8','-DMETHOD=2','-DCHECK_RUN=0','-DLEADERS=3','-DSPAN=1048576',
                                '-DLEAD=32','-DMAXACTIVE=2','-DSTRIDE=4',f'-DWINDOW={1<<(23 if prof else 25)}','-DBATCH=0']
    subprocess.run(['clang',*flags,'-I',t/'final3',unit,'-o',t/k],check=True)
    return flags


def modals():
    for span in (0,64,256,1024):
        for pref in ([0,1] if span else [0]):
            for prof in (False,True):
                for sof in [1,2]:
                    for lang in (['J','C'] if sof==1 else ['J']):
                        yield f'{lang}sample{span}q{pref}b{int(prof)}s{sof}',(lang,span,pref,prof,sof)


def prepare_modal():
    d={}
    for k,(lang,span,pref,prof,sof) in modals():
        flags=None
        if lang=='J':
            s=jal_shape(sof)
            if span:s=modal(s,span,pref)
            if prof:s=govern(s,32,2,4,3,0)
            build(k,s)
        else:flags=cmodal(k,span,pref,prof)
        d[k]=dict(sha256=sha256((t/k).read_bytes()).hexdigest(),flags=flags)
    return d
if __name__=='__main__':
    if 'build' in sys.argv:
        docs=prepare_modal()
        (t/'modal.json').write_text(json.dumps(docs));print('built',len(docs),flush=True)
    if 'test' in sys.argv:
        names=[k for k,spec in modals()]
        measure(read()+['hand1s8r0w0l2b5q0m1u8','hand1s64r0w0l3b5q0m2u8']+names,'modal',10)
