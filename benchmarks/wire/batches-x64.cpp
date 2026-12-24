// The resident driver sends the same row-major payload as the ARM64
// comparison. Use one SSSE3 or AVX2 lane per independent input record.
// RECORDS, LANES, STREAMS and SIGNED_CARRY are supplied by resident.py.
#include <immintrin.h>
#include <cstdint>
#include <cstring>
#include <unistd.h>

using B = std::uint8_t;
using U = std::uint32_t;
constexpr U batch = RECORDS, lanes = LANES, streams = STREAMS;
constexpr U size = 23688, width = 24, rows = 987, extras = 231;
constexpr U group = lanes * streams;
static_assert(lanes == 16 || lanes == 32);
static_assert(batch >= lanes && group < batch + lanes);
alignas(64) static B payload[batch][size];
static U result[batch];
static B terms[size + extras], flips[extras];
alignas(32) static B right[lanes];

// Biasing one addend reverses its sign bit modulo 256. Compare the
// sum against that same addend as signed bytes to detect the carry.
// The final XOR undoes the bias without an extra lane operation.
constexpr B bias = SIGNED_CARRY ? 128 : 0;

static void setup() {
    for (U i = 0; i < size + extras; ++i) terms[i] = (1 + (i * 73 + i / 19) % 251) ^ bias;
    for (U i = 0; i < extras; ++i) {
        U j = (i + 1) * (width + 1) - 1;
        flips[i] = 1 + (j * 29 + j / 13) % 251;
    }
    for (U i = 0; i < lanes; ++i) {
        U k = i & 15;
        right[i] = (156 - 4 * k) ^ (57 - 3 * k) ^ bias;
    }
}

// GCC and Clang vector comparisons produce a full mask in every lane.
// Byte additions wrap. Each column can contribute up to two carries.
using V = B __attribute__((vector_size(lanes)));
using H = std::uint16_t __attribute__((vector_size(lanes)));

static inline V splat(B v) { return V{} + v; }
inline V above(V x, V y) {
#if LANES == 16
    return V(_mm_cmpgt_epi8(__m128i(x), __m128i(y)));
#else
    return V(_mm256_cmpgt_epi8(__m256i(x), __m256i(y)));
#endif
}
static inline V lookup(V map, V key) {
#if LANES == 16
    return V(_mm_shuffle_epi8(__m128i(map), __m128i(key)));
#else
    return V(_mm256_shuffle_epi8(__m256i(map), __m256i(key)));
#endif
}
static inline void widen(V v, H &lo, H &hi) {
#if LANES == 16
    lo += H(_mm_unpacklo_epi8(__m128i(v), _mm_setzero_si128()));
    hi += H(_mm_unpackhi_epi8(__m128i(v), _mm_setzero_si128()));
#else
    lo += H(_mm256_cvtepu8_epi16(_mm256_castsi256_si128(__m256i(v))));
    hi += H(_mm256_cvtepu8_epi16(_mm256_extracti128_si256(__m256i(v), 1)));
#endif
}

static inline __m128i read4(U base, U pos) {
    U word;
    std::memcpy(&word, payload[base] + pos, sizeof word);
    return _mm_cvtsi32_si128(word);
}

static inline __m128i square(U base, U pos) {
    auto a = _mm_unpacklo_epi8(read4(base, pos), read4(base+1, pos));
    auto b = _mm_unpacklo_epi8(read4(base+2, pos), read4(base+3, pos));
    return _mm_unpacklo_epi16(a, b);
}

static inline void transpose(__m128i *out, U base, U pos) {
    auto a = square(base, pos), b = square(base+4, pos);
    auto c = square(base+8, pos), d = square(base+12, pos);
    auto x = _mm_unpacklo_epi32(a, b), y = _mm_unpacklo_epi32(c, d);
    auto z = _mm_unpackhi_epi32(a, b), w = _mm_unpackhi_epi32(c, d);
    out[0] = _mm_unpacklo_epi64(x, y);
    out[1] = _mm_unpackhi_epi64(x, y);
    out[2] = _mm_unpacklo_epi64(z, w);
    out[3] = _mm_unpackhi_epi64(z, w);
}

