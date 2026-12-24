"""Generalize 00:00 physical key spreading to each byte independently.
Counts are projected back after one scan. No warm dictionary or payload values.
"""
import struct
from rearrange import base, replace
from keys import transfers
from lanes import encode, lane
from sweep import build, t, words
from producer import pipeline
from window import wind


def colour(s=base,lanes=32,start=192,second=0,skiprun=False,seq=0):
    assert lanes in (32,64) and start+lanes<=256
    assert not second or lanes==32
    # A 1 MiB job hits a 16-bit accumulator lane at most 32768 times.
    # A replacement key remains a valid real key. Use the original mask
    # to recover exactly the number of artificial occurrences in each bin.
    a=s.index('armHistogramPairs() = {');z=s.index('    do armHistogramDeltaCompare(compare);',a)
    b=s[a:z]
    def patch(i,j,x):
        nonlocal b
        m=b.index(i);n=b.index(j,m)
        b=b[:m]+x+b[n:]
    store='\n'.join(f'stp d{i},d{i+1},[sp,#-16]!'for i in range(8,16,2))
    undo='\n'.join(f'ldp d{i},d{i+1},[sp],#16'for i in range(14,7,-2))
    needle='    do word32(0xd140_43ff);'
    b=replace(b,needle,encode(store)+needle)
    keys=lanes//16
    symbols=[0,second] if second else [0]
    vectors=[16,17,18,19,8,9,10,11]
    def reg(n,k):return vectors[n*keys*2+k]
    load=''.join(f'    route{i} = position(); do word32(0);\n' for i in range(keys))
    zero='\n'.join(f'movi v{v}.8h,#0'for v in vectors[:len(symbols)*keys*2])
    if second:zero+=f'\nmovi v6.16b,#{second}'
    patch('    keys = position();','    do word32(0x5101_00c6);',load+encode(zero))
    masks=[]
    for i in range(4):
        ops=[]
        for j,c in enumerate(symbols):ops.append(f'cmeq v{20+4*j+i}.16b,v{i}.16b,'+('v6.16b' if j else '#0'))
        for j,c in enumerate(symbols):
            m=20+4*j+i;k=i%keys
            ops.extend([f'bit v{i}.16b,v{12+k}.16b,v{m}.16b',f'ssubw v{reg(j,2*k)}.8h,v{reg(j,2*k)}.8h,v{m}.8b',f'ssubw2 v{reg(j,2*k+1)}.8h,v{reg(j,2*k+1)}.8h,v{m}.16b'])
        masks.append(ops)
    mask='\n'.join(x for lines in (zip(*masks) if seq else masks) for x in lines)
    patch('    each i < 4 {\n        do word32(0x4e60_9814','    first = position();',encode(mask))
    repair=''
    for j,c in enumerate(symbols):
        repair+=f'add x10,x4,#{4*start}\nmovi v20.4s,#0\n'
        for k in range(2*keys):
            v=reg(j,k)
            repair+=f'''ldp q0,q1,[x10]
usubw v0.4s,v0.4s,v{v}.4h
usubw2 v1.4s,v1.4s,v{v}.8h
uadalp v20.4s,v{v}.8h
stp q0,q1,[x10],#32
'''
        repair+=f'''addv s20,v20.4s
fmov w0,s20
ldr w1,[x4,#{4*c}]
add w1,w1,w0
str w1,[x4,#{4*c}]
'''
    b=replace(b,'    do armHistogramUnbias();',encode(repair))
    # Keep the table on the stack until projection has finished. Only
    # then unwind its 64 KiB before restoring D8-D15.
    site='    do armHistogramProject();'
    b=replace(b,site,site+'\n'+encode('add sp,sp,#16,lsl #12\n'+undo))
    if skiprun:
        patch('    do word32(0x4e08_3c05);','    mixed = position();','')
        patch('    // Four equal','    // LDR Q7','')
    b=b[:b.index('    // LDR Q7')]
    for k in range(keys):
        data=struct.unpack('<4I',bytes(range(start+16*k,start+16*k+16)))
        b+=f'    do image32(route{k},{hex(0x9c000000+12+k)}+(position()-route{k})*8);\n'+words(['%08x'%v for v in data])
    return s[:a]+b+s[z:]


def make_colour():
    names=[]
    for m in [32,64]:
        for key in ([96,176,224] if m==32 else [64,160,192]):
            for alt in ([0,255,1]if m==32 and key!=96 else [0]):
                for nocheck in [0,1]:
                    for seq in ([0,1]if key>=192 else [0]):
                        k=f'byte{m}k{key}x{alt}r{nocheck}s{seq}'
                        build(k,colour(base,m,key,alt,nocheck,seq));names.append(k)
    (t/'byte-names').write_text(' '.join(names))
    return names


def make_joint():
    names=[]
    for cfg in range(4):
        for tr in (0,1,2):
            src=base if tr==0 else transfers(base,4,tr-1)
            if cfg==0:b=src
            if cfg==1:b=lane(src,4,0,224,0)
            if cfg==2:b=lane(src,2,0,224,1)
            if cfg==3:b=colour(src,64,192,0,0,1)
            for m,row in enumerate([0,1,2,3]):
                if m==0:fn=b
                if m==1:fn=wind(b,16,32,2,1,3)
                if m==2:fn=pipeline(b,64,32,3,0,3)
                if m==3:fn=pipeline(b,32,32,3,2,3)
                if m==0 and tr==0:continue
                k=f'joint{cfg}t{tr}m{m}';build(k,fn);names.append(k)
    (t/'joint-names').write_text(' '.join(names))
    return names
