from cwrap import mk
h='''#include <stdint.h>
#include <arm_neon.h>
extern void outer(const uint8_t *p, unsigned n, uint32_t *m);
static void counter(const uint8_t* p, unsigned n, uint32_t *restrict out) {
    unsigned bulk=n&-64u;
    if(bulk){
        _Alignas(128) uint32_t m[256];
        outer(p,bulk,m);
        // Popcount of XNOR is bulk - row - col + 2*joint.
        unsigned row[16]={0},col[16]={0};
        for(unsigned i=0;i<16;i++){
            for(unsigned j=0;j<16;j++) {
                row[i]+=m[i*16+j];
                col[j]+=m[i*16+j];
            }
        }
        for(unsigned j=0;j<16;j++)col[j]=(15*bulk-col[j])/14;
        for(unsigned i=0;i<16;i++) {
            unsigned x=(15*bulk-row[i])/14;
            for(unsigned j=0;j<16;j++)
                out[i*16+j]=(m[i*16+j]+x+col[j]-bulk)>>1;
        }
    }
    for(unsigned i=bulk;i<n;i++)out[p[i]]++;
}
'''


def gen():
    a='''.text
.globl _outer
.p2align 6
_outer:
stp d8,d9,[sp,#-64]!
stp d10,d11,[sp,#16]
stp d12,d13,[sp,#32]
stp d14,d15,[sp,#48]
sub sp,sp,#256
add x4,sp,#128
smstart
ptrue p0.b
zero {za}
Lscan:
ld1b {z0.b},p0/z,[x0]
lsr z1.b,z0.b,#4
and z0.b,z0.b,#15
'''
    for k in range(16):
        a+=f'''cmpeq p{1+k%7}.b,p0/z,z1.b,#{k}
cmpeq p{8+k%7}.b,p0/z,z0.b,#{k}
str p{1+k%7},[sp,#{k},mul vl]
str p{8+k%7},[x4,#{k},mul vl]
'''
    a+='''ld2w {z2.s,z3.s},p0/z,[sp]
ld2w {z4.s,z5.s},p0/z,[x4]
bmopa za0.s,p0/m,p0/m,z2.s,z4.s
bmopa za0.s,p0/m,p0/m,z3.s,z5.s
add x0,x0,#64
subs w1,w1,#64
b.ne Lscan
mov w12,#0
Lstore:
mova z0.s,p0/m,za0h.s[w12,0]
st1w {z0.s},p0,[x2]
add w12,w12,#1
add x2,x2,#64
cmp w12,#16
b.lo Lstore
smstop
add sp,sp,#256
ldp d14,d15,[sp,#48]
ldp d12,d13,[sp,#32]
ldp d10,d11,[sp,#16]
ldp d8,d9,[sp],#64
ret
'''
    return a
