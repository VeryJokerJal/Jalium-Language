#pragma once
// Add semantics to the existing HWND providers. The native edit context still
// owns the value, text ranges, selection, caret and input method.
#include <initguid.h>
#include <oleacc.h>
namespace accessibleUi {
struct Services {
    static inline Services* current=nullptr;
    ComPtr<IAccPropServices> properties;
    bool tried=false,apartment=false;
    Services(){current=this;}
    ~Services(){
        current=nullptr;
        properties.Reset();
        if(apartment)CoUninitialize();
    }
    static IAccPropServices* get(){
        if(!current)return nullptr;
        auto& s=*current;
        if(!s.tried){
            s.tried=true;
            s.apartment=SUCCEEDED(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED));
            if(s.apartment)CoCreateInstance(CLSID_AccPropServices,nullptr,CLSCTX_INPROC_SERVER,
                IID_IAccPropServices,reinterpret_cast<void**>(s.properties.GetAddressOf()));
        }
        return s.properties.Get();
    }
};
struct Annotations {
    LONG role=0;
    std::string metadata;
    void clear(HWND hwnd){
        if(!role)return;
        if(auto service=Services::get()){
            const MSAAPROPID ids[]={PROPID_ACC_ROLE,PROPID_ACC_NAME,PROPID_ACC_VALUE,PROPID_ACC_DESCRIPTION};
            service->ClearHwndProps(hwnd,OBJID_CLIENT,CHILDID_SELF,ids,4);
        }
        role=0;
        metadata.clear();
    }
    void update(HWND hwnd,const ui::Control& n){
        auto range=n.range();
        bool handle=n.role==3&&(n.flags&40)==32&&n.name==" ";
        LONG next=0;
        const std::string* key=nullptr;
        if(range){next=range.scrollbar?ROLE_SYSTEM_SCROLLBAR:ROLE_SYSTEM_SLIDER;key=&n.value;}
        else if(n.role==5){next=ROLE_SYSTEM_TEXT;key=&n.name;}
        else if(handle&&(n.flags&176)==176)next=ROLE_SYSTEM_TEXT;
        else if(handle&&(n.flags&128))next=ROLE_SYSTEM_TABLE;
        else if(handle&&(n.flags&16))next=ROLE_SYSTEM_PUSHBUTTON;
        else if(n.role==2&&n.value.size()==12&&!n.value.compare(0,8,"JAL:cell")){
            constexpr LONG roles[]={ROLE_SYSTEM_CELL,ROLE_SYSTEM_COLUMNHEADER,ROLE_SYSTEM_ROWHEADER,0};
            next=roles[(n.value[8]-'A')&3];
            key=&n.value;
        }
        if(next==role&&(!next||!key||metadata==*key))return;
        const bool same=role==next;
        if(!same)clear(hwnd);
        if(!next)return;
        auto service=Services::get();
        if(!service)return;
        auto put=[&](MSAAPROPID id,const std::wstring& str){
            service->SetHwndPropStr(hwnd,OBJID_CLIENT,CHILDID_SELF,id,str.c_str());
        };
        if(!same&&next!=ROLE_SYSTEM_TEXT&&next!=ROLE_SYSTEM_PUSHBUTTON){
            VARIANT v{};v.vt=VT_I4;v.lVal=next;
            service->SetHwndProp(hwnd,OBJID_CLIENT,CHILDID_SELF,PROPID_ACC_ROLE,v);
        }
        role=next;
        if(key)metadata=*key;
        if(range){
            auto& v=n.value;
            put(PROPID_ACC_NAME,wide(v.substr(0,range.first)));
            put(PROPID_ACC_VALUE,wide(v.substr(range.third+1,range.last-range.third-1)));
            put(PROPID_ACC_DESCRIPTION,wide(v.substr(range.first+1,range.second-range.first-1))+
                L" … "+wide(v.substr(range.second+1,range.third-range.second-1))+L" · ← ↑ → ↓ / Home / End");
            if(same)NotifyWinEvent(EVENT_OBJECT_VALUECHANGE,hwnd,OBJID_CLIENT,CHILDID_SELF);
        }else if(n.role==5){
            put(PROPID_ACC_NAME,wide(n.name));
            if(same)NotifyWinEvent(EVENT_OBJECT_NAMECHANGE,hwnd,OBJID_CLIENT,CHILDID_SELF);
        }else if(handle){
            put(PROPID_ACC_DESCRIPTION,next==ROLE_SYSTEM_TEXT?
                L"Ctrl+C / Ctrl+X / Ctrl+V / Ctrl+Z / Ctrl+Y":next==ROLE_SYSTEM_TABLE?
                L"← ↑ → ↓ / F2 / Enter / Ctrl+F / Ctrl+C / Ctrl+V / Ctrl+Z / Ctrl+Y":
                L"Alt+← / Alt+↑ / Alt+→ / Alt+↓ / Shift+F10 / Esc");
        }else{
            std::wstring desc;
            U state=(n.value[10]-'A')&15;
            if(state&1)desc+=localized(L"已选择 ",L"Selected ");
            if(state&2)desc+=localized(L"当前 ",L"Current ");
            if(state&4)desc+=localized(L"输入有误 ",L"Invalid ");
            if(state&8)desc+=localized(L"只读 ",L"Read only ");
            if(n.value[11]=='B')desc+=localized(L"升序",L"Ascending");
            if(n.value[11]=='C')desc+=localized(L"降序",L"Descending");
            put(PROPID_ACC_DESCRIPTION,desc);
        }
    }
};
}
