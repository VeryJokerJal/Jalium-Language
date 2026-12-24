"""Controlled changes to page preparation. No changes to the counting code.

The wire experiments use only private process lifetimes. Each callback may
wire at most 1 MiB of its own view and must unlock it before advancing.
These variants fail the experiment if either system call fails.
"""
from pathlib import Path
import struct
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'counters'))
import bench
import symmetric
from method import require

# For the three leading callbacks, avoid page protection when doing any
# actual loads, since the offset can lag behind the last reader. Calls
# made by the consumer itself operate only on its own interior whole pages.
# (prepare by leaders, prepare by actual consumer, protect after last use)
POLICIES = {
    'plain': ('none', 'none', False),
    'advice': ('hint', 'none', False),
    'touch': ('touch', 'none', False),
    'wire': ('wire', 'none', False),
    'retire': ('none', 'none', True),
    'local': ('none', 'hint', True),
    'own': ('none', 'wire', True),
    'both': ('hint', 'wire', True),
    'ahead': ('hint', 'prefetch', True),
    'fault': ('hint', 'touch', True),
}
JOBS = {'Jvm'+label: spec for label,spec in POLICIES.items()}


def generate(team, local, retire, *, trace=False):
    # x0 and x1 must be restored for the caller. Keep the syscall
    # parameters live across calls only in x2..x15 and preserve x30.
    require(not (team in ('touch', 'wire') and retire), 'Unordered protection')
    def note(is_local):
        if not trace:
            return ''
        # Diagnose the exact ranges including clipped tails and peer
        # ownership. Never log virtual addresses or payload contents.
        return f"""ldr x3,[x12,#32]
sub x3,x6,x3
sub x4,x7,x6
stp x3,x4,[sp,#-32]!
mov x5,#{int(is_local)}
stp x13,x5,[sp,#16]
mov x0,#2
mov x1,sp
mov x2,#32
mov x16,#4
svc #0x80
add sp,sp,#32
cmp x0,#32
b.ne Lwritefail
"""

    def action(kind):
        if kind == 'none':
            return ''
        if kind in ('touch', 'prefetch'):
            op = 'ldrb wzr,[x6]' if kind=='touch' else 'prfm pldl2keep,[x6]'
            return f'''Lpage:
{op}
add x6,x6,#4,lsl #12
cmp x6,x7
b.lo Lpage
'''
        if kind == 'wire':
            return '''mov x0,x6
sub x1,x7,x6
mov x16,#203
svc #0x80
b.cs Lfail
mov x0,x6
sub x1,x7,x6
mov x16,#204
svc #0x80
b.cs Lfail
'''
        if kind == 'hint':
            return '''mov x0,x6
sub x1,x7,x6
mov x2,#3
mov x16,#75
svc #0x80
'''
        raise ValueError(kind)
    code = '''mov x12,x0
mov x13,x1
'''
    if team != 'none':
        code += '''cmp x1,#3
b.hs Llocal
ldp x9,x10,[x0,#32]
add x10,x9,x10
add x8,x9,x1,lsl #20
Lsegment:
cmp x8,x10
b.hs Llocal
mov x6,x8
add x7,x8,#256,lsl #12
cmp x7,x10
csel x7,x7,x10,lo
''' + note(False) + action(team) + '''add x8,x8,#768,lsl #12
b Lsegment
Llocal:
'''
    if local != 'none':
        code += '''add x8,x12,#64
add x8,x8,#2,lsl #12
add x8,x8,x13,lsl #4
ldp w9,w10,[x8,#8]
cmp w9,#64,lsl #12
b.lo Lsingle
cbz w10,Lsingle
lsr w11,w10,#16
cbz w11,Ldone
and x10,x10,#65535
b Ljob
Lsingle:
mov w11,#0
mov x10,#0
Ljob:
ldr x6,[x8]
ldr w7,[x8,#8]
add x7,x6,x7
mov x9,#16383
add x6,x6,x9
and x6,x6,#-16384
and x7,x7,#-16384
cmp x6,x7
b.hs Lnext
''' + note(True) + action(local) + '''Lnext:
add x8,x8,x10,lsl #4
subs w11,w11,#1
b.hs Ljob
'''
    if 'wire' in (team,local):
        code += '''b Ldone
Lfail:
mov x0,#93
mov x16,#1
svc #0x80
brk #0
'''
    if trace:
        code += '''b Ldone
Lwritefail:
mov x0,#94
mov x16,#1
svc #0x80
brk #0
'''
    code += '''Ldone:
mov x0,x12
mov x1,x13
'''
    return code if (team,local)!=('none','none') else 'nop\n'


