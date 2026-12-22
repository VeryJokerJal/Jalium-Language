#pragma once
#include "replay.hpp"
#include "system-font.hpp"
// Retain buffers until the submitting command has completed. A new encoder
// boundary between passes gives Metal explicit tracked producer/consumer order.
struct MetalEffects {
    id<MTLComputePipelineState> kernel=nil;
    id<MTLBuffer> args=nil,pixels=nil;
    bool encode(id<MTLCommandBuffer> cmd,NSString* folder,const ui::ComputePlan& plan,bool readback){
        auto device=cmd.device;
        if(!kernel){
            ui::PipelineTimer timer;
            NSError* error=nil;
            NSString* file=[folder stringByAppendingPathComponent:@"materials.inc"];
            NSString* source=[NSString stringWithContentsOfFile:file encoding:NSUTF8StringEncoding error:&error];
            auto lib=source?[device newLibraryWithSource:source options:nil error:&error]:nil;
            if(lib)kernel=[device newComputePipelineStateWithFunction:[lib newFunctionWithName:@"materials"] error:&error];
            if(!kernel){
                fprintf(stderr,"Metal materials: %s\n",error.localizedDescription.UTF8String);
                return false;
            }
            timer.ready("Metal");
        }
        if(plan.jobs.empty())return pixels!=nil;
        NSUInteger length=plan.args.size()*4;
        if(!args||args.length<length)args=[device newBufferWithLength:length options:MTLResourceStorageModeShared];
        if(!pixels||pixels.length<plan.storageBytes()||pixels.length>plan.storageBytes()*2ull)
            pixels=[device newBufferWithLength:plan.storageBytes()
                    options:readback?MTLResourceStorageModeShared:MTLResourceStorageModePrivate];
        if(!pixels||!args)return false;
        memcpy(args.contents,plan.args.data(),length);
        for(auto offset:plan.jobs){
            auto encoder=[cmd computeCommandEncoder];
            if(!encoder)return false;
            [encoder setComputePipelineState:kernel];
            [encoder setBuffer:args offset:0 atIndex:0];
            [encoder setBuffer:pixels offset:0 atIndex:1];
            [encoder setBytes:&offset length:4 atIndex:2];
            [encoder dispatchThreadgroups:MTLSizeMake((plan.args[offset+2]+7)/8,(plan.args[offset+3]+7)/8,1)
                 threadsPerThreadgroup:MTLSizeMake(8,8,1)];
            [encoder endEncoding];
        }
        return true;
    }
    bool draw(ui::Scene& scene,id<MTLCommandBuffer> cmd,NSString* folder,id<MTLTexture> target){
        auto& plan=scene.plan;
        if(!plan.build(*scene.recording,scene.atlas.data(),true)||!encode(cmd,folder,plan,false))return false;
        auto blit=[cmd blitCommandEncoder];
        if(!blit)return false;
        [blit copyFromBuffer:pixels sourceOffset:plan.resultOffset() sourceBytesPerRow:plan.pitch*4
               sourceBytesPerImage:plan.planeBytes() sourceSize:MTLSizeMake(plan.width,plan.height,1)
               toTexture:target destinationSlice:0 destinationLevel:0 destinationOrigin:MTLOriginMake(0,0,0)];
        [blit endEncoding];
        return true;
    }
};
static int offscreen(NSString* folder,const char* input,const char* output){
    auto device=MTLCreateSystemDefaultDevice();
    auto queue=[device newCommandQueue];
    ui::Scene scene;
    if(!queue||!systemGlyphs(scene))return 69;
    MetalEffects fx;
    return ui::replayFile(scene,fopen(input,"rb"),fopen(output,"w+b"),[&](const ui::ComputePlan& plan)->const ui::Byte*{
        @autoreleasepool {
            auto cmd=[queue commandBuffer];
            if(!fx.encode(cmd,folder,plan,true))return nullptr;
            [cmd commit];[cmd waitUntilCompleted];
            if(cmd.error){fprintf(stderr,"%s\n",cmd.error.localizedDescription.UTF8String);return nullptr;}
            return (const ui::Byte*)fx.pixels.contents+plan.resultOffset();
        }
    });
}
