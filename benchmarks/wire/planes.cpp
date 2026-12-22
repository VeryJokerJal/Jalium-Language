// Apple silicon same-task comparator. One complete record in, one u32
// out. Every wire byte affects the result, including the last one.
// Each vector holds one bit across 128 successive transitions.
#include <arm_neon.h>
#include <cstdint>
#include <cstring>
#include <initializer_list>
#include <unistd.h>

using U = std::uint32_t;
using B = std::uint8_t;
using V = uint8x16_t;
struct Planes { V v[8]; };

constexpr U rows = 987, width = 24, extras = 231;
constexpr U length = width*rows, steps = length+extras;
constexpr U pad = (-steps)&127, blocks = (pad+steps)/128;
constexpr U mixed = (pad+extras*(width+1)+127)/128;
constexpr U direct = mixed*128-pad-extras;
alignas(64) static B wire[length], head[mixed*128];
alignas(64) static Planes terms[blocks], flips[mixed];
alignas(64) static V tails[mixed];

inline void part4(V& a, V& b) {
    V tmp = vsliq_n_u8(a,b,4);
    b = vsriq_n_u8(b,a,4);
    a = tmp;
}

template<unsigned n> inline void part(V& a, V& b) {
    V mask = vdupq_n_u8(n==2 ? 0x33 : 0x55);
    V tmp = vbslq_u8(mask,a,vshlq_n_u8(b,n));
    b = vbslq_u8(mask,vshrq_n_u8(a,n),b);
    a = tmp;
}

inline Planes split(const B* p) {
    auto l = vld4q_u8(p), h = vld4q_u8(p+64);
    Planes output;
    auto& a = output.v;
    for (int i=0; i<4; ++i) {
        a[i] = vuzp1q_u8(l.val[i],h.val[i]);
        a[i+4] = vuzp2q_u8(l.val[i],h.val[i]);
        part4(a[i],a[i+4]);
    }
    for (int i : {0,1,4,5}) part<2>(a[i],a[i+2]);
    for (int i=0; i<8; i+=2) part<1>(a[i],a[i+1]);
    return output;
}

// Prefix XOR of the changes to one bit, with the initial value
// supplied by the last transition of the preceding block.
inline V prefix(V delta, V& carry) {
    auto y = vreinterpretq_p64_u8(delta);
    auto a = vreinterpretq_u8_p128(vmull_p64(vgetq_lane_p64(y,0),~0ULL));
    auto b = vreinterpretq_u8_p128(vmull_high_p64(y,vreinterpretq_p64_u8(vdupq_n_u8(255))));
    auto bridge = vextq_u8(vdupq_n_u8(0),a^b,8);
    auto after = carry^a^bridge;
    carry = vreinterpretq_u8_s8(vshrq_n_s8(vdupq_laneq_s8(vreinterpretq_s8_u8(after),15),7));
    return after^delta;
}

static void setup() {
    B d[blocks*128]={}, f[mixed*128]={}, skip[mixed*128]={};
    for (U i=0; i<pad; ++i) skip[i]=255;
    for (U i=0; i<steps; ++i) {
        d[i+pad] = 1+(i*73+i/19)%251;
        if (i<extras*(width+1) && i%(width+1)==width) {
            f[i+pad] = 1+(i*29+i/13)%251;
            skip[i+pad] = 255;
        }
    }
    for (U j=0; j<blocks; ++j) terms[j]=split(d+128*j);
    for (U j=0; j<mixed; ++j) {
        flips[j] = split(f+128*j);
        tails[j] = split(skip+128*j).v[0];
    }
}

inline V majority(V x,V y,V z) { return vbslq_u8(x^y,z,x); }

template<bool extra>
inline __attribute__((always_inline)) void block(const B* p, U j, Planes& state, uint16x8_t& sum) {
    Planes input = split(p);
    const auto& x = input.v;
    V active = extra ? ~tails[j] : vdupq_n_u8(255);
    V dc={}, add={}, qcarry={}, q[4], inc=vdupq_n_u8(255), one=inc;
    #pragma clang loop unroll(full)
    for (U k=0; k<8; ++k) {
        V d = terms[j].v[k];
        V z = x[k]^d^dc;
        dc = majority(x[k],d,dc);
        // Truth table of (q+1) XOR (156-4*q) XOR (57-3*q).
        // Each output bit only needs already recovered lower bits.
        V g={};
        if (k==2) g=one;
        if (k==3) g=q[0]&~(q[1]^q[2]);
        if (k==4) g=q[3]&((~q[0]&~q[1])|(q[0]&q[2]));
        if (k==5) g=~(q[3]&~(q[0]|q[1]|q[2]));
        if (k==6) g=q[3];
        if (k==7) g=~q[3];
        V flip = extra ? flips[j].v[k] : vdupq_n_u8(0);
        V delta = (g&active)^flip^z^add;
        if (!extra && k<4) add=majority(x[k]^qcarry^inc,z,add);
        V v = prefix(delta,state.v[k]);
        V left={};
        if (k<4) {
            q[k] = x[k]^v^qcarry;
            qcarry = majority(x[k],v,qcarry);
            left = q[k]^inc;
            inc &= q[k];
        }
        if (k==4) left=inc;
        if (extra || k>=4) {
            V right = (g^left)&active;
            V diff = v^delta^right^add;
            add = vbslq_u8(diff,add,z);
        }
    }
    sum = vpadalq_u8(sum,vcntq_u8(dc)+vcntq_u8(add));
}

static U transform() {
    for (U i=0; i<extras; ++i)
        std::memcpy(head+pad+(width+1)*i,wire+width*i,width);
    std::memcpy(head+pad+(width+1)*extras,wire+width*extras,direct-width*extras);
    Planes state={};
    for (U i=0; i<3; ++i) state.v[i]=vdupq_n_u8(255); // initial value 7
    uint16x8_t sum={};
    for (U j=0; j<mixed; ++j) block<true>(head+128*j,j,state,sum);
    for (U j=mixed; j<blocks; ++j) block<false>(wire+direct+128*(j-mixed),j,state,sum);
    // All 21 prefix additions are multiples of 256.
    U v = 21*204970752u+vaddvq_u16(sum)*256u;
    for (U i=0; i<8; ++i) v|=state.v[i][0]&(1<<i);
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
    setup();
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
