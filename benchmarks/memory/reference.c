// C11. Compile separately for the direct loops and the hand-written controls.
#include <errno.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#ifdef DOT
#include <arm_neon.h>
#endif

#ifndef BATCHES
#define BATCHES 1
#endif

static uint8_t data[SIZE];

static size_t receive(uint8_t *dst, size_t size) {
    size_t at = 0;
    while (at < size) {
        ssize_t n = read(STDIN_FILENO, dst + at, size - at);
        if (n > 0) at += (size_t)n;
        else if (!n) break;
        else if (errno != EINTR) exit(73);
    }
    return at;
}

static void send_bytes(const void *src, size_t size) {
    size_t at = 0;
    while (at < size) {
        ssize_t n = write(STDOUT_FILENO, (const uint8_t *)src + at, size - at);
        if (n > 0) at += (size_t)n;
        else if (n == 0 || errno != EINTR) exit(73);
    }
}

#if defined(WORDS) || defined(BYTES)
#ifdef WORDS
typedef uint32_t element;
static inline element stage1(uint32_t v, uint32_t seed) { return v * 11u + seed; }
#ifndef SPLIT
static inline element stage2(element v) { return (v ^ 157u) * 7u; }
#endif
#else
typedef uint8_t element;
static inline element stage1(uint32_t v, uint32_t seed) { return (v ^ seed) + 73u; }
static inline element stage2(element v) { return v * 13u - 19u; }
#endif
static void transform(size_t n) {
    uint8_t key;
    uint32_t seed = receive(&key, 1) ? key : 256u;
    uint32_t total = seed;
#ifdef DOT
    // Hand-written equivalent of the four-vector Apple arm64 path.
    uint32x4_t sum[4] = {0};
#ifdef WORDS
    uint32x4_t low[4] = {0};
#endif
    size_t i = 0;
    for (; i + 64 <= n; i += 64) {
        for (size_t j = 0; j < 4; ++j) {
            uint8x16_t v = vld1q_u8(data + i + 16 * j);
#ifdef WORDS
            uint8x16_t y = vmlaq_u8(vdupq_n_u8(seed), v, vdupq_n_u8(11));
            low[j] = vdotq_u32(low[j], vandq_u8(y, vdupq_n_u8(157)), vdupq_n_u8(1));
#else
            v = veorq_u8(v, vdupq_n_u8(seed));
            v = vmlaq_u8(vdupq_n_u8((uint8_t)(73 * 13 - 19)), v, vdupq_n_u8(13));
#endif
            sum[j] = vdotq_u32(sum[j], v, vdupq_n_u8(1));
        }
    }
    for (size_t j = 0; j < 4; ++j) {
#ifdef WORDS
        total += 7u * (11u * vaddvq_u32(sum[j]) - 2u * vaddvq_u32(low[j]));
#else
        total += vaddvq_u32(sum[j]);
#endif
    }
#ifdef WORDS
    total += 7u * (uint32_t)i * (seed + 157u);
#endif
    for (; i < n; ++i) total += stage2(stage1(data[i], seed));
#elif defined(SPLIT)
    // Same low-bit identity as the Jalium projection. All math wraps in u32.
    uint32_t raw = 0, overlap = 0;
    for (size_t i = 0; i < n; ++i) {
        raw += data[i];
        overlap += (uint8_t)stage1(data[i], seed) & 157u;
    }
    total += 7u * (raw * 11u + (uint32_t)n * (seed + 157u) - 2u * overlap);
#elif defined(FUSED)
    for (size_t i = 0; i < n; ++i)
        total += stage2(stage1(data[i], seed));
#else
    static element first[SIZE], second[SIZE];
    for (size_t i = 0; i < n; ++i) first[i] = stage1(data[i], seed);
    for (size_t i = 0; i < n; ++i) second[i] = stage2(first[i]);
    for (size_t i = 0; i < n; ++i) total += second[i];
#endif
    char line[32];
    int size = snprintf(line, sizeof line, "%u\n", total);
    send_bytes(line, (size_t)size);
}
#else
static void transform(size_t n) {
    uint8_t keys[256];
    uint32_t counts[256];
    size_t m = receive(keys, sizeof keys);
#ifdef BANKS
    _Alignas(64) uint32_t hist[BANKS][256] = {{0}};
    size_t i = 0;
#ifdef BLOCKS
    for (; i + 256 <= n; i += 256) {
        unsigned v = data[i];
        if (data[i + 1] == v && !memcmp(data + i, data + i + 1, 255)) {
            hist[0][v] += 256;
            continue;
        }
        for (size_t j = i; j < i + 256; j += BANKS)
            for (size_t b = 0; b < BANKS; ++b) ++hist[b][data[j + b]];
    }
#endif
    for (; i + BANKS <= n; i += BANKS)
        for (size_t b = 0; b < BANKS; ++b) ++hist[b][data[i + b]];
    for (; i < n; ++i) ++hist[0][data[i]];
    for (size_t b = 1; b < BANKS; ++b)
        for (size_t v = 0; v < 256; ++v) hist[0][v] += hist[b][v];
#ifndef EQUALITY
    for (size_t v = 1; v < 256; ++v) hist[0][v] += hist[0][v - 1];
#endif
    for (size_t k = 0; k < m; ++k) counts[k] = hist[0][keys[k]];
#else
    for (size_t k = 0; k < m; ++k) {
        uint32_t count = 0;
        const uint8_t key = keys[k];
        for (size_t i = 0; i < n; ++i) {
#ifdef EQUALITY
            count += data[i] == key;
#else
            count += data[i] <= key;
#endif
        }
        counts[k] = count;
    }
#endif
    // All benchmark hosts use little-endian u32.
    send_bytes(counts, m * sizeof *counts);
}
#endif

int main(void) {
    for (size_t batch = 0; batch < BATCHES; ++batch) {
        size_t n = receive(data, sizeof data);
        send_bytes("\1", 1);
        transform(n);
    }
    return 0;
}
