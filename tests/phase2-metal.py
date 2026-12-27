"""Instrument a temporary copy of the shipped Metal host source, never the binary."""
import ctypes, json, math, os, runpy, subprocess, sys, tempfile
from pathlib import Path

clock = ctypes.CDLL("/System/Library/Frameworks/QuartzCore.framework/QuartzCore").CACurrentMediaTime
clock.restype = ctypes.c_double
root = Path(__file__).resolve().parents[1]
src = (root/"ui/native/metal.mm").read_text()
prefix = r"""
#include <mach/mach.h>
#include <libproc.h>
#include <time.h>
static double keyboardStart;
static double threadMS(){
    return clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)/1e6;
}
static uint64_t wakeCount(){
    task_power_info_data_t info = {};
    mach_msg_type_number_t count=TASK_POWER_INFO_COUNT;
    if(task_info(mach_task_self(),TASK_POWER_INFO,(task_info_t)&info,&count)!=KERN_SUCCESS)abort();
    return info.task_interrupt_wakeups;
}
static void resources(){
    struct proc_fdinfo fds[1024];
    int n=proc_pidinfo(getpid(),PROC_PIDLISTFDS,0,fds,sizeof fds);
    pid_t children[100];
    int c=proc_listpids(PROC_PPID_ONLY,getpid(),children,sizeof children);
    fprintf(stderr,"RES %lu %d %d\n",(unsigned long)windows.count,int(n/sizeof(*fds)),int(c/sizeof(pid_t)));
}
"""
events = r"""
        if(windows.count>1||!getenv("M17_FULL")){
            if(windows.count==1)dispatch_after(dispatch_time(DISPATCH_TIME_NOW,220*NSEC_PER_MSEC),
                dispatch_get_main_queue(),^{[window close];});
            return;
        }
        auto screen=view.window.screen;
        auto display=CGDisplayCopyDisplayMode([screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue]);
        fprintf(stderr,"SCREEN %.6f %ld %.1f\n",CGDisplayModeGetRefreshRate(display),
            (long)screen.maximumFramesPerSecond,window.backingScaleFactor);
        CGDisplayModeRelease(display);
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,400*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
            auto before=wakeCount();
            auto initial=view->presented;
            double t=CACurrentMediaTime();
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW,NSEC_PER_SEC*2),dispatch_get_main_queue(),^{
                fprintf(stderr,"IDLE %.5f %llu %lu\n",CACurrentMediaTime()-t,wakeCount()-before,
                    (unsigned long)(view->presented-initial));
                [NSTimer scheduledTimerWithTimeInterval:.080 repeats:YES block:^(NSTimer* timer){
                    static int count=0;
                    if(++count<=30){
                        auto key=[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:0
                            timestamp:CACurrentMediaTime() windowNumber:window.windowNumber context:nil
                            characters:@" " charactersIgnoringModifiers:@" " isARepeat:NO keyCode:count%2?123:124];
                        keyboardStart=CACurrentMediaTime();
                        [view keyDown:key];
                        keyboardStart=0;
                        return;
                    }
                    [timer invalidate];
                    NSButton* play=(NSButton*)view->nodes[@32];
                    if(play.enabled)[play accessibilityPerformPress];
                    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,NSEC_PER_SEC*2),dispatch_get_main_queue(),^{
                        if(play.enabled)[play accessibilityPerformPress];
                        resources();
                        [NSTimer scheduledTimerWithTimeInterval:.30 repeats:YES block:^(NSTimer* repeat){
                            static int opened=0;
                            if(opened)resources();
                            if(opened++==6){[repeat invalidate];[window close];return;}
                            openWindow();
                            NSWindow* other=windows.lastObject;
                            if(other==window)abort();
                            dispatch_after(dispatch_time(DISPATCH_TIME_NOW,100*NSEC_PER_MSEC),
                                dispatch_get_main_queue(),^{[other close];});
                        }];
                    });
                }];
            });
        });
        return;
"""
timing = r"""
    double eventTime=keyboardStart;
    [drawable addPresentedHandler:^(id<MTLDrawable> d){
        fprintf(stderr,"PRESENT %u %.9f %.9f\n",kind,d.presentedTime,eventTime);
    }];
    [cmd presentDrawable:drawable];[cmd commit];[cmd waitUntilCompleted];
    fprintf(stderr,"FRAME %u %.6f %.6f %lu\n",kind,threadMS()-cpuStart,
        (cmd.GPUEndTime-cmd.GPUStartTime)*1000,(unsigned long)surface.device.currentAllocatedSize);
"""
for old,new in [
    ("static NSString *capture;",prefix+"\nstatic NSString *capture;"),
    ("if(!capture)[NSApp activateIgnoringOtherApps:YES];",""),
    ("capture?NSApplicationActivationPolicyAccessory:NSApplicationActivationPolicyRegular","NSApplicationActivationPolicyAccessory"),
    ("if(!capture)return;",events),
    ("unsigned w=lround(self.bounds.size.width)", "double cpuStart=threadMS();unsigned w=lround(self.bounds.size.width)"),
    ("[cmd presentDrawable:drawable];[cmd commit];[cmd waitUntilCompleted];",timing)]:
    assert src.count(old)==1,old
    src=src.replace(old,new)


