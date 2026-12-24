// Retire full windows of consecutive jobs. The final
// incomplete group stays mapped to process exit. A group is releasable
// only after its last consumer has published completion with release
// ordering. This can be a leader in another group.
#include <stdatomic.h>
_Static_assert(CHUNK <= WINDOW && WINDOW % CHUNK == 0, "whole jobs only");
enum { per_window = WINDOW / CHUNK, slots = (bytes / CHUNK + members + per_window - 1) / per_window };
static _Atomic(unsigned) completed[slots];

static inline void finish(unsigned rank) {
    unsigned slot = rank / per_window;
    if (atomic_fetch_add_explicit(completed+slot,1,memory_order_acq_rel) != per_window-1) return;
    unsigned from = slot*per_window;
    uintptr_t lo = ((uintptr_t)data + jobs[from].lo + 16383) & ~(uintptr_t)16383;
    uintptr_t hi = ((uintptr_t)data + jobs[from+per_window-1].hi) & ~(uintptr_t)16383;
    if (hi <= lo) return;
#if METHOD == 1
    (void)munmap((void *)lo,hi-lo);
#elif METHOD == 2
    (void)mprotect((void *)lo,hi-lo,PROT_NONE);
#elif METHOD == 4
    (void)mmap((void *)lo,hi-lo,PROT_NONE,MAP_FIXED|MAP_ANON|MAP_PRIVATE,-1,0);
#else
#error Unsupported retirement method
#endif
}
