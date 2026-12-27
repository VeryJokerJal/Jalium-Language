// Freestanding Wasm bindings. Each operation receives one clipped rectangle
// or one SIMD shader dispatch from JAL. No JUI1 parser or frame state here.
#include "layout.h"
namespace ui {
using U=unsigned;
using Byte=unsigned char;
inline float lo(float a,float b){return a<b?a:b;}
inline float hi(float a,float b){return a>b?a:b;}
}
#include "../shaders/materials.inc"
using namespace ui;
#define API extern "C" __attribute__((visibility("default")))
extern "C" __attribute__((import_module("jal"),import_name("main"))) U runFrame();
extern "C" Byte __heap_base;
static U* const args=(U*)UI_call;
static U* const state=(U*)UI_state;
static const Byte* const masks=(Byte*)(UI_font+2048);
API U atlas(){return UI_font;}
API U batch(){return UI_packet;}
API U controls(){return UI_nodes;}
API U controlCount(){return state[12];}
API U inkWaves(){return UI_inkWaves;}
API U inkWaveWords(){return state[32];}
API U covers(){return UI_occluders;}
API U coverCount(){return state[31];}
API U requested(){return state[13];}
API void invalidate(){state[3]=0;args[15]=args[16]=0;}
API U damage(){return UI_call+20*4;}

