#ifndef UNICODE
#define UNICODE
#endif
#define _UNICODE
#include "replay.hpp"
#include <windowsx.h>
#include <shobjidl.h>
#include <d3d12.h>
#include <dwmapi.h>
#include <chrono>
#include <cmath>
#include <dxgi1_4.h>
#include <wrl/client.h>
#include <string>
#include <memory>
#include <algorithm>
#include <atomic>
#include <type_traits>
#include <deque>
#include <map>

using Microsoft::WRL::ComPtr;
using ui::U;
#include "windows-app.hpp"
static std::wstring folder;
static ui::Scene scene;
static bool keyboard=false;
static bool closeAccepted=false;
static unsigned inputModifiers(){
    return (GetKeyState(VK_SHIFT)<0?1u:0u)|(GetKeyState(VK_CONTROL)<0?2u:0u)|
        (GetKeyState(VK_MENU)<0?4u:0u)|(GetKeyState(VK_LWIN)<0||GetKeyState(VK_RWIN)<0?8u:0u);
}
static const wchar_t* localized(const wchar_t* zh,const wchar_t* en){
    return PRIMARYLANGID(GetUserDefaultUILanguage())==LANG_CHINESE?zh:en;
}
static const wchar_t* launchStage=localized(L"启动",L"startup");
static bool failed=false;
static int reportFailure(const wchar_t* where,HRESULT hr,int code){
    if(!failed){
        failed=true;
        wchar_t text[768]{},detail[400]{};
        FormatMessageW(FORMAT_MESSAGE_FROM_SYSTEM|FORMAT_MESSAGE_IGNORE_INSERTS,nullptr,hr,0,detail,400,nullptr);
        swprintf(text,768,localized(L"Jalium 无法完成%ls。\n错误码 0x%08lX\n%ls",
            L"Jalium failed during %ls.\nHRESULT 0x%08lX\n%ls"),where,ULONG(hr),detail);
        if(linked.image)MessageBoxW(nullptr,text,L"Jalium UI",MB_ICONERROR|MB_SETFOREGROUND);
        else fwprintf(stderr,L"%ls\n",text);
    }
    return code;
}
static thread_local HRESULT apiFailure=S_OK;
static void check(HRESULT hr){if(FAILED(hr)){apiFailure=hr;throw hr;}}
#include "dx-device.hpp"
#include "windows-media.hpp"
#include "dx-commands.hpp"
#include "windows-worker.hpp"
#include "windows-controls.hpp"
#include "windows-services.hpp"
#include "windows-ole.hpp"
static oleUi::Child component;
static void syncComponent(){
    if(!component.stream||component.busy)return;
    auto extent=jalUiChild(scene.arena.get(),component.stream,false);
    auto pos=jalUiChild(scene.arena.get(),component.stream,true);
    if(!component.place(pos,extent))component.close();
}
static DWORD appearance(const wchar_t* key){
    DWORD value=1,size=sizeof value;
    RegGetValueW(HKEY_CURRENT_USER,L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",key,
                 RRF_RT_REG_DWORD,nullptr,&value,&size);
    return value;
}
static bool layoutDeferred=false;
static bool opening=true;
static FrameTrace::Time launchTime=0;
static void startGraphics(bool retry=false){
    renderer=std::make_unique<RenderThread>(scene.app,retry);
}
// Settings are invalidated by Windows broadcasts. Do not open registry
// keys or query system preferences for every pointer move or resize.
static bool settingsDirty=true;
static U systemFlags=0;
static U windowFlags(){
    if(settingsDirty){
        updateTextOrientation();
        HIGHCONTRASTW contrast{sizeof(HIGHCONTRASTW)};
        SystemParametersInfoW(SPI_GETHIGHCONTRAST,sizeof(contrast),&contrast,0);
        BOOL animate=TRUE;
        SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION,0,&animate,0);
        systemFlags=((contrast.dwFlags&HCF_HIGHCONTRASTON)?4:0)|(animate?0:8)|
            (appearance(L"AppsUseLightTheme")?0:16)|(appearance(L"EnableTransparency")?0:2);
        settingsDirty=false;
    }
    return systemFlags|keyboard|32u|8192u|16384u|32768u|256u|512u|2048u|(linked.camera?128u:0u)|
        (oleUi::Child::available(linked.activeX)?4096u:0u);
}
static int captionTheme=-1;
#include "windows-clock.hpp"
static bool captured=false;
// Native controls own their own click tracking. Canvas gestures retain the
// normal down/up stream and add a count only on the down packet.
struct CanvasPress {
    ULONGLONG time=0;
    int x=0,y=0;
    U count=0;
    bool withinClickArea(HWND hwnd,int px,int py) const {
        const UINT dpi=GetDpiForWindow(hwnd);
        return 2*std::abs(px-x)<=GetSystemMetricsForDpi(SM_CXDOUBLECLK,dpi)&&
               2*std::abs(py-y)<=GetSystemMetricsForDpi(SM_CYDOUBLECLK,dpi);
    }
    U down(HWND hwnd,int px,int py) {
        const auto now=GetTickCount64();
        count=count&&count<3&&now-time<=GetDoubleClickTime()&&withinClickArea(hwnd,px,py)?count+1:1;
        x=px;y=py;time=now;
        return (count-1)<<5;
    }
} canvasPress;
static bool debugKey(WPARAM key);
// A Win32 wheel delta is measured in fractions of a notch. Window.scroll
// transports DIPs, independent of the current row height or monitor DPI.
struct WheelDistance {
    int remainder[2]{};
    // Preserve the packet type before system scaling. A fraction of a
    // detent can translate to dozens of DIPs at a high wheel setting.
    U precisionFlag=0;
    int dips(HWND hwnd,int raw,bool horizontal){
        precisionFlag=raw%WHEEL_DELTA?64u:0u;
        UINT lines=3;
        SystemParametersInfoW(horizontal?SPI_GETWHEELSCROLLCHARS:SPI_GETWHEELSCROLLLINES,0,&lines,0);
        long long step;
        if(lines==WHEEL_PAGESCROLL){
            RECT client{};GetClientRect(hwnd,&client);
            step=MulDiv(horizontal?client.right:client.bottom,96,GetDpiForWindow(hwnd));
        }else{
            // Apply every configured line or character, including zero.
            // Keep partial detents until they add up to a whole DIP.
            step=16LL*lines;
        }
        int& carry=remainder[horizontal];
        const long long amount=static_cast<long long>(raw)*step+carry;
        carry=int(amount%WHEEL_DELTA);
        return int(std::clamp(amount/WHEEL_DELTA,-2147483647LL,2147483647LL));
    }
};
static WheelDistance contentWheel;
#include "windows-debug-surfaces.hpp"
namespace localUi {static void enqueue(HWND hwnd,U kind);static void beforeInput(HWND hwnd);}
static void render(HWND hwnd,U kind=1,int x=0,int y=0,const std::string& text={},int wheelX=-1,U contact=0){
    if(failed||retiring||closeAccepted)return;
    if(kind==6||kind==10||kind==11||kind==12||kind==23){
        localUi::beforeInput(hwnd);
        if(failed||retiring||closeAccepted)return;
    }
    // A typed character or another command always ends a click sequence,
    // even when the user returns to the same pixel inside the time limit.
    if(kind==6||kind==7||kind==10||kind==13||kind==14||kind==15||kind==18||
       (kind==1&&contact==2))canvasPress.count=0;
    FrameTrace trace{};
    if((sizing||kind==6||kind==16||kind==17)&&FrameTrace::enabled()){
        trace.start=FrameTrace::now();
        trace.animation=kind==17;
        trace.drag=kind==16;
        if(kind==6)trace.action=x;
    }
    RECT rect{};GetClientRect(hwnd,&rect);
    if(IsIconic(hwnd)||rect.right<=0||rect.bottom<=0)return;
    if(!kind&&(U(rect.right)!=scene.width||U(rect.bottom)!=scene.height))kind=15;
    U dpi=GetDpiForWindow(hwnd);
    U flags=windowFlags();
    if(kind==14)flags=(flags&8191u)|contentWheel.precisionFlag|((inputModifiers()&7u)<<13);
    if(kind==11||kind==12||kind==16)flags|=inputModifiers()<<16;
    bool animate=!(flags&8);
    if(kind==15&&sizing&&renderer&&SUCCEEDED(renderer->error.load())){
        placePlane(hwnd,rect.right,rect.bottom);
        layoutDeferred=true;
        renderer->publish(nullptr,rect.right,rect.bottom,captureInput(dpi,textMask(scene.app.textRendering)),trace,flags,animate&&!animationClock.pending);
        return;
    }
    if(renderer)renderer->reclaim();
    bool raw=(kind>=6&&kind<=10)||kind==14||kind==17||kind==20||kind==21||kind==22||kind==24||kind==25;
    if(!raw){x=std::max(x,0);y=std::max(y,0);}
    launchStage=localized(L"JAL 场景计算和帧解码",L"JAL application and frame decoding");
    auto sceneStart=kind&&(scene.app.developerTools||opening)?FrameTrace::now():0;
    if(scene.app.developerTools)debugUi::sample();
    if(kind!=0&&!scene.update(kind,MulDiv(rect.right,96,dpi),MulDiv(rect.bottom,96,dpi),
        raw?x:MulDiv(x,96,dpi),raw?y:MulDiv(y,96,dpi),
        flags|(contact<<16)|(kind==14&&wheelX>=0?(U(MulDiv(wheelX,96,dpi))+1)<<16:0),
        rect.right,rect.bottom,text,true))throw E_INVALIDARG;
    if(kind&&scene.app.local.op)localUi::enqueue(hwnd,kind);
    if(kind&&scene.app.finishClose){
        // Never tear down a native control while handling its notification.
        if(!PostMessageW(hwnd,WM_CLOSE,0,0))throw E_FAIL;
        closeAccepted=true;
        return;
    }
    if(kind&&scene.app.developerTools){
        scene.app.debugLayout=(scene.app.debugLayout&0xffff0000u)|U(std::min(65535ll,FrameTrace::now()-sceneStart));
        if(scene.app.debugMode&4)SetTimer(hwnd,2,1000,nullptr);
        else KillTimer(hwnd,2);
    }
    if(kind&&videoUi::active)videoUi::sync();
    if(trace.start)trace.updated=FrameTrace::now();
    for(int i=0;;++i){
        try{
            launchStage=localized(L"绘制窗口创建",L"drawing surface creation");
            placePlane(hwnd,rect.right,rect.bottom);
            if(!renderer)startGraphics(i!=0);
            if(!renderer->owner)renderer->attach(hwnd,plane,scene);
            auto failure=renderer->error.load();
            if(FAILED(failure)){
                if(renderer->graphics.stage)launchStage=renderer->graphics.stage;
                throw failure;
            }
            launchStage=localized(L"DirectX 12 绘制",L"DirectX 12 rendering");
            // The display list already contains the complete new page. Start
            // drawing it while the window thread reconciles native providers.
            auto input=captureInput(dpi,textMask(scene.app.textRendering));
            if(kind||videoUi::picture||!(renderer->lastInput==input)){
                const bool pointer=kind==16||(kind==1&&contact==1);
                const U dragHz=kind==16&&animationClock.hz>=120?animationClock.hz:0;
                renderer->publish(&scene,scene.width,scene.height,input,trace,0,false,pointer,dragHz);
            }
            // During the system sizing loop only the scene is visible. The
            // input/accessibility windows can catch up in one batch on exit.
            layoutDeferred=sizing;
            if(!layoutDeferred&&kind!=0){
                // Hardware startup overlaps provider creation. A synchronous
                // action can query its new labels before the queue goes idle.
                const bool continuation=kind==12||kind==13||kind==16||(kind==1&&contact);
                // Include the triggering action and any focus notifications
                // between ticks. Keep resize and capture on their own paths.
                const bool transition=animate&&scene.animated()&&kind!=15&&
                    (kind==6||kind==10||kind==17||primaryWidgets.animationDeadline);
                const auto pass=kind==14?WidgetPass::wheel:
                                transition?(kind==17?WidgetPass::animation:WidgetPass::transition)
                                          :(continuation?WidgetPass::pointer:WidgetPass::normal);
                syncWidgets(hwnd,dpi,retainDeferredFocus(kind,contact),scene,primaryWidgets,inputProc,pass);
                if(GetTopWindow(hwnd)!=plane)placePlane(hwnd,rect.right,rect.bottom);
                // A removed editor or explicit focus request can change the
                // caret/selection. Correct just that state if necessary.
                auto after=captureInput(dpi,input.mask);
                if(!(input==after))renderer->publish(&scene,scene.width,scene.height,after);
                if(trace.action)fprintf(stderr,"Jalium providers action=%u widgets_us=%lld\n",
                    trace.action,FrameTrace::now()-trace.updated);
                if(trace.drag)fprintf(stderr,"Jalium providers drag widgets_us=%lld\n",FrameTrace::now()-trace.updated);
            }
            if(!sizing&&component.stream)syncComponent();
            if(kind&&scene.app.developerTools&&!sizing)debugUi::update(hwnd);
            overlayDirty=false;
            // Standard non-client chrome belongs to Windows, including Snap Layouts.
            auto bg=scene.background;
            BOOL dark=bg.r*.30f+bg.g*.59f+bg.b*.11f<.50f;
            if(captionTheme!=dark){
                captionTheme=dark;
                DwmSetWindowAttribute(hwnd,20,&dark,sizeof dark); // USE_IMMERSIVE_DARK_MODE
            }
            const bool tick=scene.animated()&&(animate||scene.app.inputClock);
            if(!opening&&tick&&!animationClock.pending&&IsWindowVisible(hwnd))animationClock.arm(hwnd,kind!=17);
            else if(!tick)animationClock.stop(hwnd);
            return;
        }catch(HRESULT error){
            // A replacement device starts asynchronously. Bound retries even
            // if its first failure arrives in a later message.
            if(i||(renderer&&renderer->retry&&!renderer->ready.load()))throw;
            if(error!=DXGI_ERROR_DEVICE_REMOVED&&error!=DXGI_ERROR_DEVICE_RESET)throw;
            overlayDirty=false;
            if(!kind)kind=1;
            releaseGraphics();
            scene.invalidate();
            if(!scene.decode(MulDiv(rect.right,96,dpi),MulDiv(rect.bottom,96,dpi),rect.right,rect.bottom))
                throw E_INVALIDARG;
        }
    }
}
// Service the same deadline during pointer capture and in the idle pump.
static void advanceAnimation(HWND hwnd,bool timer){
    if(!animationClock.pending)return;
    const auto now=FrameTrace::now();
    auto elapsed=animationClock.frames.advance(now);
    if(!elapsed){
        if(timer)animationClock.arm(hwnd,false);
        return;
    }
    animationClock.stop(hwnd);
    render(hwnd,17,int(elapsed));
}
static void pointerSample(HWND hwnd,LPARAM position,U contact){
    // A native provider forwards passive contact. The canvas owns drag events.
    render(hwnd,contact?1:16,GET_X_LPARAM(position),GET_Y_LPARAM(position),{},-1,contact);
    advanceAnimation(hwnd,false);
}
static HCURSOR canvasCursors[7]{};
static bool setCanvasCursor(U shape){
    static const LPCWSTR ids[]={IDC_ARROW,IDC_SIZEWE,IDC_SIZENS,IDC_SIZEALL,IDC_CROSS,IDC_HAND,IDC_IBEAM};
    if(shape>=sizeof(ids)/sizeof(ids[0]))return false;
    static_assert(sizeof(canvasCursors)/sizeof(*canvasCursors)==sizeof(ids)/sizeof(*ids));
    auto& cursor=canvasCursors[shape];
    if(!cursor)cursor=LoadCursorW(nullptr,ids[shape]);
    if(!cursor)return false;
    if(GetCursor()!=cursor)SetCursor(cursor);
    return true;
}
static void canvasPointerMove(HWND hwnd,LPARAM position,U contact){
    // WM_SETCURSOR precedes WM_MOUSEMOVE and therefore sees the previous
    // frame. Commit the new shape (including the default arrow) on this
    // sample. Forwarded child samples keep their own EDIT/button cursor.
    pointerSample(hwnd,position,contact);
    // A native child can install its own cursor without changing the
    // scene. Compare with the current cursor in setCanvasCursor even if
    // two successive samples request the same logical shape.
    setCanvasCursor(scene.app.cursor);
}
#include "windows-transfers.hpp"
#include "windows-local-files.hpp"
// Platform input only. The inspector, hit testing and HUD use Std.UI.View.
static bool debugKey(WPARAM key){
    unsigned mods=inputModifiers();
    return (mods==0&&(key==VK_F3||key==VK_F12||((scene.app.debugMode&10)&&key==VK_ESCAPE)))||
        (mods==3&&key=='C');
}
static bool debugInput(HWND hwnd,const MSG& msg){
    if(!msg.hwnd||(msg.hwnd!=hwnd&&!IsChild(hwnd,msg.hwnd)))return false;
    if(msg.message==WM_KEYDOWN&&debugKey(msg.wParam)){
        if(!(msg.lParam&(1ll<<30)))render(hwnd,10,int(msg.wParam),int(inputModifiers()));
        return true;
    }
    if(!(scene.app.debugMode&8))return false;
    if(msg.message==WM_LBUTTONDOWN||msg.message==WM_LBUTTONDBLCLK)return true;
    if(msg.message!=WM_MOUSEMOVE&&msg.message!=WM_LBUTTONUP)return false;
    POINT p{GET_X_LPARAM(msg.lParam),GET_Y_LPARAM(msg.lParam)};
    MapWindowPoints(msg.hwnd,hwnd,&p,1);
    SetCursor(LoadCursorW(nullptr,IDC_CROSS));
    render(hwnd,msg.message==WM_MOUSEMOVE?16:12,p.x,p.y);
    if(msg.message==WM_LBUTTONUP)SetCursor(LoadCursorW(nullptr,IDC_ARROW));
    return true;
}
static LRESULT CALLBACK windowProc(HWND hwnd,UINT msg,WPARAM key,LPARAM l){
    try{
        switch(msg){
            case placeProviders:
                if(key==idlePlacement&&primaryWidgets.labelsPending&&!syncing&&!sizing&&!primaryWidgets.movedDuringCapture)
                    syncWidgets(hwnd,GetDpiForWindow(hwnd),true,scene,primaryWidgets,inputProc,WidgetPass::idle);
                else placePending(hwnd,key,l);
                return 0;
            case debugUi::refreshTarget:
                if(scene.app.developerTools){
                    if(IsIconic(hwnd))debugUi::dismissInactive();
                    else render(hwnd);
                }
                return 0;
            case focusAfterLayout:
                applyControlFocus(hwnd);
                return 0;
            case prepareWindow:
                animationClock.display(hwnd);
                render(hwnd);
                return 0;
            case firstFrameReady:
                if(opening&&renderer&&renderer->ready.load()&&!retiring&&!failed&&SUCCEEDED(renderer->error.load())){
                    opening=false;
                    auto ready=launchTime?FrameTrace::now():0;
                    ShowWindow(hwnd,SW_SHOW);
                    applyControlFocus(hwnd);
                    RECT r{};
                    GetClientRect(hwnd,&r);
                    // The normal show invalidates the client. Keep the
                    // pre-rendered surface if it already matches. An
                    // occluded present, DPI change or animation needs paint.
                    if(renderer&&key&&r.right==LOWORD(l)&&r.bottom==HIWORD(l)&&!settingsDirty&&
                       GetDpiForWindow(hwnd)==renderer->lastInput.dpi&&!scene.animated())
                        ValidateRect(hwnd,nullptr);
                    else InvalidateRect(hwnd,nullptr,FALSE);
                    if(launchTime&&renderer){
                        const auto& g=renderer->graphics;
                        fprintf(stderr,"Jalium hardware vendor=%04x device=%04x direct=%d "
                            "adapter_us=%lld created_us=%lld device_us=%lld queue_ready_us=%lld surface_us=%lld\n",
                            g.vendorId,g.deviceId,int(g.directDisplay),g.adapterTime,g.createdTime,
                            g.deviceTime,g.queueTime,g.surfaceTime);
                        fprintf(stderr,"Jalium startup start_us=%lld ready_us=%lld show_us=%lld size=%ldx%ld presented=%d visible=%d\n",
                            launchTime,ready,FrameTrace::now(),r.right,r.bottom,int(key),int(IsWindowVisible(hwnd)));
                        fflush(stderr);
                    }
                }
                return 0;
            case WM_ERASEBKGND:return 1;
            case WM_GETMINMAXINFO:{
                DefWindowProcW(hwnd,msg,key,l);
                auto info=reinterpret_cast<MINMAXINFO*>(l);
                UINT dpi=GetDpiForWindow(hwnd);
                RECT bounds{0,0,MulDiv(280,dpi,96),MulDiv(scene.app.compact?306:480,dpi,96)};
                AdjustWindowRectExForDpi(&bounds,WS_OVERLAPPEDWINDOW,FALSE,0,dpi);
                info->ptMinTrackSize={bounds.right-bounds.left,bounds.bottom-bounds.top};
                return 0;
            }
            case WM_MOVE:
                animationClock.display(hwnd);
                break;
            case WM_DISPLAYCHANGE:
                animationClock.display(hwnd,true);
                InvalidateRect(hwnd,nullptr,FALSE);
                return 0;
            case WM_DPICHANGED:{
                auto r=reinterpret_cast<RECT*>(l);
                SetWindowPos(hwnd,nullptr,r->left,r->top,r->right-r->left,r->bottom-r->top,SWP_NOZORDER|SWP_NOACTIVATE);
                animationClock.display(hwnd,true);
                InvalidateRect(hwnd,nullptr,FALSE);
                return 0;
            }
            case videoUi::update:{
                if(!videoUi::active||key!=videoUi::active->sequence)return 0;
                U id=videoUi::active->stream&65535;
                if(!l){
                    auto image=videoUi::active->take();
                    if(image&&!IsIconic(hwnd)){
                        videoUi::picture=std::move(image);
                        if(!sizing)render(hwnd,0);
                    }
                }else if(l>0&&l<=videoUi::waiting){
                    if(l>=videoUi::denied)videoUi::close();
                    render(hwnd,22,int(id),int(l));
                }
                return 0;
            }
            case documentUi::nextBlock:documentUi::advance(hwnd);return 0;
            case localUi::watchReady:localUi::watchCompleted(U(key));return 0;
            case localUi::dispatch:localUi::process(hwnd);return 0;
            case shellUi::callback:{
                auto status=shellUi::event(hwnd,UINT(key),UINT(l));
                if(status)render(hwnd,22,int(key),int(status));
                return 0;
            }
            case WM_COMMAND:{
                if(syncing||!l)break;
                U id=LOWORD(key),op=HIWORD(key);
                auto it=widgets.find(id);
                if(it==widgets.end()||it->second.window!=reinterpret_cast<HWND>(l))break;
                if(it->second.role==5){
                    if(op==EN_CHANGE){
                        if(it->second.composing)return 0;
                        auto text=valueOf((HWND)l);
                        if(text.size()>4096){MessageBeep(MB_ICONWARNING);syncWidgets(hwnd,GetDpiForWindow(hwnd));}
                        else {
                            DWORD tail=0;
                            if(it->second.flags&128){
                                DWORD end=0;
                                SendMessageW((HWND)l,EM_GETSEL,0,(LPARAM)&end);
                                tail=1+std::max(0,GetWindowTextLengthW((HWND)l)-int(end));
                            }
                            render(hwnd,7,id,int(tail),text);
                        }
                    }else if(op==EN_SETFOCUS||op==EN_KILLFOCUS)render(hwnd,op==EN_SETFOCUS?8:9,id);
                }else if(op==BN_CLICKED||op==BN_DOUBLECLICKED){
                    if(it->second.role>=14){
                        auto c=std::find_if(scene.controls.begin(),scene.controls.end(),[id](const auto& n){return n.id==id;});
                        if(c!=scene.controls.end()&&c->role==it->second.role&&!(c->flags&65)){
                            const auto role=c->role;
                            if(role==14||role==15){
                                if(!localUi::activate(hwnd,*c))documentUi::activate(hwnd,*c);
                            }else if(role==23){
                                if(!c->value.empty()||!jalUiChild(scene.arena.get(),id|(role<<16),false))return 0;
                                U status=component.activate(hwnd,id,linked.activeX);
                                if(status&&IsWindow(hwnd))render(hwnd,22,int(id),int(status));
                            }else if(role==16||role==17||role==21||role==22){
                                U base=role==21?id-2:role==22?id-3:id;
                                U status=videoUi::activate(hwnd,base,role);
                                if(status&&IsWindow(hwnd))render(hwnd,22,int(base),int(status));
                            }else{
                                UINT status=shellUi::activate(hwnd,*c);
                                render(hwnd,22,int(id),int(status));
                            }
                        }
                    }else render(hwnd,6,id,int(inputModifiers()));
                }
                else if(op==BN_SETFOCUS||op==BN_KILLFOCUS)render(hwnd,op==BN_SETFOCUS?8:9,id);
                return 0;
            }
            case renderFailed:
                if(renderer&&FAILED(renderer->error.load()))render(hwnd);
                return 0;
            case resizeAnimation:
                if(sizing&&renderer&&!animationClock.pending&&!(windowFlags()&8))animationClock.arm(hwnd,true);
                return 0;
            case contactSample:
                if(!sizing&&!syncing)pointerSample(hwnd,l,U(key));
                return 0;
            case editorCharacter:{
                auto it=widgets.find(U(key));
                if(syncing||it==widgets.end()||!it->second.editor()||GetFocus()!=it->second.window||
                   (it->second.flags&65)||l<32||l==127||l>0x10ffff||(l>=0xd800&&l<=0xdfff))return 0;
                wchar_t units[2]={wchar_t(l),0};
                if(l>=0x10000){
                    units[0]=wchar_t(0xd800+((l-0x10000)>>10));
                    units[1]=wchar_t(0xdc00+((l-0x10000)&1023));
                }
                char utf8[4];
                int n=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,units,units[1]?2:1,utf8,4,nullptr,nullptr);
                if(n)render(hwnd,7,int(key),0,std::string(utf8,n));
                return 0;
            }
            case refreshOverlay:
                if(overlayDirty&&!sizing&&renderer){
                    overlayDirty=false;
                    render(hwnd,0);
                }
                return 0;
            case WM_ENTERSIZEMOVE:
                sizing=true;
                if(animationClock.pending)animationClock.arm(hwnd,false);
                if(component.window)ShowWindow(component.window,SW_HIDE);
                return 0;
            case WM_SIZING:
                if(sizing&&renderer&&renderer->graphics.fixedPixels){
                    RECT before{},client{};
                    const auto& next=*reinterpret_cast<RECT*>(l);
                    GetWindowRect(hwnd,&before);GetClientRect(hwnd,&client);
                    int w=next.right-next.left-(before.right-before.left)+client.right;
                    int h=next.bottom-next.top-(before.bottom-before.top)+client.bottom;
                    if(w>client.right||h>client.bottom){
                        placePlane(hwnd,std::max(w,int(client.right)),std::max(h,int(client.bottom)));
                        layoutDeferred=true;
                    }
                }
                break;
            case WM_EXITSIZEMOVE:
                sizing=false;
                if(animationClock.pending)animationClock.arm(hwnd,false);
                if(layoutDeferred||overlayDirty||component.stream)render(hwnd,15);
                return 0;
            case WM_TIMER:
                if(key==localUi::watchTimer){localUi::watchNotify(hwnd);return 0;}
                if(key==2&&(scene.app.debugMode&4)){
                    // Refresh the floating surface without presenting a
                    // synthetic application frame or advancing its clock.
                    if(!sizing&&!IsIconic(hwnd))debugUi::refreshHud();
                    return 0;
                }
                if(shellUi::expired(hwnd,key))return 0;
                if(key==1){advanceAnimation(hwnd,true);return 0;}
                break;
            case WM_SHOWWINDOW:
                if(!key)animationClock.stop(hwnd);
                else if(!opening)InvalidateRect(hwnd,nullptr,FALSE);
                break;
            case WM_SIZE:
                if(key!=SIZE_MINIMIZED)localUi::resumeWatch(hwnd);
                if(key!=SIZE_MINIMIZED&&(localUi::selected.op||localUi::indexing||!localUi::queue.empty()))PostMessageW(hwnd,localUi::dispatch,0,0);
                if(key==SIZE_MINIMIZED){
                    animationClock.stop(hwnd);
                    if(videoUi::active){
                        U id=videoUi::active->stream&65535;
                        videoUi::close();
                        videoUi::suspended=id;
                    }
                    return 0;
                }
                if(videoUi::suspended){
                    auto id=videoUi::suspended;
                    videoUi::suspended=0;
                    render(hwnd,22,int(id),videoUi::stopped);
                    return 0;
                }
                if(sizing&&renderer){
                    render(hwnd,15);
                    return 0;
                }
                InvalidateRect(hwnd,nullptr,FALSE);return 0;
            case WM_THEMECHANGED:case WM_SETTINGCHANGE:
                for(auto& cursor:canvasCursors)cursor=nullptr;
                settingsDirty=true;InvalidateRect(hwnd,nullptr,FALSE);return 0;
            case WM_PAINT:{PAINTSTRUCT p;BeginPaint(hwnd,&p);EndPaint(hwnd,&p);if(!sizing||!renderer)render(hwnd);return 0;}
            case WM_SETCURSOR:
                if(LOWORD(l)==HTCLIENT&&HWND(key)==hwnd&&scene.app.cursor&&setCanvasCursor(scene.app.cursor))return TRUE;
                break;
            case WM_RBUTTONUP:{
                canvasPress.count=0;
                auto p=POINT{GET_X_LPARAM(l),GET_Y_LPARAM(l)};
                placePending(hwnd,contextPlacement,l);
                for(const auto& pair:widgets){
                    auto& w=pair.second;
                    if(!w.dragHandle||((w.flags&193)!=128&&(w.flags&209)!=16))continue;
                    RECT r{};GetWindowRect(w.window,&r);MapWindowPoints(nullptr,hwnd,(POINT*)&r,2);
                    if(PtInRect(&r,p)){render(hwnd,12,p.x,p.y,{},-1,16);return 0;}
                }
                break;
            }
            case WM_LBUTTONDOWN:{
                keyboard=false;
                if(!widgets.empty()){SetCapture(hwnd);captured=GetCapture()==hwnd;}
                const int x=GET_X_LPARAM(l),y=GET_Y_LPARAM(l);
                render(hwnd,widgets.empty()?2:11,x,y,{},-1,widgets.empty()?0:canvasPress.down(hwnd,x,y));return 0;
            }
            case WM_MOUSEMOVE:
                if(GetCapture()==hwnd){
                    // Showing or moving a child can generate a hover at the
                    // system cursor while the canvas still owns capture.
                    // Only a pressed primary button advances this gesture.
                    // Button-up and capture loss commit or cancel it below.
                    if(captured&&!(key&MK_LBUTTON))return 0;
                    if(captured&&renderer)renderer->dragPriority(animationClock.hz>=120);
                    if(canvasPress.count&&!canvasPress.withinClickArea(hwnd,GET_X_LPARAM(l),GET_Y_LPARAM(l)))canvasPress.count=0;
                    canvasPointerMove(hwnd,l,0);
                }
                else if(!widgets.empty()&&!sizing){
                    TRACKMOUSEEVENT track{sizeof track,TME_LEAVE,hwnd,0};
                    TrackMouseEvent(&track);
                    canvasPointerMove(hwnd,l,1);
                }
                return 0;
            case WM_MOUSELEAVE:{
                if(captured||(contactOwner&&GetCapture()==contactOwner))return 0;
                POINT pt{};GetCursorPos(&pt);ScreenToClient(hwnd,&pt);
                RECT rect{};GetClientRect(hwnd,&rect);
                if(!widgets.empty()&&!PtInRect(&rect,pt))render(hwnd,1,0,0,{},-1,4);
            }
                return 0;
            case WM_LBUTTONUP:
                if(canvasPress.count&&!canvasPress.withinClickArea(hwnd,GET_X_LPARAM(l),GET_Y_LPARAM(l)))canvasPress.count=0;
                if(captured){
                    captured=false;
                    ReleaseCapture();
                    render(hwnd,12,GET_X_LPARAM(l),GET_Y_LPARAM(l));
                    if(renderer)renderer->dragPriority(false);
                }
                return 0;
            case WM_CAPTURECHANGED:case WM_CANCELMODE:
                if(captured){
                    if(renderer)renderer->dragPriority(false);
                    canvasPress.count=0;
                    captured=false;
                    if(GetCapture()==hwnd)ReleaseCapture();
                    render(hwnd,13);
                }
                return 0;
            case WM_MOUSEHWHEEL:
            case WM_MOUSEWHEEL:{
                POINT pt{GET_X_LPARAM(l),GET_Y_LPARAM(l)};
                const bool horizontal=msg==WM_MOUSEHWHEEL;
                const bool shift=!horizontal&&(GET_KEYSTATE_WPARAM(key)&MK_SHIFT);
                const int delta=contentWheel.dips(hwnd,GET_WHEEL_DELTA_WPARAM(key),horizontal||shift);
                if(delta&&!widgets.empty())render(hwnd,14,horizontal?delta:shift?-delta:0,horizontal||shift?0:-delta,{},
                    ScreenToClient(hwnd,&pt)?pt.x:-1);
                return 0;
            }
            case WM_KEYDOWN:
                // Synchronously routed keys can bypass the message loop and
                // arrive between a file result and focusAfterLayout.
                if(pendingFocus)applyControlFocus(hwnd);
                if(scene.app.developerTools&&debugKey(key)){
                    if(!(l&(1ll<<30)))render(hwnd,10,int(key),int(inputModifiers()));
                    return 0;
                }
                if(!widgets.empty()){
                    render(hwnd,10,int(key),int(inputModifiers()));return 0;
                }
                if(key==VK_ESCAPE){DestroyWindow(hwnd);return 0;}
                if((key==VK_TAB||key==VK_SPACE||key==VK_RETURN)&&!(l&(1<<30))){
                    keyboard=true;render(hwnd,key==VK_TAB?1:3);return 0;
                }
                break;
            case WM_CLOSE:
                if(!closeAccepted&&scene.app.guardClose&&!failed&&!retiring){
                    if(documentUi::busy){documentUi::closeAfterTransfer=true;return 0;}
                    if(IsIconic(hwnd))ShowWindow(hwnd,SW_RESTORE);
                    render(hwnd,23);
                    return 0;
                }
                break;
            case WM_DESTROY:
                localUi::indexing.reset();
                localUi::pendingWatch.reset();
                localUi::stopWatch(hwnd);
                animationClock.stop(hwnd);
                syncing=true;
                debugUi::close();
                component.close();
                videoUi::close();
                shellUi::close();
                releaseGraphics();
                for(auto& pair:widgets)discard(pair.second);
                for(auto& pair:parked)discard(pair.second);
                PostQuitMessage(0);return 0;
        }
    }catch(HRESULT hr){
        PostQuitMessage(reportFailure(launchStage,hr,69));return 0;
    }catch(...){
        PostQuitMessage(reportFailure(launchStage,E_FAIL,69));return 0;
    }
    return DefWindowProcW(hwnd,msg,key,l);
}
int wmain(int argc,wchar_t** argv){
    scene.expandVertices=false;
    bool replay=argc==4&&!wcscmp(argv[1],L"--replay");
    if(!linked.open()){
        // The packager checks this protocol marker in both host architectures.
        fputs("Jalium.UI/2: invalid linked application\n",stderr);
        MessageBoxW(nullptr,localized(L"无法读取程序内的 Jalium 场景或着色器。请重新获取完整的应用文件。",L"Invalid embedded Jalium scene or shaders. Obtain a complete copy of the application."),L"Jalium UI",MB_ICONERROR|MB_SETFOREGROUND);
        return 65;
    }
    if(linked.image)replay=false;
    else if(!replay&&argc!=2)return 64;
    wchar_t path[32768];
    DWORD n=GetModuleFileNameW(nullptr,path,32768);
    if(!n||n>=32768)return reportFailure(localized(L"读取应用路径",L"application path lookup"),HRESULT_FROM_WIN32(GetLastError()),66);
    folder=std::wstring(path,n);folder.resize(folder.rfind(L'\\')+1);
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    STARTUPINFOW startup{};
    startup.cb=sizeof startup;
    GetStartupInfoW(&startup);
    try{
        // Overlap adapter selection and device creation with DirectWrite,
        // JAL arena initialization, initial layout and HWND creation.
        if(!replay){
            if(FrameTrace::enabled())launchTime=FrameTrace::now();
            launchStage=localized(L"启动渲染线程",L"render thread startup");
            startGraphics();
        }
        launchStage=localized(L"加载系统字体",L"system font loading");
        systemGlyphs();
    }catch(HRESULT hr){return reportFailure(launchStage,hr,69);}
    catch(...){return reportFailure(launchStage,E_FAIL,69);}
    if(replay){
        try{
            Device offscreen;
            offscreen.startDevice();
            check(offscreen.list->Close());
            return ui::replayFile(scene,_wfopen(argv[2],L"rb"),_wfopen(argv[3],L"w+b"),
                [&](const ui::ComputePlan& p){submitFrame(offscreen,scene,nullptr,false,true);return offscreen.mappedPixels(p);});
        }catch(HRESULT hr){fprintf(stderr,"DirectX 12 replay: HRESULT 0x%08lx\n",ULONG(hr));return 69;}
    }
    accessibleUi::Services annotations;
    scene.app.measure=measureLine;
    scene.app.streamService=localUi::streamService;
    if(!(linked.image?scene.app.start(linked.image,linked.length):scene.app.start(argv[1]))){
        return reportFailure(localized(L"初始化 JAL 场景",L"JAL scene initialization"),E_INVALIDARG,66);
    }
    WNDCLASSW surface{};surface.hInstance=GetModuleHandleW(nullptr);
    surface.lpszClassName=L"JaliumSurface";surface.lpfnWndProc=planeProc;
    if(!RegisterClassW(&surface))return reportFailure(localized(L"创建系统窗口",L"window creation"),HRESULT_FROM_WIN32(GetLastError()),69);
    WNDCLASSW wc{};wc.hInstance=GetModuleHandleW(nullptr);wc.lpszClassName=L"JaliumUI";
    wc.lpfnWndProc=windowProc;wc.hCursor=LoadCursorW(nullptr,IDC_ARROW);
    if(!RegisterClassW(&wc))return reportFailure(localized(L"创建系统窗口",L"window creation"),HRESULT_FROM_WIN32(GetLastError()),69);
    U dpi=GetDpiForSystem();
    RECT work{};
    SystemParametersInfoW(SPI_GETWORKAREA,0,&work,0);
    int ww=std::clamp(int(work.right-work.left)-MulDiv(80,dpi,96),MulDiv(520,dpi,96),MulDiv(1200,dpi,96));
    int wh=std::clamp(int(work.bottom-work.top)-MulDiv(112,dpi,96),MulDiv(480,dpi,96),MulDiv(780,dpi,96));
    RECT initial{0,0,ww,wh};
    AdjustWindowRectExForDpi(&initial,WS_OVERLAPPEDWINDOW,FALSE,0,dpi);
    // A maximized launch must lay out the monitor-sized client before the
    // first Present. Keep the normal bounds for the restore command.
    DWORD style=WS_OVERLAPPEDWINDOW|WS_CLIPCHILDREN;
    if((startup.dwFlags&STARTF_USESHOWWINDOW)&&startup.wShowWindow==SW_SHOWMAXIMIZED)
        style|=WS_MAXIMIZE;
    HWND hwnd=CreateWindowExW(0,wc.lpszClassName,L"Jalium 光景",style,
        CW_USEDEFAULT,CW_USEDEFAULT,initial.right-initial.left,initial.bottom-initial.top,nullptr,nullptr,wc.hInstance,nullptr);
    if(!hwnd)return reportFailure(localized(L"创建系统窗口",L"window creation"),HRESULT_FROM_WIN32(GetLastError()),69);
    // DWMWA_WINDOW_CORNER_PREFERENCE / DWMWCP_ROUND. Older DWM versions ignore it.
    DWORD corner=2;
    DwmSetWindowAttribute(hwnd,33,&corner,sizeof corner);
    // Keep the top-level window hidden until its final title, caption theme
    // and first D3D12 surface are ready. The message loop services DXGI
    // requests during device creation and presentation.
    SendMessageW(hwnd,prepareWindow,0,0);
    MSG msg{};
    while(animationClock.next(hwnd,msg,debugUi::panel.clock)){
        if(scene.app.developerTools&&(debugUi::input(msg)||debugInput(hwnd,msg)))continue;
        // An autorepeat can already be queued ahead of focusAfterLayout.
        if(pendingFocus&&msg.message==WM_KEYDOWN){
            auto from=GetFocus();
            applyControlFocus(hwnd);
            if(msg.hwnd==from&&GetFocus())msg.hwnd=GetFocus();
        }
        if(msg.message==WM_SYSKEYDOWN&&msg.wParam>=VK_LEFT&&msg.wParam<=VK_DOWN&&(inputModifiers()&4u)&&widgets.count(GetDlgCtrlID(msg.hwnd))){
            render(hwnd,10,int(msg.wParam),int(inputModifiers()));continue;
        }
        if(msg.message==WM_SYSKEYDOWN&&msg.hwnd==GetFocus()&&
           ((msg.wParam==VK_F10&&!(inputModifiers()&14u))||(msg.wParam=='Z'&&inputModifiers()==4u))){
            auto it=widgets.find(GetDlgCtrlID(msg.hwnd));
            if(it!=widgets.end()&&it->second.window==msg.hwnd&&it->second.editor()&&!it->second.composing){
                keyboard=true;SendMessageW(hwnd,WM_KEYDOWN,msg.wParam,msg.lParam);continue;
            }
        }
        if(msg.message==WM_KEYDOWN&&msg.hwnd!=hwnd&&msg.hwnd==GetFocus()){
            const U id=GetDlgCtrlID(msg.hwnd);
            auto it=widgets.find(id);
            const bool valid=it!=widgets.end()&&it->second.window==msg.hwnd&&!(it->second.flags&65);
            if(valid&&it->second.composing){
                TranslateMessage(&msg);DispatchMessageW(&msg);continue;
            }
            if(valid&&it->second.gridPicker&&!inputModifiers()&&
               (msg.wParam==VK_HOME||msg.wParam==VK_END||msg.wParam==VK_LEFT||msg.wParam==VK_RIGHT)){
                keyboard=true;
                SendMessageW(hwnd,WM_KEYDOWN,msg.wParam,msg.lParam);
                continue;
            }
            const bool sheet=valid&&it->second.dragHandle&&(it->second.flags&128);
            const auto key=msg.wParam;
            auto mods=inputModifiers();
            if(valid&&it->second.dragHandle&&!(it->second.flags&144)&&!(mods&14u)&&
               (key=='0'||key==VK_NUMPAD0||key==VK_ADD||key==VK_SUBTRACT||key==VK_OEM_PLUS||key==VK_OEM_MINUS)){
                keyboard=true;
                SendMessageW(hwnd,WM_KEYDOWN,key,msg.lParam);
                continue;
            }
            if(valid&&scene.app.forwardShortcuts){
                const bool control=(mods&14u)==2u;
                const bool command=it->second.role==5&&control&&key>='A'&&key<='Z'&&
                    key!='A'&&key!='C'&&key!='V'&&key!='X'&&key!='Y'&&key!='Z';
                // A swipe row is a native button. Let the scene distinguish
                // modified activation from a normal Enter/BM_CLICK, and
                // handle Delete without stealing text or spreadsheet edits.
                const bool row=it->second.dragHandle&&(it->second.flags&144)==16;
                const bool rowKey=row&&((control&&key==VK_RETURN)||(!mods&&key==VK_DELETE));
                const bool fn=(it->second.role==5||row)&&key>=VK_F1&&key<=VK_F12&&!(mods&12u);
                const bool period=it->second.editor()&&mods==3u&&key==VK_OEM_PERIOD;
                if(command||rowKey||fn||period){
                    keyboard=true;
                    SendMessageW(hwnd,WM_KEYDOWN,key,msg.lParam);
                    continue;
                }
            }
            if(valid&&it->second.dragHandle&&(it->second.flags&144)==16&&
               (key==VK_APPS||(key==VK_F10&&(mods&1u)))){
                keyboard=true;
                SendMessageW(hwnd,WM_KEYDOWN,key,msg.lParam);
                continue;
            }
            if((sheet||(valid&&it->second.gridEdit))&&key==VK_TAB&&!(mods&14)){
                keyboard=true;
                SendMessageW(hwnd,WM_KEYDOWN,key,msg.lParam);
                if(!scene.app.exitTab)continue;
            }else if(sheet){
                const bool editor=it->second.editor();
                if((mods&6u)==2u&&(!editor||!(mods&1u))&&(key=='C'||key=='V'||key=='X')){
                    if(!(msg.lParam&(1ll<<30)))documentUi::start(hwnd,documentUi::Job{id,key=='X'?6u:5u,0,key!='V'});
                    continue;
                }
                // Text editors opt in independently of spreadsheets. Let
                // TranslateMessage handle layouts, dead keys and AltGr.
                if(editor&&(key==VK_BACK||(key>=VK_F1&&key<=VK_F12)||
                   ((mods&6u)==2u&&(key==VK_TAB||(key>='0'&&key<='9')||key==VK_OEM_COMMA||
                    key==VK_OEM_2||key==VK_OEM_5||key==VK_OEM_3||key==VK_OEM_MINUS||key==VK_OEM_PLUS)))){
                    keyboard=true;SendMessageW(hwnd,WM_KEYDOWN,key,msg.lParam);continue;
                }
                if(key==VK_RETURN||key==VK_SPACE||key==VK_DELETE||key==VK_APPS||(key==VK_F10&&(mods&1))){
                    keyboard=true;
                    SendMessageW(hwnd,WM_KEYDOWN,key,msg.lParam);
                    continue;
                }
                if(!editor&&!(mods&14u)&&key>='0'&&key<=VK_OEM_102&&!(key>=VK_F1&&key<=VK_F24)){
                    BYTE keys[256]{};
                    wchar_t chars[8]{};
                    int count=GetKeyboardState(keys)?ToUnicode(UINT(key),UINT(msg.lParam>>16)&255,keys,chars,8,4):0;
                    if(count>0&&chars[0]>=32){
                        char text[32]{};
                        int n=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,chars,count,text,sizeof(text),nullptr,nullptr);
                        if(n){render(hwnd,7,id,0,std::string(text,n));continue;}
                    }
                }
            }
        }
        if(!widgets.empty()&&msg.hwnd!=hwnd&&msg.message==WM_KEYDOWN&&
           ((msg.wParam>=VK_END&&msg.wParam<=VK_DOWN)||msg.wParam==VK_F2||
           (msg.wParam>='A'&&msg.wParam<='Z'&&(inputModifiers()&6u)==2u))){
            auto item=widgets.find(GetDlgCtrlID(msg.hwnd));
            if(item!=widgets.end()&&(item->second.role!=5||
               ((item->second.flags&(32|2))&&(msg.wParam==VK_UP||msg.wParam==VK_DOWN))||
               ((item->second.flags&2)&&(inputModifiers()&2)&&(msg.wParam==VK_HOME||msg.wParam==VK_END)))){
                keyboard=true;
                SendMessageW(hwnd,WM_KEYDOWN,msg.wParam,msg.lParam);
                continue;
            }
        }
        if(!widgets.empty()&&msg.message==WM_KEYDOWN&&msg.hwnd!=hwnd&&
           (msg.wParam==VK_PRIOR||msg.wParam==VK_NEXT||msg.wParam==VK_ESCAPE||
           (msg.wParam==VK_RETURN&&widgets.count(GetDlgCtrlID(msg.hwnd))&&widgets.at(GetDlgCtrlID(msg.hwnd)).role==5))){
            SendMessageW(hwnd,WM_KEYDOWN,msg.wParam,msg.lParam);
            continue;
        }
        if(!widgets.empty()&&msg.message==WM_KEYDOWN&&msg.wParam==VK_TAB){
            keyboard=true;
            HWND next=GetNextDlgTabItem(hwnd,GetFocus(),GetKeyState(VK_SHIFT)<0);
            if(next)SetFocus(next);
            continue;
        }
        TranslateMessage(&msg);DispatchMessageW(&msg);
    }
    debugUi::close();component.close();videoUi::close();releaseGraphics();return int(msg.wParam);
}
