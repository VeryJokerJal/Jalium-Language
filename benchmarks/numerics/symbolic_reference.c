// Hand-specialized reference for the six families in symbolic.jal.
// Each formula only needs the finite, positive, well-separated range
// supplied here. There is no polynomial parsing or coefficient search.
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

typedef uint32_t U;
static U add(double x) {
    uint64_t b;
    memcpy(&b,&x,sizeof b);
#ifdef COORDINATES
    printf("%u\n%u\n",(U)b,(U)(b>>32));
#endif
    return (U)b^(U)(b>>32);
}
#ifdef INPUT_ARRAY
static U data[1048624];
static void fill(void) {
    U state=0x9e3779b9;
    for(U i=0;i<1048624;i++) {
        state^=state<<13;
        state^=state>>17;
        state^=state<<5;
        data[i]=state;
    }
}
#endif
static U sample(U seed,U i) {
#ifdef INPUT_ARRAY
    return data[i]+seed;
#elif defined(PERIODIC)
    return seed+i;
#else
    U raw=(seed+i)*2654435769u;
    return raw^(raw>>16);
#endif
}
static double fraction(U v) { return (double)(v&65535u)/131072.0; }
static U run(U op,U seed,U n) {
    U hash=seed;
    switch(op) {
    case 1:
        for(U i=0;i<n;i++) hash+=add(fraction(sample(seed,i))-4.0);
        break;
    case 2:
        for(U i=0;i<n;i++) {
            double x=sqrt(0.125+fraction(sample(seed,i)));
            hash+=add(-x);
            hash+=add(x);
        }
        break;
    case 3:
        for(U i=0;i<n;i++) {
            U j=sample(seed,i);
            double r=0.125+fraction(j);
#if defined(SHORTCUTS) && !defined(INPUT_ARRAY)
            hash+=add(3.0);
            hash+=add(r);
#else
#ifdef INPUT_ARRAY
            double c=0.25+fraction(j>>16);
#else
            double c=3.0*r;
#endif
            double h=(-3.0-r)*0.5, x=sqrt(h*h-c)-h;
            hash+=add(x);
            hash+=add(c/x);
#endif
        }
        break;
    case 4:
        for(U i=0;i<n;i++) {
            double p=1.0+fraction(sample(seed,i)), d=fraction(sample(seed,i)*251u);
            hash+=add((p+d)*0.5);
            hash+=add((p-d)*0.5);
        }
        break;
    case 5:
        for(U i=0;i<n;i++) {
            U j=sample(seed,i);
            double r=0.125+fraction(j);
#if defined(SHORTCUTS) && !defined(INPUT_ARRAY)
            double x=3.0, y=r;
#else
#ifdef INPUT_ARRAY
            double p=0.25+fraction(j>>16);
#else
            double p=3.0*r;
#endif
            double h=(3.0+r)*0.5, x=h+sqrt(h*h-p), y=p/x;
#endif
            hash+=add(x);
            hash+=add(y);
            hash+=add(y);
            hash+=add(x);
        }
        break;
    case 6:
        for(U i=0;i<n;i++) {
            U j=sample(seed,i);
            double a=0.25+fraction(j), b=0.25+fraction(j*251u), c=0.25+fraction(j*73u);
            double half=0.5*(a+b+c);
            hash+=add(half-b);
            hash+=add(half-c);
            hash+=add(half-a);
        }
        break;
    }
    return hash;
}
int main(void) {
#ifdef INPUT_ARRAY
    fill();
#endif
    if(write(1,"\1",1)!=1) return 73;
    for(;;) {
        unsigned char request[9];
        for(size_t used=0;used<sizeof request;) {
            ssize_t got=read(0,request+used,sizeof request-used);
            if(!got && !used) return 0;
            if(got<=0) return 65;
            used+=(size_t)got;
        }
        U op=request[0],seed,n;
        memcpy(&seed,request+1,4);
        memcpy(&n,request+5,4);
        if(op<1||op>6||!n) return 65;
#ifdef INPUT_ARRAY
        if(n>1048624) return 65;
#endif
#if defined(PERIODIC) && defined(SHORTCUTS) && !defined(COORDINATES)
        U tail=run(op,seed,n&65535u);
        U cycles=n>>16;
        U total=cycles?(run(op,seed,65536u)-seed)*cycles+tail:tail;
#else
        U total=run(op,seed,n);
#endif
        printf("%u\n",total);
        fflush(stdout);
    }
}
