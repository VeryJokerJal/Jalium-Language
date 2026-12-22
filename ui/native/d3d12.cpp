#ifndef UNICODE
#define UNICODE
#endif
#define _UNICODE
#include "replay.hpp"
#include <windowsx.h>
#include <d3d12.h>
#include <dxgi1_4.h>
#include <wrl/client.h>
#include <string>
#include <memory>
#include <algorithm>

using Microsoft::WRL::ComPtr;
using ui::U;
#include "windows-app.hpp"
static std::wstring folder;
static ui::Scene scene;
static bool keyboard=false;
static const wchar_t* localized(const wchar_t* zh,const wchar_t* en){
    return PRIMARYLANGID(GetUserDefaultUILanguage())==LANG_CHINESE?zh:en;
}
static const wchar_t* launchStage=localized(L"启动",L"startup");
static HRESULT hardwareError=S_OK;
static bool failed=false;
static int reportFailure(const wchar_t* where,HRESULT hr,int code){
    if(!failed){
        failed=true;
        wchar_t text[768]{},detail[400]{};
        FormatMessageW(FORMAT_MESSAGE_FROM_SYSTEM|FORMAT_MESSAGE_IGNORE_INSERTS,nullptr,hr,0,detail,400,nullptr);
        wchar_t gpuError[80]{};
        if(FAILED(hardwareError))
            swprintf(gpuError,80,L"GPU HRESULT 0x%08lX\n",ULONG(hardwareError));
        swprintf(text,768,localized(L"Jalium 无法完成%ls。\n%ls错误码 0x%08lX\n%ls",
            L"Jalium failed during %ls.\n%lsHRESULT 0x%08lX\n%ls"),where,gpuError,ULONG(hr),detail);
        if(linked.run)MessageBoxW(nullptr,text,L"Jalium · Windows",MB_ICONERROR|MB_SETFOREGROUND);
        else fwprintf(stderr,L"%ls\n",text);
    }
    return code;
}
static void check(HRESULT hr){if(FAILED(hr))throw hr;}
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
    auto data=linked.run?linked.shader(name):read();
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
struct Graphics {
    ComPtr<ID3D12Device> device;
    ComPtr<ID3D12CommandQueue> queue;
    ComPtr<ID3D12CommandAllocator> allocator;
    ComPtr<ID3D12GraphicsCommandList> list;
    ComPtr<ID3D12Fence> fence;
    ComPtr<IDXGISwapChain3> chain;
    bool direct=false;
    ComPtr<ID3D12DescriptorHeap> rtv,srv;
    ComPtr<ID3D12Resource> targets[2],vertices,atlas;
    ComPtr<ID3D12RootSignature> root;
    ComPtr<ID3D12PipelineState> pipeline;
    UINT64 serial=0;
    HANDLE event=nullptr;
    U width=0,height=0;
    ~Graphics(){if(event)CloseHandle(event);}
    D3D12_CPU_DESCRIPTOR_HANDLE view(U i) {
        auto handle=rtv->GetCPUDescriptorHandleForHeapStart();
        handle.ptr+=i*device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_RTV);
        return handle;
    }
    void submit(){
        check(list->Close());
        ID3D12CommandList* commands[]={list.Get()};
        queue->ExecuteCommandLists(1,commands);
        check(queue->Signal(fence.Get(),++serial));
        if(fence->GetCompletedValue()<serial){
            check(fence->SetEventOnCompletion(serial,event));
            if(WaitForSingleObject(event,5000)!=WAIT_OBJECT_0)throw DXGI_ERROR_DEVICE_HUNG;
        }
        check(device->GetDeviceRemovedReason());
    }
    ComPtr<ID3D12Resource> resource(U size,bool texture=false){
        D3D12_HEAP_PROPERTIES heap{};
        heap.Type=texture?D3D12_HEAP_TYPE_DEFAULT:D3D12_HEAP_TYPE_UPLOAD;
        heap.CreationNodeMask=heap.VisibleNodeMask=1;
        D3D12_RESOURCE_DESC d{};
        d.Dimension=texture?D3D12_RESOURCE_DIMENSION_TEXTURE2D:D3D12_RESOURCE_DIMENSION_BUFFER;
        d.Width=texture?512:size;d.Height=texture?512:1;d.DepthOrArraySize=1;d.MipLevels=1;
        d.Format=texture?DXGI_FORMAT_R8_UNORM:DXGI_FORMAT_UNKNOWN;
        d.SampleDesc.Count=1;
        d.Layout=texture?D3D12_TEXTURE_LAYOUT_UNKNOWN:D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
        ComPtr<ID3D12Resource> value;
        check(device->CreateCommittedResource(&heap,D3D12_HEAP_FLAG_NONE,&d,
            texture?D3D12_RESOURCE_STATE_COPY_DEST:D3D12_RESOURCE_STATE_GENERIC_READ,nullptr,IID_PPV_ARGS(&value)));
        return value;
    }
    void upload(ID3D12Resource* resource,const void* bytes,size_t n){
        D3D12_RANGE empty{0,0};
        void* target;
        check(resource->Map(0,&empty,&target));
        memcpy(target,bytes,n);
        resource->Unmap(0,nullptr);
    }
    void createPipeline(){
        D3D12_DESCRIPTOR_RANGE range{D3D12_DESCRIPTOR_RANGE_TYPE_SRV,1,0,0,0};
        D3D12_ROOT_PARAMETER param{};
        param.ParameterType=D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
        param.DescriptorTable={1,&range};param.ShaderVisibility=D3D12_SHADER_VISIBILITY_PIXEL;
        D3D12_STATIC_SAMPLER_DESC sampler{};
        sampler.Filter=D3D12_FILTER_MIN_MAG_MIP_LINEAR;
        sampler.AddressU=sampler.AddressV=sampler.AddressW=D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
        sampler.ComparisonFunc=D3D12_COMPARISON_FUNC_ALWAYS;sampler.MaxAnisotropy=1;
        sampler.ShaderVisibility=D3D12_SHADER_VISIBILITY_PIXEL;
        D3D12_ROOT_SIGNATURE_DESC signature{1,&param,1,&sampler,D3D12_ROOT_SIGNATURE_FLAG_ALLOW_INPUT_ASSEMBLER_INPUT_LAYOUT};
        ComPtr<ID3DBlob> blob;
        check(D3D12SerializeRootSignature(&signature,D3D_ROOT_SIGNATURE_VERSION_1,&blob,nullptr));
        check(device->CreateRootSignature(0,blob->GetBufferPointer(),blob->GetBufferSize(),IID_PPV_ARGS(&root)));
        auto vs=bytecode(L"bay.vert.dxbc"),ps=bytecode(L"bay.frag.dxbc");
        constexpr auto lane=DXGI_FORMAT_R32G32B32A32_FLOAT;
        D3D12_INPUT_ELEMENT_DESC attrs[]={{"POSITION",0,lane,0,0},{"TEXCOORD",0,lane,0,16},
            {"COLOR",0,lane,0,32},{"TEXCOORD",1,lane,0,48}};
        D3D12_GRAPHICS_PIPELINE_STATE_DESC d{};
        d.InputLayout={attrs,4};d.pRootSignature=root.Get();
        d.VS={vs.data(),vs.size()};d.PS={ps.data(),ps.size()};
        d.RasterizerState.FillMode=D3D12_FILL_MODE_SOLID;d.RasterizerState.CullMode=D3D12_CULL_MODE_NONE;
        d.RasterizerState.DepthClipEnable=TRUE;
        auto& b=d.BlendState.RenderTarget[0];
        b.BlendEnable=TRUE;b.SrcBlend=b.SrcBlendAlpha=D3D12_BLEND_ONE;
        b.DestBlend=b.DestBlendAlpha=D3D12_BLEND_INV_SRC_ALPHA;
        b.BlendOp=b.BlendOpAlpha=D3D12_BLEND_OP_ADD;b.RenderTargetWriteMask=D3D12_COLOR_WRITE_ENABLE_ALL;
        d.SampleMask=UINT_MAX;d.SampleDesc.Count=1;d.NumRenderTargets=1;d.RTVFormats[0]=format;
        d.PrimitiveTopologyType=D3D12_PRIMITIVE_TOPOLOGY_TYPE_TRIANGLE;
        check(device->CreateGraphicsPipelineState(&d,IID_PPV_ARGS(&pipeline)));
    }
