// Competing C implementation. A leader may have nonadjacent peers,
// including more peers than the native code groups in one dispatch.
// Always verify all bytes. Differences are signed modulo 2^32.
static inline unsigned group_key(unsigned n) {
#if NEAR
    if (n % CHUNK >= 256) return n & ~255u;
#endif
    return n;
}

static inline void suffix(const uint8_t *p, unsigned n, uint32_t *out) {
    if (n >= 256) resident_count(p,n,out);
    else for (unsigned i=0; i<n; ++i) ++out[p[i]];
}

static inline unsigned delta64(uint8x16x4_t a, uint8x16x4_t b, uint32_t *restrict out) {
    uint8x16_t diff = vdupq_n_u8(0);
    uint8x16_t x[4];
#pragma clang loop unroll(full)
    for (unsigned j=0; j<4; ++j) {
        x[j] = veorq_u8(a.val[j],b.val[j]);
        diff = vorrq_u8(diff,x[j]);
    }
    if (__builtin_expect(!vmaxvq_u8(diff),1)) return 0;
#if MASK
    unsigned cost = 2;
    for (unsigned j=0; j<4; ++j) {
        uint16x8_t changed = vreinterpretq_u16_u8(vtstq_u8(x[j],x[j]));
        uint64_t bits = vget_lane_u64(vreinterpret_u64_u8(vshrn_n_u16(changed,4)),0)
                      & UINT64_C(0x1111111111111111);
        while (bits) {
            unsigned k = __builtin_ctzll(bits)/4;
            --out[a.val[j][k]];
            ++out[b.val[j][k]];
            ++cost;
            bits &= bits-1;
        }
    }
    return NEAR ? cost : 1;
#else
    for (unsigned k=0; k<64; ++k) {
        --out[((const uint8_t *)&a)[k]];
        ++out[((const uint8_t *)&b)[k]];
    }
    return 1;
#endif
}
