#import <UIKit/UIKit.h>
#import <Metal/Metal.h>
#import <QuartzCore/CAMetalLayer.h>
#import <QuartzCore/CAShapeLayer.h>
#import <QuartzCore/CATransaction.h>
#import <sys/resource.h>
#include "../native/metal-effects.hpp"
#include "../native/control-keys.hpp"
#include "../native/code-runs.hpp"
#include "../native/apple-regions.hpp"
#include "../native/apple-ink.hpp"
#include "../native/apple-documents.hpp"
#include "../native/frame-clock.hpp"

using ui::U;
static NSString* str(const std::string& s){
    return [[NSString alloc] initWithBytes:s.data() length:s.size() encoding:NSUTF8StringEncoding];
}
static UIColor* color(U c){
    return [UIColor colorWithRed:((c>>16)&255)/255. green:((c>>8)&255)/255. blue:(c&255)/255. alpha:(c>>24)/255.];
}
@protocol JalHardwareKeys <NSObject>
-(BOOL)route:(UIKey*)key field:(UITextField*)field;
@end
static NSSet<UIPress*>* systemPresses(NSSet<UIPress*>* presses,id<JalHardwareKeys> owner,UITextField* field){
    NSMutableSet<UIPress*>* remaining=nil;
    for(UIPress* press in presses){
        if(press.key&&[owner route:press.key field:field]){
            if(!remaining)remaining=[presses mutableCopy];
            [remaining removeObject:press];
        }
    }
    return remaining?:presses;
}

@interface JalEntry : UITextField
@property(nonatomic,weak) id<JalHardwareKeys> hardware;
@property UIEdgeInsets insets;
@property CGFloat caretWidth;
@property BOOL locked;
@end
@implementation JalEntry
-(void)pressesBegan:(NSSet<UIPress*>*)presses withEvent:(UIPressesEvent*)event{
    NSSet<UIPress*>* pass=systemPresses(presses,self.hardware,self);
    if(pass.count)[super pressesBegan:pass withEvent:event];
}
-(BOOL)pointInside:(CGPoint)p withEvent:(UIEvent*)event{
    return jalVisibleAt(self.layer,p)&&[super pointInside:p withEvent:event];
}
-(CGRect)textRectForBounds:(CGRect)b{return UIEdgeInsetsInsetRect(b,self.insets);}
-(CGRect)editingRectForBounds:(CGRect)b{return UIEdgeInsetsInsetRect(b,self.insets);}
-(CGRect)placeholderRectForBounds:(CGRect)b{return UIEdgeInsetsInsetRect(b,self.insets);}
-(CGRect)caretRectForPosition:(UITextPosition*)position{
    CGRect r=[super caretRectForPosition:position];
    if(self.caretWidth>0&&!CGRectIsEmpty(r))r.size.width=self.caretWidth;
    return r;
}
-(BOOL)canPerformAction:(SEL)action withSender:(id)sender{
    if(self.locked&&(action==@selector(paste:)||action==@selector(cut:)||action==@selector(delete:)))return NO;
    return [super canPerformAction:action withSender:sender];
}
@end

