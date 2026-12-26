// No compiler barriers, volatile accesses, or inlining restrictions.
// "tuned" reuses a private block. "folded" also removes dead stores
// and sums XOR over the range by counting bits in a complete prefix.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
typedef uint32_t U;
static U data[SIZE/4], pool[65], allocations, releases;

#if defined(FOLDED)
static U range_sum(U n,U seed) {
    U s=seed;
    for(unsigned b=0;b<32;b++) {
        uint64_t bit=(uint64_t)1<<b, block=bit*2, r=n%block;
        U ones=(U)((n/block)*bit+(r>bit?r-bit:0));
        s+=(seed&bit?n-ones:ones)<<b;
    }
    return s;
}
#else
static inline U temporary(U v,U n,int arena) {
    U *a;
    if(arena) {
        a=pool+1;
        memset(a,0,n*sizeof(U));
        pool[0]=n;
    } else {
#ifdef TUNED
        static U storage[64];
        a=storage;
        memset(a,0,n*sizeof(U));
#else
        a=calloc(n,sizeof(U));
        if(!a)exit(77);
#endif
        ++allocations;
    }
    a[0]=v;
    U result=a[0]+a[n-1];
    if(!arena) {
#ifndef TUNED
        free(a);
#endif
        ++releases;
    }
    return result;
}
#endif
static inline U batch(U seed,U n,int array,int arena) {
    U s=seed;
#ifdef FOLDED
    if(!array)s=range_sum(n,seed);
    else for(U i=0;i<n;i++)s+=data[i]^seed;
    if(arena) {
        memset(pool+1,0,39*sizeof(U));
        pool[0]=8+((n-1)&31);
        pool[1]=(array?data[n-1]:n-1)^seed;
    } else {
        allocations+=n;
        releases+=n;
    }
#else
    for(U i=0;i<n;i++)s+=temporary((array?data[i]:i)^seed,8+(i&31),arena);
#endif
    return s;
}
static int load(void *dst,size_t n) {
    size_t pos=0;
    while(pos<n) {
        ssize_t r=read(0,(uint8_t*)dst+pos,n-pos);
        if(!r && !pos)return 0;
        if(r<=0)exit(65);
        pos+=(size_t)r;
    }
    return 1;
}
int main(void) {
    if(!load(data,sizeof data) || write(1,"\1",1)!=1)return 65;
    uint8_t req[9];
    while(load(req,9)) {
        U op=req[0],seed,n;
        memcpy(&seed,req+1,4);
        memcpy(&n,req+5,4);
        if(!op||op>6||n<32||((op==3||op==4)&&n>SIZE/4))return 65;
        U s=seed;
        switch(op) {
        case 1:s=batch(seed,n,0,0);break;
        case 2:s=batch(seed,n,0,1);break;
        case 3:s=batch(seed,n,1,0);break;
        case 4:s=batch(seed,n,1,1);break;
        case 5:s=allocations==releases?allocations:UINT32_MAX;break;
        case 6:for(U i=0;i<65;i++)s=s*31+pool[i];break;
        }
        printf("%u\n",s);
        fflush(stdout);
    }
    return 0;
}
