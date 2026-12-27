#pragma once
// The optional, application-bound Windows compatibility service only hosts
// IOleWindow objects with a real HWND. It has no scripting or URL interface.
#include <oleidl.h>
namespace oleUi {
struct Child {
    Microsoft::WRL::ComPtr<IOleWindow> object;
    HWND window=nullptr,original=nullptr;
    LONG_PTR style=0;
    RECT rect{};
    bool apartment=false,busy=false;
    uint32_t stream=0;
    static bool available(const GUID& id){return !IsEqualGUID(id,GUID_NULL);}
    bool own(HWND h)const{
        DWORD pid=0;
        return h&&GetWindowThreadProcessId(h,&pid)==GetCurrentThreadId()&&pid==GetCurrentProcessId();
    }
    bool attach(HWND owner,IOleWindow* instance){
        HWND h=nullptr;
        if(!owner||!instance||object||FAILED(instance->GetWindow(&h))||!own(h)||h==owner||
           IsChild(h,owner)||IsChild(owner,h))return false;
        original=GetParent(h);
        style=GetWindowLongPtrW(h,GWL_STYLE);
        if(!(style&WS_CHILD)&&!(style&WS_POPUP))return false;
        if(!GetWindowRect(h,&rect))return false;
        if((style&WS_CHILD)&&original)MapWindowPoints(nullptr,original,reinterpret_cast<POINT*>(&rect),2);
        SetLastError(0);
        if(!SetWindowLongPtrW(h,GWL_STYLE,(style&~(WS_POPUP|WS_VISIBLE))|WS_CHILD)&&GetLastError())return false;
        SetLastError(0);
        if(!SetParent(h,owner)&&GetLastError()){
            SetWindowLongPtrW(h,GWL_STYLE,style);
            return false;
        }
        object=instance;
        window=h;
        return true;
    }
    bool place(uint32_t pos,uint32_t extent){
        if(!extent||!own(window))return false;
        return SetWindowPos(window,HWND_TOP,pos&65535,pos>>16,extent&65535,extent>>16,
            SWP_NOACTIVATE|SWP_SHOWWINDOW)!=FALSE;
    }
    void release(){
        stream=0;
        HWND h=window;window=nullptr;
        if(own(h)){
            ShowWindow(h,SW_HIDE);
            SetParent(h,(style&WS_CHILD)&&IsWindow(original)?original:nullptr);
            SetWindowLongPtrW(h,GWL_STYLE,style&~WS_VISIBLE);
            if((style&WS_POPUP)&&IsWindow(original))SetWindowLongPtrW(h,GWLP_HWNDPARENT,LONG_PTR(original));
            SetWindowPos(h,nullptr,rect.left,rect.top,rect.right-rect.left,rect.bottom-rect.top,
                SWP_NOACTIVATE|SWP_NOZORDER|SWP_FRAMECHANGED);
        }
        object.Reset();
        if(apartment){apartment=false;OleUninitialize();}
    }
    uint32_t activate(HWND owner,uint32_t base,const GUID& clsid){
        if(busy)return 0;
        if(!available(clsid))return 10;
        busy=true;
        if(object){release();busy=false;return 4;}
        bool ok=false;
        if(SUCCEEDED(OleInitialize(nullptr))){
            apartment=true;
            Microsoft::WRL::ComPtr<IOleWindow> instance;
            if(SUCCEEDED(CoCreateInstance(clsid,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&instance))))
                ok=attach(owner,instance.Get());
        }
        if(ok)stream=base|(23u<<16);
        else release();
        busy=false;
        return ok?5:9;
    }
    void close(){
        if(busy)return;
        busy=true;release();busy=false;
    }
    ~Child(){close();}
};
}