#include "d3d12-effects.inl"
    // Controls are composed over the retained D3D12 pixels on one surface.
    std::vector<U> backdrop;
    void stage(ID3D12Resource* target){
        U pitch=(width+63)&~63u;
        reserve(readback,pitch*height*4,true);
        auto b=transition(target,D3D12_RESOURCE_STATE_RENDER_TARGET,D3D12_RESOURCE_STATE_COPY_SOURCE);
        list->ResourceBarrier(1,&b);
        D3D12_TEXTURE_COPY_LOCATION dst{},src{};
        src.pResource=target;src.Type=D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
        dst.pResource=readback.Get();dst.Type=D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
        dst.PlacedFootprint.Footprint={format,width,height,1,pitch*4};
        list->CopyTextureRegion(&dst,0,0,0,&src,nullptr);
        b=transition(target,D3D12_RESOURCE_STATE_COPY_SOURCE,D3D12_RESOURCE_STATE_COMMON);
        list->ResourceBarrier(1,&b);
    }
    void present(HWND hwnd){
        if(chain){check(chain->Present(1,0));return;}
        U pitch=scene.filtered()?scene.plan.pitch:(width+63)&~63u;
        auto box=scene.filtered()?scene.recording->dirty:ui::Bounds{0,0,float(width),float(height)};
        if(backdrop.size()!=width*height){
            backdrop.resize(width*height);
            box={0,0,float(width),float(height)};
        }
        if(!ui::empty(box)){
            // Only swizzle the changed pixels after waiting for the GPU fence.
            U left=U(box.l),right=U(box.r),top=U(box.t),bottom=U(box.b);
            D3D12_RANGE range{size_t(top*pitch)*4,size_t(bottom*pitch)*4};
            void* bytes=nullptr;
            check(readback->Map(0,&range,&bytes));
            for(U y=top;y<bottom;++y)for(U x=left;x<right;++x){
                U c=static_cast<const U*>(bytes)[y*pitch+x];
                backdrop[y*width+x]=(c&255)<<16|(c&0xff00)|(c>>16&255);
            }
            D3D12_RANGE empty{0,0};readback->Unmap(0,&empty);
        }
    }
    void start(HWND hwnd){
        launchStage=localized(L"DirectX 12 设备初始化",L"DirectX 12 device creation");
        ComPtr<IDXGIFactory4> factory;
        check(CreateDXGIFactory2(0,IID_PPV_ARGS(&factory)));
        HRESULT hw=D3D12CreateDevice(nullptr,D3D_FEATURE_LEVEL_11_0,IID_PPV_ARGS(&device));
        if(FAILED(hw)){
            // Headless sessions and older adapters can still use D3D12 WARP.
            hardwareError=hw;
            launchStage=localized(L"DirectX 12 WARP 软件设备初始化",L"DirectX 12 WARP device creation");
            ComPtr<IDXGIAdapter> warp;
            check(factory->EnumWarpAdapter(IID_PPV_ARGS(&warp)));
            check(D3D12CreateDevice(warp.Get(),D3D_FEATURE_LEVEL_11_0,IID_PPV_ARGS(&device)));
        }
        hardwareError=S_OK;
        launchStage=localized(L"DirectX 12 命令队列初始化",L"DirectX 12 queue creation");
        D3D12_COMMAND_QUEUE_DESC q{};
        check(device->CreateCommandQueue(&q,IID_PPV_ARGS(&queue)));
        check(device->CreateCommandAllocator(q.Type,IID_PPV_ARGS(&allocator)));
        check(device->CreateCommandList(0,q.Type,allocator.Get(),nullptr,IID_PPV_ARGS(&list)));
        check(device->CreateFence(0,D3D12_FENCE_FLAG_NONE,IID_PPV_ARGS(&fence)));
        event=CreateEventW(nullptr,FALSE,FALSE,nullptr);
        if(!event)throw E_FAIL;
        if(!hwnd){check(list->Close());return;}
        direct=scene.controls.empty();
        if(direct){
            DXGI_SWAP_CHAIN_DESC1 desc{};
            desc.Format=format;desc.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;
            desc.BufferCount=2;desc.SampleDesc.Count=1;desc.SwapEffect=DXGI_SWAP_EFFECT_FLIP_DISCARD;
            ComPtr<IDXGISwapChain1> swap;
            // Some window systems cannot present a child swap chain. The
            // D3D12 offscreen target and the shared surface also work there.
            if(SUCCEEDED(factory->CreateSwapChainForHwnd(queue.Get(),hwnd,&desc,nullptr,nullptr,&swap))
                    &&SUCCEEDED(swap.As(&chain)))
                factory->MakeWindowAssociation(hwnd,DXGI_MWA_NO_ALT_ENTER);
        }
        D3D12_DESCRIPTOR_HEAP_DESC heap{D3D12_DESCRIPTOR_HEAP_TYPE_RTV,2,D3D12_DESCRIPTOR_HEAP_FLAG_NONE,0};
        check(device->CreateDescriptorHeap(&heap,IID_PPV_ARGS(&rtv)));
        heap={D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV,1,D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE,0};
        check(device->CreateDescriptorHeap(&heap,IID_PPV_ARGS(&srv)));
        launchStage=localized(L"DirectX 12 着色器初始化",L"DirectX 12 shader setup");
        createPipeline();
        vertices=resource(ui::maxVertexBytes);
        atlas=resource(0,true);
        auto staging=resource(512*512);
        upload(staging.Get(),scene.atlas.data()+2048,512*512);
        D3D12_TEXTURE_COPY_LOCATION dst{},src{};
        dst.pResource=atlas.Get();dst.Type=D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
        src.pResource=staging.Get();src.Type=D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
        src.PlacedFootprint.Footprint={DXGI_FORMAT_R8_UNORM,512,512,1,512};
        list->CopyTextureRegion(&dst,0,0,0,&src,nullptr);
        auto b=transition(atlas.Get(),D3D12_RESOURCE_STATE_COPY_DEST,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        list->ResourceBarrier(1,&b);
        submit();
        device->CreateShaderResourceView(atlas.Get(),nullptr,srv->GetCPUDescriptorHandleForHeapStart());
    }
    void draw(U w,U h){
        if(width!=w||height!=h){
            for(auto& target:targets)target.Reset();
            if(chain){
                check(chain->ResizeBuffers(2,w,h,format,0));
                for(U i=0;i<2;++i){
                    check(chain->GetBuffer(i,IID_PPV_ARGS(&targets[i])));
                    device->CreateRenderTargetView(targets[i].Get(),nullptr,view(i));
                }
            }
            width=w;height=h;
        }
        auto index=chain?chain->GetCurrentBackBufferIndex():0;
        check(allocator->Reset());check(list->Reset(allocator.Get(),pipeline.Get()));
        if(scene.filtered()){
            if(!scene.plan.build(*scene.recording,scene.atlas.data(),false))throw E_OUTOFMEMORY;
            if(!chain&&scene.plan.jobs.empty()&&backdrop.size()==w*h){check(list->Close());return;}
            effects(scene.plan,chain?targets[index].Get():nullptr);
            return;
        }
        if(!targets[index]){
            D3D12_HEAP_PROPERTIES heap{};
            heap.Type=D3D12_HEAP_TYPE_DEFAULT;
            heap.CreationNodeMask=heap.VisibleNodeMask=1;
            D3D12_RESOURCE_DESC d{};
            d.Dimension=D3D12_RESOURCE_DIMENSION_TEXTURE2D;d.Format=format;
            d.Width=w;d.Height=h;d.DepthOrArraySize=d.MipLevels=d.SampleDesc.Count=1;
            d.Flags=D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET;
            check(device->CreateCommittedResource(&heap,D3D12_HEAP_FLAG_NONE,&d,
                D3D12_RESOURCE_STATE_COMMON,nullptr,IID_PPV_ARGS(&targets[index])));
            device->CreateRenderTargetView(targets[index].Get(),nullptr,view(index));
        }
        auto barrier=transition(targets[index].Get(),D3D12_RESOURCE_STATE_PRESENT,D3D12_RESOURCE_STATE_RENDER_TARGET);
        list->ResourceBarrier(1,&barrier);
        auto handle=view(index);
        list->OMSetRenderTargets(1,&handle,FALSE,nullptr);
        auto c=scene.background;
        float clear[]={c.r,c.g,c.b,c.a};
        list->ClearRenderTargetView(handle,clear,0,nullptr);
        D3D12_VIEWPORT viewport{0,0,float(w),float(h),0,1};D3D12_RECT clip{0,0,LONG(w),LONG(h)};
        list->RSSetViewports(1,&viewport);list->RSSetScissorRects(1,&clip);
        list->SetGraphicsRootSignature(root.Get());
        ID3D12DescriptorHeap* heaps[]={srv.Get()};
        list->SetDescriptorHeaps(1,heaps);
        list->SetGraphicsRootDescriptorTable(0,srv->GetGPUDescriptorHandleForHeapStart());
        if(!scene.vertices.empty()){
            U length=U(scene.vertices.size()*sizeof(ui::Vertex));
            upload(vertices.Get(),scene.vertices.data(),length);
            D3D12_VERTEX_BUFFER_VIEW vb{vertices->GetGPUVirtualAddress(),length,sizeof(ui::Vertex)};
            list->IASetVertexBuffers(0,1,&vb);
            list->IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            list->DrawInstanced(U(scene.vertices.size()),1,0,0);
        }
        if(chain){
            std::swap(barrier.Transition.StateBefore,barrier.Transition.StateAfter);
            list->ResourceBarrier(1,&barrier);
        }else stage(targets[index].Get());
        submit();
    }
};
static std::unique_ptr<Graphics> gpu;
#include "windows-controls.hpp"
static DWORD appearance(const wchar_t* key){
    DWORD value=1,size=sizeof value;
    RegGetValueW(HKEY_CURRENT_USER,L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",key,
                 RRF_RT_REG_DWORD,nullptr,&value,&size);
    return value;
}
#include "windows-frame.hpp"
static ULONGLONG lastTick=0;
static bool pending=false,captured=false;
static void render(HWND hwnd,U kind=1,int x=0,int y=0,const std::string& text={}){
    if(failed)return;
    RECT rect{};GetClientRect(hwnd,&rect);
    rect.bottom-=captionHeight(hwnd);
    if(IsIconic(hwnd)||rect.right<=0||rect.bottom<=0)return;
    if(kind==2||kind==11||kind==12||kind==16)y-=captionHeight(hwnd);
    U dpi=GetDpiForWindow(hwnd);
    HIGHCONTRASTW contrast{sizeof(HIGHCONTRASTW)};
    SystemParametersInfoW(SPI_GETHIGHCONTRAST,sizeof(contrast),&contrast,0);
    BOOL animate=TRUE;SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION,0,&animate,0);
    U flags=keyboard|((contrast.dwFlags&HCF_HIGHCONTRASTON)?4:0)|(animate?0:8)|
        (appearance(L"AppsUseLightTheme")?0:16)|(appearance(L"EnableTransparency")?0:2);
    bool raw=(kind>=6&&kind<=10)||kind==14||kind==17;
    if(!raw){x=std::max(x,0);y=std::max(y,0);}
    launchStage=localized(L"场景通信和帧解码",L"scene communication and frame decoding");
    if(!scene.update(kind,MulDiv(rect.right,96,dpi),MulDiv(rect.bottom,96,dpi),
        raw?x:MulDiv(x,96,dpi),raw?y:MulDiv(y,96,dpi),
        flags,rect.right,rect.bottom,text))throw E_INVALIDARG;
    for(int i=0;;++i){
        try{
            if(gpu&&gpu->direct!=scene.controls.empty()){
                gpu.reset();
                scene.recording->valid=false;
                if(!scene.decode(MulDiv(rect.right,96,dpi),MulDiv(rect.bottom,96,dpi),rect.right,rect.bottom))
                    throw E_INVALIDARG;
            }
            launchStage=localized(L"绘制窗口创建",L"drawing surface creation");
            placePlane(hwnd,rect.right,rect.bottom);
            if(!gpu){gpu=std::make_unique<Graphics>();gpu->start(plane);}
            launchStage=localized(L"DirectX 12 绘制",L"DirectX 12 rendering");
            gpu->draw(rect.right,rect.bottom);
            gpu->present(hwnd);
            launchStage=localized(L"控件布局与文字合成",L"control layout and text composition");
            syncWidgets(hwnd,dpi);
            if(GetTopWindow(hwnd)!=plane)placePlane(hwnd,rect.right,rect.bottom);
            composite();
            if(kind!=17&&kind!=16)refreshCaption(hwnd);
            if(scene.animated()&&animate&&!pending){
                if(kind!=17)lastTick=GetTickCount64();
                pending=SetTimer(hwnd,1,16,nullptr)!=0;
                if(!pending)throw E_FAIL;
            }else if((!scene.animated()||!animate)&&pending){KillTimer(hwnd,1);pending=false;}
            return;
        }catch(HRESULT error){
            if(i||!(error==DXGI_ERROR_DEVICE_REMOVED||error==DXGI_ERROR_DEVICE_RESET))throw;
            gpu.reset();
            scene.recording->valid=false;
            if(!scene.decode(MulDiv(rect.right,96,dpi),MulDiv(rect.bottom,96,dpi),rect.right,rect.bottom))
                throw E_INVALIDARG;
        }
    }
}
static LRESULT CALLBACK windowProc(HWND hwnd,UINT msg,WPARAM key,LPARAM l){
    try{
        if((msg==WM_LBUTTONDOWN||msg==WM_LBUTTONUP||msg==WM_MOUSEMOVE||msg==WM_MOUSELEAVE||
            msg==WM_CANCELMODE||msg==WM_CAPTURECHANGED)&&frameEvent(hwnd,msg,l))return 0;
        switch(msg){
            // Keep every proposed client rect inside its actual window,
            // including intermediate sizes during maximize/restore.
            case WM_NCCALCSIZE:return 0;
            case WM_NCHITTEST:return hitFrame(hwnd,l);
            case WM_NCACTIVATE:return DefWindowProcW(hwnd,msg,key,-1);
            case WM_ERASEBKGND:return 1;
            case WM_GETMINMAXINFO:{
                auto info=reinterpret_cast<MINMAXINFO*>(l);
                U dpi=GetDpiForWindow(hwnd);
                info->ptMinTrackSize={MulDiv(320,dpi,96),MulDiv(widgets.empty()?300:540,dpi,96)+captionHeight(hwnd)};
                info->ptMaxTrackSize={MulDiv(4096,dpi,96),MulDiv(4096,dpi,96)};
                MONITORINFO m{sizeof(m)};
                if(GetMonitorInfoW(MonitorFromWindow(hwnd,MONITOR_DEFAULTTONEAREST),&m)){
                    info->ptMaxPosition={m.rcWork.left-m.rcMonitor.left,m.rcWork.top-m.rcMonitor.top};
                    info->ptMaxSize={std::min(m.rcWork.right-m.rcWork.left,info->ptMaxTrackSize.x),
                                     std::min(m.rcWork.bottom-m.rcWork.top,info->ptMaxTrackSize.y)};
                }
                return 0;
            }
            case WM_DPICHANGED:{
                auto r=reinterpret_cast<RECT*>(l);
                SetWindowPos(hwnd,nullptr,r->left,r->top,r->right-r->left,r->bottom-r->top,SWP_NOZORDER);
                return 0;
            }
            case WM_COMMAND:{
                if(syncing||!l)break;
                U id=LOWORD(key),op=HIWORD(key);
                auto it=widgets.find(id);
                if(it==widgets.end())break;
                if(it->second.role==5){
                    if(op==EN_CHANGE){
                        auto text=valueOf((HWND)l);
                        if(text.size()>4096){MessageBeep(MB_ICONWARNING);syncWidgets(hwnd,GetDpiForWindow(hwnd));}
                        else render(hwnd,7,id,0,text);
                    }else if(op==EN_SETFOCUS||op==EN_KILLFOCUS)render(hwnd,op==EN_SETFOCUS?8:9,id);
                }else if(op==BN_CLICKED)render(hwnd,6,id);
                return 0;
            }
            case WM_TIMER:if(key==1&&pending){
                KillTimer(hwnd,1);pending=false;
                auto now=GetTickCount64(),ms=now-lastTick;
                lastTick=now;
                render(hwnd,17,int(ms>3600000?3600000:ms?ms:1));
                return 0;
            }break;
            case WM_SIZE:case WM_THEMECHANGED:case WM_SETTINGCHANGE:InvalidateRect(hwnd,nullptr,FALSE);return 0;
            case WM_PAINT:{PAINTSTRUCT p;BeginPaint(hwnd,&p);EndPaint(hwnd,&p);render(hwnd);return 0;}
            case WM_LBUTTONDOWN:
                keyboard=false;
                if(!widgets.empty()){SetCapture(hwnd);captured=GetCapture()==hwnd;}
                render(hwnd,widgets.empty()?2:11,GET_X_LPARAM(l),GET_Y_LPARAM(l));return 0;
            case WM_MOUSEMOVE:
                if(GetCapture()==hwnd)render(hwnd,16,GET_X_LPARAM(l),GET_Y_LPARAM(l));
                return 0;
            case WM_LBUTTONUP:
                if(captured){captured=false;ReleaseCapture();render(hwnd,12,GET_X_LPARAM(l),GET_Y_LPARAM(l));}
                return 0;
            case WM_CAPTURECHANGED:case WM_CANCELMODE:
                if(captured){
                    captured=false;
                    if(GetCapture()==hwnd)ReleaseCapture();
                    render(hwnd,13);
                }
                return 0;
            case WM_MOUSEWHEEL:if(!widgets.empty())render(hwnd,14,0,GET_WHEEL_DELTA_WPARAM(key));return 0;
            case WM_KEYDOWN:
                if(!widgets.empty()){render(hwnd,10,int(key),0);return 0;}
                if(key==VK_ESCAPE){DestroyWindow(hwnd);return 0;}
                if((key==VK_TAB||key==VK_SPACE||key==VK_RETURN)&&!(l&(1<<30))){
                    keyboard=true;render(hwnd,key==VK_TAB?1:3);return 0;
                }
                break;
            case WM_DESTROY:syncing=true;for(auto& pair:widgets)discard(pair.second);gpu.reset();PostQuitMessage(0);return 0;
        }
    }catch(HRESULT hr){
        PostQuitMessage(reportFailure(launchStage,hr,69));return 0;
    }catch(...){
        PostQuitMessage(reportFailure(launchStage,E_FAIL,69));return 0;
    }
    return DefWindowProcW(hwnd,msg,key,l);
}
int wmain(int argc,wchar_t** argv){
    bool replay=argc==4&&!wcscmp(argv[1],L"--replay");
    if(!linked.open()){
        // The packager checks this protocol marker in both host architectures.
        fputs("Jalium.UI/1: invalid linked application\n",stderr);
        MessageBoxW(nullptr,localized(L"无法读取程序内的 Jalium 场景或着色器。请重新获取完整的应用文件。",L"Invalid embedded Jalium scene or shaders. Obtain a complete copy of the application."),L"Jalium · Windows",MB_ICONERROR|MB_SETFOREGROUND);
        return 65;
    }
    if(linked.run){
        if(argc==2&&!wcscmp(argv[1],L"--jalium-scene")){linked.run();return 70;}
        replay=false;
    }else if(argc!=2&&!replay)return 64;
    wchar_t path[32768];
    DWORD n=GetModuleFileNameW(nullptr,path,32768);
    if(!n||n>=32768)return reportFailure(localized(L"读取应用路径",L"application path lookup"),HRESULT_FROM_WIN32(GetLastError()),66);
    folder=std::wstring(path,n);folder.resize(folder.rfind(L'\\')+1);
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    try{systemGlyphs();}catch(HRESULT hr){return reportFailure(localized(L"加载系统字体",L"system font loading"),hr,69);}
    catch(...){return reportFailure(localized(L"加载系统字体",L"system font loading"),E_FAIL,69);}
    if(replay){
        try{
            Graphics offscreen;offscreen.start(nullptr);
            return ui::replayFile(scene,_wfopen(argv[2],L"rb"),_wfopen(argv[3],L"w+b"),
                [&](const ui::ComputePlan& p){return offscreen.replay(p);});
        }catch(HRESULT hr){fprintf(stderr,"DirectX 12 replay: HRESULT 0x%08lx\n",ULONG(hr));return 69;}
    }
    if(!scene.app.start(linked.run?path:argv[1],linked.run!=nullptr)){
        return reportFailure(localized(L"启动 Jalium 场景进程",L"Jalium scene startup"),HRESULT_FROM_WIN32(GetLastError()),66);
    }
    WNDCLASSW surface{};surface.hInstance=GetModuleHandleW(nullptr);
    surface.lpszClassName=L"JaliumSurface";surface.lpfnWndProc=planeProc;
    if(!RegisterClassW(&surface))return reportFailure(localized(L"创建系统窗口",L"window creation"),HRESULT_FROM_WIN32(GetLastError()),69);
    WNDCLASSW wc{};wc.hInstance=GetModuleHandleW(nullptr);wc.lpszClassName=L"JaliumUI";
    wc.lpfnWndProc=windowProc;wc.hCursor=LoadCursorW(nullptr,IDC_ARROW);
    if(!RegisterClassW(&wc))return reportFailure(localized(L"创建系统窗口",L"window creation"),HRESULT_FROM_WIN32(GetLastError()),69);
    U dpi=GetDpiForSystem();
    RECT initial{0,0,MulDiv(900,dpi,96),MulDiv(560,dpi,96)};
    initial.bottom+=MulDiv(36,dpi,96);
    HWND hwnd=CreateWindowExW(0,wc.lpszClassName,L"Jalium 光景",WS_OVERLAPPEDWINDOW|WS_CLIPCHILDREN,
        CW_USEDEFAULT,CW_USEDEFAULT,initial.right-initial.left,initial.bottom-initial.top,nullptr,nullptr,wc.hInstance,nullptr);
    if(!hwnd)return reportFailure(localized(L"创建系统窗口",L"window creation"),HRESULT_FROM_WIN32(GetLastError()),69);
    SetWindowPos(hwnd,nullptr,0,0,initial.right,initial.bottom,SWP_FRAMECHANGED|SWP_NOMOVE|SWP_NOZORDER);
    ShowWindow(hwnd,SW_SHOW);
    MSG msg{};while(GetMessageW(&msg,nullptr,0,0)>0){
        if(scene.filtered()&&msg.hwnd!=hwnd&&msg.message==WM_KEYDOWN&&msg.wParam>=VK_LEFT&&msg.wParam<=VK_DOWN){
            auto item=widgets.find(GetDlgCtrlID(msg.hwnd));
            if(item!=widgets.end()&&item->second.role!=5){
                SendMessageW(hwnd,WM_KEYDOWN,msg.wParam,msg.lParam);
                continue;
            }
        }
        if(!widgets.empty()&&msg.message==WM_KEYDOWN&&msg.wParam==VK_TAB){
            HWND next=GetNextDlgTabItem(hwnd,GetFocus(),GetKeyState(VK_SHIFT)<0);
            if(next)SetFocus(next);
            continue;
        }
        TranslateMessage(&msg);DispatchMessageW(&msg);
    }
    gpu.reset();return int(msg.wParam);
}
