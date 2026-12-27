// The window owns HWNDs and ordered input. During the modal resize loop it
// can hand the latest size to the worker before requesting any layout. Input
// reclaims the scene between calls, never waiting for the GPU.
#pragma once
#include <atomic>
#include <mutex>

constexpr UINT renderFailed=WM_APP+16;
constexpr UINT resizeAnimation=WM_APP+17;
constexpr UINT prepareWindow=WM_APP+18;
constexpr UINT firstFrameReady=WM_APP+19;

// Render thread only. A late input can be followed almost immediately by
// the next one. Leave the pending slot replaceable while spacing such bursts.
// Never hold a lock, sleep the window thread or delay a release for pacing.
struct DragPacing {
    HANDLE timer=nullptr;
    bool tried=false,synced=false;
    FrameTrace::Time taken=0;
    DXGI_FRAME_STATISTICS previous{};
    UINT samples=0,skipped=0,stable=0,rate=0;
    ~DragPacing(){if(timer)CloseHandle(timer);}
    void reset(UINT hz){
        rate=hz;
        previous={};
        samples=skipped=stable=0;
        synced=false;
        taken=0;
    }
    bool wait(HANDLE wake,HANDLE ready,UINT hz){
        HANDLE events[]={wake,ready};
        const DWORD timeout=(1000+hz-1)/hz;
        if(WaitForMultipleObjects(2,events,FALSE,timeout)!=WAIT_OBJECT_0+1)return false;
        auto now=FrameTrace::now();
        if(rate!=hz||now-taken>4'000'000/hz){reset(hz);return true;}
        // Use only three quarters of the refresh period as a lower bound.
        // Normal cadence has no extra wait and a stall never creates debt.
        auto remaining=taken+750'000/hz-now;
        if(remaining<=75)return true;
        if(!tried){
            tried=true;
            timer=CreateWaitableTimerExW(nullptr,nullptr,2,TIMER_MODIFY_STATE|SYNCHRONIZE);
        }
        LARGE_INTEGER due{};
        due.QuadPart=-10*remaining;
        if(timer&&SetWaitableTimer(timer,&due,0,nullptr,nullptr,FALSE)){
            events[1]=timer;
            return WaitForMultipleObjects(2,events,FALSE,timeout)==WAIT_OBJECT_0+1;
        }
        return true;
    }
    bool useVsync(IDXGISwapChain3* chain)const{
        // A GPU fence says nothing about the compositor queue. If the
        // previous sample was already three presents behind, let DXGI
        // replace a stale position instead of forcing another interval.
        UINT submitted{};
        return synced&&previous.PresentCount&&SUCCEEDED(chain->GetLastPresentCount(&submitted))&&
               submitted-previous.PresentCount<3;
    }
    void displayed(IDXGISwapChain3* chain){
        DXGI_FRAME_STATISTICS next{};
        if(FAILED(chain->GetFrameStatistics(&next))){
            reset(rate);
            return;
        }
        // The driver may report several refreshes at once. Count only
        // excess presents, not every gap in the sampled present IDs.
        auto count=next.PresentCount-previous.PresentCount;
        auto refresh=next.PresentRefreshCount-previous.PresentRefreshCount;
        bool continuous=previous.PresentCount&&count<=6&&refresh<=6;
        previous=next;
        if(!continuous){
            samples=skipped=stable=0;
            synced=false;
            return;
        }
        if(!count)return;
        samples+=count;
        if(count>refresh)skipped+=count-refresh;
        // Prefer low input latency. Repeated skipped presents justify
        // interval one until four consecutive windows have settled.
        if(samples<20)return;
        if(skipped>=2){synced=true;stable=0;}
        else if(synced&&++stable>=4){synced=false;stable=0;}
        samples=skipped=0;
    }
};
struct RenderThread {
    struct Frame {
        std::vector<ui::Byte> bytes;
        TextInput input{};
        std::shared_ptr<const videoUi::Frame> video;
        std::unique_ptr<WindowText> prepared;
        FrameTrace trace{};
        U width{},height{};
        U flags{},dragHz{};
        bool layout{},needsClock{},profile{},pointer{};
        UINT64 version{};
    };
    Device graphics;
    ui::App& app;
    HWND owner{},surface{};
    const bool retry;
    std::atomic<bool> ready{false};
    // Debug HUD counters. The window never waits for the render thread.
    std::atomic<U> presented{0},renderUs{0},presentUs{0};
    ui::Scene replay;
    Frame pending;
    std::mutex lock;
    std::mutex sceneLock;
    UINT64 cancelled=0; // under sceneLock
    bool delegated=false; // window thread only
    std::atomic<HRESULT> error{S_OK};
    std::atomic<bool> stop{false};
    UINT64 serial=0;
    TextInput lastInput{}; // Owner thread only.
    HANDLE wake{},thread{};

