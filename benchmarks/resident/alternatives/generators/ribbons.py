"""Tighter prefetch distance, earlier protection and a barrier-based lifetime.
All programs keep the same 1 GiB array. Only the scheduling granularity changes.
The barrier variants are isolated to the proven last-use archive program.
"""
from lanes import encode
from rearrange import base
from sweep import build, t
from producer import pipeline
from window import wind


def segments(fn,w=32):
    # Every peer is visited by an earlier leader, never a later one.
    # When a dispatch returns, all ranges up to the last consecutive job
    # consumed by this dispatch are dead. Protect the entire page prefix
    # with one call and no per-job completion bookkeeping.
    head=encode(f'''stp x19,x20,[sp,#-32]!
str x21,[sp,#16]
mov x19,x9
mov w20,w17
mov w21,#0''')
    pre=encode(f'''mov w0,#{w}
sub w9,w20,w21
cmp w9,w0
csel w0,w0,w9,hs
str w21,[x19,#52]
mov x2,x19
mov x1,#0
ldr x16,[x2,#16]''')
    after=encode(f'''add x10,x19,#64
add x10,x10,#2,lsl #12
ldr x0,[x10,xzr]
add x11,x10,x21,lsl #4
ldr x0,[x11]
add w21,w21,#{w}
cmp w21,w20
csel w21,w20,w21,hi
add x10,x10,x21,lsl #4
ldp x1,x2,[x10,#-16]
add x1,x1,w2,uxtw
and x1,x1,#-16384
and x0,x0,#-16384
subs x1,x1,x0
b.ls Lskip
mov x2,#0
mov x16,#74
svc #0x80
Lskip:
cmp w21,w20''')
    restore=encode('ldr x21,[sp,#16]\nldp x19,x20,[sp],#32')
    def between(sig,end,x):
        nonlocal fn
        i=fn.index(sig,fn.index('armHistogramBatch(outer,owner,area,direct,at) = {'))
        j=fn.index(end,i)
        fn=fn[:i]+x+fn[j:]
    between('    when retire { do armHistogramResetPages(); }','    callback = position();',head+'    again = position();\n'+pre)
    between('    do word32(0xd63f_0200);','    do word32(0xa941_27e3);','    do word32(0xd63f_0200);\n'+after+'    do word32(0x5500_0003-(position()-again)*8);\n'+restore)
    between('    worker = position();','    when mapped { do armHistogramAdvise(); }','    worker = position();\n'+encode('ldr w3,[x0,#52]\nadd w1,w3,w1'))
    between('    do armHistogramCallback(at,useSite,callback,worker);','    // The directory already rejects','''    do image32(callback,0x1000_0003+(worker-callback)*8);
''')
    return fn


def configurations():
    for step in [4,8,16,32]:
        for a in ([8,20] if step!=32 else [0,16]):
            for n in ([1,2] if step<=8 else [2,3]):
                for shift in ([1,2,3] if step==8 else [2,3]):
                    yield f'lead{step}a{a}n{n}s{shift}',lambda:wind(base,step,a,n,1,shift)
                    if n==2:yield f'pump{step}a{a}n{n}s{shift}',lambda:pipeline(base,step,a,n,2,shift)
    for w in [16,32,64,128]:
        for n in [2,3]:
            for a in [0,16]:
                yield f'barrier{w}n{n}a{a}',lambda:segments(wind(base,w,a,n,1),w)
            yield f'barrier{w}n{n}p8',lambda:segments(wind(base,8,16,n,1),w)


def build_low():
    names=[]
    for key,code in configurations():
        build(key,code());names.append(key)
    (t/'low-names').write_text(' '.join(names))
    print('low',len(names),flush=True)
