// C11 control. No contraction, each command is driven by fresh pipe data.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <unistd.h>
#ifndef AHEAD
#define AHEAD 160
#endif
#if defined(TUNED) && defined(__aarch64__)
#include <arm_neon.h>
#endif
typedef uint32_t U;
static int receive(void *buf, size_t length) {
    for (size_t pos = 0; pos < length;) {
        ssize_t r = read(0, (char *)buf + pos, length - pos);
        if (!r && !pos) return 0;
        if (r <= 0) exit(65);
        pos += (size_t)r;
    }
    return 1;
}
static U word(const unsigned char *p) {
    U w;
    memcpy(&w,p,4);
    return w;
}
#ifdef FULL_INDEX
// Independent segmented sieve. Keep one rolling offset per progression.
// The first odd slot counts 2. Store a rank and a prime mask side by side.
static U directory[134217728],points[4194304],answers[4194304];
#ifdef TILED
enum { ROWS=17504, PERIOD_WORDS=390239, TINY=101, MEDIUM=384, SIEVE_END=3000 };
#else
enum { ROWS=16208, PERIOD_WORDS=359763, TINY=67, MEDIUM=512, SIEVE_END=7500 };
#endif
static U step[ROWS],next[ROWS],block[32768];
static unsigned char composite[65536];
#ifdef TUNED
// Use the same pre-sieve scope as the library. Each group is repeated
// for one additional segment, so a phase needs no wraparound loop.
static U tile[PERIOD_WORDS];
static void basis(U offset,U period,U factors) {
    U *dst=tile+offset;
    memset(dst,0,period*sizeof(U));
    for(;factors;factors>>=8) {
        U p=factors&255;
        for(U j=p>>1;j<period*32;j+=p)dst[j>>5]|=1u<<(j&31);
    }
    for(U j=period;j<period+32768;j++)dst[j]=dst[j-period];
}
#endif
static U lookup(U n) {
    if(n<2)return 0;
    U j=(n-1)>>1,k=(j>>5)*2;
    return (k?directory[k]:0)+__builtin_popcount(directory[k+1]&(UINT32_MAX>>(31-(j&31))));
}
// For one-shot batches the tuned build uses the output slots as
// temporary links, without allocating or touching a full directory.
#ifdef TUNED
#ifdef COMPACT_CHAINS
enum { LANES=32 };
#else
enum { LANES=16 };
#endif
static U heads[2048][LANES],prefixes[32768];
static void scatter(U part) {
    U *head=heads[part];
#ifdef COMPACT_CHAINS
    // Match the public batch implementation. The links are all
    // one-based indices from the current batch or zero.
    for(U n=LANES,live;n;n=live) {
        live=0;
        for(U lane=0;lane<n;lane++) {
            U link=head[lane];
            if(!link)continue;
            U i=link-1,next=answers[i];
            if(next) {
                __builtin_prefetch(answers+(next-1),1,3);
                __builtin_prefetch(points+(next-1),0,3);
                head[live++]=next;
            }
            U x=points[i],k=(x>>6)&32767;
            U mask=~(~(x&1u)<<((x>>1)&31));
            answers[i]=x<2?0:prefixes[k]+__builtin_popcount(~block[k]&mask);
        }
    }
#else
    for(U lane=0,idle=0;idle<LANES;lane=(lane+1)&(LANES-1)) {
        if(!head[lane]) { idle++; continue; }
        U i=head[lane]-1,x=points[i],k=(x>>6)&32767;
        head[lane]=answers[i];
        U mask=~(~(x&1u)<<((x>>1)&31));
        answers[i]=x<2?0:prefixes[k]+__builtin_popcount(~block[k]&mask);
        idle=0;
    }
#endif
}
#endif
static U build(U batch) {
    U count=0,total=0;
#ifdef TUNED
    if(batch) {
        memset(heads,0,sizeof(heads));
        for(U i=0;i<batch;i++) {
            U *h=&heads[points[i]>>21][i&(LANES-1)];
            answers[i]=*h; *h=i+1;
        }
    }
#else
    (void)batch;
#endif
#ifdef TILED
    // Match the wider presieve and the three sets of rolling rows.
    basis(0,13039,0x00113b0d);
    basis(45807,12341,0x00292b07);
    basis(90916,12261,0x00433d03);
    basis(135945,12673,0x00171d13);
    basis(181386,6557,0x0000534f);
    basis(220711,6497,0x00004959);
    basis(259976,12455,0x002f3505);
    basis(305199,12617,0x000b251f);
    basis(350584,6887,0x00006147);
#elif defined(TUNED)
    basis(0,26657,0x0013173d);
    basis(59425,22243,0x000d1d3b);
    basis(114436,27931,0x00111f35);
    basis(175135,57387,0x030b252f);
    basis(265290,61705,0x0507292b);
#endif
    for(U p=3;p<65536;p+=2)if(!composite[p]) {
        if(p<256)for(U j=p*p;j<65536;j+=2*p)composite[j]=1;
#ifdef TUNED
        if(p<TINY)continue;
        if(p<MEDIUM) {
            const U units[4]={0x64b4cb61,0x916d129a,0xa65a4cb2,0x10d};
            U start=p/210*210+1;
            for(U k=0;k<4;k++)for(U mask=units[k];mask;mask&=mask-1) {
                U t=start+2*(k*32+__builtin_ctz(mask));
                next[count]=(t==1?211:t)*p/2;
                step[count++]=105*p;
            }
            continue;
        }
        if(p<SIEVE_END) {
            U start=p/30*30+1;
            for(U mask=0x4b69;mask;mask&=mask-1) {
                U t=start+2*__builtin_ctz(mask);
                next[count]=t*p/2;step[count++]=15*p;
            }
            continue;
        }
#endif
#ifdef TILED
        next[count]=p*p/2; step[count++]=3*p;
        next[count]=p*p/2+(p%3==1?2*p:p); step[count++]=3*p;
#else
        next[count]=p*p/2;step[count++]=p;
#endif
    }
    for(U base=0;base<67108864;base+=32768) {
#ifdef TILED
        const U *a=tile+base%13039;
        const U *b=tile+45807+(base%12341);
        const U *c=tile+90916+(base%12261);
        const U *d=tile+135945+(base%12673);
        const U *e=tile+181386+(base%6557);
        const U *f=tile+220711+(base%6497);
        const U *g=tile+259976+(base%12455);
        const U *h=tile+305199+(base%12617);
        const U *k=tile+350584+(base%6887);
        for(U j=0;j<32768;j++)
            block[j]=a[j]|b[j]|c[j]|d[j]|e[j]|f[j]|g[j]|h[j]|k[j];
        if(!base)for(U p=3;p<TINY;p+=2)
            if(!composite[p])block[p>>6]&=~(1u<<((p>>1)&31));
#elif defined(TUNED)
        const U *a=tile+base%26657,*b=tile+59425+base%22243;
        const U *c=tile+114436+base%27931,*d=tile+175135+base%57387;
        const U *e=tile+265290+base%61705;
        for(U j=0;j<32768;j++)block[j]=a[j]|b[j]|c[j]|d[j]|e[j];
        if(!base)for(U p=3;p<TINY;p+=2)
            if(!composite[p])block[0]&=~(1u<<(p>>1));
#else
        memset(block,0,sizeof(block));
#endif
        for(U i=0;i<count;i++) {
            U j=next[i],s=step[i];
#ifdef TUNED
            // Only full groups. The largest starting offset is less
            // than 2^31 and the largest stride is below 196608.
            for(;j+7*s<1048576;j+=8*s) {
                for(U k=0;k<8;k++) {
                    U at=j+k*s;
                    block[at/32]|=1u<<(at&31);
                }
            }
#endif
            for(;j<1048576;j+=s)block[j/32]|=1u<<(j&31);
            next[i]=j-1048576;
        }
#ifdef TUNED
        if(batch) {
            for(U i=0;i<32768;i++) {
                prefixes[i]=total;
                total+=__builtin_popcount(~block[i]);
            }
            scatter(base>>15);
            continue;
        }
#endif
        for(U i=0;i<32768;i++) {
            U k=2*(base+i);
            directory[k]=total;directory[k+1]=~block[i];
            total+=__builtin_popcount(~block[i]);
        }
    }
#ifdef TUNED
    if(batch)return batch;
#endif
    directory[0]=UINT32_MAX;
    return lookup(UINT32_MAX);
}
static U query(U op,U seed,U n) {
    if(op==1)return build(0);
    if(op==9) {
#ifdef TUNED
        return build(n);
#else
        build(0);
        for(U i=0;i<n;i++)answers[i]=lookup(points[i]);
        return n;
#endif
    }
    if(op==2) {
        for(U i=0;i<n;i++) {
            U x=(i+seed)*0x9e3779b9u,y=(x^(x>>16))*0x85ebca6bu;
            points[i]=y^(y>>13);
        }
        return points[n-1];
    }
    if(op==3 || op==4 || op==8) {
        U sum=seed;
        int hint=op==8;
#if defined(TILED)
        // Also prefetch the scalar reduction to compare with compiler
        // generated lookahead on the same source-level access pattern.
        hint=1;
#elif defined(TUNED)
        hint|=op==3;
#endif
#if defined(TUNED) && defined(__clang__) && defined(UNROLL)
#pragma clang loop unroll_count(UNROLL)
#endif
        for(U i=0;i<n;i++) {
            if(hint && i+AHEAD<n)__builtin_prefetch(directory+((points[i+AHEAD]-1)>>6)*2,0,1);
            U value=lookup(points[i]);
            if(op!=3)sum+=value;
            else answers[i]=value;
        }
        return op==3?n:sum;
    }
    if(op==7)return lookup(seed);
    U *p=op==5?answers:directory,end=op==5?n:134217728;
    for(U i=0;i<end;i++)seed=seed*31+p[i];
    return seed;
}
int main(void) {
    unsigned char request[9];
    if(write(1,"\1",1)!=1)return 73;
    while(receive(request,9)) {
        U op=request[0],n=word(request+5);
        if(op<1||op>9||!n||n>4194304)exit(65);
        printf("%u\n",query(op,word(request+1),n));fflush(stdout);
    }
}
#elif defined(PRIME)
// Independent odd sieve with a two-stage partial-sieve directory in the tuned build.
static U composite[262144], base[262144], primes[6543], wheel[15016], built;
#ifdef TUNED
static uint16_t small[131072];
static U tile[1155], leaf[48][8192], ranks[48][8192], seen;
#ifdef PRIME_DIRECTORY
// Exact same 31,752 bytes as Std.Primes. The driver emits only the
// byte initializer, so no generated source is needed in the repository.
static const unsigned char rank_table[] = {
#include "prime-directory.inc"
};
_Static_assert(sizeof(rank_table)==28692,"invalid prime directory");
static void wheel_tile(void) {
    U a=0x92492492u,b=0x08421084u,c=0x81020408u,d=0x08010020u;
    for(U i=0;i<1155;++i) {
        tile[i]=a|b|c|d;
        a=(a>>2)|(a<<1); b=(b>>2)|(b<<3);
        c=(c>>4)|(c<<3); d=(d>>10)|(d<<1);
    }
}
#endif
static inline void strike(U *words,U first,U end,U step) {
    for(U j=first;j<end;j+=step)words[j/32]|=1u<<(j&31);
}
static inline void stripes(U *words,U first,U end,U p,int clear) {
    for(U mask=0x4b69;mask;mask&=mask-1) {
        U start=first+p*__builtin_ctz(mask);
        if(clear)for(U j=start;j<end;j+=p*15)words[j/32]&=~(1u<<(j&31));
        else strike(words,start,end,p*15);
    }
}
enum { COLD_WORDS=512, COLD_ROWS=16 };
static U cold;
static void prepare_leaf(U width,U rows) {
    if(width==8192 && built>=262143) {
        U rank=small[32767];
        for(U k=32768;k<131072;k++) {
            rank+=1-((composite[k>>5]>>(k&31))&1);
            small[k]=(uint16_t)rank;
        }
    }
    for(U j=0;j<width;j++)leaf[0][j]=~tile[j%1155];
    for(U i=0;i<rows;i++) {
        if(i)memcpy(leaf[i],leaf[i-1],width*sizeof(U));
        U p=primes[i+5];
        stripes(leaf[i],p/2,width*32,p,1);
        U sum=0;
        for(U j=0;j<width;j++) {
            ranks[i][j]=sum;
            sum+=__builtin_popcount(leaf[i][j]);
        }
    }
}
#endif
static U rank_of(U n) {
    if (n<2) return 0;
    U k=(n-1)/2;
#ifdef TUNED
    if(n<=65536 || (n<=262144 && small[32768]))return small[k];
#endif
    return base[k/32]+__builtin_popcount(~composite[k/32] & (UINT32_MAX>>(31-(k&31))));
}
static void prepare(U limit) {
    if (built>=limit) return;
    U blocks=(limit+1)/64;
#ifdef TUNED
#ifdef PRIME_DIRECTORY
    wheel_tile();
#else
    memset(tile,0,sizeof(tile));
    for(U p=3;p<=11;p+=2)if(p!=9)
        for(U j=p/2;j<1155*32;j+=p)tile[j/32]|=1u<<(j&31);
#endif
    for(U i=0;i<blocks;i+=1155)
        memcpy(composite+i,tile,(blocks-i<1155?blocks-i:1155)*sizeof(U));
    composite[0]=(composite[0]&~46u)|1;
    small[0]=1;
#else
    memset(composite,0,blocks*sizeof(U)); composite[0]=1;
#endif
    primes[0]=2;
    U count=1;
    U end=blocks<1024?blocks*32:32768;
#ifdef PRIME_DIRECTORY
    if(limit>=65535)end=((U)sqrt(limit)+1)/2;
#endif
    for (U i=1;i<end;++i) {
        if (!(composite[i/32] & (1u<<(i&31)))) {
            U p=2*i+1;
            primes[count++]=p;
#ifdef TUNED
            if(p>11 && p*p<=limit) {
                U end=limit/2+1;
                // Choose the 2310, 210 or 30 period by strike length.
                // Masks include multiplier 1. Restore p when necessary.
                if(blocks>=8192 && p<(blocks>=65536?97:31)) {
                    for(U k=0;k<37;k++)for(U mask=k<36?~tile[k]:4;mask;mask&=mask-1)
                        strike(composite,p/2+p*(k*32+__builtin_ctz(mask)),end,p*1155);
                    composite[i>>5]&=~(1u<<(i&31));
                } else if(p<2048) {
                    static const U masks[]={0x64b4cb61u,0x916d129au,0xa65a4cb2u,0x10du};
                    U start=(p/210*210+1)*p/2;
                    for(U k=0;k<4;k++)for(U mask=masks[k];mask;mask&=mask-1)
                        strike(composite,start+p*(k*32+__builtin_ctz(mask)),end,p*105);
                    if(p<210)composite[i>>5]&=~(1u<<(i&31));
                } else stripes(composite,(p/30*30+1)*p/2,end,p,0);
            }
#else
            for(U j=p*p/2;j<=limit/2;j+=p)composite[j/32]|=1u<<(j&31);
#endif
        }
#ifdef TUNED
        small[i]=(uint16_t)count;
#endif
    }
#ifdef PRIME_DIRECTORY
    if(limit>=65535)for(U i=end;i<32768;i++) {
        primes[count]=2*i+1; // the final overstore goes in a spare slot
        count+=1-((composite[i/32]>>(i&31))&1);
        small[i]=(uint16_t)count;
    }
#endif
    U total=1;
    for (U i=0;i<blocks;++i) {
        base[i]=total;
        total+=__builtin_popcount(~composite[i]);
    }
    if (!built) for (U i=1;i<=15015;++i) {
        U x=2*i-1;
        wheel[i]=wheel[i-1]+(x%3&&x%5&&x%7&&x%11&&x%13);
    }
    built=limit;
}
static U phi(U n,U a) {
    U total=n/30030*5760+wheel[(n%30030+1)/2];
    for (U i=6;i<a;++i) {
        U p=primes[i],q=n/p;
        if (q==0) break;
#ifdef TUNED
        if(cold) {
            if(q<p*p && q<=65536 && a-i>=3) {
                total+=(a-i)*(a+i-3)/2;
                for(;i<a;i++)total-=small[(n/primes[i]-1)/2];
                break;
            }
            if(q<=64*COLD_WORDS && i<6+COLD_ROWS) {
                U j=(q-1)/2;
                total-=ranks[i-6][j/32]+__builtin_popcount(leaf[i-6][j/32]&(UINT32_MAX>>(31-(j&31))));
                continue;
            }
        } else if(q<=524288&&leaf[0][0]&&(a<=54||n<=UINT32_MAX/primes[a])) {
            for(;i<a&&i<54;i++){
                U j=(n/primes[i]-1)/2;
                total-=ranks[i-6][j/32]+__builtin_popcount(leaf[i-6][j/32]&(UINT32_MAX>>(31-(j&31))));
            }
            for(;i<a;i++)total-=small[(n/primes[i]-1)/2]+1-i;
            break;
        }
#endif
        total-= q<p?1 : q<p*p && q<=built?rank_of(q)+1-i:phi(q,i);
    }
    return total;
}
static U count_exact(U n) {
    if(n<2) return 0;
    if(n<=built)return rank_of(n);
    U r=(U)sqrt(n),f=(U)sqrt(r),need=n/(f+1);
#ifdef PRIME_DIRECTORY
    const U limit=4194303;
#else
    const U limit=2654207;
#endif
    prepare(need<=65535?65535:need<=262143?262143:need<=1048575?1048575:limit);
    if(n<=built)return rank_of(n);
#ifdef TUNED
    // The first large query has a 32 KiB working set for bits
    // and 32 KiB for ranks. Retire it before the full expansion.
    cold=0;
    if(n>=16777216&&!leaf[0][0]) {
        if(seen)prepare_leaf(8192,48);
        else if(n>=134217728) {
            prepare_leaf(COLD_WORDS,COLD_ROWS);
            cold=1;
        }
        seen=1;
    }
    U pivot=r<(1u<<12)?r>>5:r>>6;
    if(!cold&&leaf[0][0]&&pivot>f)f=pivot;
#endif
    U a=rank_of(n/built>f?n/built:f),b=rank_of(r);
    if (a<6)a=6;
    U total=phi(n,a)+a-1;
#ifdef TUNED
    if(cold)leaf[0][0]=0;
    U cut=small[32768]?n/262145:n/65537,split=cut<primes[a]?a:rank_of(cut);
    total+=(b-a)*(b+a-1)/2;
    for(U i=a;i<split;++i)total-=rank_of(n/primes[i]);
    for(U i=split;i<b;++i)total-=small[(n/primes[i]-1)/2];
    for(U i=a;i<b;++i) {
        U top=n/primes[i];
        if(primes[i]*primes[i]>top)break;
#ifdef PRIME_DIRECTORY
        U stop=small[((U)sqrt(top)-1)/2];
        total+=(stop-i)*(stop+i-1)/2;
        for(U j=i;j<stop;++j)total-=small[(top/primes[j]-1)/2];
#else
        for(U j=i;primes[j]*primes[j]<=top;++j)
            total-=small[(top/primes[j]-1)/2]-j;
#endif
    }
#else
    for(U i=a;i<b;++i) {
        U top=n/primes[i];
        total-=rank_of(top)-i;
        for(U j=i;primes[j]*primes[j]<=top;++j) total-=rank_of(top/primes[j])-j;
    }
#endif
    return total;
}
#ifdef TUNED
static U segment[8192],prefix[8192],last,prior,visits;
typedef struct { U rank,bits; } PageWord;
static U tags[32],batch_tags[128];
static PageWord cached_page[65536],batch_page[262144];
#ifdef PRIME_DIRECTORY
static void seed_segment(void) {
    if(primes[6541])return;
    wheel_tile();
    primes[0]=2;
    primes[1]=3;
    for(U i=0,p=3;i<1308;i++) {
        const unsigned char *s=rank_table+23460+4*i;
        U word=(s[0]-35u)*778688+(s[1]-35u)*8464+(s[2]-35u)*92+s[3]-35u;
        U k=5*i+2;
        primes[k]=p+=2*(word&31);
        primes[k+1]=p+=(word>>4)&62;
        primes[k+2]=p+=(word>>9)&62;
        primes[k+3]=p+=(word>>14)&126;
        primes[k+4]=p+=(word>>20)&62;
    }
}
#endif
static void mark(U first,U high) {
#ifdef PRIME_DIRECTORY
    seed_segment();
#else
    prepare(65535);
#endif
    U slots=(high-first)/2+1,blocks=(slots+31)/32;
    U phase=(first/2%1155)*758%1155;
#ifdef PRIME_DIRECTORY
    U left=blocks<1155-phase?blocks:1155-phase;
    memcpy(segment,tile+phase,left*sizeof(U));
    for(U i=left;i<blocks;i+=1155)
        memcpy(segment+i,tile,(blocks-i<1155?blocks-i:1155)*sizeof(U));
#else
    for(U i=0;i<blocks;i++)segment[i]=tile[(phase+i)%1155];
#endif
    if(first<=11)for(U i=1;i<5;i++)if(primes[i]>=first)
        segment[0]&=~(1u<<((primes[i]-first)/2));
    for(U i=5;i<6542;i++) {
        U p=primes[i],square=p*p;
        if(square>high)break;
#ifdef PRIME_DIRECTORY
        U odd=first>=65536 || first>square?((first-1)/p+1)|1u:p;
        U start=(odd*p-first)/2;
        if(p<512) {
            U r=odd%3;
            strike(segment,start+(r?0:p),slots,p*3);
            strike(segment,start+(r==2?p:2*p),slots,p*3);
        } else if(p*4>=slots && first>=65536) {
            // Extra hits beyond the masked suffix stay below 8192 words.
            segment[start/32]|=1u<<(start&31);
            if(p<slots)segment[(start+p)/32]|=1u<<((start+p)&31);
            if(2*p<slots)segment[(start+2*p)/32]|=1u<<((start+2*p)&31);
            if(3*p<slots)segment[(start+3*p)/32]|=1u<<((start+3*p)&31);
        } else strike(segment,start,slots,p);
#else
        U delta=first<=square?square-first:(p-first%p)%p;
        if(delta&1)delta+=p;
        U start=delta/2;
        if(start>=slots)continue;
        if(p<1024) {
            U residue=(first+delta)%3;
            strike(segment,start+(residue?0:p),slots,p*3);
            strike(segment,start+(!residue||residue==p%3?2*p:p),slots,p*3);
        } else strike(segment,start,slots,p);
#endif
    }
}
static void sieve(U first,U high) {
    mark(first,high);
    U total=0,blocks=((high-first)/2+32)/32;
    for(U j=0;j<blocks;j++) {
        prefix[j]=total;
        total+=__builtin_popcount(~segment[j]);
    }
}
static U partial(U first,U n) {
    if(n<first)return 0;
    U j=(n-first)/2;
    return prefix[j/32]+__builtin_popcount(~segment[j/32] & (UINT32_MAX>>(31-(j&31))));
}
static void save_records(PageWord *records,U *keys,U mask,U page,U start,U before) {
    U slot=page&mask;
    for(U i=0;i<2048;i++) {
        records[slot*2048+i].bits=~segment[start+i];
        records[slot*2048+i].rank=before+prefix[start+i];
    }
    keys[slot]=page;
}
static U cached(const PageWord *records,U n,U field) {
    U j=n>>6&field;
    U mask=~(~(n&1u)<<((n>>1)&31));
    return records[j].rank+__builtin_popcount(records[j].bits&mask);
}
// Group the same wrapping multiply-add recurrence into 16 independent
// lanes and combine their coefficients at the end of each request.
static U fold31(const U *out,U count) {
    U i=0,h=0;
#if defined(__aarch64__)
    if(count>=16) {
        const U k=31,k2=k*k,k4=k2*k2,k8=k4*k4,k16=k8*k8;
        uint32x4_t a=vdupq_n_u32(0),b=a,c=a,d=a;
        for(;i+16<=count;i+=16) {
            a=vmlaq_n_u32(vld1q_u32(out+i),a,k16);
            b=vmlaq_n_u32(vld1q_u32(out+i+4),b,k16);
            c=vmlaq_n_u32(vld1q_u32(out+i+8),c,k16);
            d=vmlaq_n_u32(vld1q_u32(out+i+12),d,k16);
        }
        b=vmlaq_n_u32(b,a,k4);
        d=vmlaq_n_u32(d,c,k4);
        d=vmlaq_n_u32(d,b,k8);
        h=vaddvq_u32(vmulq_u32(d,(uint32x4_t){k2*k,k2,k,1}));
    }
#endif
    for(;i<count;i++) h=h*31+out[i];
    return h;
}
#ifdef PRIME_DIRECTORY
static inline U digits(const unsigned char *s) {
    return (s[0]-35u)*778688+(s[1]-35u)*8464+(s[2]-35u)*92+s[3]-35u;
}
static U landmark(U n) {
    const unsigned char *s=rank_table+((n>>24)-1)*92;
    U k=(n>>18)&63,header=digits(s+4)%778688;
    U rank=(s[0]-35u)*71639296+digits(s+1);
    rank+=k*(header>>5)-k*(k-1)/2*((header&31)-16);
    for(U i=0;i<k/3;i++) {
        U triple=digits(s+8+4*i);
        rank+=triple/172225+triple/415%415+triple%415;
    }
    if(k%3) {
        U triple=digits(s+8+4*(k/3));
        rank+=triple/172225;
        if(k%3==2)rank+=triple/415%415;
    }
    return rank;
}
static U anchor(U n) {
    U rank=landmark(n),pivot=(n&0xfffc0000u)|131072u;
    U first=n<pivot?(n+1)|1u:pivot|1u,high=n<pivot?pivot:n;
    if(first>high)return rank;
    mark(first,high);
    U j=(high-first)/2,last=j/32,part=0;
    for(U i=0;i<last;i++)part+=__builtin_popcount(~segment[i]);
    part+=__builtin_popcount(~segment[last]&(UINT32_MAX>>(31-(j&31))));
    return n<pivot?rank-part:rank+part;
}
#endif
static U pi(U n) {
    if(n<(1u<<22)||n<=built)return count_exact(n);
    U page=n>>17;
    if(tags[page&31]==page)return cached(cached_page,n,65535);
#ifdef PRIME_DIRECTORY
    if(n>=(1u<<24)) {
        U left=(page-1)&31,right=(page+1)&31;
        if(tags[left]==page-1||tags[right]==page+1) {
            U first=(page<<17)|1, high=n|131071u;
            sieve(first,high);
            U end=(left+1)*2048-1;
            U before=tags[left]==page-1?
                cached_page[end].rank+__builtin_popcount(cached_page[end].bits):
                cached_page[right*2048].rank-partial(first,high);
            save_records(cached_page,tags,31,page,0,before);
            return before+partial(first,n);
        }
    }
#endif
    if(n==last)return prior;
    int same=(n^last)<=131071;
    if(same && (n>=(1u<<24)||visits>=15)) {
        U first=(n&~131071u)|1;
        sieve(first,n|131071u);
        U before=prior-partial(first,last);
        save_records(cached_page,tags,31,page,0,before);
        return before+partial(first,n);
    }
    visits=same?visits+1:1;
#ifdef PRIME_DIRECTORY
    static U visits_high;
    U early=visits_high<96;
    if(early && n>=(1u<<24))visits_high++;
    prior=n>=(1u<<24) && (early || (n&262143u)-106496u<49152u) ? anchor(n):count_exact(n);
#else
    prior=count_exact(n);
#endif
    last=n;
    return prior;
}
// Keep the public array boundary. The batch implementation must accept
// unsorted inputs and store every result before the caller consumes it.
__attribute__((noinline)) static void batch(U *restrict out,const U *restrict points,U count) {
    U lo=points[0],n=lo;
    for(U i=1;i<count;i++) {
        if(points[i]<lo)lo=points[i];
        if(points[i]>n)n=points[i];
    }
    if(lo>=(1u<<22)) {
        U begin=lo>>17,end=n>>17;
        if(end-begin<128 && count>=4*(end-begin+1)) {
            // Match Jalium's two direct-mapped page sets and four-page
            // fills. C can retain dedicated storage for the wider set.
            // Min/max makes the output loop independent of tags.
            U wide=end-begin>=32;
            PageWord *records=wide?batch_page:cached_page;
            U *keys=wide?batch_tags:tags;
            U mask=wide?127:31,page=begin;
            while(page<=end) {
                if(keys[page&mask]==page) { page++; continue; }
                U stop=page;
                while(stop<end && stop<page+3 && keys[(stop+1)&mask]!=stop+1)stop++;
                U first=(page<<17)|1u,high=(stop<<17)|131071u,before;
#ifdef PRIME_DIRECTORY
                if(page>=128) {
                    U center=(page|1u)<<17;
                    sieve(first,high);
                    before=landmark(center)-partial(first,center);
                } else
#endif
                {
                    before=count_exact(first-1);
                    sieve(first,high);
                }
                for(U p=page;p<=stop;p++)save_records(records,keys,mask,p,(p-page)<<11,before);
                page=stop+1;
            }
            U field=wide?262143:65535;
            for(U i=0;i<count;i++)out[i]=cached(records,points[i],field);
            return;
        }
    }
    if(lo<3||n-lo>=524288) {
        for(U i=0;i<count;i++)out[i]=pi(points[i]);
        return;
    }
    U before=pi(lo-1),first=lo|1;
    sieve(first,n);
    for(U i=0;i<count;i++)out[i]=before+partial(first,points[i]);
}
#else
#define pi count_exact
#endif
int main(void) {
    unsigned char request[8];
    if(write(1,"\1",1)!=1)return 73;
    while(receive(request,8)) {
        U n=word(request),mode=word(request+4),count=mode&65535,s=0;
        U repeats=1+((mode>>16)&16383);
        U jump=mode&0x40000000?0x9e3779b9u:4591u;
        if(count>1024||(!count&&mode))exit(65);
        if(!count) {
            if(n>16777215)exit(75);
            prepare(n|63);s=built;
        }
        else for(U r=0;r<repeats;r++) {
            U top=n-((r*4051u)&65535),h=0;
#ifdef TUNED
            if(mode&0x80000000) {
                static U points[1024],out[1024];
                for(U i=0;i<count;i++)points[i]=top-i*4591u;
                batch(out,points,count);
                h=fold31(out,count);
            } else
#endif
            for(U i=0;i<count;++i)h=h*31+pi(top-i*jump);
            s=s*31+h;
        }
        printf("%u\n",s); fflush(stdout);
    }
}
#else
static unsigned char data[SIZE] __attribute__((aligned(16384)));
static U keys[4194304],target[4194304],chain[16777216];
static double x[2097152],y[2097152];
static U permute(U i) {
    U a=i*0x9e3779b9u&16777215,b=(a^(a>>13))*0x85ebca6bu&16777215;
    return b^(b>>11);
}
static U low(double x) {
    uint64_t w;
    memcpy(&w,&x,8);
    return (U)w;
}
static U high(double x) {
    uint64_t w;
    memcpy(&w,&x,8);
    return w>>32;
}
#if defined(TUNED) && defined(__aarch64__) && defined(__ARM_FEATURE_DOTPROD)
// Give C the same two independent cursors as the Darwin backend.
// The high cursor starts just beyond the last complete low group.
static inline U split_sum(U seed,U n,int count) {
    U blocks=n/128;
    uint32x4_t sum[2][4];
    for(U k=0;k<2;k++)for(U j=0;j<4;j++)sum[k][j]=vdupq_n_u32(0);
    for(U i=0;i<blocks;i++) {
        for(U k=0;k<2;k++) {
            uint8x16x4_t b=vld1q_u8_x4(data+64*(i+blocks*k));
            for(U j=0;j<4;j++) {
                uint8x16_t v=count?vcntq_u8(b.val[j]):b.val[j];
                sum[k][j]=vdotq_u32(sum[k][j],v,vdupq_n_u8(1));
            }
        }
    }
    for(U k=0;k<2;k++)for(U j=0;j<4;j++)seed+=vaddvq_u32(sum[k][j]);
    for(U i=128*blocks;i<n;i++)seed+=count?(U)__builtin_popcount(data[i]):data[i];
    return seed;
}
#endif
static U bitcount(U seed,U n,int pair) {
    U i=0;
#if defined(TUNED) && defined(__aarch64__)
#ifdef __ARM_FEATURE_DOTPROD
    if(!pair)return split_sum(seed,n,1);
#endif
    uint32x4_t s0=vdupq_n_u32(0),s1=s0,s2=s0,s3=s0;
    const uint8_t *a=pair?(const uint8_t *)keys:data,*b=(const uint8_t *)chain;
    U length=pair?4*n:n;
    for(;length-i>=64;i+=64) {
        uint8x16x4_t k=vld1q_u8_x4(a+i);
        if(pair) {
            uint8x16x4_t t=vld1q_u8_x4(b+i);
            for(unsigned j=0;j<4;j++) k.val[j]=veorq_u8(k.val[j],t.val[j]);
        }
#ifdef __ARM_FEATURE_DOTPROD
#define ACC(s,j) s=vdotq_u32(s,vcntq_u8(k.val[j]),vdupq_n_u8(1))
#else
#define ACC(s,j) s=vpadalq_u16(s,vpaddlq_u8(vcntq_u8(k.val[j])))
#endif
        ACC(s0,0); ACC(s1,1); ACC(s2,2); ACC(s3,3);
#undef ACC
    }
    seed+=vaddvq_u32(vaddq_u32(vaddq_u32(s0,s1),vaddq_u32(s2,s3)));
    if(pair) i/=4;
#endif
    if(pair) for(;i<n;i++)seed+=__builtin_popcount(keys[i]^chain[i]);
    else for(;i<n;i++)seed+=__builtin_popcount(data[i]);
    return seed;
}
static U byte_sum(U seed,U n) {
#if defined(TUNED) && defined(__aarch64__) && defined(__ARM_FEATURE_DOTPROD)
    return split_sum(seed,n,0);
#else
    U i=0;
#if defined(TUNED) && defined(__aarch64__)
    uint32x4_t s0=vdupq_n_u32(0),s1=s0,s2=s0,s3=s0;
    for(;n-i>=64;i+=64) {
        uint8x16x4_t b=vld1q_u8_x4(data+i);
#define ADD(s,j) s=vpadalq_u16(s,vpaddlq_u8(b.val[j]))
        ADD(s0,0); ADD(s1,1); ADD(s2,2); ADD(s3,3);
#undef ADD
    }
    seed+=vaddvq_u32(vaddq_u32(vaddq_u32(s0,s1),vaddq_u32(s2,s3)));
#endif
    for(;i<n;i++)seed+=data[i];
    return seed;
#endif
}
static U zero_count(U seed,U n,int trailing) {
    U i=0;
#if defined(TUNED) && defined(__aarch64__)
    uint32x4_t lanes[4]={0};
    for(;n-i>=16;i+=16) {
        for(unsigned j=0;j<4;j++) {
            uint32x4_t k=vld1q_u32(keys+i+4*j);
            if(trailing) {
                k=vandq_u32(k,vld1q_u32(chain+i+4*j));
                k=vreinterpretq_u32_u8(vrev32q_u8(vrbitq_u8(vreinterpretq_u8_u32(k))));
            }
            lanes[j]=vaddq_u32(lanes[j],vclzq_u32(k));
        }
    }
    for(unsigned j=0;j<4;j++)seed+=vaddvq_u32(lanes[j]);
#endif
    for(;i<n;++i) {
        U value=trailing?keys[i]&chain[i]:keys[i];
        seed+=value?(U)(trailing?__builtin_ctz(value):__builtin_clz(value)):32u;
    }
    return seed;
}
// The tuned control exploits the known LIFO lifetime. Keep the same
// payload ceiling, handle count and zeroing as the owning Jalium pool.
// No arbitrary release order, hole tracking or failure injection here.
#ifdef TUNED
enum { WORD_LIMIT=256838, HANDLE_LIMIT=1024, LOG_WORDS=64 };
static struct {
    U top,live,serial,slots,cleared;
    struct { U refs,start,generation,length; } handle[HANDLE_LIMIT];
    U words[WORD_LIMIT];
} pool;
_Static_assert(sizeof(pool)<=1024*1024,"pool exceeds the 1 MiB budget");
#endif
enum init_mode { EAGER, LOGGED, OVERWRITE };
static inline U *claim_words(U count,enum init_mode mode) {
#ifdef TUNED
    U id=pool.live, top=pool.top;
    if(id>=HANDLE_LIMIT || pool.serial==UINT32_MAX ||
       top>WORD_LIMIT || count>WORD_LIMIT-top)exit(77);
    U old=pool.cleared;
    pool.live=id+1;
    pool.top=top+count;
    pool.handle[id].refs=1;
    pool.handle[id].start=top;
    pool.handle[id].generation=++pool.serial;
    pool.handle[id].length=count;
    U *p=pool.words+top;
    // The same sparse reset as Std.Memory. Reserve the last 64 words only
    // while there is one eligible owner. Track the high water mark across
    // shrinks and re-expansions. A full log forces a full clear.
    int track=mode==LOGGED && !id && !top && count>=1024 && count<=WORD_LIMIT-LOG_WORDS;
    if(track && pool.slots) {
        for(U i=pool.slots;i<LOG_WORDS;++i)p[pool.words[WORD_LIMIT-LOG_WORDS+i]]=0;
        if(count>old) {
            memset(p+old,0,(count-old)*sizeof(*p));
            pool.cleared=count;
        }
    } else if(mode!=OVERWRITE) {
        memset(p,0,count*sizeof(*p));
        if(track)pool.cleared=count;
    }
    pool.slots=track?LOG_WORDS:0;
#else
    U *p=mode==OVERWRITE?malloc(count*sizeof(*p)):calloc(count,sizeof(*p));
    if(!p)exit(77);
#endif
    return p;
}
static inline U *take_words(U count) { return claim_words(count,EAGER); }
static inline void drop_words(U *p) {
#ifdef TUNED
    U id=pool.live-1;
    if(id>=HANDLE_LIMIT || pool.handle[id].start!=(U)(p-pool.words) ||
       pool.handle[id].refs!=1)exit(78);
    pool.handle[id].refs=0;
    pool.top=pool.handle[id].start;
    pool.live=id;
#else
    free(p);
#endif
}
// Prevent the allocator and zero-initialization from being elided.
__attribute__((noinline)) static U one(U v,U count) {
    U *p=take_words(count);
    p[0]=v;
    __asm__ volatile("" : : "r"(p) : "memory");
    U result=p[0]+p[count-1];
    drop_words(p);
    return result;
}
__attribute__((noinline)) static U hold(U value,U depth) {
    U count=8+(value&31);
    U *p=take_words(count);
    p[0]=value;
    __asm__ volatile("" : : "r"(p) : "memory");
    U tail=depth==1?0:hold(value+1,depth-1);
    U result=tail*31+p[0]+p[count-1];
    drop_words(p);
    return result;
}
__attribute__((noinline)) static U sparse(U value,U count,U writes) {
    U *p=claim_words(count,LOGGED);
    U q=value,sum=0;
    for(U i=0;i<writes;++i) {
        q=q*1664525u+1013904223u;
        U at=(q^(q>>13))%count;
        sum+=p[at];
#ifdef TUNED
        if(pool.slots) {
            --pool.slots;
            pool.words[WORD_LIMIT-LOG_WORDS+pool.slots]=at;
        }
#endif
        p[at]=q;
        sum+=p[at];
    }
    __asm__ volatile("" : : "r"(p) : "memory");
    sum+=p[0]+p[count-1];
    drop_words(p);
    return sum;
}
static U reuse(U seed,U n,U count,U writes,U mask) {
    U s=seed;
    for(U i=0;i<n;++i) {
        U value=seed+i*0x9e3779b9u;
        s+=sparse(value,count+(value&mask),writes);
    }
    return s;
}
__attribute__((noinline)) static U overwrite_all(U value,U count) {
    // Both controls can leave the payload uninitialized on this path.
    U *p=claim_words(count,OVERWRITE);
    for(U i=0;i<count;++i)p[i]=i^value;
    __asm__ volatile("" : : "r"(p) : "memory");
    U sum=p[0]+p[count-1];
    drop_words(p);
    return sum;
}
// A second control reuses preallocated storage for this LIFO workload.
__attribute__((noinline)) static U temporary(U v,U count) {
    static U arena[262145];
#ifdef TUNED
    U *p=arena+1;
#else
    U used=arena[0];
    if(used>262144 || count>262144-used)exit(77);
    U *p=arena+1+used;
    arena[0]=used+count;
#endif
    memset(p,0,count*sizeof(*p));
    p[0]=v;
    __asm__ volatile("" : : "r"(p) : "memory");
    U result=p[0]+p[count-1];
#ifndef TUNED
    arena[0]=0;
#endif
    return result;
}
// Pass a constant operation from the dispatcher. Keep the input, the
// output checksum and the tails identical across both C implementations.
static inline __attribute__((always_inline)) U word_fields(U op,U s,U n) {
    U i=0;
#if defined(TUNED) && defined(__aarch64__)
    uint32x4_t lanes[4]={0};
    for(;n-i>=16;i+=16) {
        for(unsigned j=0;j<4;j++) {
            uint32x4_t v=vld1q_u32(keys+i+4*j);
            if(op==22) {
#ifdef __ARM_FEATURE_DOTPROD
                uint8x16_t weights=vreinterpretq_u8_u32(vdupq_n_u32(0x001d964d));
                uint32x4_t t=vdotq_u32(vdupq_n_u32(0),vreinterpretq_u8_u32(v),weights);
#else
                uint32x4_t m=vdupq_n_u32(255);
                uint32x4_t t=vmulq_n_u32(vandq_u32(v,m),77);
                t=vmlaq_n_u32(t,vandq_u32(vshrq_n_u32(v,8),m),150);
                t=vmlaq_n_u32(t,vandq_u32(vshrq_n_u32(v,16),m),29);
#endif
                lanes[j]=vrsraq_n_u32(lanes[j],t,8);
            } else if(op==23) {
                uint32x4_t t=vsraq_n_u32(vshrq_n_u32(v,13),v,17);
                lanes[j]=vaddq_u32(lanes[j],vsraq_n_u32(t,v,25));
            } else if(op==24) {
                // ~v = -1-v. Correct the three biases once after the loop.
                uint32x4_t t=vsraq_n_u32(vshlq_n_u32(v,3),v,13);
                lanes[j]=vaddq_u32(lanes[j],vsraq_n_u32(t,v,5));
            } else if(op==25) {
                uint32x4_t m=vdupq_n_u32(1023);
                uint32x4_t t=vmulq_n_u32(vandq_u32(v,m),19);
                t=vmlaq_n_u32(t,vandq_u32(vshrq_n_u32(v,10),m),183);
                t=vmlaq_n_u32(t,vandq_u32(vshrq_n_u32(v,20),m),54);
                lanes[j]=vsraq_n_u32(lanes[j],t,8);
            } else {
                uint32x4_t w=veorq_u32(v,vshrq_n_u32(vld1q_u32(chain+i+4*j),3));
                uint8x16_t bits=vrev32q_u8(vrbitq_u8(vreinterpretq_u8_u32(w)));
                uint32x4_t t=vaddq_u32(vclzq_u32(vreinterpretq_u32_u8(bits)),
                                        vclzq_u32(vorrq_u32(v,vdupq_n_u32(3))));
                lanes[j]=vaddq_u32(lanes[j],t);
            }
        }
    }
    U total=vaddvq_u32(vaddq_u32(vaddq_u32(lanes[0],lanes[1]),vaddq_u32(lanes[2],lanes[3])));
    s+=op==24 ? 0u-total-3u*i : total;
#endif
    for(;i<n;i++) {
        U v=keys[i];
        if(op==22)s+=((v&255)*77+((v>>8)&255)*150+((v>>16)&255)*29+128)>>8;
        else if(op==23)s+=(v>>13)+(v>>17)+(v>>25);
        else if(op==24)s+=~(v>>13)+~(v<<3)+~(v>>5);
        else if(op==25)s+=(((v>>20)&1023)*54+((v>>10)&1023)*183+(v&1023)*19)>>8;
        else {
            U w=v^(chain[i]>>3);
            s+=(w?(U)__builtin_ctz(w):32u)+(U)__builtin_clz(v|3);
        }
    }
    return s;
}
static U totals[2];
static U word_totals[3];
static U word_statistics(U seed,U n,int separate) {
    U sum=seed,ones=seed^0xa5a5a5a5u,leading=~seed,trailing=seed*31,i=0;
#if defined(TUNED) && defined(__aarch64__) && defined(__ARM_FEATURE_DOTPROD)
    (void)separate;
    uint32x4_t vs[4],vp[4],vl[4],vt[4];
    for(U j=0;j<4;j++)vs[j]=vp[j]=vl[j]=vt[j]=vdupq_n_u32(0);
    for(;n-i>=16;i+=16) {
        uint8x16x4_t b=vld1q_u8_x4(data+4*i);
        for(U j=0;j<4;j++) {
            uint8x16_t v=b.val[j];
            uint32x4_t x=vreinterpretq_u32_u8(v);
            uint32x4_t rev=vreinterpretq_u32_u8(vrev32q_u8(vrbitq_u8(v)));
            vs[j]=vaddq_u32(vs[j],x);
            vp[j]=vdotq_u32(vp[j],vcntq_u8(v),vdupq_n_u8(1));
            vl[j]=vaddq_u32(vl[j],vclzq_u32(x));
            vt[j]=vaddq_u32(vt[j],vclzq_u32(rev));
        }
    }
    for(U j=0;j<4;j++) {
        sum+=vaddvq_u32(vs[j]);ones+=vaddvq_u32(vp[j]);
        leading+=vaddvq_u32(vl[j]);trailing+=vaddvq_u32(vt[j]);
    }
#elif !defined(TUNED)
    if(separate) {
        for(i=0;i<n;i++)sum+=word(data+4*i);
        for(i=0;i<n;i++)ones+=(U)__builtin_popcount(word(data+4*i));
        for(i=0;i<n;i++) {
            U x=word(data+4*i);
            leading+=x?(U)__builtin_clz(x):32u;
        }
        for(i=0;i<n;i++) {
            U x=word(data+4*i);
            trailing+=x?(U)__builtin_ctz(x):32u;
        }
    }
#else
    (void)separate;
#endif
    for(;i<n;i++) {
        U v=word(data+4*i);
        sum+=v;ones+=(U)__builtin_popcount(v);
        leading+=v?(U)__builtin_clz(v):32u;
        trailing+=v?(U)__builtin_ctz(v):32u;
    }
    word_totals[0]=ones;word_totals[1]=leading;word_totals[2]=trailing;
    return sum;
}
static U statistics(U seed,U n,int separate) {
    U sum=seed,ones=seed^0xa5a5a5a5u,sq=~seed,i=0;
#if defined(TUNED) && defined(__aarch64__) && defined(__ARM_FEATURE_DOTPROD)
    // Hand fuse the three sweeps. Split the input in two and count the
    // bits only after each vector has contributed both other statistics.
    (void)separate;
    uint32x4_t vs[4],vp[4],vq[4];
    for(U j=0;j<4;j++)vs[j]=vp[j]=vq[j]=vdupq_n_u32(0);
    U groups=n/128;
    for(U g=0;g<groups;g++) {
        for(U k=0;k<2;k++) {
            uint8x16x4_t b=vld1q_u8_x4(data+64*(g+groups*k));
            for(U j=0;j<4;j++) {
                uint8x16_t v=b.val[j];
                vs[j]=vdotq_u32(vs[j],v,vdupq_n_u8(1));
                vq[j]=vdotq_u32(vq[j],v,v);
                vp[j]=vdotq_u32(vp[j],vcntq_u8(v),vdupq_n_u8(1));
            }
        }
    }
    for(U j=0;j<4;j++) {
        sum+=vaddvq_u32(vs[j]);
        ones+=vaddvq_u32(vp[j]);
        sq+=vaddvq_u32(vq[j]);
    }
    i=128*groups;
#else
    if(separate) {
        for(i=0;i<n;i++)sum+=data[i];
        for(i=0;i<n;i++)ones+=__builtin_popcount(data[i]);
        for(i=0;i<n;i++)sq+=data[i]*data[i];
    }
#endif
    for(;i<n;i++) {
        U v=data[i];
        sum+=v;
        ones+=__builtin_popcount(v);
        sq+=v*v;
    }
    totals[0]=ones;
    totals[1]=sq;
    return sum;
}
enum { walks=48 };
static U starts[walks],ends[walks];
#ifdef TUNED
#ifndef WALK_BATCH
#define WALK_BATCH 48
#endif
_Static_assert(WALK_BATCH>0 && walks%WALK_BATCH==0,"invalid batch");
#endif
static U many_walks(U seed,U n,int links) {
    U hops=n/walks,total=seed;
    for(U j=0;j<walks;j++) {
        U v=seed+j*0x9e3779b9u;
        starts[j]=links?permute(v):v;
    }
#ifdef TUNED
    // Interleave independent loads by hand. The table and all
    // coefficient values match the sequential and Jalium versions.
    for(U j=0;j<walks;j+=WALK_BATCH) {
        U batch[WALK_BATCH];
        for(U k=0;k<WALK_BATCH;k++)batch[k]=starts[j+k];
        for(U i=0;i<hops;i++) {
#ifdef __clang__
#pragma clang loop unroll(full)
#endif
            for(U k=0;k<WALK_BATCH;k++) {
                U v=batch[k];
                batch[k]=links?chain[v&16777215]:(v*1664525u+1013904223u)^data[v&(SIZE-1)];
            }
        }
        for(U k=0;k<WALK_BATCH;k++)ends[j+k]=batch[k];
    }
#else
    for(U j=0;j<walks;j++) {
        U v=starts[j];
        for(U i=0;i<hops;i++)
            v=links?chain[v&16777215]:(v*1664525u+1013904223u)^data[v&(SIZE-1)];
        ends[j]=v;
    }
#endif
    for(U j=0;j<walks;j++)total+=ends[j];
    return total;
}
__attribute__((noinline)) static U kernel(U op,U seed,U n) {
    U s=seed;
    double a=(seed&65535)/65536.0;
    switch(op) {
    case 1: return bitcount(seed,n,0);
    case 2: return bitcount(seed,n,1);
    case 3:
        for(U i=0;i<n;++i)y[i]=(((x[i]*a+1.375)*x[i]-0.25)*x[i]+0.5)*x[i]+0.03125;
        return low(y[n-1]);
    case 37: return many_walks(seed,n,0);
    case 38: return many_walks(seed,n,1);
    case 39: return ends[seed];
    case 36:
#ifdef TUNED
        // The tuned control performs the same legal loop fusion by hand.
        for(U i=0;i<n;++i) {
            double t=x[i]*a+0.125;
            t=t*t-0.25;
            t=t*a+0.5;
            y[i]=t*t+0.03125;
        }
#else
        for(U i=0;i<n;++i)y[i]=x[i]*a+0.125;
        for(U i=0;i<n;++i)y[i]=y[i]*y[i]-0.25;
        for(U i=0;i<n;++i)y[i]=y[i]*a+0.5;
        for(U i=0;i<n;++i)y[i]=y[i]*y[i]+0.03125;
#endif
        return low(y[n-1]);
    case 4:
        for(U i=0;i<n;++i)y[i]=sqrt(x[i]*a+0.25);
        return low(y[n-1]);
    case 5: return byte_sum(seed,n);
    case 6:
#ifdef TUNED
#ifdef UNROLL
    {
        U i=0;
        // Hoist the upper bound out of the prefetch loop. No read
        // of keys can cross n, including in the final scalar tail.
        if(n>AHEAD) {
#ifdef __clang__
#pragma clang loop unroll_count(UNROLL)
#endif
            for(;i<n-AHEAD;i++) {
                __builtin_prefetch(data+(keys[i+AHEAD]&(SIZE-1)),0,1);
                s+=data[keys[i]&(SIZE-1)];
            }
        }
        for(;i<n;i++)s+=data[keys[i]&(SIZE-1)];
    }
#else
        for(U i=0;i<n;++i) {
            if(i+AHEAD<n)__builtin_prefetch(data+(keys[i+AHEAD]&(SIZE-1)),0,1);
            s+=data[keys[i]&(SIZE-1)];
        }
#endif
#else
        for(U i=0;i<n;++i)s+=data[keys[i]&(SIZE-1)];
#endif
        break;
    case 7:
        s=permute(seed);
        for(U i=0;i<n;++i)s=chain[s&16777215];
        break;
    case 8:
        for(U i=0;i<n;++i)s+=one(i^seed,8+(i&31));
        break;
    case 9:
        for(U i=0;i<n;++i)target[i]=seed;
        return target[n-1];
    case 21:
        for(U i=0;i<n;++i)target[i]=seed-i*4591u;
        return target[n-1];
    case 10:
        for(U i=0;i<n;++i)s=(s+low(y[i]))^high(y[i]);
        break;
    case 11:
        for(U i=0;i<n;++i)s+=target[i];
        break;
    case 12: case 17:
        for(U i=0;i<n;++i)s+=temporary(i^seed,8+(i&31));
        break;
    case 13: return zero_count(seed,n,0);
    case 14: return zero_count(seed,n,1);
    case 22: return word_fields(22,seed,n);
    case 23: return word_fields(23,seed,n);
    case 24: return word_fields(24,seed,n);
    case 25: return word_fields(25,seed,n);
    case 26: return word_fields(26,seed,n);
    case 27: case 28: return statistics(seed,n,op==27);
    case 40: case 41: return word_statistics(seed,n,op==40);
    case 42: return word_totals[seed];
    case 29: case 30: return totals[op-29];
    case 31: return reuse(seed,n,16384,1,0);
    case 32: return reuse(seed,n,250000,4,0);
    case 33: return reuse(seed,n,250000,16,0);
    case 34: return reuse(seed,n,245760,16,4095);
    case 35:
        for(U i=0;i<n;++i)s+=overwrite_all(seed^i,250000);
        break;
    case 15:
        for(U i=0;i<n;++i)s=(s*1664525u+1013904223u)^data[s&(SIZE-1)];
        break;
    case 16:
        for(U i=0;i<n/256;i++)s+=hold(s^i,256);
        break;
    case 18:
        memset(data,(int)(seed&255),n);
        return data[n-1];
    case 19: {
        // Test all bytes against the same pattern, stopping at the
        // first differing group. As in Jalium, scan words and a tail.
        U i=0,pattern=(seed&255u)*0x01010101u;
#if defined(TUNED) && defined(__aarch64__)
        const uint8x16_t key=vdupq_n_u8((uint8_t)seed);
        for(;n-i>=128;i+=128) {
            uint8x16_t mismatch[4];
            for(U j=0;j<4;++j) {
                uint8x16_t lo=veorq_u8(vld1q_u8(data+i+16*j),key);
                uint8x16_t hi=veorq_u8(vld1q_u8(data+i+64+16*j),key);
                mismatch[j]=vorrq_u8(lo,hi);
            }
            uint8x16_t a0=vorrq_u8(mismatch[0],mismatch[1]);
            uint8x16_t a1=vorrq_u8(mismatch[2],mismatch[3]);
            if(vmaxvq_u8(vorrq_u8(a0,a1)))return 1;
        }
#endif
        for(;n-i>=4;i+=4)if(word(data+i)!=pattern)return 1;
        for(;i<n;++i)if(data[i]!=(seed&255u))return 1;
        return 0;
    }
    case 20: {
        U i=0;
#if defined(TUNED) && defined(__aarch64__)
        // Propagate NaNs through FMAX. Replay a bad group from its
        // first element to preserve the checked interface's order.
        for(;n-i>=8;i+=8) {
            float64x2_t r[4];
            for(U j=0;j<4;j++)
                r[j]=vsqrtq_f64(vaddq_f64(vmulq_n_f64(vld1q_f64(x+i+2*j),a),vdupq_n_f64(.25)));
            float64x2_t top=vmaxq_f64(vmaxq_f64(r[0],r[1]),vmaxq_f64(r[2],r[3]));
            if(!isfinite(vmaxvq_f64(top)))break;
            for(U j=0;j<4;j++)vst1q_f64(y+i+2*j,r[j]);
        }
#endif
        for(;i<n;++i) {
            double v=x[i]*a+0.25;
            if(!isfinite(v)||v<0)exit(65);
            y[i]=sqrt(v);
        }
        return low(y[n-1]);
    }
    default:exit(65);
    }
    return s;
}
int main(void) {
    unsigned char request[9];
    if(!receive(data,SIZE))return 65;
    for(U i=0;i<4194304;++i) {
        U a=i*0x9e3779b9u;
        U b=(a^(a>>16))*0x85ebca6bu;
        keys[i]=b^(b>>13);
    }
    for(U i=0;i<2097152;++i)x[i]=(keys[i]&65535)/65536.0;
    for(U i=0;i<16777216;++i)chain[permute(i)]=permute(i+1);
    if(write(1,"\1",1)!=1)return 73;
    while(receive(request,9)) {
        U n=word(request+5),op=request[0];
        if (!n || op<1 || op>42 || ((op==40||op==41)&&n>SIZE/4) ||
            (op==42&&word(request+1)>=3) || (op==16&&n%256) ||
            ((op==37||op==38)&&n%walks) || (op==39&&word(request+1)>=walks) ||
            ((op==1||op==5||op==18||op==19||op==27||op==28)&&n>SIZE) ||
            ((op==2||op==6||op==9||op==11||op==13||op==14||(op>=21&&op<=26))&&n>4194304) ||
            ((op==3||op==4||op==10||op==20||op==36)&&n>2097152))return 65;
        U result=kernel(op,word(request+1),n);
        printf("%u\n",result); fflush(stdout);
    }
}
#endif
