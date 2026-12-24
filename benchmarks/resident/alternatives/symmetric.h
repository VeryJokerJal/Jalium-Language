// Independent C implementation of unordered pair projection and deferred
// carry handling. All three layouts use the same 1 MiB job directory and
// the same prefix-difference scheduler as the original hand-written C.
#include <arm_neon.h>
#include <stdint.h>

static inline void resident_count(const uint8_t *restrict p, unsigned n,
                                  uint32_t out[restrict static 256]);
#include "delta.h"

#if SHAPE == 2
enum { cells = 32896 };
#define DIAGONAL(x) ((x)*((x)+1)/2 + (x))
#else
enum { cells = 65536 };
#define DIAGONAL(x) (257*(x))
#endif

static inline void fold_add(uint32_t *out, unsigned k, unsigned n) {
#if SHAPE == 2
    unsigned row = 0;
#pragma clang loop unroll(full)
    for (unsigned mask = 128; mask; mask >>= 1) {
        unsigned x = row | mask;
        if (x*(x+1) <= 2*k) row = x;
    }
    out[k-row*(row+1)/2] += n;
    out[row] += n;
#else
    out[k & 255] += n;
    out[k >> 8] += n;
#endif
}

#if STEP
// Every 64-byte block adds 32 pairs. Leave enough room in every
// counter for the worst possible next epoch, including equal pairs.
enum { limit = 65536 - 32*STEP };
_Static_assert(limit>0 && !(limit & (limit-1)), "power-of-two spill threshold");
static __attribute__((noinline)) void drain(uint16_t *restrict tab, uint32_t *restrict out) {
    for (unsigned i=0; i<cells; i+=64) {
        uint16x8_t high = vld1q_u16(tab+i);
#pragma clang loop unroll(full)
        for (unsigned j=8; j<64; j+=8)
            high = vorrq_u16(high,vld1q_u16(tab+i+j));
        if (__builtin_expect(vmaxvq_u16(high)>=limit,0)) {
            for (unsigned j=i; j<i+64; ++j) {
                unsigned n = tab[j];
                if (n >= limit) {
                    tab[j] = 0;
                    fold_add(out,j,n);
                }
            }
        }
    }
}
#endif

static inline void fold_project(const uint16_t *restrict tab, uint32_t *restrict out) {
    for (unsigned r=0; r<256; ++r) {
#if SHAPE == 2
        const uint16_t *line = tab+r*(r+1)/2;
#else
        const uint16_t *line = tab+r*256;
#endif
        unsigned end = SHAPE==0 ? 256 : r+1;
        uint32x4_t total = vdupq_n_u32(0);
        unsigned i = 0;
        for (; i+8<=end; i+=8) {
            uint16x8_t v = vld1q_u16(line+i);
            vst1q_u32(out+i,vaddw_u16(vld1q_u32(out+i),vget_low_u16(v)));
            vst1q_u32(out+i+4,vaddw_high_u16(vld1q_u32(out+i+4),v));
            total = vpadalq_u16(total,v);
        }
        unsigned sum = vaddvq_u32(total);
        for (; i<end; ++i) {
            out[i] += line[i];
            sum += line[i];
        }
        out[r] += sum;
    }
}

