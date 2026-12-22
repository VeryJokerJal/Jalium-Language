// Row-major independent records, using one SIMD lane per record.
// A full carry count plus the low byte reconstructs each wrapped u32.
// The benchmark sets both constants before compiling from stdin.
#include <arm_neon.h>
#include <cstdint>
#include <unistd.h>

#ifndef RECORDS
#define RECORDS 192
#endif
#ifndef STREAMS
#define STREAMS 4
#endif

using U = std::uint32_t;
constexpr U batch=RECORDS,streams=STREAMS;
using B = std::uint8_t;
using V = uint8x16_t;
using S = uint16x8_t;
constexpr U width=24,rows=987,extras=231,count=width*rows;
constexpr U group=16*streams;
alignas(128) static B payload[batch][count];
static U result[batch];
alignas(64) static B terms[count+extras], flips[extras], left[16],right[16];

static void setup() {
    for (U i=0; i<count+extras; ++i) terms[i]=1+(i*73+i/19)%251;
    for (U i=0; i<extras; ++i) {
        U j=(i+1)*(width+1)-1;
        flips[i]=1+(j*29+j/13)%251;
    }
    for (U i=0; i<16; ++i) {
        left[i]=i+1;
        right[i]=(156-4*i)^(57-3*i);
    }
}

static inline __attribute__((always_inline)) void gather(V *a, U j, U base) {
    #pragma clang loop unroll(full)
    for (U i=0; i<8; ++i) {
        a[i]=vcombine_u8(vld1_u8(payload[base+i]+j),vld1_u8(payload[base+i+8]+j));
    }
    #pragma clang loop unroll(full)
    for (U i=0; i<8; i+=2) {
        V x=a[i],y=a[i+1];
        a[i]=vtrn1q_u8(x,y);
        a[i+1]=vtrn2q_u8(x,y);
    }
    #pragma clang loop unroll(full)
    for (U i=0; i<8; ++i) if (!(i&2)) {
        auto x=vreinterpretq_u16_u8(a[i]),y=vreinterpretq_u16_u8(a[i+2]);
        a[i]=vreinterpretq_u8_u16(vtrn1q_u16(x,y));
        a[i+2]=vreinterpretq_u8_u16(vtrn2q_u16(x,y));
    }
    #pragma clang loop unroll(full)
    for (U i=0; i<4; ++i) {
        auto x=vreinterpretq_u32_u8(a[i]),y=vreinterpretq_u32_u8(a[i+4]);
        a[i]=vreinterpretq_u8_u32(vtrn1q_u32(x,y));
        a[i+4]=vreinterpretq_u8_u32(vtrn2q_u32(x,y));
    }
}

// The final vector may overlap its predecessor. Both its input and
// result stay within the user ranges, including in a one-group batch.
static constexpr U offset(U lane) {
    return 16*lane+16>batch ? batch-16 : 16*lane;
}

template<bool mixed>
static inline __attribute__((always_inline)) void process(U first,U end,U base,V *value,S *lo,S *hi) {
    V l=vld1q_u8(left),r=vld1q_u8(right),limit=vdupq_n_u8(15);
    // Five rows of at most 25 steps give at most 250 carries per lane.
    for(U k=first;k<end;k+=5) {
        U stop=k+5>end?end:k+5;
        V carry[streams]={};
        for(U row=k;row<stop;++row) {
            U t=row*width+(mixed?row:extras);
            #pragma clang loop unroll(disable)
            for (U j=0;j<width;j+=8) {
                V data[streams][8];
                #pragma clang loop unroll(full)
                for (U lane=0;lane<streams;++lane)gather(data[lane],row*width+j,base+offset(lane));
                #pragma clang loop unroll(full)
                for (U i=0;i<8;++i) {
                    V d=vdupq_n_u8(terms[t+j+i]);
                    #pragma clang loop unroll(full)
                    for (U lane=0;lane<streams;++lane) {
                        V x=data[lane][i],v=value[lane],c=carry[lane];
                        V q=(x+v)&limit;
                        V f=vqtbl1q_u8(l,q),z=x+d;
                        V h=(v^f)+z;
                        value[lane]=h^vqtbl1q_u8(r,q);
                        carry[lane]=c-vcltq_u8(z,x)-vcltq_u8(h,z);
                    }
                }
            }
            if (mixed) {
                V d=vdupq_n_u8(terms[t+width]),f=vdupq_n_u8(flips[row]);
                #pragma clang loop unroll(full)
                for (U lane=0;lane<streams;++lane) {
                    V h=(value[lane]^f)+d;
                    value[lane]=h;
                    carry[lane]-=vcltq_u8(h,d);
                }
            }
        }
        #pragma clang loop unroll(full)
        for(U i=0;i<streams;++i) {
            lo[i]=vaddw_u8(lo[i],vget_low_u8(carry[i]));
            hi[i]=vaddw_high_u8(hi[i],carry[i]);
        }
    }
}
static void compute() {
    static_assert(batch>=16 && streams>=1 && streams<=4 && group<batch+16);
    // All 21 contributions to the high bytes commute with the low-byte
    // calculations. No result from one row of payload feeds another.
    for (U start=0;start<batch;start+=group) {
        U base=group>=batch ? 0 : start+group>batch ? batch-group : start;
        V value[streams];
        S lo[streams]={},hi[streams]={};
        for (auto &v:value)v=vdupq_n_u8(7);
        process<true>(0,extras,base,value,lo,hi);
        process<false>(extras,rows,base,value,lo,hi);
        for (U i=0;i<streams;++i) {
            B bytes[16];std::uint16_t high[16];
            vst1q_u8(bytes,value[i]);vst1q_u16(high,lo[i]);vst1q_u16(high+8,hi[i]);
            for (U j=0;j<16;++j)
                result[base+offset(i)+j]=21*204970752u+(high[j]<<8)+bytes[j];
        }
    }
}

int main() {
    setup();
    for (;;) {
        unsigned pos = 0;
        while (pos < sizeof(payload)) {
            auto n = read(0,reinterpret_cast<B*>(payload)+pos,sizeof(payload)-pos);
            if (n <= 0) return n || pos ? 65 : 0;
            pos+=n;
        }
        B go=1;
        if(write(1,&go,1)!=1 || read(0,&go,1)!=1 || go!=1) return 65;
        compute();
        go=2;
        if(write(1,&go,1)!=1 || read(0,&go,1)!=1 || go!=2) return 65;
        pos=0;
        while(pos<sizeof(result)) {
            auto n = write(1,reinterpret_cast<B*>(result)+pos,sizeof(result)-pos);
            if (n<=0) return 73;
            pos+=n;
        }
    }
}