@protocol JalContactObserver <NSObject>
-(void)observeTouch:(UITouch*)touch phase:(U)phase;
-(void)adjust:(UIButton*)sender direction:(U)key;
@end
@interface JalAction : UIButton
@property(nonatomic,weak) id<JalContactObserver> observer;
@property U forwardKey;
@property BOOL drawn;
@end
@implementation JalAction
-(BOOL)pointInside:(CGPoint)p withEvent:(UIEvent*)event{
    return jalVisibleAt(self.layer,p)&&[super pointInside:p withEvent:event];
}
-(BOOL)beginTrackingWithTouch:(UITouch*)touch withEvent:(UIEvent*)event{
    BOOL accepted=[super beginTrackingWithTouch:touch withEvent:event];
    if(accepted)[self.observer observeTouch:touch phase:2];
    return accepted;
}
-(BOOL)continueTrackingWithTouch:(UITouch*)touch withEvent:(UIEvent*)event{
    BOOL more=[super continueTrackingWithTouch:touch withEvent:event];
    [self.observer observeTouch:touch phase:more?1:5];
    return more;
}
-(void)endTrackingWithTouch:(UITouch*)touch withEvent:(UIEvent*)event{
    [self.observer observeTouch:touch phase:touch?3:5];
    [super endTrackingWithTouch:touch withEvent:event];
}
-(void)cancelTrackingWithEvent:(UIEvent*)event{
    [self.observer observeTouch:nil phase:5];
    [super cancelTrackingWithEvent:event];
}
-(void)accessibilityIncrement{
    if(self.enabled&&self.forwardKey)[self.observer adjust:self direction:self.forwardKey];
}
-(void)accessibilityDecrement{
    if(self.enabled&&self.forwardKey)[self.observer adjust:self direction:self.forwardKey-2];
}
@end
@interface JalToggle : JalAction
@property CGFloat unit;
@end
@implementation JalToggle
-(CGRect)titleRectForContentRect:(CGRect)rect{
    rect.size.width=MAX(0,rect.size.width-52*self.unit);
    return rect;
}
@end
@interface Surface : UIView
@end
@implementation Surface
+(Class)layerClass{return CAMetalLayer.class;}
@end
@interface Controller : UIViewController<UITextFieldDelegate,JalContactObserver,JalDocumentHost,JalHardwareKeys>{
    ui::Scene scene;
    MetalEffects effects;
    NSString* folder;
    id<MTLCommandQueue> queue;
    Surface* surface;
    CAMetalLayer* gpu;
    NSMutableDictionary<NSNumber*,UIView*>* controls;
    U width,height,pw,ph,documentFlags,requestedFocus,handleFocus;
    CADisplayLink* clockLink;
    ui::FrameClock::Time last;
    __weak UITouch* contact;
    BOOL active,started,failed,drawing,needsSurface,trace;
    JalDocuments* documents;
}
@end
@implementation Controller
-(void)dealloc{[documents close];}
-(void)viewDidLoad{
    scene.forceCompute=true;scene.bgra=true;scene.drawSwitches=true;
    [super viewDidLoad];
    self.view.backgroundColor=color(0xff0d1727);
    controls=[NSMutableDictionary dictionary];
    documents=[[JalDocuments alloc] initWithHost:self];
    trace=getenv("JALIUM_UI_TRACE")!=nullptr;
    surface=[[Surface alloc]init];
    surface.multipleTouchEnabled=YES;
    [self.view addSubview:surface];
    gpu=(CAMetalLayer*)surface.layer;
    gpu.device=MTLCreateSystemDefaultDevice();
    gpu.pixelFormat=MTLPixelFormatBGRA8Unorm;
    gpu.framebufferOnly=NO;
    queue=[gpu.device newCommandQueue];
    folder=NSBundle.mainBundle.resourcePath;
    if(!queue||!systemGlyphs(scene)){
        [self error];return;
    }
    NSNotificationCenter* nc=NSNotificationCenter.defaultCenter;
    for(NSString* event in @[UIAccessibilityReduceMotionStatusDidChangeNotification,
        UIAccessibilityReduceTransparencyStatusDidChangeNotification,UIAccessibilityDarkerSystemColorsStatusDidChangeNotification])
        [nc addObserver:self selector:@selector(preferences:) name:event object:nil];
    [nc addObserver:self selector:@selector(keyboard:) name:UIKeyboardWillChangeFrameNotification object:nil];
}
-(void)error{
    failed=YES;[self stop];
    UILabel* fail=[[UILabel alloc]initWithFrame:CGRectInset(self.view.bounds,20,20)];
    fail.numberOfLines=0;fail.textColor=UIColor.whiteColor;
    fail.text=@"无法绘制。请检查 Metal 设备与场景资源。";
    [self.view addSubview:fail];
}
-(void)keyboard:(NSNotification*)note{
    CGFloat offset=0;
    CGRect rect=[self.view convertRect:[note.userInfo[UIKeyboardFrameEndUserInfoKey] CGRectValue] fromView:nil];
    for(UIView* v in controls.allValues)if(v.isFirstResponder)
        offset=MAX(0,CGRectGetMaxY(v.frame)+self.view.safeAreaInsets.top+12-CGRectGetMinY(rect));
    surface.transform=CGAffineTransformMakeTranslation(0,-offset);
}
-(void)preferences:(NSNotification*)note{[self send:1 x:0 y:0 text:nil];}
-(void)traitCollectionDidChange:(UITraitCollection*)previous{
    [super traitCollectionDidChange:previous];
    if(self.isViewLoaded)[self preferences:nil];
}
-(void)viewDidLayoutSubviews{
    [super viewDidLayoutSubviews];
    CGRect rect=UIEdgeInsetsInsetRect(self.view.bounds,self.view.safeAreaInsets);
    if(rect.size.width<1||rect.size.height<1)return;
    surface.bounds=(CGRect){CGPointZero,rect.size};
    surface.center=CGPointMake(CGRectGetMidX(rect),CGRectGetMidY(rect));
    CGFloat scale=self.view.window.screen.scale?:2;
    U nextW=lround(rect.size.width*scale),nextH=lround(rect.size.height*scale);
    if(nextW==pw&&nextH==ph)return;
    [self cancel];
    pw=nextW;ph=nextH;
    width=MAX(280,lround(rect.size.width));height=MAX(width>=520||scene.app.compact?306:480,lround(rect.size.height));
    gpu.contentsScale=scale;
    gpu.drawableSize=CGSizeMake(pw,ph);
    [self send:started?15:1 x:0 y:0 text:nil];
}
-(void)stop{[clockLink invalidate];clockLink=nil;last=0;}
-(void)activate:(BOOL)enabled{
    if(active==enabled||failed)return;
    if(!enabled){
        [self cancel];[self send:18 x:0 y:0 text:nil];
        [documents pause:YES];active=NO;[self stop];
        if(trace)NSLog(@"Jalium suspended");
    }else{
        active=YES;scene.invalidate();
        [self send:started?19:1 x:0 y:0 text:nil];
        [documents pause:NO];
    }
}
-(void)tick:(CADisplayLink*)sender{
    auto now=llround(sender.targetTimestamp*1e6);
    if(!last)last=llround(sender.timestamp*1e6);
    U ms=ui::FrameClock::consume(last,now);
    if(!ms&&!needsSurface)return;
    [self send:needsSurface?1:17 x:ms y:0 text:nil];
}
-(void)send:(U)kind x:(U)x y:(U)y text:(NSString*)text{
    [self send:kind x:x y:y text:text flags:0];
}
-(void)send:(U)kind x:(U)x y:(U)y text:(NSString*)text flags:(U)extra{
    if(!active||drawing||!pw||failed)return;
    drawing=YES;
    CFTimeInterval start=CACurrentMediaTime();
    U flags=8192|32768|extra|(UIAccessibilityIsReduceTransparencyEnabled()?2:0)|(UIAccessibilityDarkerSystemColorsEnabled()?4:0)|
        (UIAccessibilityIsReduceMotionEnabled()?8:0)|(self.traitCollection.userInterfaceStyle==UIUserInterfaceStyleDark?16:0)|
        ((kind>=11&&kind<=13)||kind==16?64:0);
    documentFlags=(flags&31)|8192|32768;
    if(!scene.update(kind,width,height,x,y,flags,pw,ph,text?text.UTF8String:"")){[self error];return;}
    if(kind==1&&scene.app.compact){
        U actual=MAX(306,lround(surface.bounds.size.height));
        if(actual<height){
            height=actual;
            if(!scene.update(15,width,height,0,0,documentFlags,pw,ph)){[self error];return;}
        }
    }
    started=YES;
    if(kind!=18){
        id<CAMetalDrawable> drawable=[gpu nextDrawable];
        needsSurface=drawable==nil;
        if(drawable){
            auto cmd=[queue commandBuffer];
            if(!cmd||![self draw:cmd target:drawable.texture]){[self error];return;}
            [cmd presentDrawable:drawable];[cmd commit];[cmd waitUntilCompleted];
            if(cmd.error){NSLog(@"Metal %@",cmd.error);[self error];return;}
            [self updateControls];
            if(trace){
                struct rusage usage{};getrusage(RUSAGE_SELF,&usage);
                NSLog(@"Jalium frame %u %ux%u us=%.0f peak=%ld",kind,pw,ph,(CACurrentMediaTime()-start)*1e6,usage.ru_maxrss);
            }
        }else scene.invalidate();
        if(needsSurface||(scene.animated()&&(!(flags&8)||scene.app.inputClock))){
            if(!clockLink){
                clockLink=[CADisplayLink displayLinkWithTarget:self selector:@selector(tick:)];
                [clockLink addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
            }
        }else [self stop];
    }
    drawing=NO;
}
-(BOOL)draw:(id<MTLCommandBuffer>)cmd target:(id<MTLTexture>)texture{
    if(texture.width!=pw||texture.height!=ph)return NO;
    return effects.draw(scene,cmd,folder,texture);
}
-(BOOL)canBecomeFirstResponder{return active&&handleFocus!=0;}
-(JalAction*)drawn:(U)node{
    UIView* view=controls[@(node)];
    if(![view isKindOfClass:JalAction.class]||view.hidden)return nil;
    JalAction* action=(JalAction*)view;
    return action.drawn&&action.enabled?action:nil;
}
-(void)focusHandle:(U)node{
    if(node==handleFocus)return;
    U old=handleFocus;handleFocus=0;
    if(old)[self send:9 x:old y:0 text:nil];
    if(!node||![self drawn:node]){
        if(self.isFirstResponder)[self resignFirstResponder];
        return;
    }
    [self.view endEditing:YES];
    if(![self drawn:node])return;
    handleFocus=node;
    if(!self.isFirstResponder&&![self becomeFirstResponder]){handleFocus=0;return;}
    [self send:8 x:node y:0 text:nil];
}
-(void)pressesBegan:(NSSet<UIPress*>*)presses withEvent:(UIPressesEvent*)event{
    NSSet<UIPress*>* pass=handleFocus?systemPresses(presses,self,nil):presses;
    if(pass.count)[super pressesBegan:pass withEvent:event];
}
-(BOOL)route:(UIKey*)key field:(UITextField*)field{
    if(!active||drawing||failed||field.markedTextRange)return NO;
    U target=field?field.accessibilityIdentifier.intValue:handleFocus;
    if(!target||(field?(controls[@(target)]!=field||!field.isFirstResponder):![self drawn:target]))return NO;
    const ui::Control* owner=nullptr;
    for(const auto& c:scene.controls)if(c.id==target){owner=&c;break;}
    if(!owner)return NO;
    bool cell=false;
    if(field)for(const auto& c:scene.controls){
        if(c.id==owner->parent&&c.role==1&&(c.flags&56)==16){cell=true;break;}
    }
    auto modifiers=key.modifierFlags;
    U mods=((modifiers&UIKeyModifierShift)?1:0)|
        ((modifiers&(UIKeyModifierControl|UIKeyModifierCommand))?2:0)|((modifiers&UIKeyModifierAlternate)?4:0);
    NSString* chars=key.charactersIgnoringModifiers;
    U code=ui::hidKey(U(key.keyCode),chars.length==1?[chars characterAtIndex:0]:0);
    switch(ui::keyRoute(owner,cell,code,mods)){
        case ui::KeyRoute::command:
            [self send:10 x:code y:mods text:nil];return YES;
        case ui::KeyRoute::tab:
            [self send:10 x:9 y:mods text:nil];return !scene.app.exitTab;
        case ui::KeyRoute::clipboard:
            [documents clipboard:target key:code];return YES;
        case ui::KeyRoute::activate:
            [self send:6 x:target y:mods text:nil];return YES;
        case ui::KeyRoute::text:{
            NSString* text=key.characters;
            unichar first=text.length?[text characterAtIndex:0]:0;
            if(first<=32||first==127||(first>=0xf700&&first<=0xf8ff)||
               [text lengthOfBytesUsingEncoding:NSUTF8StringEncoding]>4096||[text containsString:@"\0"])return NO;
            [self send:7 x:target y:0 text:text];return YES;
        }
        case ui::KeyRoute::system:return NO;
    }
    return NO;
}
-(void)updateControls{
    NSMutableSet* stale=[NSMutableSet setWithArray:controls.allKeys];
    CGFloat sx=surface.bounds.size.width/width,sy=surface.bounds.size.height/height;
    ui::ControlRegion region;
    JalEntry* focus=nil;
    U requestedHandle=0;
    for(const auto& c:scene.controls){
        if(c.role==1||c.role==13)continue;
        region.reset(c,size_t(&c-scene.controls.data()),scene.occluders);
        BOOL enabled=c.enabled()&&!region.blocked;
        NSNumber* key=@(c.id);
        [stale removeObject:key];
        UIView* v=controls[key];
        NSString* name=str(c.name),*value=str(c.value);
        if(v&&v.tag!=c.role){[v removeFromSuperview];v=nil;}
        if(!v){
            if(c.role==5){
                JalEntry* field=[JalEntry new];field.delegate=self;field.hardware=self;
                [field addTarget:self action:@selector(edited:) forControlEvents:UIControlEventEditingChanged];v=field;
            }else if(c.interactive()||c.role>=14){
                JalAction* button=c.role==4?[JalToggle new]:[JalAction new];
                button.observer=self;
                [button addTarget:self action:@selector(tap:) forControlEvents:UIControlEventTouchUpInside];v=button;
            }else v=[UILabel new];
            v.tag=c.role;v.accessibilityIdentifier=key.stringValue;v.isAccessibilityElement=YES;
            controls[key]=v;[surface addSubview:v];
        }
        v.hidden=c.flags&64?YES:NO;
        if(c.role==2)v.transform=CGAffineTransformIdentity;
        v.frame=CGRectMake(c.x*sx,c.y*sy,c.w*sx,c.h*sy);
        UIFont* font=[UIFont systemFontOfSize:c.size*sx weight:c.flags&16?UIFontWeightBold:UIFontWeightRegular];
        if((c.role==2&&(c.flags&128))||(c.role==5&&c.field.monospace()))
            font=[UIFont monospacedSystemFontOfSize:c.size*sx weight:c.flags&16?UIFontWeightBold:UIFontWeightRegular];
        if(c.role==2&&(c.flags&32)){
            auto traits=font.fontDescriptor.symbolicTraits|UIFontDescriptorTraitItalic;
            UIFontDescriptor* desc=[font.fontDescriptor fontDescriptorWithSymbolicTraits:traits];
            if(desc)font=[UIFont fontWithDescriptor:desc size:font.pointSize];
        }
        v.accessibilityLabel=str(c.accessibleName());
        if([v isKindOfClass:UIButton.class]){
            JalAction* b=(JalAction*)v;
            b.enabled=enabled;b.selected=c.selected();b.alpha=c.enabled()?1:.56;
            b.drawn=ui::drawnHandle(c);
            b.userInteractionEnabled=!b.drawn;
            if(b.drawn&&enabled&&(c.flags&68)==4)requestedHandle=c.id;
            b.titleLabel.font=font;
            b.titleLabel.transform=CGAffineTransformMake(c.captionWidth(),0,0,c.captionHeight(),c.captionX()*sx,c.captionY()*sy);
            if(c.role==3||c.role==10||c.role==11){
                BOOL icon=(c.flags&32)!=0;
                b.contentHorizontalAlignment=(c.choiceMark()||icon&&!(c.flags&8))?UIControlContentHorizontalAlignmentLeft:UIControlContentHorizontalAlignmentCenter;
                b.contentEdgeInsets=UIEdgeInsetsMake(0,c.role==11?((c.flags&128)?22*sx:0):icon?(c.choiceMark()?32:c.role==10?12:(c.flags&8)?26:42)*sx:0,0,c.choiceMark()&&!icon?32*sx:0);
            }
            [b setTitleColor:color(c.ink) forState:UIControlStateNormal];
            [b setTitle:name forState:UIControlStateNormal];
            if(c.role==4){
                ((JalToggle*)b).unit=sx;
                b.titleLabel.textAlignment=NSTextAlignmentLeft;
                b.accessibilityValue=c.selected()?@"开":@"关";
                [b setNeedsLayout];[b setNeedsDisplay];
            }
            b.forwardKey=0;
            if(auto r=c.range()){
                b.forwardKey=c.value[r.last+1]=='Y'?40:39;
                b.accessibilityLabel=str(c.value.substr(0,r.first));
                b.accessibilityValue=str(c.value.substr(r.third+1,r.last-r.third-1));
            }else if(c.choiceMark())b.accessibilityValue=c.value=="JAL:mixed"?@"部分选中":c.selected()?@"已选中":@"未选中";
            else if(c.role!=4)b.accessibilityValue=nil;
            b.accessibilityTraits=(b.forwardKey?UIAccessibilityTraitAdjustable:UIAccessibilityTraitButton)|
                (c.selected()?UIAccessibilityTraitSelected:0)|(enabled?0:UIAccessibilityTraitNotEnabled);
        }else if(c.role==5){
            JalEntry* field=(JalEntry*)v;
            const auto& f=c.field;
            BOOL locked=f.readOnly()||(c.flags&18)==18;
            if(field.locked!=locked){
                field.locked=locked;
                field.inputView=locked?[[UIView alloc]initWithFrame:CGRectZero]:nil;
                if(field.isFirstResponder)[field reloadInputViews];
            }
            if(!enabled&&field.isFirstResponder)[field resignFirstResponder];
            field.enabled=enabled;field.textColor=color(c.ink);field.font=font;
            auto inner=ui::ControlRegion::content(c);
            UIEdgeInsets padding=UIEdgeInsetsMake((inner.top-c.y)*sy,(inner.left-c.x)*sx,
                                                  (c.y+c.h-inner.bottom)*sy,(c.x+c.w-inner.right)*sx);
            if(!UIEdgeInsetsEqualToEdgeInsets(padding,field.insets)){
                field.insets=padding;
                [field setNeedsLayout];[field setNeedsDisplay];
            }
            field.caretWidth=(f.options&255)*sx;
            field.tintColor=f.custom()?color(f.caret):nil;
            if(!f.hint.empty()){
                NSAttributedString* hint=[[NSAttributedString alloc] initWithString:str(f.hint)
                    attributes:@{NSForegroundColorAttributeName:color(f.hintInk),NSFontAttributeName:font}];
                if(![field.attributedPlaceholder isEqualToAttributedString:hint])field.attributedPlaceholder=hint;
            }else if(field.attributedPlaceholder)field.attributedPlaceholder=nil;
            if((c.flags&4)&&!v.hidden&&enabled&&!locked)focus=field;
            if(field.secureTextEntry!=bool(c.flags&128))field.secureTextEntry=(c.flags&128)!=0;
            field.keyboardType=(c.flags&2)?UIKeyboardTypeNumbersAndPunctuation:UIKeyboardTypeDefault;
            if(!field.markedTextRange&&![field.text isEqual:value])field.text=value;
        }else{
            UILabel* label=(UILabel*)v;label.font=font;label.textColor=color(c.ink);
            const bool cell=c.role==2&&c.value.size()==12&&!c.value.compare(0,8,"JAL:cell");
            label.textAlignment=c.flags&8?NSTextAlignmentCenter:cell&&((c.value[9]-'A')&3)==2?NSTextAlignmentRight:NSTextAlignmentLeft;
            label.numberOfLines=cell&&((c.value[8]-'A')&4)?0:1;
            if(cell&&c.value[8]>='I')label.textColor=UIColor.clearColor;
            if(c.cropped()){
                label.frame=CGRectMake((c.x+c.captionX())*sx,(c.y+c.captionY())*sy,c.labelWidth()*sx,c.labelHeight()*sy);
            }else if(c.role==2){
                label.transform=CGAffineTransformMake(c.captionWidth(),0,0,c.captionHeight(),c.captionX()*sx,c.captionY()*sy);
            }
            const auto runs=ui::codeRuns(c);
            if(!runs.empty()){
                NSMutableAttributedString* text=[[NSMutableAttributedString alloc]
                    initWithString:name attributes:@{NSFontAttributeName:font}];
                for(const auto& run:runs)
                    [text addAttribute:NSForegroundColorAttributeName value:color(0xff000000|run.rgb)
                        range:NSMakeRange(run.offset,run.length)];
                label.attributedText=text;
            }else if(c.role!=8)label.text=name;
            if(c.role==6)label.accessibilityTraits=UIAccessibilityTraitHeader;
            if(c.role==8){label.accessibilityTraits=UIAccessibilityTraitImage;label.accessibilityValue=value;}
        }
        if(c.wave&&c.name!=" "){
            // Convert after layout so content insets, baseline placement
            // and the label's own animated transform are all included.
            [v layoutIfNeeded];
            UIButton* button=[v isKindOfClass:UIButton.class]?(UIButton*)v:nil;
            UILabel* label=button?button.titleLabel:(UILabel*)v;
            auto sz=label.bounds.size;
            if(sz.width>0&&sz.height>0&&sz.width*sz.height<=1048576){
                CGPoint point=[label convertPoint:CGPointMake(c.wave.x*surface.bounds.size.width/pw,
                    c.wave.y*surface.bounds.size.height/ph) fromView:surface];
                CGFloat ux=surface.bounds.size.width/pw/c.captionWidth();
                CGFloat uy=surface.bounds.size.height/ph/c.captionHeight();
                auto wave=c.wave;
                auto renderer=[[UIGraphicsImageRenderer alloc] initWithSize:sz];
                UIImage* image=[renderer imageWithActions:^(UIGraphicsImageRendererContext* context){
                    jalDrawInk(context.CGContext,wave,point,ux,uy);
                }];
                UIColor* paint=[UIColor colorWithPatternImage:image];
                if(button)[button setTitleColor:paint forState:UIControlStateNormal];
                else label.textColor=paint;
            }
        }
        v.isAccessibilityElement=!region.blocked;
        CGRect spoken=CGRectNull;
        jalApplyRegion(v.layer,region,[&](const ui::ControlRegion::Box& box){
            CGRect part=CGRectMake(box.left*sx,box.top*sy,(box.right-box.left)*sx,(box.bottom-box.top)*sy);
            spoken=CGRectUnion(spoken,part);
            return [v convertRect:part fromView:surface];
        });
        v.accessibilityFrameInContainerSpace=region.masked&&!CGRectIsNull(spoken)?spoken:v.frame;
    }
    for(NSNumber* key in stale){[controls[key] removeFromSuperview];[controls removeObjectForKey:key];}
    U next=focus.accessibilityIdentifier.intValue;
    if(next&&next!=requestedFocus&&!focus.isFirstResponder){
        dispatch_async(dispatch_get_main_queue(),^{
            if(active&&requestedFocus==next&&controls[@(next)]==focus&&focus.enabled&&!focus.hidden&&!focus.locked)
                [focus becomeFirstResponder];
        });
    }
    if(!next){
        next=requestedHandle;
        if(next&&next!=handleFocus&&next!=requestedFocus){
            dispatch_async(dispatch_get_main_queue(),^{
                if(active&&requestedFocus==next&&[self drawn:next])[self focusHandle:next];
            });
        }else if(handleFocus&&![self drawn:handleFocus]){
            handleFocus=0;
            if(self.isFirstResponder)[self resignFirstResponder];
        }
    }
    requestedFocus=next;
}
-(BOOL)textField:(UITextField*)field shouldChangeCharactersInRange:(NSRange)range replacementString:(NSString*)string{
    return !((JalEntry*)field).locked;
}
-(BOOL)textFieldShouldClear:(UITextField*)field{return !((JalEntry*)field).locked;}
-(void)adjust:(UIButton*)sender direction:(U)key{
    if(!sender.enabled||!sender.window)return;
    [self.view endEditing:YES];
    U node=sender.accessibilityIdentifier.intValue;
    [self send:8 x:node y:0 text:nil];
    if(controls[@(node)]==sender&&sender.enabled)[self send:10 x:key y:0 text:nil];
    [self send:9 x:node y:0 text:nil];
}
-(void)observeTouch:(UITouch*)touch phase:(U)phase{
    if(!pw||!ph||!surface.bounds.size.width||!surface.bounds.size.height)return;
    CGPoint p=touch?[touch locationInView:surface]:CGPointZero;
    U flags=(touch&&touch.type==UITouchTypeDirect)?64:0;
    [self send:1 x:MAX(0,MIN(width,p.x*width/surface.bounds.size.width))
                  y:MAX(0,MIN(height,p.y*height/surface.bounds.size.height)) text:nil flags:(phase<<16)|flags];
    if(phase==3&&flags)[self send:1 x:0 y:0 text:nil flags:(4u<<16)|flags];
}

-(void)edited:(UITextField*)field{
    if(field.markedTextRange||drawing||((JalEntry*)field).locked)return;
    NSString* text=field.text?:@"";
    if([text lengthOfBytesUsingEncoding:NSUTF8StringEncoding]>4096||[text containsString:@"\0"]){
        [self send:1 x:0 y:0 text:nil];return;
    }
    NSInteger tail=0;
    if(field.secureTextEntry&&field.selectedTextRange)
        tail=1+[field offsetFromPosition:field.selectedTextRange.end toPosition:field.endOfDocument];
    [self send:7 x:field.accessibilityIdentifier.intValue y:tail text:text];
}
-(void)textFieldDidBeginEditing:(UITextField*)field{
    [self focusHandle:0];
    int key=field.accessibilityIdentifier.intValue;
    [self send:8 x:key y:0 text:nil];
    for(const auto& c:scene.controls)if(c.id==key&&(c.flags&34)==34){
        [field selectAll:nil];break;
    }
}
-(void)textFieldDidEndEditing:(UITextField*)field{
    [self edited:field];
    [self send:9 x:field.accessibilityIdentifier.intValue y:0 text:nil];
}
-(BOOL)textFieldShouldReturn:(UITextField*)field{
    if(field.markedTextRange)return NO;
    [self send:10 x:13 y:0 text:nil];
    [field resignFirstResponder];return YES;
}
-(UIViewController*)documentParent{return self;}
-(int)advanceDocument:(ui::DocumentTransfer&)job{
    if(!width||!height||failed)return 2;
    int status=job.advance(scene.app,scene.frame,width,height,(1000u*pw+width/2)/width,documentFlags);
    if(status<0)[self error];
    return status;
}
-(void)documentEvent:(U)kind target:(U)node status:(U)code text:(NSString*)text{
    [self send:kind x:node y:code text:text];
    NSString* msg=kind==20?@"已导入文本":kind==1?@"已接收数据":code==1?@"已取消":code==65?@"文件格式错误":
        code==75?@"超出接收范围":code?@"无法读写数据":@"已写入";
    UIAccessibilityPostNotification(UIAccessibilityAnnouncementNotification,msg);
    // The workbook paints its own progress, preview and errors.
    for(const auto& c:scene.controls)if(c.id==node&&(c.role==14||c.role==15)&&!(c.flags&128)){
        UILabel* note=[[UILabel alloc]initWithFrame:CGRectMake(12,self.view.safeAreaInsets.top+8,self.view.bounds.size.width-24,40)];
        note.text=msg;note.textAlignment=NSTextAlignmentCenter;note.textColor=UIColor.whiteColor;
        note.backgroundColor=color(0xff152d39);
        [self.view addSubview:note];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,2*NSEC_PER_SEC),dispatch_get_main_queue(),^{[note removeFromSuperview];});
        break;
    }
}
-(void)tap:(UIButton*)button{
    [self focusHandle:0];[self.view endEditing:YES];
    U key=button.accessibilityIdentifier.intValue;
    if(!key||controls[@(key)]!=button||!button.enabled||button.hidden)return;
    if(button.tag==14||button.tag==15){
        for(const auto& c:scene.controls)if(c.id==key&&c.role==button.tag){
            [documents activate:c];return;
        }
    }else if(button.tag<14)[self send:6 x:key y:0 text:nil];
}
-(void)point:(U)kind{
    CGPoint p=[contact locationInView:surface];
    U count=kind==11&&contact.tapCount?U((contact.tapCount-1)%3):0;
    [self send:kind x:MAX(0,MIN(width,p.x*width/surface.bounds.size.width))
                  y:MAX(0,MIN(height,p.y*height/surface.bounds.size.height)) text:nil flags:count<<21];
    if(trace&&contact)NSLog(@"Jalium input_ms=%.2f",(NSProcessInfo.processInfo.systemUptime-contact.timestamp)*1000);
}
-(void)cancel{if(contact){contact=nil;[self send:13 x:0 y:0 text:nil];}}
-(void)touchesBegan:(NSSet<UITouch*>*)touches withEvent:(UIEvent*)event{
    if(contact)return;
    [self.view endEditing:YES];contact=touches.anyObject;
    CGPoint p=[contact locationInView:surface];
    U target=0;
    for(const auto& c:scene.controls){
        if(!ui::drawnHandle(c))continue;
        JalAction* button=[self drawn:c.id];
        if(!button||!CGRectContainsPoint(button.frame,p))continue;
        CGPoint local=CGPointMake(p.x-button.frame.origin.x,p.y-button.frame.origin.y);
        if(jalVisibleAt(button.layer,local))target=c.id;
    }
    [self focusHandle:target];
    if(!scene.controls.empty())[self point:11];
}
-(void)touchesMoved:(NSSet<UITouch*>*)touches withEvent:(UIEvent*)event{
    if(contact&&[touches containsObject:contact]&&!scene.controls.empty())[self point:16];
}
-(void)touchesEnded:(NSSet<UITouch*>*)touches withEvent:(UIEvent*)event{
    if(contact&&[touches containsObject:contact]){
        [self point:scene.controls.empty()?2:12];
        if(contact.type==UITouchTypeDirect&&!scene.controls.empty())[self send:1 x:0 y:0 text:nil flags:(4u<<16)|64];
        contact=nil;
    }
}
-(void)touchesCancelled:(NSSet<UITouch*>*)touches withEvent:(UIEvent*)event{
    if(contact&&[touches containsObject:contact])[self cancel];
}
@end

