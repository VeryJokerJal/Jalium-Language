#import <Cocoa/Cocoa.h>
#import <Metal/Metal.h>
#import <QuartzCore/CAMetalLayer.h>
#import <QuartzCore/CAShapeLayer.h>
#import <QuartzCore/CATransaction.h>
#include "host.hpp"
#include "code-runs.hpp"
#include "apple-regions.hpp"
#include "apple-documents.hpp"
#include "mac-controls.hpp"
#include "mac-frame.hpp"
#include "frame-clock.hpp"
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
static unsigned inputModifiers(NSEvent* event){
    NSEventModifierFlags m=event.modifierFlags;
    return (m&NSEventModifierFlagShift?1u:0u)|(m&NSEventModifierFlagControl?2u:0u)|
        (m&NSEventModifierFlagOption?4u:0u)|(m&NSEventModifierFlagCommand?8u:0u);
}
static unsigned windowKey(NSEvent* event){
    switch(event.keyCode){
        case 36:case 76:return 13;
        case 53:return 27;
        case 116:return 33;
        case 121:return 34;
        case 119:return 35;
        case 115:return 36;
        case 123:return 37;
        case 126:return 38;
        case 124:return 39;
        case 125:return 40;
        case 120:return 113;
        case 96:return 116;
        case 109:return 121;
        case 49:return 32;
        case 51:case 117:return 46;
    }
    NSString* chars=event.charactersIgnoringModifiers.uppercaseString;
    unichar c=chars.length==1?[chars characterAtIndex:0]:0;
    if(c=='+'||c=='=')return 187;
    if(c=='-')return 189;
    if(c=='0')return 48;
    return c>='A'&&c<='Z'?c:0;
}
@interface Bay : NSView<NSWindowDelegate,NSTextFieldDelegate,JalButtonDelegate,JalDocumentHost,NSMenuItemValidation> {
@public
    ui::Scene scene;
    MetalEffects effects;
    NSString* resources;
    NSTimer* animation;
    ui::FrameClock frames;
    NSUInteger ticks;
    CAMetalLayer *surface;
    id<MTLRenderPipelineState> pipeline;
    id<MTLCommandQueue> queue;
    id<MTLTexture> atlas;
    id<MTLBuffer> stream;
    BOOL keyboard,syncing;
    CGFloat wheelX,wheelY;
    NSTrackingArea* tracking;
    NSMutableDictionary<NSNumber*,NSView*>* nodes;
    NSString* input;
    JalDocuments* documents;
    unsigned documentFlags;
    NSUInteger presented;
    double gpu;
}
-(BOOL)prepare:(NSString*)folder;
-(void)redraw;
-(void)paint:(unsigned)kind point:(NSPoint)p;
-(void)paint:(unsigned)kind point:(NSPoint)p extra:(unsigned)extra;
@end

