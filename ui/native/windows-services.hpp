// Windows shell bindings only. The JAL control and its event handler own
// captions, geometry and state. Loading shell32 is deferred until activation.
#include <shellapi.h>
namespace shellUi {
constexpr UINT callback=WM_APP+20;
constexpr UINT_PTR expiry=0x70000000;
using Notify=BOOL (WINAPI*)(DWORD,PNOTIFYICONDATAW);
static Notify notify(){
    static auto fn=[]()->Notify{
        HMODULE lib=LoadLibraryExW(L"shell32.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
        return lib?reinterpret_cast<Notify>(GetProcAddress(lib,"Shell_NotifyIconW")):nullptr;
    }();
    return fn;
}
struct Icon { NOTIFYICONDATAW data{};bool temporary=false; };
static std::map<UINT,Icon> icons;
template<size_t N> static void caption(wchar_t (&out)[N],const std::wstring& text){
    size_t n=std::min(text.size(),N-1);
    if(n&&IS_HIGH_SURROGATE(text[n-1]))--n;
    std::copy_n(text.data(),n,out);
    out[n]=0;
}
static void remove(UINT id){
    auto it=icons.find(id);
    if(it==icons.end())return;
    if(it->second.temporary)KillTimer(it->second.data.hWnd,expiry+id);
    if(auto fn=notify())fn(NIM_DELETE,&it->second.data);
    icons.erase(it);
}
static void close(){while(!icons.empty())remove(icons.begin()->first);}
static UINT activate(HWND hwnd,const ui::Control& control){
    if(control.role!=18&&control.role!=20)return 10;
    auto fn=notify();
    if(!fn)return 10;
    auto id=control.id;
    auto previous=icons.find(id);
    if(previous!=icons.end()){
        bool toggle=control.role==20&&!previous->second.temporary;
        remove(id);
        if(toggle)return 4;
    }
    Icon icon{};
    icon.temporary=control.role==18;
    auto& d=icon.data;
    d.cbSize=sizeof(d);d.hWnd=hwnd;d.uID=id;
    d.uFlags=NIF_ICON|NIF_TIP|NIF_MESSAGE;
    d.uCallbackMessage=callback;
    d.hIcon=reinterpret_cast<HICON>(GetClassLongPtrW(hwnd,GCLP_HICONSM));
    if(!d.hIcon)d.hIcon=LoadIconW(nullptr,IDI_APPLICATION);
    caption(d.szTip,wide(icon.temporary||control.value.empty()?control.name:control.value));
    if(icon.temporary){
        d.uFlags|=NIF_INFO;
        d.dwInfoFlags=NIIF_INFO|NIIF_RESPECT_QUIET_TIME;
        caption(d.szInfoTitle,wide(control.name));
        caption(d.szInfo,wide(control.value));
    }
    if(!fn(NIM_ADD,&d))return 9;
    icons.emplace(id,icon);
    if(icon.temporary&&!SetTimer(hwnd,expiry+id,30000,nullptr)){
        remove(id);
        return 9;
    }
    return 5;
}
static bool expired(HWND hwnd,UINT_PTR timer){
    if(timer<expiry||timer>=expiry+65536)return false;
    UINT id=UINT(timer-expiry);
    auto i=icons.find(id);
    if(i!=icons.end()&&i->second.temporary&&i->second.data.hWnd==hwnd)remove(id);
    return true;
}
static UINT event(HWND hwnd,UINT id,UINT action){
    auto i=icons.find(id);
    if(i==icons.end()||i->second.data.hWnd!=hwnd)return 0;
    bool open=action==WM_LBUTTONUP||action==NIN_BALLOONUSERCLICK||action==NIN_KEYSELECT;
    bool done=action==NIN_BALLOONHIDE||action==NIN_BALLOONTIMEOUT;
    if((open||done)&&i->second.temporary)remove(id);
    if(open){
        if(IsIconic(hwnd))ShowWindow(hwnd,SW_RESTORE);
        SetForegroundWindow(hwnd);
        return 6;
    }
    return done?4:0;
}
}

#include <commdlg.h>
namespace videoUi {
static U suspended=0;
static bool choosing=false;
static void sync(){
    U size=jalUiMediaSize(scene.arena.get(),active->stream);
    if(!size)close();
    else active->resize(size);
}
static bool localMedia(const std::wstring& path){
    if(path.size()<5||path[1]!=L':'||path[2]!=L'\\'||path.find(L':',2)!=path.npos)return false;
    auto type=GetDriveTypeW(path.substr(0,3).c_str());
    if(type!=DRIVE_FIXED&&type!=DRIVE_REMOVABLE&&type!=DRIVE_CDROM&&type!=DRIVE_RAMDISK)return false;
    auto pos=path.find_last_of(L'.');
    if(pos==path.npos)return false;
    for(auto ext:{L".mp4",L".m4v",L".wmv",L".mov",L".mp3",L".m4a",L".aac",L".wav",L".flac",L".wma"})
        if(!_wcsicmp(path.c_str()+pos,ext))return true;
    return false;
}
static U choose(HWND owner,std::wstring& path){
    static auto picker=load<decltype(&GetOpenFileNameW)>(L"comdlg32.dll","GetOpenFileNameW");
    static auto error=load<decltype(&CommDlgExtendedError)>(L"comdlg32.dll","CommDlgExtendedError");
    std::vector<wchar_t> name(32768);
    OPENFILENAMEW data{};
    data.lStructSize=sizeof(data);data.hwndOwner=owner;
    data.lpstrFile=name.data();data.nMaxFile=DWORD(name.size());
    data.lpstrTitle=localized(L"选择本地视频或音频",L"Choose local video or audio");
    data.lpstrFilter=localized(L"媒体文件\0*.mp4;*.m4v;*.wmv;*.mov;*.mp3;*.m4a;*.aac;*.wav;*.flac;*.wma\0",
        L"Media files\0*.mp4;*.m4v;*.wmv;*.mov;*.mp3;*.m4a;*.aac;*.wav;*.flac;*.wma\0");
    data.Flags=OFN_EXPLORER|OFN_NOCHANGEDIR|OFN_DONTADDTORECENT|OFN_FILEMUSTEXIST|OFN_PATHMUSTEXIST|
        OFN_HIDEREADONLY|OFN_NONETWORKBUTTON|OFN_NODEREFERENCELINKS;
    choosing=true;
    BOOL ok=picker(&data);
    choosing=false;
    if(!ok)return error()?failed:cancelled;
    path=name.data();
    return localMedia(path)?idle:unsupported;
}
static U activate(HWND hwnd,U base,U role){
    if(!base||base>=65535||choosing||IsIconic(hwnd))return idle;
    U stream=(role==16?16u:17u)<<16|base;
    if(active&&active->stream!=stream)return failed;
    if(role==22||(role==16&&active)){close();return stopped;}
    if(role==21){
        if(active)active->command();
        return idle;
    }
    if(role!=17&&(role!=16||!linked.camera))return unsupported;
    if(!jalUiMediaSize(scene.arena.get(),stream))return idle;
    try{
        std::wstring path;
        if(role==17){
            auto selected=choose(hwnd,path);
            if(selected!=idle)return active?idle:selected;
        }
        // Common dialogs can run nested window procedures. Recheck the
        // actual scene and owner, without retaining a borrowed Control.
        if(!IsWindow(hwnd)||IsIconic(hwnd))return idle;
        auto size=jalUiMediaSize(scene.arena.get(),stream);
        if(!size)return idle;
        close();
        active=std::make_unique<Session>(hwnd,stream,++generation,size,path);
        active->start();
        return waiting;
    }catch(...){close();return failed;}
}
}
