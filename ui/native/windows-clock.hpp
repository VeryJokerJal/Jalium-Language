#pragma once
#include "frame-clock.hpp"

// A scene has at most one outstanding clock. The normal pump waits for a
// one-shot timer and the input queue together. A nested sizing loop dispatches
// only window messages, so it temporarily uses the WM_TIMER fallback.
struct WindowClock {
    ui::FrameClock frames;
    HMONITOR monitor=nullptr;
    HANDLE timer=nullptr;
    HWND owner=nullptr;
    bool pending=false,precise=false,tried=false;
    unsigned hz=60;
    ~WindowClock(){if(timer)CloseHandle(timer);}
    void stop(HWND hwnd){
        if(!pending)return;
        if(precise)CancelWaitableTimer(timer);
        else KillTimer(hwnd,1);
        pending=precise=false;
    }
    void arm(HWND hwnd,bool starting){
        if(pending)stop(hwnd);
        owner=hwnd;
        auto now=FrameTrace::now();
        if(starting)frames.start(now,hz);
        if(!tried){
            tried=true;
            // CREATE_WAITABLE_TIMER_HIGH_RESOLUTION is absent in some older
            // SDK headers. Windows versions without it reject the request.
            timer=CreateWaitableTimerExW(nullptr,nullptr,0x2,TIMER_MODIFY_STATE|SYNCHRONIZE);
        }
        auto wait=frames.wait(now);
        if(timer&&!sizing){
            LARGE_INTEGER delay{};
            delay.QuadPart=-std::max<ui::FrameClock::Time>(1,wait*10);
            precise=SetWaitableTimer(timer,&delay,0,nullptr,nullptr,FALSE)!=FALSE;
        }
        pending=precise||SetTimer(hwnd,1,UINT((wait+999)/1000),nullptr)!=0;
        if(!pending)throw E_FAIL;
    }
    void display(HWND hwnd,bool refresh=false){
        auto nearest=MonitorFromWindow(hwnd,MONITOR_DEFAULTTONEAREST);
        if(!refresh&&nearest==monitor)return;
        monitor=nearest;
        MONITORINFOEXW info{};
        info.cbSize=sizeof info;
        DEVMODEW mode{};
        mode.dmSize=sizeof mode;
        unsigned rate=60;
        if(GetMonitorInfoW(nearest,&info)&&EnumDisplaySettingsW(info.szDevice,ENUM_CURRENT_SETTINGS,&mode)
            &&mode.dmDisplayFrequency>=10&&mode.dmDisplayFrequency<=1000)rate=mode.dmDisplayFrequency;
        if(rate!=hz){
            hz=rate;
            if(pending)arm(hwnd,true);
        }
        if(FrameTrace::enabled()){
            fprintf(stderr,"Jalium display hz=%u dpi=%u\n",hz,GetDpiForWindow(hwnd));
            fflush(stderr);
        }
    }
    bool next(HWND hwnd,MSG& msg,WindowClock& inspector){
        // Both windows share the input queue, but have independent deadlines
        // and may be on monitors with different refresh rates.
        WindowClock* clocks[]={this,&inspector};
        for(;;){
            // Sent messages can arm the timer while PeekMessage is dispatching
            // them. Reevaluate its state immediately before every wait.
            for(auto c:clocks)
                if(c->precise&&WaitForSingleObject(c->timer,0)==WAIT_OBJECT_0)
                    SendMessageW(c->owner,WM_TIMER,1,0);
            if(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE))return msg.message!=WM_QUIT;
            DWORD wait=INFINITE;
            if(!sizing&&!syncing&&!primaryWidgets.movedDuringCapture&&
               (primaryWidgets.labelsPending||!primaryWidgets.placements.empty())){
                auto remaining=primaryWidgets.settleAfter-FrameTrace::now();
                if(remaining<=0){
                    SendMessageW(hwnd,placeProviders,idlePlacement,0);
                    continue;
                }
                wait=DWORD((remaining+999)/1000);
            }
            HANDLE timers[2];
            HWND owners[2];
            DWORD n=0;
            for(auto c:clocks)if(c->precise){
                timers[n]=c->timer;
                owners[n++]=c->owner;
            }
            auto result=MsgWaitForMultipleObjectsEx(n,timers,wait,QS_ALLINPUT,MWMO_INPUTAVAILABLE);
            if(result==WAIT_FAILED){
                msg.wParam=reportFailure(L"MsgWaitForMultipleObjectsEx",HRESULT_FROM_WIN32(GetLastError()),69);
                return false;
            }
            if(result-WAIT_OBJECT_0<n)SendMessageW(owners[result-WAIT_OBJECT_0],WM_TIMER,1,0);
        }
    }
};
static WindowClock animationClock;
