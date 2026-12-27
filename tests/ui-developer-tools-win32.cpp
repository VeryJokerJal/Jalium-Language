// Run with a Debug and a Release Gallery. Exercise only the two hidden
// processes started by this test, without sending keyboard input globally.
#define UNICODE
#include <windows.h>
#include <cstdio>
#include <cwchar>
#include <initializer_list>
static DWORD pid;
static HWND found;
static BOOL CALLBACK match(HWND h,LPARAM name){
    DWORD process=0;GetWindowThreadProcessId(h,&process);
    wchar_t type[64]{};
    if(process==pid&&GetClassNameW(h,type,64)&&!wcscmp(type,(const wchar_t*)name)){
        found=h;return FALSE;
    }
    return TRUE;
}
static HWND find(const wchar_t* name){
    found=nullptr;EnumWindows(match,LPARAM(name));return found;
}
template<class F> static bool waitFor(F check){
    for(int i=0;i<200;i++){if(check())return true;Sleep(25);}
    return false;
}
static bool send(HWND h,UINT m,WPARAM w=0,LPARAM l=0,DWORD_PTR* result=nullptr){
    return h&&SendMessageTimeoutW(h,m,w,l,SMTO_ABORTIFHUNG,3000,result);
}
static bool contains(HWND h,const wchar_t* s){
    wchar_t buf[512]{};
    return send(h,WM_GETTEXT,512,LPARAM(buf))&&wcsstr(buf,s);
}
static int verify(HWND app,bool debug){
    auto panel=[] {return find(L"JaliumInspector");};
    auto hud=[&] {return FindWindowExW(app,nullptr,L"JaliumHudSurface",nullptr);};
    auto widget=[&](int id){return GetDlgItem(id>=62000?panel():app,id);};
    auto click=[&](int id){return send(widget(id),BM_CLICK);};
    auto edit=widget(5);
    // The accessibility provider must have the shaped bounds on frame one.
    RECT brand{},sample{},next{};
    if(auto title=widget(2)){
        UINT dpi=GetDpiForWindow(app);
        if(!GetWindowRect(title,&brand)||brand.right-brand.left>=MulDiv(156,dpi,96)||
           brand.bottom-brand.top>=MulDiv(34,dpi,96))return 47;
    }
    if(!send(edit,WM_SETTEXT,0,LPARAM(L"TextBlock"))||!click(30)||!contains(widget(946),L"ClearType")||
       !contains(widget(945),L"灰度")||!contains(widget(944),L"自动"))return 48;
    // Provider windows can move after the D3D frame. Query the provider
    // before reading its bounds, as a screen reader would.
    auto boundsOf=[&](int id,RECT& bounds){
        auto h=widget(id);
        return send(h,WM_GETOBJECT,0,OBJID_QUERYCLASSNAMEIDX)&&GetWindowRect(h,&bounds);
    };
    auto measure=[&](const wchar_t* text,RECT& bounds){
        if(!send(widget(120),WM_SETTEXT,0,LPARAM(text)))return false;
        return waitFor([&]{return contains(widget(121),text)&&boundsOf(121,bounds);});
    };
    if(!measure(L"iii",sample)||!measure(L"WWW",next)||next.right-next.left<=sample.right-sample.left)return 49;
    for(int id:{945,946,945,944}){
        if(!(GetWindowLongW(widget(id),GWL_STYLE)&WS_TABSTOP)||!click(id)||
           !boundsOf(121,sample)||!EqualRect(&sample,&next))return 50;
    }
    if(widget(2)&&(!GetWindowRect(widget(2),&sample)||!EqualRect(&sample,&brand)))return 51;
    if(!send(edit,WM_SETTEXT,0,LPARAM(L"devtool"))||!widget(18)||widget(30))return 10;
    if(!click(22)||!widget(30))return 11;
    RECT initial[5]{};
    const int ids[]={5,30,900,9,91};
    for(int i=0;i<5;i++)if(!boundsOf(ids[i],initial[i]))return 12;
    auto unchanged=[&]{
        for(int i=0;i<5;i++){
            RECT r;
            if(!boundsOf(ids[i],r)||!EqualRect(&initial[i],&r))return false;
        }
        return true;
    };
    PostMessageW(edit,WM_KEYDOWN,VK_F12,1);
    PostMessageW(edit,WM_KEYDOWN,VK_F3,1);
    if(!debug){
        Sleep(350);
        if(!send(app,WM_NULL)||panel()||hud()||!unchanged())return 13;
        return 0;
    }
    if(!waitFor([&]{return panel()&&hud()&&widget(62100)&&(GetWindowLongW(hud(),GWL_STYLE)&WS_VISIBLE);})){
        printf("panel=%p hud=%p row=%p parentVisible=%d\n",panel(),hud(),widget(62100),IsWindowVisible(app));return 14;
    }
    HWND tools=panel();
    if(IsChild(app,tools)||GetDlgItem(app,62001)||!FindWindowExW(tools,nullptr,L"JaliumSurface",nullptr))return 15;
    if(!contains(widget(62010),L"开发者工具")||!unchanged())return 16;
    if(!(GetWindowLongW(widget(62100),GWL_STYLE)&WS_TABSTOP)||
       GetWindowLongW(widget(62101),GWL_STYLE)&WS_TABSTOP||
       GetWindowLongW(widget(62200),GWL_STYLE)&WS_TABSTOP)return 43;
    DWORD_PTR hit=0;
    if(!send(hud(),WM_NCHITTEST,0,0,&hit)||LRESULT(hit)!=HTTRANSPARENT)return 17;
    auto overlay=hud();
    if(!(GetWindowLongW(overlay,GWL_EXSTYLE)&WS_EX_NOREDIRECTIONBITMAP)||
       !click(4)||hud()!=overlay||!click(4)||hud()!=overlay||!unchanged())return 46;
    PostMessageW(widget(62100),WM_KEYDOWN,VK_F12,1ll<<30);
    PostMessageW(widget(62100),WM_KEYDOWN,VK_F3,1ll<<30);
    Sleep(80);
    if(panel()!=tools||!hud()||widget(62005)||widget(62006))return 18;
    if(!contains(widget(62016),L"可视树")||!contains(widget(62028),L"布局信息"))return 35;
    // Send approximately 48 DIPs to the tree and let the inspector's own
    // clock run. The first visible node should advance one 30-DIP row,
    // then return, without changing the application's layout.
    UINT lines=0;
    if(SystemParametersInfoW(SPI_GETWHEELSCROLLLINES,0,&lines,0)&&lines&&lines<=120){
        // The TextBlock example fits entirely in the default inspector.
        const UINT dpi=GetDpiForWindow(tools);
        if(!SetWindowPos(tools,nullptr,0,0,MulDiv(800,dpi,96),MulDiv(420,dpi,96),
                         SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE))return 19;
        auto label=[](HWND h,wchar_t* out){return send(h,WM_GETTEXT,64,LPARAM(out))&&*out;};
        wchar_t initialNode[64]{},nextNode[64]{};
        if(!label(widget(62400),initialNode)||!label(widget(62401),nextNode))return 52;
        POINT p{80,150};
        if(!ClientToScreen(tools,&p))return 53;
        auto scroll=[&](int delta,const wchar_t* expected){
            if(!send(tools,WM_MOUSEWHEEL,MAKEWPARAM(0,delta),MAKELPARAM(p.x,p.y)))return false;
            Sleep(250);
            return waitFor([&]{
                wchar_t node[64]{};
                if(!label(widget(62400),node))return false;
                return expected?!wcscmp(node,expected):wcscmp(node,initialNode)!=0;
            })&&unchanged();
        };
        int packet=MulDiv(3,WHEEL_DELTA,lines);
        if(!scroll(-packet,nextNode)||!scroll(packet,initialNode))return 54;
        // The normalized packet may have been a precision gesture. Also
        // exercise a full detent that needs the independent animation clock.
        const int detent=lines==1?2*WHEEL_DELTA:WHEEL_DELTA;
        if(!scroll(-detent,nullptr)||!scroll(detent,initialNode))return 55;
    }
    if(!click(62200)||widget(62101)||!click(62200)||!widget(62101))return 36;
    if(!send(tools,WM_KEYDOWN,VK_RIGHT)||!contains(widget(62018),L"主导航"))return 37;
    if(!click(62013)||widget(62101)||!click(62012)||!widget(62101))return 38;
    if(!send(widget(62011),WM_SETTEXT,0,LPARAM(L"#30"))||!contains(widget(62023),L"#30")||
        !contains(widget(62102),L"目录列表")||widget(62104))return 39;
    if(!contains(widget(62710),L"Margin")||!contains(widget(62720),L"Border")||
        !contains(widget(62730),L"Padding")||!contains(widget(62740),L"Content")||
        !contains(widget(62734),L"42")||!contains(widget(62741),L"×"))return 44;
    // Both a native row provider and empty indentation route movement to
    // the inspector without moving selection, focus or application bounds.
    if(!send(widget(62102),WM_MOUSEMOVE,0,MAKELPARAM(12,12))||
       !send(tools,WM_MOUSEMOVE,0,MAKELPARAM(12,152))||
       !send(tools,WM_MOUSELEAVE)||!send(tools,WM_CANCELMODE)||
       !contains(widget(62023),L"#30")||!unchanged())return 45;
    if(!click(62015)||!contains(widget(62023),L"#60004")||!click(62014))return 40;
    if(!click(62013)||!unchanged())return 41;
    if(!SetWindowPos(tools,nullptr,0,0,680,540,SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE)||!unchanged())return 19;
    if(!click(62002)||!contains(widget(62002),L"取消拾取"))return 20;
    if(!send(app,WM_KEYDOWN,VK_ESCAPE)||!contains(widget(62002),L"拾取元素"))return 21;
    if(!click(62002)||!hud()||panel()!=tools)return 22;
    auto row=widget(30);
    PostMessageW(row,WM_MOUSEMOVE,0,MAKELPARAM(14,14));
    PostMessageW(row,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(14,14));
    PostMessageW(row,WM_LBUTTONUP,0,MAKELPARAM(14,14));
    if(!waitFor([&]{return contains(widget(62023),L"#30");}))return 23;
    if(!click(62015)||!contains(widget(62018),L"目录列表")||!unchanged())return 42;
    if(!click(62004)||!click(911)||!widget(62100))return 24;
    if(!click(62007)||widget(62100))return 25;
    PostMessageW(widget(62001),WM_KEYDOWN,VK_F12,1);
    if(!waitFor([&]{return !panel();})||!hud())return 26;
    if(!send(app,WM_KEYDOWN,VK_F3)||hud())return 27;
    if(!click(910)||!unchanged())return 28;
    for(int i=0;i<3;i++){
        if(!send(app,WM_KEYDOWN,VK_F12)||!panel())return 29;
        if(i==0&&!click(62001))return 30;
        if(i==1&&!send(panel(),WM_CLOSE))return 31;
        if(i==2&&!send(app,WM_KEYDOWN,VK_F12))return 32;
        if(!waitFor([&]{return !panel();})||hud()||!unchanged())return 33;
    }
    if(!send(app,WM_KEYDOWN,VK_F12)||!panel()||!send(app,WM_KEYDOWN,VK_F3)||!hud())return 34;
    return 0;
}
static int run(const wchar_t* path,bool debug){
    STARTUPINFOW start{};start.cb=sizeof start;
    start.dwFlags=STARTF_USESHOWWINDOW;start.wShowWindow=SW_HIDE;
    PROCESS_INFORMATION child{};
    if(!CreateProcessW(path,nullptr,nullptr,nullptr,FALSE,0,nullptr,nullptr,&start,&child))return 64;
    pid=child.dwProcessId;
    HWND app{};
    int result=waitFor([&]{app=find(L"JaliumUI");return app&&GetDlgItem(app,5)&&GetDlgItem(app,900);})?verify(app,debug):65;
    if(app)PostMessageW(app,WM_CLOSE,0,0);
    if(WaitForSingleObject(child.hProcess,5000)==WAIT_TIMEOUT)TerminateProcess(child.hProcess,69);
    DWORD code=1;GetExitCodeProcess(child.hProcess,&code);
    CloseHandle(child.hThread);CloseHandle(child.hProcess);
    printf("Gallery %s test=%d exit=%lu\n",debug?"debug":"release",result,code);
    return result?result:code?66:0;
}
int wmain(int argc,wchar_t** argv){
    if(argc!=3)return 64;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    int code=run(argv[1],true);
    return code?code:run(argv[2],false);
}