    // Owned by the window thread. A high-refresh drag shares a very short
    // deadline between the input and drawing threads. Leave custom priorities
    // alone and restore only changes made by this capture.
    bool dragging=false,raisedInput=false,raisedWorker=false;
    void dragPriority(bool active){
        if(dragging==active)return;
        dragging=active;
        auto adjust=[active](HANDLE target,bool& raised){
            if(active){
                raised=GetThreadPriority(target)==THREAD_PRIORITY_NORMAL&&
                       SetThreadPriority(target,THREAD_PRIORITY_ABOVE_NORMAL);
            }else if(raised){
                if(GetThreadPriority(target)==THREAD_PRIORITY_ABOVE_NORMAL)
                    SetThreadPriority(target,THREAD_PRIORITY_NORMAL);
                raised=false;
            }
        };
        adjust(GetCurrentThread(),raisedInput);
        adjust(thread,raisedWorker);
    }

    RenderThread(ui::App& scene,bool retrying):app(scene),retry(retrying){
        replay.expandVertices=false;
        wake=CreateEventW(nullptr,FALSE,FALSE,nullptr);
        if(!wake)throw E_OUTOFMEMORY;
        thread=CreateThread(nullptr,0,entry,this,0,nullptr);
        if(!thread){CloseHandle(wake);throw E_OUTOFMEMORY;}
    }
    // Device startup needs no HWND. Publish the immutable window resources
    // before the first wake, paired with the worker's pending-frame lock.
    void attach(HWND hwnd,HWND plane,const ui::Scene& source){
        std::lock_guard<std::mutex> guard(lock);
        owner=hwnd;
        surface=plane;
        replay.atlas=source.atlas;
    }
    void reclaim(){
        if(!delegated)return;
        std::lock_guard<std::mutex> guard(sceneLock);
        cancelled=serial;
        delegated=false;
    }
    void publish(ui::Scene* source,U width,U height,TextInput input,FrameTrace trace={},
                 U flags=0,bool needsClock=false,bool pointer=false,U dragHz=0){
        // Shape the first window's text while the driver starts. Keep the
        // atlas uploads with that exact snapshot, including focus and DPI.
        std::unique_ptr<WindowText> first;
        if(!serial&&source&&!source->controls.empty()){
            first=std::make_unique<WindowText>();
            first->prepare(*source,input);
        }
        lastInput=input;
        if(!source)delegated=true;
        bool notify;
        {
            std::lock_guard<std::mutex> guard(lock);
            // A nonempty slot already has a wake queued, or the worker
            // is waiting for the GPU with this slot still replaceable.
            // End a short pacing wait immediately on release, cancel or
            // a forced repaint. The waiter takes the latest snapshot.
            notify=!pending.version||(pending.dragHz&&!dragHz);
            pending.input=input;
            pending.video=source&&source!=&scene?nullptr:videoUi::picture;
            pending.prepared=std::move(first);
            pending.width=width;
            pending.height=height;
            pending.layout=!source;
            // A move can replace the snapshot of a requested repaint, but
            // must not cancel the repaint itself.
            pending.pointer=pointer&&(!pending.version||pending.pointer);
            pending.dragHz=pending.pointer&&!pending.video?dragHz:0;
            pending.profile=app.developerTools;
            pending.flags=flags;
            pending.needsClock=needsClock;
            if(source)pending.bytes=source->frame;
            pending.trace=trace;
            if(trace.start)pending.trace.queued=FrameTrace::now();
            pending.version=++serial;
        }
        if(notify)SetEvent(wake);
    }
    static DWORD WINAPI entry(void* arg){
        auto& self=*static_cast<RenderThread*>(arg);
        try{self.run();return 0;}
        catch(HRESULT hr){self.error.store(hr);}
        catch(...){self.error.store(E_FAIL);}
        // The owner also checks error immediately after attach. A failure
        // during early device creation may predate the window itself.
        std::lock_guard<std::mutex> guard(self.lock);
        if(self.owner)PostMessageW(self.owner,renderFailed,0,0);
        return 1;
    }
    void run(){
        // The window is still hidden while the driver loads. Request high
        // execution speed only for this new worker during device creation.
        // Unsupported hosts keep their default scheduling policy.
        THREAD_POWER_THROTTLING_STATE speed{
            THREAD_POWER_THROTTLING_CURRENT_VERSION,THREAD_POWER_THROTTLING_EXECUTION_SPEED,0};
        HANDLE threadHandle=GetCurrentThread();
        BOOL applied=SetThreadInformation(threadHandle,ThreadPowerThrottling,&speed,sizeof speed);
        auto factory=graphics.startDevice(true);
        if(applied){
            speed.ControlMask=0;
            SetThreadInformation(threadHandle,ThreadPowerThrottling,&speed,sizeof speed);
        }
        TextInput displayedInput{};
        bool reusable=false;
        DragPacing pacing;
        while(WaitForSingleObject(wake,INFINITE)==WAIT_OBJECT_0){
            if(stop.load())break;
            Frame frame;
            bool canSync=false;
            {
                std::unique_lock<std::mutex> guard(lock);
                if(!pending.version)continue;
                // Hover and captured moves can yield identical frames, e.g.
                // at a splitter limit. Compare with the last successful
                // Present, never a superseded publication. The application
                // has already consumed the event and updated its cursor.
                auto unchanged=[&]{
                    return pending.pointer&&reusable&&!pending.video&&pending.input==displayedInput&&
                        pending.width==replay.width&&pending.height==replay.height&&pending.bytes==replay.frame;
                };
                if(unchanged()){
                    pending.version=0;
                    continue;
                }
                if(pending.pointer&&graphics.chain){
                    // Don't build up a second drag frame while the GPU is
                    // busy. Take the latest input after the previous fence.
                    auto version=pending.version;
                    bool video=bool(pending.video);
                    U dragHz=pending.dragHz;
                    guard.unlock();
                    if(video)graphics.wait(graphics.slots[graphics.chain->GetCurrentBackBufferIndex()].submitted);
                    else graphics.wait();
                    // A completed GPU fence doesn't guarantee the compositor
                    // has consumed the previous image. Keep the slot replaceable
                    // until DXGI is ready. Release/cancel/stop also signal wake.
                    if(dragHz&&graphics.frameReady)canSync=pacing.wait(wake,graphics.frameReady,dragHz);
                    if(stop.load())break;
                    guard.lock();
                    if(pending.version!=version&&unchanged()){
                        pending.version=0;
                        continue;
                    }
                }
                std::swap(frame,pending);
                if(frame.dragHz&&graphics.frameReady&&!frame.input.resizing){
                    if(pacing.rate!=frame.dragHz)pacing.reset(frame.dragHz);
                    pacing.taken=FrameTrace::now();
                }else if(pacing.rate)pacing.reset(0);
                // Reuse the previous allocation for the next publication.
                if(!frame.layout)replay.frame.swap(frame.bytes);
                pending.bytes.swap(frame.bytes);
            }
            if(factory){
                graphics.startSurface(factory.Get(),surface,replay.arena);
                factory.Reset();
                if(FrameTrace::enabled())graphics.surfaceTime=FrameTrace::now();
            }
            FrameTrace measurement{};
            auto trace=frame.trace.start?&frame.trace:frame.profile?&measurement:nullptr;
            if(trace)trace->taken=FrameTrace::now();
            U dpi=frame.input.dpi;
            U w=MulDiv(frame.width,96,dpi),h=MulDiv(frame.height,96,dpi);
            if(frame.layout){
                // No HWND calls, GPU waits or heavy decode under this lock.
                // An already-taken resize may have been superseded by input.
                std::lock_guard<std::mutex> guard(sceneLock);
                if(frame.version<=cancelled||stop.load())continue;
                if(!w||!h||frame.width>8192||frame.height>8192||frame.width*frame.height>16777216||
                   !app.request(15,w,h,0,0,(1000*frame.width+w/2)/w,frame.flags,replay.frame,{}))
                    throw E_INVALIDARG;
            }
            if(trace)trace->received=FrameTrace::now();
            if(!replay.decode(w,h,frame.width,frame.height))throw E_INVALIDARG;
            if(frame.needsClock&&replay.animated())PostMessageW(owner,resizeAnimation,0,0);
            if(stop.load())break;
            if(trace)trace->decoded=FrameTrace::now();
            if(!replay.controls.empty()){
                if(frame.prepared)graphics.overlay=std::move(frame.prepared);
                else{
                    if(!graphics.overlay)graphics.overlay=std::make_unique<WindowText>();
                    graphics.overlay->prepare(replay,frame.input);
                }
            }
            bool sync=canSync&&pacing.useVsync(graphics.chain.Get());
            HRESULT present=submitFrame(graphics,replay,trace,frame.input.resizing,false,frame.video.get(),sync);
            if(pacing.rate){
                if(present==S_OK)pacing.displayed(graphics.chain.Get());
                else pacing.reset(0);
            }
            reusable=present==S_OK&&!frame.video;
            displayedInput=frame.input;
            if(frame.trace.start)trace->finish(frame.version,frame.width,frame.height);
            if(frame.profile&&trace&&trace->text){
                renderUs.store(U(trace->text-trace->taken),std::memory_order_relaxed);
                presentUs.store(U(FrameTrace::now()-trace->text),std::memory_order_relaxed);
                if(present==S_OK)++presented;
            }
            if(!ready.load(std::memory_order_relaxed)){
                // Never expose a partially rendered first frame to DWM.
                graphics.wait();
                graphics.initialGlyphs.reset();
                if(stop.load())break;
                ready.store(true);
                if(!PostMessageW(owner,firstFrameReady,present==S_OK,MAKELPARAM(frame.width,frame.height)))
                    throw E_FAIL;
            }
        }
    }
    ~RenderThread(){
        dragPriority(false);
        stop.store(true);
        SetEvent(wake);
        // DXGI can synchronously message the window owner during Present or
        // ResizeBuffers. Let sent messages finish before retiring the device.
        while(MsgWaitForMultipleObjects(1,&thread,FALSE,INFINITE,QS_SENDMESSAGE)==WAIT_OBJECT_0+1){
            MSG message{};
            PeekMessageW(&message,nullptr,0,0,PM_NOREMOVE);
        }
        CloseHandle(thread);
        CloseHandle(wake);
    }
};
static std::unique_ptr<RenderThread> renderer;
static bool retiring=false;
static void releaseGraphics(){
    if(retiring)return;
    retiring=true;
    renderer.reset();
    retiring=false;
}
