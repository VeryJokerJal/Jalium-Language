#import <UIKit/UIKit.h>
#import <Metal/Metal.h>
#import <QuartzCore/CAMetalLayer.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <sys/resource.h>
#include "../native/metal-effects.hpp"

using ui::U;
static NSString* str(const std::string& s){
    return [[NSString alloc] initWithBytes:s.data() length:s.size() encoding:NSUTF8StringEncoding];
}
static UIColor* color(U c){
    return [UIColor colorWithRed:((c>>16)&255)/255. green:((c>>8)&255)/255. blue:(c&255)/255. alpha:(c>>24)/255.];
}
@interface JalToggle : UIButton
@property CGFloat unit;
@end
@implementation JalToggle
-(CGRect)titleRectForContentRect:(CGRect)rect{
    rect.size.width=MAX(0,rect.size.width-52*self.unit);
    return rect;
}
-(void)drawRect:(CGRect)dirty{
    CGFloat u=self.unit,x=CGRectGetWidth(self.bounds)-46*u,y=CGRectGetMidY(self.bounds)-13*u;
    [color(self.selected?0xff145b60:0xff687780) setFill];
    [[UIBezierPath bezierPathWithRoundedRect:CGRectMake(x,y,44*u,26*u) cornerRadius:13*u] fill];
    [UIColor.whiteColor setFill];
    [[UIBezierPath bezierPathWithOvalInRect:CGRectMake(x+(self.selected?21:3)*u,y+3*u,20*u,20*u)] fill];
}
@end
@interface Surface : UIView
@end
@implementation Surface
+(Class)layerClass{return CAMetalLayer.class;}
@end
@interface Controller : UIViewController<UIDocumentPickerDelegate,UITextFieldDelegate>{
    ui::Scene scene;
    MetalEffects effects;
    NSString* folder;
    id<MTLCommandQueue> queue;
    Surface* surface;
    CAMetalLayer* gpu;
    NSMutableDictionary<NSNumber*,UIView*>* controls;
    U width,height,pw,ph,request;
    CADisplayLink* clockLink;
    CFTimeInterval last;
    __weak UITouch* contact;
    BOOL active,started,failed,drawing,needsSurface,trace;
    NSURL* exportDir;
    void (^pending)(void);
}
@end
@implementation Controller
-(void)viewDidLoad{
    [super viewDidLoad];
    self.view.backgroundColor=color(0xff0d1727);
    controls=[NSMutableDictionary dictionary];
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
#ifdef JALIUM_PACKAGED_SCENE
    if(!scene.app.open([[folder stringByAppendingPathComponent:@"scene.wasm"] fileSystemRepresentation])){
        [self error];return;
    }
#endif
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
    width=MAX(280,lround(rect.size.width));height=MAX(width>=520?306:480,lround(rect.size.height));
    gpu.contentsScale=scale;
    gpu.drawableSize=CGSizeMake(pw,ph);
    [self send:started?15:1 x:0 y:0 text:nil];
}
-(void)stop{[clockLink invalidate];clockLink=nil;last=0;}
-(void)activate:(BOOL)enabled{
    if(active==enabled||failed)return;
    if(!enabled){
        [self cancel];[self send:18 x:0 y:0 text:nil];
        active=NO;[self stop];
        if(trace)NSLog(@"Jalium suspended");
    }else{
        active=YES;scene.recording->valid=false;
        [self send:started?19:1 x:0 y:0 text:nil];
        if(pending){void(^task)(void)=pending;pending=nil;task();}
    }
}
-(void)tick:(CADisplayLink*)sender{
    U ms=last?U(MAX(1,MIN(3600000,lround((sender.timestamp-last)*1000)))):16;
    last=sender.timestamp;
    [self send:needsSurface?1:17 x:ms y:0 text:nil];
}
-(void)send:(U)kind x:(U)x y:(U)y text:(NSString*)text{
    if(!active||drawing||!pw||failed)return;
    drawing=YES;
    CFTimeInterval start=CACurrentMediaTime();
    U flags=(UIAccessibilityIsReduceTransparencyEnabled()?2:0)|(UIAccessibilityDarkerSystemColorsEnabled()?4:0)|
        (UIAccessibilityIsReduceMotionEnabled()?8:0)|(self.traitCollection.userInterfaceStyle==UIUserInterfaceStyleDark?16:0)|
        ((kind>=11&&kind<=13)||kind==16?64:0);
    if(!scene.update(kind,width,height,x,y,flags,pw,ph,text?text.UTF8String:"")){[self error];return;}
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
        }else scene.recording->valid=false;
        if(needsSurface||(scene.animated()&&!(flags&8))){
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
-(void)updateControls{
    NSMutableSet* stale=[NSMutableSet setWithArray:controls.allKeys];
    CGFloat sx=surface.bounds.size.width/width,sy=surface.bounds.size.height/height;
    for(const auto& c:scene.controls){
        if(c.role==1||c.role==13)continue;
        NSNumber* key=@(c.id);
        [stale removeObject:key];
        UIView* v=controls[key];
        NSString* name=str(c.name),*value=str(c.value);
        if(v&&v.tag!=c.role){[v removeFromSuperview];v=nil;}
        if(!v){
            if(c.role==5){
                UITextField* field=[UITextField new];field.delegate=self;
                field.leftView=[[UIView alloc]initWithFrame:CGRectMake(0,0,10,1)];
                // Padding must not consume edge taps or the accessibility activation point.
                field.leftView.userInteractionEnabled=NO;
                field.leftViewMode=UITextFieldViewModeAlways;
                [field addTarget:self action:@selector(edited:) forControlEvents:UIControlEventEditingChanged];v=field;
            }else if(c.interactive()||c.role>=14){
                UIButton* button=c.role==4?[JalToggle new]:[UIButton buttonWithType:UIButtonTypeCustom];
                [button addTarget:self action:@selector(tap:) forControlEvents:UIControlEventTouchUpInside];v=button;
            }else v=[UILabel new];
            v.tag=c.role;v.accessibilityIdentifier=key.stringValue;v.isAccessibilityElement=YES;
            controls[key]=v;[surface addSubview:v];
        }
        v.hidden=c.flags&64?YES:NO;
        v.frame=CGRectMake(c.x*sx,c.y*sy,c.w*sx,c.h*sy);
        UIFont* font=[UIFont systemFontOfSize:c.size*sx weight:c.flags&16?UIFontWeightBold:UIFontWeightRegular];
        if(c.role==2&&(c.flags&32)){
            auto traits=font.fontDescriptor.symbolicTraits|UIFontDescriptorTraitItalic;
            UIFontDescriptor* desc=[font.fontDescriptor fontDescriptorWithSymbolicTraits:traits];
            if(desc)font=[UIFont fontWithDescriptor:desc size:font.pointSize];
        }
        v.accessibilityLabel=c.role==3&&value.length?value:name;
        if([v isKindOfClass:UIButton.class]){
            UIButton* b=(UIButton*)v;
            b.enabled=c.enabled();b.selected=c.selected();b.alpha=c.enabled()?1:.56;
            b.titleLabel.font=font;
            [b setTitleColor:color(c.ink) forState:UIControlStateNormal];
            [b setTitle:name forState:UIControlStateNormal];
            if(c.role==4){
                ((JalToggle*)b).unit=sx;
                b.titleLabel.textAlignment=NSTextAlignmentLeft;
                b.accessibilityValue=c.selected()?@"开":@"关";
                [b setNeedsLayout];[b setNeedsDisplay];
            }
            b.accessibilityTraits=UIAccessibilityTraitButton|(c.selected()?UIAccessibilityTraitSelected:0)|(c.enabled()?0:UIAccessibilityTraitNotEnabled);
        }else if(c.role==5){
            UITextField* field=(UITextField*)v;
            field.enabled=c.enabled();field.textColor=color(c.ink);field.font=font;
            if(!field.markedTextRange&&![field.text isEqual:value])field.text=value;
        }else{
            UILabel* label=(UILabel*)v;label.font=font;label.textColor=color(c.ink);
            label.textAlignment=c.flags&8?NSTextAlignmentCenter:NSTextAlignmentLeft;
            if(c.role!=8)label.text=name;
            if(c.role==6)label.accessibilityTraits=UIAccessibilityTraitHeader;
            if(c.role==8){label.accessibilityTraits=UIAccessibilityTraitImage;label.accessibilityValue=value;}
        }
    }
    for(NSNumber* key in stale){[controls[key] removeFromSuperview];[controls removeObjectForKey:key];}
}

-(void)edited:(UITextField*)field{
    if(field.markedTextRange||drawing)return;
    NSString* text=field.text?:@"";
    if([text lengthOfBytesUsingEncoding:NSUTF8StringEncoding]>4096||[text containsString:@"\0"]){
        [self send:1 x:0 y:0 text:nil];return;
    }
    [self send:7 x:field.accessibilityIdentifier.intValue y:0 text:text];
}
-(void)textFieldDidBeginEditing:(UITextField*)field{[self send:8 x:field.accessibilityIdentifier.intValue y:0 text:nil];}
-(void)textFieldDidEndEditing:(UITextField*)field{
    [self edited:field];
    [self send:9 x:field.accessibilityIdentifier.intValue y:0 text:nil];
}
-(BOOL)textFieldShouldReturn:(UITextField*)field{[field resignFirstResponder];return YES;}
-(void)tap:(UIButton*)button{
    [self.view endEditing:YES];
    U key=button.accessibilityIdentifier.intValue;
    if(button.tag<14){[self send:6 x:key y:0 text:nil];return;}
    if(request)return;
    request=key;
    UIDocumentPickerViewController* picker;
    if(button.tag==14){
        picker=[[UIDocumentPickerViewController alloc]initForOpeningContentTypes:@[UTTypePlainText] asCopy:NO];
    }else{
        exportDir=[[NSURL fileURLWithPath:NSTemporaryDirectory()] URLByAppendingPathComponent:NSUUID.UUID.UUIDString isDirectory:YES];
        NSURL* url=[exportDir URLByAppendingPathComponent:@"Jalium.txt"];
        BOOL ok=[NSFileManager.defaultManager createDirectoryAtURL:exportDir withIntermediateDirectories:NO attributes:nil error:nil];
        NSString* text=nil;
        for(auto& c:scene.controls)if(c.id==key)text=str(c.value);
        if(!ok||![text writeToURL:url atomically:YES encoding:NSUTF8StringEncoding error:nil]){
            [self result:2 text:nil];return;
        }
        picker=[[UIDocumentPickerViewController alloc]initForExportingURLs:@[url] asCopy:YES];
    }
    picker.delegate=self;
    [self presentViewController:picker animated:YES completion:nil];
}
-(void)result:(U)code text:(NSString*)text{
    if(exportDir){[NSFileManager.defaultManager removeItemAtURL:exportDir error:nil];exportDir=nil;}
    U key=request;request=0;
    __weak Controller* weak=self;
    void (^apply)(void)=^{
        Controller* controller=weak;
        [controller send:text?20:21 x:key y:code text:text];
        NSString* msg=text?@"已导入文本":code==1?@"已取消":code==65?@"需要 UTF-8 纯文本":code==75?@"文件超过 4096 字节":code?@"文件不可用":@"已保存";
        UIAccessibilityPostNotification(UIAccessibilityAnnouncementNotification,msg);
        UILabel* note=[[UILabel alloc]initWithFrame:CGRectMake(12,controller.view.safeAreaInsets.top+8,controller.view.bounds.size.width-24,40)];
        note.text=msg;note.textAlignment=NSTextAlignmentCenter;note.textColor=UIColor.whiteColor;note.backgroundColor=color(0xff152d39);
        [controller.view addSubview:note];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,2*NSEC_PER_SEC),dispatch_get_main_queue(),^{[note removeFromSuperview];});
    };
    if(active)apply();else pending=apply;
}
-(void)documentPickerWasCancelled:(UIDocumentPickerViewController*)picker{[self result:1 text:nil];}
-(void)documentPicker:(UIDocumentPickerViewController*)picker didPickDocumentsAtURLs:(NSArray<NSURL*>*)urls{
    NSURL* url=urls.firstObject;
    if(!url){[self result:1 text:nil];return;}
    if(exportDir){[self result:0 text:nil];return;}
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^{
        BOOL scope=[url startAccessingSecurityScopedResource];
        NSFileCoordinator* coordinator=[NSFileCoordinator new];
        __block U code=2;
        __block NSString* text=nil;
        [coordinator coordinateReadingItemAtURL:url options:0 error:nil byAccessor:^(NSURL* local){
            NSFileHandle* file=[NSFileHandle fileHandleForReadingFromURL:local error:nil];
            if(!file)return;
            NSError* error=nil;
            NSMutableData* bytes=[NSMutableData data];
            while(bytes.length<4097){
                NSData* part=[file readDataUpToLength:4097-bytes.length error:&error];
                if(!part.length)break;
                [bytes appendData:part];
            }
            [file closeAndReturnError:nil];
            if(error)return;
            if(bytes.length>4096){code=75;return;}
            NSString* value=[[NSString alloc]initWithData:bytes encoding:NSUTF8StringEncoding];
            if(!value||[value containsString:@"\0"]){code=65;return;}
            text=[value hasPrefix:@"\ufeff"]?[value substringFromIndex:1]:value;code=0;
        }];
        if(scope)[url stopAccessingSecurityScopedResource];
        dispatch_async(dispatch_get_main_queue(),^{[self result:code text:text];});
    });
}
-(void)point:(U)kind{
    CGPoint p=[contact locationInView:surface];
    [self send:kind x:MAX(0,MIN(width,p.x*width/surface.bounds.size.width))
                  y:MAX(0,MIN(height,p.y*height/surface.bounds.size.height)) text:nil];
    if(trace&&contact)NSLog(@"Jalium input_ms=%.2f",(NSProcessInfo.processInfo.systemUptime-contact.timestamp)*1000);
}
-(void)cancel{if(contact){contact=nil;[self send:13 x:0 y:0 text:nil];}}
-(void)touchesBegan:(NSSet<UITouch*>*)touches withEvent:(UIEvent*)event{
    if(contact)return;
    [self.view endEditing:YES];contact=touches.anyObject;
    if(!scene.controls.empty())[self point:11];
}
-(void)touchesMoved:(NSSet<UITouch*>*)touches withEvent:(UIEvent*)event{
    if(contact&&[touches containsObject:contact]&&!scene.controls.empty())[self point:16];
}
-(void)touchesEnded:(NSSet<UITouch*>*)touches withEvent:(UIEvent*)event{
    if(contact&&[touches containsObject:contact]){[self point:scene.controls.empty()?2:12];contact=nil;}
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