static inline unsigned fold(const uint8_t *restrict p, unsigned n, uint32_t *restrict out,
                            const uint8_t **other, uint32_t **tabs, unsigned peers) {
    _Alignas(128) uint16_t tab[cells] = {0};
    unsigned changes = 0, available = peers ? n & ~255u : n;
#if ROUTE
    const uint16x8_t substitute = {DIAGONAL(224),DIAGONAL(225),DIAGONAL(226),DIAGONAL(227),
                                   DIAGONAL(228),DIAGONAL(229),DIAGONAL(230),DIAGONAL(231)};
    int32x4_t hits0 = vdupq_n_s32(0), hits1 = hits0;
#endif
#if STEP
    unsigned remaining = STEP;
#endif
    unsigned i = 0;
    for (; i+64<=available && (!peers || changes < 1024+i/32); i+=64) {
        uint8x16x4_t v = vld1q_u8_x4(p+i);
        for (unsigned j=0; j<peers; ++j)
            changes += delta64(v,vld1q_u8_x4(other[j]+i),tabs[j]);
        uint16x8_t keys[4];
#pragma clang loop unroll(full)
        for (unsigned j=0; j<4; j+=2) {
            uint8x16_t a = v.val[j], b = v.val[j+1];
#if SHAPE == 2
            uint8x16_t x = CROSS ? a : vuzp1q_u8(a,b);
            uint8x16_t y = CROSS ? b : vuzp2q_u8(a,b);
            uint8x16_t lo = vminq_u8(x,y), hi = vmaxq_u8(x,y);
            uint8x16_t prev = vsubq_u8(hi,vdupq_n_u8(1));
            uint16x8_t left = vaddl_u8(vget_low_u8(hi),vget_low_u8(lo));
            uint16x8_t right = vaddl_high_u8(hi,lo);
            keys[j] = vsraq_n_u16(left,vmull_u8(vget_low_u8(hi),vget_low_u8(prev)),1);
            keys[j+1] = vsraq_n_u16(right,vmull_high_u8(hi,prev),1);
#else
            uint8x16_t first = CROSS ? vzip1q_u8(a,b) : a;
            uint8x16_t last = CROSS ? vzip2q_u8(a,b) : b;
            keys[j] = vreinterpretq_u16_u8(first);
            keys[j+1] = vreinterpretq_u16_u8(last);
#if SHAPE == 1
            keys[j] = vmaxq_u16(keys[j],vreinterpretq_u16_u8(vrev16q_u8(first)));
            keys[j+1] = vmaxq_u16(keys[j+1],vreinterpretq_u16_u8(vrev16q_u8(last)));
#endif
#endif
        }
#if ROUTE
        int16x8_t mask_sum = vdupq_n_s16(0);
#pragma clang loop unroll(full)
        for (unsigned j=0; j<4; ++j) {
            uint16x8_t mask = vceqzq_u16(keys[j]);
            mask_sum = vaddq_s16(mask_sum,vreinterpretq_s16_u16(mask));
            keys[j] = vbslq_u16(mask,substitute,keys[j]);
        }
        hits0 = vsubw_s16(hits0,vget_low_s16(mask_sum));
        hits1 = vsubw_high_s16(hits1,mask_sum);
#endif
#pragma clang loop unroll(full)
        for (unsigned j=0; j<32; ++j) {
            unsigned k = keys[j/8][j%8];
#if STEP
            ++tab[k];
#else
            if (__builtin_expect(!++tab[k],0)) fold_add(out,k,65536);
#endif
        }
#if STEP
        if (!--remaining) {
            drain(tab,out);
            remaining = STEP;
        }
#endif
    }
    fold_project(tab,out);
#if ROUTE
    for (unsigned j=0; j<4; ++j) {
        out[224+j] -= 2u*hits0[j];
        out[228+j] -= 2u*hits1[j];
        out[0] += 2u*(hits0[j]+hits1[j]);
    }
#endif
    return i;
}

static inline void resident_count(const uint8_t *restrict p, unsigned n,
                                  uint32_t out[restrict static 256]) {
    unsigned i = 0;
    if (n >= 65536) i = fold(p,n,out,0,0,0);
    for (; i<n; ++i) out[p[i]]++;
}

static inline void count_group(const uint8_t *restrict p, unsigned n,
                               uint32_t out[restrict static 256],
                               const uint8_t **other, uint32_t **tabs,
                               const unsigned *sizes, unsigned peers) {
    unsigned i = fold(p,n,out,other,tabs,peers);
    for (unsigned j=0; j<peers; ++j) {
        for (unsigned k=0; k<256; ++k) tabs[j][k] += out[k];
        suffix(other[j]+i,sizes[j]-i,tabs[j]);
    }
    suffix(p+i,n-i,out);
}
