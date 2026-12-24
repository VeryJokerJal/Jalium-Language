#import <Cocoa/Cocoa.h>
#import <Metal/Metal.h>
#import <QuartzCore/CAMetalLayer.h>
#include "host.hpp"
#include "mac-controls.hpp"
#include "mac-frame.hpp"
#include "metal-effects.hpp"
static NSMutableArray<NSWindow*>* windows;
static NSString* scenePath;
static void openWindow(void);

static NSString *capture;
static int exitCode;
static void fail(NSString *reason) {
    fprintf(stderr,"Jalium UI macOS / Metal: %s\n",reason.UTF8String);
    exitCode=69;
    [NSApp stop:nil];
}
@interface Bay : NSView<NSWindowDelegate,NSTextFieldDelegate> {
@public
    ui::Scene scene;
    MetalEffects effects;
    NSString* resources;
    NSTimer* animation;
    double lastTick;
    NSUInteger ticks;
    CAMetalLayer *surface;
    id<MTLRenderPipelineState> pipeline;
    id<MTLCommandQueue> queue;
    id<MTLTexture> atlas;
    id<MTLBuffer> stream;
    BOOL keyboard,syncing;
    NSMutableDictionary<NSNumber*,NSView*>* nodes;
    NSString* input;
    NSUInteger presented;
    double gpu;
}
-(BOOL)prepare:(NSString*)folder;
-(void)redraw;
-(void)paint:(unsigned)kind point:(NSPoint)p;
@end

