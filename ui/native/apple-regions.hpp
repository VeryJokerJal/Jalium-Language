#pragma once
#import <QuartzCore/CAShapeLayer.h>
#import <QuartzCore/CATransaction.h>
#include "control-region.hpp"

// Keep scene clips separate from any mask installed by the native control.
@interface JalSceneMask : CAShapeLayer
@end
@implementation JalSceneMask
@end

static bool jalVisibleAt(CALayer* layer,CGPoint point){
    if(![layer.mask isKindOfClass:JalSceneMask.class])return true;
    auto mask=(JalSceneMask*)layer.mask;
    return mask.path&&CGPathContainsPoint(mask.path,nullptr,point,false);
}

// The platform projects each disjoint DIP rectangle into the view's local
// coordinate system. A changing clip must never animate or resize the editor.
template<class Project>
static void jalApplyRegion(CALayer* layer,const ui::ControlRegion& region,Project project){
    JalSceneMask* mask=[layer.mask isKindOfClass:JalSceneMask.class]?(JalSceneMask*)layer.mask:nil;
    if(!region.masked&&!mask)return;
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    if(region.masked){
        if(!mask)mask=[JalSceneMask layer];
        mask.frame=layer.bounds;
        mask.contentsScale=layer.contentsScale;
        auto path=CGPathCreateMutable();
        for(const auto& box:region.pieces)CGPathAddRect(path,nullptr,project(box));
        mask.path=path;
        CGPathRelease(path);
        layer.mask=mask;
    }else layer.mask=nil;
    [CATransaction commit];
}
