#pragma once
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#include "document-transfer.hpp"

// The native host keeps the file URLs and drives the scene on the main
// thread. No URL or user-supplied path is handed to application code.
@protocol JalDocumentHost <NSObject>
#ifdef JALIUM_MOBILE
-(UIViewController*)documentParent;
#else
-(NSWindow*)documentParent;
#endif
-(int)advanceDocument:(ui::DocumentTransfer&)job;
-(void)documentEvent:(ui::U)kind target:(ui::U)node status:(ui::U)code text:(NSString*)text;
@end

@class JalDocuments;
typedef void (^JalDocumentTask)(JalDocuments*);
#ifdef JALIUM_MOBILE
@interface JalDocuments : NSObject<UIDocumentPickerDelegate>
#else
@interface JalDocuments : NSObject
#endif
{
    __weak id<JalDocumentHost> host;
    ui::DocumentTransfer job;
    NSURL* destination;
#ifdef JALIUM_MOBILE
    NSURL* temporary;
#endif
    BOOL paused;
    JalDocumentTask pending;
}
-(instancetype)initWithHost:(id<JalDocumentHost>)owner;
-(void)activate:(const ui::Control&)button;
-(void)clipboard:(ui::U)node key:(ui::U)key;
-(void)pause:(BOOL)value;
-(void)close;
@end