def lower(src, code, *, retire=True):
    if not retire:
        src = bench.once(src, 'lastUse = { mapped => armHistogramLastUse(at,outer,owner,index); 0; };',
                         'lastUse = 0;')
    words = ''.join(f'    do word32(0x{op:08x});\n'
                    for op, in struct.iter_unpack('<I',symmetric.assemble(code)))
    start = src.index('armHistogramAdvise() = {')
    end = src.index('\n}',start)
    return src[:start]+'armHistogramAdvise() = {\n'+words+'    0;'+src[end:]


def source(src, spec):
    return lower(src,generate(*spec),retire=spec[-1])


C_PAGE = """
#include <stdint.h>
#include <sys/mman.h>
#include <unistd.h>

static inline void stage(const uint8_t *lo, const uint8_t *hi, int mode) {
    if (lo >= hi) return;
    if (mode==1) {
        (void)madvise((void *)lo, (size_t)(hi-lo), MADV_WILLNEED);
    } else if (mode==2) {
        if (mlock(lo, (size_t)(hi-lo)) || munlock(lo, (size_t)(hi-lo))) _exit(93);
    } else if (mode==3 || mode==4) {
        for (uintptr_t p=(uintptr_t)lo; p<(uintptr_t)hi; p+=16384) {
            if (mode==3) (void)*(const volatile uint8_t *)p;
            else __asm__ volatile("prfm pldl2keep,[%0]"::"r"(p));
        }
    }
}

static inline void prepare(const uint8_t *data, const struct job *job) {
    uintptr_t a = (uintptr_t)(data+job->lo);
    uintptr_t b = (uintptr_t)(data+job->hi);
    uintptr_t start = (a+16383) & ~(uintptr_t)16383, end = b & ~(uintptr_t)16383;
    if (start<end) stage((const uint8_t *)start, (const uint8_t *)end, LOCAL);
}
"""

CALLS = """    if (TEAM && rank<3) {
        for (size_t i=rank*CHUNK; i<bytes; i+=3*CHUNK)
            stage(data+i,data+i+CHUNK,TEAM);
    }
    if (job->parent) return;
    if (LOCAL) {
        prepare(data,job);
        for (unsigned j=0;j<job->peers;j++) prepare(data,&jobs[job->peer[j]]);
    }"""


def c_units(lab):
    a = (lab/'final3/group.c').read_text()
    a = bench.once(a,'#include "schedule.h"', '')
    a = bench.once(a,'    prepare_pages(data,bytes,rank,i,hi);\n    if (job->parent) return;',CALLS)
    modes = dict(none=0, hint=1, wire=2, touch=3, prefetch=4)
    flags = list(bench.FLAGS)+['-DIO=2','-DPARALLEL=1','-DCHUNK=1048576','-DMETHOD=2',
                               '-DWINDOW=33554432','-DWIDTH=8','-DCHECK_RUN=1',
                               '-DPEERS=4','-DMASK=1','-DLIMIT=0','-DNEAR=1']
    for k,(team,local,retire) in JOBS.items():
        end = '#include "finish.h"' if retire else 'static inline void finish(unsigned k) {(void)k;}'
        code = bench.once(a,'#include "finish.h"',C_PAGE+'\n'+end)
        yield 'C'+k[1:],code,flags+[f'-DTEAM={modes[team]}',f'-DLOCAL={modes[local]}']


def build(lab,out):
    src = ''.join(p.read_text() for p in sorted((bench.PROJECT/'compiler/self').glob('*.jal')))
    app = (HERE.parent/'plan.jal').read_bytes()
    records = {}
    for k,spec in JOBS.items():
        asm = generate(*spec)
        mod = source(src,spec).encode()
        (out/(k+'.s')).write_text(asm)
        tool = out/(k+'-compiler')
        bench.jal(bench.PROJECT/'bin/jalc',mod,tool)
        bench.jal(tool,app,out/k)
        records[k] = dict(sha256=bench.sha(out/k),compiler=bench.sha(tool),
                          source=bench.digest(mod),assembly=bench.digest(asm.encode()))
        if spec[:2] != ('none','none'):
            diagnostic = lower(src,generate(*spec,trace=True),retire=spec[-1])
            with tempfile.TemporaryDirectory(prefix='jal-pager-') as folder:
                emitter = Path(folder)/'probecc'
                bench.jal(bench.PROJECT/'bin/jalc',diagnostic.encode(),emitter)
                bench.jal(emitter,app,out/(k+'-pages'))
            records[k]['diagnostic'] = bench.sha(out/(k+'-pages'))
    for k,code,flags in c_units(lab):
        unit = out/(k+'.c')
        unit.write_text(code)
        subprocess.run(['clang',*flags,'-I',lab/'final3',unit,'-o',out/k],check=True,timeout=120)
        records[k] = dict(sha256=bench.sha(out/k),source=bench.sha(unit),flags=flags)
    return records
