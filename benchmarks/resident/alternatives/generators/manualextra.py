"""Apply matching register layouts and future-page scheduling to the C planners."""
import json, subprocess
from rearrange import replace
from sweep import t


def rewrite(p,stripes):
    if stripes==8:return p
    def splice(a,b,r):
        nonlocal p
        i=p.index(a);j=p.index(b,i)
        p=p[:i]+r+p[j:]
    if stripes in [16,32]:
        lanes=stripes//8
        head='    uint16x8_t keys[%d] = {'%lanes+','.join('{'+','.join(str(257*(224+i*8+k))for k in range(8))+'}'for i in range(lanes))+'};\n    uint16x8_t hits[%d]={0};\n'%lanes
        body='''        uint16x8_t words[4];
#pragma clang loop unroll(full)
        for (unsigned j=0; j<4; ++j) {
            uint16x8_t v=vreinterpretq_u16_u8(raw.val[j]);
            uint16x8_t mask=vceqzq_u16(v);
            hits[j%L]=vsubq_u16(hits[j%L],mask);
            words[j]=vbslq_u16(mask,keys[j%L],v);
        }
'''.replace('%L','%'+str(lanes))
        tail='''    for(unsigned j=0;j<L;++j) {
        for(unsigned b=0;b<8;++b) {
            out[224+j*8+b]-=2*hits[j][b];
            out[0]+=2*hits[j][b];
        }
    }'''.replace('j<L','j<'+str(lanes))
    else:
        assert stripes==64
        head='    uint8x16_t keys[4] = {'+','.join('{'+','.join(str(192+i*16+k)for k in range(16))+'}'for i in range(4))+'};\n    uint16x8_t hits[8]={0};\n'
        body='''        uint16x8_t words[4];
#pragma clang loop unroll(full)
        for(unsigned j=0;j<4;++j) {
            uint8x16_t m=vceqzq_u8(raw.val[j]);
            hits[2*j]=vreinterpretq_u16_s16(vsubw_s8(vreinterpretq_s16_u16(hits[2*j]),vreinterpret_s8_u8(vget_low_u8(m))));
            hits[2*j+1]=vreinterpretq_u16_s16(vsubw_high_s8(vreinterpretq_s16_u16(hits[2*j+1]),vreinterpretq_s8_u8(m)));
            words[j]=vreinterpretq_u16_u8(vbslq_u8(m,keys[j],raw.val[j]));
        }
'''
        tail='''    for(unsigned j=0;j<8;++j) {
        for(unsigned b=0;b<8;++b) {
            out[192+j*8+b]-=hits[j][b];
            out[0]+=hits[j][b];
        }
    }'''
    splice('    const uint16x8_t keys','    unsigned i=0;',head)
    splice('        int16x8_t groups','#pragma clang loop unroll(full)\n        for (unsigned j=0; j<32;',body)
    a=p.index('    for (unsigned j=0; j<4; ++j) {\n        out[224');b=p.index('\n    }',a)+6
    return p[:a]+tail+p[b:]


def candidate(g=0,stripes=8,run=0,w=0,lead=2,shift=5,policy=0,method=2,width=8):
    key=f'hand{g}s{stripes}r{run}w{w}l{lead}b{shift}q{policy}m{method}u{width}'
    src=(t/'final3'/('group.c' if g else 'retire.c')).read_text()
    if g:src=rewrite(src,stripes)
    src=replace(src,'#include "panels.h"',rewrite((t/'final3/panels.h').read_text(),stripes))
    if w:
        src=replace(src,'#include "finish.h"','''#include "finish.h"
static unsigned count;
static inline void advise(unsigned k) {
    uintptr_t start=(uintptr_t)(data+jobs[k].lo)&~(uintptr_t)16383;
    (void)madvise((void*)start,(uintptr_t)(data+jobs[k].hi)-start,MADV_WILLNEED);
}
''')
        src=replace(src,'    dispatch_apply_f(tasks,','    count=tasks;\n    dispatch_apply_f(tasks,')
        if w>0:
            action='''    unsigned slot=rank%GRAIN, from=rank-slot;
    if(slot<LEADERS){
        unsigned end=from+GRAIN+32;
        for(unsigned j=(from?from+32:0)+slot;j<end&&j<count;j+=LEADERS){
'''+('''           if(jobs[j].parent)continue;
           for(unsigned a=0;a<jobs[j].peers;a++)advise(jobs[j].peer[a]);
'''if g else '')+'''           advise(j);
        }
    }
'''
        else:
            action='    (void)advise;\n'
            src=replace(src,'    dispatch_apply_f(tasks,','    dispatch_apply_f(tasks+LEADERS*((tasks+GRAIN-1)/GRAIN),')
            src=replace(src,'    struct job *job =','''    unsigned slot=rank%(GRAIN+LEADERS),from=rank/(GRAIN+LEADERS)*GRAIN;
    if(slot<LEADERS) {
        unsigned end=from+GRAIN+32;
        for(unsigned j=(from?from+32:0)+slot;j<end&&j<count;j+=LEADERS){
'''+('''           if(jobs[j].parent)continue;
           for(unsigned a=0;a<jobs[j].peers;a++)advise(jobs[j].peer[a]);
'''if g else '')+'''           advise(j);
        }
        return;
    }
    rank=from+slot-LEADERS;
    struct job *job =''')
        src=replace(src,'    prepare_pages(data,bytes,rank,i,hi);',action)
        # The disabled code has no pending processor accesses.
        src=replace(src,'#include "schedule.h"','')
    if policy:src=replace(src,'DISPATCH_APPLY_AUTO','dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0)')
    path=t/(key+'.c')
    path.write_text(src)
    flags=['-std=c11','-O3','-mcpu=native','-flto','-DNDEBUG','-Wall','-Wextra','-Werror','-DIO=2','-DPARALLEL=1','-DCHUNK=1048576',f'-DLEADERS={lead}',f'-DGRAIN={abs(w)}','-DSPAN=1048576',f'-DWIDTH={width}',f'-DCHECK_RUN={run}',f'-DMETHOD={method}',f'-DWINDOW={1<<(20+shift)}']
    if g:flags+=['-DPEERS=4','-DMASK=1','-DLIMIT=0','-DNEAR=1']
    subprocess.run(['clang',*flags,'-I',t/'final3',path,'-o',t/key],check=True)
    return key,flags


def combinations():
    for g in [0,1]:
        for stripes in [8,16,32,64]:
            for w,ldr,shift in [(0,3,5),(16,2,3),(-64,3,3),(-32,3,3),(64,3,5)]:
                yield (g,stripes,0,w,ldr,shift)
                if stripes==32:yield (g,stripes,1,w,ldr,shift)
        for w,ldr,shift in [(0,2,5),(16,2,3),(-64,3,3)]:
            for policy in [0,1]:
                for width in [8,16]:
                    yield (g,8,0,w,ldr,shift,policy,1,width)


def prepare_manual():
    output={}
    for args in combinations():
        name,flags=candidate(*args)
        output[name]=flags
    (t/'manual-names').write_text(' '.join(output))
    (t/'manual-flags.json').write_text(json.dumps(output))
    print('prepared',len(output),flush=True)
