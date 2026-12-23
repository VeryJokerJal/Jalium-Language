// Hand-optimized comparator for native_scale.py. Derive every result
// from the operations at compile time. No generated answers, files or
// test inputs are used. Repeat every 997 blocks of 32 operations.
#if defined(__wasm__)
// The freestanding build only needs a compile-time sequence of indices.
namespace indices {
template<class T,T... i> struct integer_sequence {};
template<class T,T n> using make_integer_sequence=__make_integer_seq<integer_sequence,T,n>;
}
#else
#include <utility>
namespace indices=std;
#endif
using U=unsigned;
static_assert(sizeof(U)==4);

constexpr U updates = LINES - 3*(LINES/250) - 3;
constexpr U amount(U k) { return (k%997)*7919%997+1; }
struct Step { U sum, mask; };
struct Terms {
    Step step[997]{};
    U tail=0;
    constexpr Terms() {
        for(U i=0;i<997;i++) {
            for(U j=1;j<32;j++)step[i].sum+=amount(32*i+j);
            step[i].mask=amount(32*i+32);
        }
        for(U k=updates/32*32+1;k<=updates;k++)tail+=amount(k);
    }
};
constexpr Terms terms;
constexpr U value(U x) {
    for(U i=0;i<updates/32;i++) {
        auto& step=terms.step[i%997];
        x=(x+step.sum)^step.mask;
    }
    return x+terms.tail;
}

struct alignas(16) Line { char bytes[16]{}; };
constexpr Line render(U x) {
    Line line;
    unsigned pos=15;
    line.bytes[--pos]='\n';
    do {
        line.bytes[--pos]=char('0'+x%10);
        x/=10;
    } while(x);
    for(unsigned i=0;i<15-pos;++i)line.bytes[i]=line.bytes[pos+i];
    line.bytes[15]=char(15-pos);
    return line;
}
template<unsigned i> constexpr Line result=render(value(i));
template<unsigned... i> constexpr auto table(indices::integer_sequence<unsigned,i...>) {
    struct Lines {
        Line data[sizeof...(i)];
        constexpr U width() const {
            for(auto& row:data)if(row.bytes[15]!=data[0].bytes[15])return 0;
            return data[0].bytes[15];
        }
    };
    return Lines{result<i>...};
}
constexpr auto lines=table(indices::make_integer_sequence<unsigned,256>{});
constexpr U width=lines.width();
// Eight variable digits, LF and at most two common digits. Derive
// the constants by evaluating the expressions for all possible bytes.
static_assert(width>=9 && width<=11);
constexpr U prefix=width-9;
constexpr bool shared() {
    for(auto& row:lines.data)
        for(U i=0;i<prefix;++i)
            if(row.bytes[i]!=lines.data[0].bytes[i])return false;
    return true;
}
static_assert(shared());
struct Digits {
    alignas(16) char bytes[256][8]{};
    char separator[4]={'\n'};
    constexpr Digits() {
        for(U i=0;i<256;++i)
            for(U j=0;j<8;++j)bytes[i][j]=lines.data[i].bytes[prefix+j];
        for(U j=0;j<prefix;++j)separator[j+1]=lines.data[0].bytes[j];
    }
};
constexpr Digits digits;

#if defined(__wasm__)
// Same 4096-byte input, output and padding convention as Jalium.
// Data ends below 8192. Both versions copy every output byte.
extern "C" __attribute__((export_name("jalBatch"))) int batch(U n) {
    if(n>4096)return -1;
    if(!n)return 0;
    const auto* input=reinterpret_cast<const unsigned char*>(8192);
    auto* output=reinterpret_cast<char*>(16384);
    auto* p=output;
#ifndef WHOLE_ROWS
    if constexpr(prefix)__builtin_memcpy(output,digits.separator+1,prefix);
#endif
    #pragma clang loop unroll_count(8)
    for(U i=0;i<n;++i) {
#ifdef WHOLE_ROWS
        __builtin_memcpy(p,lines.data[input[i]].bytes,16);
#else
        __builtin_memcpy(p+prefix,digits.bytes[input[i]],8);
        __builtin_memcpy(p+prefix+8,digits.separator,4);
#endif
        p+=width;
    }
    return n*width;
}
#else
#if defined(__APPLE__) && defined(__arm64__)
// Keep the normal macOS entry point, but do unbuffered I/O so an
// interactive peer receives its answer before sending another batch.
#include <unistd.h>
#include <errno.h>
static inline long io(long op, long fd, const void* ptr, unsigned long size) {
    auto n = op==63 ? ::read(fd,const_cast<void*>(ptr),size) : ::write(fd,ptr,size);
    return n<0 ? -errno : n;
}
#elif defined(__linux__) && defined(__aarch64__)
// Linux ARM64. Use the same direct OS interface as Jalium. Avoid
// charging this competitor for a dynamic loader, CRT or libc startup.
static inline long io(long op, long fd, const void* ptr, unsigned long size) {
    register long a asm("x0")=fd;
    register const void* b asm("x1")=ptr;
    register unsigned long c asm("x2")=size;
    register long n asm("x8")=op;
    asm volatile("svc #0" : "+r"(a) : "r"(b), "r"(c), "r"(n) : "cc", "memory");
    return a;
}
#else
#error "scalar comparator requires macOS or Linux on ARM64"
#endif

static int run() {
    constexpr U chunk=((4096-16)/width)&~15u;
    alignas(16) char storage[4096];
    auto* input=reinterpret_cast<unsigned char*>(storage+4096-chunk);
    for(;;) {
        auto n=io(63,0,input,chunk);
        if(n<=0)return n==0?0:74;
        // Leave a full store of padding before any unread byte.
        auto* output=storage+4096-chunk-16-((n+15)&~15L)*(width-1);
        if constexpr(prefix)__builtin_memcpy(output,digits.separator+1,prefix);
        auto* p=output;
        #pragma GCC unroll 8
        for(long i=0;i<n;++i) {
            __builtin_memcpy(p+prefix,digits.bytes[input[i]],8);
            __builtin_memcpy(p+prefix+8,digits.separator,4);
            p+=width;
        }
        for(char* q=output;q<p;) {
            auto m=io(64,1,q,p-q);
            if(m==-4)continue;
            if(m<=0)return 73;
            q+=m;
        }
    }
}

#ifdef __APPLE__
int main() { return run(); }
#else
extern "C" [[noreturn]] void _start() {
    io(93,run(),nullptr,0);
    __builtin_unreachable();
}
#endif
#endif
