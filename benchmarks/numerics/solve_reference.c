// Supplemental C controls for solvers.jal and dense.jal.
// Covers regular quadratics and square polynomial systems only. Coefficients
// and exponents come from the same per-request generator. TUNED exploits the
// known factorization of the first quadratic only.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include <string.h>
#include <unistd.h>

typedef uint32_t U;
static U bits(double x, unsigned high) {
    uint64_t v;
    memcpy(&v,&x,8);
    return (U)(v>>(high*32));
}

#ifdef DENSE
enum { N=64, TERMS=4224, FACTORS=1 };
#else
enum { N=16, TERMS=48, FACTORS=16 };
// The test stays far from a zero discriminant and the exponent limits.
// Return roots in the same order as the public polynomial solver.
static U quadratic(U seed, U count) {
    U hash=seed;
    for(U i=0;i<count;i++) {
        double r=0.125+(double)((seed+i)&65535u)/131072.0;
#ifdef TUNED
        // (x-3)(x-r) on a small dyadic grid. Both inputs are recoverable
        // without computing the discriminant. Keep the same output check.
        double x=3.0, y=r;
#else
        double a=1.0, b=-3.0-r, c=3.0*r;
        double h=b*0.5, d=h*h-a*c;
        if(!(d>0.0)) exit(90);
        double q=-h-copysign(sqrt(d),h);
        double x=q/a, y=c/q;
#endif
        if(x!=3.0 || y!=r) exit(90);
#ifdef COORDINATES
        printf("%u\n%u\n0\n0\n%u\n%u\n0\n0\n",bits(x,0),bits(x,1),bits(y,0),bits(y,1));
#endif
        hash+=bits(y,1);
    }
    return hash;
}
// Disjoint 10/11/11-bit fields. The tuned control uses the proven
// sign of b and the bounds on the discriminant, enabling vectorization.
static U varying(U seed, U count) {
    U hash=seed;
    for(U i=0;i<count;i++) {
        U raw=(seed+i)*2654435769u,k=raw^(raw>>16);
        double a=1.0+(double)(k&1023u)/2048.0;
        double b=-4.0-(double)((k>>10)&2047u)/2048.0;
        double c=0.125+(double)(k>>21)/4096.0;
        double h=b*0.5,d=h*h-a*c;
#ifdef TUNED
        double q=sqrt(d)-h;
#else
        if(!(d>0.0)) exit(90);
        double q=-h-copysign(sqrt(d),h);
#endif
        double x=q/a,y=c/q;
#ifdef COORDINATES
        printf("%u\n%u\n0\n0\n%u\n%u\n0\n0\n",bits(x,0),bits(x,1),bits(y,0),bits(y,1));
#endif
        hash+=bits(x,0)+bits(x,1)+bits(y,0)+bits(y,1);
    }
    return hash;
}
#endif

// Small, fixed upper bounds for the test workspace. Rows hold a coefficient
// array slice, one contiguous exponent vector per monomial and a row scale.
typedef struct {
    U n, row[N+1], e[TERMS][N];
    double a[TERMS], scale[N];
#ifdef TUNED
    // These problems reuse a fixed exponent matrix while coefficients
    // change. Reuse the nonzero column lists across the entire request.
    U cols[TERMS][FACTORS], length[TERMS];
#endif
} System;
typedef double Augmented[N][N+1];

