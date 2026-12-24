/* Optimized, independently compiled C11 and C++20 controls.
 * compute.py prepends CASE and ITEMS and appends identical pipe I/O.
 * All 256 input bytes are legal; no measured input is built into a map.
 */
#include <stdint.h>
#include <errno.h>
#include <unistd.h>
#include <string.h>

#if CASE == 7
#if defined(__aarch64__) || defined(__arm64__)
#include <arm_neon.h>
typedef uint8x16_t bytes16;
#define ZIPL vzip1q_u8
#define ZIPH vzip2q_u8
#define EVEN vuzp1q_u8
#define ODD vuzp2q_u8
#define MINIMUM vminq_u8
#define MAXIMUM vmaxq_u8
#elif defined(__x86_64__)
#include <emmintrin.h>
typedef __m128i bytes16;
#define ZIPL _mm_unpacklo_epi8
#define ZIPH _mm_unpackhi_epi8
#define EVEN(a,b) _mm_packus_epi16(_mm_and_si128((a), _mm_set1_epi16(255)), \
                                    _mm_and_si128((b), _mm_set1_epi16(255)))
#define ODD(a,b) _mm_packus_epi16(_mm_srli_epi16((a), 8), _mm_srli_epi16((b), 8))
#define MINIMUM _mm_min_epu8
#define MAXIMUM _mm_max_epu8
#else
#error Unsupported SIMD target
#endif

static unsigned char data[10 * ITEMS];
#define RESULT data
static inline void prepare(void) {}

static inline void interleave(const bytes16 *in, bytes16 *out) {
    for (unsigned i = 0; i < 5; ++i) {
        out[2*i] = ZIPL(in[i], in[i+5]);
        out[2*i+1] = ZIPH(in[i], in[i+5]);
    }
}

static inline void split(const bytes16 *in, bytes16 *out) {
    for (unsigned i = 0; i < 5; ++i) {
        out[i] = EVEN(in[2*i], in[2*i+1]);
        out[i+5] = ODD(in[2*i], in[2*i+1]);
    }
}

#define ORDER(i,j) do { \
    bytes16 lo = MINIMUM(a[i], a[j]); \
    a[j] = MAXIMUM(a[i], a[j]); a[i] = lo; \
} while (0)

static void run(void) {
    for (unsigned row = 0; row < ITEMS; row += 16) {
        bytes16 a[10], b[10];
        memcpy(a, data + 10 * row, sizeof a);
        interleave(a, b); interleave(b, a);
        interleave(a, b); interleave(b, a);
        /* 29 comparisons, tested on every binary row of length 10. */
        ORDER(0, 8); ORDER(1, 9); ORDER(2, 7); ORDER(3, 5); ORDER(4, 6);
        ORDER(0, 2); ORDER(1, 4); ORDER(5, 8); ORDER(7, 9);
        ORDER(0, 3); ORDER(2, 4); ORDER(5, 7); ORDER(6, 9);
        ORDER(0, 1); ORDER(3, 6); ORDER(8, 9);
        ORDER(1, 5); ORDER(2, 3); ORDER(4, 8); ORDER(6, 7);
        ORDER(1, 2); ORDER(3, 5); ORDER(4, 6); ORDER(7, 8);
        ORDER(2, 3); ORDER(4, 5); ORDER(6, 7);
        ORDER(3, 4); ORDER(5, 6);
        split(a, b); split(b, a);
        split(a, b); split(b, a);
        memcpy(data + 10 * row, a, sizeof a);
    }
}
#elif CASE == 8
static unsigned char data[ITEMS];
static uint64_t out[ITEMS];
static uint64_t pairs[256];
#define RESULT out
static void prepare(void) {
    for (unsigned key = 0; key < 256; ++key) {
        unsigned n = key % 11;
        uint32_t a = 0, b = 1, f = 1;
        for (unsigned j = 0; j < 12+n; ++j) {
            uint32_t next = a+b;
            a = b; b = next;
        }
        for (unsigned j = 2; j <= n; ++j) f *= j;
        pairs[key] = (uint64_t)f << 32 | a;
    }
}
static void run(void) {
    for (unsigned i = 0; i < ITEMS; ++i) out[i] = pairs[data[i]];
}
#elif CASE == 15
static int64_t data[2 * ITEMS];
#define RESULT data
static inline void prepare(void) {}
static inline void pair_at(unsigned i) {
    int64_t a = data[2*i], b = data[2*i+1];
    if (!b || (a == INT64_MIN && b == -1)) _exit(71);
    int64_t q = a / b;
    data[2*i] = q;
    data[2*i+1] = a - q*b;
}
static void run(void) {
    for (unsigned i = 0; i < ITEMS; i += 4) {
        pair_at(i); pair_at(i+1); pair_at(i+2); pair_at(i+3);
    }
}
#else
#error Unknown community case
#endif
