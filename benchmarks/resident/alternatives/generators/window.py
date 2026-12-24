from rearrange import base, newadvice, replace
from sweep import asm, build, t, words
from retire import emit


def size(fn,shift=5):
    if shift==5:return fn
    begin=fn.index('armHistogramResetPages() = {')
    end=fn.index('// The callback argument',begin)
    clear,step=emit(2,shift,2,1)
    body=words(asm(clear))
    fn=fn[:begin]+'armHistogramResetPages() = {\n'+body+'    0;\n}\n'+fn[end:]
    begin=fn.index('armHistogramRetire(count) = {')
    end=fn.index('\n}',begin)
    body=words(asm(step))
    pos=body.index('do word32(0x94')
    body=body[:pos]+'do word32(0x9800_0000-(position()-count)/4);'+body[body.index(';',pos)+1:]
    return fn[:begin]+'armHistogramRetire(count) = {\n'+body+'    0;'+fn[end:]


def wind(fn,w=32,ahead=32,n=2,group=0,shift=5):
    fn=size(fn,shift)
    fn=replace(fn,'when mapped { do word32(0xa902_392b); }','when mapped { do word32(0xa902_392b); do word32(0xb900_3131); }')
    # If a user consumes a file with a hole or skips a directory entry,
    # the directory guard still forces fallback before any worker can run.
    code=f'''and x7,x1,#{w-1}
cmp x7,#{n}
b.hs Lskip
and x6,x1,#{-w}
mov x12,x0
mov x13,x1
ldr w8,[x12,#48]
add x10,x6,#{w+ahead}
cmp x10,x8
csel x10,x8,x10,hi
cmp x6,#0
add x6,x6,#{ahead}
csel x6,xzr,x6,eq
add x6,x6,x7
add x8,x12,#64
add x8,x8,#2,lsl #12
Lnext:
cmp x6,x10
b.hs Ldone
add x9,x8,x6,lsl #4
'''
    if group==1:code+='''ldp w4,w5,[x9,#8]
lsr w14,w5,#16
cmp w4,#64,lsl #12
b.lo Lsingle
cbnz w14,Lmore
cbnz w5,Lend
Lsingle:
mov w14,#0
Lmore:
and w15,w5,#65535
Lpeer:
'''
    code+='''ldr x0,[x9]
ldr w1,[x9,#8]
add x1,x0,x1
and x0,x0,#-16384
sub x1,x1,x0
mov x2,#3
mov x16,#75
svc #0x80
'''
    if group==1:code+='''add x9,x9,x15,lsl #4
subs w14,w14,#1
b.hs Lpeer
Lend:
'''
    code+=f'''add x6,x6,#{n}
b Lnext
Ldone:
mov x0,x12
mov x1,x13
Lskip:
nop
'''
    begin=fn.index('armHistogramAdvise() = {')
    end=fn.index('// One dispatch',begin)
    return fn[:begin]+'armHistogramAdvise() = {\n'+words(asm(code))+'    0;\n}\n'+fn[end:]


def prepare():
    names=[]
    def add(name,s):
        names.append(name);build(name,s)
    for shift in (3,4,5):
        for n in (1,2,3,4):
            if n==3 and shift==5:continue
            add(f'winS{shift}n{n}',size(newadvice(base,n),shift))
    for w in (8,16,32,64,128):
        for shift in ([3,4,5] if w==16 else [4,5] if w==32 else [5]):
            for ahead in ([0,16,32,64] if w==32 and shift==5 else [16,48] if w==16 and shift==4 else [32]):
                for n in ([2,3] if shift>3 else [2]):
                    for group in (0,1):
                        add(f'winW{w}a{ahead}n{n}g{group}s{shift}',wind(base,w,ahead,n,group,shift))
    (t/'win-names').write_text(' '.join(names))
    return names
