// Secondary JUI1 surfaces live on the same window thread as the target.
// Each owns its render worker, swap chain and input providers. No application
// layout or text drawing is performed here.
namespace debugUi {
constexpr UINT refreshTarget=WM_APP+24;
constexpr UINT contact=WM_APP+25;
static HWND target;
static bool busy=false;
struct Surface {
    HWND window{},plane{};
    std::unique_ptr<RenderThread> worker;
    ui::Scene view;
    WidgetSet providers;
    WheelDistance wheel;
    WindowClock clock;
    int captionTheme=-1;
    void close(){
        if(!window)return;
        auto old=window;
        clock.stop(old);
        captionTheme=-1;wheel={};
        window=nullptr;
        if(hudPlane==old)hudPlane=nullptr;
        plane=nullptr;
        worker.reset();
        DestroyWindow(old);
        providers={};
        view.invalidate();
    }
};
static Surface panel,hud;
static void trackLeave(HWND h){
    TRACKMOUSEEVENT track{sizeof track,TME_LEAVE,h,0};
    TrackMouseEvent(&track);
}
// A delayed leave from a child HWND must not cancel a newer row hover.
static void leavePanel(){
    if(busy||!panel.window||GetCapture()==panel.window)return;
    POINT p{};
    if(GetCursorPos(&p)){
        auto h=WindowFromPoint(p);
        if(h==panel.window||IsChild(panel.window,h)){
            RECT r{};
            GetClientRect(panel.window,&r);
            ScreenToClient(panel.window,&p);
            if(PtInRect(&r,p))return;
        }
    }
    SendMessageW(panel.window,contact,13,0);
}
static LRESULT CALLBACK proc(HWND,UINT,WPARAM,LPARAM);
static LRESULT CALLBACK provider(HWND h,UINT msg,WPARAM key,LPARAM l){
    ActiveControl active(h);
    auto original=reinterpret_cast<WNDPROC>(GetWindowLongPtrW(h,GWLP_USERDATA));
    if(!original)return DefWindowProcW(h,msg,key,l);
    if(msg==WM_NCHITTEST){
        auto it=panel.providers.active.find(GetDlgCtrlID(h));
        if(GetDlgCtrlID(h)==62020||(it!=panel.providers.active.end()&&it->second.outsideClip(l)))return HTTRANSPARENT;
    }
    if(msg==WM_PAINT){ValidateRect(h,nullptr);return 0;}
    if(msg==WM_ERASEBKGND)return 1;
    if(msg==WM_CHAR&&key==VK_RETURN){
        if(!(l&(1ll<<30)))SendMessageW(h,BM_CLICK,0,0);
        return 0;
    }
    if(!busy&&panel.window){
        if(msg==WM_MOUSEMOVE||msg==WM_LBUTTONDOWN||msg==WM_LBUTTONUP){
            POINT p{GET_X_LPARAM(l),GET_Y_LPARAM(l)};
            MapWindowPoints(h,panel.window,&p,1);
            SendMessageW(panel.window,contact,msg==WM_MOUSEMOVE?16:msg==WM_LBUTTONDOWN?11:12,MAKELPARAM(p.x,p.y));
            if(msg==WM_MOUSEMOVE)trackLeave(h);
        }else if(msg==WM_MOUSELEAVE){
            leavePanel();
        }else if(msg==WM_CANCELMODE){
            SendMessageW(panel.window,contact,13,0);
        }
    }
    return CallWindowProcW(original,h,msg,key,l);
}
static void create(Surface& s,bool overlay){
    const auto instance=GetModuleHandleW(nullptr);
    const wchar_t* name=overlay?L"JaliumHudSurface":L"JaliumInspector";
    WNDCLASSW cls{};
    cls.lpfnWndProc=proc;cls.hInstance=instance;cls.lpszClassName=name;
    cls.hCursor=LoadCursorW(nullptr,IDC_ARROW);
    if(!RegisterClassW(&cls)&&GetLastError()!=ERROR_CLASS_ALREADY_EXISTS)throw E_FAIL;
    if(overlay){
        s.window=CreateWindowExW(WS_EX_NOACTIVATE|WS_EX_TRANSPARENT|WS_EX_NOREDIRECTIONBITMAP,name,L"",WS_CHILD|WS_CLIPSIBLINGS,
            0,0,1,1,target,nullptr,instance,nullptr);
        hudPlane=s.plane=s.window;
    }else{
        MONITORINFO monitor{sizeof monitor};
        if(!GetMonitorInfoW(MonitorFromWindow(target,MONITOR_DEFAULTTONEAREST),&monitor))throw E_FAIL;
        auto work=monitor.rcWork;
        RECT app{};GetWindowRect(target,&app);
        auto dpi=GetDpiForWindow(target);
        RECT initial{0,0,MulDiv(1080,dpi,96),MulDiv(760,dpi,96)};
        AdjustWindowRectExForDpi(&initial,WS_OVERLAPPEDWINDOW,FALSE,0,dpi);
        LONG w=std::min(initial.right-initial.left,work.right-work.left);
        LONG h=std::min(initial.bottom-initial.top,work.bottom-work.top);
        auto pad=MulDiv(10,dpi,96);
        LONG left=app.right+pad;
        if(left+w>work.right)left=app.left-pad-w>=work.left?app.left-pad-w:work.right-pad-w;
        s.window=CreateWindowExW(0,name,L"Jalium",WS_OVERLAPPEDWINDOW|WS_CLIPCHILDREN,
            std::max(work.left,left),std::clamp(app.top,work.top,work.bottom-h),w,h,
            nullptr,nullptr,instance,nullptr);
        if(!s.window)throw E_FAIL;
        s.plane=CreateWindowExW(0,L"JaliumSurface",L"",WS_CHILD|WS_VISIBLE,
            0,0,1,1,s.window,nullptr,instance,nullptr);
    }
    if(!s.plane)throw E_FAIL;
    s.view.expandVertices=false;
    s.view.atlas=scene.atlas;
    s.worker=std::make_unique<RenderThread>(s.view.app,false);
    s.worker->attach(s.window,s.plane,s.view);
}
static void paint(Surface& s,U channel,U kind=1,int x=0,int y=0,const std::string& text={}){
    const bool overlay=channel==32;
    if(!s.window)create(s,overlay);
    const bool minimized=IsIconic(s.window);
    if(minimized&&!overlay)s.clock.stop(s.window);
    if(minimized&&kind!=10&&kind!=13)return;
    U dpi=GetDpiForWindow(s.window);
    RECT r{};GetClientRect(overlay?target:s.window,&r);
    if(overlay){
        int margin=MulDiv(4,dpi,96);
        int w=std::min(int(r.right)-2*margin,MulDiv(404,dpi,96)),h=MulDiv(118,dpi,96);
        if(w<MulDiv(264,dpi,96))return;
        RECT old{};GetClientRect(s.window,&old);
        if(old.right!=w||old.bottom!=h||GetTopWindow(target)!=s.window)
            SetWindowPos(s.window,HWND_TOP,margin,margin,w,h,SWP_NOACTIVATE);
        r.right=w;r.bottom=h;
    }
    U w=MulDiv(r.right,96,dpi),h=MulDiv(r.bottom,96,dpi);
    // A minimized inspector can still cancel a hover or receive Close.
    bool inactive=!overlay&&(minimized||w<420||h<306);
    if(inactive)s.clock.stop(s.window);
    if(inactive&&kind!=10&&kind!=13)return;
    if(inactive){w=1080;h=760;}
    if(renderer)renderer->reclaim();
    auto before=scene.app.debugMode;
    bool redraw=false;
    const U flags=windowFlags()|(kind==14?s.wheel.precisionFlag:0u);
    if(!scene.app.request(kind,w,h,x,y,inactive?1000:(1000*r.right+w/2)/w,flags,s.view.frame,text,channel,&redraw))throw E_INVALIDARG;
    if(!overlay&&(redraw||before!=scene.app.debugMode||kind==6||kind==7||kind==10||kind==12))
        PostMessageW(target,refreshTarget,0,0);
    if(inactive)return;
    if(!s.view.decode(w,h,r.right,r.bottom,true))throw E_INVALIDARG;
    if(!overlay){
        // Only the inspector requested this clock. Do not tick the app.
        if(s.view.animated()&&!s.clock.pending){
            if(kind!=17)s.clock.display(s.window);
            s.clock.arm(s.window,kind!=17);
        }else if(!s.view.animated())s.clock.stop(s.window);
        syncWidgets(s.window,dpi,retainDeferredFocus(kind),s.view,s.providers,provider);
        // Match the Web tree's single Tab stop. Off-screen selection falls
        // back to the first rendered item until arrow navigation reveals it.
        U current=0;
        for(const auto& c:s.view.controls)if(c.parent==62008&&(!current||c.selected()))current=c.id;
        for(const auto& [id,widget]:s.providers.active){
            if(id<62100||id>=62300||widget.role==2)continue;
            auto flags=GetWindowLongPtrW(widget.window,GWL_STYLE);
            if(bool(flags&WS_TABSTOP)!=(id==current))
                SetWindowLongPtrW(widget.window,GWL_STYLE,id==current?flags|WS_TABSTOP:flags&~WS_TABSTOP);
        }
        RECT old{};GetClientRect(s.plane,&old);
        if(old.right!=r.right||old.bottom!=r.bottom||GetTopWindow(s.window)!=s.plane)
            SetWindowPos(s.plane,HWND_TOP,0,0,r.right,r.bottom,SWP_NOACTIVATE|SWP_NOREDRAW);
        auto c=s.view.background;
        BOOL dark=c.r*.30f+c.g*.59f+c.b*.11f<.50f;
        if(s.captionTheme!=dark){
            s.captionTheme=dark;
            DwmSetWindowAttribute(s.window,20,&dark,sizeof dark);
        }
    }
    TextInput input{};
    input.mask=overlay?TextMask::gray:textMask(scene.app.textRendering);
    if(!overlay&&GetFocus()&&IsChild(s.window,GetFocus())){
        input=captureInput(dpi,input.mask);
    }
    input.dpi=dpi;
    s.worker->publish(&s.view,r.right,r.bottom,input);
}
struct Guard {
    Guard(){busy=true;}
    ~Guard(){busy=false;}
};
static void close(){
    Guard guard;
    target=nullptr;
    panel.close();
    hud.close();
}
static void sample(){
    if(renderer){
        static ULONGLONG last=0;
        static U before=0,fps=0;
        auto now=GetTickCount64();
        auto frames=renderer->presented.load();
        if(now-last>=1000){
            fps=last&&frames>=before?U(1000ull*(frames-before)/(now-last)):0;
            before=frames;last=now;
        }
        scene.app.debugClock=U(now);
        scene.app.debugLayout=0x80000000u|(std::min(32767u,fps)<<16)|(scene.app.debugLayout&65535);
        scene.app.debugRender=std::min(65535u,renderer->renderUs.load())|(std::min(65535u,renderer->presentUs.load())<<16);
    }
}
static void refreshHud(){
    if(!target||busy||!hud.window)return;
    Guard guard;
    sample();
    paint(hud,32);
}
static void dismissInactive(){
    if(busy)return;
    Guard guard;
    if(!(scene.app.debugMode&2))panel.close();
    if(!(scene.app.debugMode&4))hud.close();
}
static void update(HWND owner){
    if(busy)return;
    Guard guard;
    target=owner;
    if(scene.app.debugMode&4)paint(hud,32);
    else hud.close();
    if(scene.app.debugMode&2)paint(panel,16);
    else panel.close();
}
static void event(U kind,int x=0,int y=0,const std::string& text={}){
    if(busy||!target||!panel.window||!(scene.app.debugMode&2))return;
    auto before=scene.app.debugMode;
    {
        Guard guard;
        paint(panel,16,kind,x,y,text);
    }
    auto after=scene.app.debugMode;
    if((after&8)&&!(before&8))SetForegroundWindow(target);
}
static LRESULT CALLBACK proc(HWND hwnd,UINT msg,WPARAM key,LPARAM l){
    try{
        if(msg==WM_ERASEBKGND)return 1;
        if(msg==WM_PAINT){
            PAINTSTRUCT p{};BeginPaint(hwnd,&p);EndPaint(hwnd,&p);
            return 0;
        }
        if(msg==WM_NCHITTEST&&hwnd==hud.window)return HTTRANSPARENT;
        if(msg==firstFrameReady){
            if(hwnd==hud.window)ShowWindow(hwnd,SW_SHOWNOACTIVATE);
            if(hwnd==panel.window){
                ShowWindow(hwnd,SW_SHOW);
                if(scene.app.debugMode&8)SetForegroundWindow(target);
                else applyControlFocus(hwnd,panel.providers);
            }
            return 0;
        }
        if(msg==renderFailed&&target){
            PostMessageW(target,WM_KEYDOWN,hwnd==hud.window?VK_F3:VK_F12,1);
            return 0;
        }
        if(hwnd!=panel.window)return DefWindowProcW(hwnd,msg,key,l);
        switch(msg){
            case WM_MOVE:case WM_DISPLAYCHANGE:
                panel.clock.display(hwnd,msg==WM_DISPLAYCHANGE);
                break;
            case WM_TIMER:{
                auto& clock=panel.clock;
                if(key!=1||!clock.pending)return 0;
                const auto elapsed=busy?0:clock.frames.advance(FrameTrace::now());
                if(!elapsed){clock.arm(hwnd,false);return 0;}
                clock.stop(hwnd);
                event(17,int(elapsed));
                return 0;
            }
            case WM_SETCURSOR:{
                auto it=panel.providers.active.find(62020);
                POINT p{};RECT r{};
                if(LOWORD(l)==HTCLIENT&&it!=panel.providers.active.end()&&
                   GetCursorPos(&p)&&GetWindowRect(it->second.window,&r)&&PtInRect(&r,p)){
                    SetCursor(LoadCursorW(nullptr,IDC_SIZEWE));
                    return TRUE;
                }
                break;
            }
            case WM_GETMINMAXINFO:{
                DefWindowProcW(hwnd,msg,key,l);
                auto info=reinterpret_cast<MINMAXINFO*>(l);
                U dpi=GetDpiForWindow(hwnd);
                RECT r{0,0,MulDiv(560,dpi,96),MulDiv(360,dpi,96)};
                AdjustWindowRectExForDpi(&r,WS_OVERLAPPEDWINDOW,FALSE,0,dpi);
                info->ptMinTrackSize={r.right-r.left,r.bottom-r.top};
                return 0;
            }
            case WM_DPICHANGED:{
                auto r=reinterpret_cast<RECT*>(l);
                SetWindowPos(hwnd,nullptr,r->left,r->top,r->right-r->left,r->bottom-r->top,SWP_NOZORDER);
                return 0;
            }
            case WM_SIZE:event(key==SIZE_MINIMIZED?13:1);return 0;
            case WM_ACTIVATE:
                if(LOWORD(key)==WA_INACTIVE)event(13);
                break;
            case WM_CLOSE:
                if(!busy&&target)event(10,VK_F12);
                return 0;
            case focusAfterLayout:
                if(GetForegroundWindow()==hwnd)applyControlFocus(hwnd,panel.providers);
                return 0;
            case WM_COMMAND:{
                auto it=panel.providers.active.find(LOWORD(key));
                if(!busy&&it!=panel.providers.active.end()&&it->second.window==reinterpret_cast<HWND>(l)){
                    if(it->second.role==5){
                        if(HIWORD(key)==EN_CHANGE){
                            auto text=valueOf(it->second.window);
                            if(text.size()<=4096)event(7,LOWORD(key),0,text);
                            else event(1);
                        }else if(HIWORD(key)==EN_SETFOCUS||HIWORD(key)==EN_KILLFOCUS)event(1);
                    }else if(HIWORD(key)==BN_CLICKED||HIWORD(key)==BN_DOUBLECLICKED)event(6,LOWORD(key));
                    else if(HIWORD(key)==BN_SETFOCUS||HIWORD(key)==BN_KILLFOCUS)event(1);
                }
                return 0;
            }
            case WM_KEYDOWN:
                keyboard=true;
                if(debugKey(key)){
                    if(!(l&(1ll<<30)))event(10,int(key),int(inputModifiers()));
                }else if(key>=VK_PRIOR&&key<=VK_DOWN)event(10,int(key),GetDlgCtrlID(GetFocus())==62020?62020:0);
                return 0;
            case WM_MOUSEWHEEL:{
                POINT p{GET_X_LPARAM(l),GET_Y_LPARAM(l)};
                ScreenToClient(hwnd,&p);
                const int delta=panel.wheel.dips(hwnd,-GET_WHEEL_DELTA_WPARAM(key),false);
                if(delta)event(14,MulDiv(std::max(0L,p.x),96,GetDpiForWindow(hwnd)),delta);
                return 0;
            }
            case WM_MOUSELEAVE:
                leavePanel();
                return 0;
            case WM_CANCELMODE:case WM_CAPTURECHANGED:
                if(!busy)event(13);
                return 0;
            case WM_LBUTTONDOWN:case WM_LBUTTONUP:case WM_MOUSEMOVE:case contact:{
                unsigned kind=msg==contact?U(key):msg==WM_MOUSEMOVE?16:msg==WM_LBUTTONDOWN?11:12;
                auto dpi=GetDpiForWindow(hwnd);
                if(kind==11)keyboard=false;
                if(msg==WM_MOUSEMOVE)trackLeave(hwnd);
                if(msg==WM_LBUTTONDOWN)SetCapture(hwnd);
                event(kind,MulDiv(std::max(0,int(GET_X_LPARAM(l))),96,dpi),MulDiv(std::max(0,int(GET_Y_LPARAM(l))),96,dpi));
                if(msg==WM_LBUTTONUP&&GetCapture()==hwnd){
                    // The up event already ended the drag. Ignore the
                    // synchronous WM_CAPTURECHANGED from a normal release
                    // so a click on indentation keeps the row hovered.
                    Guard guard;
                    ReleaseCapture();
                }
                return 0;
            }
        }
    }catch(...){
        if(target)PostMessageW(target,WM_KEYDOWN,VK_F12,1);
        return 0;
    }
    return DefWindowProcW(hwnd,msg,key,l);
}
static bool input(const MSG& msg){
    HWND hwnd=panel.window;
    if(!hwnd||!msg.hwnd||(msg.hwnd!=hwnd&&!IsChild(hwnd,msg.hwnd)))return false;
    if(msg.message==WM_KEYDOWN){
        if(msg.wParam==VK_TAB){
            keyboard=true;
            auto next=GetNextDlgTabItem(hwnd,GetFocus(),GetKeyState(VK_SHIFT)<0);
            if(next)SetFocus(next);
            return true;
        }
        const bool editing=GetDlgCtrlID(msg.hwnd)==62011;
        if(editing&&msg.wParam=='A'&&GetKeyState(VK_CONTROL)<0){
            SendMessageW(msg.hwnd,EM_SETSEL,0,-1);
            event(1);
            return true;
        }
        const bool navigate=editing?(msg.wParam==VK_UP||msg.wParam==VK_DOWN):
            msg.wParam>=VK_PRIOR&&msg.wParam<=VK_DOWN;
        if(debugKey(msg.wParam)||navigate){
            SendMessageW(hwnd,msg.message,msg.wParam,msg.lParam);
            return true;
        }
    }
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
    if((msg.message==WM_KEYUP||msg.message==WM_LBUTTONUP)&&GetDlgCtrlID(msg.hwnd)==62011)event(1);
    return true;
}
}
