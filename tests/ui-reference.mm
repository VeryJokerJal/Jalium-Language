// Optional measurement probe. Link only against the separately built reference
// Jalium.UI. Neither its runtime nor its code is part of an application package.
#include "jalium_api.h"
#import <AppKit/AppKit.h>
#include <cstdio>
#include <vector>
#include <string>
extern "C" void jalium_metal_init();

int main(int argc,char** argv){@autoreleasepool {
    if(argc!=2)return 64;
    [NSApplication sharedApplication];
    jalium_metal_init();
    auto ctx=jalium_context_create(JALIUM_BACKEND_METAL);
    if(!ctx)return 69;
    constexpr int w=320,h=200;
    NSView* view=[[NSView alloc] initWithFrame:NSMakeRect(0,0,w,h)];
    JaliumSurfaceDescriptor desc{};
    desc.platform=JALIUM_PLATFORM_MACOS;desc.kind=JALIUM_SURFACE_KIND_NATIVE_WINDOW;
    desc.handle0=reinterpret_cast<intptr_t>((__bridge void*)view);
    auto rt=jalium_render_target_create_for_surface(ctx,&desc,w,h);
    if(!rt)return 69;
    jalium_render_target_set_dpi(rt,96,96);
    jalium_render_target_set_path_msaa(rt,1);
    for(int i=0;i<18;++i){
        if(jalium_render_target_request_readback(rt)||jalium_render_target_begin_draw(rt))return 70;
        jalium_render_target_clear(rt,0,0,0,1);
        auto rect=[&](int x,int y,int width,int height,unsigned rgb){
            auto brush=jalium_brush_create_solid(ctx,(rgb>>16)/255.f,((rgb>>8)&255)/255.f,(rgb&255)/255.f,1);
            jalium_draw_fill_rectangle(rt,x,y,width,height,brush);
            jalium_brush_destroy(brush);
        };
        unsigned bars[]={0x000000,0xffffff,0xe84259,0x046cb0,0xffcc36,0x1a9e81,0x431a8e,0xffffff};
        for(int j=0;j<8;j++)rect(j*40,0,40,h,bars[j]);
        for(int j=0;j<20;j++)rect(j*16,112,8,88,0x101428);
        JaliumBackdropMaterialDesc m{};
        m.structSize=sizeof m;m.x=16;m.y=20;m.width=288;m.height=160;
        m.brightness=m.contrast=m.saturation=m.luminosity=m.opacity=1;
        m.cornerRadiusTL=m.cornerRadiusTR=m.cornerRadiusBL=m.cornerRadiusBR=24;
        if(i==1||i==2||i==3){
            m.blurRadius=12;m.blurType=i-1;
            if(i==3)m.noiseIntensity=.035f;
        }
        if(i==4)m.invert=1;
        if(i==5)m.grayscale=1;
        if(i==6){m.tintR=1;m.tintA=.5f;}
        if(i==7)m.opacity=0;
        if(i==9){m.blurRadius=12;m.blurSigma=2;}
        if(i==10)m.sepia=1;
        if(i==11)m.hueRotation=1.57079633f;
        if(i==12){
            m.blurRadius=7;m.brightness=.80f;m.contrast=1.25f;m.saturation=1.23f;
            m.hueRotation=.61086524f;m.grayscale=.18f;m.sepia=.24f;m.invert=.17f;
            m.tintR=31.f/255;m.tintG=104.f/255;m.tintB=234.f/255;m.tintA=64.f/255;
            m.luminosity=1.15f;m.opacity=.83f;
        }
        if(i==17){m.opacity=.35f;m.tintB=1;m.tintA=.6f;}
        if(i==8||(i>=13&&i<=15))
            jalium_draw_liquid_glass(rt,16,20,288,160,24,8,60,i==15?.6f:0.f,.08,.08,.08,.3,
                i==13?160:-1,i==13?45:-1,i==13?.2f:0.f,i==14,4,0,30,nullptr);
        else if(i==16){
            float panels[2][5]={{30,50,124,100,24},{164,50,126,100,24}};
            for(int k=0;k<2;++k){
                auto p=panels[k];
                jalium_draw_liquid_glass(rt,p[0],p[1],p[2],p[3],p[4],8,60,0,.08,.08,.08,.3,
                    -1,-1,0,0,4,1,30,panels[1-k]);
            }
        }else if(i)jalium_draw_backdrop_material(rt,&m);
        if(jalium_render_target_end_draw(rt))return 70;
        int rw=0,rh=0;
        std::vector<unsigned char> pixels(w*h*4);
        if(jalium_render_target_fetch_readback(rt,pixels.data(),w*4,&rw,&rh)||rw!=w||rh!=h)return 71;
        for(int j=0;j<w*h;++j)std::swap(pixels[j*4],pixels[j*4+2]);
        std::string name=std::string(argv[1])+"/reference-"+std::to_string(i)+".rgba";
        FILE* file=fopen(name.c_str(),"wb");
        if(!file||fwrite(pixels.data(),1,pixels.size(),file)!=pixels.size()||fclose(file))return 74;
    }
    jalium_render_target_destroy(rt);
    jalium_context_destroy(ctx);
    return 0;
}}
