"""Experimental register-only compaction for exact counting of unordered bytes."""
from pathlib import Path
import sys
import subprocess

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import symmetric as sym
from method import require
import bench


def stripe(kind):
    if not kind:
        return ''
    a = ''
    for x,y in [(0,1),(2,3)]:
        if kind in (1,2,3):
            inst = ['','uzp','trn','zip'][kind]
            a += f'''{inst}1 v4.16b,v{x}.16b,v{y}.16b
{inst}2 v{y}.16b,v{x}.16b,v{y}.16b
mov v{x}.16b,v4.16b
'''
        elif kind==4:
            a += f'''ext v{y}.16b,v{y}.16b,v{y}.16b,#8
ext v{x}.16b,v{x}.16b,v{x}.16b,#{2+2*x}
'''
        elif kind==5:
            a += f'rev64 v{y}.16b,v{y}.16b\n'
    return a

def stage(shape):
    if shape==0:
        return ''
    if shape<=3:
        # Move the minimum to the first vector using three comparators.
        # Optionally complete the 4-way network in two more comparisons.
        a = '''umin v4.16b,v0.16b,v1.16b
umax v5.16b,v0.16b,v1.16b
umin v6.16b,v2.16b,v3.16b
umax v7.16b,v2.16b,v3.16b
umin v0.16b,v4.16b,v6.16b
umax v1.16b,v4.16b,v6.16b
'''
        if shape==1:
            return a+'''mov v2.16b,v5.16b
mov v3.16b,v7.16b
'''
        return a+'''umin v4.16b,v5.16b,v7.16b
umax v3.16b,v5.16b,v7.16b
umax v2.16b,v4.16b,v1.16b
umin v1.16b,v4.16b,v1.16b
'''
    if shape==4:
        return stage(2)+'''ext v4.16b,v0.16b,v0.16b,#8
umax v5.16b,v4.16b,v0.16b
umin v6.16b,v4.16b,v0.16b
zip1 v0.2d,v6.2d,v5.2d
'''
    if shape==5:
        return stage(2)+'''ext v4.16b,v0.16b,v0.16b,#8
umin v6.16b,v4.16b,v0.16b
umax v7.16b,v4.16b,v0.16b
uzp1 v4.8b,v6.8b,v6.8b
uzp2 v5.8b,v6.8b,v6.8b
umin v0.8b,v4.8b,v5.8b
umax v5.8b,v4.8b,v5.8b
zip1 v0.2s,v0.2s,v5.2s
zip1 v0.2d,v0.2d,v7.2d
'''
    raise ValueError(shape)

def skip(shape):
    if shape==0:
        return ''
    result = ''
    for i in ([0] if shape==1 else [1,0] if shape in (2,4,5) else [3,2,1,0]):
        result += f'''umaxv b4,v{i}.16b
fmov w0,s4
cbz w0,Ltake{i+1}
'''
    return result

def lane(i,route):
    if route==0:
        return ''
    if route==8:
        return f'''cmeq v20.8h,v{i}.8h,#0
bit v{i}.16b,v12.16b,v20.16b
ssubw v16.4s,v16.4s,v20.4h
ssubw2 v17.4s,v17.4s,v20.8h
'''
    if route==64:
        x = [16,18,8,10][i]
        return f'''cmeq v20.16b,v{i}.16b,#0
bit v{i}.16b,v{12+i}.16b,v20.16b
ssubw v{x}.8h,v{x}.8h,v20.8b
ssubw2 v{x+1}.8h,v{x+1}.8h,v20.16b
'''
    raise ValueError

def restore(route):
    if route==0:
        return ''
    if route==8:
        return '''add x10,x4,#896
ldp q0,q1,[x10]
shl v16.4s,v16.4s,#1
shl v17.4s,v17.4s,#1
sub v0.4s,v0.4s,v16.4s
sub v1.4s,v1.4s,v17.4s
stp q0,q1,[x10]
'''
    a = 'add x10,x4,#640\n'
    for r in [16,17,18,19,8,9,10,11]:
        a += f'''ldp q0,q1,[x10]
usubw v0.4s,v0.4s,v{r}.4h
usubw2 v1.4s,v1.4s,v{r}.8h
stp q0,q1,[x10],#32
'''
    return a

