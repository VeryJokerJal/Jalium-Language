from sm import gen
from ring import edit


def generate(inter=1,var=0):
    a=gen()
    code=a[:a.index('Lscan:')]
    tables=[]
    def table(name,values,scale=1):
        nonlocal code
        n=len(tables)
        if n==0:code+='adr x5,Llookup\n'
        tables.append(('.byte ' if scale==1 else '.short ' if scale==2 else '.quad ')+','.join(map(str,values)))
        assert len(values)*scale==64
        if name=='zt0':code+='ldr zt0,[x5]\n'
        else:code+=f'ld1b {{z{name}.b}},p0/z,[x5,#{n},mul vl]\n'
    table('zt0',[1<<i for i in range(16) for j in range(2)],2)
    for side in range(2):table(4+side,[4*k+side*2+plane for plane in [0,1] for k in range(32)])
    table(6,[(i//8)*32+i%8+8*part for i in range(16) for part in range(4)])
    for i,mask in enumerate([0x00aa00aa00aa00aa,0x0000cccc0000cccc,0x00000000f0f0f0f0]):
        table(28+i,[mask]*8,8)
    code+='''Lscan:
ld1b {z7.b},p0/z,[x0]
luti4 {z0.h-z3.h},zt0,z7[0]
'''
    for i in range(4):
        f=i&2
        code+=f'tbl z{16+i}.b,{{z{f}.b,z{f+1}.b}},z{4+i%2}.b\n'
    for j,r in enumerate([7,14,28]):
        lines=[]
        for i in range(4):
            x=16+i;u=20+i;v=24+i
            ops=[f'lsr z{u}.d,z{x}.d,#{r}',f'eor z{u}.d,z{u}.d,z{x}.d',f'and z{u}.d,z{u}.d,z{28+j}.d',f'lsl z{v}.d,z{u}.d,#{r}',f'eor3 z{x}.d,z{x}.d,z{u}.d,z{v}.d']
            lines.append(ops)
        for pieces in (zip(*lines) if inter else lines):code+='\n'.join(pieces)+'\n'
    for i in range(4):
        code+=f'tbl z{16+i}.b,{{z{16+i}.b}},z6.b\n'
    code+='''bmopa za0.s,p0/m,p0/m,z17.s,z16.s
bmopa za0.s,p0/m,p0/m,z19.s,z18.s
'''
    code+=a[a.index('add x0,x0,#64'):]+'\n.p2align 6\nLlookup:\n'+'\n'.join(tables)+'\n'
    return code
