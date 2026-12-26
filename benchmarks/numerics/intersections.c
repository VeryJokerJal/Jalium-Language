// Same positive, separated coefficient range as intersections.jal.
// Compare a stable quotient for the second coordinate against direct
// evaluation of the two signs. Neither needs run-time domain checks.
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

typedef uint32_t U;
static U word(double x) {
    uint64_t b;
    memcpy(&b,&x,sizeof b);
#ifdef COORDINATES
    printf("%u\n%u\n",(U)b,(U)(b>>32));
#endif
    return (U)(b>>32)+((U)b>>31);
}
static U pair(double x,double y) {
    U a=word(x);
    U b=word(y);
    return a^(b*31);
}
static U batch(U op,U seed,U n) {
    U hash=seed;
    for(U i=0;i<n;i++) {
        U raw=(seed+i)*2654435769u;
        U j=raw^(raw>>16);
        double s=0.5+(double)(j&65535)/131072.0;
        double t=1.5+(double)(j>>16)/131072.0;
        double h=s*.5;
        double r=op==3?sqrt(h*h+t):sqrt(t*.5-h*h);
        double x=h+r;
#ifdef DIRECT
        double y=h-r;
#else
        double y=op==3?-t/x:(s*s-t)/(x+x);
#endif
        hash+=pair(x,op==1?y:-y);
        hash+=pair(y,op==1?x:-x);
    }
    return hash;
}
int main(void) {
    if(write(1,"\1",1)!=1) return 73;
    for(;;) {
        uint8_t req[9];
        for(size_t at=0;at<sizeof req;) {
            ssize_t n=read(0,req+at,sizeof req-at);
            if(!n && !at) return 0;
            if(n<=0) return 65;
            at+=(size_t)n;
        }
        U seed,n,op=req[0];
        memcpy(&seed,req+1,4);
        memcpy(&n,req+5,4);
        if(op<1||op>3||!n) return 65;
        U out=op==1?batch(1,seed,n):op==2?batch(2,seed,n):batch(3,seed,n);
        printf("%u\n",out);
        fflush(stdout);
    }
}
