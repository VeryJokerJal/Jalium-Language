// Run with a packaged Windows Gallery path. Only drive the child we start.
// Link user32 and dwmapi. The test requires D3D12 hardware.
#define UNICODE
#include <windows.h>
#include <dwmapi.h>
#include <cstdio>
#include <cwchar>
#include <initializer_list>

static DWORD pid;
static HWND app;
static BOOL CALLBACK locate(HWND h,LPARAM){
    DWORD owner=0;
    GetWindowThreadProcessId(h,&owner);
    wchar_t type[32]{};
    if(owner==pid&&GetClassNameW(h,type,32)&&!wcscmp(type,L"JaliumUI")){
        app=h;
        return FALSE;
    }
    return TRUE;
}
static bool send(HWND h,UINT msg,WPARAM w=0,LPARAM l=0,DWORD_PTR* result=nullptr){
    return h&&SendMessageTimeoutW(h,msg,w,l,SMTO_ABORTIFHUNG,5000,result);
}
static bool click(int id){return send(GetDlgItem(app,id),BM_CLICK);}
static bool label(int id,const wchar_t* expected){
    wchar_t text[128]{};
    return send(GetDlgItem(app,id),WM_GETTEXT,128,LPARAM(text))&&!wcscmp(expected,text);
}
static bool verifySearch(){
    HWND field=GetDlgItem(app,5);
    auto focused=[&](){
        GUITHREADINFO info{sizeof(info)};
        return GetGUIThreadInfo(GetWindowThreadProcessId(app,nullptr),&info)&&info.hwndFocus==field;
    };
    // The magnifier is part of the editor. The clear action must not sit
    // underneath its HWND, even though both share one visual frame.
    RECT idle{},filled{},clear{};
    if(!GetWindowRect(field,&idle))return false;
    const auto icon=MAKELPARAM(MulDiv(16,GetDpiForWindow(app),96),(idle.bottom-idle.top)/2);
    if(!send(field,WM_LBUTTONDOWN,MK_LBUTTON,icon)||!send(field,WM_LBUTTONUP,0,icon)||!focused()||
       !send(field,WM_SETTEXT,0,LPARAM(L"输入"))||!label(5,L"输入"))return false;
    HWND button=GetDlgItem(app,6);
    if(GetDlgItem(app,5)!=field||!GetWindowRect(field,&filled)||!GetWindowRect(button,&clear)||
       filled.left!=idle.left||filled.right>clear.left||clear.right>idle.right)return false;
    const auto center=MAKELPARAM((clear.right-clear.left)/2,(clear.bottom-clear.top)/2);
    if(!send(button,WM_LBUTTONDOWN,MK_LBUTTON,center)||!send(button,WM_LBUTTONUP,0,center))return false;
    for(int i=0;i<100&&!focused();i++)Sleep(5);
    return focused()&&GetDlgItem(app,5)==field&&!GetDlgItem(app,6)&&label(5,L"")&&
           GetWindowRect(field,&filled)&&EqualRect(&idle,&filled);
}
// RepeatButton exposes the same frame clock used for hover and press feedback.
// Verify a stationary hold, then keep moving without touching the system cursor.
static bool verifyPointerClock(){
    BOOL animations=TRUE;
    SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION,0,&animations,0);
    if(!animations)return true;
    HWND search=GetDlgItem(app,5);
    if(!send(search,WM_SETTEXT,0,LPARAM(L"RepeatButton"))||
       !click(30)||!label(9,L"RepeatButton")||!label(125,L"0"))return false;
    RECT r{};
    if(!GetWindowRect(GetDlgItem(app,119),&r))return false;
    MapWindowPoints(nullptr,app,(POINT*)&r,2);
    const int x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
    if(!send(app,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(x,y))||!label(125,L"1"))return false;
    // Wait for the first repeat (450 ms delay) before testing the 95 ms interval.
    for(int i=0;i<150&&label(125,L"1");i++){
        Sleep(20);
        if(!send(app,WM_PAINT))return false;
    }
    wchar_t before[32]{},after[32]{};
    if(!send(GetDlgItem(app,125),WM_GETTEXT,32,LPARAM(before))||_wtoi(before)<2)return false;
    for(int i=0;i<2400;i++){
        if(!PostMessageW(app,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(x+i%12,y)))return false;
    }
    Sleep(225);
    if(!send(app,WM_LBUTTONUP,0,MAKELPARAM(x,y)))return false;
    if(!send(GetDlgItem(app,125),WM_GETTEXT,32,LPARAM(after)))return false;
    printf("RepeatButton activations during movement: %d -> %d\n",_wtoi(before),_wtoi(after));
    Sleep(150);
    return _wtoi(after)>_wtoi(before)&&label(125,after)&&
        send(search,WM_SETTEXT,0,LPARAM(L""))&&click(30)&&label(9,L"LineChart");
}
static bool verifyTabs(HANDLE process){
    if(!click(911))return false;
    HWND passage=GetDlgItem(app,1050);
    wchar_t draw[4097]{},other[4097]{};
    auto read=[&](wchar_t* text){
        return GetDlgItem(app,1050)==passage&&(GetWindowLongW(passage,GWL_STYLE)&WS_VISIBLE)&&
            send(passage,WM_GETTEXT,4097,LPARAM(text))&&*text;
    };
    if(!read(draw)||!wcschr(draw,L'\n')||GetDlgItem(app,1051))return false;
    // Native WM_MOUSEWHEEL carries screen coordinates, including on HiDPI
    // monitors. Moving the directory must not move the code and vice versa.
    auto wheel=[&](int id,SHORT delta){
        RECT r{};
        if(!GetWindowRect(GetDlgItem(app,id),&r))return false;
        return send(app,WM_MOUSEWHEEL,MAKEWPARAM(0,delta),
            MAKELPARAM((r.left+r.right)/2,(r.top+r.bottom)/2));
    };
    UINT lines=3;
    SystemParametersInfoW(SPI_GETWHEELSCROLLLINES,0,&lines,0);
    if(lines!=0){
        // Follow an item that stays visible at both ends. Large system
        // settings and page mode can move the entire viewport out of view.
        SHORT notch=lines<2?240:120;
        const auto travel=16ull*lines*(notch/120);
        const int first=travel<600?int((travel+3)/40):0;
        const bool overlap=travel<600&&GetDlgItem(app,32+first);
        wchar_t expected[128]{};
        RECT before{},after{};
        if(overlap&&(!send(GetDlgItem(app,30+first),WM_GETTEXT,128,LPARAM(expected))||
                     !GetWindowRect(GetDlgItem(app,32+first),&before)))return false;
        auto settle=[](){Sleep(380);return send(app,WM_PAINT);};
        if(!wheel(30,-notch)||!settle()||(overlap&&!label(30,expected)))return false;
        if(overlap){
            // Follow one fully visible item across recycled slots. The D3D
            // frame precedes idle placement of the accessibility windows.
            const int expectedPx=MulDiv(int(travel),GetDpiForWindow(app),96);
            const auto deadline=GetTickCount64()+1000;
            for(;;){
                if(!GetWindowRect(GetDlgItem(app,32),&after))return false;
                const int shift=before.top-after.top;
                if(shift>=expectedPx-1&&shift<=expectedPx+1)break;
                if(GetTickCount64()>=deadline){
                    fprintf(stderr,"Directory wheel moved %d pixels, expected %d\n",shift,expectedPx);
                    return false;
                }
                Sleep(10);
            }
        }
        if(!read(other)||wcscmp(draw,other)||
           !wheel(1050,-notch)||!settle()||(overlap&&!label(30,expected))||
           !read(other)||!wcscmp(draw,other)||
           !wheel(30,notch)||!wheel(1050,notch)||!settle()||!label(30,L"LineChart")||
           !read(other)||wcscmp(draw,other))return false;
    }
    // Page keys should change the exposed source as well as the visible rows.
    if(GetDlgItem(app,921)||GetDlgItem(app,21)||!GetDlgItem(app,926))return false;
    if(!click(923)||!read(draw)||!send(app,WM_KEYDOWN,VK_NEXT)||!read(other)||!wcscmp(draw,other)||
       !send(app,WM_KEYDOWN,VK_PRIOR)||!read(other)||wcscmp(draw,other)||!click(924)||!read(draw))return false;
    if(!click(912)||!read(other)||!wcscmp(draw,other)||
       !click(911)||!read(other)||wcscmp(draw,other)||!click(910))return false;
    DWORD before=GetGuiResources(process,GR_USEROBJECTS);
    for(int i=0;i<12;i++){
        if(GetDlgItem(app,1050)||GetDlgItem(app,921)||GetDlgCtrlID(passage)||
           (GetWindowLongW(passage,GWL_STYLE)&WS_VISIBLE))return false;
        if(!click(911)||!read(other)||wcscmp(draw,other)||!click(910))return false;
    }
    DWORD after=GetGuiResources(process,GR_USEROBJECTS);
    printf("Source provider reused across 12 round trips, USER objects %lu -> %lu\n",before,after);
    return !before||after<=before+2;
}
// Measure the synchronous part of tab switches, but check provider identity
// instead of imposing a machine-dependent wall clock threshold.
static bool verifyDenseTabs(HANDLE process){
    UINT dpi=GetDpiForWindow(app);
    RECT size{0,0,MulDiv(1080,dpi,96),MulDiv(1080,dpi,96)};
    if(!AdjustWindowRectExForDpi(&size,WS_OVERLAPPEDWINDOW,FALSE,0,dpi)||
       !SetWindowPos(app,nullptr,0,0,size.right-size.left,size.bottom-size.top,
                     SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE)||!send(app,WM_PAINT))return false;
    HWND search=GetDlgItem(app,5);
    if(!send(search,WM_SETTEXT,0,LPARAM(L"HexEditor"))||!click(30)||!label(9,L"HexEditor"))return false;
    RECT r{};
    if(!GetWindowRect(GetDlgItem(app,130),&r)||
       !send(app,WM_MOUSEWHEEL,MAKEWPARAM(0,-WHEEL_DELTA),MAKELPARAM(r.left+2,r.top+2)))return false;
    wchar_t first[64]{};
    if(!send(GetDlgItem(app,130),WM_GETTEXT,64,LPARAM(first))||!*first)return false;
    constexpr int count=256;
    HWND bytes[count]{};
    for(int i=0;i<count;i++){
        bytes[i]=GetDlgItem(app,130+i);
        if(!IsWindowVisible(bytes[i]))return false;
    }
    DWORD before=GetGuiResources(process,GR_USEROBJECTS);
    ULONGLONG total=0;
    for(int pass=0;pass<8;pass++){
        if(!click(911)||!IsWindowVisible(GetDlgItem(app,1050)))return false;
        for(HWND h:bytes)if(!IsWindow(h)||IsWindowVisible(h)||GetDlgCtrlID(h))return false;
        auto start=GetTickCount64();
        if(!click(910))return false;
        total+=GetTickCount64()-start;
        for(int i=0;i<count;i++)
            if(GetDlgItem(app,130+i)!=bytes[i]||!IsWindowVisible(bytes[i]))return false;
        if(!label(130,first)||!label(120,L"49")||!label(123,L"书签 1"))return false;
    }
    DWORD after=GetGuiResources(process,GR_USEROBJECTS);
    printf("HexEditor reused %d byte providers, 8 returns in %llu ms, USER objects %lu -> %lu\n",
           count,total,before,after);
    // The first visit also creates the code viewer and its toolbar.
    return (!before||after<=before+16)&&send(search,WM_SETTEXT,0,LPARAM(L""))&&click(30)&&label(9,L"LineChart");
}
static int verify(HANDLE process){
    for(int i=0;i<200&&(!app||!IsWindowVisible(app));i++){
        if(WaitForSingleObject(process,40)!=WAIT_TIMEOUT)return 1;
        if(!app)EnumWindows(locate,0);
    }
    if(!IsWindowVisible(app)||!send(app,WM_PAINT)||!label(9,L"LineChart"))return 2;
    auto style=GetWindowLongPtrW(app,GWL_STYLE);
    if((style&WS_OVERLAPPEDWINDOW)!=WS_OVERLAPPEDWINDOW)return 3;
    DWORD corner=0;
    if(SUCCEEDED(DwmGetWindowAttribute(app,33,&corner,sizeof corner))&&corner!=2)return 4;
    RECT r{};POINT origin{};
    if(!GetWindowRect(app,&r)||!ClientToScreen(app,&origin))return 5;
    int y=(r.top+origin.y)/2;
    DWORD_PTR hit=0;
    for(int x=r.right-1;x>=r.right-MulDiv(160,GetDpiForWindow(app),96);x-=2){
        if(!send(app,WM_NCHITTEST,0,MAKELPARAM(x,y),&hit))return 6;
        if(hit==HTMAXBUTTON)break;
    }
    if(hit!=HTMAXBUTTON)return 7;
    if(!verifySearch())return 28;
    if(!verifyPointerClock())return 27;
    if(!verifyTabs(process))return 8;
    if(!verifyDenseTabs(process))return 29;
    if(!click(902)||!click(934)||!label(935,L"Hello, Jalium!")||!click(900))return 9;
    // Drive the same physical sizes across hosts with different defaults.
    if(!SetWindowPos(app,nullptr,0,0,1200,780,SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE)||
       !send(app,WM_PAINT)||!GetWindowRect(app,&r))return 18;
    auto start=GetTickCount64();
    if(!send(app,WM_ENTERSIZEMOVE))return 10;
    for(int k=1;k<=120;++k){
        if(!SetWindowPos(app,nullptr,0,0,r.right-r.left+k,r.bottom-r.top+k,
                         SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE)||!send(app,WM_PAINT))return 11;
    }
    if(!send(app,WM_EXITSIZEMOVE))return 12;
    RECT client{},plane{};
    if(!GetClientRect(app,&client)||!GetClientRect(FindWindowExW(app,nullptr,L"JaliumSurface",nullptr),&plane)
       ||!EqualRect(&plane,&client))return 13;
    printf("HTMAXBUTTON, corner=%lu, 120 synthetic resize/paint pairs in %llu ms\n",corner,GetTickCount64()-start);
    // Force WM_PAINT for every size and check that the input plane follows
    // the viewport. The renderer can still replace a pending display list.
    start=GetTickCount64();
    DWORD users=GetGuiResources(process,GR_USEROBJECTS);
    for(int k=0;k<100;k++){
        if(!SetWindowPos(app,nullptr,0,0,1280+3*k,780+2*k,
            SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE|SWP_NOREDRAW)||!send(app,WM_PAINT))return 19;
        if(!GetClientRect(app,&client)||!GetClientRect(FindWindowExW(app,nullptr,L"JaliumSurface",nullptr),&plane)
            ||!EqualRect(&client,&plane))return 20;
    }
    // A failed batch must not leak a deferred window position handle per frame.
    if(users&&GetGuiResources(process,GR_USEROBJECTS)>users+16)return 26;
    printf("100 forced resize/paint submissions in %llu ms\n",GetTickCount64()-start);
    // Cross the sidebar breakpoint and return to desktop before interacting.
    for(int width:{375,1050}){
        UINT dpi=GetDpiForWindow(app);
        RECT size{0,0,MulDiv(width,dpi,96),MulDiv(640,dpi,96)};
        if(!AdjustWindowRectExForDpi(&size,WS_OVERLAPPEDWINDOW,FALSE,0,dpi)||
           !send(app,WM_ENTERSIZEMOVE)||!SetWindowPos(app,nullptr,0,0,size.right-size.left,size.bottom-size.top,
            SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE)||!send(app,WM_PAINT)||!send(app,WM_EXITSIZEMOVE))return 21;
        if(bool(GetDlgItem(app,5))!=(width>=660)||!label(9,L"LineChart"))return 22;
    }
    if(!click(901)||!click(60)||!click(10)||!label(42,L"1")||!click(4))return 14;
    // Input must reclaim the JAL request stream without losing actions or
    // letting an older size replace the final layout.
    if(!click(10)||!send(app,WM_ENTERSIZEMOVE))return 23;
    for(int k=0;k<24;k++){
        auto flags=SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE|SWP_NOREDRAW;
        if(!SetWindowPos(app,nullptr,0,0,1100+k*10,750,flags)||!click(60)||
           !SetWindowPos(app,nullptr,0,0,1000+k,760,flags))return 24;
    }
    if(!send(app,WM_EXITSIZEMOVE)||!label(42,L"25")||!GetClientRect(app,&client)||
       !GetClientRect(FindWindowExW(app,nullptr,L"JaliumSurface",nullptr),&plane)||
       !EqualRect(&client,&plane)||!click(4))return 25;
    printf("24 ordered actions amid 48 alternating sizes, input and client synchronized\n");
    // Switching views removes the button that sent BN_CLICKED.
    for(int pass=0;pass<10;pass++)for(int i=0;i<9;i++){
        if(!click(10+i)||!click(81)||!GetDlgItem(app,100)||!click(4))return 15;
    }
    return 0;
}
// Do not send a synthetic paint here. The very first visible client must
// already have the Gallery surface, title and interactive providers.
static int startup(HANDLE process,WORD mode){
    auto start=GetTickCount64();
    for(;;){
        if(!app)EnumWindows(locate,0);
        if(app&&(mode==SW_HIDE||IsWindowVisible(app)))break;
        if(GetTickCount64()-start>10000||WaitForSingleObject(process,1)!=WAIT_TIMEOUT)return 30;
    }
    if(mode==SW_HIDE)return IsWindowVisible(app)?31:0; // close during setup
    HWND surface=FindWindowExW(app,nullptr,L"JaliumSurface",nullptr);
    wchar_t title[80]{};
    HWND codeTab=GetDlgItem(app,911);
    if(!GetWindowTextW(app,title,80)||wcscmp(title,L"Jalium UI Mini")||!surface||!codeTab){
        fprintf(stderr,"initial title='%ls', surface=%d, code tab=%d\n",title,surface!=nullptr,codeTab!=nullptr);
        return 32;
    }
    // The same swap chain must back the first visible frame and user input.
    if(FindWindowExW(surface,nullptr,L"JaliumSurface",nullptr))return 44;
    BOOL disabled=FALSE;
    if(SUCCEEDED(DwmGetWindowAttribute(app,DWMWA_TRANSITIONS_FORCEDISABLED,&disabled,sizeof disabled))&&disabled)
        return 47;
    auto covered=[&]{
        RECT a{},b{};
        return GetClientRect(app,&a)&&GetClientRect(surface,&b)&&a.right>0&&a.bottom>0&&EqualRect(&a,&b);
    };
    if(mode!=SW_SHOWMINNOACTIVE&&!covered())return 33;
    if(!send(app,WM_NULL)||!label(9,L"LineChart"))return 34;
    if(bool(IsZoomed(app))!=(mode==SW_SHOWMAXIMIZED)||bool(IsIconic(app))!=(mode==SW_SHOWMINNOACTIVE))return 35;
    if(IsZoomed(app)||IsIconic(app)){
        if(!PostMessageW(app,WM_SYSCOMMAND,SC_RESTORE,0))return 36;
        while(IsZoomed(app)||IsIconic(app)||!covered()){
            if(GetTickCount64()-start>12000||WaitForSingleObject(process,10)!=WAIT_TIMEOUT)return 37;
        }
    }
    if(!click(911)||!GetDlgItem(app,1050))return 38;
    if(mode==SW_SHOWNOACTIVATE){
        // Resize and change pages while the native opening transition runs.
        RECT bounds{};
        if(!GetWindowRect(app,&bounds)||!send(app,WM_ENTERSIZEMOVE))return 39;
        int w=bounds.right-bounds.left,h=bounds.bottom-bounds.top;
        constexpr UINT flags=SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE|SWP_NOREDRAW;
        for(int i=0;i<36;i++){
            if(!SetWindowPos(app,nullptr,0,0,w-6*(i<18?i:35-i),h,flags))return 40;
            if((i==8&&!click(912))||(i==24&&!click(911)))return 41;
            if(WaitForSingleObject(process,12)!=WAIT_TIMEOUT)return 42;
        }
        if(!send(app,WM_EXITSIZEMOVE)||!covered())return 43;
        if(FindWindowExW(app,nullptr,L"JaliumSurface",nullptr)!=surface)return 44;
        if(!GetDlgItem(app,1050)||!label(9,L"LineChart")||!covered())return 45;
    }
    if(!click(910)||GetDlgItem(app,1050))return 46;
    return 0;
}
static int run(const wchar_t* path,WORD mode,bool launch){
    app=nullptr;
    STARTUPINFOW info{};info.cb=sizeof info;
    info.dwFlags=STARTF_USESHOWWINDOW;info.wShowWindow=mode;
    if(!launch){
        // A hidden window suspends the frame clock. Exercise real pointer
        // feedback off the desktop without taking focus or moving the cursor.
        info.dwFlags|=STARTF_USEPOSITION;
        info.dwX=GetSystemMetrics(SM_XVIRTUALSCREEN)+GetSystemMetrics(SM_CXVIRTUALSCREEN)+64;
        info.dwY=0;
    }
    PROCESS_INFORMATION child{};
    // Count every process created by the application, even short-lived
    // children that exit before the first visible frame.
    HANDLE job=CreateJobObjectW(nullptr,nullptr);
    if(!job)return 64;
    if(!CreateProcessW(path,nullptr,nullptr,nullptr,FALSE,CREATE_SUSPENDED,nullptr,nullptr,&info,&child)){
        CloseHandle(job);return 65;
    }
    if(!AssignProcessToJobObject(job,child.hProcess)||ResumeThread(child.hThread)==DWORD(-1)){
        TerminateProcess(child.hProcess,66);
        CloseHandle(child.hThread);CloseHandle(child.hProcess);CloseHandle(job);return 66;
    }
    pid=child.dwProcessId;
    int result=launch?startup(child.hProcess,mode):verify(child.hProcess);
    if(app)PostMessageW(app,WM_CLOSE,0,0);
    if(WaitForSingleObject(child.hProcess,5000)==WAIT_TIMEOUT)TerminateProcess(child.hProcess,69);
    DWORD code=1;
    GetExitCodeProcess(child.hProcess,&code);
    CloseHandle(child.hThread);CloseHandle(child.hProcess);
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION stats{};
    if(!QueryInformationJobObject(job,JobObjectBasicAccountingInformation,&stats,sizeof stats,nullptr)||
       stats.TotalProcesses!=1||stats.ActiveProcesses!=0)result=67;
    CloseHandle(job);
    printf("Gallery mode=%u test=%d exit=%lu total=%lu remaining=%lu\n",
           unsigned(mode),result,code,stats.TotalProcesses,stats.ActiveProcesses);
    return result?result:code?16:0;
}
int wmain(int argc,wchar_t** argv){
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    if(argc==2)return run(argv[1],SW_SHOWNOACTIVATE,false);
    if(argc!=3||wcscmp(argv[1],L"--startup"))return 64;
    for(WORD mode:{SW_HIDE,SW_SHOWNOACTIVATE,SW_SHOWMAXIMIZED,SW_SHOWMINNOACTIVE}){
        int result=run(argv[2],mode,true);
        if(result)return result;
    }
    return 0;
}
