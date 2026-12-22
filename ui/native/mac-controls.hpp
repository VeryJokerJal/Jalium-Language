// Reconcile by identity. Keeping the field editor alive is essential for
// marked text, the candidate anchor, selection, undo and VoiceOver.
static NSString* string(const std::string& value){return [NSString stringWithUTF8String:value.c_str()];}
static NSColor* ink(unsigned c){
    return [NSColor colorWithSRGBRed:((c>>16)&255)/255.0 green:((c>>8)&255)/255.0 blue:(c&255)/255.0 alpha:(c>>24)/255.0];
}
@interface JalButton : NSButton
@property BOOL toggle;
@end
@implementation JalButton
-(void)drawRect:(NSRect)dirty{
    if(!self.toggle){
        NSAttributedString* text=self.attributedTitle;
        NSSize size=text.size;
        CGFloat x=self.alignment==NSTextAlignmentCenter?(NSWidth(self.bounds)-size.width)/2:0;
        [text drawAtPoint:NSMakePoint(MAX(0,x),(NSHeight(self.bounds)-size.height)/2+self.highlighted)];
    }
    else{
        BOOL on=self.state==NSControlStateValueOn;
        CGFloat x=NSMaxX(self.bounds)-46,y=NSMidY(self.bounds)-13;
        [ink(on?0xff145b60:0xff687780) setFill];
        [[NSBezierPath bezierPathWithRoundedRect:NSMakeRect(x,y,44,26) xRadius:13 yRadius:13] fill];
        [NSColor.whiteColor setFill];
        [[NSBezierPath bezierPathWithOvalInRect:NSMakeRect(x+(on?21:3),y+3,20,20)] fill];
        [self.attributedTitle drawAtPoint:NSMakePoint(0,NSMidY(self.bounds)-self.attributedTitle.size.height/2)];
    }
    if(self.window.firstResponder==self){
        [ink(0xff116e96) setStroke];
        NSBezierPath* path=[NSBezierPath bezierPathWithRoundedRect:NSInsetRect(self.bounds,2,2) xRadius:10 yRadius:10];
        path.lineWidth=3;[path stroke];
    }
}
-(BOOL)becomeFirstResponder{self.needsDisplay=YES;return [super becomeFirstResponder];}
-(BOOL)resignFirstResponder{self.needsDisplay=YES;return [super resignFirstResponder];}
-(BOOL)canBecomeKeyView{return self.enabled&&!self.hidden;}
-(BOOL)acceptsFirstResponder{return self.enabled;}
-(void)keyDown:(NSEvent*)e{
    if(e.keyCode==36||e.keyCode==49){[self performClick:nil];return;}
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