static inline void gather(V *out, U base, U pos) {
    __m128i a[4];
    transpose(a, base, pos);
#if LANES == 16
    std::memcpy(out, a, sizeof a);
#else
    __m128i b[4];
    transpose(b, base+16, pos);
    for (U i = 0; i < 4; ++i) out[i] = V(_mm256_set_m128i(b[i], a[i]));
#endif
}

static inline U offset(U stream) {
    return (stream+1)*lanes > batch ? batch-lanes : stream*lanes;
}

template<bool mixed>
static inline void process(U begin, U end, U base, V *v, H *lo, H *hi) {
    V map;
    std::memcpy(&map, right, sizeof map);
    for (U k = begin; k < end; k += 5) {
        // Up to 5*25 updates before converting each byte count to u16.
        V carry[streams] = {};
        for (U row = k; row < end && row < k+5; ++row) {
            U pos = row * width;
            U t = pos + (mixed ? row : extras);
            for (U j = 0; j < width; j += 4) {
                V data[streams][4];
                for (U i = 0; i < streams; ++i) gather(data[i], base + offset(i), pos + j);
                for (U column = 0; column < 4; ++column) {
                    V addend = splat(terms[t + j + column]);
                    for (U i = 0; i < streams; ++i) {
                        V x = data[i][column];
                        V key = (v[i] + x) & splat(15);
                        V z = x + addend;
                        V h = (v[i] ^ (key + splat(1))) + z;
                        v[i] = h ^ lookup(map, key);
                        if constexpr (SIGNED_CARRY) carry[i] -= above(addend, z) + above(z, h);
                        else carry[i] -= V(z < x) + V(h < z);
                    }
                }
            }
            if (mixed) {
                V f = splat(flips[row]), addend = splat(terms[t + width]);
                for (U i = 0; i < streams; ++i) {
                    v[i] = (v[i] ^ f) + addend;
                    if constexpr (SIGNED_CARRY) {
                        carry[i] -= above(addend, v[i]);
                        v[i] ^= splat(bias);
                    } else carry[i] -= V(v[i] < addend);
                }
            }
        }
        for (U i = 0; i < streams; ++i) widen(carry[i], lo[i], hi[i]);
    }
}

static void compute() {
    for (U start = 0; start < batch; start += group) {
        U base = group >= batch ? 0 : start + group > batch ? batch-group : start;
        V v[streams];
        H lo[streams] = {}, hi[streams] = {};
        for (V &value : v) value = splat(7);
        process<true>(0, extras, base, v, lo, hi);
        process<false>(extras, rows, base, v, lo, hi);
        for (U i = 0; i < streams; ++i) {
            for (U j = 0; j < lanes; ++j) {
                U high = j < lanes/2 ? lo[i][j] : hi[i][j - lanes/2];
                result[base + offset(i) + j] = 21*204970752u + (high << 8) + v[i][j];
            }
        }
    }
}

int main() {
    setup();
    for (;;) {
        unsigned pos = 0;
        while (pos < sizeof(payload)) {
            auto n = read(0,reinterpret_cast<B*>(payload)+pos,sizeof(payload)-pos);
            if (n <= 0) return n || pos ? 65 : 0;
            pos+=n;
        }
        B go=1;
        if(write(1,&go,1)!=1 || read(0,&go,1)!=1 || go!=1) return 65;
        compute();
        go=2;
        if(write(1,&go,1)!=1 || read(0,&go,1)!=1 || go!=2) return 65;
        pos=0;
        while(pos<sizeof(result)) {
            auto n = write(1,reinterpret_cast<B*>(result)+pos,sizeof(result)-pos);
            if (n<=0) return 73;
            pos+=n;
        }
    }
}
