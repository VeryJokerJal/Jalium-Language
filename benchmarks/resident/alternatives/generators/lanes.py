import struct
from rearrange import base, replace
from sweep import asm, build, t, words
from functools import lru_cache


@lru_cache(None)
def encode(assembly):return words(asm(assembly)) if assembly else ''


def lane(s=base,m=4,layout=0,key=0xe0,no_run=0):
    # Input block is 64B. Even if none of the runs are bypassed,
    # an individual 16-bit lane is hit at most 32768 times with m=2,
    # 16384 times with m=4 (1 MiB tasks). Each true key is legal too.
    assert (m==2 or m==4) and key<=256-8*m
    a=s.index('armHistogramPairs() = {');z=s.index('    do armHistogramDeltaCompare(compare);',a)
    b=s[a:z]
    def replaceit(k,v):
        nonlocal b
        b=replace(b,k,v)
    def cut(k,y,v):
        nonlocal b
        i=b.index(k);j=b.index(y,i)
        b=b[:i]+v+b[j:]
    regs=list(range(8,8+m))
    store='\n'.join(f'stp d{i},d{i+1},[sp,#-16]!' for i in regs[::2])
    restore='\n'.join(f'ldp d{i},d{i+1},[sp],#16' for i in regs[::2][::-1])
    site='    do word32(0xd140_43ff);'
    replaceit(site,encode(store)+site)
    loads=''.join(f'    kpos{i} = position(); do word32(0);\n'for i in range(m))
    clear='\n'.join(f'movi v{i}.8h,#0' for i in range(16,16+m))
    cut('    keys = position();','    do word32(0x5101_00c6);',loads+encode(clear))
    mask=[]
    for i in range(4):
        mask.extend([f'cmeq v{20+i}.8h,v{i}.8h,#0',f'bit v{i}.16b,v{regs[i%m]}.16b,v{20+i}.16b',f'sub v{16+i%m}.8h,v{16+i%m}.8h,v{20+i}.8h'])
    cut('    each i < 4 {\n        do word32(0x4e60_9814','    first = position();',encode('\n'.join(mask)))
    # Remove the routing contribution from each chosen cell's two
    # marginals. The primary projection still includes the real pairs.
    undo=f'add x10,x4,#{4*key}\nmovi v20.4s,#0\n'
    for i in range(m):
        v=16+i
        undo+='ldp q0,q1,[x10]\n'
        if layout==0:
            undo+=f'''ushll v2.4s,v{v}.4h,#1
ushll2 v3.4s,v{v}.8h,#1
sub v0.4s,v0.4s,v2.4s
sub v1.4s,v1.4s,v3.4s
add v20.4s,v20.4s,v2.4s
add v20.4s,v20.4s,v3.4s
'''
        else:
            undo+=f'''usubw v0.4s,v0.4s,v{v}.4h
usubw2 v1.4s,v1.4s,v{v}.8h
uadalp v20.4s,v{v}.8h
'''
        undo+='stp q0,q1,[x10],#32\n'
    undo+='addv s20,v20.4s\nfmov w0,s20\n'
    if layout>=2:
        undo+=f'ldr w1,[x4,#{4*(layout-1)}]\nsub w1,w1,w0\nstr w1,[x4,#{4*(layout-1)}]\nadd w0,w0,w0\n'
    undo+='ldr w1,[x4]\nadd w1,w1,w0\nstr w1,[x4]\n'
    replaceit('    do armHistogramUnbias();',encode(undo))
    # The 64 KiB table is below the saved D registers. Project from it
    # before releasing it, then pop from the matching save locations.
    project='    do armHistogramProject();'
    replaceit(project,project+'\n'+encode('add sp,sp,#16,lsl #12\n'+restore))

    if no_run:
        cut('    do word32(0x4e08_3c05);','    mixed = position();','')
        cut('    // Four equal','    // LDR Q7','')
    ptr=b.index('    // LDR Q7')
    b=b[:ptr]
    for i in range(m):
        keys=[q*257 if layout==0 else q+(layout-1)*256 for q in range(key+i*8,key+(i+1)*8)]
        data=struct.unpack('<4I',struct.pack('<8H',*keys))
        b+=f'    do image32(kpos{i},{hex(0x9c000000+regs[i])}+(position()-kpos{i})*8);\n'+words(['%08x'%v for v in data])
    return s[:a]+b+s[z:]


def prepare_lanes():
    names=[]
    for m in [2,4]:
        for layout in [0,1,180]:
            for key in ([0x60,0x94,0xb0,0xe0] if m==4 else [0xe0]):
                for run in [0,1]:
                    k=f'lane{m}l{layout}k{key}r{run}'
                    build(k,lane(base,m,layout,key,run))
                    names.append(k)
    (t/'lane-names').write_text(' '.join(names))
    return names
