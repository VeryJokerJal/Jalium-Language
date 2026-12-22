// Device-space capture bounds and kernel constants are computed once per
// layer on the host. The same recorder is also used in freestanding Wasm.
#pragma once
#include "scene.hpp"
namespace ui {
inline float magnitude(float x){return x<0?-x:x;}
inline float sine(float degrees){
    // Fold to [-pi/2,pi/2] and use an odd polynomial on that interval.
    float x=degrees>180?degrees-360:degrees;
    if(x>90)x=180-x;
    if(x< -90)x=-180-x;
    x*=.01745329252f;
    float t=x*x;
    return x*(1+t*(-1.f/6+t*(1.f/120+t*(-1.f/5040+t*(1.f/362880-t/39916800)))));
}
inline float gaussian(float x){
    // exp(-x*x/2), used only when setting up normalized filter weights.
    float z=1.f+x*x/512;
    for(int i=0;i<8;++i)z*=z;
    return 1.f/z;
}
inline bool empty(Bounds b){return b.l>=b.r||b.t>=b.b;}
inline Bounds join(Bounds a,Bounds b){
    if(empty(a))return b;
    if(empty(b))return a;
    return {lo(a.l,b.l),lo(a.t,b.t),hi(a.r,b.r),hi(a.b,b.b)};
}
inline Bounds expand(Bounds b,float n){
    return empty(b)?Bounds{}:Bounds{b.l-n,b.t-n,b.r+n,b.b+n};
}
inline Bounds grid(Bounds b){
    if(empty(b))return {};
    return {__builtin_floorf(b.l),__builtin_floorf(b.t),__builtin_ceilf(b.r),__builtin_ceilf(b.b)};
}
struct Layer {
    U index; // All preceding quads have been drawn when this layer reads its input.
    Bounds visible;
    U first,length;
    float data[121];
    float bend()const{
        return data[8]==4?__builtin_ceilf(data[24]*(1+data[25]))+2:
            data[8]==3&&data[32]>0.f?1:0;
    }
    float reach()const{return data[8]==5?0:bend()+data[32];}
};
inline Layer layer(U index,const Byte* op,Bounds box,Bounds clip,float sx,float sy){
    Layer result{};
    result.index=index;
    float* f=result.data;
    auto get=[&](U i){return word(op+32+4*i);};
    auto scaled=[&](U i){return get(i)/1000.f;};
    float unit=lo(sx,sy);
    f[0]=(box.l+box.r)/2; f[1]=(box.t+box.b)/2;
    f[2]=(box.r-box.l)/2; f[3]=(box.b-box.t)/2;
    f[4]=lo(word(op+28)*unit,lo(f[2],f[3]));
    f[5]=sine((get(20)+90)%360); f[6]=sine(get(20)); f[7]=get(16);
    f[8]=word(op+24); f[9]=scaled(0); f[10]=scaled(2);
    f[11]=scaled(3); f[12]=scaled(4); f[13]=scaled(5);
    f[14]=sine((get(6)+90)%360); f[15]=sine(get(6));
    f[16]=scaled(7);f[17]=scaled(8);f[18]=scaled(9);f[19]=scaled(10);
    U tint=word(op+20);
    f[20]=(tint>>16&255)/255.f; f[21]=(tint>>8&255)/255.f;
    f[22]=(tint&255)/255.f; f[23]=(tint>>24)/255.f;
    f[24]=get(11)*unit; f[25]=scaled(12);
    f[26]=get(13)==65535?-1:get(13)*sx; f[27]=get(14)==65535?-1:get(14)*sy;
    f[28]=scaled(15); f[29]=get(17)*unit;
    __builtin_memcpy(f+30,op+32+18*4,4);
    f[31]=get(19); f[35]=unit;
    for(U i=0;i<get(19);++i){
        const U at=22+i*5;
        float* n=f+36+i*5;
        n[2]=get(at+2)*sx/2;n[3]=get(at+3)*sy/2;
        n[0]=get(at)*sx+n[2];n[1]=get(at+1)*sy+n[3];
        n[4]=lo(get(at+4)*unit,lo(n[2],n[3]));
    }
    // Exact taps for normal sizes. Limit very wide kernels to 129 samples.
    U radius=U(lo(512,__builtin_ceilf(get(1)*unit)));
    U step=(radius+63)/64;
    if(!step)step=1;
    U taps=radius/step;
    f[32]=float(radius); f[33]=float(step); f[34]=float(taps);
    // The reference uses the kernel extent as a lower bound on sigma.
    float sigma=hi(hi(.5f,radius/3.f),scaled(21)*unit);
    float total=0;
    for(U i=0;i<=taps;++i){
        float k=f[8]==2?1:gaussian(float(i*step)/sigma);
        f[56+i]=k;
        total+=i?2*k:k;
    }
    // One fixed-point kernel for all devices. Keep the DC gain exact by
    // assigning the symmetric rounding remainder to the center sample.
    U center=65536;
    for(U i=1;i<=taps;++i){
        U weight=U((f[56+i]/total)*65536.f+.5f);
        f[56+i]=float(weight);
        center-=2*weight;
    }
    f[56]=float(center);
    float dx=magnitude(f[5])*f[2]+magnitude(f[6])*f[3];
    float dy=magnitude(f[5])*f[3]+magnitude(f[6])*f[2];
    float halo=f[8]==5?f[32]:f[8]==4?hi(28*unit,f[31]?f[29]:0):0;
    result.visible=intersect(expand({f[0]-dx,f[1]-dy,f[0]+dx,f[1]+dy},halo+.5f),clip);
    // Fractional clips use pixel centers, exactly as in the quad rasterizer.
    auto edge=[](float x){return __builtin_ceilf(x-.5f);};
    auto v=result.visible;
    result.visible={edge(v.l),edge(v.t),edge(v.r),edge(v.b)};
    return result;
}
struct Region {
    Bounds output,horizontal,vertical;
};
struct Recording {
    Quad quads[16384];
    Layer layers[32];
    Region regions[32];
    U mesh[frameLimit/4],used=0,oldUsed=0;
    Bounds dirty,initial,screen;
    Color background;
    U count=0,num=0,oldCount=0,oldNum=0,width=0,height=0;
    bool requested=false,valid=false,baseChanged=false;
    void begin(U w,U h,Color c){
        oldCount=count;oldNum=num;oldUsed=used;count=num=used=0;
        screen={0,0,float(w),float(h)};
        dirty=!valid||w!=width||h!=height||__builtin_memcmp(&background,&c,sizeof(c))?screen:Bounds{};
        baseChanged=!empty(dirty);
        width=w;height=h;background=c;requested=false;valid=false;
    }
    void append(const Quad& q){
        auto& dst=quads[count];
        if(count>=oldCount||__builtin_memcmp(&dst,&q,sizeof q)){
            if(count<oldCount)dirty=join(dirty,dst.visible);
            dirty=join(dirty,q.visible);
            dst=q;
        }
        ++count;
    }
    void filter(const Byte* op,Bounds b,Bounds clip,float sx,float sy){
        Layer next{};
        if(word(op)==9){
            next.index=count;
            auto& f=next.data;
            f[0]=b.l;f[1]=b.t;f[2]=b.r-b.l;f[3]=b.b-b.t;
            f[4]=word(op+20);f[5]=word(op+24);f[6]=word(op+28)/1000.f;f[8]=6;
            auto v=intersect(b,clip);
            auto edge=[](float x){return __builtin_ceilf(x-.5f);};
            next.visible={edge(v.l),edge(v.t),edge(v.r),edge(v.b)};
            next.first=used;next.length=2*U(f[4])*U(f[5]);
            // Payloads are disjoint parts of a single frameLimit byte packet.
            U bytes=4*next.length;
            if(used+next.length>oldUsed||__builtin_memcmp(mesh+used,op+32,bytes)){
                if(!num)baseChanged=true;
                dirty=join(dirty,next.visible);
                __builtin_memcpy(mesh+used,op+32,bytes);
            }
            used+=next.length;
        }else next=layer(count,op,b,clip,sx,sy);
        auto& dst=layers[num];
        if(num>=oldNum||__builtin_memcmp(&dst,&next,sizeof next)){
            if(!num)baseChanged=true;
            if(num<oldNum)dirty=join(dirty,dst.visible);
            dirty=join(dirty,next.visible);
            dst=next;
        }
        ++num;
    }
    void finish(){
        for(U i=count;i<oldCount;i++)dirty=join(dirty,quads[i].visible);
        for(U i=num;i<oldNum;i++)dirty=join(dirty,layers[i].visible);
        dirty=intersect(grid(dirty),screen);
        // A change can propagate forward through several nested captures.
        for(U i=0;i<num;++i){
            auto& l=layers[i];
            dirty=join(dirty,intersect(l.visible,expand(dirty,l.reach())));
        }
        // Walk backward for source dependencies. Scratch pixels outside a
        // pass's output are never read unless that pass was asked to fill them.
        initial=dirty;
        for(U i=num;i-->0;){
            auto& l=layers[i];auto& r=regions[i];
            r.output=intersect(l.visible,initial);
            if(empty(r.output)||l.data[8]>=5){r.horizontal=r.vertical={};continue;}
            if(l.data[8]==3){
                r.vertical=r.output;
                r.horizontal=intersect(screen,expand(r.output,l.data[32]));
                r.horizontal.l=hi(0,r.output.l-l.bend());r.horizontal.r=lo(screen.r,r.output.r+l.bend());
                initial=join(initial,intersect(screen,expand(r.output,l.reach())));
                continue;
            }
            r.vertical=intersect(screen,expand(r.output,l.bend()));
            r.horizontal=intersect(screen,expand(r.vertical,l.data[32]));
            r.horizontal.l=r.vertical.l;r.horizontal.r=r.vertical.r;
            initial=join(initial,intersect(screen,expand(r.vertical,l.data[32])));
        }
        valid=true;
    }
};
}
