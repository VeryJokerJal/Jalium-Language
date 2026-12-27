// Only locally generated media. Never open a capture device in this test.
#define UNICODE
#define _UNICODE
#include <windows.h>
#include <wrl/client.h>
#include <dxgi.h>
#include <algorithm>
#include <cassert>
#include <cstdio>
#include "../ui/native/windows-media.hpp"
#include "../ui/native/windows-ole.hpp"
#ifdef NDEBUG
#error Media checks require active assertions
#endif
using namespace videoUi;
static UINT waitForStatus(HWND owner,Session& stream,UINT expected){
    auto start=GetTickCount64();
    while(GetTickCount64()-start<8000){
        MSG m;
        if(!PeekMessageW(&m,owner,update,update,PM_REMOVE)){Sleep(2);continue;}
        if(m.wParam!=stream.sequence)continue;
        if(m.lParam==0)picture=stream.take();
        else printf("status %llu\n",(unsigned long long)m.lParam);
        if(m.lParam==expected)return expected;
        if(m.lParam>=denied)return UINT(m.lParam);
    }
    return 0xffffffffu;
}
class LocalView final:public Callback<IOleWindow> {
public:
    HWND child=nullptr;
    HRESULT STDMETHODCALLTYPE GetWindow(HWND* result)override{*result=child;return S_OK;}
    HRESULT STDMETHODCALLTYPE ContextSensitiveHelp(BOOL)override{return E_NOTIMPL;}
    ~LocalView(){if(child)DestroyWindow(child);}
};
static void verifyLocalObject(){
    HWND a=CreateWindowExW(0,L"STATIC",L"first",0,0,0,500,300,nullptr,nullptr,GetModuleHandleW(nullptr),nullptr);
    HWND b=CreateWindowExW(0,L"STATIC",L"second",0,0,0,500,300,nullptr,nullptr,GetModuleHandleW(nullptr),nullptr);
    assert(a&&b);
    ComPtr<LocalView> view;
    view.Attach(new LocalView);
    oleUi::Child child;
    assert(child.activate(a,10,GUID_NULL)==10);
    assert(!child.attach(a,view.Get()));
    view->child=CreateWindowExW(0,L"STATIC",L"local",WS_CHILD,2,5,120,80,b,nullptr,GetModuleHandleW(nullptr),nullptr);
    assert(view->child);
    assert(!child.attach(b,view.Get()));
    assert(child.attach(a,view.Get()));
    assert(child.place(40+(20<<16),240+(155<<16)));
    RECT rect{};
    assert(GetParent(view->child)==a&&GetClientRect(view->child,&rect)&&rect.right==240&&rect.bottom==155);
    assert(child.place(4+(5<<16),140+(100<<16)));
    assert(GetClientRect(view->child,&rect)&&rect.right==140&&rect.bottom==100);
    child.close();
    assert(!child.window&&!child.object&&GetParent(view->child)==b);
    assert(GetClientRect(view->child,&rect)&&rect.right==120&&rect.bottom==80);
    view.Reset();DestroyWindow(a);DestroyWindow(b);
    puts("ok  local IOleWindow attach, resize and release, no registered COM component required");
}
int wmain(int argc,wchar_t** argv){
    verifyLocalObject();
    BYTE src[16]={1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16},dst[8]{};
    Camera::rows(dst,src+8,-8,1,2);
    assert(dst[0]==9&&dst[4]==1);
    Camera::rows(dst,src,8,1,2);
    assert(dst[0]==1&&dst[4]==9);
    U w=501,h=500;
    Player::fit(w,h,1280,720);
    assert(w==501&&h==281);
    Frame f(1,w,h);
    assert(f.pitch==2048&&f.rgba.size()==h*f.pitch);
    puts("ok  top-down and bottom-up camera rows, aspect ratio and D3D12 upload alignment");
    if(argc!=2)return 0;
    auto owner=CreateWindowExW(0,L"STATIC",L"Std.UI",0,0,0,0,0,HWND_MESSAGE,nullptr,GetModuleHandleW(nullptr),nullptr);
    assert(owner);
    {
        Session stream(owner,17u<<16|110,1,780|500u<<16,argv[1]);
        stream.start();
        assert(waitForStatus(owner,stream,playing)==playing);
        assert(waitForStatus(owner,stream,0)==0);
        assert(picture&&picture->width==780&&picture->height<=500);
        auto first=picture;
        for(int i=0;i<12&&picture->rgba==first->rgba;++i)assert(waitForStatus(owner,stream,0)==0);
        assert(picture->rgba!=first->rgba);
        stream.command();
        assert(waitForStatus(owner,stream,paused)==paused);
        stream.resize(400|256u<<16);
        for(int i=0;i<6&&picture->width!=400;i++)assert(waitForStatus(owner,stream,0)==0);
        assert(picture->width==400&&picture->height==256);
        stream.command();
        assert(waitForStatus(owner,stream,playing)==playing);
        assert(waitForStatus(owner,stream,0)==0);
    }
    {
        Session invalid(owner,17u<<16|110,2,640|480u<<16,std::wstring(argv[1])+L".missing.mp4");
        invalid.start();
        assert(waitForStatus(owner,invalid,failed)==failed);
    }
    DestroyWindow(owner);
    puts("ok  local media playback, sample replacement, pause, resize, resume, shutdown and missing files");
    return 0;
}
