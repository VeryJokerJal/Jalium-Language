#pragma once
#include "commands.hpp"
#include <memory>
#include <vector>
#include <string>
#include <cstdio>
#include <cerrno>
#include <cstring>
#include <cstdint>
#include <chrono>
#include <cstdlib>
#include "scene.hpp"
#if !defined(_WIN32) && !defined(JALIUM_MOBILE)
#include <poll.h>
#endif

namespace ui {
// Measure once per material pipeline, including loading its resources. Do
// not include device creation, the first dispatch, or native control setup.
class PipelineTimer {
    using Clock=std::chrono::steady_clock;
    bool tracing=std::getenv("JALIUM_UI_TRACE")!=nullptr;
    Clock::time_point start=tracing?Clock::now():Clock::time_point{};
public:
    void ready(const char* backend) const {
        if(!tracing)return;
        auto us=std::chrono::duration_cast<std::chrono::microseconds>(Clock::now()-start).count();
        fprintf(stderr,"Jalium UI materials=%s pipeline_us=%lld\n",backend,(long long)us);
    }
};

struct Scene:Frame {
    App app;
    bool update(U kind,U w,U h,U x,U y,U flags,U pw,U ph,const std::string& text={},bool metadataOnly=false){
        if(!w||!h||!pw||!ph||pw>8192||ph>8192||pw*ph>16777216)return false;
        if(!app.request(kind,w,h,x,y,(1000*pw+w/2)/w,flags,frame,text))return false;
        return decode(w,h,pw,ph,metadataOnly);
    }
};
#if defined(__linux__) && !defined(JALIUM_MOBILE)
// The optional GTK module shares native Scene objects with the WSI host.
// Both sides must agree on object strides before crossing that boundary.
using RunControls=int(*)(std::uint64_t,Scene*,bool,const char*);
static_assert(sizeof(Control)<65536&&sizeof(Frame)<65536&&sizeof(App)<65536&&sizeof(Scene)<65536);
static constexpr std::uint64_t controlsLayout=(std::uint64_t(sizeof(Control))<<48)|
    (std::uint64_t(sizeof(Frame))<<32)|(std::uint64_t(sizeof(App))<<16)|sizeof(Scene);
#endif
}