@implementation Bay
-(void)activateNode:(NSControl*)sender{
    if(!syncing)[self paint:6 point:NSMakePoint(sender.tag,0)];
}
-(BOOL)control:(NSControl*)field textView:(NSTextView*)editor doCommandBySelector:(SEL)action{
    if(action==@selector(insertTab:)||action==@selector(insertBacktab:)){
        NSView* target=action==@selector(insertTab:)?field.nextKeyView:field.previousKeyView;
        return target&&[self.window makeFirstResponder:target];
    }
    return NO;
}
-(void)controlTextDidBeginEditing:(NSNotification*)n{
    if(!syncing)[self paint:8 point:NSMakePoint([n.object tag],0)];
}
-(void)controlTextDidEndEditing:(NSNotification*)n{
    if(!syncing)[self paint:9 point:NSMakePoint([n.object tag],0)];
}
-(void)controlTextDidChange:(NSNotification*)n{
    NSTextField* field=n.object;
    NSTextView* editor=(NSTextView*)field.currentEditor;
    if(syncing||editor.hasMarkedText)return;
    NSString* text=editor?editor.string:field.stringValue;
    if([text lengthOfBytesUsingEncoding:NSUTF8StringEncoding]>4096){
        NSBeep();[self redraw];return;
    }
    input=text;
    [self paint:7 point:NSMakePoint(field.tag,0)];
    input=nil;
}
-(void)reconcile{
    if(scene.controls.empty()&&!nodes.count)return;
    syncing=YES;
    self.window.contentMinSize=NSMakeSize(280,480);
    [self setAccessibilityElement:NO];
    [self setAccessibilityRole:NSAccessibilityGroupRole];
    if(!nodes)nodes=[NSMutableDictionary dictionary];
    NSMutableSet* stale=[NSMutableSet setWithArray:nodes.allKeys];
    NSView* first=nil;
    NSView* last=nil;
    NSView* focus=nil;
    for(auto& c:scene.controls){
        NSNumber* key=@(c.id);
        [stale removeObject:key];
        NSView* item=nodes[key];
        NSString* name=string(c.name);
        NSString* type=[NSString stringWithFormat:@"jal-%u-%u",c.id,c.role];
        if(![item.identifier isEqualToString:type]){
            [item removeFromSuperview];
            if(c.role==5){
                NSTextField* field=[NSTextField textFieldWithString:@""];
                field.delegate=self;field.bordered=NO;field.drawsBackground=NO;
                field.focusRingType=NSFocusRingTypeExterior;
                field.cell.scrollable=YES;field.cell.wraps=NO;
                item=field;
            }else if(c.interactive()){
                JalButton* button=[[JalButton alloc] initWithFrame:NSZeroRect];
                button.target=self;button.action=@selector(activateNode:);
                button.bordered=NO;
                if(c.role==4){button.toggle=YES;[button setButtonType:NSButtonTypeSwitch];}
                item=button;
            }else if(c.role==1||c.role==13||c.role==8){
                item=[[JalGroup alloc] initWithFrame:NSZeroRect];
                [item setAccessibilityElement:YES];
                [item setAccessibilityRole:c.role==8?NSAccessibilityImageRole:NSAccessibilityGroupRole];
            }else{
                NSTextField* label=[NSTextField labelWithString:@""];
                label.lineBreakMode=NSLineBreakByTruncatingTail;
                item=label;
            }
            item.identifier=type;
            nodes[key]=item;
        }
        NSView* parent=nodes[@(c.parent)]?:self;
        if(item.superview!=parent)[parent addSubview:item];
        NSRect rect=[parent convertRect:NSMakeRect(c.x,c.y,c.w,c.h) fromView:self];
        [item setAccessibilityLabel:c.role==3&&!c.value.empty()?string(c.value):name];
        if(c.role==8)[item setAccessibilityValue:string(c.value)];
        if(c.role==1&&!c.parent&&![self.window.title isEqualToString:name]){
            self.window.title=name;self.superview.subviews.lastObject.needsDisplay=YES;
        }
        if([item isKindOfClass:NSControl.class]){
            [item setAccessibilityElement:YES];
            [item setAccessibilityRole:c.role==5?NSAccessibilityTextFieldRole:c.role==4?NSAccessibilityCheckBoxRole:
                c.interactive()?NSAccessibilityButtonRole:NSAccessibilityStaticTextRole];
            NSControl* control=(NSControl*)item;
            control.tag=c.id;
            control.enabled=c.enabled();
            control.font=[NSFont systemFontOfSize:c.size weight:c.flags&16?NSFontWeightSemibold:NSFontWeightRegular];
            if(c.role==2&&(c.flags&32))
                control.font=[NSFontManager.sharedFontManager convertFont:control.font toHaveTrait:NSItalicFontMask];
            control.alignment=c.flags&8?NSTextAlignmentCenter:NSTextAlignmentNatural;
            if([item isKindOfClass:NSTextField.class]){
                NSTextField* field=(NSTextField*)item;
                field.textColor=ink(c.ink);
                NSString* value=c.role==5?string(c.value):name;
                NSTextView* editor=(NSTextView*)field.currentEditor;
                if(!editor.hasMarkedText&&![(editor?editor.string:field.stringValue) isEqualToString:value]){
                    field.stringValue=value;
                    if(editor)editor.string=value;
                }
                CGFloat height=ceil(field.font.boundingRectForFont.size.height)+4;
                rect.origin.y+=MAX(0,(rect.size.height-height)/2);
                rect.size.height=MIN(rect.size.height,height);
                if(c.role==5)rect=NSInsetRect(rect,10,0);
            }else{
                NSButton* button=(NSButton*)item;
                button.title=name;button.contentTintColor=ink(c.ink);
                if(c.role==4)button.state=c.selected()?NSControlStateValueOn:NSControlStateValueOff;
                {
                    button.attributedTitle=[[NSAttributedString alloc] initWithString:name attributes:@{
                        NSForegroundColorAttributeName:ink(c.ink),NSFontAttributeName:button.font}];
                    if(c.flags&128)[button setAccessibilitySelected:c.selected()];
                }
            }
        }
        item.frame=rect;
        if(c.interactive()&&c.enabled()){
            if(!first)first=item;
            if(last)last.nextKeyView=item;
            last=item;
            if(c.flags&4)focus=item;
        }
    }
    for(NSNumber* key in stale){[nodes[key] removeFromSuperview];[nodes removeObjectForKey:key];}
    last.nextKeyView=first;self.nextKeyView=first;
    if(focus)[self.window makeFirstResponder:focus];
    syncing=NO;
}

