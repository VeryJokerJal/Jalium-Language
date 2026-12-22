// Freestanding, CPU-only WebAssembly. Build once for distribution.
// Premultiplied source-over in an sRGB byte surface, then convert to
// straight RGBA8 on export for ImageData (including transparent clears).
#include "../layers.hpp"
#include "../shaders/materials.inc"
// The freestanding binary has no imported libc or JavaScript callbacks.
extern "C" void* memset(void* p,int c,unsigned n){
    auto out=(volatile unsigned char*)p;
    for(unsigned i=0;i<n;++i)out[i]=c;
    return p;
}
extern "C" void* memcpy(void* p,const void* q,unsigned n){
    auto out=(volatile unsigned char*)p;
    auto in=(const unsigned char*)q;
    for(unsigned i=0;i<n;++i)out[i]=in[i];
    return p;
}
extern "C" int memcmp(const void* p,const void* q,unsigned n){
    auto a=(const unsigned char*)p,b=(const unsigned char*)q;
    for(unsigned i=0;i<n;++i)if(a[i]!=b[i])return int(a[i])-b[i];
    return 0;
}
using namespace ui;
#define API extern "C" __attribute__((visibility("default")))
static Byte font[atlasBytes],frame[frameLimit];
static U* pixels;
static U stride;
extern "C" Byte __heap_base;
API Byte* atlas(){return font;}
API Byte* batch(){return frame;}
static U pack(Color c){
    return U(c.r*255+.5f)|U(c.g*255+.5f)<<8|U(c.b*255+.5f)<<16|U(c.a*255+.5f)<<24;
}
static float mask(float x,float y) {
    x=x*512-.5f;y=y*512-.5f;
    int ix=int(x),iy=int(y);
    float u=x-ix,v=y-iy;
    auto at=[](int i,int j){return font[2048+int(hi(0,lo(511,j)))*512+int(hi(0,lo(511,i)))]/255.f;};
    return (1-v)*((1-u)*at(ix,iy)+u*at(ix+1,iy))+v*((1-u)*at(ix,iy+1)+u*at(ix+1,iy+1));
}
static U offsets[512],nodeCount;
API U* controls(){return offsets;}
API U controlCount(){return nodeCount;}
struct Display:Recording {
    U w,h;
    void node(const Byte* p){offsets[nodeCount++]=U(p-frame);}
    void clear(Color c){begin(w,h,c);}
    void draw(const Quad& q){append(q);}
    void effect(const Byte* op,Bounds b,Bounds clip,float sx,float sy){
#ifdef BASIC_UI
        ++num;
#else
        filter(op,b,clip,sx,sy);
#endif
    }
    void animate(){requested=true;}
};
static Display list;
static U damaged[4];
API U* damage(){return damaged;}
API U requested(){return list.requested;}
API void invalidate(){list.valid=false;}
struct CPU {
    Bounds region;
    void draw(const Quad& q){
        auto v=intersect(q.visible,region),b=q.box;
        if(empty(v))return;
        int left=int(__builtin_ceilf(v.l-.5f)),right=int(__builtin_ceilf(v.r-.5f));
        for(int y=int(__builtin_ceilf(v.t-.5f));y+.5f<v.b;++y){
            Color c=q.ink(y+.5f);
            U* row=pixels+y*stride;
            if(!q.slot&&!q.radius&&c.a>=1){
                U value=pack(c);
                for(int x=left;x<right;++x)row[x]=value;
                continue;
            }
            for(int x=left;x<right;++x){
                float k=1;
                if(q.slot)k=mask(q.u(x+.5f),q.v(y+.5f));
                if(q.radius){
                    float dx=hi(0,q.radius-lo(x+.5f-b.l,b.r-x-.5f));
                    float dy=hi(0,q.radius-lo(y+.5f-b.t,b.b-y-.5f));
                    k=sat(q.radius+.5f-__builtin_sqrtf(dx*dx+dy*dy));
                }
                if(!k)continue;
                U d=row[x];
                Color back{float(d&255),float(d>>8&255),float(d>>16&255),float(d>>24)};
                row[x]=pack(c*k+back*((1-c.a*k)/255));
            }
        }
    }
};
// Evaluate a mesh column once, then advance monotonically through its stops.
// This avoids a scan of the entire grid for every covered pixel.
static void meshColumns(const Layer& l,Bounds box){
    auto f=l.data;auto stops=list.mesh+l.first;
    MaterialKernel fx{f,stops,pixels,stride,list.h,stride};
    U columns=U(f[4]),rows=U(f[5]);
    float positions[32];
    float4 colors[32];
    for(U x=U(box.l);x<box.r;++x){
        float tx=sat((x+.5f-f[0])/f[2])*(columns-1);
        U col=U(tx)<columns-1?U(tx):columns-2;
        float u=tx-col;
        for(U j=0;j<rows;++j){
            U a=2*(col*rows+j),b=a+2*rows;
            positions[j]=(stops[a]*(1-u)+stops[b]*u)*(f[3]*.0001f);
            colors[j]=fx.blend4(fx.asColor(stops[a+1]),fx.asColor(stops[b+1]),u);
        }
        U start=0;
        for(U y=U(box.t);y<box.b;++y){
            float py=y+.5f-f[1];
            while(start+1<rows&&positions[start+1]<=py-.5f)++start;
            float4 c=colors[start];
            for(U j=start+1;j<rows&&positions[j-1]<=py+.5f;++j){
                float span=hi(1,positions[j]-positions[j-1]);
                float k=sat(.5f+(py-.5f*(positions[j]+positions[j-1]))/span);
                c=fx.blend4(c,colors[j],k);
            }
            float noise=fx.grain(x,y,9u)*f[6]*c.w;
            c.x=lo(c.w,c.x+noise);c.y=lo(c.w,c.y+noise);c.z=lo(c.w,c.z+noise);
            auto& dst=pixels[y*stride+x];
            if(c.w<1)c+=fx.decode(dst)*(1-c.w);
            dst=fx.encode(c);
        }
    }
}
// Accumulate all four channels with the device-independent 16-bit weights.
using Lanes=U __attribute__((ext_vector_type(4)));
using Bytes=Byte __attribute__((ext_vector_type(4)));
static inline Lanes unpack(U v){return __builtin_convertvector(__builtin_bit_cast(Bytes,v),Lanes);}
static void blur(const MaterialKernel& fx,Bounds box,bool vertical){
    if(empty(box))return;
    auto f=fx.params;
    U plane=list.h*stride;
    const U* source=pixels+(vertical?plane:0);
    U* target=pixels+(vertical?2*plane:plane);
    U taps=U(f[34]),step=U(f[33]),span=vertical?list.h:stride;
    U weights[65];
    for(U k=0;k<=taps;++k)weights[k]=U(f[56+k]);
    U pitch=vertical?stride:1;
    for(U y=U(box.t);y<box.b;++y)for(U x=U(box.l);x<box.r;++x){
        U i=y*stride+x,pos=vertical?y:x;
        if(!taps){target[i]=source[i];continue;}
        if(f[8]==3.f||pos<taps*step||pos+taps*step>=span){
            auto generic=fx;
            target[i]=generic.blurAt(x,y,vertical);
            continue;
        }
        Lanes sum=unpack(source[i])*weights[0]+32768u;
        for(U k=1;k<=taps;++k){
            U d=k*step*pitch;
            sum+=(unpack(source[i-d])+unpack(source[i+d]))*weights[k];
        }
        target[i]=__builtin_bit_cast(U,__builtin_convertvector(sum>>16,Bytes));
    }
}
struct BlurCache {
    Bounds valid;
    float weights[65],step,type;
    void prepare(MaterialKernel fx,const Region& r){
        // A translated lens on a stationary mesh reuses the overlap. Never
        // cache a capture of a dynamic sibling or a layer over other quads.
        auto f=fx.params;
        if(type!=f[8]||step!=f[33]||__builtin_memcmp(weights,f+56,sizeof weights)){
            valid={};type=f[8];step=f[33];
            __builtin_memcpy(weights,f+56,sizeof weights);
        }
        U plane=stride*list.h;
        U* saved=pixels+4*plane;
        U* current=pixels+2*plane;
        auto band=[&](Bounds b){
            if(empty(b))return;
            Bounds h={hi(r.horizontal.l,b.l-1),hi(r.horizontal.t,b.t-f[32]),
                      lo(r.horizontal.r,b.r+1),lo(r.horizontal.b,b.b+f[32])};
            blur(fx,h,false);blur(fx,b,true);
            for(U y=U(b.t);y<b.b;++y)for(U x=U(b.l);x<b.r;++x)
                saved[y*stride+x]=current[y*stride+x];
        };
        auto v=r.vertical,common=intersect(valid,v);
        if(empty(common))band(v);
        else {
            for(U y=U(common.t);y<common.b;++y)for(U x=U(common.l);x<common.r;++x)
                current[y*stride+x]=saved[y*stride+x];
            band({v.l,v.t,v.r,common.t});band({v.l,common.b,v.r,v.b});
            band({v.l,common.t,common.l,common.b});band({common.r,common.t,v.r,common.b});
        }
        valid=v;
    }
};
static BlurCache cacheBlur;
static void apply(U i,bool reuse){
    const auto& r=list.regions[i];
    if(empty(r.output))return;
    MaterialKernel fx{list.layers[i].data,list.mesh+list.layers[i].first,pixels,stride,list.h,stride};
    if(list.layers[i].length){
        meshColumns(list.layers[i],r.output);
        return;
    }
    if(reuse)cacheBlur.prepare(fx,r);
    else{blur(fx,r.horizontal,false);blur(fx,r.vertical,true);}
    for(U y=U(r.output.t);y<r.output.b;++y)
        for(U x=U(r.output.l);x<r.output.r;++x)
            pixels[y*stride+x]=fx.compositeAt(x,y);
}
static U straight(U v){
    U a=v>>24;
    if(!a||a==255)return v;
    return (v&255)*255/a|((v>>8&255)*255/a)<<8|((v>>16&255)*255/a)<<16|a<<24;
}
API U* render(U size,U w,U h,U pw,U ph) {
    nodeCount=0;list.w=pw;list.h=ph;
    if(!replay(list,frame,size,font,w,h,pw,ph)){list.valid=false;return nullptr;}
#ifdef BASIC_UI
    if(list.num){list.valid=false;return nullptr;}
#endif
    list.finish();
    U start=(U(&__heap_base)+15)&~15u;
    // The committed frame is always first, so adding/removing a filter does
    // not invalidate unchanged output. Only filtered scenes need blur planes.
    static bool cached=false;
#ifdef BASIC_UI
    constexpr bool cache=false,reuse=false;
#else
    bool cache=list.num&&list.layers[0].length&&!list.layers[0].index&&pw*ph<=4194304;
    if(!cache||list.baseChanged)cached=false;
    bool reuse=cache&&list.num>1&&!list.layers[1].index&&list.layers[1].data[8]<=4;
    if(!reuse||!cached)cacheBlur.valid={};
#endif
    U pages=(start+pw*ph*(reuse?24:cache?20:list.num?16:8)+65535)/65536;
    U have=__builtin_wasm_memory_size(0);
    if(pages>have&&__builtin_wasm_memory_grow(0,pages-have)==U(-1)){list.valid=false;return nullptr;}
    U* output=(U*)start;
    pixels=output+pw*ph;stride=pw;
    auto v=list.dirty;
    damaged[0]=damaged[1]=damaged[2]=damaged[3]=0;
    if(empty(v))return output;
    damaged[0]=U(v.l);damaged[1]=U(v.t);damaged[2]=U(v.r-v.l);damaged[3]=U(v.b-v.t);
    auto work=list.initial;
    U value=pack(list.background);
    if(cache){
        U* base=pixels+3*pw*ph;
        if(!cached){
            for(U i=0;i<pw*ph;i++)pixels[i]=value;
            meshColumns(list.layers[0],list.layers[0].visible);
            for(U i=0;i<pw*ph;i++)base[i]=pixels[i];
            cached=true;
        }else{
            for(U y=U(work.t);y<work.b;++y)
                for(U x=U(work.l);x<work.r;++x)pixels[y*pw+x]=base[y*pw+x];
        }
    }else{
        for(U y=U(work.t);y<work.b;++y)
            for(U x=U(work.l);x<work.r;++x)pixels[y*pw+x]=value;
    }
    CPU cpu{work};
    U at=0;
#ifndef BASIC_UI
    for(U i=cache?1:0;i<list.num;++i){
        while(at<list.layers[i].index)cpu.draw(list.quads[at++]);
        apply(i,reuse&&i==1);
    }
#endif
    while(at<list.count)cpu.draw(list.quads[at++]);
    bool opaque=(word(frame+12)>>24)==255;
    for(U y=U(v.t);y<v.b;++y)for(U x=U(v.l);x<v.r;++x){
        U i=y*pw+x;
        output[i]=opaque?pixels[i]:straight(pixels[i]);
    }
    return output;
}
