#pragma once
#include <dcomp.h>
// DXBC is generated at toolchain build time. Never compile user input at
// window creation. Bound allocations and reject truncated containers early.
static std::vector<ui::Byte> bytecode(const wchar_t* name){
    auto read=[&]()->std::vector<ui::Byte>{
        std::unique_ptr<FILE,decltype(&fclose)> file(_wfopen((folder+name).c_str(),L"rb"),&fclose);
        if(!file||fseek(file.get(),0,SEEK_END))return {};
        long n=ftell(file.get());
        if(n<32||n>4*1024*1024||fseek(file.get(),0,SEEK_SET))return {};
        std::vector<ui::Byte> data(n);
        if(fread(data.data(),1,n,file.get())!=size_t(n)||memcmp(data.data(),"DXBC",4))return {};
        U length=0;
        memcpy(&length,data.data()+24,4);
        if(length!=data.size())return {};
        return data;
    };
    auto data=linked.image?linked.shader(name):read();
    if(data.empty()){
        fprintf(stderr,"DirectX 12: missing or invalid %ls. Restore the matching UI package.\n",name);
        throw E_FAIL;
    }
    return data;
}
static constexpr auto format=DXGI_FORMAT_R8G8B8A8_UNORM;
static D3D12_RESOURCE_BARRIER transition(ID3D12Resource* resource,D3D12_RESOURCE_STATES from,D3D12_RESOURCE_STATES to){
    D3D12_RESOURCE_BARRIER b{};
    b.Type=D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;
    b.Transition={resource,D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES,from,to};
    return b;
}
#include "windows-text.hpp"
// Optional per-stage CPU timings. Capture the first timestamp in the window
// callback and write one record after Present, off the input thread.
struct FrameTrace {
    using Time=long long;
    Time start{},queued{},taken{},received{},decoded{},drawn{},text{};
    Time updated{};
    U action{};
    bool animation{},drag{};
    static Time now(){
        using namespace std::chrono;
        return duration_cast<microseconds>(steady_clock::now().time_since_epoch()).count();
    }
    static bool enabled(){
        static const bool on=std::getenv("JALIUM_UI_TRACE")!=nullptr;
        return on;
    }
    void finish(UINT64 version,U w,U h)const{
        Time end=now();
        fprintf(stderr,"Jalium %s version=%llu size=%ux%u present_us=%lld "
            "ui_us=%lld queue_us=%lld scene_us=%lld decode_us=%lld draw_us=%lld text_us=%lld flip_us=%lld "
            "total_us=%lld action=%u update_us=%lld\n",
            action?"action":animation?"animation":drag?"drag":"resize",version,w,h,end,queued-start,taken-queued,received-taken,decoded-received,
            drawn-decoded,text-drawn,end-text,end-start,action,updated?updated-start:0);
        fflush(stderr);
    }
};
#include "windows-adapter.hpp"
struct Device {
    // Only read by the window owner after the worker publishes a failure.
    const wchar_t* stage=nullptr;
    UINT vendorId{},deviceId{};
    bool directDisplay=false;
    FrameTrace::Time adapterTime{},createdTime{},deviceTime{},queueTime{},surfaceTime{};
    ComPtr<ID3D12Device> device;
    ComPtr<ID3D12CommandQueue> queue;
    // Only reuse an upload region and allocator after its own back buffer
    // has retired. The intermediate compute surfaces remain shared.
    struct Upload {
        ComPtr<ID3D12Resource> buffer;
        void* mapped=nullptr;
        U capacity=0;
        void reset(){
            if(mapped)buffer->Unmap(0,nullptr);
            mapped=nullptr;capacity=0;
            buffer.Reset();
        }
        ~Upload(){reset();}
    };
    struct Slot {
        ComPtr<ID3D12CommandAllocator> commands;
        Upload instances,ink,masks,args,video;
        // A resize may have already replaced the shared UAV by the time
        // this submission retires. Keep the previous allocation alive.
        ComPtr<ID3D12Resource> storage;
        UINT64 submitted=0;
    } slots[2];
    ID3D12CommandAllocator* allocator=nullptr;
    ComPtr<ID3D12GraphicsCommandList> list;
    ComPtr<ID3D12Fence> fence;
    ComPtr<IDXGISwapChain3> chain;
    UINT chainFlags=0;
    HANDLE frameReady=nullptr;
    ComPtr<IDCompositionDevice> composition;
    ComPtr<IDCompositionTarget> compositionTarget;
    ComPtr<IDCompositionVisual> visual;
    std::atomic<bool> fixedPixels{false};
    ui::Color letterbox{};
    std::unique_ptr<WindowText> overlay;
    ComPtr<ID3D12DescriptorHeap> rtv,srv;
    ComPtr<ID3D12Resource> targets[2],atlas,masks;
    ComPtr<ID3D12RootSignature> root;
    ComPtr<ID3D12PipelineState> pipeline;
    UINT64 serial=0;
    HANDLE event=nullptr;
    U width=0,height=0,capacityW=0,capacityH=0;
    bool maskReady=false;
    ~Device(){
        if(frameReady)CloseHandle(frameReady);
        if(event){
            if(serial&&fence->GetCompletedValue()<serial&&SUCCEEDED(fence->SetEventOnCompletion(serial,event)))
                WaitForSingleObject(event,5000);
            CloseHandle(event);
        }
    }
    D3D12_CPU_DESCRIPTOR_HANDLE view(U i) {
        auto handle=rtv->GetCPUDescriptorHandleForHeapStart();
        handle.ptr+=i*device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_RTV);
        return handle;
    }
    void submit(bool display=false){
        check(list->Close());
        ID3D12CommandList* commands[]={list.Get()};
        queue->ExecuteCommandLists(1,commands);
        if(display&&chain)return;
        check(queue->Signal(fence.Get(),++serial));
        wait();
    }
    void wait(){wait(serial);}
    void wait(UINT64 ticket){
        auto done=fence->GetCompletedValue();
        if(done==UINT64_MAX)check(device->GetDeviceRemovedReason());
        if(done<ticket){
            check(fence->SetEventOnCompletion(ticket,event));
            if(WaitForSingleObject(event,5000)!=WAIT_OBJECT_0)throw DXGI_ERROR_DEVICE_HUNG;
            check(device->GetDeviceRemovedReason());
        }
    }
    ComPtr<ID3D12Resource> resource(U size,U side=0){
        D3D12_HEAP_PROPERTIES heap{};
        heap.Type=side?D3D12_HEAP_TYPE_DEFAULT:D3D12_HEAP_TYPE_UPLOAD;
        heap.CreationNodeMask=heap.VisibleNodeMask=1;
        D3D12_RESOURCE_DESC d{};
        d.Dimension=side?D3D12_RESOURCE_DIMENSION_TEXTURE2D:D3D12_RESOURCE_DIMENSION_BUFFER;
        d.Width=side?side:size;d.Height=side?side:1;d.DepthOrArraySize=1;d.MipLevels=1;
        d.Format=side?DXGI_FORMAT_R8_UNORM:DXGI_FORMAT_UNKNOWN;
        d.SampleDesc.Count=1;
        d.Layout=side?D3D12_TEXTURE_LAYOUT_UNKNOWN:D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
        ComPtr<ID3D12Resource> value;
        check(device->CreateCommittedResource(&heap,D3D12_HEAP_FLAG_NONE,&d,
            side?D3D12_RESOURCE_STATE_COPY_DEST:D3D12_RESOURCE_STATE_GENERIC_READ,nullptr,IID_PPV_ARGS(&value)));
        return value;
    }
    void stageUpload(Upload& store,const void* bytes,U length){
        if(store.capacity<length){
            store.reset();
            store.capacity=(length+65535)&~65535u;
            store.buffer=resource(store.capacity);
            D3D12_RANGE empty{0,0};
            check(store.buffer->Map(0,&empty,&store.mapped));
        }
        if(length)memcpy(store.mapped,bytes,length);
    }
    void createPipeline(){
        D3D12_DESCRIPTOR_RANGE range{D3D12_DESCRIPTOR_RANGE_TYPE_SRV,1,0,0,0};
        D3D12_ROOT_PARAMETER params[2]{};
        params[0].ParameterType=D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
        params[0].DescriptorTable={1,&range};params[0].ShaderVisibility=D3D12_SHADER_VISIBILITY_PIXEL;
        params[1].ParameterType=D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;
        params[1].Constants.Num32BitValues=2;params[1].ShaderVisibility=D3D12_SHADER_VISIBILITY_VERTEX;
        D3D12_STATIC_SAMPLER_DESC sampler{};
        sampler.Filter=D3D12_FILTER_MIN_MAG_MIP_LINEAR;
        sampler.AddressU=sampler.AddressV=sampler.AddressW=D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
        sampler.ComparisonFunc=D3D12_COMPARISON_FUNC_ALWAYS;sampler.MaxAnisotropy=1;
        sampler.ShaderVisibility=D3D12_SHADER_VISIBILITY_PIXEL;
        D3D12_ROOT_SIGNATURE_DESC signature{2,params,1,&sampler,D3D12_ROOT_SIGNATURE_FLAG_ALLOW_INPUT_ASSEMBLER_INPUT_LAYOUT};
        ComPtr<ID3DBlob> blob;
        check(D3D12SerializeRootSignature(&signature,D3D_ROOT_SIGNATURE_VERSION_1,&blob,nullptr));
        check(device->CreateRootSignature(0,blob->GetBufferPointer(),blob->GetBufferSize(),IID_PPV_ARGS(&root)));
        auto vs=bytecode(L"bay.vert.dxbc"),ps=bytecode(L"bay.frag.dxbc");
        constexpr auto lane=DXGI_FORMAT_R32G32B32A32_FLOAT;
        constexpr auto instance=D3D12_INPUT_CLASSIFICATION_PER_INSTANCE_DATA;
        using Q=ui::Quad;
        D3D12_INPUT_ELEMENT_DESC attrs[]={
            {"POSITION",0,lane,0,offsetof(Q,box),instance,1},
            {"TEXCOORD",0,lane,0,offsetof(Q,visible),instance,1},
            {"COLOR",0,lane,0,offsetof(Q,top),instance,1},
            {"COLOR",1,lane,0,offsetof(Q,bottom),instance,1},
            {"TEXCOORD",1,DXGI_FORMAT_R32_FLOAT,0,offsetof(Q,radius),instance,1},
            {"TEXCOORD",2,DXGI_FORMAT_R32_UINT,0,offsetof(Q,slot),instance,1}};
        D3D12_GRAPHICS_PIPELINE_STATE_DESC d{};
        d.InputLayout={attrs,UINT(std::size(attrs))};d.pRootSignature=root.Get();
        d.VS={vs.data(),vs.size()};d.PS={ps.data(),ps.size()};
        d.RasterizerState.FillMode=D3D12_FILL_MODE_SOLID;d.RasterizerState.CullMode=D3D12_CULL_MODE_NONE;
        d.RasterizerState.DepthClipEnable=TRUE;
        auto& b=d.BlendState.RenderTarget[0];
        b.BlendEnable=TRUE;b.SrcBlend=b.SrcBlendAlpha=D3D12_BLEND_ONE;
        b.DestBlend=D3D12_BLEND_INV_SRC1_COLOR;
        b.DestBlendAlpha=D3D12_BLEND_INV_SRC_ALPHA;
        b.BlendOp=b.BlendOpAlpha=D3D12_BLEND_OP_ADD;b.RenderTargetWriteMask=D3D12_COLOR_WRITE_ENABLE_ALL;
        d.SampleMask=UINT_MAX;d.SampleDesc.Count=1;d.NumRenderTargets=1;d.RTVFormats[0]=format;
        d.PrimitiveTopologyType=D3D12_PRIMITIVE_TOPOLOGY_TYPE_TRIANGLE;
        check(device->CreateGraphicsPipelineState(&d,IID_PPV_ARGS(&pipeline)));
    }
