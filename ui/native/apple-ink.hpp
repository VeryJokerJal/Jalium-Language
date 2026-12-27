#pragma once
#include "commands.hpp"
#include <CoreGraphics/CoreGraphics.h>

// Convert the scene's device-space field to the local drawing coordinates
// of an AppKit or UIKit caption. Keep the screen-space wave circular even
// when the label itself is stretched by different amounts on each axis.
static void jalDrawInk(CGContextRef context,const ui::Control::InkWave& w,
                       CGPoint origin,CGFloat sx,CGFloat sy){
    CGFloat rgba[16],locations[4];
    auto outer=w.stop(3);
    size_t count=0;
    for(int i=0;i<4;++i){
        CGFloat d=w.stop(i);
        auto c=ui::color(w.colors[i]);
        if(d<0){
            if(w.stop(i+1)<=0)continue;
            auto next=ui::color(w.colors[i+1]);
            auto k=-d/(w.stop(i+1)-d);
            c.r+=(next.r-c.r)*k;c.g+=(next.g-c.g)*k;c.b+=(next.b-c.b)*k;
            d=0;
        }
        locations[count]=d/outer;
        rgba[4*count]=c.r;rgba[4*count+1]=c.g;rgba[4*count+2]=c.b;rgba[4*count+3]=1;
        ++count;
    }
    auto space=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    auto gradient=CGGradientCreateWithColorComponents(space,rgba,locations,count);
    CGColorSpaceRelease(space);
    CGContextSaveGState(context);
    CGContextTranslateCTM(context,origin.x,origin.y);
    CGContextScaleCTM(context,sx,sy);
    CGContextDrawRadialGradient(context,gradient,CGPointZero,0,CGPointZero,outer,
        kCGGradientDrawsBeforeStartLocation|kCGGradientDrawsAfterEndLocation);
    CGContextRestoreGState(context);
    CGGradientRelease(gradient);
}
