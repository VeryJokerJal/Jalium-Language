// Diagnostic whole-archive dictionary. Run serially, one task per file.
// Discover every exactly equal fixed-width block at a file-relative
// multiple of WIDTH. Hash collisions are resolved by comparing all bytes.
// No time from this diagnostic enters a performance comparison.
#include <arm_acle.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if PARALLEL || IO != 2 || CHUNK != (1<<27)
#error The dictionary requires one synchronous call per mapped file
#endif
_Static_assert(WIDTH >= 16 && WIDTH <= CHUNK && !(WIDTH & (WIDTH-1)), "block width");
struct block { uint32_t position, weight; };
enum { capacity = 2*(bytes/WIDTH) };
static struct block *slots;
static uint32_t *used;

static void count_range(void *context, size_t rank) {
    struct job *j = (struct job *)context+rank;
    if (rank!=j->file) abort();
    if (!rank) {
        slots = calloc(capacity,sizeof(*slots));
        used = calloc(CHUNK/WIDTH,sizeof(*used));
        if (!slots || !used) abort();
    }
    uint32_t unique=0, within=0, prior=0, older=0, matches=0;
    uint64_t collisions=0;
    uint32_t start=j->lo, end=j->hi;
    for (;start+WIDTH<=end;start+=WIDTH) {
        uint32_t hash = 1;
        for (unsigned i=0;i<WIDTH;i+=8) {
            uint64_t v;
            memcpy(&v,data+start+i,8);
            hash = __crc32cd(hash,v);
        }
        unsigned idx = hash & (capacity-1);
        for (;;idx=(idx+1)&(capacity-1)) {
            struct block *slot=slots+idx;
            if (!slot->position) {
                slot->position = start+1;
                ++unique;
            } else if (memcmp(data+slot->position-1,data+start,WIDTH)) {
                ++collisions;
                continue;
            } else {
                ++matches;
                if (slot->position-1<j->lo) ++prior;
            }
            if (!slot->weight) {
                used[within++] = idx;
                if (slot->position-1<j->lo) ++older;
            }
            ++slot->weight;
            break;
        }
    }
    // Reconstruct this file's histogram from each distinct block with
    // its exact multiplicity. Reusing a full-file result is never needed.
    for (unsigned i=0;i<within;i++) {
        struct block *slot=slots+used[i];
        const uint8_t *key=data+slot->position-1;
        for (unsigned k=0;k<WIDTH;k++) j->count[key[k]]+=slot->weight;
        slot->weight=0;
    }
    for (unsigned i=start;i<end;i++) ++j->count[data[i]];
    fprintf(stderr,"%zu %u %u %u %u %u %u %llu\n",rank,unique,matches,within,prior,
            older,end-start,(unsigned long long)collisions);
    if (rank+1==header[0]) {
        free(slots);
        free(used);
    }
}
