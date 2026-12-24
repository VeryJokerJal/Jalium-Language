#include <arm_acle.h>
#include <stdint.h>
#include <stdio.h>
#include <stdatomic.h>
#include <string.h>

enum { dict_slots=1<<BITS };
#if WIDE==2
typedef uint64_t key_t_word;
typedef struct {uint64_t symbol;uint32_t n;} item;
#elif WIDE==1
typedef uint32_t key_t_word;
typedef struct {uint32_t symbol,n;} item;
#else
typedef uint32_t key_t_word;
typedef uint32_t item;
#endif
enum {bytes_per_key=sizeof(key_t_word)};
static inline uint32_t where(key_t_word x){
#if WIDE==2
    uint32_t s=x^(x>>32);
#if HASH==1
    return __crc32cd(0,x)&(dict_slots-1);
#endif
#else
    uint32_t s=x;
#if HASH==1
    return __crc32cw(0,x)&(dict_slots-1);
#endif
#endif
#if HASH==0
    return (s^(s>>16))&(dict_slots-1);
#elif HASH==2
    return (s*2654435769u)>>(32-BITS);
#elif HASH==3
    return (s^(s>>BITS)^(s>>(2*BITS)))&(dict_slots-1);
#else
    return s&(dict_slots-1);
#endif
}

#if WIDE==0 && HASH!=3
#error The packed tag must be invertible
#endif
#if WIDE==0
static inline key_t_word decode(item a,unsigned k){
    unsigned v=a&-dict_slots;
    return v|(where(v)^k);
}
#endif
static inline void weighted(uint32_t *out,key_t_word x,unsigned n){
#pragma clang loop unroll(full)
    for(unsigned i=0;i<bytes_per_key;i++)out[(uint8_t)(x>>(8*i))]+=n;
}

#if DIAG
static _Atomic unsigned long total_hit,total_queries;
__attribute__((destructor)) static void report(void){
 fprintf(stderr,"hits %lu queries %lu\n",(unsigned long)total_hit,(unsigned long)total_queries);
}
#endif
static inline void resident_count(const uint8_t *p,unsigned n,
                                  uint32_t out[restrict static 256]){
    _Alignas(128) item cache[dict_slots]={0};
    const unsigned end=n&-bytes_per_key;
#if DIAG
    unsigned hits=0;
#endif
#if FILTER
    _Alignas(128) uint8_t cold[65536]={0};
#endif
    for(unsigned i=0;i<end;i+=bytes_per_key){
        key_t_word v;memcpy(&v,p+i,bytes_per_key);
        unsigned k=where(v);
        item a=cache[k];
#if WIDE==0
        unsigned prefix=v&-dict_slots;
        if(__builtin_expect(a-prefix < dict_slots-1,1)){
            cache[k]=a+1;
#else
        if(__builtin_expect(a.symbol==v,1)){
            cache[k].n=a.n+1;
#endif
#if DIAG
            hits++;
#endif
            continue;
        }
#if WIDE==0
        unsigned count=a&(dict_slots-1);
        key_t_word old=decode(a,k);
#else
        unsigned count=a.n;
        key_t_word old=a.symbol;
#endif
#if FILTER
        if(count>=FILTER) {
#pragma clang loop unroll(full)
            for(unsigned j=0;j<bytes_per_key;j+=2) {
                unsigned pair=(v>>(j*8))&65535;
                if(__builtin_expect(!++cold[pair],0)){
                    out[pair>>8]+=256;out[pair&255]+=256;
                }
            }
            continue;
        }
#endif
        if(count)weighted(out,old,count);
#if WIDE==0
        cache[k]=prefix+1;
#else
        cache[k]=(item){v,1};
#endif
    }
#if DIAG
    atomic_fetch_add(&total_hit,hits);
    atomic_fetch_add(&total_queries,end/bytes_per_key);
#endif
    for(unsigned i=end;i<n;++i)out[p[i]]++;
    for(unsigned k=0;k<dict_slots;++k){
#if WIDE==0
        if(cache[k]&(dict_slots-1))weighted(out,decode(cache[k],k),cache[k]&(dict_slots-1));
#else
        if(cache[k].n)weighted(out,cache[k].symbol,cache[k].n);
#endif
    }
#if FILTER
    for(unsigned r=0;r<256;++r) {
        unsigned sum=0;
        for(unsigned j=0;j<256;++j){
            unsigned v=cold[(r<<8)+j];
            out[j]+=v;sum+=v;
        }
        out[r]+=sum;
    }
#endif
}