@implementation Bay
-(NSWindow*)documentParent{return self.window;}
-(int)advanceDocument:(ui::DocumentTransfer&)job{
    unsigned width=lround(self.bounds.size.width),height=lround(self.bounds.size.height);
    if(!width||!height||!self.window)return 2;
    int status=job.advance(scene.app,scene.frame,width,height,
        lround(1000*surface.drawableSize.width/width),documentFlags);
    if(status<0)fail(@"文件传输时无法更新场景。");
    return status;
}
-(void)documentEvent:(ui::U)kind target:(ui::U)node status:(ui::U)code text:(NSString*)text{
    input=text;
    [self paint:kind point:NSMakePoint(node,code)];
    input=nil;
}
-(void)activateNode:(NSControl*)sender{
    if(syncing||!sender.enabled||sender.hidden||nodes[@(sender.tag)]!=sender)return;
    for(const auto& c:scene.controls)if(c.id==sender.tag&&(c.role==14||c.role==15)){
        [documents activate:c];
        return;
    }
    [self paint:6 point:NSMakePoint(sender.tag,inputModifiers(NSApp.currentEvent))];
}
-(unsigned)focusedGrid{
    NSResponder* owner=self.window.firstResponder;
    for(const auto& c:scene.controls)if(c.role==3&&(c.flags&249)==160&&c.name==" "&&
        nodes[@(c.id)]==owner)return c.id;
    return 0;
}
-(BOOL)gridEditor:(NSInteger)tag{
    for(const auto& c:scene.controls)if(c.role==5&&c.id==tag)
        for(const auto& p:scene.controls)if(p.id==c.parent&&p.role==1&&(p.flags&56)==16)return YES;
    return NO;
}
-(BOOL)validateMenuItem:(NSMenuItem*)item{
    SEL action=item.action;
    if(action==@selector(cut:)||action==@selector(copy:)||action==@selector(paste:)||
       action==@selector(selectAll:)||action==@selector(undo:)||action==@selector(redo:))return [self focusedGrid]!=0;
    return YES;
}
-(void)cut:(id)sender{[documents clipboard:[self focusedGrid] key:'X'];}
-(void)copy:(id)sender{[documents clipboard:[self focusedGrid] key:'C'];}
-(void)paste:(id)sender{[documents clipboard:[self focusedGrid] key:'V'];}
-(void)selectAll:(id)sender{if([self focusedGrid])[self paint:10 point:NSMakePoint('A',8)];}
-(void)undo:(id)sender{if([self focusedGrid])[self paint:10 point:NSMakePoint('Z',8)];}
-(void)redo:(id)sender{if([self focusedGrid])[self paint:10 point:NSMakePoint('Y',8)];}
-(void)button:(NSButton*)sender contact:(unsigned)phase point:(NSPoint)point{
    if(syncing||!nodes)return;
    keyboard=NO;
    [self paint:1 point:[self convertPoint:point fromView:nil] extra:phase<<16];
}
-(BOOL)button:(NSButton*)sender adjust:(unsigned)key{
    if(syncing||!sender.enabled||sender.hidden||![self.window makeFirstResponder:sender])return NO;
    keyboard=YES;
    [self paint:8 point:NSMakePoint(sender.tag,0)];
    if(nodes[@(sender.tag)]!=sender)return NO;
    [self paint:10 point:NSMakePoint(key,0)];
    return YES;
}
-(void)button:(NSButton*)sender focusChanged:(BOOL)focus{
    // Wait for the responder transition to finish before reconciling views.
    dispatch_async(dispatch_get_main_queue(),^{
        if(!syncing&&nodes[@(sender.tag)]==sender&&((self.window.firstResponder==sender)==focus))
            [self paint:(focus?8:9) point:NSMakePoint(sender.tag,0)];
    });
}
-(BOOL)control:(NSControl*)field textView:(NSTextView*)editor doCommandBySelector:(SEL)action{
    if(!syncing&&!editor.hasMarkedText){
        unsigned key=action==@selector(cancelOperation:)?27:action==@selector(insertNewline:)?13:0;
        if(action==@selector(moveUp:)||action==@selector(moveDown:)){
            for(const auto& c:scene.controls)if(c.id==field.tag&&(c.flags&34)){
                key=action==@selector(moveUp:)?38:40;break;
            }
        }
        if(action==@selector(pageUp:)||action==@selector(pageDown:)){
            for(const auto& c:scene.controls)if(c.id==field.tag&&(c.flags&2)){
                key=action==@selector(pageUp:)?33:34;break;
            }
        }
        if(key){[self paint:10 point:NSMakePoint(key,inputModifiers(NSApp.currentEvent))];return YES;}
    }
    if(action==@selector(insertTab:)||action==@selector(insertBacktab:)){
        if(!syncing&&!editor.hasMarkedText&&[self gridEditor:field.tag]){
            [self paint:10 point:NSMakePoint(9,action==@selector(insertBacktab:)?1:0)];
            if(!scene.app.exitTab)return YES;
        }
        NSView* target=action==@selector(insertTab:)?field.nextKeyView:field.previousKeyView;
        return target&&[self.window makeFirstResponder:target];
    }
    return NO;
}
-(void)controlTextDidBeginEditing:(NSNotification*)n{
    if(syncing)return;
    NSTextField* field=n.object;
    [self paint:8 point:NSMakePoint(field.tag,0)];
    for(const auto& c:scene.controls)if(c.id==field.tag&&(c.flags&34)==34){
        [field.currentEditor selectAll:nil];break;
    }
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
    NSInteger tail=0;
    if(editor&&[field isKindOfClass:[NSSecureTextField class]])
        tail=1+MAX(0,(NSInteger)text.length-(NSInteger)NSMaxRange(editor.selectedRange));
    [self paint:7 point:NSMakePoint(field.tag,tail)];
    input=nil;
}
-(void)reconcile{
    if(scene.controls.empty()&&!nodes.count)return;
    syncing=YES;
    self.window.contentMinSize=NSMakeSize(280,scene.app.compact?306:480);
    [self setAccessibilityElement:NO];
    [self setAccessibilityRole:NSAccessibilityGroupRole];
    if(!nodes)nodes=[NSMutableDictionary dictionary];
    NSMutableSet* stale=[NSMutableSet setWithArray:nodes.allKeys];
    NSView* first=nil;
    NSView* last=nil;
    NSView* focus=nil;
    ui::ControlRegion region;
    for(auto& c:scene.controls){
        region.reset(c,size_t(&c-scene.controls.data()),scene.occluders);
        BOOL enabled=c.enabled()&&!region.blocked;
        NSNumber* key=@(c.id);
        [stale removeObject:key];
        NSView* item=nodes[key];
        NSString* name=string(c.name);
        NSString* type=[NSString stringWithFormat:@"jal-%u-%u",c.id,c.role];
        if(![item.identifier isEqualToString:type]||(c.role==5&&[item isKindOfClass:[NSSecureTextField class]]!=bool(c.flags&128))){
            [item removeFromSuperview];
            if(c.role==5){
                NSTextField* field=(c.flags&128)?[[NSSecureTextField alloc] initWithFrame:NSZeroRect]:[NSTextField textFieldWithString:@""];
                field.delegate=self;field.bordered=NO;field.drawsBackground=NO;
                field.focusRingType=NSFocusRingTypeExterior;
                field.cell.scrollable=YES;field.cell.wraps=NO;
                item=field;
            }else if(c.interactive()){
                JalButton* button=[[JalButton alloc] initWithFrame:NSZeroRect];
                button.target=self;button.action=@selector(activateNode:);button.sceneDelegate=self;
                button.bordered=NO;
                if(c.role==4){button.toggle=YES;[button setButtonType:NSButtonTypeSwitch];}
                item=button;
            }else if(c.role==1||c.role==13||c.role==8){
                item=[[JalGroup alloc] initWithFrame:NSZeroRect];
                [item setAccessibilityElement:YES];
                [item setAccessibilityRole:c.role==8?NSAccessibilityImageRole:NSAccessibilityGroupRole];
            }else{
                JalLabel* label=[[JalLabel alloc] initWithFrame:NSZeroRect];
                label.editable=NO;label.selectable=NO;label.bezeled=NO;label.drawsBackground=NO;
                label.lineBreakMode=NSLineBreakByTruncatingTail;
                item=label;
            }
            item.identifier=type;
            nodes[key]=item;
        }
        NSView* parent=nodes[@(c.parent)]?:self;
        if(item.superview!=parent)[parent addSubview:item];
        NSRect rect=[parent convertRect:NSMakeRect(c.x,c.y,c.w,c.h) fromView:self];
        item.hidden=(c.flags&64)!=0;
        if(c.role==5){
            auto content=ui::ControlRegion::content(c);
            rect=[parent convertRect:NSMakeRect(content.left,content.top,content.right-content.left,
                                                content.bottom-content.top) fromView:self];
        }
        if(c.cropped())rect.size=NSMakeSize(c.labelWidth(),c.labelHeight());
        [item setAccessibilityLabel:string(c.accessibleName())];
        if(c.role==8)[item setAccessibilityValue:string(c.value)];
        if(c.role==1&&!c.parent&&![self.window.title isEqualToString:name]){
            self.window.title=name;self.superview.subviews.lastObject.needsDisplay=YES;
        }
        if([item isKindOfClass:NSControl.class]){
            [item setAccessibilityElement:!region.blocked];
            auto range=c.range();
            [item setAccessibilityRole:range?(range.scrollbar?NSAccessibilityScrollBarRole:NSAccessibilitySliderRole):
                c.role==5?NSAccessibilityTextFieldRole:c.role==4?NSAccessibilityCheckBoxRole:
                c.choiceMark()?(c.value=="JAL:radio"?NSAccessibilityRadioButtonRole:NSAccessibilityCheckBoxRole):
                c.interactive()?NSAccessibilityButtonRole:NSAccessibilityStaticTextRole];
            if(c.choiceMark())[item setAccessibilityValue:@(c.value=="JAL:mixed"?2:c.selected()?1:0)];
            NSControl* control=(NSControl*)item;
            control.tag=c.id;
            control.enabled=enabled;
            auto weight=(c.flags&16)?NSFontWeightSemibold:NSFontWeightRegular;
            control.font=((c.role==2&&(c.flags&128))||(c.role==5&&c.field.monospace()))?[NSFont monospacedSystemFontOfSize:c.size weight:weight]:[NSFont systemFontOfSize:c.size weight:weight];
            if(c.role==2&&(c.flags&32))
                control.font=[NSFontManager.sharedFontManager convertFont:control.font toHaveTrait:NSItalicFontMask];
            control.alignment=c.flags&8?NSTextAlignmentCenter:NSTextAlignmentNatural;
            if([item isKindOfClass:NSTextField.class]){
                NSTextField* field=(NSTextField*)item;
                if(c.role==5){
                    field.editable=enabled&&!c.field.readOnly()&&(c.flags&18)!=18;
                    field.selectable=enabled;
                    field.focusRingType=c.field.custom()?NSFocusRingTypeNone:NSFocusRingTypeExterior;
                    if(!c.field.hint.empty()){
                        NSAttributedString* hint=[[NSAttributedString alloc] initWithString:string(c.field.hint)
                            attributes:@{NSForegroundColorAttributeName:ink(c.field.hintInk),NSFontAttributeName:field.font}];
                        if(![field.placeholderAttributedString isEqualToAttributedString:hint])field.placeholderAttributedString=hint;
                    }else if(field.placeholderAttributedString)field.placeholderAttributedString=nil;
                }
                const bool cell=c.role==2&&c.value.size()==12&&!c.value.compare(0,8,"JAL:cell");
                field.textColor=cell&&c.value[8]>='I'?NSColor.clearColor:ink(c.ink);
                if(cell){
                    const auto align=(c.value[9]-'A')&3;
                    if(align==2)field.alignment=NSTextAlignmentRight;
                    field.lineBreakMode=((c.value[8]-'A')&4)?NSLineBreakByWordWrapping:NSLineBreakByTruncatingTail;
                }else if(c.role==2)field.lineBreakMode=NSLineBreakByTruncatingTail;
                NSString* value=c.role==5?string(c.value):name;
                NSTextView* editor=(NSTextView*)field.currentEditor;
                if(editor&&c.role==5){
                    editor.insertionPointColor=c.field.custom()?ink(c.field.caret):NSColor.textColor;
                    NSColor* selected=c.field.custom()?ink(c.field.selection):NSColor.selectedTextBackgroundColor;
                    NSColor* selectedText=c.field.custom()?field.textColor:NSColor.selectedTextColor;
                    if(![editor.selectedTextAttributes[NSBackgroundColorAttributeName] isEqual:selected]||
                        ![editor.selectedTextAttributes[NSForegroundColorAttributeName] isEqual:selectedText]){
                        NSMutableDictionary* style=[editor.selectedTextAttributes mutableCopy];
                        style[NSBackgroundColorAttributeName]=selected;
                        style[NSForegroundColorAttributeName]=selectedText;
                        editor.selectedTextAttributes=style;
                    }
                }
                if(!editor.hasMarkedText&&![(editor?editor.string:field.stringValue) isEqualToString:value]){
                    field.stringValue=value;
                    if(editor)editor.string=value;
                }
                if(c.role==2){
                    const auto runs=ui::codeRuns(c);
                    if(!runs.empty()){
                        NSMutableAttributedString* line=[[NSMutableAttributedString alloc]
                            initWithString:value attributes:@{NSFontAttributeName:field.font,
                            NSForegroundColorAttributeName:ink(c.ink)}];
                        for(const auto& run:runs)
                            [line addAttribute:NSForegroundColorAttributeName value:ink(0xff000000|run.rgb)
                                range:NSMakeRange(run.offset,run.length)];
                        field.attributedStringValue=line;
                    }else field.stringValue=value;
                }
                CGFloat height=cell&&((c.value[8]-'A')&4)?rect.size.height:field.font.boundingRectForFont.size.height+4;
                if(c.captionScale){
                    rect.origin.x+=c.captionX()+rect.size.width*(1-c.captionWidth())*.5;
                    rect.origin.y+=c.captionY();
                    rect.size.width*=c.captionWidth();
                    field.font=[NSFontManager.sharedFontManager convertFont:field.font toSize:c.size*c.captionHeight()];
                }
                rect.origin.y+=MAX(0,(rect.size.height-height)/2);
                rect.size.height=MIN(rect.size.height,height);
            }else{
                NSButton* button=(NSButton*)item;
                ((JalButton*)button).choiceMark=c.choiceMark()&&!(c.flags&32);
                NSAffineTransformStruct matrix={c.captionWidth(),0,0,c.captionHeight(),
                    c.captionX()+rect.size.width*(1-c.captionWidth())*.5,
                    -c.captionY()+rect.size.height*(1-c.captionHeight())*.5};
                ((JalButton*)button).caption=matrix;
                button.needsDisplay=YES;
                ((JalButton*)button).forwardKey=range?(c.value[range.last+1]=='Y'?40:39):0;
                if(range){
                    [button setAccessibilityLabel:string(c.value.substr(0,range.first))];
                    [button setAccessibilityMinValue:@(string(c.value.substr(range.first+1,range.second-range.first-1)).doubleValue)];
                    [button setAccessibilityMaxValue:@(string(c.value.substr(range.second+1,range.third-range.second-1)).doubleValue)];
                    [button setAccessibilityValue:@(string(c.value.substr(range.third+1,range.last-range.third-1)).doubleValue)];
                }
                ((JalButton*)button).dragHandle=c.role==3&&(c.flags&40)==32&&c.name==" ";
                ((JalButton*)button).textInset=c.role==11&&(c.flags&128)?22:!(c.flags&32)?0:c.choiceMark()?32:c.role==10?12:c.role==3?((c.flags&8)?26:42):0;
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
        if([item isKindOfClass:JalButton.class]||[item isKindOfClass:JalLabel.class]){
            CGFloat sx=self.bounds.size.width/scene.width,sy=self.bounds.size.height/scene.height;
            CGPoint point=[item convertPoint:NSMakePoint(c.wave.x*sx,c.wave.y*sy) fromView:self];
            JalCaptionInk brush{c.wave,point,sx,sy};
            if([item isKindOfClass:JalButton.class])((JalButton*)item).brush=brush;
            else{
                JalLabel* label=(JalLabel*)item;
                if(c.wave||label.brush.wave)label.needsDisplay=YES;
                label.brush=brush;
            }
        }
        if(c.role!=1&&c.role!=13&&(region.masked||item.layer.mask)){
            item.wantsLayer=YES;
            jalApplyRegion(item.layer,region,[&](const ui::ControlRegion::Box& box){
                NSRect part=NSMakeRect(box.left,box.top,box.right-box.left,box.bottom-box.top);
                return NSRectToCGRect([item convertRect:part fromView:self]);
            });
        }
        if(c.interactive()&&enabled&&!item.hidden){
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
    resources=folder;
    documents=[[JalDocuments alloc]initWithHost:self];
    scene.bgra=true;scene.drawSwitches=true;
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
    [documents close];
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
-(void)rightMouseUp:(NSEvent*)event{
    if(nodes&&!syncing){
        keyboard=NO;
        [self paint:12 point:[self convertPoint:event.locationInWindow fromView:nil]
            extra:0x100000u|(inputModifiers(event)<<16)];
    }
}
-(void)mouseDragged:(NSEvent*)event{if(nodes)[self paint:16 point:[self convertPoint:event.locationInWindow fromView:nil]];}
-(void)mouseUp:(NSEvent*)event{if(nodes)[self paint:12 point:[self convertPoint:event.locationInWindow fromView:nil]];}
-(void)updateTrackingAreas{
    [super updateTrackingAreas];
    if(tracking)[self removeTrackingArea:tracking];
    tracking=[[NSTrackingArea alloc] initWithRect:NSZeroRect
        options:NSTrackingMouseEnteredAndExited|NSTrackingMouseMoved|NSTrackingActiveInKeyWindow|
                NSTrackingInVisibleRect|NSTrackingEnabledDuringMouseDrag owner:self userInfo:nil];
    [self addTrackingArea:tracking];
}
-(void)mouseMoved:(NSEvent*)event{
    if(nodes&&!syncing){
        keyboard=NO;
        [self paint:1 point:[self convertPoint:event.locationInWindow fromView:nil] extra:1u<<16];
    }
}
-(void)mouseEntered:(NSEvent*)event{[self mouseMoved:event];}
-(void)mouseExited:(NSEvent*)event{
    if(nodes&&!syncing)[self paint:1 point:NSZeroPoint extra:4u<<16];
}
-(NSView*)hitTest:(NSPoint)p{
    NSView* hit=[super hitTest:p];
    for(NSView* item=hit;item&&item!=self;item=item.superview)
        if(!jalVisibleAt(item.layer,NSPointToCGPoint([item convertPoint:p fromView:self.superview])))return self;
    return hit;
}
-(void)scrollWheel:(NSEvent*)event{
    if(!nodes)return;
    CGFloat factor=event.hasPreciseScrollingDeltas?1:40;
    wheelX-=factor*event.scrollingDeltaX;
    wheelY-=factor*event.scrollingDeltaY;
    int x=int(wheelX),y=int(wheelY);
    wheelX-=x;wheelY-=y;
    const unsigned flags=((inputModifiers(event)&7)<<13)|(event.hasPreciseScrollingDeltas?64u:0u);
    if(x||y)[self paint:14 point:NSMakePoint(x,y) extra:flags];
}
-(void)windowDidResignKey:(NSNotification*)n{wheelX=wheelY=0;if(nodes&&!syncing)[self paint:13 point:NSZeroPoint];}
-(void)windowDidResize:(NSNotification*)notification{[self paint:nodes?15:1 point:NSZeroPoint];}
-(void)windowDidMiniaturize:(NSNotification*)n{[documents pause:YES];[animation invalidate];animation=nil;}
-(void)preferences:(NSNotification*)n{[self redraw];}
-(void)viewDidChangeEffectiveAppearance{[super viewDidChangeEffectiveAppearance];if(surface&&self.window)[self redraw];}
-(void)armFrame:(BOOL)restart{
    auto now=llround(CACurrentMediaTime()*1e6);
    NSInteger rate=self.window.screen.maximumFramesPerSecond;
    unsigned hz=rate>0?unsigned(rate):60;
    if(restart||frames.hz!=hz)frames.start(now,hz);
    animation=[NSTimer timerWithTimeInterval:frames.wait(now)*1e-6 target:self selector:@selector(tick:) userInfo:nil repeats:NO];
    [NSRunLoop.mainRunLoop addTimer:animation forMode:NSRunLoopCommonModes];
}
-(void)windowDidChangeScreen:(NSNotification*)notification{
    [animation invalidate];animation=nil;
    [self redraw];
}
-(void)tick:(NSTimer*)timer{
    animation=nil;
    unsigned delta=frames.advance(llround(CACurrentMediaTime()*1e6));
    if(!delta){[self armFrame:NO];return;}
    ++ticks;
    [self paint:17 point:NSMakePoint(delta,0)];
}
-(void)windowDidDeminiaturize:(NSNotification*)notification{[self redraw];[documents pause:NO];}
-(void)windowDidChangeBackingProperties:(NSNotification*)notification{[self redraw];}
-(void)windowDidChangeOcclusionState:(NSNotification*)notification{
    if(self.window.occlusionState&NSWindowOcclusionStateVisible)[self redraw];
    else {[animation invalidate];animation=nil;}
}
-(void)redraw{[self paint:1 point:NSZeroPoint];}
-(void)mouseDown:(NSEvent*)event{
    [self.window makeFirstResponder:self];keyboard=NO;
    unsigned count=event.clickCount>0?unsigned((event.clickCount-1)%3):0;
    [self paint:nodes?11:2 point:[self convertPoint:event.locationInWindow fromView:nil]
        extra:nodes?((inputModifiers(event)<<16)|(count<<21)):0];
}
-(void)keyDown:(NSEvent*)event{
    if(nodes){
        keyboard=YES;
        auto grid=[self focusedGrid];
        unsigned key=windowKey(event),mods=inputModifiers(event);
        if(grid&&(mods&14)==2&&(key=='C'||key=='X'||key=='V')){
            [documents clipboard:grid key:key];return;
        }
        if(event.keyCode==48){
            if(grid&&!(mods&14)){
                [self paint:10 point:NSMakePoint(9,mods)];
                if(!scene.app.exitTab)return;
            }
            if(inputModifiers(event)&1)[self.window selectPreviousKeyView:nil];
            else [self.window selectNextKeyView:nil];
            return;
        }
        if(grid&&!(mods&14)&&key!=32&&key!=46&&key!=116&&key!=121&&key!=113){
            NSString* text=event.characters;
            unichar first=text.length?[text characterAtIndex:0]:0;
            if(first>32&&first!=127&&(first<0xf700||first>0xf8ff)&&[text lengthOfBytesUsingEncoding:NSUTF8StringEncoding]<=4096){
                input=text;
                [self paint:7 point:NSMakePoint(grid,0)];
                input=nil;
                return;
            }
        }
        if(key)[self paint:10 point:NSMakePoint(key,mods)];
        return;
    }
    if(event.isARepeat)return;
    if(event.keyCode==53){[self.window performClose:nil];return;}
    if(event.keyCode==48||event.keyCode==36||event.keyCode==49){
        keyboard=YES;[self paint:event.keyCode==48?1:3 point:NSZeroPoint];return;
    }
    [super keyDown:event];
}
-(void)paint:(unsigned)kind point:(NSPoint)p {
    unsigned extra=(kind==11||kind==12||kind==16)?inputModifiers(NSApp.currentEvent)<<16:0;
    [self paint:kind point:p extra:extra];
}
-(void)paint:(unsigned)kind point:(NSPoint)p extra:(unsigned)extra {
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
    unsigned flags=keyboard|extra|32|(kind==14?0:8192|32768)|(workspace.accessibilityDisplayShouldReduceMotion?8:0)|(dark?16:0)|(workspace.accessibilityDisplayShouldReduceTransparency?2:0)|
        (workspace.accessibilityDisplayShouldIncreaseContrast?4:0);
    documentFlags=(flags&63)|8192|32768;
    if(kind==14){
        NSPoint cursor=[self convertPoint:self.window.mouseLocationOutsideOfEventStream fromView:nil];
        if(cursor.x>=0&&cursor.x<w)flags|=(unsigned(cursor.x)+1)<<16;
    }
    if(kind==11||kind==12||kind==16||(kind==1&&extra)){
        p.x=MAX(0,MIN(w,p.x));p.y=MAX(0,MIN(h,p.y));
    }
    NSString* payload=input;
    input=nil;
    if(!scene.update(kind,w,h,unsigned(int(p.x)),unsigned(int(p.y)),flags,pw,ph,payload?payload.UTF8String:"")){
        fail(@"无效帧或应用退出，请检查场景程序、尺寸和图集。");return;
    }
    if(!scene.animated()||((flags&8)&&!scene.app.inputClock)){[animation invalidate];animation=nil;}
    else if(!animation&&(capture||(self.window.occlusionState&NSWindowOcclusionStateVisible))){
        [self armFrame:kind!=17];
    }
    [self reconcile];
    if(!nodes)[self setAccessibilityValue:scene.app.state?@"晨光":@"暮色"];
    auto drawable=[surface nextDrawable];
    if(!drawable){
        scene.invalidate();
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
    [windows addObject:window];window.acceptsMouseMovedEvents=YES;window.delegate=view;[window center];[window makeKeyAndOrderFront:nil];[window makeFirstResponder:view];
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
    if(argc<2){fprintf(stderr,"Usage: metal SCENE [--verify OUTPUT_PREFIX]\n");return 64;}
    if(argc==4&&!strcmp(argv[2],"--verify"))capture=@(argv[3]);
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:capture?NSApplicationActivationPolicyAccessory:NSApplicationActivationPolicyRegular];
    windows=[NSMutableArray array];
    scenePath=@(argv[1]);
    NSMenu* bar=[NSMenu new];
    NSMenu* app=[NSMenu new];
    NSMenu* edit=[NSMenu new];
    [bar addItemWithTitle:@"Jalium" action:nil keyEquivalent:@""].submenu=app;
    [bar addItemWithTitle:@"编辑" action:nil keyEquivalent:@""].submenu=edit;
    [app addItemWithTitle:@"新建窗口" action:@selector(newWindow:) keyEquivalent:@"n"];
    [app addItemWithTitle:@"关闭窗口" action:@selector(performClose:) keyEquivalent:@"w"];
    [app addItemWithTitle:@"退出" action:@selector(terminate:) keyEquivalent:@"q"];
    [edit addItemWithTitle:@"撤销" action:@selector(undo:) keyEquivalent:@"z"];
    [edit addItemWithTitle:@"重做" action:@selector(redo:) keyEquivalent:@"Z"];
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