-(BOOL)isFlipped{return YES;}
-(BOOL)acceptsFirstResponder{return YES;}
-(BOOL)acceptsFirstMouse:(NSEvent*)event{return YES;}
-(BOOL)prepare:(NSString*)folder {
    if(![NSFileManager.defaultManager fileExistsAtPath:[folder stringByAppendingPathComponent:@"bay.metal"]])
        folder=NSBundle.mainBundle.resourcePath;
    resources=folder;
    id<MTLDevice> device=MTLCreateSystemDefaultDevice();
    if(!device){fail(@"未找到 Metal 设备，请检查图形设备和系统权限。");return NO;}
    NSString *file=[folder stringByAppendingPathComponent:@"bay.metal"];
    NSError *error=nil;
    NSString *source=[NSString stringWithContentsOfFile:file encoding:NSUTF8StringEncoding error:&error];
    id<MTLLibrary> library=source?[device newLibraryWithSource:source options:nil error:&error]:nil;
    if(!library){fail(error.localizedDescription);return NO;}
    auto desc=[MTLRenderPipelineDescriptor new];
    desc.vertexFunction=[library newFunctionWithName:@"vertexMain"];
    desc.fragmentFunction=[library newFunctionWithName:@"pixelMain"];
    auto attachment=desc.colorAttachments[0];
    attachment.pixelFormat=MTLPixelFormatBGRA8Unorm;
    attachment.blendingEnabled=YES;
    attachment.sourceRGBBlendFactor=attachment.sourceAlphaBlendFactor=MTLBlendFactorOne;
    attachment.destinationRGBBlendFactor=attachment.destinationAlphaBlendFactor=MTLBlendFactorOneMinusSourceAlpha;
    pipeline=[device newRenderPipelineStateWithDescriptor:desc error:&error];
    if(!pipeline){fail(error.localizedDescription);return NO;}
    queue=[device newCommandQueue];
    auto td=[MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatR8Unorm width:512 height:512 mipmapped:NO];
    td.usage=MTLTextureUsageShaderRead;
    atlas=[device newTextureWithDescriptor:td];
    stream=[device newBufferWithLength:ui::maxVertexBytes options:MTLResourceStorageModeShared];
    if(!atlas||!queue||!stream){fail(@"Metal 资源分配失败，请释放图形内存。");return NO;}
    [atlas replaceRegion:MTLRegionMake2D(0,0,512,512) mipmapLevel:0 withBytes:scene.atlas.data()+2048 bytesPerRow:512];
    surface=[CAMetalLayer layer];surface.device=device;
    surface.pixelFormat=attachment.pixelFormat;surface.framebufferOnly=NO;
    surface.opaque=YES;
    self.layer=surface;self.wantsLayer=YES;
    [self setAccessibilityElement:YES];
    [self setAccessibilityRole:NSAccessibilityButtonRole];
    [self setAccessibilityLabel:@"切换晨光与暮色"];
    fprintf(stderr,"Metal device=%s\n",device.name.UTF8String);
    return YES;
}
-(BOOL)accessibilityPerformPress{[self paint:3 point:NSZeroPoint];return YES;}
-(void)windowWillClose:(NSNotification*)notification{
    syncing=YES;
    [animation invalidate];animation=nil;
    [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self];
    [NSObject cancelPreviousPerformRequestsWithTarget:self];
    [windows removeObject:notification.object];
    if(!windows.count){
        [NSApp stop:nil];
        // A close triggered by a timer has no input event to wake nextEvent.
        [NSApp postEvent:[NSEvent otherEventWithType:NSEventTypeApplicationDefined
            location:NSZeroPoint modifierFlags:0 timestamp:0 windowNumber:0 context:nil
            subtype:0 data1:0 data2:0] atStart:NO];
    }
}
-(void)newWindow:(id)sender{openWindow();}
-(void)mouseDragged:(NSEvent*)event{if(nodes)[self paint:16 point:[self convertPoint:event.locationInWindow fromView:nil]];}
-(void)mouseUp:(NSEvent*)event{if(nodes)[self paint:12 point:[self convertPoint:event.locationInWindow fromView:nil]];}
-(void)scrollWheel:(NSEvent*)event{if(nodes)[self paint:14 point:NSMakePoint(event.scrollingDeltaX,event.scrollingDeltaY)];}
-(void)windowDidResignKey:(NSNotification*)n{if(nodes&&!syncing)[self paint:13 point:NSZeroPoint];}
-(void)windowDidResize:(NSNotification*)notification{[self paint:nodes?15:1 point:NSZeroPoint];}
-(void)windowDidMiniaturize:(NSNotification*)n{[animation invalidate];animation=nil;}
-(void)preferences:(NSNotification*)n{[self redraw];}
-(void)viewDidChangeEffectiveAppearance{[super viewDidChangeEffectiveAppearance];if(surface&&self.window)[self redraw];}
-(void)tick:(NSTimer*)timer{
    animation=nil;
    double now=CACurrentMediaTime();
    unsigned delta=unsigned(MIN(3600000,MAX(1,lround(1000*(now-lastTick)))));
    lastTick=now;
    ++ticks;
    [self paint:17 point:NSMakePoint(delta,0)];
}
-(void)windowDidDeminiaturize:(NSNotification*)notification{[self redraw];}
-(void)windowDidChangeBackingProperties:(NSNotification*)notification{[self redraw];}
-(void)windowDidChangeOcclusionState:(NSNotification*)notification{
    if(self.window.occlusionState&NSWindowOcclusionStateVisible)[self redraw];
    else {[animation invalidate];animation=nil;}
}
-(void)redraw{[self paint:1 point:NSZeroPoint];}
-(void)mouseDown:(NSEvent*)event{
    [self.window makeFirstResponder:self];keyboard=NO;
    [self paint:nodes?11:2 point:[self convertPoint:event.locationInWindow fromView:nil]];
}
-(void)keyDown:(NSEvent*)event{
    if(nodes){
        if(event.keyCode==48){[self.window selectNextKeyView:nil];return;}
        [self paint:10 point:NSMakePoint(event.keyCode,0)];return;
    }
    if(event.isARepeat)return;
    if(event.keyCode==53){[self.window performClose:nil];return;}
    if(event.keyCode==48||event.keyCode==36||event.keyCode==49){
        keyboard=YES;[self paint:event.keyCode==48?1:3 point:NSZeroPoint];return;
    }
    [super keyDown:event];
}
-(void)paint:(unsigned)kind point:(NSPoint)p {
    if(exitCode||!self.window.isVisible||self.window.isMiniaturized)return;
    unsigned w=lround(self.bounds.size.width),h=lround(self.bounds.size.height);
    if(!w||!h)return;
    // Preserve the logical hit-test domain even on large Retina displays.
    CGFloat scale=MIN(self.window.backingScaleFactor,sqrt(16769024.0/(w*h)));
    unsigned pw=lround(w*scale),ph=lround(h*scale);
    surface.contentsScale=scale;surface.drawableSize=CGSizeMake(pw,ph);
    NSWorkspace *workspace=NSWorkspace.sharedWorkspace;
    BOOL dark=[[self.effectiveAppearance bestMatchFromAppearancesWithNames:@[NSAppearanceNameAqua,NSAppearanceNameDarkAqua]]
                  isEqualToString:NSAppearanceNameDarkAqua];
    unsigned flags=keyboard|(workspace.accessibilityDisplayShouldReduceMotion?8:0)|(dark?16:0)|(workspace.accessibilityDisplayShouldReduceTransparency?2:0)|
        (workspace.accessibilityDisplayShouldIncreaseContrast?4:0);
    if(kind==11||kind==12||kind==16){p.x=MAX(0,p.x);p.y=MAX(0,p.y);}
    if(!scene.update(kind,w,h,unsigned(int(p.x)),unsigned(int(p.y)),flags,pw,ph,input?input.UTF8String:"")){
        fail(@"无效帧或应用退出，请检查场景程序、尺寸和图集。");return;
    }
    if(!scene.animated()||(flags&8)){[animation invalidate];animation=nil;}
    else if(!animation&&(capture||(self.window.occlusionState&NSWindowOcclusionStateVisible))){
        if(kind!=17)lastTick=CACurrentMediaTime();
        NSInteger hz=self.window.screen.maximumFramesPerSecond;
        animation=[NSTimer timerWithTimeInterval:1.0/(hz>0?hz:60) target:self selector:@selector(tick:) userInfo:nil repeats:NO];
        [NSRunLoop.mainRunLoop addTimer:animation forMode:NSRunLoopCommonModes];
    }
    [self reconcile];
    if(!nodes)[self setAccessibilityValue:scene.app.state?@"晨光":@"暮色"];
    auto drawable=[surface nextDrawable];
    if(!drawable){
        scene.recording->valid=false;
        [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(redraw) object:nil];
        if(self.window.occlusionState&NSWindowOcclusionStateVisible)[self performSelector:@selector(redraw) withObject:nil afterDelay:.1];
        return;
    }
    auto cmd=[queue commandBuffer];
    if(scene.filtered()){
        if(!effects.draw(scene,cmd,resources,drawable.texture)){fail(@"无法准备 Metal 材质管线或帧超出预算。");return;}
    }else{
    auto pass=[MTLRenderPassDescriptor renderPassDescriptor];
    auto color=pass.colorAttachments[0];
    color.texture=drawable.texture;color.loadAction=MTLLoadActionClear;color.storeAction=MTLStoreActionStore;
    auto c=scene.background;
    color.clearColor=MTLClearColorMake(c.r,c.g,c.b,c.a);
    auto encoder=[cmd renderCommandEncoderWithDescriptor:pass];
    if(!encoder){fail(@"无法创建命令编码器。");return;}
    if(!scene.vertices.empty()){
        memcpy(stream.contents,scene.vertices.data(),scene.vertices.size()*sizeof(ui::Vertex));
        [encoder setRenderPipelineState:pipeline];
        [encoder setVertexBuffer:stream offset:0 atIndex:0];
        [encoder setFragmentTexture:atlas atIndex:0];
        [encoder drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:scene.vertices.size()];
    }
    [encoder endEncoding];
    }
    id<MTLBuffer> copy=nil;
    NSUInteger pitch=(pw*4+255)&~255u;
    if(capture){
        copy=[surface.device newBufferWithLength:ph*pitch options:MTLResourceStorageModeShared];
        auto blit=[cmd blitCommandEncoder];
        [blit copyFromTexture:drawable.texture sourceSlice:0 sourceLevel:0 sourceOrigin:MTLOriginMake(0,0,0)
            sourceSize:MTLSizeMake(pw,ph,1) toBuffer:copy destinationOffset:0 destinationBytesPerRow:pitch
            destinationBytesPerImage:ph*pitch];
        [blit endEncoding];
    }
    [cmd presentDrawable:drawable];[cmd commit];[cmd waitUntilCompleted];
    if(cmd.error){fail(cmd.error.localizedDescription);return;}
    ++presented;gpu=(cmd.GPUEndTime-cmd.GPUStartTime)*1000;
    if(capture){
        auto rep=[[NSBitmapImageRep alloc] initWithBitmapDataPlanes:nil pixelsWide:pw pixelsHigh:ph
            bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace
            bytesPerRow:pw*4 bitsPerPixel:32];
        for(unsigned y=0;y<ph;y++)for(unsigned x=0;x<pw;x++){
            auto src=(uint8_t*)copy.contents+pitch*y+4*x;
            auto dst=rep.bitmapData+4*(pw*y+x);
            dst[0]=src[2];dst[1]=src[1];dst[2]=src[0];dst[3]=src[3];
        }
        if(nodes){
            NSGraphicsContext* ctx=[NSGraphicsContext graphicsContextWithBitmapImageRep:rep];
            [NSGraphicsContext saveGraphicsState];NSGraphicsContext.currentContext=ctx;
            for(NSView* view in self.subviews){
                NSBitmapImageRep* overlay=[view bitmapImageRepForCachingDisplayInRect:view.bounds];
                [view cacheDisplayInRect:view.bounds toBitmapImageRep:overlay];
                [overlay drawInRect:NSMakeRect(view.frame.origin.x*scale,(h-NSMaxY(view.frame))*scale,view.frame.size.width*scale,view.frame.size.height*scale)
                    fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1 respectFlipped:NO hints:nil];
            }
            [NSGraphicsContext restoreGraphicsState];
        }
        NSString *name=[NSString stringWithFormat:@"%@-%u-%u.png",capture,w,scene.app.state];
        if(![[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:name atomically:YES])fail(@"无法写入测试图像。");
        fprintf(stderr,"frame %lu %ux%u @%.2f state=%u gpu=%.3f ms\n",(unsigned long)presented,w,h,scale,scene.app.state,gpu);
    }
}
@end

static void openWindow(){
    NSString *folder=NSBundle.mainBundle.executablePath.stringByDeletingLastPathComponent;
    Bay *view=[[Bay alloc] initWithFrame:NSMakeRect(0,0,900,560)];
    if(!systemGlyphs(view->scene)||
       !view->scene.app.start(scenePath.fileSystemRepresentation)){fail(@"无法初始化系统字体 或无法启动场景程序。");return;}
    if(![view prepare:folder])return;
    [NSWorkspace.sharedWorkspace.notificationCenter addObserver:view selector:@selector(preferences:)
        name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification object:nil];
    auto window=[[NSWindow alloc] initWithContentRect:NSMakeRect(0,0,900,560+titleHeight)
        styleMask:NSWindowStyleMaskFullSizeContentView|NSWindowStyleMaskTitled|NSWindowStyleMaskClosable|NSWindowStyleMaskMiniaturizable|NSWindowStyleMaskResizable
        backing:NSBackingStoreBuffered defer:NO];
    window.releasedWhenClosed=NO;window.title=@"Jalium 光景";installFrame(window,view);
    window.contentMinSize=NSMakeSize(280,240+titleHeight);window.contentMaxSize=NSMakeSize(4096,4096+titleHeight);
    [windows addObject:window];window.delegate=view;[window center];[window makeKeyAndOrderFront:nil];[window makeFirstResponder:view];
    if(!capture)[NSApp activateIgnoringOtherApps:YES];
    if(capture){
        NSView* strip=window.contentView.subviews.lastObject;
        NSBitmapImageRep* pixels=[strip bitmapImageRepForCachingDisplayInRect:strip.bounds];
        [strip cacheDisplayInRect:strip.bounds toBitmapImageRep:pixels];
        [[pixels representationUsingType:NSBitmapImageFileTypePNG properties:@{}]
            writeToFile:[capture stringByAppendingString:@"-title.png"] atomically:YES];
    }
    if(capture&&windows.count>1){[view redraw];return;}
    dispatch_async(dispatch_get_main_queue(),^{
        [view redraw];
        if(!capture)return;
        if([view->nodes[@5].accessibilityLabel isEqualToString:@"搜索控件"]){
            NSTextField* field=(NSTextField*)view->nodes[@5];
            [window makeFirstResponder:field];
            NSTextView* editor=(NSTextView*)field.currentEditor;
            if(!editor||![field.accessibilityRole isEqual:NSAccessibilityTextFieldRole])exitCode=20;
            [editor selectAll:nil];
            [editor setMarkedText:@"Cal" selectedRange:NSMakeRange(3,0) replacementRange:NSMakeRange(NSNotFound,0)];
            if(!editor.hasMarkedText)exitCode=21;
            [editor insertText:@"Calendar" replacementRange:NSMakeRange(NSNotFound,0)];
            [editor doCommandBySelector:@selector(insertTab:)];
            NSButton* result=(NSButton*)view->nodes[@30];
            if(![result.title isEqualToString:@"Calendar"]||![result.accessibilityRole isEqual:NSAccessibilityButtonRole])
                exitCode=22;
            if(window.firstResponder!=view->nodes[@6])exitCode=23;
            [result accessibilityPerformPress];
            if(![view->nodes[@9].accessibilityLabel isEqualToString:@"Calendar"])exitCode=24;
            [window setContentSize:NSMakeSize(375,640+titleHeight)];[view redraw];
            if(!view->nodes[@3]||!view->nodes[@9])exitCode=25;
            fprintf(stderr,"Catalogue input, Tab, AX press, resize: %d\n",exitCode);
            [window performClose:nil];return;
        }
        if(view->nodes[@32]&&view->nodes[@22]){
            auto press=[&](int i){[(NSButton*)view->nodes[@(i)] accessibilityPerformPress];};
            if(view->scene.app.state!=66)exitCode=10;
            press(21);
            if(view->scene.app.state!=65)exitCode=11;
            press(20);
            if(view->scene.app.state!=64)exitCode=12;
            press(12);press(22);
            if(view->scene.app.state!=74)exitCode=13;
            BOOL motion=[(NSButton*)view->nodes[@32] isEnabled];
            if(motion)press(32);
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW,450*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
                if(motion){
                    if(!view->ticks||view->scene.app.state!=90)exitCode=14;
                    [(NSButton*)view->nodes[@32] accessibilityPerformPress];
                    if(view->animation||view->scene.app.state!=74)exitCode=15;
                }
                [(NSButton*)view->nodes[@33] accessibilityPerformPress];
                [window setContentSize:NSMakeSize(375,640+titleHeight)];
                [window makeFirstResponder:view->nodes[@22]];[view redraw];
                if(view->scene.app.state!=66||window.firstResponder!=view->nodes[@22])exitCode=16;
                fprintf(stderr,"Prism ticks=%lu motion=%d state=%u status=%d\n",(unsigned long)view->ticks,
                        motion,view->scene.app.state,exitCode);
                [window performClose:nil];
            });
            return;
        }
        if(view->nodes){
            NSTextField* field=(NSTextField*)view->nodes[@7];
            NSButton* button=(NSButton*)view->nodes[@11];
            if(!field||!button||![field.accessibilityLabel isEqualToString:@"题字"]){exitCode=2;[window close];return;}
            [window makeFirstResponder:field];
            NSTextView* editor=(NSTextView*)field.currentEditor;
            [editor selectAll:nil];
            [editor setMarkedText:@"hai" selectedRange:NSMakeRange(3,0) replacementRange:NSMakeRange(NSNotFound,0)];
            if(!editor.hasMarkedText)exitCode=3;
            [editor insertText:@"海风与月" replacementRange:NSMakeRange(NSNotFound,0)];
            [editor doCommandBySelector:@selector(insertTab:)];
            if(window.firstResponder!=view->nodes[@10]||![field.accessibilityRole isEqual:NSAccessibilityTextFieldRole])exitCode=5;
            [button accessibilityPerformPress];
            if(view->scene.app.state!=13||![field.stringValue isEqualToString:@"海风与月"])exitCode=4;
            openWindow();
            if(windows.count!=2){exitCode=6;[window close];return;}
            NSWindow* other=windows.lastObject;
            Bay* otherView=(Bay*)other.delegate;
            if(otherView->scene.app.state!=12||view->scene.app.state!=13)exitCode=7;
            [other performClose:nil];
            if(windows.count!=1||!window.isVisible)exitCode=8;
            [window makeKeyAndOrderFront:nil];
            [window makeFirstResponder:view->nodes[@10]];
            [window setContentSize:NSMakeSize(375,640+titleHeight)];[view redraw];
            fprintf(stderr,"controls=%lu field=%s role=%s focus=%s status=%d\n",view->nodes.count,field.stringValue.UTF8String,
                field.accessibilityRole.UTF8String,window.firstResponder.className.UTF8String,exitCode);
            [window performClose:nil];return;
        }
        auto click=[NSEvent mouseEventWithType:NSEventTypeLeftMouseDown location:NSMakePoint(630,91)
            modifierFlags:0 timestamp:0 windowNumber:window.windowNumber context:nil eventNumber:1 clickCount:1 pressure:1];
        [window sendEvent:click];
        if(!view->presented||view->scene.app.state!=1)exitCode=1;
        [window setContentSize:NSMakeSize(360,640+titleHeight)];[view redraw];
        auto key=[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:0 timestamp:0
            windowNumber:window.windowNumber context:nil characters:@" " charactersIgnoringModifiers:@" " isARepeat:NO keyCode:49];
        [window sendEvent:key];
        if(view->scene.app.state!=0)exitCode=1;
        [window performClose:nil];
    });
}
int main(int argc,char** argv){@autoreleasepool {
    if(argc==4&&!strcmp(argv[1],"--replay"))return offscreen(NSBundle.mainBundle.executablePath.stringByDeletingLastPathComponent,argv[2],argv[3]);
    // Finder starts a packaged application without a scene argument.
    NSString *bundled=[NSBundle.mainBundle.executablePath.stringByDeletingLastPathComponent stringByAppendingPathComponent:@"scene"];
    if(argc<2 && ![NSFileManager.defaultManager isExecutableFileAtPath:bundled]){fprintf(stderr,"Usage: metal SCENE [--verify OUTPUT_PREFIX]\n");return 64;}
    if(argc==4&&!strcmp(argv[2],"--verify"))capture=@(argv[3]);
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:capture?NSApplicationActivationPolicyAccessory:NSApplicationActivationPolicyRegular];
    windows=[NSMutableArray array];
    scenePath=argc<2?bundled:@(argv[1]);
    NSMenu* bar=[NSMenu new];
    NSMenu* app=[NSMenu new];
    NSMenu* edit=[NSMenu new];
    [bar addItemWithTitle:@"Jalium" action:nil keyEquivalent:@""].submenu=app;
    [bar addItemWithTitle:@"编辑" action:nil keyEquivalent:@""].submenu=edit;
    [app addItemWithTitle:@"新建窗口" action:@selector(newWindow:) keyEquivalent:@"n"];
    [app addItemWithTitle:@"关闭窗口" action:@selector(performClose:) keyEquivalent:@"w"];
    [app addItemWithTitle:@"退出" action:@selector(terminate:) keyEquivalent:@"q"];
    [edit addItemWithTitle:@"撤销" action:@selector(undo:) keyEquivalent:@"z"];
    [edit addItemWithTitle:@"剪切" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"复制" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"粘贴" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"全选" action:@selector(selectAll:) keyEquivalent:@"a"];
    NSApp.mainMenu=bar;
    openWindow();
    if(!exitCode)[NSApp run];
    [windows removeAllObjects];
    return exitCode;
}}
