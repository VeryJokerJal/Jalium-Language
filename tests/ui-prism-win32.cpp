// Run beside the packaged Prism app (Jalium.exe). Exercise only the window
// of the child this test starts. --inspect leaves each named state visible
// briefly for an external screenshot in an isolated test desktop.
#ifndef UNICODE
#define UNICODE
#endif
#define _UNICODE
#include <windows.h>
#include <cstdio>
#include <cwchar>
#include <initializer_list>

static HWND window;
static DWORD pid;
static bool inspect;
static BOOL CALLBACK find(HWND w,LPARAM){
    DWORD id=0;
    GetWindowThreadProcessId(w,&id);
    wchar_t name[80];
    if(id==pid&&GetClassNameW(w,name,80)&&!wcscmp(name,L"JaliumUI")){window=w;return FALSE;}
    return TRUE;
}
static bool caption(int id,const wchar_t* expected){
    wchar_t text[100]{};
    DWORD_PTR length=0;
    auto h=GetDlgItem(window,id);
    return h&&SendMessageTimeoutW(h,WM_GETTEXT,100,LPARAM(text),SMTO_ABORTIFHUNG,5000,&length)&&
        length&&!wcscmp(text,expected);
}
static bool click(int id){
    auto h=GetDlgItem(window,id);
    return h&&IsWindowEnabled(h)&&SendMessageTimeoutW(h,BM_CLICK,0,0,SMTO_ABORTIFHUNG,6000,nullptr);
}
static void state(const char* name){
    Sleep(150);puts(name);fflush(stdout);
    if(inspect)Sleep(1300);
}
static int verify(HANDLE process){
    for(int n=0;n<240;++n){
        if(WaitForSingleObject(process,80)!=WAIT_TIMEOUT)return 1;
        if(!window)EnumWindows(find,0);
        if(window&&caption(41,L"8"))break;
    }
    if(!window||!caption(41,L"8")||!caption(31,L"增大模糊")||!caption(30,L"减小模糊"))return 2;
    state("initial");
    if(!click(12)||!click(20)||!caption(41,L"40"))return 3;
    if(IsWindowEnabled(GetDlgItem(window,31))){
        if(!click(31)||!click(31)||!caption(41,L"48")||IsWindowEnabled(GetDlgItem(window,31)))return 4;
    }
    if(!click(21)||!caption(41,L"24"))return 5;
    state("acrylic");
    if(!click(22)||!caption(41,L"8"))return 6;
    if(IsWindowEnabled(GetDlgItem(window,32))){
        if(!click(32)||!caption(32,L"暂停"))return 7;
        state("playing");
        if(!click(32)||!caption(32,L"继续")||!click(32)||!caption(32,L"暂停"))return 8;
    }else if(!caption(32,L"静止"))return 9;
    if(!click(33)||!caption(41,L"8"))return 10;
    UINT dpi=GetDpiForWindow(window);
    RECT r{0,0,MulDiv(375,dpi,96),MulDiv(640,dpi,96)};
    if(!AdjustWindowRectExForDpi(&r,WS_OVERLAPPEDWINDOW,FALSE,0,dpi))return 11;
    if(!SetWindowPos(window,nullptr,0,0,r.right-r.left,r.bottom-r.top,SWP_NOMOVE|SWP_NOZORDER))return 11;
    for(int n=0;n<100&&GetDlgItem(window,4);++n)Sleep(50);
    RECT one{},two{};
    if(GetDlgItem(window,4)||!GetWindowRect(GetDlgItem(window,20),&one)||
       !GetWindowRect(GetDlgItem(window,30),&two)||one.bottom>=two.top)return 12;
    if(!click(12))return 13;
    state("compact");
    // Exercise the default window manager maximize and restore commands.
    auto style=GetWindowLongPtrW(window,GWL_STYLE);
    if((style&WS_OVERLAPPEDWINDOW)!=WS_OVERLAPPEDWINDOW)return 15;
    // The OS caption must expose HTMAXBUTTON for the Windows 11 Snap flyout.
    RECT outerBounds{};
    POINT clientOrigin{};
    if(!GetWindowRect(window,&outerBounds)||!ClientToScreen(window,&clientOrigin))return 17;
    int y=(outerBounds.top+clientOrigin.y)/2;
    bool foundMax=false;
    for(int x=outerBounds.right-1;x>=outerBounds.right-MulDiv(160,dpi,96);x-=3){
        DWORD_PTR hit=0;
        if(!SendMessageTimeoutW(window,WM_NCHITTEST,0,MAKELPARAM(x,y),SMTO_ABORTIFHUNG,2000,&hit))return 17;
        if(hit==HTMAXBUTTON){foundMax=true;break;}
    }
    if(!foundMax)return 17;
    for(int zoom:{1,0}){
        RECT client{},outer{};
        PostMessageW(window,WM_SYSCOMMAND,zoom?SC_MAXIMIZE:SC_RESTORE,0);
        for(int i=0;i<100&&bool(IsZoomed(window))!=bool(zoom);++i)Sleep(50);
        if(bool(IsZoomed(window))!=bool(zoom))return 15;
        Sleep(200);
        if(!GetWindowRect(window,&outer)||!GetClientRect(window,&client)||
            client.right>outer.right-outer.left||client.bottom>outer.bottom-outer.top)return 16;
        printf("zoom=%d viewport=%ldx%ld\n",zoom,client.right,client.bottom);
        state(zoom?"maximized":"restored");
    }
    return 0;
}
int wmain(int argc,wchar_t** argv){
    inspect=argc==2&&!wcscmp(argv[1],L"--inspect");
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    STARTUPINFOW start{};start.cb=sizeof(start);
    PROCESS_INFORMATION child{};
    wchar_t cmd[]=L"Jalium.exe";
    if(!CreateProcessW(L".\\Jalium.exe",cmd,nullptr,nullptr,FALSE,0,nullptr,nullptr,&start,&child))return 64;
    pid=child.dwProcessId;
    int status=verify(child.hProcess);
    if(window)PostMessageW(window,WM_CLOSE,0,0);
    DWORD code=1;
    if(WaitForSingleObject(child.hProcess,5000)==WAIT_TIMEOUT)TerminateProcess(child.hProcess,69);
    GetExitCodeProcess(child.hProcess,&code);
    CloseHandle(child.hThread);CloseHandle(child.hProcess);
    printf("Win32 Prism status=%d process=%lu\n",status,code);
    return status?status:code?14:0;
}
