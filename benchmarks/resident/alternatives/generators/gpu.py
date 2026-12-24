import subprocess
from cwrap import template
from sweep import t
import json
metal='''#include <metal_stdlib>
using namespace metal;
kernel void hist(device const uchar* raw [[buffer(0)]],
                 device uint* outputs [[buffer(1)]],
                 uint k [[thread_position_in_threadgroup]],
                 uint size [[threads_per_threadgroup]],
                 uint j [[threadgroup_position_in_grid]]) {
    threadgroup atomic_uint all[SPLIT*256];
    device uint *job=outputs+j*288;
    uint lo=job[256],hi=job[257];
    for(uint i=k; i<SPLIT*256; i+=size)
        atomic_store_explicit(all+i,0u,memory_order_relaxed);
    threadgroup_barrier(mem_flags::mem_threadgroup);
    uint stripe=(k&(SPLIT-1u))*256;
    threadgroup atomic_uint *h=all+stripe;
    uint p=min(hi,(lo+15u)&~15u);
    if(lo+k<p)
        atomic_fetch_add_explicit(h+raw[lo+k],1u,memory_order_relaxed);
    uint end=p+((hi-p)&~15u);
    device const uchar* ptr=raw+p;
    for(uint i=p+k*16;i<end;i+=size*16) {
        uint4 w=*reinterpret_cast<device const uint4 *>(raw+i);
        #pragma unroll
        for(uint d=0;d<4;d++) {
            uint x=w[d];
            #pragma unroll
            for(uint b=0;b<4;b++) {
                uint val=(x>>(8*b))&255;
                atomic_fetch_add_explicit(h+val,1u,memory_order_relaxed);
            }
        }
    }
    if(end+k<hi)
        atomic_fetch_add_explicit(h+raw[end+k],1u,memory_order_relaxed);
    threadgroup_barrier(mem_flags::mem_threadgroup);
    for(uint i=k;i<256;i+=size) {
        uint sum=0;
        #pragma unroll
        for(uint l=0;l<SPLIT;l++)
            sum+=atomic_load_explicit(all+256*l+i,memory_order_relaxed);
        job[i]=sum;
    }
}
'''
inc='''#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#include <stdio.h>
#include <time.h>
static double now(void){return clock_gettime_nsec_np(CLOCK_UPTIME_RAW)*1e-6;}
'''
start='''int main(void){ @autoreleasepool{
    double t0=now();
    id<MTLDevice> d=MTLCreateSystemDefaultDevice();
    if(!d)return 2;
    double t1=now();
    NSError *e=nil;
    id<MTLLibrary> l=[d newLibraryWithSource:@SHADER options:nil error:&e];
    if(!l){NSLog(@"%@",e);return 3;}
    id<MTLComputePipelineState> ps=[d newComputePipelineStateWithFunction:[l newFunctionWithName:@"hist"] error:&e];
    if(!ps){NSLog(@"%@",e);return 4;}
    id<MTLCommandQueue> q=[d newCommandQueue];
    double t2=now();
    size_t n=(bytes/CHUNK+members)*sizeof(struct job);
    id<MTLBuffer> buf=[d newBufferWithLength:n options:MTLResourceStorageModeShared];
    if(!buf)return 5;
    _Static_assert(sizeof(struct job)==1152,"stride");
    struct job *jobs=buf.contents;
'''
mid='''    double t3=now();
    id<MTLBuffer> a=[d newBufferWithBytesNoCopy:(void*)data length:bytes options:MTLResourceStorageModeShared deallocator:nil];
    if(!a)return 6;
    id<MTLCommandBuffer> cb=[q commandBuffer];
    id<MTLComputeCommandEncoder> enc=[cb computeCommandEncoder];
    [enc setComputePipelineState:ps];
    [enc setBuffer:a offset:0 atIndex:0];
    [enc setBuffer:buf offset:0 atIndex:1];
    [enc dispatchThreadgroups:MTLSizeMake(tasks,1,1) threadsPerThreadgroup:MTLSizeMake(LANES,1,1)];
    [enc endEncoding];
    [cb commit];
    double t4=now();
    [cb waitUntilCompleted];
    double t5=now();
    if(cb.status!=MTLCommandBufferStatusCompleted){NSLog(@"%@",cb.error);return 7;}
    #if DETAILED
    fprintf(stderr,"device %.3f pipeline %.3f setup %.3f commit %.3f wait %.3f gpu %.3f totd %.3f\\n",t1-t0,t2-t1,t3-t2,t4-t3,t5-t4,1000*(cb.GPUEndTime-cb.GPUStartTime),t5-t0);
    #else
    (void)t0;(void)t1;(void)t2;(void)t3;(void)t4;(void)t5;
    #endif
'''


def gen(name='gpu',split=8,lanes=256,bits=17,verbose=True,shader=metal):
    s=inc+template[:template.index('static struct job jobs[')]
    s+=start.replace('SHADER',json.dumps(shader.replace('SPLIT',str(split))))
    s+=template[template.index('    if (!transfer(0,header'):template.index('#if PARALLEL\n')].replace('MAP_PRIVATE','MAP_SHARED')
    s+=mid.replace('LANES',str(lanes))
    s+=template[template.index('    for (unsigned i=0; i<tasks; ++i) {'):]+ '}\n'
    f=t/(name+'.m');f.write_text(s)
    subprocess.run(['clang','-mcpu=native','-fobjc-arc','-framework','Foundation','-framework','Metal','-O3','-flto','-Wall','-Wextra','-Werror','-DIO=2',f'-DDETAILED={int(verbose)}',f'-DCHUNK={1<<bits}',f,'-o',t/name],check=True)
