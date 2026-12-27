#pragma once
// Media Foundation supplies decoded samples only. No alternate graphics device,
// child video window, network URL or persistent media process is created.
#include <atomic>
#include <mutex>
#include <memory>
#include <string>
#include <vector>
#include <initguid.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#ifdef __MINGW32__
// The MinGW IDL generator names one out parameter "protected".
#define protected isProtected
#endif
#include <mfmediaengine.h>
#ifdef __MINGW32__
#undef protected
#endif
#include <wincodec.h>
#undef INITGUID
#include <guiddef.h>

namespace videoUi {
using Microsoft::WRL::ComPtr;
using U=uint32_t;
constexpr UINT update=WM_APP+21;
enum Status:U { idle=0,playing=1,paused=2,ended=3,stopped=4,cancelled=7,denied=8,failed=9,unsupported=10,waiting=11 };
struct Frame {
    U stream,width,height,pitch;
    std::vector<BYTE> rgba;
    Frame(U s,U w,U h):stream(s),width(w),height(h),pitch((4*w+255)&~255u),rgba(pitch*h){}
};
static void require(HRESULT hr){if(FAILED(hr))throw hr;}
template<class F> static F load(const wchar_t* dll,const char* name){
    auto lib=LoadLibraryExW(dll,nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
    auto api=lib?reinterpret_cast<F>(GetProcAddress(lib,name)):nullptr;
    if(!api)throw HRESULT_FROM_WIN32(ERROR_PROC_NOT_FOUND);
    return api;
}
// Only the first explicit activation resolves the multimedia APIs. Editions
// of Windows without the Media Feature Pack can still run the application.
#define UI_PLATFORM_API(dll,name) static auto name##Fn=load<decltype(&name)>(L##dll,#name)
static void attributes(ComPtr<IMFAttributes>& dst){
    UI_PLATFORM_API("mfplat.dll",MFCreateAttributes);
    require(MFCreateAttributesFn(&dst,4));
}
struct Runtime {
    Runtime(){
        UI_PLATFORM_API("mfplat.dll",MFStartup);
        UI_PLATFORM_API("mfplat.dll",MFShutdown);
        finish=MFShutdownFn;
        require(MFStartupFn(MF_VERSION,MFSTARTUP_FULL));
    }
    decltype(&MFShutdown) finish;
    ~Runtime(){finish();}
};
template<class T> struct Callback: T {
    std::atomic<ULONG> refs{1};
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid,void** obj)override{
        if(!obj)return E_POINTER;
        *obj=nullptr;
        if(iid!=__uuidof(IUnknown)&&iid!=__uuidof(T))return E_NOINTERFACE;
        *obj=static_cast<T*>(this);AddRef();return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef()override{return ++refs;}
    ULONG STDMETHODCALLTYPE Release()override{ULONG n=--refs;if(!n)delete this;return n;}
protected:
    virtual ~Callback()=default;
};
struct Events final:Callback<IMFMediaEngineNotify> {
    std::atomic<U> status{waiting};
    HRESULT STDMETHODCALLTYPE EventNotify(DWORD ev,DWORD_PTR arg,DWORD detail)override{
        switch(ev){
        case MF_MEDIA_ENGINE_EVENT_NOTIFYSTABLESTATE:SetEvent(reinterpret_cast<HANDLE>(arg));break;
        case MF_MEDIA_ENGINE_EVENT_ERROR:status=detail==DWORD(E_ACCESSDENIED)?denied:failed;break;
        case MF_MEDIA_ENGINE_EVENT_PAUSE:if(status==playing)status=paused;break;
        case MF_MEDIA_ENGINE_EVENT_ENDED:status=ended;break;
        case MF_MEDIA_ENGINE_EVENT_PLAYING:status=playing;break;
        }
        return S_OK;
    }
};
struct Player {
    ComPtr<IMFMediaEngine> engine;
    ComPtr<IMFByteStream> file;
    ComPtr<IWICBitmap> bitmap;
    ComPtr<Events> events;
    U width{},height{};
    void open(const std::wstring& path){
        UI_PLATFORM_API("mfplat.dll",MFCreateFile);
        ComPtr<IMFMediaEngineClassFactory> factory;
        ComPtr<IMFAttributes> options;
        require(CoCreateInstance(CLSID_MFMediaEngineClassFactory,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&factory)));
        attributes(options);
        events.Attach(new Events);
        require(options->SetUnknown(MF_MEDIA_ENGINE_CALLBACK,events.Get()));
        require(options->SetUINT32(MF_MEDIA_ENGINE_VIDEO_OUTPUT_FORMAT,DXGI_FORMAT_B8G8R8A8_UNORM));
        require(factory->CreateInstance(0,options.Get(),&engine));
        ComPtr<IMFMediaEngineEx> ex;
        require(engine.As(&ex));
        require(MFCreateFileFn(MF_ACCESSMODE_READ,MF_OPENMODE_FAIL_IF_NOT_EXIST,MF_FILEFLAGS_NONE,path.c_str(),&file));
        auto name=L"file:///local"+path.substr(path.find_last_of(L'.'));
        BSTR hint=SysAllocString(name.c_str());
        if(!hint)throw E_OUTOFMEMORY;
        HRESULT hr=ex->SetSourceFromByteStream(file.Get(),hint);
        SysFreeString(hint);
        require(hr);
        require(engine->Play());
    }
    void toggle(){
        if(events->status==playing)require(engine->Pause());
        else{
            if(events->status==ended)require(engine->SetCurrentTime(0));
            require(engine->Play());
        }
    }
    bool next(IWICImagingFactory* wic,U size,bool resized){
        if(!engine->HasVideo())return false;
        LONGLONG stamp=0;
        if(engine->OnVideoStreamTick(&stamp)!=S_OK&&(!resized||!bitmap))return false;
        DWORD w=0,h=0;
        if(FAILED(engine->GetNativeVideoSize(&w,&h))||!w||!h)return false;
        U x=size&65535,y=size>>16;
        fit(x,y,w,h);
        if(!bitmap||x!=width||y!=height){
            bitmap.Reset();
            require(wic->CreateBitmap(x,y,GUID_WICPixelFormat32bppBGRA,WICBitmapCacheOnLoad,&bitmap));
            width=x;height=y;
        }
        RECT rect{0,0,LONG(x),LONG(y)};
        MFARGB border{};
        require(engine->TransferVideoFrame(bitmap.Get(),nullptr,&rect,&border));
        return true;
    }
    static void fit(U& x,U& y,U w,U h){
        if(uint64_t(w)*y>uint64_t(h)*x)y=std::max(1u,U(uint64_t(x)*h/w));
        else x=std::max(1u,U(uint64_t(y)*w/h));
    }
    ~Player(){
        if(engine)engine->Shutdown();
        if(file)file->Close();
    }
};
// At most one outstanding camera read and one delivered sample. The capture
// callback never has a pointer to a window, renderer or session.
struct Samples final:Callback<IMFSourceReaderCallback> {
    std::mutex guard;
    ComPtr<IMFSample> sample;
    bool ready=false;
    HRESULT result=S_OK;
    HRESULT STDMETHODCALLTYPE OnReadSample(HRESULT hr,DWORD,DWORD flags,LONGLONG,IMFSample* data)override{
        std::lock_guard<std::mutex> lock(guard);
        sample=data;
        result=flags&(MF_SOURCE_READERF_ERROR|MF_SOURCE_READERF_ENDOFSTREAM|MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED)?E_FAIL:hr;
        ready=true;return S_OK;
    }
    HRESULT STDMETHODCALLTYPE OnEvent(DWORD,IMFMediaEvent*)override{return S_OK;}
    HRESULT STDMETHODCALLTYPE OnFlush(DWORD)override{return S_OK;}
    bool take(ComPtr<IMFSample>& dst){
        std::lock_guard<std::mutex> lock(guard);
        if(!ready)return false;
        require(result);
        dst=std::move(sample);
        ready=false;
        return true;
    }
};
struct Camera {
    ComPtr<IMFMediaSource> source;
    ComPtr<IMFSourceReader> reader;
    ComPtr<Samples> samples;
    U width{},height{};
    LONG stride=0;
    std::vector<BYTE> pixels;
    void request(){
        require(reader->ReadSample(MF_SOURCE_READER_FIRST_VIDEO_STREAM,0,nullptr,nullptr,nullptr,nullptr));
    }
    void open(){
        UI_PLATFORM_API("mf.dll",MFEnumDeviceSources);
        UI_PLATFORM_API("mfplat.dll",MFCreateMediaType);
        UI_PLATFORM_API("mfreadwrite.dll",MFCreateSourceReaderFromMediaSource);
        ComPtr<IMFAttributes> query,options;
        attributes(query);attributes(options);
        require(query->SetGUID(MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE,MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_VIDCAP_GUID));
        IMFActivate** list=nullptr;
        UINT32 n=0;
        require(MFEnumDeviceSourcesFn(query.Get(),&list,&n));
        HRESULT hr=n?list[0]->ActivateObject(IID_PPV_ARGS(&source)):HRESULT_FROM_WIN32(ERROR_NOT_FOUND);
        for(UINT32 i=0;i<n;i++)list[i]->Release();
        CoTaskMemFree(list);
        require(hr);
        samples.Attach(new Samples);
        require(options->SetUnknown(MF_SOURCE_READER_ASYNC_CALLBACK,samples.Get()));
        require(options->SetUINT32(MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING,TRUE));
        require(MFCreateSourceReaderFromMediaSourceFn(source.Get(),options.Get(),&reader));
        ComPtr<IMFMediaType> type,actual;
        require(MFCreateMediaTypeFn(&type));
        require(type->SetGUID(MF_MT_MAJOR_TYPE,MFMediaType_Video));
        require(type->SetGUID(MF_MT_SUBTYPE,MFVideoFormat_RGB32));
        require(reader->SetCurrentMediaType(MF_SOURCE_READER_FIRST_VIDEO_STREAM,nullptr,type.Get()));
        require(reader->GetCurrentMediaType(MF_SOURCE_READER_FIRST_VIDEO_STREAM,&actual));
        UINT64 dims=0;
        require(actual->GetUINT64(MF_MT_FRAME_SIZE,&dims));
        width=U(dims>>32);height=U(dims);
        if(!width||!height||width>8192||height>8192||width*height>16777216)throw E_INVALIDARG;
        UINT32 step;
        stride=SUCCEEDED(actual->GetUINT32(MF_MT_DEFAULT_STRIDE,&step))?LONG(step):-LONG(width*4);
        pixels.resize(width*height*4);
        request();
    }
    static void rows(BYTE* dst,const BYTE* row,LONG step,U w,U h){
        for(U i=0;i<h;i++)memcpy(dst+i*w*4,row+int64_t(i)*step,w*4);
    }
    bool next(IWICImagingFactory* wic,ComPtr<IWICBitmapSource>& picture){
        ComPtr<IMFSample> sample;
        if(!samples->take(sample))return false;
        request();
        if(!sample)return false;
        ComPtr<IMFMediaBuffer> buffer;
        require(sample->ConvertToContiguousBuffer(&buffer));
        ComPtr<IMF2DBuffer> two;
        BYTE* first=nullptr;
        if(SUCCEEDED(buffer.As(&two))){
            LONG step=0;
            require(two->Lock2D(&first,&step));
            rows(pixels.data(),first,step,width,height);
            two->Unlock2D();
        }else{
            DWORD length=0;
            require(buffer->Lock(&first,nullptr,&length));
            auto step=stride<0?-int64_t(stride):int64_t(stride);
            if(step<width*4||step*(height-1)+width*4>length){buffer->Unlock();throw E_FAIL;}
            if(stride<0)first+=step*(height-1);
            rows(pixels.data(),first,stride,width,height);
            buffer->Unlock();
        }
        ComPtr<IWICBitmap> bmp;
        require(wic->CreateBitmapFromMemory(width,height,GUID_WICPixelFormat32bppBGR,width*4,U(pixels.size()),pixels.data(),&bmp));
        picture=bmp;
        return true;
    }
    ~Camera(){
        if(reader)reader->Flush(MF_SOURCE_READER_FIRST_VIDEO_STREAM);
        reader.Reset();
        if(source)source->Shutdown();
    }
};
#undef UI_PLATFORM_API
// Conversion and sample polling live on an MTA worker. Only the latest
// immutable RGBA buffer crosses to the UI thread, with a generation number
// to discard late notifications after a tab change or a new selection.
struct Session {
    HWND owner;
    U stream,sequence;
    std::wstring file;
    std::atomic<U> size;
    std::atomic<bool> quit{false},toggle{false},queued{false};
    std::mutex guard;
    std::shared_ptr<const Frame> latest;
    HANDLE thread=nullptr;
    HANDLE wake=nullptr;
    Session(HWND wnd,U key,U seq,U size,const std::wstring& path):
        owner(wnd),stream(key),sequence(seq),file(path),size(size){}
    void start(){
        wake=CreateEventW(nullptr,FALSE,FALSE,nullptr);
        if(!wake)throw E_OUTOFMEMORY;
        thread=CreateThread(nullptr,0,entry,this,0,nullptr);
        if(!thread)throw E_OUTOFMEMORY;
    }
    void command(){toggle=true;SetEvent(wake);}
    void resize(U area){if(area!=size){size=area;SetEvent(wake);}}
    void notify(U value){if(!quit)PostMessageW(owner,update,sequence,value);}
    std::shared_ptr<const Frame> take(){
        std::lock_guard<std::mutex> lock(guard);
        queued=false;
        return std::move(latest);
    }
    void send(IWICImagingFactory* wic,IWICBitmapSource* src,U area){
        UINT w=0,h=0;
        require(src->GetSize(&w,&h));
        if(!w||!h)throw E_FAIL;
        U x=area&65535,y=area>>16;
        if(!x||!y||x>3840||y>2160)throw E_INVALIDARG;
        Player::fit(x,y,w,h);
        ComPtr<IWICBitmapScaler> scaled;
        if(x!=w||y!=h){
            require(wic->CreateBitmapScaler(&scaled));
            require(scaled->Initialize(src,x,y,WICBitmapInterpolationModeLinear));
            src=scaled.Get();
        }
        ComPtr<IWICFormatConverter> convert;
        require(wic->CreateFormatConverter(&convert));
        require(convert->Initialize(src,GUID_WICPixelFormat32bppRGBA,WICBitmapDitherTypeNone,nullptr,0,WICBitmapPaletteTypeCustom));
        auto frame=std::make_shared<Frame>(stream,x,y);
        require(convert->CopyPixels(nullptr,frame->pitch,U(frame->rgba.size()),frame->rgba.data()));
        {
            std::lock_guard<std::mutex> lock(guard);
            latest=std::move(frame);
        }
        if(!queued.exchange(true)&&!PostMessageW(owner,update,sequence,0))queued=false;
    }
    void run(){
        Runtime platform;
        ComPtr<IWICImagingFactory> wic;
        require(CoCreateInstance(CLSID_WICImagingFactory,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&wic)));
        if(quit)return;
        if((stream>>16)==16){
            Camera camera;
            camera.open();
            bool active=false;
            while(!quit){
                ComPtr<IWICBitmapSource> image;
                if(camera.next(wic.Get(),image)){
                    send(wic.Get(),image.Get(),size);
                    if(!active){notify(playing);active=true;}
                }
                WaitForSingleObject(wake,10);
            }
            return;
        }
        Player player;
        player.open(file);
        U last=waiting,previous=0;
        while(!quit){
            if(toggle.exchange(false))player.toggle();
            U status=player.events->status.load();
            if(status!=last){
                notify(status);
                if(status==failed||status==denied)return;
                last=status;
            }
            U area=size;
            if(player.next(wic.Get(),area,area!=previous)){
                send(wic.Get(),player.bitmap.Get(),area);
                previous=area;
            }
            WaitForSingleObject(wake,(last==paused||last==ended)?100:12);
        }
    }
    static DWORD WINAPI entry(void* ptr){
        auto& self=*static_cast<Session*>(ptr);
        HRESULT init=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
        try{require(init);self.run();}
        catch(HRESULT hr){
            self.notify(hr==E_ACCESSDENIED?denied:
                hr==REGDB_E_CLASSNOTREG||hr==HRESULT_FROM_WIN32(ERROR_PROC_NOT_FOUND)?unsupported:failed);
        }catch(...){self.notify(failed);}
        if(SUCCEEDED(init))CoUninitialize();
        return 0;
    }
    ~Session(){
        if(thread){
            quit=true;SetEvent(wake);
            WaitForSingleObject(thread,INFINITE);
            CloseHandle(thread);
        }
        if(wake)CloseHandle(wake);
    }
};
static std::unique_ptr<Session> active;
static std::shared_ptr<const Frame> picture;
static U generation=0;
static void close(){picture.reset();active.reset();}
}
