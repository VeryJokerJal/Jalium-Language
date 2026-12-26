// Same three-request protocol as conversions.jal. By default every
// conversion to integer checks the representable range. UNCHECKED is
// a separate control used exclusively for known valid data.
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#if defined(TUNED) && defined(__aarch64__)
#include <arm_neon.h>
#define VECTORS 1
#endif

typedef uint32_t U;
enum { SIZE = 1048595 };
static U u[SIZE];
static int32_t s[SIZE];
static float a[SIZE];
static double b[SIZE];
static float fa[SIZE];
static double fb[SIZE];

static U word(float x) {
    U v;
    memcpy(&v,&x,4);
    return v;
}
static uint64_t pair(double x) {
    uint64_t v;
    memcpy(&v,&x,8);
    return v;
}
static U prepare(U op,U seed,U n) {
    for(U j=0;j<n;j++) {
        U x=seed+j*0x9e3779b9u;
        switch(op) {
        case 1: case 3: u[j]=x; break;
        case 2: case 4: s[j]=(int32_t)x; break;
        case 5: a[j]=(float)(x&0xffffff)-0.75f; break;
        case 6: a[j]=(float)(x&0xffffff)-8388608.0f+0.75f; break;
        case 7: b[j]=(double)x-0.375; break;
        case 8: b[j]=(double)(int32_t)x-0.375; break;
        case 9: case 11:
            a[j]=(float)(int32_t)x*0x1p-31f;
            fa[j]=(float)(int32_t)((x^(x>>15))*0x85ebca6bu)*0x1p-31f;
            break;
        case 10: case 12:
            b[j]=(double)(int32_t)x*0x1p-31;
            fb[j]=(double)(int32_t)((x^(x>>15))*0x85ebca6bu)*0x1p-31;
            break;
        }
    }
    return seed;
}
static U digest(U op,U h,U n) {
    if(op>=11) n=1;
    for(U i=0;i<n;i++) {
        if(op<=2 || op==9 || op==11) h=h*31+word(a[i]);
        else if(op<=4 || op==10 || op==12) {
            uint64_t x=pair(b[i]);
            h=h*31+(U)x;
            h=h*31+(U)(x>>32);
        } else h=h*31+((op&1)?u[i]:(U)s[i]);
    }
    return h;
}

#if VECTORS
// Reject the entire group if any lane is NaN or outside the open
// truncation interval. Scalar code replays that group up to the fault.
static inline int range32(float32x4x4_t x,float low,float high) {
    float32x4_t a=x.val[0],b=x.val[1],c=x.val[2],d=x.val[3];
    float32x4_t lo=vminq_f32(vminq_f32(a,b),vminq_f32(c,d));
    float32x4_t hi=vmaxq_f32(vmaxq_f32(a,b),vmaxq_f32(c,d));
    return vminvq_u32(vandq_u32(vcgtq_f32(lo,vdupq_n_f32(low)),
                                vcltq_f32(hi,vdupq_n_f32(high))))!=0;
}
static inline int range64(float64x2x4_t x,double low,double high) {
    float64x2_t a=x.val[0],b=x.val[1],c=x.val[2],d=x.val[3];
    float64x2_t lo=vminq_f64(vminq_f64(a,b),vminq_f64(c,d));
    float64x2_t hi=vmaxq_f64(vmaxq_f64(a,b),vmaxq_f64(c,d));
    uint64x2_t ok=vandq_u64(vcgtq_f64(lo,vdupq_n_f64(low)),vcltq_f64(hi,vdupq_n_f64(high)));
    return vminvq_u32(vreinterpretq_u32_u64(ok))!=0;
}
#endif