// A single queue orders writes to the retained UAV. Each back buffer owns
// its CPU uploads, so only headless readback waits for the current frame.
    ComPtr<ID3D12RootSignature> fxRoot;
    ComPtr<ID3D12PipelineState> fxPipeline;
    ComPtr<ID3D12Resource> pixels,readback;
    std::vector<ui::Byte> result;
    void createEffects(){
        ui::PipelineTimer timer;
        D3D12_ROOT_PARAMETER params[3]{};
        params[0].ParameterType=D3D12_ROOT_PARAMETER_TYPE_SRV;
        params[1].ParameterType=D3D12_ROOT_PARAMETER_TYPE_UAV;
        params[2].ParameterType=D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;
        params[2].Constants.Num32BitValues=1;
        D3D12_ROOT_SIGNATURE_DESC desc{3,params,0,nullptr,D3D12_ROOT_SIGNATURE_FLAG_NONE};
        ComPtr<ID3DBlob> sig;
        check(D3D12SerializeRootSignature(&desc,D3D_ROOT_SIGNATURE_VERSION_1,&sig,nullptr));
        check(device->CreateRootSignature(0,sig->GetBufferPointer(),sig->GetBufferSize(),IID_PPV_ARGS(&fxRoot)));
        auto cs=bytecode(L"materials.dxbc");
        D3D12_COMPUTE_PIPELINE_STATE_DESC p{};
        p.pRootSignature=fxRoot.Get();p.CS={cs.data(),cs.size()};
        check(device->CreateComputePipelineState(&p,IID_PPV_ARGS(&fxPipeline)));
        timer.ready("D3D12");
    }
    void reserve(ComPtr<ID3D12Resource>& store,U length,bool copy){
        if(store&&store->GetDesc().Width>=length&&store->GetDesc().Width<=length*2ull+262144)return;
        D3D12_HEAP_PROPERTIES heap{};
        heap.Type=copy?D3D12_HEAP_TYPE_READBACK:D3D12_HEAP_TYPE_DEFAULT;
        heap.CreationNodeMask=heap.VisibleNodeMask=1;
        D3D12_RESOURCE_DESC d{};
        d.Dimension=D3D12_RESOURCE_DIMENSION_BUFFER;
        d.Width=(UINT64(length)+262143)&~UINT64(262143);d.Height=d.DepthOrArraySize=d.MipLevels=d.SampleDesc.Count=1;
        d.Layout=D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
        if(!copy)d.Flags=D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS;
        store.Reset();
        check(device->CreateCommittedResource(&heap,D3D12_HEAP_FLAG_NONE,&d,
            copy?D3D12_RESOURCE_STATE_COPY_DEST:D3D12_RESOURCE_STATE_COMMON,nullptr,IID_PPV_ARGS(&store)));
    }
    const ui::Byte* mappedPixels(const ui::ComputePlan& plan){
        D3D12_RANGE range{0,plan.planeBytes()};
        void* data=nullptr;
        result.resize(plan.planeBytes());
        check(readback->Map(0,&range,&data));
        memcpy(result.data(),data,result.size());
        D3D12_RANGE empty{0,0};
        readback->Unmap(0,&empty);
        return result.data();
    }

    ComPtr<IDXGIFactory4> startDevice(bool windowed=false){
        stage=localized(L"DirectX 12 硬件设备初始化",L"DirectX 12 hardware device creation");
        display::DeviceStart start;
        DXGI_ADAPTER_DESC1 info{};
        if(windowed)directDisplay=start.tryDisplayDevice(device,info);
        auto& factory=start.factory;
        if(!factory)check(CreateDXGIFactory2(0,IID_PPV_ARGS(&factory)));
        HRESULT failure=DXGI_ERROR_UNSUPPORTED;
        for(UINT index=0;!device;++index){
            ComPtr<IDXGIAdapter1> adapter;
            // Use DXGI's system order. On hybrid systems a different GPU
            // may need a second driver for the display's presentation path.
            HRESULT result=factory->EnumAdapters1(index,&adapter);
            if(result==DXGI_ERROR_NOT_FOUND)break;
            check(result);
            if(FAILED(adapter->GetDesc1(&info))||(info.Flags&DXGI_ADAPTER_FLAG_SOFTWARE))continue;
            result=start.createDevice(adapter.Get(),device);
            if(FAILED(result)){failure=result;continue;}
        }
        if(!device)throw failure;
        vendorId=info.VendorId;deviceId=info.DeviceId;
        if(FrameTrace::enabled()){
            adapterTime=start.selected;
            createdTime=start.created;
            deviceTime=FrameTrace::now();
        }
        stage=localized(L"DirectX 12 命令队列初始化",L"DirectX 12 queue creation");
        D3D12_COMMAND_QUEUE_DESC q{};
        // Only the window's direct queue competes for an interactive time
        // slice. Leave offscreen work and unsupported drivers at normal.
        if(windowed){
            D3D12_FEATURE_DATA_COMMAND_QUEUE_PRIORITY priority{
                q.Type,D3D12_COMMAND_QUEUE_PRIORITY_HIGH,FALSE};
            if(SUCCEEDED(device->CheckFeatureSupport(D3D12_FEATURE_COMMAND_QUEUE_PRIORITY,&priority,sizeof priority))&&
               priority.PriorityForTypeIsSupported){
                q.Priority=D3D12_COMMAND_QUEUE_PRIORITY_HIGH;
                if(FAILED(device->CreateCommandQueue(&q,IID_PPV_ARGS(&queue))))queue.Reset();
            }
        }
        if(!queue){
            q.Priority=D3D12_COMMAND_QUEUE_PRIORITY_NORMAL;
            check(device->CreateCommandQueue(&q,IID_PPV_ARGS(&queue)));
        }
        if(FrameTrace::enabled()){
            queueTime=FrameTrace::now();
            fprintf(stderr,"Jalium graphics queue_priority=%d\n",q.Priority);
        }
        check(device->CreateCommandAllocator(q.Type,IID_PPV_ARGS(&slots[0].commands)));
        allocator=slots[0].commands.Get();
        check(device->CreateCommandList(0,q.Type,allocator,nullptr,IID_PPV_ARGS(&list)));
        check(device->CreateFence(0,D3D12_FENCE_FLAG_NONE,IID_PPV_ARGS(&fence)));
        event=CreateEventW(nullptr,FALSE,FALSE,nullptr);
        if(!event)throw E_FAIL;
        return std::move(factory);
    }
    void startSurface(IDXGIFactory4* factory,HWND hwnd,ui::Arena& arena){
        stage=localized(L"DirectX 12 交换链初始化",L"DirectX 12 swap chain creation");
        {
            DXGI_SWAP_CHAIN_DESC1 desc{};
            RECT client{};GetClientRect(hwnd,&client);
            auto size=jalUiReserve(arena.get(),client.right,client.bottom);
            if(!size)check(E_INVALIDARG);
            capacityW=LOWORD(size);capacityH=HIWORD(size);
            desc.Width=capacityW;desc.Height=capacityH;
            desc.Scaling=DXGI_SCALING_NONE;
            desc.Format=format;desc.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;
            desc.BufferCount=2;desc.SampleDesc.Count=1;desc.SwapEffect=DXGI_SWAP_EFFECT_FLIP_DISCARD;
            ComPtr<IDXGISwapChain1> swap;
            if(GetWindowLongPtrW(hwnd,GWL_EXSTYLE)&WS_EX_NOREDIRECTIONBITMAP){
                // Click-through surfaces need the shader's premultiplied
                // coverage at rounded edges. A normal HWND swap chain
                // discards alpha and exposes the rectangular clear color.
                desc.Scaling=DXGI_SCALING_STRETCH;
                desc.SwapEffect=DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
                desc.AlphaMode=DXGI_ALPHA_MODE_PREMULTIPLIED;
                check(factory->CreateSwapChainForComposition(queue.Get(),&desc,nullptr,&swap));
                check(DCompositionCreateDevice(nullptr,IID_PPV_ARGS(&composition)));
                check(composition->CreateTargetForHwnd(hwnd,TRUE,&compositionTarget));
                check(composition->CreateVisual(&visual));
                check(visual->SetContent(swap.Get()));
                check(compositionTarget->SetRoot(visual.Get()));
                check(composition->Commit());
                // Present at 1:1. The child clips any spare buffer capacity.
                fixedPixels=true;
            }else{
                // Prefer a waitable flip chain. Keep the original HWND
                // creation paths on drivers that reject the extra flag.
                desc.Flags=DXGI_SWAP_CHAIN_FLAG_FRAME_LATENCY_WAITABLE_OBJECT;
                auto create=[&]{return factory->CreateSwapChainForHwnd(queue.Get(),hwnd,&desc,nullptr,nullptr,&swap);};
                if(FAILED(create())){
                    desc.Flags=0;
                    fixedPixels=SUCCEEDED(create());
                }else fixedPixels=true;
                if(!fixedPixels){
                    desc.Scaling=DXGI_SCALING_STRETCH;
                    check(create());
                }
                factory->MakeWindowAssociation(hwnd,DXGI_MWA_NO_ALT_ENTER);
            }
            check(swap.As(&chain));
            chainFlags=desc.Flags;
            if((chainFlags&DXGI_SWAP_CHAIN_FLAG_FRAME_LATENCY_WAITABLE_OBJECT)&&
               SUCCEEDED(chain->SetMaximumFrameLatency(1))){
                frameReady=chain->GetFrameLatencyWaitableObject();
                if(frameReady)WaitForSingleObject(frameReady,0);
            }
        }
        D3D12_DESCRIPTOR_HEAP_DESC heap{D3D12_DESCRIPTOR_HEAP_TYPE_RTV,2,D3D12_DESCRIPTOR_HEAP_FLAG_NONE,0};
        check(device->CreateDescriptorHeap(&heap,IID_PPV_ARGS(&rtv)));
        heap={D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV,2,D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE,0};
        check(device->CreateDescriptorHeap(&heap,IID_PPV_ARGS(&srv)));
        stage=localized(L"DirectX 12 着色器初始化",L"DirectX 12 shader setup");
        createPipeline();
        check(device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT,IID_PPV_ARGS(&slots[1].commands)));
        check(list->Close());
        stage=localized(L"DirectX 12 绘制",L"DirectX 12 rendering");
    }
    // Keep this upload alive through the first presentation fence. Recording
    // it in that frame avoids a separate execute/signal/wait at startup.
    Upload initialGlyphs;
    void uploadGlyphs(const ui::Byte* glyphs){
        atlas=resource(0,512);
        stageUpload(initialGlyphs,glyphs+2048,512*512);
        D3D12_TEXTURE_COPY_LOCATION dst{},src{};
        dst.pResource=atlas.Get();dst.Type=D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
        src.pResource=initialGlyphs.buffer.Get();src.Type=D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
        src.PlacedFootprint.Footprint={DXGI_FORMAT_R8_UNORM,512,512,1,512};
        list->CopyTextureRegion(&dst,0,0,0,&src,nullptr);
        auto b=transition(atlas.Get(),D3D12_RESOURCE_STATE_COPY_DEST,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        list->ResourceBarrier(1,&b);
        device->CreateShaderResourceView(atlas.Get(),nullptr,srv->GetCPUDescriptorHandleForHeapStart());
    }
};