def generate(shape,perm,route):
    # Only re-order the four live vectors after comparing the original
    # bytes to every peer. Keep V30 intact for the next difference mask.
    # X15 holds the actual start, including on reentry for a suffix.
    # The consumed length is X8-X15 even if a dense prefix exited early.
    code='''stp x29,x30,[sp,#-16]!
mov x29,sp
stp d8,d9,[sp,#-16]!
stp d10,d11,[sp,#-16]!
stp d12,d13,[sp,#-16]!
stp d14,d15,[sp,#-16]!
sub sp,sp,#16,lsl #12
mov x9,sp
mov x15,x8
movi v0.16b,#0
mov x10,x4
mov w0,#16
Lzero:
stp q0,q0,[x10],#32
stp q0,q0,[x10],#32
subs w0,w0,#1
b.ne Lzero
mov x10,x9
mov w0,#512
Lclear:
stp q0,q0,[x10],#32
stp q0,q0,[x10],#32
stp q0,q0,[x10],#32
stp q0,q0,[x10],#32
subs w0,w0,#1
b.ne Lclear
'''
    if route:
        for i in range(1 if route==8 else 4):
            code += f'ldr q{12+i},Lkeys{i}\n'
        for i in ([16,17] if route==8 else [8,9,10,11,16,17,18,19]):
            code += f'movi v{i}.4s,#0\n'
    code += '''sub w6,w6,#64
Lbody:
ldp q0,q1,[x8]
ldp q2,q3,[x8,#32]
brk #0x6a1
'''
    code += stripe(perm)+stage(shape)+skip(shape)
    for i in range(4):
        code += f'Ltake{i}:\n'
        # Only skip complete vectors before routing for routed policies.
        if shape in (4,5) and i==0:
            require(route==0,'partial skip')
            code += 'fmov x0,d0\ncbz x0,Lagain4\n'
            if shape==5:
                code += 'cbz w0,Lagain2\n'
        code += lane(i,route)
        for j in range(8):
            r = i*8+j
            code += f'''Lagain{r}:
umov w0,v{i}.h[{j}]
ldrb w2,[x9,x0]
add w2,w2,#1
strb w2,[x9,x0]
tbnz w2,#8,Loverflow{r}
Lresume{r}:
'''
    code += '''Ltake4:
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
    # Remove the artificial hits before projecting the count table.
    # Derive bin 0 from conservation of mass. The skipped vectors, tails
    # and zero bytes left in ordinary pairs are all accounted for.
    code += restore(route)
    code += '''brk #0x6a3
