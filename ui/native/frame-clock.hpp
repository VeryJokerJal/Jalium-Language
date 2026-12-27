#pragma once

#include <algorithm>
#include <cstdint>

namespace ui {
// All timestamps are monotonic microseconds. Schedule on a rational display
// cadence, independently of the time used to generate and present the frame.
struct FrameClock {
    using Time=std::int64_t;
    static constexpr Time second=1'000'000;
    unsigned hz=60;
    Time origin=0,previous=0,due=0;

    void start(Time now,unsigned rate){
        hz=rate>=10&&rate<=1000?rate:60;
        origin=previous=now;
        due=now+(second+hz-1)/hz;
    }
    Time wait(Time now)const{return std::max<Time>(0,due-now);}
    // Display-linked hosts supply their own deadlines. Consume only whole
    // milliseconds so that a 120 Hz clock still delivers 1000 ms per second.
    static unsigned consume(Time& last,Time now){
        if(now<=last)return 0;
        Time ms=(now-last)/1000;
        last+=ms*1000;
        return unsigned(std::min<Time>(3'600'000,ms));
    }
    unsigned advance(Time now){
        if(now<due)return 0;
        auto ms=consume(previous,now);
        // Skip missed deadlines after a stall. Do not synthesize a burst of
        // duplicate inputs or truncate every frame to 16, 8 or 6 ms.
        auto frame=(now-origin)*hz/second+1;
        due=std::max(previous+1000,origin+(frame*second+hz-1)/hz);
        return ms;
    }
};
}
