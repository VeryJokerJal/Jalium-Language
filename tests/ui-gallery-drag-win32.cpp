// --interactive, --interactive-code and --interactive-tabs require an idle,
// unlocked desktop. --benchmark and --tabs drive a hidden child without
// touching the cursor. Link user32, winmm.
#define UNICODE
#define NOMINMAX
#include <windows.h>
#include <mmsystem.h>
#include <algorithm>
#include <cstdio>
#include <cwchar>
#include <vector>
#include <cmath>
#include <chrono>

static DWORD pid;
static HWND window;
static BOOL CALLBACK findGallery(HWND h,LPARAM){
    DWORD owner=0;
    GetWindowThreadProcessId(h,&owner);
    wchar_t name[32]{};
    if(owner!=pid||!GetClassNameW(h,name,32)||wcscmp(name,L"JaliumUI"))return TRUE;
    window=h;
    return FALSE;
}
static bool button(DWORD flags){
    INPUT input{};
    input.type=INPUT_MOUSE;input.mi.dwFlags=flags;
    return SendInput(1,&input,sizeof input)==1;
}
static bool idle(){
    LASTINPUTINFO info{sizeof info};
    return GetLastInputInfo(&info)&&GetTickCount()-info.dwTime>1000&&
        !(GetAsyncKeyState(VK_LBUTTON)&0x8000)&&!(GetAsyncKeyState(VK_RBUTTON)&0x8000);
}
static int drag(HWND plane,DWORD thread,bool left,bool code){
    RECT r{},area{};
    SystemParametersInfoW(SPI_GETWORKAREA,0,&area,0);
    if(!GetWindowRect(window,&r))return 7;
    POINT edge{};
    const int hit=left?HTLEFT:HTBOTTOMRIGHT;
    for(int offset=2;offset<=20;offset++){
        POINT p{left?r.left+offset:r.right-offset,left?(r.top+r.bottom)/2:r.bottom-offset};
        bool ours=GetAncestor(WindowFromPoint(p),GA_ROOT)==window;
        DWORD_PTR result=0;
        if(SendMessageTimeoutW(window,WM_NCHITTEST,0,MAKELPARAM(p.x,p.y),SMTO_ABORTIFHUNG,1000,&result)
           &&ours&&int(result)==hit){edge=p;break;}
    }
    if(!edge.x||GetAsyncKeyState(VK_LBUTTON)&0x8000||!SetCursorPos(edge.x,edge.y))return 8;
    Sleep(45);
    if(GetAncestor(WindowFromPoint(edge),GA_ROOT)!=window||
       GetAsyncKeyState(VK_LBUTTON)&0x8000)return 9;
    if(!button(MOUSEEVENTF_LEFTDOWN))return 10;
    bool entered=false,interrupted=false;
    int changes=0,lastWidth=0,minWidth=99999,maxWidth=0,surfaces=0,lastSurface=0,uncovered=0;
    POINT last=edge;
    std::vector<int> deltas;
    Sleep(35);
    for(int k=0;k<=160;k++){
        POINT cursor{};
        if(!GetCursorPos(&cursor)||std::abs(cursor.x-last.x)>3||std::abs(cursor.y-last.y)>3||
            GetForegroundWindow()!=window||!(GetAsyncKeyState(VK_LBUTTON)&0x8000)){
            interrupted=true;break;
        }
        int dx=std::min(280L,(r.right-r.left)/4);
        int dy=std::min(120L,(r.bottom-r.top)/7);
        if(code&&left)dx=std::max(0L,r.right-r.left-610);
        if(code&&!left){
            dx=-std::max(0L,std::min(460L,area.right-r.right-16));
            dy=-std::max(0L,std::min(220L,area.bottom-r.bottom-16));
        }
        double t=1.-std::abs(k-80)/80.;
        last={edge.x+LONG((left?dx:-dx)*t),edge.y-LONG(left?0:dy*t)};
        if(!SetCursorPos(last.x,last.y)){interrupted=true;break;}
        Sleep(8);
        GUITHREADINFO info{sizeof info};
        if(GetGUIThreadInfo(thread,&info)&&(info.flags&GUI_INMOVESIZE))entered=true;
        RECT outer{},client{},cover{};
        if(!GetWindowRect(window,&outer)||!GetClientRect(window,&client)||!GetClientRect(plane,&cover)){interrupted=true;break;}
        if(cover.right!=lastSurface)surfaces++;
        lastSurface=cover.right;
        if(cover.right<client.right||cover.bottom<client.bottom)uncovered++;
        if(client.right!=lastWidth)changes++;
        lastWidth=client.right;
        minWidth=std::min(minWidth,lastWidth);maxWidth=std::max(maxWidth,lastWidth);
        deltas.push_back(std::abs(int(left?outer.left-r.left:outer.right-r.right)-int(last.x-edge.x)));
    }
    button(MOUSEEVENTF_LEFTUP);
    if(interrupted||deltas.empty())return 11;
    Sleep(200);
    RECT a{},b{};
    bool synced=GetClientRect(window,&a)&&GetClientRect(plane,&b)&&EqualRect(&a,&b);
    std::sort(deltas.begin(),deltas.end());
    printf("edge=%s modal=%d samples=%zu client_changes=%d surface_changes=%d range=%d..%d edge_error_p95=%dpx max=%dpx uncovered=%d synced=%d\n",
        left?"left":"bottom-right",entered,deltas.size(),changes,surfaces,minWidth,maxWidth,
        deltas[deltas.size()*95/100],deltas.back(),uncovered,synced);
    return entered&&synced&&maxWidth-minWidth>100?0:12;
}
// Pace the same deterministic width/height changes on each host. SetWindowPos
// is synchronous. Keep the message time separate from presentation intervals.
static int benchmark(){
    using namespace std::chrono;
    using Clock=steady_clock;
    auto send=[](HWND h,UINT msg){
        DWORD_PTR result=0;
        return h&&SendMessageTimeoutW(h,msg,0,0,SMTO_ABORTIFHUNG,5000,&result);
    };
    if(!send(window,WM_PAINT)||!GetDlgItem(window,9))return 21;
    HWND plane=FindWindowExW(window,nullptr,L"JaliumSurface",nullptr);
    if(!plane)return 22;
    constexpr UINT flags=SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE|SWP_NOREDRAW;
    for(int tab:{910,911,912}){
        if(!SetWindowPos(window,nullptr,0,0,1200,780,flags)||!send(window,WM_PAINT)||
           !send(GetDlgItem(window,tab),BM_CLICK)||(tab!=910&&!GetDlgItem(window,1050)))return 23;
        Sleep(250);
        if(!send(window,WM_ENTERSIZEMOVE))return 24;
        std::vector<int> times;
        auto next=Clock::now();
        for(int k=0;k<240;k++){
            // Cross the side bar breakpoint and the initial allocation size.
            const int t=k<60?k:k<180?120-k:k-240;
            auto start=Clock::now();
            if(!SetWindowPos(window,nullptr,0,0,1200+10*t,780+3*t,flags))return 25;
            times.push_back(int(duration_cast<microseconds>(Clock::now()-start).count()));
            next+=milliseconds(6);
            auto left=duration_cast<microseconds>(next-Clock::now()).count();
            if(left>1000)Sleep(DWORD(left/1000));
            while(Clock::now()<next)SwitchToThread();
        }
        Sleep(60);
        if(!send(window,WM_EXITSIZEMOVE))return 26;
        RECT a{},b{};
        if(!GetClientRect(window,&a)||!GetClientRect(plane,&b)||!EqualRect(&a,&b))return 27;
        std::sort(times.begin(),times.end());
        printf("tab=%d calls=%zu callback_median_us=%d callback_p95_us=%d max_us=%d\n",
               tab,times.size(),times[times.size()/2],times[times.size()*95/100],times.back());
    }
    return 0;
}
// The first open includes cold text layouts and glyphs. Measure the whole
// synchronous click as well as the independently traced presentation.
static int tabs(bool visible){
    using namespace std::chrono;
    auto send=[](HWND h,UINT msg){
        DWORD_PTR result=0;
        return h&&SendMessageTimeoutW(h,msg,0,0,SMTO_ABORTIFHUNG,5000,&result);
    };
    if(!send(window,WM_PAINT)||!GetDlgItem(window,911))return 31;
    if(visible)ShowWindow(window,SW_SHOWNOACTIVATE);
    Sleep(400);
    for(int pass=0;pass<=12;pass++)for(int tab:{911,912,911,910}){
        auto start=steady_clock::now();
        if(!send(GetDlgItem(window,tab),BM_CLICK))return 32;
        auto elapsed=duration_cast<microseconds>(steady_clock::now()-start).count();
        printf("pass=%d tab=%d click_us=%lld start_us=%lld\n",pass,tab,(long long)elapsed,
               (long long)duration_cast<microseconds>(start.time_since_epoch()).count());
        if(bool(GetDlgItem(window,1050))!=(tab!=910))return 33;
        if(tab!=910&&GetDlgItem(window,941))return 34;
        Sleep(50);
    }
    return 0;
}
// Match the release timestamp to present_us in the child. Only click
// when the pointer has remained still over this process's own window.
static int clickTabs(POINT last){
    using namespace std::chrono;
    auto overChild=[&]{
        POINT p{};
        return GetCursorPos(&p)&&p.x==last.x&&p.y==last.y&&
            GetAncestor(WindowFromPoint(p),GA_ROOT)==window;
    };
    // A test launched in the background may have a visible, topmost child
    // without keyboard focus. Activate it on the non-interactive heading
    // before measuring. Never click through another window.
    if(GetForegroundWindow()!=window){
        RECT r{};
        if(!idle()||!GetWindowRect(GetDlgItem(window,9),&r))return 11;
        last={(r.left+r.right)/2,(r.top+r.bottom)/2};
        if(GetAncestor(WindowFromPoint(last),GA_ROOT)!=window||!SetCursorPos(last.x,last.y))return 11;
        Sleep(65);
        if(!overChild()||(GetAsyncKeyState(VK_LBUTTON)&0x8000)||(GetAsyncKeyState(VK_RBUTTON)&0x8000))return 11;
        if(!button(MOUSEEVENTF_LEFTDOWN))return 10;
        Sleep(55);
        if(!button(MOUSEEVENTF_LEFTUP))return 10;
        Sleep(300);
        if(!overChild()||GetForegroundWindow()!=window)return 11;
        puts("Activated the test window on its heading");
    }
    auto underPointer=[&]{return GetForegroundWindow()==window&&overChild();};
    for(int pass=0;pass<3;pass++)for(int tab:{911,912,911,910}){
        RECT r{};POINT p{};
        auto h=GetDlgItem(window,tab);
        if(!h||!IsWindowVisible(h)||!IsWindowEnabled(h)||!GetWindowRect(h,&r))return 35;
        if(!GetCursorPos(&p)||p.x!=last.x||p.y!=last.y||GetForegroundWindow()!=window||
           (GetAsyncKeyState(VK_LBUTTON)&0x8000))return 11;
        last={(r.left+r.right)/2,(r.top+r.bottom)/2};
        if(!SetCursorPos(last.x,last.y))return 8;
        Sleep(45);
        if(!underPointer()||(GetAsyncKeyState(VK_LBUTTON)&0x8000))return 11;
        if(!button(MOUSEEVENTF_LEFTDOWN))return 10;
        Sleep(65);
        bool valid=underPointer()&&(GetAsyncKeyState(VK_LBUTTON)&0x8000);
        auto start=steady_clock::now();
        if(!button(MOUSEEVENTF_LEFTUP)||!valid)return 11;
        Sleep(95);
        DWORD_PTR result=0;
        if(!SendMessageTimeoutW(window,WM_NULL,0,0,SMTO_ABORTIFHUNG,3000,&result))return 36;
        if(bool(GetDlgItem(window,1050))!=(tab!=910))return 37;
        printf("pass=%d tab=%d release_us=%lld\n",pass,tab,
               (long long)duration_cast<microseconds>(start.time_since_epoch()).count());
    }
    return 0;
}
static int test(HANDLE child,bool code,bool hidden,bool switching,bool visible,bool pointerTabs){
    for(int n=0;n<100&&!window;n++){
        if(WaitForSingleObject(child,50)!=WAIT_TIMEOUT)return 2;
        EnumWindows(findGallery,0);
    }
    if(!window)return 3;
    if(hidden){
        timeBeginPeriod(1);
        int result=switching?tabs(visible):benchmark();
        timeEndPeriod(1);
        return result;
    }
    RECT area{};
    SystemParametersInfoW(SPI_GETWORKAREA,0,&area,0);
    int w=std::min(1180L,area.right-area.left-80),h=std::min(780L,area.bottom-area.top-90);
    SetWindowPos(window,HWND_TOPMOST,area.left+30,area.top+32,w,h,SWP_SHOWWINDOW);
    SetForegroundWindow(window);
    auto thread=GetWindowThreadProcessId(window,nullptr);
    for(int n=0;n<90&&!GetDlgItem(window,9);n++)Sleep(50);
    Sleep(450);
    HWND plane=FindWindowExW(window,nullptr,L"JaliumSurface",nullptr);
    if(!plane||!GetDlgItem(window,9))return 4;
    if(code){
        DWORD_PTR result=0;
        if(!SendMessageTimeoutW(GetDlgItem(window,911),BM_CLICK,0,0,SMTO_ABORTIFHUNG,2000,&result)
            ||!GetDlgItem(window,1050))return 13;
        Sleep(200);
    }
    for(int k=0;k<30&&!idle();k++)Sleep(100);
    if(!idle())return 5;
    POINT initial{};
    if(!GetCursorPos(&initial))return 6;
    printf("page=%s work=%ldx%ld dpi=%u\n",code?"code":"chart",area.right,area.bottom,GetDpiForWindow(window));
    timeBeginPeriod(1);
    int result=pointerTabs?clickTabs(initial):drag(plane,thread,false,code);
    if(!result&&!pointerTabs)result=drag(plane,thread,true,code);
    timeEndPeriod(1);
    if(result!=11&&GetForegroundWindow()==window)SetCursorPos(initial.x,initial.y);
    return result;
}
int wmain(int argc,wchar_t** argv){
    if(argc!=3&&argc!=4)return 64;
    bool codePage=!wcscmp(argv[1],L"--interactive-code");
    bool pointerTabs=!wcscmp(argv[1],L"--interactive-tabs");
    bool visible=!wcscmp(argv[1],L"--tabs-visible");
    bool switching=visible||!wcscmp(argv[1],L"--tabs");
    bool hidden=switching||!wcscmp(argv[1],L"--benchmark");
    if(!hidden&&!codePage&&!pointerTabs&&wcscmp(argv[1],L"--interactive"))return 64;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    if(!hidden&&!idle()){puts("Desktop not idle");return 5;}
    STARTUPINFOW startup{};startup.cb=sizeof startup;
    PROCESS_INFORMATION child{};
    if(hidden){startup.dwFlags=STARTF_USESHOWWINDOW;startup.wShowWindow=SW_HIDE;}
    if(argc==4){
        SECURITY_ATTRIBUTES sa{sizeof sa,nullptr,TRUE};
        startup.hStdError=CreateFileW(argv[3],GENERIC_WRITE,FILE_SHARE_READ,&sa,CREATE_NEW,0,nullptr);
        startup.hStdInput=startup.hStdOutput=CreateFileW(L"NUL",GENERIC_READ|GENERIC_WRITE,
            FILE_SHARE_READ|FILE_SHARE_WRITE,&sa,OPEN_EXISTING,0,nullptr);
        if(startup.hStdError==INVALID_HANDLE_VALUE||startup.hStdInput==INVALID_HANDLE_VALUE)return 65;
        startup.dwFlags|=STARTF_USESTDHANDLES;
        SetEnvironmentVariableW(L"JALIUM_UI_TRACE",L"1");
    }
    BOOL started=CreateProcessW(argv[2],nullptr,nullptr,nullptr,argc==4,0,nullptr,nullptr,&startup,&child);
    if(argc==4){CloseHandle(startup.hStdInput);CloseHandle(startup.hStdError);}
    if(!started)return 1;
    pid=child.dwProcessId;
    int code=test(child.hProcess,codePage,hidden,switching,visible,pointerTabs);
    if(window)PostMessageW(window,WM_CLOSE,0,0);
    if(WaitForSingleObject(child.hProcess,5000)==WAIT_TIMEOUT)TerminateProcess(child.hProcess,69);
    DWORD status=1;GetExitCodeProcess(child.hProcess,&status);
    CloseHandle(child.hThread);CloseHandle(child.hProcess);
    printf("drag test=%d child=%lu\n",code,status);
    return code?code:int(status);
}
