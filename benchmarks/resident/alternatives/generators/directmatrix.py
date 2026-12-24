from cwrap import mk
from ring import edit
head='''#include <stdint.h>
extern void matrix(const uint8_t *p, unsigned n, uint32_t *out);
static inline void counter(const uint8_t *p,unsigned n,uint32_t *out) {
   unsigned bulk=n&-64u;
   if(bulk)matrix(p,bulk,out);
   for(unsigned i=bulk;i<n;++i)out[p[i]]++;
}
'''
# 16 x 16 byte histogram via predicated unsigned outer products.
# A four-byte load is broadcast sixteen times. Each row tests one high
# nibble, each column one low nibble. No table read-modify-write.


def generate(width=1,interleave=0):
    body='''.text
.globl _matrix
.p2align 6
_matrix:
stp d8,d9,[sp,#-64]!
stp d10,d11,[sp,#16]
stp d12,d13,[sp,#32]
stp d14,d15,[sp,#48]
smstart
ptrue p0.b
zero {za}
adr x6,Lkey
ld1b {z0.b},p0/z,[x6]
mov z1.b,#1
Lloop:
'''
    for s in range(0,16,width):
        parts=[]
        for j in range(width):
            k=2+2*j
            v=(s+j if width==1 else j)
            pa=2*(v%3)+1;pb=pa+1
            parts.append([f'ld1rw {{z{k}.s}},p0/z,[x0,#{4*(s+j)}]',f'lsr z{k+1}.b,z{k}.b,#4',f'and z{k}.b,z{k}.b,#15',f'cmpeq p{pa}.b,p0/z,z{k+1}.b,z0.b',f'cmpeq p{pb}.b,p0/z,z{k}.b,z0.b',f'umopa za0.s,p{pa}/m,p{pb}/m,z1.b,z1.b'])
        for lines in (zip(*parts) if interleave else parts):body+='\n'.join(lines)+'\n'
    body+='''add x0,x0,#64
subs w1,w1,#64
b.ne Lloop
mov w12,#0
Lstore:
mova z0.s,p0/m,za0h.s[w12,0]
st1w {z0.s},p0,[x2]
add x12,x12,#1
add x2,x2,#64
cmp w12,#16
b.lo Lstore
smstop
ldp d14,d15,[sp,#48]
ldp d12,d13,[sp,#32]
ldp d10,d11,[sp,#16]
ldp d8,d9,[sp],#64
ret
.p2align 6
Lkey:
.byte '''+','.join(str(i//4) for i in range(64))+'\n'
    return body


def build_matrix():
    # Use the same C plan and three read-ahead lanes.
    names=[]
    for k in (1,2):
        nm=f'matrix{k}'
        mk(nm,head,chunk=20,asm=generate(k,k==2),w=0,edit=lambda s:edit(s,3));names.append(nm)
    return names
