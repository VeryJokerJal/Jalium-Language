// Private leaf called by the native Jalium dispatcher. Build once with
// tools/host/encode.py. No libc, dynamic linker or guest pointers in packets.
typedef unsigned long long Word;
typedef unsigned char Byte;
#define INLINE static inline __attribute__((always_inline))

#ifdef WIN
#if defined(__x86_64__)
#define CALL __attribute__((ms_abi))
#else
#define CALL
#endif
typedef void *(CALL *Map)(void*,Word,unsigned,unsigned);
typedef int (CALL *Drop)(void*,Word,unsigned);
INLINE void *page_map(void *api,Word n){
    return (*(Map*)((Byte*)api+744))(0,n,0x3000,4);
}
INLINE void page_drop(void *api,void *p,Word n){
    (void)n;
    (*(Drop*)((Byte*)api+752))(p,0,0x8000);
}
#else
#ifdef MAC
#define FLAGS 0x1002
#define MAP_ID 197
#define DROP_ID 73
#else
#define FLAGS 0x22
#ifdef __aarch64__
#define MAP_ID 222
#define DROP_ID 215
#else
#define MAP_ID 9
#define DROP_ID 11
#endif
#endif
INLINE void *kernel(Word id,Word ptr,Word n){
#ifdef __aarch64__
    register Word a __asm__("x0")=ptr,b __asm__("x1")=n,c __asm__("x2")=3,
        d __asm__("x3")=FLAGS,e __asm__("x4")=(Word)-1,f __asm__("x5")=0;
#ifdef MAC
    register Word number __asm__("x16")=id;
    __asm__ volatile("svc #0x80\n csel x0,xzr,x0,cs"
#else
    register Word number __asm__("x8")=id;
    __asm__ volatile("svc #0"
#endif
        :"+r"(a),"+r"(b):"r"(c),"r"(d),"r"(e),"r"(f),"r"(number):"memory","cc");
#else
    register Word d __asm__("r10")=FLAGS,e __asm__("r8")=(Word)-1,f __asm__("r9")=0;
    Word a;
#ifdef MAC
    id+=0x2000000;
    __asm__ volatile("syscall\n jnc 1f\n xor %%eax,%%eax\n 1:"
#else
    __asm__ volatile("syscall"
#endif
        :"=a"(a):"a"(id),"D"(ptr),"S"(n),"d"((Word)3),"r"(d),"r"(e),"r"(f):"rcx","r11","cc","memory");
#endif
    return a>=(Word)-4095?0:(void*)a;
}
INLINE void *page_map(void *api,Word n){(void)api;return kernel(MAP_ID,0,n);}
INLINE void page_drop(void *api,void *p,Word n){(void)api;kernel(DROP_ID,(Word)p,n);}
#endif

INLINE void byte_move(Byte *dst,const Byte *src,Word n){
    if((Word)dst>(Word)src&&(Word)dst-(Word)src<n){
        while(n){--n;dst[n]=src[n];}
    }else{
#if defined(__x86_64__)
        __asm__ volatile("rep movsb":"+S"(src),"+D"(dst),"+c"(n)::"memory");
#else
        while(n>=8){
            Word value;__builtin_memcpy(&value,src,8);__builtin_memcpy(dst,&value,8);
            dst+=8;src+=8;n-=8;
        }
        while(n--)*dst++=*src++;
#endif
    }
}
INLINE void byte_fill(Byte *dst,Byte value,Word n){
#ifdef __x86_64__
    __asm__ volatile("rep stosb":"+D"(dst),"+c"(n):"a"(value):"memory");
#else
    while(n--)*dst++=value;
#endif
}
#include "heap.h"
unsigned heap(unsigned cmd,Byte *p,unsigned size,unsigned op,void *api,HState *s){
    return heap_dispatch(s,api,op,cmd,p,size);
}