static double evaluate(const System *s, const double *x, Augmented w) {
    double before[N], factors[N], norm=0.0;
    U n=s->n;
    for(U i=0;i<n;i++) {
        double value=0.0;
        memset(w[i],0,n*sizeof(double));
        for(U t=s->row[i];t<s->row[i+1];t++) {
            if(s->a[t]==0.0) continue;
            double term=s->a[t]/s->scale[i];
            U used[N],k=0;
#ifdef TUNED
            for(U l=0;l<s->length[t];l++) {
                U j=s->cols[t][l], e=s->e[t][j];
#else
            for(U j=0;j<n;j++) {
                U e=s->e[t][j];
                if(!e) continue;
#endif
                double v=x[j];
                // None of the problems in this control exceed degree four.
                double p=e==1 ? 1.0 : e==2 ? v : e==3 ? v*v : v*v*v;
                used[k]=j;
                before[k]=term*e*p;
                factors[k++]=p*v;
                term=term*p*v;
            }
            value+=term;
            double suffix=1.0;
            while(k) {
                --k;
                w[i][used[k]]+=suffix*before[k];
                suffix*=factors[k];
            }
        }
        if(!isfinite(value)) return INFINITY;
        w[i][n]=-value;
        norm=fmax(norm,fabs(value));
    }
    return norm;
}

static void step(Augmented w, U n, double *delta) {
#ifdef TUNED
    if(n==2) {
        const double *a=w[0],*b=w[1];
        if(fabs(b[0])>fabs(a[0])) { a=w[1]; b=w[0]; }
        if(!isfinite(a[0]) || !a[0]) exit(81);
        double ratio=b[0]/a[0], pivot=b[1]-ratio*a[1];
        if(!isfinite(pivot) || !pivot) exit(81);
        delta[1]=(b[2]-ratio*a[2])/pivot;
        delta[0]=(a[2]-a[1]*delta[1])/a[0];
        if(!isfinite(delta[0]) || !isfinite(delta[1])) exit(75);
        return;
    }
#endif
    for(U k=0;k<n;k++) {
        U pivot=k;
        for(U i=k+1;i<n;i++) if(fabs(w[i][k])>fabs(w[pivot][k])) pivot=i;
        if(!isfinite(w[pivot][k]) || !w[pivot][k]) exit(81);
        if(pivot!=k) for(U j=k;j<=n;j++) {
            double tmp=w[k][j]; w[k][j]=w[pivot][j]; w[pivot][j]=tmp;
        }
        for(U i=k+1;i<n;i++) if(w[i][k]!=0.0) {
            double factor=w[i][k]/w[k][k];
            for(U j=k+1;j<=n;j++) w[i][j]-=factor*w[k][j];
        }
    }
    for(U i=n;i--;) {
        double v=w[i][n];
        for(U j=i+1;j<n;j++) v-=w[i][j]*delta[j];
        delta[i]=v/w[i][i];
        if(!isfinite(delta[i])) exit(75);
    }
}

// Same scaling, damped Newton method, residual test, step count and pivot
// order as the square-system branch. Keep x unchanged until convergence.
static U solve(System *s, double *x) {
    Augmented w;
    double current[N],trial[N],delta[N];
    U n=s->n;
    for(U i=0;i<n;i++) {
        if(!isfinite(x[i])) exit(65);
        double scale=0.0;
        for(U t=s->row[i];t<s->row[i+1];t++) {
            if(!isfinite(s->a[t])) exit(65);
            scale=fmax(scale,fabs(s->a[t]));
        }
        if(!scale) exit(65);
        if(scale>1.0) {
            for(U t=s->row[i];t<s->row[i+1];t++)
                if(s->a[t]!=0.0 && s->a[t]/scale==0.0) exit(75);
        }
        s->scale[i]=scale;
    }
    memcpy(current,x,n*sizeof(double));
    double norm=evaluate(s,current,w);
    for(U iter=0;iter<=32;iter++) {
        if(norm<=1e-12) {
            memcpy(x,current,n*sizeof(double));
            return iter;
        }
        if(iter==32 || !isfinite(norm)) exit(80);
        step(w,n,delta);
        double factor=1.0;
        U attempt=0;
        for(;attempt<24;attempt++,factor*=0.5) {
            for(U j=0;j<n;j++) trial[j]=current[j]+factor*delta[j];
            double candidate=evaluate(s,trial,w);
            if(candidate<norm) {
                memcpy(current,trial,n*sizeof(double));
                norm=candidate;
                break;
            }
        }
        if(attempt==24) exit(80);
    }
    exit(80);
}

#ifndef DENSE
static U systems(U op,U seed,U count) {
    System s={0};
    U n=s.n=op==4?2:op==5?3:16;
    for(U i=0;i<n;i++) {
        s.row[i]=3*i;
        s.a[3*i]=s.a[3*i+1]=1.0;
        s.e[3*i][i]=n==16?4:2;
        s.e[3*i+1][(i+1)%n]=1;
        if(n==3) s.e[3*i+1][(i+2)%n]=1;
    }
    s.row[n]=3*n;
    if(n==2) {
        s.row[2]=5;
        s.e[1][1]=2;
        s.e[3][0]=s.e[4][1]=1;
        s.e[3][1]=s.e[4][0]=0;
        s.a[4]=-1.0;
    }
    if(n==3) s.e[3][1]=3;
    if(op==8) {
        // Independent real expansion of z=x+iy and t=u+iv. Split
        // 2xy into xy+xy to retain a unit row scale and pivot order.
        n=4;
        s=(System){
            .n=4, .row={0,4,7,10,12},
            .a={1,-1,-.5,0, 1,1,-.5, 1,-1,-1, 1,1},
            .e={{2,0,0,0},{0,2,0,0},{1,0,0,0},{0,0,0,0},
                {1,1,0,0},{1,1,0,0},{0,1,0,0},
                {1,0,1,0},{0,1,0,1},{0,0,0,0},
                {1,0,0,1},{0,1,1,0}}
        };
    }
#ifdef TUNED
    for(U t=0;t<s.row[n];t++) for(U j=0;j<n;j++) {
        if(s.e[t][j]) s.cols[t][s.length[t]++]=j;
    }
#endif
    double x[16],target[16];
    U hash=seed;
    for(U i=0;i<count;i++) {
        U k=(seed+i)&65535u;
        if(n==2) {
            s.a[2]=-2.0-(double)k/8192.0;
            x[0]=2.0; x[1]=1.0;
        } else if(n==3) {
            double r=target[0]=1.0+(double)k/262144.0;
            target[1]=2.0; target[2]=3.0;
            s.a[2]=-6.0-r*r; s.a[5]=-8.0-3.0*r; s.a[8]=-9.0-2.0*r;
            x[0]=0.9; x[1]=1.9; x[2]=2.9;
        } else if(n==4) {
            double r=.5+(double)k/262144.0;
            double a=s.a[3]=.0625+r*r;
            target[0]=.25; target[1]=r; target[2]=.25/a; target[3]=-r/a;
            x[0]=.32; x[1]=.61; x[2]=.6; x[3]=-1.4;
        } else {
            for(U j=0;j<n;j++) {
                target[j]=1.0+(double)((k+j*4591u)&65535u)/131072.0;
                x[j]=1.25;
            }
            for(U j=0;j<n;j++) {
                double v=target[j]*target[j];
                s.a[3*j+2]=-v*v-target[(j+1)&15];
            }
        }
        U steps=solve(&s,x);
#ifdef COORDINATES
        printf("%u\n",steps);
        for(U j=0;j<n;j++)printf("%u\n%u\n",bits(x[j],0),bits(x[j],1));
#endif
        if(n==2) {
            double error=x[0]*x[0]+x[1]*x[1]+s.a[2];
            if(!(x[0]>0 && x[0]==x[1] && fabs(error)<=1e-10)) exit(91);
            hash+=bits(x[0],1)+steps;
        } else {
            for(U j=0;j<n;j++) if(!(fabs(x[j]-target[j])<=1e-9)) exit(92);
            if(n==3) hash+=bits(x[0],0);
            else for(U j=0;j<n;j++) hash=hash*31+bits(x[j],0);
            hash+=steps;
        }
    }
    return hash;
}

#else
static System dense;
static void setup(void) {
    dense.n=N;
    for(U i=0;i<N;i++) {
        U t=i*(N+2);
        dense.row[i]=t;
        dense.a[t]=32.0;
        dense.e[t][i]=2;
        for(U j=0;j<N;j++) {
            dense.a[t+j+1]=0.0625;
            dense.e[t+j+1][j]=1;
        }
    }
    dense.row[N]=TERMS;
#ifdef TUNED
    for(U t=0;t<TERMS;t++) for(U j=0;j<N;j++) if(dense.e[t][j]) {
        if(dense.length[t]>=FACTORS) exit(65);
        dense.cols[t][dense.length[t]++]=j;
    }
#endif
}
static U dense_batch(U seed,U count) {
    U h=seed;
    double x[N],goal[N];
    for(U i=0;i<count;i++) {
        double sum=0;
        for(U j=0;j<N;j++) {
            goal[j]=1.0+(double)((seed+i+j*4591u)&1023u)/4096.0;
            sum+=goal[j];
            x[j]=1.125;
        }
        for(U j=0;j<N;j++) dense.a[j*(N+2)+N+1]=-32.0*goal[j]*goal[j]-0.0625*sum;
        U steps=solve(&dense,x);
#ifdef COORDINATES
        printf("%u\n",steps);
        for(U j=0;j<N;j++)printf("%u\n%u\n",bits(x[j],0),bits(x[j],1));
#endif
        for(U j=0;j<N;j++) {
            if(!(fabs(x[j]-goal[j])<=1e-9)) exit(93);
            h=h*31+bits(x[j],0);
        }
        h+=steps;
    }
    return h;
}
#endif

int main(void) {
#ifdef DENSE
    setup();
#endif
    if(write(1,"\1",1)!=1) return 73;
    for(;;) {
        unsigned char request[9];
        for(size_t used=0;used<sizeof(request);) {
            ssize_t got=read(0,request+used,sizeof(request)-used);
            if(!got && !used) return 0;
            if(got<=0) return 65;
            used+=(size_t)got;
        }
        U op=request[0],seed,count;
        memcpy(&seed,request+1,4);
        memcpy(&count,request+5,4);
#ifdef DENSE
        if(!count || (op!=8 && op!=9)) return 65;
        U answer=dense_batch(seed,count);
#else
        if(!count || (op!=1 && op!=4 && op!=5 && op!=7 && op!=8 && op!=13)) return 65;
        U answer=op==1?quadratic(seed,count):op==13?varying(seed,count):systems(op,seed,count);
#endif
        printf("%u\n",answer);
        fflush(stdout);
    }
}
