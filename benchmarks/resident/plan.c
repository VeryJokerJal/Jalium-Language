// Same archive plan as plan.jal. Build each strategy separately so the
// compiler can specialize both the inner loop and its memory access policy.
#include <dispatch/dispatch.h>
#include <stdint.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#ifndef BANKS
#define BANKS 8
#endif
#ifndef PARALLEL
#define PARALLEL 1
#endif
#ifndef IO
#define IO 0  // 0 read, 1 concurrent pread, 2 read-only file mapping
#endif
#ifndef CHUNK
#define CHUNK (1u<<20)
#endif
enum { bytes = 1u<<30, metadata = 16384, members = 256 };
struct row { uint32_t raw, bits, stored, offset, count[256]; };
_Static_assert(sizeof(struct row) == 1040, "wire format");
static struct row plan[members];
static uint32_t header[metadata/4];
#if IO == 2
static const uint8_t *data;
#else
_Alignas(16384) static uint8_t data[bytes];
#endif

static int transfer(int fd, void *p, size_t n) {
    uint8_t *cursor = p;
    while (n) {
        ssize_t k = fd ? write(fd, cursor, n) : read(fd, cursor, n);
        if (k <= 0) return 0;
        cursor += k;
        n -= k;
    }
    return 1;
}

static inline void put(uint32_t *heap, unsigned i, uint32_t value) {
    while (i > 1 && heap[i/2] > value) {
        heap[i] = heap[i/2];
        i /= 2;
    }
    heap[i] = value;
}
static inline uint32_t take(uint32_t *heap, unsigned n) {
    uint32_t result = heap[1], value = heap[n];
    unsigned i = 1;
    while (i*2 < n) {
        unsigned j = 2*i;
        j += j+1 < n && heap[j+1] < heap[j];
        if (heap[j] >= value) break;
        heap[i] = heap[j];
        i = j;
    }
    heap[i] = value;
    return result;
}
static uint32_t cost(const uint32_t *count) {
    uint32_t heap[257], bits = 0;
    unsigned used = 0;
    for (unsigned k=0; k<256; ++k)
        if (count[k]) put(heap, ++used, count[k]);
    while (used > 1) {
        uint32_t a = take(heap, used--);
        uint32_t b = take(heap, used);
        bits += a + b;
        put(heap, used, a + b);
    }
    return bits;
}

// Each task owns its counters. Group all members in one work submission,
// including uneven files and very small tails. No locks or atomic increments.
struct job {
    _Alignas(128) uint32_t count[256];
    uint32_t lo, hi, file, error;
};
static struct job jobs[bytes/CHUNK + members];
static void count_range(void *context, size_t rank) {
    struct job *job = (struct job *)context + rank;
    uint32_t i = job->lo, hi = job->hi;
#if IO == 1
    for (uint32_t p = i; p < hi;) {
        ssize_t n = pread(0, data+p, hi-p, metadata+p);
        if (n <= 0) { job->error = 1; return; }
        p += n;
    }
#endif
    _Alignas(128) uint32_t banks[BANKS][256] = {0};
    for (; i+16 <= hi; i+=16) {
#pragma clang loop unroll(full)
        for (unsigned k=0; k<16; ++k)
            ++banks[k % BANKS][data[i+k]];
    }
    for (; i < hi; ++i) ++banks[0][data[i]];
    for (unsigned v=0; v<256; ++v) {
        uint32_t sum = 0;
#pragma clang loop unroll(full)
        for (unsigned k=0; k<BANKS; ++k) sum += banks[k][v];
        job->count[v] = sum;
    }
}

int main(void) {
    if (!transfer(0,header,metadata) || !header[0] || header[0] > members) return 65;
#if IO == 0
    if (!transfer(0,data,bytes)) return 65;
#elif IO == 2
    struct stat st;
    if (fstat(0,&st) || st.st_size < bytes+metadata) return 65;
    void *map = mmap(NULL,bytes+metadata,PROT_READ,MAP_PRIVATE,0,0);
    if (map == MAP_FAILED) return 65;
    data = (const uint8_t *)map+metadata;
#endif
    unsigned tasks = 0, lo = 0;
    for (unsigned f=0; f<header[0]; ++f) {
        unsigned hi = header[1+f];
        if (hi <= lo || hi > bytes || hi-lo > (1u<<27)) return 65;
        plan[f].raw = hi-lo;
        while (lo < hi) {
            unsigned end = hi-lo < CHUNK ? hi : lo+CHUNK;
            jobs[tasks].lo = lo;
            jobs[tasks].hi = end;
            jobs[tasks++].file = f;
            lo = end;
        }
    }
    if (lo != bytes) return 65;
#if PARALLEL
    dispatch_apply_f(tasks,DISPATCH_APPLY_AUTO,jobs,count_range);
#else
    for (unsigned i=0; i<tasks; ++i) count_range(jobs,i);
#endif
    for (unsigned i=0; i<tasks; ++i) {
        if (jobs[i].error) return 65;
        uint32_t *count = plan[jobs[i].file].count;
        for (unsigned v=0; v<256; ++v) count[v] += jobs[i].count[v];
    }
    unsigned offset = 0;
    for (unsigned f=0; f<header[0]; ++f) {
        struct row *row = plan+f;
        row->bits = cost(row->count);
        unsigned coded = 1024 + (row->bits + 7)/8;
        row->stored = coded < row->raw ? coded : row->raw;
        row->offset = offset;
        offset += (row->stored+4095) & ~4095u;
    }
    return transfer(1,plan,header[0]*sizeof(*plan)) ? 0 : 73;
}