static float coverage(U slot,float u,float v){
    float x=lo(511,hi(0,(slot%16+u)*32-.5f)),y=lo(511,hi(0,(slot/16+v)*32-.5f));
    U i=U(x),j=U(y),next=i<511?1:0,dy=j<511?512:0;
    auto p=masks+j*512+i;
    float a=x-i,b=y-j;
    return ((1-b)*((1-a)*p[0]+a*p[next])+b*((1-a)*p[dy]+a*p[dy+next]))/255.f;
}
static U straight(U v){
    U a=v>>24;
    if(!a||a==255)return v;
    return (v&255)*255/a|((v>>8&255)*255/a)<<8|((v>>16&255)*255/a)<<16|a<<24;
}
// One scanline per raster instance. startFrame caps the device at 8192
// pixels. Only edges crossing this row can toggle even-odd membership.
// Distances outside the half-pixel AA fringe already saturate coverage.
static float contourRow[8192];
static Byte crossings[8193];
static void polygonRow(U clip,U left,U right,float y,float* coverage){
    auto data=(const U*)UI_clipData+clip;
    auto points=(const float*)(data+3);
    const U n=data[2];
    for(U x=left;x<right;x++){coverage[x-left]=.25f;crossings[x+1]=0;}
    float ax=points[2*n-2],ay=points[2*n-1];
    for(U i=0;i<n;i++){
        const float bx=points[2*i],by=points[2*i+1];
        if(y>=lo(ay,by)-.5f&&y<=hi(ay,by)+.5f){
            // Match the winding-independent projection in polygonEdge.
            const bool reverse=ay>by||(ay==by&&ax>bx);
            const float ox=reverse?bx:ax,oy=reverse?by:ay;
            const float vx=(reverse?ax:bx)-ox,vy=(reverse?ay:by)-oy;
            if((ay>y)!=(by>y)){
                const float cx=ox+(y-oy)*vx/vy;
                U end=U(lo(right,hi(left,cx+.5f)));
                if(end>left&&float(end)-.5f>=cx)--end;
                if(end>left)crossings[end]^=1;
            }
            const U start=U(lo(right,hi(left,lo(ax,bx))));
            const U stop=U(lo(right,hi(left,hi(ax,bx)+1.f)));
            const float denom=hi(vx*vx+vy*vy,1.e-20f);
            for(U x=start;x<stop;x++){
                const float px=x+.5f;
                const float t=lo(1.f,hi(0.f,((px-ox)*vx+(y-oy)*vy)/denom));
                const float u=(ox-px)+t*vx,v=(oy-y)+t*vy;
                coverage[x-left]=lo(coverage[x-left],u*u+v*v);
            }
        }
        ax=bx;ay=by;
    }
    U inside=0;
    for(U end=right;end>left;--end){
        inside^=crossings[end];
        const float d=__builtin_sqrtf(coverage[end-1-left]);
        const float k=inside?.5f+d:.5f-d;
        coverage[end-1-left]=data[1]==4?1.f-k:k;
    }
}
// A small per-instance working set, indexed by the exact device contour
// relative to the scissor. Integer translations and ink changes can share
// the mask. A new scale, pixel phase or crop must match every vertex.
struct IconMask {
    U w,h,kind,count;
    float xy[256],alpha[4096];
};
static const float* iconMask(U clip,U left,U top,U w,U h){
    if(w*h>4096)return nullptr;
    static IconMask cache[4];
    static U next;
    auto data=(const U*)UI_clipData+clip;
    auto points=(const float*)(data+3);
    const U count=data[2];
    for(auto& icon:cache){
        if(icon.w!=w||icon.h!=h||icon.kind!=data[1]||icon.count!=count)continue;
        U j=0;
        for(;j<2*count;j+=2){
            if(icon.xy[j]!=points[j]-left||icon.xy[j+1]!=points[j+1]-top)break;
        }
        if(j==2*count)return icon.alpha;
    }
    auto& icon=cache[next++%4];
    icon.w=w;icon.h=h;icon.kind=data[1];icon.count=count;
    for(U j=0;j<2*count;j+=2){
        icon.xy[j]=points[j]-left;
        icon.xy[j+1]=points[j+1]-top;
    }
    for(U i=0;i<h;i++)polygonRow(clip,left,left+w,top+i+.5f,icon.alpha+i*w);
    return icon.alpha;
}
// The Web fragment kernel consumes the same 18 words as bay.hlsl.
static void fragments(MaterialKernel& fx,U index,U left,U top,U right,U bottom){
    const float* q=(const float*)UI_quad+18*index;
    float4 a={q[8],q[9],q[10],q[11]},z={q[12],q[13],q[14],q[15]};
    U slot=__builtin_bit_cast(U,q[17]);
    auto clips=(const U*)UI_clipData;
    U entry=clips[index],clip=entry&65535,brush=entry>>16;
    const bool polygon=clip&&clips[clip+1]>=3;
    const U parent=polygon?clips[clip]:clip;
    const float* mask=polygon?iconMask(clip,left,top,right-left,bottom-top):nullptr;
    // A rounded rectangle has full coverage at least one pixel inside
    // its contour. Bound an opaque span on each scanline. Leave the
    // fringe, fractional scissors and all masked fills to the SDF below.
    const bool rounded=!entry&&!slot&&q[16]>0.f;
    for(U y=top;y<bottom;y++){
        float v=(y+.5f-q[1])/(q[3]-q[1]);
        float t=lo(1.f,hi(0.f,v));
        float4 c=a*(1-t)+z*t;
        U* row=fx.image+y*fx.pitch;
        const float height=fx.intervalMask(y+.5f,q[5],q[7]);
        if(height<=0.f)continue;
        const float* alpha=mask?mask+(y-top)*(right-left):contourRow;
        if(polygon&&!mask)polygonRow(clip,left,right,y+.5f,contourRow);
        if(polygon&&!parent&&!brush&&!slot&&!q[16]&&c.w==1.f&&height==1.f){
            const U ink=fx.encode(c);
            for(U x=left;x<right;x++){
                const float k=alpha[x-left]*fx.intervalMask(x+.5f,q[4],q[6]);
                if(k==1.f)row[x]=ink;
                else if(k>0.f)row[x]=fx.encode(c*k+fx.channels(row[x])*((1.f-k)/255.f));
            }
            continue;
        }
        if(!entry&&!slot&&!q[16]&&c.w>=1&&height==1.f){
            U ink=fx.encode(c);
            const U start=left+(q[4]>float(left)),end=right-(q[6]<float(right));
            if(start<=end){
                for(U x=start;x<end;x++)row[x]=ink;
                if(start>left){
                    float k=fx.intervalMask(left+.5f,q[4],q[6]);
                    row[left]=fx.encode(c*k+fx.channels(row[left])*((1-k)/255.f));
                }
                if(end<right){
                    float k=fx.intervalMask(end+.5f,q[4],q[6]);
                    row[end]=fx.encode(c*k+fx.channels(row[end])*((1-k)/255.f));
                }
                continue;
            }
        }
        U first=right,last=right;
        if(rounded&&c.w==1.f&&height==1.f){
            const float edge=lo(y+.5f-q[1],q[3]-y-.5f);
            if(edge>=1.5f){
                const float inset=edge>=q[16]?1.5f:hi(1.5f,q[16]);
                const float l=hi(float(left),hi(q[0]+inset,q[4]));
                const float r=lo(float(right),lo(q[2]-inset,q[6]));
                if(r-l>=4.f){first=U(__builtin_ceilf(l));last=U(r);}
            }
        }
        for(U x=left;x<right;x++){
            if(x==first){
                const U ink=fx.encode(c);
                for(;x<last;x++)row[x]=ink;
                if(x==right)break;
            }
            float k=1;
            if((slot&0xff000000u)==0x04000000u)
                c=fx.bloomPaint(a,z,x+.5f,y+.5f,q[0],q[1],q[2],q[3],q[16],slot,clip);
            else if(slot&&slot<256)k=coverage(slot,(x+.5f-q[0])/(q[2]-q[0]),v);
            else if(slot||q[16]>0)k=fx.shapeMask(x+.5f-(q[0]+q[2])*.5f,y+.5f-(q[1]+q[3])*.5f,
                (q[2]-q[0])*.5f,(q[3]-q[1])*.5f,q[16],slot,x,y,float4{q[4],q[5],q[6],q[7]});
            k*=height*fx.intervalMask(x+.5f,q[4],q[6]);
            if(polygon)k*=parent?lo(alpha[x-left],fx.clipCoverage(parent,x,y)):alpha[x-left];
            else if(parent)k*=fx.clipCoverage(parent,x,y);
            if(k>0){
                float4 ink=brush?fx.waveInk(brush,x+.5f,y+.5f,c.w):c;
                row[x]=fx.encode(ink*k+fx.channels(row[x])*((1-ink.w*k)/255.f));
            }
        }
    }
}
API void write(U op){
    U start=(U(&__heap_base)+15)&~15u;
    U width=args[3],height=args[4],plane=width*height;
    if(!op){
        U pages=(start+plane*args[6]*4+65535)/65536,have=__builtin_wasm_memory_size(0);
        args[6]=pages>have&&__builtin_wasm_memory_grow(0,pages-have)==U(-1)?0:start;
        return;
    }
    U left=args[8],top=args[9],right=args[10],bottom=args[11],id=args[12],extra=args[13];
    auto output=(U*)start;
    auto pixels=output+plane;
    MaterialKernel fx{(const float*)UI_material,(const U*)UI_stops,pixels,width,height,width};
    if(op==1)return fragments(fx,id,left,top,right,bottom);
#ifndef BASIC_UI
    if(op>=2&&op<=5){
        fx.params+=id*121;fx.mesh+=extra;
        for(U y=top;y<bottom;y++)for(U x=left;x<right;x++){
            U i=y*width+x;
            if(op==2||op==3)pixels[i+(op-1)*plane]=fx.blurAt(x,y,op==3);
            else {
                U result=op==4?fx.compositeAt(x,y):fx.meshAt(x,y);
                pixels[i]=fx.maskedLayer(pixels[i],result,((const U*)UI_clipData)[16384+id],x,y);
            }
        }
        return;
    }
#endif
    for(U y=top;y<bottom;y++)for(U x=left;x<right;x++){
        U i=y*width+x;
        if(op==6)output[extra*plane+i]=output[id*plane+i];
        else if(op==7)pixels[i]=args[5];
        else if(op==8)output[i]=straight(pixels[i]);
    }
}
API U render(U size,U w,U h,U pw,U ph){
    args[0]=size;args[1]=w;args[2]=h;args[3]=pw;args[4]=ph;
#ifdef BASIC_UI
    args[7]=1;
#endif
    U out=runFrame();
    auto v=(const U*)UI_damage;
    args[20]=v[0];args[21]=v[1];args[22]=v[2]-v[0];args[23]=v[3]-v[1];
    return out;
}