def stats(samples):
    if not samples:
        return None
    return {name:round(sorted(samples)[math.ceil(q*len(samples))-1],4)
            for name,q in [("p50",.5),("p95",.95)]} | {"n":len(samples)}


with tempfile.TemporaryDirectory(prefix="Jalium M17 Metal ") as tmp:
    dest = Path(tmp)
    runpy.run_path(str(root/"tests/stdlib-release.py"))["extract"](sys.argv[1],dest)
    (dest/"trace.mm").write_text(src)
    subprocess.run(["xcrun","clang++","-std=c++17","-mmacosx-version-min=12","-O2","-fobjc-arc",
                    "-framework","Metal","-framework","QuartzCore","-framework","Cocoa","-framework","UniformTypeIdentifiers","-I",root/"ui/native",
                    dest/"trace.mm","-o",dest/"profile"],check=True)
    starts = []
    for i in range(10):
        env = dict(os.environ)
        if i==9:
            env["M17_FULL"]="1"
        begin = clock()
        result = subprocess.run([dest/"profile",dest/"scene"],env=env,capture_output=True,text=True,timeout=40)
        if result.returncode:
            raise RuntimeError(result.stderr[-1200:])
        def rows(key):
            return [line.split()[1:] for line in result.stderr.splitlines() if line.startswith(key+" ")]
        events = [(int(k),float(t),float(e)) for k,t,e in rows("PRESENT") if begin<float(t)<=clock()]
        if events:
            starts.append((min(t for _,t,_ in events)-begin)*1000)
    assert len(starts)==10, starts
    hz,maximum,scale = map(float,rows("SCREEN")[0])
    tick = sorted(t for k,t,e in events if k==17)
    interval = [(b-a)*1000 for a,b in zip(tick,tick[1:])]
    keys = [(t-e)*1000 for k,t,e in events if k==10 and 0<e<t]
    frames = rows("FRAME")
    assert frames and len(rows("RES"))==7
    duration,wakes,redraws = rows("IDLE")[0]
    data = dict(launchToPresentMs=stats(starts),syntheticKeyToPresentMs=stats(keys),
                modeHz=hz,maximumHz=maximum,scale=scale,animationIntervalsMs=stats(interval),
                missedSlots=sum(max(0,round(delta*hz/1000)-1) for delta in interval) if hz and interval else None,
                idleSeconds=float(duration),interruptWakeups=int(wakes),idleFrames=int(redraws),
                metalPeakSampleBytes=max(int(f[3]) for f in frames),
                afterCloseWindowsFdsChildren=[list(map(int,r)) for r in rows("RES")])
    for kind,name in [("17","animation"),("10","key")]:
        data[name]={field:stats([float(f[index]) for f in frames if f[0]==kind])
                    for index,field in [(1,"mainThreadCpuMs"),(2,"gpuMs")]}
    print(json.dumps(data,indent=2))
