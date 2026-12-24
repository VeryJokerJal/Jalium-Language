// Matching C planner. The prefix may end before any pair of files is
// exhausted. Reconstruct the count of zero from its consumed length.
static inline void resident_count(const uint8_t *restrict p, unsigned n,
                                  uint32_t out[restrict static 256]);
#include "delta.h"

static inline uint8x16x4_t columns(uint8x16x4_t v) {
#if PERMUTE
#pragma clang loop unroll(full)
    for (unsigned j=0; j<4; j+=2) {
        uint8x16_t x = v.val[j], y = v.val[j+1];
#if PERMUTE == 1
        v.val[j] = vuzp1q_u8(x,y);
        v.val[j+1] = vuzp2q_u8(x,y);
#elif PERMUTE == 2
        v.val[j] = vtrn1q_u8(x,y);
        v.val[j+1] = vtrn2q_u8(x,y);
#elif PERMUTE == 3
        v.val[j] = vzip1q_u8(x,y);
        v.val[j+1] = vzip2q_u8(x,y);
#elif PERMUTE == 4
        v.val[j] = j==0 ? vextq_u8(x,x,2) : vextq_u8(x,x,6);
        v.val[j+1] = vextq_u8(y,y,8);
#elif PERMUTE == 5
        (void)x;
        v.val[j+1] = vrev64q_u8(y);
#endif
    }
#endif
#if SHAPE
    uint8x16_t p = vminq_u8(v.val[0],v.val[1]), q = vmaxq_u8(v.val[0],v.val[1]);
    uint8x16_t r = vminq_u8(v.val[2],v.val[3]), s = vmaxq_u8(v.val[2],v.val[3]);
    v.val[0] = vminq_u8(p,r);
    v.val[1] = vmaxq_u8(p,r);
#if SHAPE == 1
    v.val[2] = q;
    v.val[3] = s;
#else
    uint8x16_t t = vminq_u8(q,s);
    v.val[3] = vmaxq_u8(q,s);
    v.val[2] = vmaxq_u8(v.val[1],t);
    v.val[1] = vminq_u8(v.val[1],t);
#endif
#if SHAPE >= 4
    uint8x8_t lo = vget_low_u8(v.val[0]), hi = vget_high_u8(v.val[0]);
    uint8x8_t a = vmin_u8(lo,hi), b = vmax_u8(lo,hi);
#if SHAPE == 5
    uint8x8_t c = vuzp1_u8(a,a), d = vuzp2_u8(a,a);
    a = vreinterpret_u8_u32(vzip1_u32(vreinterpret_u32_u8(vmin_u8(c,d)),
                                      vreinterpret_u32_u8(vmax_u8(c,d))));
#endif
    v.val[0] = vcombine_u8(a,b);
#endif
#endif
    return v;
}

static inline unsigned erased(const uint8_t *restrict p, unsigned n, uint32_t *restrict out,
                              const uint8_t **other, uint32_t **tabs, unsigned peers) {
    _Alignas(128) cell tab[65536] = {0};
    unsigned changes = 0, available = peers ? n & ~255u : n;
    uint32_t before = 0;
    for (unsigned i=0; i<256; ++i) before += out[i];
#if ROUTE == 8
    const uint16x8_t keys = {0xe0e0,0xe1e1,0xe2e2,0xe3e3,0xe4e4,0xe5e5,0xe6e6,0xe7e7};
    int32x4_t low = vdupq_n_s32(0), high = low;
#elif ROUTE == 64
    const uint8x16_t first = {160,161,162,163,164,165,166,167,168,169,170,171,172,173,174,175};
    uint16x8_t hits[8]={0};
#endif
    unsigned i=0;
    for (; i+64<=available && (!peers || changes < 1024+i/32); i+=64) {
        uint8x16x4_t raw = vld1q_u8_x4(p+i);
        for (unsigned j=0; j<peers; ++j)
            changes += delta64(raw,vld1q_u8_x4(other[j]+i),tabs[j]);
        uint8x16x4_t v = columns(raw);
#pragma clang loop unroll(full)
        for (unsigned j=0; j<4; ++j) {
            uint8x16_t value = v.val[j];
            if (j<(SHAPE==0 ? 0 : SHAPE==1 ? 1 : SHAPE==3 ? 4 : 2) &&
                !vmaxvq_u8(value)) continue;
#if ROUTE == 8
            uint16x8_t w = vreinterpretq_u16_u8(value);
            uint16x8_t mask = vceqzq_u16(w);
            low = vsubw_s16(low,vreinterpret_s16_u16(vget_low_u16(mask)));
            high = vsubw_high_s16(high,vreinterpretq_s16_u16(mask));
            value=vreinterpretq_u8_u16(vbslq_u16(mask,keys,w));
#elif ROUTE == 64
            uint8x16_t m = vceqzq_u8(value);
            hits[j*2] = vreinterpretq_u16_s16(vsubw_s8(vreinterpretq_s16_u16(hits[j*2]),
                                                       vreinterpret_s8_u8(vget_low_u8(m))));
            hits[j*2+1] = vreinterpretq_u16_s16(vsubw_high_s8(vreinterpretq_s16_u16(hits[j*2+1]),
                                                               vreinterpretq_s8_u8(m)));
            value = vbslq_u8(m,vaddq_u8(first,vdupq_n_u8(16*j)),value);
#endif
            uint16x8_t keys16 = vreinterpretq_u16_u8(value);
#pragma clang loop unroll(full)
            for (unsigned b=0; b<8; ++b) {
#if SHAPE >= 4
                if (!j && b<4 && !vgetq_lane_u64(vreinterpretq_u64_u8(value),0)) continue;
#if SHAPE == 5
                if (!j && b<2 && !vgetq_lane_u32(vreinterpretq_u32_u8(value),0)) continue;
#endif
#endif
                unsigned k=keys16[b];
                if (__builtin_expect(!++tab[k],0)) {
                    out[k&255]+=256;
                    out[k>>8]+=256;
                }
            }
        }
    }
    project(tab,out);
#if ROUTE == 8
    for (unsigned j=0; j<4; ++j) {
        out[224+j]-=2u*low[j];
        out[228+j]-=2u*high[j];
    }
#elif ROUTE == 64
    for (unsigned j=0;j<8;++j)
        for(unsigned b=0;b<8;++b) out[160+j*8+b]-=hits[j][b];
#endif
    uint32_t sum=0;
    for (unsigned k=1; k<256; ++k) sum+=out[k];
    out[0]=before+i-sum;
    return i;
}

static inline void resident_count(const uint8_t *restrict p, unsigned n,
                                  uint32_t out[restrict static 256]) {
    unsigned i = n>=65536 ? erased(p,n,out,0,0,0) : 0;
    for (; i<n; ++i) ++out[p[i]];
}

static inline void count_group(const uint8_t *restrict p, unsigned n,
                               uint32_t out[restrict static 256],
                               const uint8_t **other, uint32_t **tabs,
                               const unsigned *sizes, unsigned peers) {
    unsigned i = erased(p,n,out,other,tabs,peers);
    for (unsigned j=0; j<peers; ++j) {
        for (unsigned k=0; k<256; ++k) tabs[j][k] += out[k];
        suffix(other[j]+i,sizes[j]-i,tabs[j]);
    }
    suffix(p+i,n-i,out);
}
