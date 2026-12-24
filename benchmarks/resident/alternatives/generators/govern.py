"""Compare file advice activated by actual consumption at a bounded distance."""
import json, subprocess, sys
from colour import colour
from lanes import encode, lane
from probes3 import measure, read
from rearrange import base, replace
from sweep import build, t
from manualextra import rewrite
from window import size
from functools import lru_cache
from hashlib import sha256


@lru_cache(None)
def jal_shape(sof):
    if sof==0:return base
    if sof==1:return colour(base,64,160,0,True,0)
    if sof==2:return colour(base,32,224,0,True,1)
    if sof==3:return lane(base,2,0,224,1)
    raise ValueError(sof)


def govern(src,ahead,active,grain,shift,fill=0):
    fn=size(src,shift)
    fn=replace(fn,'when mapped { do word32(0xa902_392b); }','when mapped { do word32(0xa902_392b); do word32(0xf900_1d3f); }')
    fn=replace(fn,'    when mapped { do armHistogramAdvise(); }','')
    # Shared state at context+56. Low half = first unclaimed MiB, high
    # half = number of callbacks doing advice. Claim by exclusive pair,
    # never wait for admission. No read relies on a successful hint.
    code=f'''mov x12,x0
mov x13,x1
add x14,x0,#56
ldp x9,x10,[x0,#32]
add x10,x9,x10
add x7,x0,#64
add x7,x7,#2,lsl #12
add x7,x7,x1,lsl #4
ldr x7,[x7]
sub x7,x7,x9
lsr x7,x7,#20
add x7,x7,#{ahead}
mov x15,#1
lsl x15,x15,#32
Ltest:
ldaxr x5,[x14]
lsr x6,x5,#32
cmp w6,#{active}
b.hs Lskip
cmp w5,w7
b.hs Lskip
add x6,x5,x15
add x6,x6,#{grain}
stlxr w8,x6,[x14]
cbnz w8,Ltest
ubfx x5,x5,#0,#32
add x6,x9,x5,lsl #20
add x11,x6,#{grain*256},lsl #12
cmp x11,x10
csel x11,x10,x11,hi
mov x8,#1048576
Lissue:
cmp x6,x11
b.hs Lfinish
mov x0,x6
sub x1,x11,x6
'''
    if not fill:code+='''cmp x1,x8
csel x1,x8,x1,hi
'''
    code+='''mov x16,#75
mov x2,#3
svc #0x80
'''
    if not fill:code+='''add x6,x6,x8
b Lissue
'''
    code+='''Lfinish:
ldaxr x5,[x14]
sub x5,x5,x15
stlxr w6,x5,[x14]
cbnz w6,Lfinish
b Ldone
Lskip:
clrex
Ldone:
mov x0,x12
mov x1,x13
'''
    site='armHistogramRetire(count) = {'
    return replace(fn,site,site+'\n'+encode(code))

helper="""#include <stdatomic.h>
#include <stdint.h>
#include <sys/mman.h>
_Alignas(128) static _Atomic uint64_t state;
static inline void prepare_pages(const uint8_t*data,size_t size,
                                 size_t rank,uint32_t lo,uint32_t hi) {
   (void)rank;(void)hi;
   const uint64_t owner=UINT64_C(1)<<32;
   uint64_t x=atomic_load_explicit(&state,memory_order_relaxed);
   do{
     if ((x>>32)>=MAXACTIVE || (unsigned)x >= (lo>>20)+LEAD) return;
   }while(!atomic_compare_exchange_weak_explicit(&state,&x,x+owner+STRIDE,
                                                   memory_order_acq_rel,memory_order_relaxed));
   size_t p=(size_t)(unsigned)x<<20;
   size_t end=p+((size_t)STRIDE<<20);
   if(end>size)end=size;
   while(p<end){
     size_t len=end-p;
     if(!BATCH && len>(1<<20))len=1<<20;
     (void)madvise((void*)(data+p),len,MADV_WILLNEED);
     p+=len;
   }
   atomic_fetch_sub_explicit(&state,owner,memory_order_release);
}
"""


def build_c(k,sof,a,n,g,shift,batch):
    def configure(s):
        x=rewrite(s,64 if sof==1 else 8)
        if sof==1:
            for v in list(range(192,256,16)):
                a=','.join(map(str,range(v,v+16)))
                b=','.join(map(str,range(v-32,v-16)))
                x=replace(x,a,b)
            x=replace(x,'out[192+j*8+b]','out[160+j*8+b]')
        return x
    src=configure((t/'final3/group.c').read_text())
    src=replace(src,'#include "panels.h"',configure((t/'final3/panels.h').read_text()))
    src=replace(src,'#include "schedule.h"',helper)
    unit=t/(k+'.c')
    unit.write_text(src)
    flags=['-std=c11','-O3','-mcpu=native','-flto','-DNDEBUG','-Wall','-Wextra','-Werror',
                                '-DIO=2','-DPARALLEL=1','-DCHUNK=1048576','-DPEERS=4','-DMASK=1','-DLIMIT=0','-DNEAR=1',
                                '-DWIDTH=8','-DMETHOD=2',f'-DCHECK_RUN={int(not sof)}',f'-DLEAD={a}',f'-DMAXACTIVE={n}',
                                f'-DSTRIDE={g}',f'-DWINDOW={1<<(20+shift)}',f'-DBATCH={batch}']
    subprocess.run(['clang',*flags,'-I',t/'final3',unit,'-o',t/k],check=True)
    return flags


def variants():
    for a,n,g,s,b in [(16,2,4,3,0),(32,2,4,3,0),(64,2,4,3,0),(24,3,8,3,0),(48,3,8,3,0),(96,3,8,3,0),
                                                                            (16,3,8,3,1),(32,3,8,4,1),(64,3,8,4,1),(48,3,8,4,0),(16,3,2,3,0),(32,4,4,3,0),
                                                                            (32,2,8,2,0),(32,3,8,2,0),(16,2,2,2,0),(16,3,4,2,0)]:
        for sof in [0,1]:
            for app in ['J','C']:
                yield app+f'flow{a}l{n}g{g}s{s}b{b}f{sof}',(app,sof,a,n,g,s,b)


def prepare():
    d={}
    for k,args in variants():
        app,sof,a,n,g,s,b=args
        flags=None
        if app=='J':build(k,govern(jal_shape(sof),a,n,g,s,b))
        else:flags=build_c(k,sof,a,n,g,s,b)
        d[k]=dict(sha256=sha256((t/k).read_bytes()).hexdigest(),flags=flags)
    return d
if __name__=='__main__':
    names=[k for k,spec in variants()]
    if 'build' in sys.argv:
        docs=prepare();(t/'govern.json').write_text(json.dumps(docs))
        print('built governed prefetch',len(docs),flush=True)
    if 'test' in sys.argv:
        measure(read()+['byte64k160x0r1s0','hand1s8r0w0l2b5q0m1u8','hand1s64r0w0l3b5q0m2u8','pump16a20n2s3','band0g1w8l2a20s1m1u8']+names,'govern',10)
