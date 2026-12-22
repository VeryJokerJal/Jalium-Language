#pragma once
// The title strip is outside the scene's logical viewport. Keep AppKit
// window actions, accessibility and resize behavior, including fullscreen.
static constexpr CGFloat titleHeight=36;
@interface JalWindowAction : NSButton
@end
@implementation JalWindowAction
-(void)drawRect:(NSRect)dirty{
    const unsigned colors[]={0xffed625b,0xffeab347,0xff38b66a};
    NSColor* color=ink(colors[self.tag]);
    if(!self.window.keyWindow)color=NSColor.tertiaryLabelColor;
    if(self.highlighted)color=[color blendedColorWithFraction:.25 ofColor:NSColor.blackColor];
    [color setFill];
    [[NSBezierPath bezierPathWithOvalInRect:NSInsetRect(self.bounds,5,5)] fill];
    if(self.highlighted||NSWorkspace.sharedWorkspace.accessibilityDisplayShouldIncreaseContrast){
        NSString* sign=@[@"×",@"−",@"+"][self.tag];
        NSDictionary* style=@{NSFontAttributeName:[NSFont boldSystemFontOfSize:11],
            NSForegroundColorAttributeName:NSColor.blackColor};
        NSSize size=[sign sizeWithAttributes:style];
        [sign drawAtPoint:NSMakePoint((24-size.width)/2,(24-size.height)/2) withAttributes:style];
    }
}
-(BOOL)acceptsFirstMouse:(NSEvent*)e{return YES;}
@end
@interface JalTitle : NSView
@end
@implementation JalTitle
-(void)drawRect:(NSRect)dirty{
    [NSColor.windowBackgroundColor setFill];NSRectFill(self.bounds);
    NSMutableParagraphStyle* p=[NSMutableParagraphStyle new];
    p.alignment=NSTextAlignmentCenter;p.lineBreakMode=NSLineBreakByTruncatingTail;
    NSDictionary* style=@{NSFontAttributeName:[NSFont systemFontOfSize:13 weight:NSFontWeightMedium],
        NSForegroundColorAttributeName:NSColor.labelColor,NSParagraphStyleAttributeName:p};
    [self.window.title drawInRect:NSInsetRect(self.bounds,84,8) withAttributes:style];
}
-(void)mouseDown:(NSEvent*)event{
    if(event.clickCount==2)[self.window performZoom:self];
    else [self.window performWindowDragWithEvent:event];
}
-(void)refresh:(NSNotification*)n{
    self.needsDisplay=YES;
    for(NSView* child in self.subviews)child.needsDisplay=YES;
}
@end
static void installFrame(NSWindow* w,NSView* content){
    w.titlebarAppearsTransparent=YES;
    w.titleVisibility=NSWindowTitleHidden;
    w.titlebarSeparatorStyle=NSTitlebarSeparatorStyleNone;
    NSView* root=w.contentView;
    NSRect bounds=root.bounds;
    auto title=[[JalTitle alloc] initWithFrame:NSMakeRect(0,bounds.size.height-titleHeight,bounds.size.width,titleHeight)];
    title.autoresizingMask=NSViewWidthSizable|NSViewMinYMargin;
    content.frame=NSMakeRect(0,0,bounds.size.width,bounds.size.height-titleHeight);
    content.autoresizingMask=NSViewWidthSizable|NSViewHeightSizable;
    [root addSubview:content];[root addSubview:title];
    for(auto kind:{NSWindowCloseButton,NSWindowMiniaturizeButton,NSWindowZoomButton}){
        auto original=[w standardWindowButton:kind];
        original.hidden=YES;
        auto action=[[JalWindowAction alloc] initWithFrame:NSMakeRect(8+kind*24,6,24,24)];
        action.bordered=NO;action.tag=kind;
        action.target=w;
        action.action=kind==NSWindowCloseButton?@selector(performClose:):
            kind==NSWindowMiniaturizeButton?@selector(performMiniaturize:):@selector(toggleFullScreen:);
        [action setAccessibilityLabel:@[@"关闭窗口",@"最小化窗口",@"切换全屏"][kind]];
        [title addSubview:action];
    }
    for(NSString* event in @[NSWindowDidBecomeKeyNotification,NSWindowDidResignKeyNotification])
        [NSNotificationCenter.defaultCenter addObserver:title selector:@selector(refresh:) name:event object:w];
}
