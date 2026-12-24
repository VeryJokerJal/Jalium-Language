from lanes import encode
from rearrange import base, replace
from sweep import build, t
# Test 64-bit scalar transfers and sparse direct loads on actual archive
# plans. The grouped prefix must continue to use the original vectors.


def transfers(s=base,group=1,order=0):
    start=s.index('    first = position();',s.index('armHistogramPairs() = {'))
    stop=s.index('    nextBlock = position();',start)
    holes=s.index('    each i < 32 {',stop)
    done=s.index('    // Four equal halfwords',holes)
    src=s[start:stop];assert '0x0e02_3c00' in src
    a=[];patches=[]
    regs=[3,5,7,10,11,12,13,14]
    for j in range(0,8,group):
        if order==2:
            a+=['sub sp,sp,#64','stp q0,q1,[sp]','stp q2,q3,[sp,#32]']
            assert group==8
        else:
            for r in range(group):
                w=j+r
                a.append(f'umov x{regs[r]},v{w//2}.d[{w%2}]')
        for k in range(4*group):
            if order==2:a.append(f'ldrh w0,[sp,#{2*k}]')
            else:
                word,lane=(k//4,k%4) if order==0 else (k%group,k//group)
                a.append(f'ubfx x0,x{regs[word]},#{16*lane},#16')
            a+=['ldrb w2,[x9,x0]','add w2,w2,#1','strb w2,[x9,x0]']
            patches.append(4*len(a));a.append('nop')
    if order==2:a.append('add sp,sp,#64')
    def iterator(offsets):
        result=''
        for d in offsets:
            result+=f'''do image32(first+{d},0x3740_0002+(position()-first-{d})*8);
do word32(0x9800_0000-(position()-carry)/4);
do word32(0x1800_0000-(position()-first-{d+4})/4);
'''
        return result
    return s[:start]+'    first = position();\n'+encode('\n'.join(a))+s[stop:holes]+iterator(patches)+s[done:]


def direct(s=base,zero=0,mode=0,rot=0):
    a=s.index('armHistogramPairs() = {')
    z=s.index('    do armHistogramDeltaCompare(compare);',a)
    b=s[a:z]
    b=replace(b,'    block = position();','    bypass = position(); do word32(0);\n    block = position();')
    # After the direct loop W6 is the same signed gap that the ordinary
    # loop leaves at its tail. X8 advances exactly to the first tail byte.
    b=replace(b,'    do word32(0x1101_00c6);','    tailAt = position(); do word32(0x1101_00c6);')
    asmcode='''mov w7,#0
Ldirect:
'''
    if mode==1:
        asmcode+='''ldp x3,x5,[x8]
ldp x10,x11,[x8,#16]
ldp x12,x13,[x8,#32]
ldp x14,x15,[x8,#48]
'''
    regs=[3,5,10,11,12,13,14,15]
    if zero==2:asmcode='sub sp,sp,#128\n'+asmcode
    if zero==3:asmcode='sub sp,sp,#128\n'+asmcode
    if zero in (2,3):
        # Aligned dummy bins next to the table. They are never projected.
        # Route zeros across 32 lanes, incrementing the exact zero count
        # separately. Discard high carries into the ignored slots.
        asmcode=asmcode.replace('mov w7,#0','mov w7,#0\nstp xzr,xzr,[sp]\nstp xzr,xzr,[sp,#16]')
    for j in range(32):
        k=(j//8+4*(j%8)) if rot else j
        if mode==0:asmcode+=f'ldrh w0,[x8,#{2*k}]\n'
        elif mode==1:asmcode+=f'ubfx x0,x{regs[k//4]},#{16*(k%4)},#16\n'
        if zero==1:asmcode+=f'cbz w0,Lzero{j}\n'
        if zero in (2,3):
            asmcode+=f'''cmp w0,#0
add x1,sp,#{k}
add x2,x9,x0
csel x1,x1,x2,eq
cinc w7,w7,eq
ldrb w2,[x1]
add w2,w2,#1
strb w2,[x1]
'''
        else:asmcode+='ldrb w2,[x9,x0]\nadd w2,w2,#1\nstrb w2,[x9,x0]\n'
        asmcode+=f'tbnz w2,#8,Lcarry{j}\nLresume{j}:\n'
    asmcode+='''add x8,x8,#64
subs w6,w6,#64
b.hs Ldirect
'''
    if zero:
        asmcode+='ldr w1,[x4]\nadd w1,w1,w7,lsl #1\nstr w1,[x4]\n'
    if zero in (2,3):asmcode+='add sp,sp,#128\n'
    asmcode+='b Ltail\n'
    for j in range(32):
        if zero==1:asmcode+=f'Lzero{j}:\nadd w7,w7,#1\nb Lresume{j}\n'
        asmcode+=f'Lcarry{j}:\n'
        if zero in (2,3):asmcode+=f'cbz w0,Lresume{j}\n'
        asmcode+='''and w1,w0,#255
lsr w0,w0,#8
ldr w2,[x4,x1,lsl #2]
add w2,w2,#256
str w2,[x4,x1,lsl #2]
ldr w2,[x4,x0,lsl #2]
add w2,w2,#256
str w2,[x4,x0,lsl #2]
'''
        asmcode+=f'b Lresume{j}\n'
    asmcode+='Ltail:\nnop'
    b+='do image32(bypass,0x3400_0011+(position()-bypass)*8);\n'
    b+=encode(asmcode)+'do word32(0x1800_0000-(position()-tailAt)/4);\n'
    return s[:a]+b+s[z:]


def make_keys():
    names=[]
    for group in [1,2,4,8]:
        for order in ([0,1,2] if group==8 else [0,1] if group>1 else [0]):
            name=f'extract{group}o{order}';build(name,transfers(base,group,order));names.append(name)
    for mode in range(2):
        for z in range(3):
            for r in range(2):
                name=f'direct{mode}z{z}r{r}';build(name,direct(base,z,mode,r));names.append(name)
    (t/'key-names').write_text(' '.join(names))
    return names
