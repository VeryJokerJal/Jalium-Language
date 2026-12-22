// Local, non-ranking port of the seven workloads, paired with tuned.jal.
#include <algorithm>
#include <bit>
#include <charconv>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <array>
#include <cstring>
#include <variant>
#include <ranges>
#include <string>
#include <string_view>
#include <vector>

namespace {

constexpr int PRIMES_LIMIT    = 8000000;
constexpr int FIBONACCI_N     = 43;
constexpr int MANDEL_SIZE     = 2048;
constexpr int MANDEL_MAX_ITER = 256;
constexpr int TREE_MIN_DEPTH  = 4;
constexpr int TREE_LONG_DEPTH = 20;
constexpr int TREE_SHORT_MAX  = 16;
constexpr int KNUC_LENGTH     = 3000000;
constexpr std::uint32_t KNUC_SEED = 123456789u;
constexpr int KNUC_PROBES     = 1024;
constexpr std::string_view KNUC_QUERY = "GGTATTTTAATTTATAGT";
constexpr int TEXT_ROUNDS     = 2000;
constexpr int TEXT_TOKENS     = 4096;
constexpr std::uint32_t TEXT_SEED = 521288629u;
constexpr int DISPATCH_CALLS  = 64000000;
constexpr std::uint32_t DISPATCH_SEED = 88675123u;
constexpr int DISPATCH_OBJECTS = 64;
constexpr int DISPATCH_KINDS  = 6;

double now() {
    return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

void report(const char* name, long long checksum, double secs) {
    std::printf("%s %lld %.9f\n", name, checksum, secs);
}

std::uint32_t xorshift(std::uint32_t x) {
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    return x;
}

// Trial divisibility with odd divisors. Each iteration doubles the
// number of correct low bits of p*inv. A multiple p*k maps to k,
// with 0 <= k <= floor((2^32-1)/p). Multiplication by inv permutes
// the words, so exactly the multiples map into that interval.
std::array<unsigned,512> factors{};
unsigned inverse(unsigned p) {
    unsigned inv=1;
    for (int i=0;i<5;i++) inv*=2-p*inv;
    return inv;
}
struct Group {unsigned square,
    m0,m1,m2,m3,m4,m5,m6,m7,m8,m9,m10,m11,m12,m13,m14,m15,
    t0,t1,t2,t3,t4,t5,t6,t7,t8,t9,t10,t11,t12,t13,t14,t15;};
std::array<Group,32> groups{};
bool is_prime(unsigned n) {
    for (unsigned j=0;;++j) {
        auto p=groups[j];
        if (p.square>n) return true;
        if (n*p.m0<=p.t0 || n*p.m1<=p.t1 || n*p.m2<=p.t2 || n*p.m3<=p.t3 ||
            n*p.m4<=p.t4 || n*p.m5<=p.t5 || n*p.m6<=p.t6 || n*p.m7<=p.t7 ||
            n*p.m8<=p.t8 || n*p.m9<=p.t9 || n*p.m10<=p.t10 || n*p.m11<=p.t11 ||
            n*p.m12<=p.t12 || n*p.m13<=p.t13 || n*p.m14<=p.t14 || n*p.m15<=p.t15) return false;
    }
}
long long bench_primes(unsigned limit) {
    unsigned used=0;
    for (unsigned n=17;n<3456;n++) {
        unsigned d=2;
        while (d*d<=n && n%d) ++d;
        if (d*d>n) factors[used++]=n;
    }
    for (unsigned i=0;i+16<=used;i+=16)
        groups[i/16]={factors[i]*factors[i],
            inverse(factors[i+0]),inverse(factors[i+1]),inverse(factors[i+2]),inverse(factors[i+3]),
            inverse(factors[i+4]),inverse(factors[i+5]),inverse(factors[i+6]),inverse(factors[i+7]),
            inverse(factors[i+8]),inverse(factors[i+9]),inverse(factors[i+10]),inverse(factors[i+11]),
            inverse(factors[i+12]),inverse(factors[i+13]),inverse(factors[i+14]),inverse(factors[i+15]),
            0xffffffff/factors[i+0],0xffffffff/factors[i+1],0xffffffff/factors[i+2],0xffffffff/factors[i+3],
            0xffffffff/factors[i+4],0xffffffff/factors[i+5],0xffffffff/factors[i+6],0xffffffff/factors[i+7],
            0xffffffff/factors[i+8],0xffffffff/factors[i+9],0xffffffff/factors[i+10],0xffffffff/factors[i+11],
            0xffffffff/factors[i+12],0xffffffff/factors[i+13],0xffffffff/factors[i+14],0xffffffff/factors[i+15]};
    // Only the fixed 8,000,000 workload uses this wheel.
    unsigned total=6;
    unsigned wheel[5760], offsets=0;
    for (unsigned v=17;v<30047;++v)
        if (v%2 && v%3 && v%5 && v%7 && v%11 && v%13) wheel[offsets++]=v;
    unsigned base=0;
    for (;base+30030<=limit;base+=30030) {
        for (unsigned j=0;j<offsets;++j) total+=is_prime(base+wheel[j]);
    }
    for (unsigned j=0;j<offsets;++j)
        if (base+wheel[j]<limit) total+=is_prime(base+wheel[j]);
    return total;
}

long long fib(int n) {
    long long a=0,b=1;
    for (int i=0;i<n;++i) {
        auto next=a+b;
        a=b;
        b=next;
    }
    return a;
}

// Record the first escape of each pixel independently. Disable contraction.
// The grid step is an exact binary fraction. z(1) is the point itself.
int escape(double cx, double cy) {
    constexpr double step=3.0/MANDEL_SIZE;
    int a0=MANDEL_MAX_ITER;
    int a1=MANDEL_MAX_ITER;
    int a2=MANDEL_MAX_ITER;
    int a3=MANDEL_MAX_ITER;
    int a4=MANDEL_MAX_ITER;
    int a5=MANDEL_MAX_ITER;
    int a6=MANDEL_MAX_ITER;
    int a7=MANDEL_MAX_ITER;
    double p0=cx;
    double p1=p0+step;
    double p2=p1+step;
    double p3=p2+step;
    double p4=p3+step;
    double p5=p4+step;
    double p6=p5+step;
    double p7=p6+step;
    double x0=p0,y0=cy;
    double x1=p1,y1=cy;
    double x2=p2,y2=cy;
    double x3=p3,y3=cy;
    double x4=p4,y4=cy;
    double x5=p5,y5=cy;
    double x6=p6,y6=cy;
    double x7=p7,y7=cy;
    for (int i=1;i<MANDEL_MAX_ITER;++i) {
        double u0=x0*x0,v0=y0*y0;
        double u1=x1*x1,v1=y1*y1;
        double u2=x2*x2,v2=y2*y2;
        double u3=x3*x3,v3=y3*y3;
        double u4=x4*x4,v4=y4*y4;
        double u5=x5*x5,v5=y5*y5;
        double u6=x6*x6,v6=y6*y6;
        double u7=x7*x7,v7=y7*y7;
        if (u0+v0>4.0 && a0==MANDEL_MAX_ITER) a0=i;
        if (u1+v1>4.0 && a1==MANDEL_MAX_ITER) a1=i;
        if (u2+v2>4.0 && a2==MANDEL_MAX_ITER) a2=i;
        if (u3+v3>4.0 && a3==MANDEL_MAX_ITER) a3=i;
        if (u4+v4>4.0 &&
            a4==MANDEL_MAX_ITER) a4=i;
        if (u5+v5>4.0 && a5==MANDEL_MAX_ITER) a5=i;
        if (u6+v6>4.0 && a6==MANDEL_MAX_ITER) a6=i;
        if (u7+v7>4.0 && a7==MANDEL_MAX_ITER) a7=i;
        if (a0!=MANDEL_MAX_ITER && a1!=MANDEL_MAX_ITER && a2!=MANDEL_MAX_ITER && a3!=MANDEL_MAX_ITER && a4!=MANDEL_MAX_ITER && a5!=MANDEL_MAX_ITER && a6!=MANDEL_MAX_ITER && a7!=MANDEL_MAX_ITER) break;
        y0=2.0*x0*y0+cy; x0=u0-v0+p0;
        y1=2.0*x1*y1+cy; x1=u1-v1+p1;
        y2=2.0*x2*y2+cy; x2=u2-v2+p2;
        y3=2.0*x3*y3+cy; x3=u3-v3+p3;
        y4=2.0*x4*y4+cy; x4=u4-v4+p4;
        y5=2.0*x5*y5+cy; x5=u5-v5+p5;
        y6=2.0*x6*y6+cy; x6=u6-v6+p6;
        y7=2.0*x7*y7+cy; x7=u7-v7+p7;
    }
    return a0+a1+a2+a3+a4+a5+a6+a7;
}

long long bench_mandelbrot(int size) {
    long long result = 0;
    for (int py = 0; py < size; ++py) {
        double cy = double(py)/size*3.0-1.5;
        for (int px = 0; px < size; px += 8) {
            double cx = double(px)/size*3.0-2.0;
            result += escape(cx,cy);
        }
    }
    return result;
}

// Allocate and release complete level-order trees from the same pool.
// Visit both child links of every internal node.
using U = std::uint32_t;
struct Node { U item, left, right; };
std::vector<Node> pool;

U tree(U item, int depth) {
    U root=U(pool.size());
    for (int level=0;level<depth;++level) {
        U width=1u<<level, base=(item<<level)+width-1;
        U first=root+2*width-1;
        for (U j=0;j<width;++j)
            pool.push_back({base+j,first+2*j,first+2*j+1});
    }
    U leaves=1u<<depth, base=(item<<depth)+leaves-1;
    for (U j=0;j<leaves;++j) pool.push_back({base+j,0,0});
    return root;
}
long long visit(U root,int depth) {
    long long total=pool[root].item;
    U end=root+(1u<<depth)-1;
    for (U j=root;j<end;++j) {
        auto& node=pool[j];
        total+=pool[node.left].item+pool[node.right].item;
    }
    return total;
}
long long bench_binary_trees(int depth,int short_max) {
    pool.reserve(2228224);
    U persistent=tree(0,depth), prefix=U(pool.size());
    long long total=0;
    for (int d=TREE_MIN_DEPTH;d<=short_max;d+=2) {
        int n=1<<(short_max-d+TREE_MIN_DEPTH);
        for (int i=0;i<n;++i) {
            total+=visit(tree(i+1,d),d);
            pool.resize(prefix);
        }
        total+=visit(persistent,depth);
    }
    pool.clear();
    return total;
}

// Same two-bit keys and six-letter partition as the tuned Jalium
// implementation. The checksums include every incomplete tail window
// that is still long enough for the shorter substring lengths.
struct Entry { U key, count; };
struct Query { U key, link; };
std::array<unsigned char,KNUC_LENGTH+KNUC_QUERY.size()> dna{};
std::array<U,4096> bins{}, small_counts{}, tails{}, heads{};
std::array<Query,KNUC_PROBES+1> requests{};
std::array<U,KNUC_LENGTH> packed{};
std::array<Entry,KNUC_LENGTH> slots{};

U key_at(U i,U k) {
    U key=0;
    for (U j=0; j<k; ++j) key=(key<<2)|dna[i+j];
    return key;
}

long long count_short(U length) {
    small_counts=bins;
    for (U i=length-11; i<length-5; ++i) ++small_counts[key_at(i,6)];
    long long total=0;
    for (U k=6; k>0; --k) {
        U size=1u<<(2*k);
        if (k<6) {
            for (U i=0; i<size; ++i) {
                auto v=small_counts.data()+4*i;
                small_counts[i]=v[0]+v[1]+v[2]+v[3];
            }
            ++small_counts[key_at(length-k,k)];
        }
        if (k==5) continue;
        for (U i=0; i<KNUC_PROBES; ++i) {
            U pos=i*((length-18)/(KNUC_PROBES-1));
            total+=(i+1LL)*small_counts[key_at(pos,k)];
        }
        total+=small_counts[key_at(length,k)];
        for (U i=0; i<size; ++i) {
            long long n=small_counts[i];
            total+=n*n+(n!=0);
        }
    }
    return total;
}

Entry& probe(U key,U mask,U capacity) {
    U j=(key*2654435769u)&mask;
    for (;;) {
        auto& cell=slots[j];
        if (!cell.count || cell.key==key) return cell;
        if (++j==capacity) j=0;
    }
}

// Five bits per suffix. Missing bits exclude a repeated key. A hit
// still requires an exact comparison, including for probe requests.
// Store 0 or 2*count-1 in the low 13 bits, folding bit zero
// into every tag so (old+1)|tag updates the correction in one step.
void make_tags() {
    U mask=31;
    for (U n=0; n<4096; ++n) {
        small_counts[(n*2654435769u)&4095]=(mask<<13)|1;
        const U low=mask&-mask, raised=mask+low;
        mask=raised|(((mask^raised)>>2)/low);
    }
}

U occurrences(U start,U end,U key) {
    return U(std::count(packed.begin()+start,packed.begin()+end,key));
}

U quick_bin(U start,U end) {
    if (end-start>4095) return ~0u;
    U sum=0,hits=0;
    for (U p=start; p<end; ++p) {
        U value=packed[p];
        U& head=tails[(value>>12)&4095];
        U h=head, tag=small_counts[value&4095];
        head=(h+1)|tag;
        sum+=h&8191;
        if ((h&tag)==tag && value<0x80000000u) {
            if (++hits>8) return ~0u;
            U b=occurrences(start,p,value);
            sum+=2*b-(b!=0);
        }
    }
    return sum;
}

// Each block continues the same recurrence. Exponentiate its 32
// basis vectors, then run independent blocks in the same loop.
U start_after(U state,U n) {
    std::array<U,32> columns{}, next{};
    auto apply=[&](U x) {
        U value=0;
        for (U i=0;i<32;++i) value^=columns[i] & (0u-((x>>i)&1));
        return value;
    };
    for (U i=0;i<32;++i) columns[i]=xorshift(1u<<i);
    while (n) {
        if (n&1) state=apply(state);
        if ((n>>=1)==0) break;
        for (U i=0;i<32;++i) next[i]=apply(columns[i]);
        columns=next;
    }
    return state;
}
void generate(U x,U length) {
    constexpr U lanes=8;
    const U width=(length-6)/lanes;
    std::array<U,lanes> state{}, digit{};
    state[0]=x;
    for (U j=1;j<lanes;++j) state[j]=start_after(state[j-1],width);
    auto encode=[](U b) {return U(b>=77)+U(b>=128)+U(b>=179);};
    for (U i=0;i<256;++i) small_counts[i]=encode(i);
    auto step=[&](U j,U i){
        state[j]=xorshift(state[j]);
        U b=small_counts[state[j]>>24];
        dna[i+width*j]=b;
        digit[j]=((digit[j]<<2)|b)&4095;
    };
    if (width>=5) {
        for (U j=0;j<lanes;++j) for (U i=0;i<5;++i) step(j,i);
        for (U i=5;i<width;++i) {
#if defined(__clang__)
#pragma clang loop unroll(full)
#endif
            for (U j=0;j<lanes;++j) {
                step(j,i);
                ++bins[digit[j]];
            }
        }
        x=state[lanes-1];
    }
    for (U i=width<5 ? 0 : width*lanes;i<length;++i) {
        x=xorshift(x);
        dna[i]=encode(x>>24);
    }
    if (width<5) {
        for (U i=0;i<length-11;++i) ++bins[key_at(i,6)];
        return;
    }
    for (U j=1;j<=lanes;++j) {
        U edge=j*width, end=j==lanes ? length-11 : edge;
        for (U i=edge-5;i<end;++i) ++bins[key_at(i,6)];
    }
}
long long bench_knucleotide(U length) {
    U x=KNUC_SEED;
    generate(x,length);
    for (U i=0; i<KNUC_QUERY.size(); ++i){
        auto c=KNUC_QUERY[i];
        dna[length+i]=c=='A'?0:c=='C'?1:c=='G'?2:3;
    }
    for (U p=0; p<=KNUC_PROBES; ++p) {
        U pos=p==KNUC_PROBES ? length : p*((length-18)/(KNUC_PROBES-1));
        U bin=key_at(pos,6);
        requests[p]={key_at(pos+6,12),heads[bin]};
        heads[bin]=p+1;
    }
    long long total=count_short(length);
    make_tags();
    U start=0;
    for (auto& offset:bins) {
        U size=offset;
        offset=start;
        start+=size;
    }
    U digit=key_at(0,5);
    U key=key_at(6,11);
    auto scatter=[&](U i,U flag) {
        digit=((digit<<2)|dna[i+5])&4095;
        key=((key<<2)|dna[i+17])&0x00ffffff;
        packed[bins[digit]++]=key | flag;
    };
    for (U i=0; i<length-17; ++i) scatter(i,0);
    for (U i=length-17; i<length-11; ++i) scatter(i,0x80000000u);
    // Charge two units per window. A repeat adds 2*previous-1.
    // Tag a prefix that has only one occurrence and promote it to
    // the hash table only when another key shares the same prefix.
    total+=2*(length-11)+2*(length-17);
    start=0;
    for (U i=0; i<4096; ++i) {
        U end=bins[i], table=512;
        if (end==start) continue;
        U correction=quick_bin(start,end);
        if (correction!=~0u) {
            total+=correction;
            for (U p=heads[i]; p;) {
                auto q=requests[p-1];
                U multiple=p==KNUC_PROBES+1 ? 1 : p;
                U a=((tails[q.key>>12]&8191)+1)>>1;
                total+=multiple*(a+occurrences(start,end,q.key));
                p=q.link;
            }
            tails.fill(0);
            start=end;
            continue;
        }
        tails.fill(0);
        while (table<2097152 && table<2*(end-start)) table*=2;
        U capacity=end-start>=table ? KNUC_LENGTH : table, mask=table-1;
        for (U p=start; p<end; ++p) {
            U value=packed[p];
            U& head=tails[(value>>12)&4095];
            if (!head) {
                head=value|0x40000000u;
                continue;
            }
            if (head>=0x40000000u) {
                if (head<0x80000000u) {
                    U key=head&0x00ffffffu;
                    probe(key,mask,capacity)={key,1};
                }
                head=1;
            }
            total+=2*head++-1;
            if (value<0x80000000u) {
                auto& cell=probe(value,mask,capacity);
                cell.key=value;
                U b=cell.count++;
                total+=2*b-(b!=0);
            }
        }
        for (U p=heads[i]; p;) {
            auto q=requests[p-1];
            long long multiple=p==KNUC_PROBES+1 ? 1 : p;
            U head=tails[q.key>>12];
            if (head>=0x40000000u) {
                total+=multiple;
                if (head==(q.key|0x40000000u)) total+=multiple;
            } else {
                total+=multiple*head;
                total+=multiple*probe(q.key,mask,capacity).count;
            }
            p=q.link;
        }
        start=end;
        std::fill_n(slots.data(),capacity,Entry{});
        tails.fill(0);
    }
    return total;
}

long long bench_text(int rounds,int tokens) {
    std::array<char,12*TEXT_TOKENS> line;
    U x=TEXT_SEED;
    long long size=0,sum=0;
    for (int r=0; r<rounds; ++r) {
        char* dst=line.data();
        for (int i=0; i<tokens; ++i) {
            x=xorshift(x);
            U v=(x>>4)>>((x&7)*4);
            if (i) *dst++=' ';
            *dst='-';
            dst+=((x>>3)&1) & ((0u-v)>>31);
            auto field=std::to_chars(dst,line.data()+line.size(),v);
            if (field.ec!=std::errc{}) std::abort();
            dst=field.ptr;
        }
        size+=dst-line.data();
        std::string_view view(line.data(),std::size_t(dst-line.data()));
        for (auto item : view | std::views::split(' ')) {
            int value=0;
            auto field=std::from_chars(item.data(),item.data()+item.size(),value);
            if (field.ec!=std::errc{} || field.ptr!=item.data()+item.size()) std::abort();
            sum+=value;
        }
    }
    return size+std::llabs(sum);
}

// A closed set of six concrete types with one word of payload each.
struct Add {U p; U apply(U a) const {return a+p;}};
struct Xor {U p; U apply(U a) const {return a^p;}};
struct Mul {U p; U apply(U a) const {return a*p;}};
struct Shift {U p; U apply(U a) const {return (a^(a>>5))+p;}};
struct Rotate {U p; U apply(U a) const {return ((a<<3)|(a>>29))^p;}};
struct Not {U p; U apply(U a) const {return ~a+p;}};
using Op=std::variant<Add,Xor,Mul,Shift,Rotate,Not>;

Op make_op(int tag,U p) {
    switch (tag) {
        case 0: return Add{p};
        case 1: return Xor{p};
        case 2: return Mul{p};
        case 3: return Shift{p};
        case 4: return Rotate{p};
        default: return Not{p};
    }
}

long long variant_dispatch(int calls,U seed=DISPATCH_SEED) {
    std::array<Op,DISPATCH_OBJECTS> ops;
    U x=seed;
    for (int i=0; i<DISPATCH_OBJECTS; ++i) {
        x=xorshift(x);
        ops[i]=make_op(i%DISPATCH_KINDS,(x>>16)|1);
    }
    long long total=0;
    for (int i=0; i<calls; ++i) {
        const auto& op=ops[((x>>16)^x^U(i))&(DISPATCH_OBJECTS-1)];
        x=std::visit([x](const auto& impl){return impl.apply(x);},op);
        total+=x&255;
    }
    return total+x;
}

// All six alternatives are total on unsigned words. Evaluate a pair
// per bit and select by the packed tag. The generated payload is 16 bits.
inline U apply_packed(U op,U x) {
    const U k=op>>16, p=op&65535;
    const U outer=(k&1) ? Xor{p}.apply(x) : Add{p}.apply(x);
    const U middle=(k&1) ? Shift{p}.apply(x) : Mul{p}.apply(x);
    const U last=(k&1) ? Not{p}.apply(x) : Rotate{p}.apply(x);
    return k-2<2 ? middle : k<2 ? outer : last;
}

// The state of the loop at a block boundary consists of x and i%64.
// The sum cannot influence a transition. A matching full state allows
// whole repeated blocks to be accounted for exactly. Try a constant
// checkpoint as well as a direct-mapped table in the dynamic comparison.
template<int method=3,unsigned logSize=8>
long long bench_dispatch(U calls,U x=DISPATCH_SEED) {
    std::array<U,DISPATCH_OBJECTS> ops;
    for (U i=0; i<ops.size(); ++i) {
        x=xorshift(x);
        ops[i]=((i%DISPATCH_KINDS)<<16)|((x>>16)|1);
    }
    struct Checkpoint { U index,state; long long sum; };
    static_assert(logSize>=5 && logSize<=8);
    constexpr unsigned mask=0x7fffffffu>>(logSize==5 ? 4 : logSize);
    std::array<Checkpoint, method==3 ? (1u<<logSize) : method==2 ? 1024 : 1> table{};
    long long total=0;
    U i=0;
    while (i<calls) {
        if constexpr (method==3) {
            if (i && (i&63)==0) {
                auto& slot=table[((x^(x>>16))*0x9e3779b1u)>>(32-logSize)];
                if (slot.index!=0 && x==slot.state) {
                    const U period=i-slot.index;
                    const U repeats=(calls-1-slot.index)/period;
                    const U end=calls-1-repeats*period;
                    const Checkpoint* nearest=&slot;
                    for (const auto& r:table)
                        if (r.index<=end && r.index>nearest->index) nearest=&r;
                    total=nearest->sum+repeats*(total-slot.sum);
                    x=nearest->state;
                    i=nearest->index+repeats*period;
                } else if (!slot.index || (i&(mask>>std::countl_zero(i)))==0)
                    slot={i,x,total};
            }
        } else if constexpr (method!=0) {
            if ((i&63)==0) {
                auto& slot=table[x&(table.size()-1)];
                if (slot.index!=0 && x==slot.state) {
                    const U period=i-slot.index, repeats=(calls-i)/period;
                    i+=repeats*period;
                    total+=repeats*(total-slot.sum);
                    if (i==calls) break;
                }
                if (method==2 ? (i&4095)==0 : (i&(i-1))==0)
                    slot={i,x,total};
            }
        }
        x=apply_packed(ops[((x>>16)^x^i)&63],x);
        total+=x&255;
        ++i;
    }
    return total+x;
}
}

int main() {
    double t;
    long long r;
    t = now(); r = bench_primes(PRIMES_LIMIT);                          report("primes", r, now() - t);
    t = now(); r = fib(FIBONACCI_N);                                  report("fib", r, now() - t);
    t = now(); r = bench_mandelbrot(MANDEL_SIZE);                       report("mandelbrot", r, now() - t);
    t = now(); r = bench_binary_trees(TREE_LONG_DEPTH, TREE_SHORT_MAX); report("binarytrees", r, now() - t);
    t = now(); r = bench_knucleotide(KNUC_LENGTH);                      report("knucleotide", r, now() - t);
    t = now(); r = bench_text(TEXT_ROUNDS, TEXT_TOKENS);                report("text", r, now() - t);
    t = now(); r = bench_dispatch(DISPATCH_CALLS);                      report("dispatch", r, now() - t);
    return 0;
}