static int convert(U op,U n,U *answer) {
    U i=0;
    switch(op) {
    // Allow the compiler to schedule and unroll unconditional casts.
    case 1:
        for(;i<n;i++) a[i]=(float)u[i];
        *answer=word(a[n-1]);break;
    case 2:
        for(;i<n;i++) a[i]=(float)s[i];
        *answer=word(a[n-1]);break;
    case 3:
        for(;i<n;i++) b[i]=(double)u[i];
        *answer=(U)(pair(b[n-1])>>32);break;
    case 4:
        for(;i<n;i++) b[i]=(double)s[i];
        *answer=(U)(pair(b[n-1])>>32);break;
    case 5:
#if VECTORS
        for(;i+16<=n;i+=16) {
            float32x4x4_t x=vld1q_f32_x4(a+i);
            if(!range32(x,-1.0f,0x1p32f)) break;
            for(int j=0;j<4;j++) vst1q_u32(u+i+4*j,vcvtq_u32_f32(x.val[j]));
        }
#endif
        for(;i<n;i++) {
#ifndef UNCHECKED
            if(!(a[i]>-1.0f && a[i]<0x1p32f)) return 71;
#endif
            u[i]=(U)a[i];
        }
        *answer=u[n-1];break;
    case 6:
#if VECTORS
        for(;i+16<=n;i+=16) {
            float32x4x4_t x=vld1q_f32_x4(a+i);
            if(!range32(x,-0x1.000002p31f,0x1p31f)) break;
            for(int j=0;j<4;j++) vst1q_s32(s+i+4*j,vcvtq_s32_f32(x.val[j]));
        }
#endif
        for(;i<n;i++) {
#ifndef UNCHECKED
            if(!(a[i]>=-0x1p31f && a[i]<0x1p31f)) return 71;
#endif
            s[i]=(int32_t)a[i];
        }
        *answer=(U)s[n-1];break;
    case 7:
#if VECTORS
        for(;i+8<=n;i+=8) {
            float64x2x4_t x=vld1q_f64_x4(b+i);
            if(!range64(x,-1.0,0x1p32)) break;
            for(int j=0;j<4;j++) vst1_u32(u+i+2*j,vmovn_u64(vcvtq_u64_f64(x.val[j])));
        }
#endif
        for(;i<n;i++) {
#ifndef UNCHECKED
            if(!(b[i]>-1.0 && b[i]<0x1p32)) return 71;
#endif
            u[i]=(U)b[i];
        }
        *answer=u[n-1];break;
    case 8:
#if VECTORS
        for(;i+8<=n;i+=8) {
            float64x2x4_t x=vld1q_f64_x4(b+i);
            if(!range64(x,-2147483649.0,0x1p31)) break;
            for(int j=0;j<4;j++) vst1_s32(s+i+2*j,vmovn_s64(vcvtq_s64_f64(x.val[j])));
        }
#endif
        for(;i<n;i++) {
#ifndef UNCHECKED
            if(!(b[i]>-2147483649.0 && b[i]<0x1p31)) return 71;
#endif
            s[i]=(int32_t)b[i];
        }
        *answer=(U)s[n-1];break;
    case 9: {
        const float k=0x1.000002p0f;
#if VECTORS
        for(;i+4<=n;i+=4) {
            float32x4_t v=vmulq_n_f32(vld1q_f32(fa+i),k);
            vst1q_f32(a+i,vaddq_f32(vld1q_f32(a+i),v));
        }
#endif
        for(;i<n;i++) a[i]=a[i]+k*fa[i];
        *answer=word(a[n-1]);break;
    }
    case 10: {
        const double k=0x1.0000000000001p0;
#if VECTORS
        for(;i+2<=n;i+=2) {
            float64x2_t v=vmulq_n_f64(vld1q_f64(fb+i),k);
            vst1q_f64(b+i,vaddq_f64(vld1q_f64(b+i),v));
        }
#endif
        for(;i<n;i++) b[i]=b[i]+k*fb[i];
        *answer=(U)(pair(b[n-1])>>32);break;
    }
    // The order of additions and the two rounding steps are observable.
    case 11: {
        float sum=0.125f;
#if VECTORS
        for(;i+4<=n;i+=4) {
            float32x4_t v=vmulq_f32(vld1q_f32(a+i),vld1q_f32(fa+i));
            sum+=vgetq_lane_f32(v,0);
            sum+=vgetq_lane_f32(v,1);
            sum+=vgetq_lane_f32(v,2);
            sum+=vgetq_lane_f32(v,3);
        }
#endif
        for(;i<n;i++) sum+=a[i]*fa[i];
        a[0]=sum;
        *answer=word(sum);break;
    }
    case 12: {
        double sum=0.125;
#if VECTORS
        for(;i+2<=n;i+=2) {
            float64x2_t v=vmulq_f64(vld1q_f64(b+i),vld1q_f64(fb+i));
            sum+=vgetq_lane_f64(v,0);
            sum+=vgetq_lane_f64(v,1);
        }
#endif
        for(;i<n;i++) sum+=b[i]*fb[i];
        b[0]=sum;
        *answer=(U)(pair(sum)>>32);break;
    }
    }
    return 0;
}

int main(void) {
    if(write(1,"\1",1)!=1) return 73;
    for(;;) {
        unsigned char request[9];
        for(size_t used=0;used<sizeof(request);) {
            ssize_t got=read(0,request+used,sizeof(request)-used);
            if(!got && !used) return 0;
            if(got<=0) return 65;
            used+=(size_t)got;
        }
        U action=request[0],op=action&15,seed,n,result=0;
        memcpy(&seed,request+1,4);
        memcpy(&n,request+5,4);
        if(!n || n>SIZE || op<1 || op>12 || action>=48) return 65;
        if(action>=32) result=digest(op,seed,n);
        else if(action>=16) result=prepare(op,seed,n);
        else if(convert(op,n,&result)) return 71;
        printf("%u\n",result);
        fflush(stdout);
    }
}
