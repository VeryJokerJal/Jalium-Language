#include "apple-ink.hpp"
// Reconcile by identity. Keeping the field editor alive is essential for
// marked text, the candidate anchor, selection, undo and VoiceOver.
static NSString* string(const std::string& value){return [NSString stringWithUTF8String:value.c_str()];}
static NSColor* ink(unsigned c){
    return [NSColor colorWithSRGBRed:((c>>16)&255)/255.0 green:((c>>8)&255)/255.0 blue:(c&255)/255.0 alpha:(c>>24)/255.0];
}
@protocol JalButtonDelegate <NSObject>
-(void)button:(NSButton*)sender focusChanged:(BOOL)focus;
-(void)button:(NSButton*)sender contact:(unsigned)phase point:(NSPoint)point;
-(BOOL)button:(NSButton*)sender adjust:(unsigned)key;
-(void)keyDown:(NSEvent*)event;
@end
// Draw the native text into an isolated layer so the radial source can
// only replace glyph coverage. Focus outlines stay outside this layer.
struct JalCaptionInk {
    ui::Control::InkWave wave;
    CGPoint point;
    CGFloat sx,sy;
    void paint(void (^draw)(void))const{
        if(!wave){draw();return;}
        auto ctx=NSGraphicsContext.currentContext.CGContext;
        CGContextSaveGState(ctx);
        CGContextBeginTransparencyLayer(ctx,nullptr);
        draw();
        CGContextSetBlendMode(ctx,kCGBlendModeSourceIn);
        jalDrawInk(ctx,wave,point,sx,sy);
        CGContextEndTransparencyLayer(ctx);
        CGContextRestoreGState(ctx);
    }
};
@interface JalLabel : NSTextField
@property(nonatomic) JalCaptionInk brush;
@end
@implementation JalLabel
-(void)drawRect:(NSRect)dirty{
    _brush.paint(^{[super drawRect:dirty];});
}
@end
@interface JalButton : NSButton
@property(nonatomic) JalCaptionInk brush;
@property(nonatomic,weak) id<JalButtonDelegate> sceneDelegate;
@property BOOL toggle;
@property BOOL dragHandle;
@property unsigned forwardKey;
@property CGFloat textInset;
@property BOOL choiceMark;
@property NSAffineTransformStruct caption;
@end
@implementation JalButton
-(NSView*)hitTest:(NSPoint)p{
    if(self.dragHandle||!jalVisibleAt(self.layer,NSPointToCGPoint([self convertPoint:p fromView:self.superview])))return nil;
    return [super hitTest:p];
}
-(BOOL)accessibilityPerformIncrement{
    return self.forwardKey&&self.enabled&&[self.sceneDelegate button:self adjust:self.forwardKey];
}
-(BOOL)accessibilityPerformDecrement{
    return self.forwardKey&&self.enabled&&[self.sceneDelegate button:self adjust:self.forwardKey-2];
}
-(void)mouseDown:(NSEvent*)event{
    if(!self.enabled)return;
    NSWindow* owner=self.window;
    [self.sceneDelegate button:self contact:2 point:event.locationInWindow];
    [super mouseDown:event];
    [self.sceneDelegate button:self contact:(owner.isKeyWindow?3:5) point:owner.mouseLocationOutsideOfEventStream];
}
-(void)drawRect:(NSRect)dirty{
    NSAttributedString* text=self.attributedTitle;
    NSSize size=text.size;
    CGFloat width=MAX(0,NSWidth(self.bounds)-(self.toggle?52:self.choiceMark?32:0));
    CGFloat x=!self.toggle&&self.alignment==NSTextAlignmentCenter?(width-size.width+self.textInset)/2:self.textInset;
    [NSGraphicsContext saveGraphicsState];
    NSRectClip(NSMakeRect(0,0,width,NSHeight(self.bounds)));
    _brush.paint(^{
        [NSGraphicsContext saveGraphicsState];
        NSAffineTransformStruct m=self.caption;
        if(m.m11>0&&m.m22>0){
            NSAffineTransform* transform=[NSAffineTransform transform];
            transform.transformStruct=m;
            [transform concat];
        }
        [text drawAtPoint:NSMakePoint(MAX(0,x),(NSHeight(self.bounds)-size.height)/2)];
        [NSGraphicsContext restoreGraphicsState];
    });
    [NSGraphicsContext restoreGraphicsState];
    if(self.window.firstResponder==self){
        [ink(0xff116e96) setStroke];
        NSBezierPath* path=[NSBezierPath bezierPathWithRoundedRect:NSInsetRect(self.bounds,2,2) xRadius:10 yRadius:10];
        path.lineWidth=3;[path stroke];
    }
}
-(BOOL)becomeFirstResponder{
    BOOL ok=[super becomeFirstResponder];
    if(ok){self.needsDisplay=YES;[self.sceneDelegate button:self focusChanged:YES];}
    return ok;
}
-(BOOL)resignFirstResponder{
    BOOL ok=[super resignFirstResponder];
    if(ok){self.needsDisplay=YES;[self.sceneDelegate button:self focusChanged:NO];}
    return ok;
}
-(BOOL)canBecomeKeyView{return self.enabled&&!self.hidden;}
-(BOOL)acceptsFirstResponder{return self.enabled;}
-(void)keyDown:(NSEvent*)e{
    if(self.dragHandle){[self.sceneDelegate keyDown:e];return;}
    if(e.keyCode==36||e.keyCode==49||e.keyCode==76){[self performClick:nil];return;}
    if(e.keyCode==48||e.keyCode==53||e.keyCode==120||e.keyCode>=115&&e.keyCode<=126||
       (e.modifierFlags&(NSEventModifierFlagCommand|NSEventModifierFlagControl))){
        [self.sceneDelegate keyDown:e];return;
    }
    [super keyDown:e];
}
@end
@interface JalGroup : NSView
@end
@implementation JalGroup
-(BOOL)isFlipped{return YES;}
-(NSView*)hitTest:(NSPoint)p{
    NSView* child=[super hitTest:p];
    return child==self?nil:child;
}
@end
