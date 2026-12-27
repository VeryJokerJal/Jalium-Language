// The cross compiler's Windows SDK predates dxcore.h. These are the
// initial methods of IDXCoreAdapterFactory and IDXCoreAdapter in the
// Windows SDK's dxcore_interface.h. Resolve DXCore at runtime so that
// older systems can use the normal DXGI path.
#pragma once

namespace display {
struct Adapter: IUnknown {
    virtual bool STDMETHODCALLTYPE IsValid()=0;
    virtual bool STDMETHODCALLTYPE IsAttributeSupported(REFGUID)=0;
    virtual bool STDMETHODCALLTYPE IsPropertySupported(UINT)=0;
    virtual HRESULT STDMETHODCALLTYPE GetProperty(UINT,SIZE_T,void*)=0;
};
struct Factory: IUnknown {
    virtual HRESULT STDMETHODCALLTYPE CreateAdapterList(UINT,const GUID*,REFIID,void**)=0;
    virtual HRESULT STDMETHODCALLTYPE GetAdapterByLuid(const LUID&,REFIID,void**)=0;
};
constexpr GUID factoryID{0x78ee5945,0xc36e,0x4b13,{0xa6,0x69,0x00,0x5d,0xd1,0x1c,0x0f,0x06}};
constexpr GUID adapterID{0xf0db4c7f,0xfe5a,0x42a2,{0xbd,0x62,0xf2,0xa6,0xcf,0x6f,0xc8,0x3e}};
constexpr GUID graphicsID{0x0c9ece4d,0x2f6e,0x4f01,{0x8c,0x96,0xe8,0x9e,0x33,0x1b,0x47,0xb1}};
constexpr UINT isHardware=11; // DXCoreAdapterProperty::IsHardware

// Start from the display LUID only when every active path identifies
// the same GPU. Use DXGI enumeration for ambiguous or changing topologies.
static bool outputAdapter(LUID& id){
    DISPLAYCONFIG_PATH_INFO paths[16]{};
    DISPLAYCONFIG_MODE_INFO modes[64]{};
    UINT32 n=UINT32(std::size(paths)),m=UINT32(std::size(modes));
    if(QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS,&n,paths,&m,modes,nullptr)!=ERROR_SUCCESS||!n)return false;
    id=paths[0].sourceInfo.adapterId;
    auto matches=[id](LUID other){return id.LowPart==other.LowPart&&id.HighPart==other.HighPart;};
    for(UINT i=0;i<n;++i){
        if(!matches(paths[i].sourceInfo.adapterId)||!matches(paths[i].targetInfo.adapterId))return false;
    }
    return true;
}
struct DeviceStart {
    ComPtr<IDXGIFactory4> factory;
    HRESULT result=E_FAIL;
    FrameTrace::Time selected{},created{};
    HRESULT createDevice(IUnknown* adapter,ComPtr<ID3D12Device>& device){
        if(FrameTrace::enabled())selected=FrameTrace::now();
        auto hr=D3D12CreateDevice(adapter,D3D_FEATURE_LEVEL_11_0,IID_PPV_ARGS(&device));
        if(FrameTrace::enabled())created=FrameTrace::now();
        return hr;
    }
    static void CALLBACK initFactory(PTP_CALLBACK_INSTANCE,void* context,PTP_WORK){
        auto& start=*static_cast<DeviceStart*>(context);
        start.result=CreateDXGIFactory2(0,IID_PPV_ARGS(&start.factory));
    }
    bool tryDisplayDevice(ComPtr<ID3D12Device>& device,DXGI_ADAPTER_DESC1& desc){
        LUID id{};
        if(!outputAdapter(id))return false;
        auto library=LoadLibraryExW(L"dxcore.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
        if(!library)return false;
        std::unique_ptr<std::remove_pointer_t<HMODULE>,decltype(&FreeLibrary)> module(library,FreeLibrary);
        using Create=HRESULT (WINAPI*)(REFIID,void**);
        auto create=reinterpret_cast<Create>(GetProcAddress(library,"DXCoreCreateAdapterFactory"));
        ComPtr<Factory> core;
        ComPtr<Adapter> adapter;
        bool hardware=false;
        if(!create||FAILED(create(factoryID,reinterpret_cast<void**>(core.GetAddressOf())))||
           FAILED(core->GetAdapterByLuid(id,adapterID,reinterpret_cast<void**>(adapter.GetAddressOf())))||
           !adapter->IsValid()||!adapter->IsAttributeSupported(graphicsID)||
           FAILED(adapter->GetProperty(isHardware,sizeof hardware,&hardware))||!hardware)return false;

        // Device creation uses DXCore, so DXGI can prepare presentation
        // concurrently. Join the work before the stack context expires.
        auto work=CreateThreadpoolWork(initFactory,this,nullptr);
        if(!work)return false;
        SubmitThreadpoolWork(work);
        ComPtr<ID3D12Device> candidate;
        HRESULT hr=createDevice(adapter.Get(),candidate);
        WaitForThreadpoolWorkCallbacks(work,FALSE);
        CloseThreadpoolWork(work);
        if(FAILED(result)||FAILED(hr))return false;
        ComPtr<IDXGIAdapter1> dxgi;
        if(FAILED(factory->EnumAdapterByLuid(candidate->GetAdapterLuid(),IID_PPV_ARGS(&dxgi)))||
           FAILED(dxgi->GetDesc1(&desc))||(desc.Flags&DXGI_ADAPTER_FLAG_SOFTWARE))return false;
        device=std::move(candidate);
        return true;
    }
};
}
