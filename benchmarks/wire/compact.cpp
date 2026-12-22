// Two compact same-task C++ implementations. Each input contributes
// both to the field selection and to the updated 32-bit value.
#include <cstdint>
#include <unistd.h>

using U = std::uint32_t;
alignas(64) static std::uint8_t wire[23688];

struct Steps {
    // The term sequence has period 19*251. A copy of its first 24
    // entries lets a group cross the boundary without an inner check.
    std::uint8_t term[4769+24]{};
    std::uint8_t mask[231]{};
#ifdef PACKED
    std::uint64_t lookup[256]{};
    U right[16]{};
#endif

    constexpr Steps() {
        for (U i = 0; i < sizeof(term); ++i)
            term[i] = 1 + (i*73+i/19)%251;
        for (U i = 0; i < 231; ++i) {
            U step = 25*i+24;
            mask[i] = 1 + (step*29+step/13)%251;
        }
#ifdef PACKED
        for (U q = 0; q < 16; ++q) right[q] = (156-4*q) ^ (57-3*q);
        for (U k = 0; k < 256; ++k) {
            U x = k&15;
            for (U v = 0; v < 16; ++v) {
                U q = (v+x)&15;
                U next = ((v^(q+1)) + x + (k>>4)) ^ right[q];
                lookup[k] |= std::uint64_t(next&15) << (4*v);
            }
        }
#endif
    }
};
constexpr Steps steps;

static U transform() {
    U v = 7, k = 0;
#ifdef PACKED
    U shift = v<<2;
#endif
    for (U i = 0; i < 987; ++i) {
        if (i%47 == 0) {
            v += 204970752;
#ifdef PACKED
            shift += U(204970752)<<2;
#endif
        }
#ifdef PACKED
        U last = 0;
#endif
#ifdef __clang__
        #pragma clang loop unroll_count(4)
#endif
        for (U j = 0; j < 24; ++j) {
            U x = wire[24*i+j];
            U d = steps.term[k+j];
#ifdef PACKED
            U q = (x+(shift>>2))&15;
            U id = (x&15) | ((d&15)<<4);
            shift = U(steps.lookup[id]>>(shift&63))<<2;
            v = (v^(last^(q+1)))+(x+d);
            last = steps.right[q];
#else
            U q = (v+x)&15;
            v = ((v^(q+1))+(x+d)) ^ (156-4*q) ^ (57-3*q);
#endif
        }
#ifdef PACKED
        v ^= last;
#endif
        k += 24;
        if (i < 231) {
            U mix = steps.mask[i], term = steps.term[k++];
            v = (v^mix)+term;
#ifdef PACKED
            shift = (shift^(mix<<2))+(term<<2);
#endif
        }
        if (k >= 4769) k -= 4769;
    }
    return v;
}

static bool report(U v) {
    char line[12];
    char *end = line+sizeof(line), *p = end;
    *--p = '\n';
    do {
        *--p = char('0'+v%10);
        v /= 10;
    } while (v);
    while (p < end) {
        auto n = write(1, p, end-p);
        if (n <= 0) return false;
        p += n;
    }
    return true;
}

int main() {
    U pos = 0;
    for (;;) {
        auto n = read(0, wire+pos, sizeof(wire)-pos);
        if (n <= 0) return pos;
        pos += n;
        if (pos == sizeof(wire)) {
            if (!report(transform())) return 73;
            pos = 0;
        }
    }
}
