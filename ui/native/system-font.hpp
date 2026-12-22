#pragma once
#include "host.hpp"
// JUI1 draw.text uses 32px cells. Only the repertoire is shared. Glyph
// coverage and advances come from the current device, never from a file.
namespace ui {
template<class Raster>
void systemFont(Scene& scene,Raster raster){
    auto& a=scene.atlas;
    a.assign(atlasBytes,0);
    for(U y=0;y<4;y++)memset(a.data()+2048+y*512,255,4);
    U slot=1;
    auto glyph=[&](char16_t c){
        auto pixels=a.data()+2048+(slot/16)*32*512+(slot%16)*32;
        U metrics[]={U(c),U(raster(c,pixels)*64+0.5)};
        memcpy(a.data()+8*slot++,metrics,8);
    };
    glyph(u'□');
    for(char16_t i=32;i<127;++i)glyph(i);
    constexpr auto more=u"光景晨暮色海湾山月湖岛夜天空日落朝阳星河大地你好世界绘制文字矩形窗口启动点击关闭大小缩放显示按钮切换选择确认取消返回完成测试语言系统基础界面渲染苹果设备平台自研软件主题中文亮暗浅深编辑器文件打开保存新建复制粘贴撤销重做帮助关于，。！？：·—（）";
    static_assert(std::char_traits<char16_t>::length(more)<=159);
    for(auto p=more;*p;++p)glyph(*p);
}
}
#ifdef __APPLE__
#include <TargetConditionals.h>
static bool systemGlyphs(ui::Scene& scene){
#if TARGET_OS_IPHONE
    auto font=[UIFont systemFontOfSize:26 weight:UIFontWeightMedium];
    auto white=UIColor.whiteColor;
#else
    auto font=[NSFont systemFontOfSize:26 weight:NSFontWeightMedium];
    auto white=NSColor.whiteColor;
#endif
    NSDictionary* style=@{NSFontAttributeName:font,NSForegroundColorAttributeName:white};
    unsigned char coverage[1024];
    CGContextRef ctx=CGBitmapContextCreate(coverage,32,32,8,32,nullptr,kCGImageAlphaOnly);
    if(!ctx)return false;
    CGContextTranslateCTM(ctx,0,32);CGContextScaleCTM(ctx,1,-1);
#if TARGET_OS_IPHONE
    UIGraphicsPushContext(ctx);
#else
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext=[NSGraphicsContext graphicsContextWithCGContext:ctx flipped:YES];
#endif
    ui::systemFont(scene,[&](char16_t c,ui::Byte* out){
        CGContextClearRect(ctx,CGRectMake(0,0,32,32));
        unichar ch=c;
        NSString* s=[NSString stringWithCharacters:&ch length:1];
        [s drawAtPoint:CGPointMake(3,25-font.ascender) withAttributes:style];
        for(int y=0;y<32;++y)memcpy(out+512*y,coverage+32*y,32);
        return [s sizeWithAttributes:style].width;
    });
#if TARGET_OS_IPHONE
    UIGraphicsPopContext();
#else
    [NSGraphicsContext restoreGraphicsState];
#endif
    CGContextRelease(ctx);
    return true;
}
#endif