str wzr,[x4]
mov x10,x4
movi v20.4s,#0
movi v21.4s,#0
mov w0,#32
Ltotal:
ldp q0,q1,[x10],#32
add v20.4s,v20.4s,v0.4s
add v21.4s,v21.4s,v1.4s
subs w0,w0,#1
b.ne Ltotal
add v20.4s,v20.4s,v21.4s
addv s20,v20.4s
fmov w1,s20
sub x0,x8,x15
sub w0,w0,w1
str w0,[x4]
add sp,sp,#16,lsl #12
ldp d14,d15,[sp],#16
ldp d12,d13,[sp],#16
ldp d10,d11,[sp],#16
ldp d8,d9,[sp],#16
ldp x29,x30,[sp],#16
brk #0x6a2
ret
Lcarry:
and w1,w0,#255
lsr w0,w0,#8
ldr w2,[x4,x1,lsl #2]
add w2,w2,#256
str w2,[x4,x1,lsl #2]
ldr w2,[x4,x0,lsl #2]
add w2,w2,#256
str w2,[x4,x0,lsl #2]
ret
'''
    for i in range(32):
        code += f'Loverflow{i}:\nbl Lcarry\nb Lresume{i}\n'
    if route==8:
        code += 'Lkeys0:\n.byte '+','.join(str(224+i//2) for i in range(16))+'\n'
    if route==64:
        for i in range(4):
            code += f'Lkeys{i}:\n.byte '+','.join(str(160+16*i+j) for j in range(16))+'\n'
    return code

def lower(src,code):
    # One placeholder becomes a local call to the stock projector.
    # This never widens a relative branch in the assembled kernel.
    data=sym.lower(src,code)
    data=bench.once(data,'    do word32(0xd420d460);','    project = position(); do word32(0);')
    site='    do armHistogramDeltaCompare(compare);'
    return bench.once(data,site,'''    do image32(project,0x9400_0000+(position()-project)/4);
    do armHistogramProject();
    do word32(0xd65f_03c0);
'''+site)

def cases():
    for shape in range(6):
        for layout in ([0] if not shape else range(6)):
            for route in ([0,8,64] if shape<4 else [0]):
                yield f'Jerase{shape}l{layout}r{route}', (shape,layout,route)


def trace(asm):
    # Diagnostic only. Every counted path enters the unrolled loop at a
    # multiple of four input bytes. Record the mass actually incremented
    # for each invocation. Register X15 remains the initial input pointer.
    asm = bench.once(asm,'mov x15,x8','mov x15,x8\nmov x16,#0')
    for i in range(0,32,2):
        label = f'Lagain{i}:'
        asm = bench.once(asm,label,label+'\nadd x16,x16,#4')
    return bench.once(asm,'brk #0x6a2','''stp x15,x8,[sp,#-32]!
stp x16,x17,[sp,#16]
mov x0,#2
mov x1,sp
mov x2,#32
mov x16,#4
svc #0x80
// Two pairs shared this 32-byte diagnostic record. Restore the
// original entry SP before re-entering the delta continuation.
ldp x16,x17,[sp,#16]
ldp x15,x8,[sp],#32
cmp x0,#32
b.eq Lrecorded
mov x0,#94
mov x16,#1
svc #0x80
brk #0
Lrecorded:
brk #0x6a2''')


def c_units(lab):
    g = (lab/'final3/group.c').read_text()
    p = (lab/'final3/panels.h').read_text()
    src = ('#include "schedule.h"\n'+p[:p.index('static inline void resident_count')]+
           (HERE/'erase.h').read_text()+'\n'+g[g.index('// Same archive plan'):])
    flags = list(bench.FLAGS)+['-DIO=2','-DPARALLEL=1','-DCHUNK=1048576',
                               '-DSPAN=1048576','-DMETHOD=2','-DWINDOW=33554432',
                               '-DWIDTH=8','-DCHECK_RUN=0','-DLEADERS=3','-DPEERS=4',
                               '-DMASK=1','-DLIMIT=0','-DNEAR=1']
    for k,(shape,perm,route) in cases():
        more = [f'-DSHAPE={shape}',f'-DPERMUTE={perm}',f'-DROUTE={route}']
        yield 'C'+k[1:],src,flags+more


def build(lab,out):
    import tempfile
    source = ''.join(f.read_text() for f in sorted((bench.PROJECT/'compiler/self').glob('*.jal')))
    planner = (HERE.parent/'plan.jal').read_bytes()
    result = {}
    with tempfile.TemporaryDirectory(prefix='jal-erase-') as tmp:
        compiler = Path(tmp)/'compiler'
        for k,spec in cases():
            asm = generate(*spec)
            code = lower(source,asm).encode()
            (out/(k+'.s')).write_text(asm)
            bench.jal(bench.PROJECT/'bin/jalc',code,compiler)
            app = bench.jal(compiler,planner,out/k)
            item = result[k] = dict(sha256=bench.digest(app),source=bench.digest(code),
                                    assembly=bench.digest(asm.encode()),compiler=bench.sha(compiler))
            # All three routing variants visit the same zero tests, but
            # measure all of them independently as a cross-check.
            code = lower(source,trace(asm)).encode()
            bench.jal(bench.PROJECT/'bin/jalc',code,compiler)
            observed = bench.jal(compiler,planner,out/(k+'-visited'))
            item.update(probe=bench.digest(observed),trace=bench.digest(code))
    for k,src,options in c_units(lab):
        unit=out/(k+'.c')
        unit.write_text(src)
        subprocess.run(['clang',*options,'-I',lab/'final3',unit,'-o',out/k],timeout=120,check=True)
        result[k]=dict(sha256=bench.sha(out/k),source=bench.sha(unit),flags=options)
    return result
