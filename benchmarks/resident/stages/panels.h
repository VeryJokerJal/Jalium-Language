// Competing implementation for plan.c's dispatch worker. The u16 path
// uses four 64-column panels because its column totals need u32 lanes.
#include <arm_neon.h>
#include <stdint.h>
#include <string.h>

#if WIDTH == 8
typedef uint8_t cell;
#elif WIDTH == 16
typedef uint16_t cell;
#else
#error "Use 8 or 16 bit cells"
#endif
static inline void project(const cell *restrict table, uint32_t *restrict out) {
    for (unsigned start=0; start<256; start+=1024/WIDTH) {
#if WIDTH == 8
        uint16x8_t col[16] = {0};
#else
        uint32x4_t col[16] = {0};
#endif
        for (unsigned r=0; r<256; ++r) {
            const cell *line = table + r*256 + start;
#if WIDTH == 8
            uint16x8_t sum = vdupq_n_u16(0);
#pragma clang loop unroll(full)
            for (unsigned i=0; i<8; ++i) {
                uint8x16_t v = vld1q_u8(line+16*i);
                col[2*i] = vaddw_u8(col[2*i],vget_low_u8(v));
                col[2*i+1] = vaddw_high_u8(col[2*i+1],v);
                sum = vpadalq_u8(sum,v);
            }
            out[r] += vaddvq_u16(sum);
#else
            uint32x4_t sum = vdupq_n_u32(0);
#pragma clang loop unroll(full)
            for (unsigned i=0; i<8; ++i) {
                uint16x8_t v = vld1q_u16(line+8*i);
                col[2*i] = vaddw_u16(col[2*i],vget_low_u16(v));
                col[2*i+1] = vaddw_high_u16(col[2*i+1],v);
                sum = vpadalq_u16(sum,v);
            }
            out[r] += vaddvq_u32(sum);
#endif
        }
#pragma clang loop unroll(full)
        for (unsigned i=0; i<16; ++i) {
#if WIDTH == 8
            uint32_t *p = out + start + 8*i;
            vst1q_u32(p,vaddw_u16(vld1q_u32(p),vget_low_u16(col[i])));
            vst1q_u32(p+4,vaddw_high_u16(vld1q_u32(p+4),col[i]));
#else
            uint32_t *p = out + start + 4*i;
            vst1q_u32(p,vaddq_u32(vld1q_u32(p),col[i]));
#endif
        }
    }
}

static inline void resident_count(const uint8_t *restrict p, unsigned n,
                                  uint32_t out[restrict static 256]) {
    _Alignas(128) cell table[65536] = {0};
    const uint16x8_t keys = {0xe0e0,0xe1e1,0xe2e2,0xe3e3,0xe4e4,0xe5e5,0xe6e6,0xe7e7};
    int32x4_t low = vdupq_n_s32(0), high = low;
    unsigned i=0;
    for (; i+64<=n; i+=64) {
        uint8x16x4_t raw = vld1q_u8_x4(p+i);
#if CHECK_RUN
        uint64_t a = vgetq_lane_u64(vreinterpretq_u64_u8(raw.val[0]),0);
        if (a == (uint16_t)a * UINT64_C(0x0001000100010001)) {
            uint8x16_t diff = vdupq_n_u8(0);
            uint8x16_t head = vreinterpretq_u8_u64(vdupq_n_u64(a));
#pragma clang loop unroll(full)
            for (unsigned j=0; j<4; ++j)
                diff = vorrq_u8(diff,veorq_u8(head,raw.val[j]));
            if (!vmaxvq_u8(diff)) { out[a&255]+=32; out[(a>>8)&255]+=32; continue; }
        }
#endif
        int16x8_t groups = vdupq_n_s16(0);
        uint16x8_t words[4];
#pragma clang loop unroll(full)
        for (unsigned j=0; j<4; ++j) {
            uint16x8_t v = vreinterpretq_u16_u8(raw.val[j]);
            uint16x8_t mask = vceqzq_u16(v);
            groups = vaddq_s16(groups,vreinterpretq_s16_u16(mask));
            words[j] = vbslq_u16(mask,keys,v);
        }
        low = vsubw_s16(low,vget_low_s16(groups));
        high = vsubw_high_s16(high,groups);
#pragma clang loop unroll(full)
        for (unsigned j=0; j<32; ++j) {
            unsigned k = words[j/8][j%8];
            if (!++table[k]) {
                out[k&255] += 1u<<WIDTH;
                out[k>>8] += 1u<<WIDTH;
            }
        }
    }
    for (; i<n; ++i) ++out[p[i]];
    project(table,out);
    for (unsigned j=0; j<4; ++j) {
        out[224+j] -= 2u*low[j];
        out[228+j] -= 2u*high[j];
        out[0] += 2u*(low[j]+high[j]);
    }
}
