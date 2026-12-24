// Used only by the additional read-only C variants. All plans have
// validated the entire file directory before the dispatch. Ranks
// running ahead also count their own job. No worker waits for advice.
#include <stdint.h>
#include <sys/mman.h>

static inline void prepare_pages(const uint8_t *data, size_t size,
                                 size_t rank, uint32_t lo, uint32_t hi) {
    (void)data;
    (void)size;
    (void)rank;
    (void)lo;
    (void)hi;
#if LEADERS == 1
    if (hi - lo >= (1u << 18)) {
        uintptr_t start = (uintptr_t)(data + lo) & ~(uintptr_t)16383;
        (void)madvise((void *)start, (uintptr_t)(data + hi) - start, MADV_WILLNEED);
    }
#elif LEADERS > 1
    if (rank < LEADERS) {
        for (size_t offset = rank * SPAN; offset < size; offset += LEADERS * SPAN) {
            size_t n = size - offset < SPAN ? size - offset : SPAN;
            (void)madvise((void *)(data + offset), n, MADV_WILLNEED);
        }
    }
#endif
}
