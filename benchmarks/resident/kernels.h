// Alternative counters for the unchanged job scheduler and archive planner
// in plan.c. The harness inserts the call after any pread. Each worker
// receives an initially zero, private output and the same contiguous input.
#include <stdint.h>
#include <string.h>
#ifdef CLASSIFY
#include <arm_neon.h>
_Static_assert(GROUP == 64, "one group per NEON test");
#endif

static inline void resident_count(const uint8_t *restrict p, unsigned n,
                                  uint32_t out[restrict static 256]) {
    unsigned i = 0;
#ifdef PAIR_BITS
    // Let C use the same algorithm as the generated pair counter,
    // including zero-pair striping and explicit overflow correction.
#if PAIR_BITS == 8
    typedef uint8_t bin_t;
#elif PAIR_BITS == 16
    typedef uint16_t bin_t;
#elif PAIR_BITS == 32
    typedef uint32_t bin_t;
#else
#error "Unsupported pair width"
#endif
    _Alignas(128) bin_t pairs[65536+STRIPES] = {0};
    for (; i+GROUP <= n; i+=GROUP) {
#ifdef RUNS
        uint64_t a;
        memcpy(&a, p+i, 8);
        if (a == (uint8_t)a * UINT64_C(0x0101010101010101)) {
            uint64_t delta = 0;
#pragma clang loop unroll(full)
            for (unsigned k=8; k<GROUP; k+=8) {
                uint64_t b;
                memcpy(&b, p+i+k, 8);
                delta |= a ^ b;
            }
            if (!delta) { out[(uint8_t)a] += GROUP; continue; }
        }
#endif
#ifdef CLASSIFY
        // Match the backend's block test. Direct indexing is sufficient
        // when no adjacent pair needs a separate zero counter.
        const uint8x16x4_t block = vld1q_u8_x4(p+i);
        uint16x8_t min01 = vminq_u16(vreinterpretq_u16_u8(block.val[0]),
                                 vreinterpretq_u16_u8(block.val[1]));
        uint16x8_t min23 = vminq_u16(vreinterpretq_u16_u8(block.val[2]),
                                 vreinterpretq_u16_u8(block.val[3]));
        if (vminvq_u16(vminq_u16(min01,min23))) {
#pragma clang loop unroll(full)
            for (unsigned k=0; k<GROUP; k+=2) {
                uint16_t key;
                memcpy(&key, p+i+k, 2);
                if (!++pairs[key]) {
                    out[key>>8] += 1u<<PAIR_BITS;
                    out[key&255] += 1u<<PAIR_BITS;
                }
            }
            continue;
        }
#endif
#pragma clang loop unroll(full)
        for (unsigned k=0; k<GROUP; k+=2) {
            uint16_t key;
            memcpy(&key, p+i+k, 2);
            unsigned index = key ? key : 65536+(k/2)%STRIPES;
            if (!++pairs[index]) {
#if PAIR_BITS < 32
                out[key>>8] += 1u<<PAIR_BITS;
                out[key&255] += 1u<<PAIR_BITS;
#endif
            }
        }
    }
    for (unsigned hi=0; hi<256; ++hi) {
        unsigned sum = 0;
        for (unsigned lo=0; lo<256; ++lo) {
            unsigned v = pairs[hi*256+lo];
            out[lo] += v;
            sum += v;
        }
        out[hi] += sum;
    }
    for (unsigned k=0; k<STRIPES; ++k) out[0] += 2u*pairs[65536+k];
#else
    _Alignas(128) uint32_t banks[BANKS][256] = {0};
    for (; i+GROUP <= n; i+=GROUP) {
#pragma clang loop unroll(full)
        for (unsigned j=0; j<GROUP; j+=8) {
            uint64_t word;
            memcpy(&word, p+i+j, 8);
#pragma clang loop unroll(full)
            for (unsigned k=0; k<8; ++k)
                ++banks[(j+k)%BANKS][(uint8_t)(word>>(8*k))];
        }
    }
    for (unsigned v=0; v<256; ++v) {
        unsigned sum = 0;
#pragma clang loop unroll(full)
        for (unsigned b=0; b<BANKS; ++b) sum += banks[b][v];
        out[v] = sum;
    }
#endif
    for (; i<n; ++i) ++out[p[i]];
}
