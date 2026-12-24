"""Generate the native pair-count variants for the complete, unchanged archive planner."""
from functools import lru_cache
from pathlib import Path
import struct
import sys
import tempfile
import subprocess

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent/'counters'))
import bench
from method import require


def candidates():
    # Dense ordered, canonical order in a square, compact triangular.
    for shape in range(3):
        for step in (0, 1024, 1920):
            for cross in (0,1):
                for route in (0,1):
                    yield f'Jfold{shape}p{step}x{cross}r{route}', (shape,step,cross,route)


def key(a,b,shape):
    if not shape:
        return a*256+b
    lo,hi = sorted((a,b))
    return (hi*256 if shape==1 else hi*(hi+1)//2)+lo


def read_text(data):
    # Read literal pool bytes as well as instructions, rejecting external
    # relocations. The two local branches back into the emitter are patched
    # only after the final application layout is known.
    magic,cpu,_,kind,ncmd = struct.unpack_from('<5I',data)
    require((magic,cpu,kind)==(0xfeedfacf,0x100000c,1),'arm64 object expected')
    pos = 32
    for _ in range(ncmd):
        tag,length = struct.unpack_from('<II', data,pos)
        if tag==25:
            count = struct.unpack_from('<I',data,pos+64)[0]
            for i in range(count):
                start = pos+72+i*80
                if data[start:start+16].rstrip(b'\0') != b'__text':
                    continue
                size,offset,_,_,relocs = struct.unpack_from('<Q4I',data,start+40)
                require(relocs==0 and size>0 and size%4==0 and offset+size<=len(data),'Text section')
                return data[offset:offset+size]
        pos += length
    raise ValueError('Missing text section')


@lru_cache(None)
def assemble(code):
    with tempfile.TemporaryDirectory(prefix='jal-symmetric-') as folder:
        obj = Path(folder)/'body.o'
        subprocess.run(['clang','-mcpu=native','-c','-x','assembler','-o',obj,'-'],
                       input=('.text\n'+code+'\n').encode(),check=True,timeout=60)
        return read_text(obj.read_bytes())


def indices(shape,cross):
    # Produce 32 pair keys. Pairing across vectors saves both deinterleaves.
    if not shape and not cross:
        return ''
    if shape==1 and not cross:
        return ''.join(f'rev16 v4.16b,v{i}.16b\numax v{i}.8h,v4.8h,v{i}.8h\n'
                       for i in range(4))
    code = ''
    for i in (0,2):
        if shape<2:
            code += f'''zip1 v4.16b,v{i}.16b,v{i+1}.16b
zip2 v{i+1}.16b,v{i}.16b,v{i+1}.16b
mov v{i}.16b,v4.16b
'''
            if shape:
                for r in (i,i+1):
                    code += f'rev16 v4.16b,v{r}.16b\numax v{r}.8h,v4.8h,v{r}.8h\n'
            continue
        if not cross:
            code += f'''uzp1 v4.16b,v{i}.16b,v{i+1}.16b
uzp2 v5.16b,v{i}.16b,v{i+1}.16b
'''
        a,b = (i,i+1) if cross else (4,5)
        # h(h+1)/2 + l = (h+l) + h(h-1)/2. With h=0 the wrapped
        # predecessor is 255 but its multiplier is zero. Maximum 32895.
        code += f'''umin v20.16b,v{a}.16b,v{b}.16b
umax v21.16b,v{a}.16b,v{b}.16b
sub v22.16b,v21.16b,v31.16b
uaddl v{i}.8h,v20.8b,v21.8b
uaddl2 v{i+1}.8h,v20.16b,v21.16b
umull v23.8h,v21.8b,v22.8b
umull2 v24.8h,v21.16b,v22.16b
usra v{i}.8h,v23.8h,#1
usra v{i+1}.8h,v24.8h,#1
'''
    return code


def spread():
    code = ''
    for i in range(4):
        code += f'''cmeq v{20+i}.8h,v{i}.8h,#0
bit v{i}.16b,v7.16b,v{20+i}.16b
'''
    return code+'''add v5.8h,v20.8h,v21.8h
add v6.8h,v22.8h,v23.8h
add v5.8h,v5.8h,v6.8h
ssubw v16.4s,v16.4s,v5.4h
ssubw2 v17.4s,v17.4s,v5.8h
'''


def unbias():
    return '''add x10,x4,#896
ldp q0,q1,[x10]
shl v16.4s,v16.4s,#1
shl v17.4s,v17.4s,#1
sub v0.4s,v0.4s,v16.4s
sub v1.4s,v1.4s,v17.4s
stp q0,q1,[x10]
add v16.4s,v16.4s,v17.4s
addv s16,v16.4s
fmov w0,s16
ldr w1,[x4]
add w1,w1,w0
str w1,[x4]
'''


def project(shape):
    # R=0..255. Add columns directly and accumulate row totals in SIMD.
    # On a diagonal the scalar row addition follows the column addition.
    code = '''mov w7,#0
Lrow:
mov x10,x4
movi v20.4s,#0
'''
    if shape:
        code += 'add w5,w7,#1\n'
    else:
        code += 'mov w5,#256\n'
    if shape==1:
        code += 'add x9,x14,x7,lsl #9\n'
    return code+'''cmp w5,#16
b.lo Lfew
Lline:
ldp q0,q1,[x9],#32
ldp q2,q3,[x10]
ldp q4,q5,[x10,#32]
uaddw v2.4s,v2.4s,v0.4h
uaddw2 v3.4s,v3.4s,v0.8h
uaddw v4.4s,v4.4s,v1.4h
uaddw2 v5.4s,v5.4s,v1.8h
uadalp v20.4s,v0.8h
uadalp v20.4s,v1.8h
stp q2,q3,[x10]
stp q4,q5,[x10,#32]
add x10,x10,#64
sub w5,w5,#16
cmp w5,#16
b.hs Lline
Lfew:
addv s20,v20.4s
fmov w1,s20
cbz w5,Lrowend
Lcolumn:
ldrh w2,[x9],#2
ldr w0,[x10]
add w0,w0,w2
str w0,[x10],#4
add w1,w1,w2
subs w5,w5,#1
b.ne Lcolumn
Lrowend:
ldr w0,[x4,x7,lsl #2]
add w0,w0,w1
str w0,[x4,x7,lsl #2]
add w7,w7,#1
cmp w7,#256
b.ne Lrow
'''


def carry(shape):
    # W0 = key, W2 = amount. Keep the input, the output, the private
    # table, the loop limit, the active stride and all vectors intact.
    code = 'Lcarry:\n'
    if shape==2:
        code += '''mov w7,#0
mov w12,#128
Lsearch:
orr w13,w7,w12
madd w14,w13,w13,w13
cmp w14,w0,lsl #1
csel w7,w13,w7,ls
lsr w12,w12,#1
cbnz w12,Lsearch
madd w1,w7,w7,w7
sub w0,w0,w1,lsr #1
'''
    else:
        code += '''lsr w7,w0,#8
and w0,w0,#255
'''
    return code + '''ldr w1,[x4,x0,lsl #2]
add w1,w1,w2
str w1,[x4,x0,lsl #2]
ldr w1,[x4,x7,lsl #2]
add w1,w1,w2
str w1,[x4,x7,lsl #2]
ret
'''


def flush(step,entries):
    # There are at most 32*step new pairs before the next pass.
    # Test one cache line at a time. Only a high counter needs decoding.
    # 65536-32*step is a power of two, so OR cannot spuriously mix bits
    # from distinct low cells to cross the threshold.
    limit = 65536-32*step
    require(limit & (limit-1)==0 and limit>0, 'Step')
    return f'''Lcheck:
mov x10,x9
mov w11,#{entries//64}
Lpanel:
ldp q20,q21,[x10]
ldp q22,q23,[x10,#32]
ldp q24,q25,[x10,#64]
ldp q26,q27,[x10,#96]
orr v20.16b,v20.16b,v21.16b
orr v22.16b,v22.16b,v23.16b
orr v24.16b,v24.16b,v25.16b
orr v26.16b,v26.16b,v27.16b
orr v20.16b,v20.16b,v22.16b
orr v24.16b,v24.16b,v26.16b
orr v20.16b,v20.16b,v24.16b
umaxv h20,v20.8h
umov w12,v20.h[0]
cmp w12,#{limit}
b.hs Lrepair
Ladvance:
add x10,x10,#128
subs w11,w11,#1
b.ne Lpanel
mov w15,#{step}
b Lnext
Lrepair:
mov w3,#0
Lcell:
ldrh w2,[x10,x3,lsl #1]
cmp w2,#{limit}
b.lo Lskip
strh wzr,[x10,x3,lsl #1]
sub x0,x10,x9
add w0,w3,w0,lsr #1
bl Lcarry
Lskip:
add w3,w3,#1
cmp w3,#64
b.ne Lcell
b Ladvance
'''


def generate(shape,step,cross,route):
    entries = 32896 if shape==2 else 65536
    code = f'''stp x29,x30,[sp,#-16]!
mov x29,sp
sub sp,sp,#{entries*2//4096},lsl #12
'''
    if entries*2%4096:
        code += f'sub sp,sp,#{entries*2%4096}\n'
    code += f'''mov x9,sp
movi v0.16b,#0
mov x10,x4
mov w0,#16
Lzero:
stp q0,q0,[x10],#32
stp q0,q0,[x10],#32
subs w0,w0,#1
b.ne Lzero
mov x10,x9
mov w0,#{entries//64}
Lclear:
stp q0,q0,[x10],#32
stp q0,q0,[x10],#32
stp q0,q0,[x10],#32
stp q0,q0,[x10],#32
subs w0,w0,#1
b.ne Lclear
'''
    if shape==2:
        code += 'movi v31.16b,#1\n'
    if route:
        code += 'ldr q7,Lkeys\nmovi v16.4s,#0\nmovi v17.4s,#0\n'
    if step:
        code += f'mov w15,#{step}\n'
    code += '''sub w6,w6,#64
Lbody:
ldp q0,q1,[x8]
ldp q2,q3,[x8,#32]
brk #0x6a1
'''
    code += indices(shape,cross)
    if route:
        code += spread()
    for i in range(32):
        code += f'''umov w0,v{i//8}.h[{i%8}]
ldrh w2,[x9,x0,lsl #1]
add w2,w2,#1
strh w2,[x9,x0,lsl #1]
'''
        if not step:
            code += f'tbnz w2,#16,Loverflow{i}\nLresume{i}:\n'
    if step:
        code += 'subs w15,w15,#1\nb.eq Lcheck\n'
    code += '''Lnext:
add x8,x8,#64
subs w6,w6,#64
b.hs Lbody
adds w6,w6,#64
b.eq Ldone
Ltail:
ldrb w0,[x8],#1
ldr w1,[x4,x0,lsl #2]
add w1,w1,#1
str w1,[x4,x0,lsl #2]
subs w6,w6,#1
b.ne Ltail
Ldone:
'''
    if route:
        code += unbias()
    if shape==1:
        code += 'mov x14,x9\n'
    code += project(shape)
    code += 'mov sp,x29\nldp x29,x30,[sp],#16\nbrk #0x6a2\nret\n'
    code += carry(shape)
    if step:
        code += flush(step,entries)
    else:
        for i in range(32):
            code += f'Loverflow{i}:\nbl Lcarry\nb Lresume{i}\n'
    if route:
        code += 'Lkeys:\n.hword '+','.join(str(key(j,j,shape)) for j in range(224,232))+'\n'
    return code


def lower(src, code):
    data = assemble(code)
    labels = {0xd4200000+(0x6a1<<5):'compare',0xd4200000+(0x6a2<<5):'finish'}
    text = ['armHistogramPairs() = {','    do armHistogramDeltaEnter();', '    normal = position();']
    for (op,) in struct.iter_unpack('<I', data):
        site = labels.pop(op,None)
        text.append(f'    {site} = position(); do word32(0);' if site else
                    f'    do word32(0x{op:08x});')
    require(not labels, 'Missing patch site')
    text += ['    do armHistogramDeltaCompare(compare);', '    armHistogramDeltaFinish(finish,normal);','}']
    a = src.index('armHistogramPairs() = {')
    b = src.index('\n}',a)+2
    return src[:a]+'\n'.join(text)+src[b:]


def vimage_controls():
    for grouped in (0,1):
        for width in (0, 4096):
            for tile in (0,1):
                yield f'Cimage{grouped}w{width}t{tile}', (grouped, width, tile)


LIBRARY = """
#include <Accelerate/Accelerate.h>
#include <stdlib.h>
static inline void resident_count(const uint8_t *restrict p, unsigned n,
                                  uint32_t out[restrict static 256]) {
    unsigned width = ROW ? ROW : n;
    unsigned rows = width ? n/width : 0;
    if (rows) {
        vImage_Buffer input = { .data=(void *)p, .height=rows, .width=width, .rowBytes=width };
        vImagePixelCount bins[256];
        vImage_Error result = vImageHistogramCalculation_Planar8(
                &input, bins, TILE ? kvImageNoFlags : kvImageDoNotTile);
        if (result != kvImageNoError) abort();
        for (unsigned k = 0; k<256; ++k) out[k] += (uint32_t)bins[k];
    }
    for (unsigned i = rows*width; i<n; ++i) out[p[i]]++;
}
"""


def c_units(lab):
    group = (lab/'final3/group.c').read_text()
    solo = (lab/'final3/retire.c').read_text()
    panels = (lab/'final3/panels.h').read_text()
    prefix = panels[:panels.index('static inline void resident_count')]
    archive = group[group.index('// Same archive plan'):]
    table = (HERE/'symmetric.h').read_text()
    body = '#include "schedule.h"\n'+table+'\n'+archive
    flags = list(bench.FLAGS)+['-DIO=2','-DPARALLEL=1','-DCHUNK=1048576',
                               '-DSPAN=1048576','-DMETHOD=2','-DWINDOW=33554432',
                               '-DWIDTH=8','-DCHECK_RUN=0']
    grouped = ['-DLEADERS=3','-DPEERS=4','-DMASK=1','-DLIMIT=0','-DNEAR=1']
    for name,(shape,step,cross,route) in candidates():
        macros = [f'-DSHAPE={shape}',f'-DSTEP={step}',f'-DCROSS={cross}',f'-DROUTE={route}']
        yield 'C'+name[1:], body, flags + grouped + macros
    for name,(peers,width,tile) in vimage_controls():
        if peers:
            source = bench.once(group,'#include "panels.h"',prefix + LIBRARY)
        else:
            source = bench.once(solo,'#include "panels.h"',LIBRARY)
        options = flags + (grouped if peers else ['-DLEADERS=2'])
        yield name,source,options+[f'-DROW={width}',f'-DTILE={tile}','-framework','Accelerate']


def build(lab,out):
    src = ''.join(p.read_text() for p in sorted((bench.PROJECT/'compiler/self').glob('*.jal')))
    app = (HERE.parent/'plan.jal').read_bytes()
    result = {}
    tool = bench.PROJECT/'bin/jalc'
    for k,spec in candidates():
        asm = generate(*spec)
        mod = lower(src,asm).encode()
        (out/(k+'.s')).write_text(asm)
        bench.jal(tool,mod,out/(k+'-compiler'))
        bench.jal(out/(k+'-compiler'),app,out/k)
        result[k] = dict(sha256=bench.sha(out/k), compiler=bench.sha(out/(k+'-compiler')),
                         source=bench.digest(mod), assembly=bench.digest(asm.encode()))
    for k,code,flags in c_units(lab):
        unit = out/(k+'.c')
        unit.write_text(code)
        subprocess.run(['clang',*flags,'-I',lab/'final3',unit,'-o',out/k],check=True,timeout=120)
        result[k] = dict(sha256=bench.sha(out/k),source=bench.sha(unit),flags=flags)
    return result