@interface WindowDelegate : UIResponder<UIWindowSceneDelegate>
@property(nonatomic,strong) UIWindow* window;
@end
@implementation WindowDelegate
-(void)scene:(UIScene*)scene willConnectToSession:(UISceneSession*)session options:(UISceneConnectionOptions*)options{
    self.window=[[UIWindow alloc]initWithWindowScene:(UIWindowScene*)scene];
    self.window.rootViewController=[Controller new];
    [self.window makeKeyAndVisible];
}
-(void)sceneDidBecomeActive:(UIScene*)scene{[(Controller*)self.window.rootViewController activate:YES];}
-(void)sceneWillResignActive:(UIScene*)scene{[(Controller*)self.window.rootViewController activate:NO];}
-(void)sceneDidDisconnect:(UIScene*)scene{[(Controller*)self.window.rootViewController activate:NO];self.window=nil;}
@end
@interface Application : UIResponder<UIApplicationDelegate>
@end
@implementation Application
-(UISceneConfiguration*)application:(UIApplication*)app configurationForConnectingSceneSession:(UISceneSession*)s options:(UISceneConnectionOptions*)options{
    UISceneConfiguration* config=[[UISceneConfiguration alloc]initWithName:@"Jalium" sessionRole:s.role];
    config.delegateClass=WindowDelegate.class;return config;
}
@end
int main(int argc,char** argv){
    @autoreleasepool{return UIApplicationMain(argc,argv,nil,NSStringFromClass(Application.class));}
}
