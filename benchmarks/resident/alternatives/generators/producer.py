from rearrange import base, replace
from sweep import build, t
from window import size
from lanes import encode
# Insert advice-only tasks in the dispatch. They own no result,
# leave no pending completion and can safely be delayed. Mapped paths
# only; the probes compile the verified last-use archive planner.


def pipeline(fn=base,w=64,ahead=32,n=3,group=0,shift=5):
    fn=size(fn,shift)
    fn=replace(fn,'when mapped { do word32(0xa902_392b); }','when mapped { do word32(0xa902_392b); do word32(0xb900_3131); }')
    fn=replace(fn,'    when mapped { do armHistogramAdvise(); }','')
    count='    do word32(0x2a11_03e0); do armLiteral(1,0);'
    # Total jobs + n*ceil(jobs/w)
    add=encode(f'''mov w0,#{w}
add w1,w17,#{w-1}
udiv w1,w1,w0
mov w2,#{n}
madd w0,w1,w2,w17''')
    fn=replace(fn,count,add+'do armLiteral(1,0);')
    code=f'''mov w4,#{w+n}
udiv w5,w1,w4
msub w7,w5,w4,w1
mov w4,#{w}
mul w6,w4,w5
cmp w7,#{n}
b.lo Ladvise
add w1,w6,w7
sub w1,w1,#{n}
b Lcount
Ladvise:
add w10,w6,#{w+ahead}
cmp w6,#0
add w6,w6,#{ahead}
csel w6,wzr,w6,eq
add w6,w6,w7
'''
    if group==0:
        code+=f'''ldp x4,x5,[x0,#32]
add x6,x4,x6,lsl #20
add x5,x4,x5
add x10,x4,x10,lsl #20
cmp x5,x10
csel x10,x5,x10,lo
mov w9,#1048576
Lloop:
cmp x6,x10
b.hs Lexit
sub x1,x10,x6
cmp x1,x9
csel x1,x1,x9,lo
mov x0,x6
mov x2,#3
mov x16,#75
svc #0x80
add x6,x6,#{n*256},lsl #12
b Lloop
'''
    else:
        code+='''ldr w8,[x0,#48]
cmp w10,w8
csel w10,w8,w10,hi
add x8,x0,#64
add x8,x8,#2,lsl #12
Lloop:
cmp x6,x10
b.hs Lexit
add x9,x8,x6,lsl #4
'''
        if group==2:code+='''ldp w4,w5,[x9,#8]
lsr w14,w5,#16
cmp w4,#64,lsl #12
b.lo Lsingle
cbnz w14,Lprime
cbnz w5,Lend
Lsingle:
mov w14,#0
Lprime:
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
        if group==2:code+='''add x9,x9,x15,lsl #4
subs w14,w14,#1
b.hs Lpeer
Lend:
'''
        code+=f'''add x6,x6,#{n}
b Lloop
'''
    code+='''Lexit:
ret
Lcount:
nop'''
    site='armHistogramRetire(count) = {'
    return replace(fn,site,site+'\n'+encode(code))


def prepare_window():
    names=[]
    for w in [16,32,64,128,2048]:
        for n in [2,3]:
            for shift in ([3,4,5] if w in (32,64) else [4]):
                for ahead in ([16,48]if shift==4 and w<=64 else [32]):
                    for group in [0,2]:
                        k=f'producer{w}a{ahead}n{n}g{group}s{shift}'
                        build(k,pipeline(base,w,ahead,n,group,shift))
                        names.append(k)
    (t/'producer-names').write_text(' '.join(names))
    return names