@implementation JalDocuments
-(instancetype)initWithHost:(id<JalDocumentHost>)owner{
    if((self=[super init]))host=owner;
    return self;
}
-(void)dispatchWhenActive:(JalDocumentTask)task{
    if(!host||!job.id)return;
    if(paused)pending=[task copy];
    else task(self);
}
-(void)pause:(BOOL)value{
    paused=value;
    if(!paused&&pending){
        JalDocumentTask next=pending;
        pending=nil;
        [self dispatchWhenActive:next];
    }
}
-(void)reset{
#ifdef JALIUM_MOBILE
    if(temporary){
        [NSFileManager.defaultManager removeItemAtURL:temporary error:nullptr];
        temporary=nil;
    }
#endif
    destination=nil;
    pending=nil;
    job.clear();
}
-(void)close{
    host=nil;
    [self reset];
}
-(void)finish:(ui::U)code{
    [self dispatchWhenActive:^(JalDocuments* doc){
        auto& j=doc->job;
        ui::U target=j.id;
        bool read=!j.writing&&!code;
        // The last input packet was already consumed. The legacy text
        // picker still delivers a single opened event with a UTF-8 value.
        ui::U kind=read?(j.type?1:20):21;
        NSString* text=kind==20?[[NSString alloc] initWithBytes:j.data.data()
            length:j.data.size() encoding:NSUTF8StringEncoding]:nil;
        if(kind==20&&!text){kind=21;}
        [doc reset];
        [doc->host documentEvent:kind target:kind==1?0:target status:read&&kind==21?65:code text:text];
    }];
}
-(void)writeClipboard{
    NSString* text=job.data.find('\0')==std::string::npos?
        [[NSString alloc] initWithBytes:job.data.data() length:job.data.size() encoding:NSUTF8StringEncoding]:nil;
    if(!text){[self finish:65];return;}
#ifdef JALIUM_MOBILE
    UIPasteboard* paste=UIPasteboard.generalPasteboard;
    NSInteger before=paste.changeCount;
    paste.string=text;
    BOOL ok=paste.changeCount!=before&&(!text.length||paste.hasStrings);
#else
    NSPasteboard* paste=NSPasteboard.generalPasteboard;
    [paste clearContents];
    BOOL ok=[paste setString:text forType:NSPasteboardTypeString];
#endif
    [self finish:ok?0:2];
}
-(void)paste{
#ifdef JALIUM_MOBILE
    NSString* text=UIPasteboard.generalPasteboard.string;
#else
    NSString* text=[NSPasteboard.generalPasteboard stringForType:NSPasteboardTypeString];
#endif
    if(!text){[self finish:2];return;}
    NSUInteger count=[text lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
    if(count>job.maxBytes){[self finish:75];return;}
    const char* value=text.UTF8String;
    if(!value||memchr(value,0,count)){[self finish:65];return;}
    job.data.assign(value,count);
    [self schedule];
}
-(void)load:(NSURL*)url{
    bool plain=!job.type;
    NSUInteger limit=plain?4099:job.maxBytes;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^{
        BOOL scope=[url startAccessingSecurityScopedResource];
        __block ui::U code=2;
        __block NSMutableData* bytes=nil;
        NSFileCoordinator* coordinator=[NSFileCoordinator new];
        [coordinator coordinateReadingItemAtURL:url options:0 error:nullptr byAccessor:^(NSURL* local){
            NSNumber* regular=nil;
            if(![local getResourceValue:&regular forKey:NSURLIsRegularFileKey error:nullptr]||!regular.boolValue)return;
            NSFileHandle* file=[NSFileHandle fileHandleForReadingFromURL:local error:nullptr];
            if(!file)return;
            bytes=[NSMutableData data];
            NSError* error=nil;
            while(bytes.length<=limit){
                NSUInteger n=MIN(NSUInteger(65536),limit+1-bytes.length);
                NSData* part=[file readDataUpToLength:n error:&error];
                if(!part.length)break;
                [bytes appendData:part];
            }
            [file closeAndReturnError:nullptr];
            if(error)return;
            if(bytes.length>limit){code=75;return;}
            if(plain){
                if(bytes.length>=3&&!memcmp(bytes.bytes,"\xef\xbb\xbf",3))
                    [bytes replaceBytesInRange:NSMakeRange(0,3) withBytes:nullptr length:0];
                if(bytes.length>4096){code=75;return;}
                if(bytes.length&&memchr(bytes.bytes,0,bytes.length)){code=65;return;}
            }
            code=0;
        }];
        if(scope)[url stopAccessingSecurityScopedResource];
        dispatch_async(dispatch_get_main_queue(),^{
            [self dispatchWhenActive:^(JalDocuments* doc){
                if(code){[doc finish:code];return;}
                if(bytes.length)doc->job.data.assign(static_cast<const char*>(bytes.bytes),bytes.length);
                if(plain)[doc finish:0];
                else [doc schedule];
            }];
        });
    });
}
-(NSString*)suggestion{
    return [NSString stringWithFormat:@"Jalium.%s",job.extensions[job.type]];
}
-(void)writeFile{
    NSData* bytes=[NSData dataWithBytes:job.data.data() length:job.data.size()];
#ifdef JALIUM_MOBILE
    NSURL* folder=[[NSURL fileURLWithPath:NSTemporaryDirectory()]
        URLByAppendingPathComponent:NSUUID.UUID.UUIDString isDirectory:YES];
    NSURL* file=[folder URLByAppendingPathComponent:[self suggestion]];
#else
    NSURL* file=destination;
#endif
    if(!bytes||!file){[self finish:2];return;}
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^{
#ifdef JALIUM_MOBILE
        NSFileManager* files=NSFileManager.defaultManager;
        BOOL made=[files createDirectoryAtURL:folder withIntermediateDirectories:NO attributes:nil error:nullptr];
        BOOL ok=made&&[bytes writeToURL:file options:NSDataWritingAtomic error:nullptr];
        dispatch_async(dispatch_get_main_queue(),^{
            if(!self->host||!self->job.id){
                if(made)[files removeItemAtURL:folder error:nullptr];
                return;
            }
            if(made)self->temporary=folder;
            if(!ok){[self finish:2];return;}
            [self dispatchWhenActive:^(JalDocuments* doc){
                UIDocumentPickerViewController* picker=[[UIDocumentPickerViewController alloc]
                    initForExportingURLs:@[file] asCopy:YES];
                picker.delegate=doc;
                [[doc->host documentParent] presentViewController:picker animated:YES completion:nil];
            }];
        });
#else
        BOOL scope=[file startAccessingSecurityScopedResource];
        __block BOOL ok=NO;
        NSFileCoordinator* coordinator=[NSFileCoordinator new];
        [coordinator coordinateWritingItemAtURL:file options:NSFileCoordinatorWritingForReplacing
            error:nullptr byAccessor:^(NSURL* local){
                ok=[bytes writeToURL:local options:NSDataWritingAtomic error:nullptr];
            }];
        if(scope)[file stopAccessingSecurityScopedResource];
        dispatch_async(dispatch_get_main_queue(),^{[self finish:ok?0:2];});
#endif
    });
}
-(void)schedule{
    dispatch_async(dispatch_get_main_queue(),^{
        [self dispatchWhenActive:^(JalDocuments* doc){
            int result=[doc->host advanceDocument:doc->job];
            if(result<0)[doc reset];
            else if(result==1)[doc schedule];
            else if(result||!doc->job.writing)[doc finish:result];
            else if(doc->job.clipboard())[doc writeClipboard];
            else [doc writeFile];
        }];
    });
}
-(void)selected:(NSURL*)url{
    if(!url){[self finish:1];return;}
    if(!url.isFileURL){[self finish:2];return;}
    const char* suffix=url.pathExtension.UTF8String;
    if(!suffix||!job.select(suffix)){[self finish:65];return;}
    if(!job.writing)[self load:url];
    else{
        destination=url;
        if(job.type)[self schedule];
        else [self writeFile];
    }
}
#ifdef JALIUM_MOBILE
-(void)documentPickerWasCancelled:(UIDocumentPickerViewController*)picker{[self finish:1];}
-(void)documentPicker:(UIDocumentPickerViewController*)picker didPickDocumentsAtURLs:(NSArray<NSURL*>*)urls{
    if(job.writing)[self finish:urls.count?0:1];
    else [self selected:urls.firstObject];
}
#endif
-(void)start{
    if(job.clipboard()){
        if(job.writing)[self schedule];
        else [self paste];
        return;
    }
#ifdef JALIUM_MOBILE
    if(job.writing){
        if(job.type)[self schedule];
        else [self writeFile];
        return;
    }
#endif
    NSMutableArray<UTType*>* types=[NSMutableArray array];
    for(ui::U i=0;i<=4;i++)if(job.type==7?i!=0:i==job.type){
        auto type=[UTType typeWithFilenameExtension:[NSString stringWithUTF8String:job.extensions[i]]];
        if(type)[types addObject:type];
    }
    if(!types.count){[self finish:65];return;}
#ifdef JALIUM_MOBILE
    UIDocumentPickerViewController* picker=[[UIDocumentPickerViewController alloc]
        initForOpeningContentTypes:types asCopy:NO];
    picker.delegate=self;
    [[host documentParent] presentViewController:picker animated:YES completion:nil];
#else
    NSSavePanel* panel=job.writing?[NSSavePanel savePanel]:[NSOpenPanel openPanel];
    panel.allowedContentTypes=types;
    panel.allowsOtherFileTypes=NO;
    if(job.writing)panel.nameFieldStringValue=[self suggestion];
    [panel beginSheetModalForWindow:[host documentParent] completionHandler:^(NSModalResponse result){
        [self selected:result==NSModalResponseOK?panel.URL:nil];
    }];
#endif
}
-(void)activate:(const ui::Control&)button{
    if(host&&!paused&&job.begin(button))[self start];
}
-(void)clipboard:(ui::U)node key:(ui::U)key{
    if(key!='C'&&key!='V'&&key!='X')return;
    if(host&&!paused&&job.begin(node,key=='X'?6u:5u,key!='V'))[self start];
}
@end
