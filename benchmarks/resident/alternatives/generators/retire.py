"""Completion bitmaps and release instructions for the guarded archive callback."""


def emit(mode=1,shift=5,stride=2,exclusive=0):
    clear=f'''sub x0,x9,#4096
mov w1,#{max(1,2048//(1<<shift)*(1<<stride)//64)}
Lclear:
stp xzr,xzr,[x0],#16
stp xzr,xzr,[x0],#16
stp xzr,xzr,[x0],#16
stp xzr,xzr,[x0],#16
subs w1,w1,#1
b.ne Lclear
'''
    assert max(64,2048//(1<<shift)*(1<<stride))<=4096
    step=f'''stp x29,x30,[sp,#-32]!
mov x29,sp
stp x0,x1,[sp,#16]
bl Lcount
ldp x12,x9,[sp,#16]
ldp x29,x30,[sp],#32
sub x13,x12,#4096
add x12,x12,#64
add x12,x12,#2,lsl #12
add x14,x12,x9,lsl #4
ldp w14,w11,[x14,#8]
mov w10,#0
cmp w14,#64,lsl #12
b.lo Lown
lsr w10,w11,#16
and w11,w11,#65535
cbnz w10,Lown
cbnz w11,Lend
Lown:
lsr w14,w9,#{shift}
add x15,x13,x14,lsl #{stride}
'''
    if exclusive:step+='''Latomic:
ldaxr w6,[x15]
add w6,w6,#1
stlxr w7,w6,[x15]
cbnz w7,Latomic
'''
    else:step+='''mov w7,#1
ldaddal w7,w6,[x15]
'''
    step+=f'''cmp w6,#{(1<<shift)-(not exclusive)}
b.ne Lcontinue
add x14,x12,x14,lsl #{shift+4}
ldr x0,[x14]
ldp x1,x2,[x14,#{(1<<shift)*16-16}]
add x1,x1,w2,uxtw
and x1,x1,#-16384
mov w3,#16383
add x0,x0,x3
and x0,x0,#-16384
subs x1,x1,x0
b.ls Lcontinue
'''
    if shift>5:step=step.replace(f'ldp x1,x2,[x14,#{(1<<shift)*16-16}]',f'ldr x1,[x14,#{(1<<shift)*16-16}]\nldr w2,[x14,#{(1<<shift)*16-8}]')
    if mode==1:step+='mov x16,#73\n'
    elif mode==2:step+='mov x2,#0\nmov x16,#74\n'
    elif mode==4:step+='mov x2,#0\nmov x3,#0x1012\nmov x4,#-1\nmov x5,#0\nmov x16,#197\n'
    elif mode==5:step+='''ldr x5,[x12]
sub x5,x0,x5
add x5,x5,#16384
mov x2,#1
mov x3,#17
mov x4,#0
mov x16,#197
'''
    if mode: step+='svc #0x80\n'
    step+='''Lcontinue:
add w9,w9,w11
subs w10,w10,#1
b.hs Lown
Lend:
ret
Lcount:
'''
    return clear,step
