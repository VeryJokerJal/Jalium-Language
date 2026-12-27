#pragma once
// Window instances own their mappings independently of the fixed event
// arena. Free an outstanding block even after a scene trap or forced close.
#if !defined(_WIN32)
#include <sys/mman.h>
#endif
namespace ui::dynamic {
static inline void* page_map(void*,size_t bytes){
#if defined(_WIN32)
    return VirtualAlloc(nullptr,bytes,MEM_RESERVE|MEM_COMMIT,PAGE_READWRITE);
#else
    void* p=mmap(nullptr,bytes,PROT_READ|PROT_WRITE,MAP_PRIVATE|MAP_ANONYMOUS,-1,0);
    return p==MAP_FAILED?nullptr:p;
#endif
}
static inline void page_drop(void*,void* p,size_t bytes){
#if defined(_WIN32)
    (void)bytes;
    VirtualFree(p,0,MEM_RELEASE);
#else
    munmap(p,bytes);
#endif
}
static inline void byte_move(Byte* dst,const Byte* src,size_t n){std::memmove(dst,src,n);}
static inline void byte_fill(Byte* dst,Byte value,size_t n){std::memset(dst,value,n);}
#include "../../tools/host/heap.h"

struct Heap {
    HState state{};
    U call(U op,U cmd,Byte* bytes,U n){
        return heap_dispatch(&state,nullptr,op,cmd,bytes,n);
    }
    ~Heap(){
        if(!state.items)return;
        for(U i=1;i<state.slots;++i){
            auto& item=state.items[i];
            if(item.bytes)page_drop(nullptr,item.bytes,item.length);
        }
        page_drop(nullptr,state.items,size_t(state.slots)*sizeof(HBlock));
    }
};
}
