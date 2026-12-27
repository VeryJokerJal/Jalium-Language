// Typed D3D12 command bindings for ui/render/windows.jal. A command context
// is borrowed for one submission, including a synchronous headless readback.
#pragma once
struct DxCommands {
    Device& g;
    ui::Scene& source;
    FrameTrace* trace;
    const videoUi::Frame* video=nullptr;
    UINT index=0;
    U clearedQuad=UINT_MAX;
    bool syncDrag=false;
    Device::Slot& slot(){return g.slots[index];}
    ID3D12Resource* target(){return g.targets[index].Get();}
    void barrier(ID3D12Resource* res,D3D12_RESOURCE_STATES before,D3D12_RESOURCE_STATES after){
        auto b=transition(res,before,after);
        g.list->ResourceBarrier(1,&b);
    }
};
static DxCommands& dx(uint64_t token){return *reinterpret_cast<DxCommands*>(token);}

void dxViewport(uint64_t token,U w,U h,U cw,U ch){
    auto& g=dx(token).g;
    if(g.capacityW!=cw||g.capacityH!=ch){
        g.wait();
        for(auto& target:g.targets)target.Reset();
        check(g.chain->ResizeBuffers(2,cw,ch,format,g.chainFlags));
        g.capacityW=cw;g.capacityH=ch;
    }
    if(!g.targets[0]){
        for(U i=0;i<2;++i){
            check(g.chain->GetBuffer(i,IID_PPV_ARGS(&g.targets[i])));
            g.device->CreateRenderTargetView(g.targets[i].Get(),nullptr,g.view(i));
        }
    }
    if(!g.fixedPixels)check(g.chain->SetSourceSize(w,h));
    g.width=w;g.height=h;
}
void dxBegin(uint64_t token,bool offscreen){
    auto& frame=dx(token);
    auto& g=frame.g;
    if(!offscreen)frame.index=g.chain->GetCurrentBackBufferIndex();
    auto& slot=frame.slot();
    g.wait(slot.submitted);
    slot.storage.Reset();
    if(!frame.video&&slot.video.capacity)slot.video.reset();
    g.allocator=slot.commands.Get();
    check(g.allocator->Reset());
    check(g.list->Reset(g.allocator,offscreen?nullptr:g.pipeline.Get()));
    if(!offscreen&&!g.atlas)g.uploadGlyphs(frame.source.atlas.data());
}
void dxClear(uint64_t token,bool filtered){
    auto& frame=dx(token);
    auto c=frame.source.background;
    float clear[]={c.r,c.g,c.b,c.a};
    frame.barrier(frame.target(),D3D12_RESOURCE_STATE_PRESENT,D3D12_RESOURCE_STATE_RENDER_TARGET);
    frame.g.list->ClearRenderTargetView(frame.g.view(frame.index),clear,0,nullptr);
    if(filtered)frame.barrier(frame.target(),D3D12_RESOURCE_STATE_RENDER_TARGET,D3D12_RESOURCE_STATE_PRESENT);
}
void dxCompute(uint64_t token){
    auto& f=dx(token);auto& g=f.g;auto& plan=f.source.plan;
    if(!g.fxPipeline)g.createEffects();
    g.reserve(g.pixels,plan.storageBytes(),false);
    g.stageUpload(f.slot().args,plan.args.data(),U(plan.args.size()*4));
    g.list->SetPipelineState(g.fxPipeline.Get());
    g.list->SetComputeRootSignature(g.fxRoot.Get());
    g.list->SetComputeRootShaderResourceView(0,f.slot().args.buffer->GetGPUVirtualAddress());
    g.list->SetComputeRootUnorderedAccessView(1,g.pixels->GetGPUVirtualAddress());
}
void dxDispatch(uint64_t token,U offset,U nx,U ny){
    auto& g=dx(token).g;
    g.list->SetComputeRoot32BitConstant(2,offset,0);
    g.list->Dispatch(nx,ny,1);
    D3D12_RESOURCE_BARRIER b{};
    b.Type=D3D12_RESOURCE_BARRIER_TYPE_UAV;b.UAV.pResource=g.pixels.Get();
    g.list->ResourceBarrier(1,&b);
}
void dxCopy(uint64_t token,bool offscreen,bool written){
    auto& f=dx(token);auto& g=f.g;auto& plan=f.source.plan;
    if(!g.pixels)check(E_FAIL);
    f.slot().storage=g.pixels;
    if(written)f.barrier(g.pixels.Get(),D3D12_RESOURCE_STATE_UNORDERED_ACCESS,D3D12_RESOURCE_STATE_COPY_SOURCE);
    if(offscreen){
        g.reserve(g.readback,plan.planeBytes(),true);
        g.list->CopyBufferRegion(g.readback.Get(),0,g.pixels.Get(),plan.resultOffset(),plan.planeBytes());
        return;
    }
    f.barrier(f.target(),D3D12_RESOURCE_STATE_PRESENT,D3D12_RESOURCE_STATE_COPY_DEST);
    D3D12_TEXTURE_COPY_LOCATION dst{},src{};
    dst.pResource=f.target();dst.Type=D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
    src.pResource=g.pixels.Get();src.Type=D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
    src.PlacedFootprint.Offset=plan.resultOffset();
    src.PlacedFootprint.Footprint={format,plan.width,plan.height,1,plan.pitch*4};
    g.list->CopyTextureRegion(&dst,0,0,0,&src,nullptr);
    f.barrier(f.target(),D3D12_RESOURCE_STATE_COPY_DEST,D3D12_RESOURCE_STATE_RENDER_TARGET);
    g.list->SetPipelineState(g.pipeline.Get());
}
void dxTarget(uint64_t token){
    auto& f=dx(token);auto& g=f.g;
    auto handle=g.view(f.index);
    g.list->OMSetRenderTargets(1,&handle,FALSE,nullptr);
    D3D12_VIEWPORT vp{0,0,float(g.width),float(g.height),0,1};
    D3D12_RECT clip{0,0,LONG(g.width),LONG(g.height)};
    g.list->RSSetViewports(1,&vp);g.list->RSSetScissorRects(1,&clip);
    g.list->SetGraphicsRootSignature(g.root.Get());
    ID3D12DescriptorHeap* heaps[]={g.srv.Get()};
    g.list->SetDescriptorHeaps(1,heaps);
    const float scale[]={2.f/g.width,-2.f/g.height};
    g.list->SetGraphicsRoot32BitConstants(1,2,scale,0);
    g.list->IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
}
// The swap-chain clear can already be the largest panel's entire fill.
// Look for one such draw in the first part of the batch. Bound both scans
// even for plots with thousands of instances. Never reorder the other quads.
static U clearedBackground(const std::vector<ui::Quad>& quads,const ui::Color& bg){
    if(bg.a!=1.f)return UINT_MAX;
    U candidate=UINT_MAX;
    float area=65536.f;
    for(U i=0;i<quads.size()&&i<512;++i){
        const auto& q=quads[i];
        const auto& b=q.visible;
        float pixels=(b.r-b.l)*(b.b-b.t);
        if(pixels<=area||q.slot||q.radius!=0.f||memcmp(&bg,&q.top,sizeof bg)||memcmp(&bg,&q.bottom,sizeof bg))continue;
        if(b.l!=std::floor(b.l)||b.t!=std::floor(b.t)||b.r!=std::floor(b.r)||b.b!=std::floor(b.b))continue;
        area=pixels;
        candidate=i;
    }
    if(candidate==UINT_MAX)return candidate;
    const auto& b=quads[candidate].visible;
    for(U i=0;i<candidate;++i){
        const auto& p=quads[i].visible;
        if(p.l<b.r&&p.t<b.b&&b.l<p.r&&b.t<p.b)return UINT_MAX;
    }
    return candidate;
}
void dxBind(uint64_t token,bool text){
    auto& f=dx(token);auto& g=f.g;
    auto gpu=g.srv->GetGPUDescriptorHandleForHeapStart();
    if(text){
        if(f.trace)f.trace->drawn=FrameTrace::now();
        auto step=g.device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
        if(!g.masks){
            g.masks=g.resource(0,GlyphAtlas::side);
            auto cpu=g.srv->GetCPUDescriptorHandleForHeapStart();cpu.ptr+=step;
            g.device->CreateShaderResourceView(g.masks.Get(),nullptr,cpu);
        }
        gpu.ptr+=step;
        const auto& masks=g.overlay->atlas.uploads;
        g.stageUpload(f.slot().masks,masks.data(),U(masks.size()));
    }
    g.list->SetGraphicsRootDescriptorTable(0,gpu);
    const auto& quads=text?g.overlay->atlas.quads:f.source.instances;
    // Only the unfiltered geometry pass follows dxClear directly.
    f.clearedQuad=text?UINT_MAX:clearedBackground(quads,f.source.background);
    if(quads.empty())return;
    auto& vb=text?f.slot().ink:f.slot().instances;
    U bytes=U(quads.size()*sizeof(ui::Quad));
    g.stageUpload(vb,quads.data(),bytes);
    D3D12_VERTEX_BUFFER_VIEW view{vb.buffer->GetGPUVirtualAddress(),bytes,sizeof(ui::Quad)};
    g.list->IASetVertexBuffers(0,1,&view);
}
U dxMasks(uint64_t token,U index){
    auto& f=dx(token);auto& g=f.g;
    const auto& batch=g.overlay->atlas.batches.at(index);
    if(batch.width){
        if(g.maskReady)f.barrier(g.masks.Get(),D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,D3D12_RESOURCE_STATE_COPY_DEST);
        D3D12_TEXTURE_COPY_LOCATION dst{},src{};
        dst.pResource=g.masks.Get();dst.Type=D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
        src.pResource=f.slot().masks.buffer.Get();src.Type=D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
        src.PlacedFootprint.Offset=batch.offset;
        src.PlacedFootprint.Footprint={DXGI_FORMAT_R8_UNORM,batch.width,batch.height,1,batch.pitch};
        g.list->CopyTextureRegion(&dst,batch.x,batch.y,0,&src,nullptr);
    }
    if(batch.width||!g.maskReady){
        f.barrier(g.masks.Get(),D3D12_RESOURCE_STATE_COPY_DEST,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        g.maskReady=true;
    }
    return batch.end;
}
void dxDraw(uint64_t token,U first,U count){
    auto& f=dx(token);
    U skip=f.clearedQuad;
    if(skip>=first&&skip-first<count){
        if(skip>first)f.g.list->DrawInstanced(4,skip-first,0,first);
        count-=skip-first+1;
        first=skip+1;
    }
    if(count)f.g.list->DrawInstanced(4,count,0,first);
}
void dxVideo(uint64_t token,U x,U y,U w,U h){
    auto& f=dx(token);
    const auto& image=*f.video;
    if(w!=image.width||h!=image.height||w>f.g.width||h>f.g.height||
       x>f.g.width-w||y>f.g.height-h||image.rgba.size()!=image.pitch*h)return;
    auto& upload=f.slot().video;
    f.g.stageUpload(upload,image.rgba.data(),U(image.rgba.size()));
    D3D12_TEXTURE_COPY_LOCATION dst{},src{};
    dst.pResource=f.target();dst.Type=D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
    src.pResource=upload.buffer.Get();src.Type=D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
    src.PlacedFootprint.Footprint={format,w,h,1,image.pitch};
    f.barrier(f.target(),D3D12_RESOURCE_STATE_RENDER_TARGET,D3D12_RESOURCE_STATE_COPY_DEST);
    f.g.list->CopyTextureRegion(&dst,x,y,0,&src,nullptr);
    f.barrier(f.target(),D3D12_RESOURCE_STATE_COPY_DEST,D3D12_RESOURCE_STATE_RENDER_TARGET);
}
void dxSubmit(uint64_t token,bool offscreen){
    auto& f=dx(token);
    if(!offscreen)f.barrier(f.target(),D3D12_RESOURCE_STATE_RENDER_TARGET,D3D12_RESOURCE_STATE_PRESENT);
    f.g.submit(!offscreen);
}
U dxPresent(uint64_t token,U interval){
    auto& f=dx(token);auto& g=f.g;
    if(g.fixedPixels&&!g.composition&&memcmp(&g.letterbox,&f.source.background,sizeof(ui::Color))){
        auto c=g.letterbox=f.source.background;
        DXGI_RGBA fill{c.r,c.g,c.b,1.f};
        g.chain->SetBackgroundColor(&fill);
    }
    if(f.trace){
        f.trace->text=FrameTrace::now();
        if(!f.trace->drawn)f.trace->drawn=f.trace->text;
    }
    auto hr=g.chain->Present(f.syncDrag?1:interval,0);
    check(g.queue->Signal(g.fence.Get(),++g.serial));
    f.slot().submitted=g.serial;
    check(hr);
    return U(hr);
}
static HRESULT submitFrame(Device& device,ui::Scene& source,FrameTrace* trace,bool sizing,bool offscreen,
                           const videoUi::Frame* video=nullptr,bool syncDrag=false){
    DxCommands commands{device,source,trace,video};
    commands.syncDrag=syncDrag;
    U batches=source.controls.empty()||!device.overlay?0:U(device.overlay->atlas.batches.size());
    apiFailure=S_OK;
    auto result=jalUiPresent(source.arena.get(),reinterpret_cast<uint64_t>(&commands),offscreen,
        sizing,device.fixedPixels,source.filtered(),batches,video?video->stream:0,video?video->width|(video->height<<16):0);
    if(jal_last_status())throw FAILED(apiFailure)?apiFailure:E_FAIL;
    return HRESULT(result);
}
