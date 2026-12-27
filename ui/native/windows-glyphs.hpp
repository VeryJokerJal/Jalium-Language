// DirectWrite supplies shaping and grayscale or subpixel coverage. All compositing,
// clipping and presentation are performed by the D3D12 graphics queue.
#pragma once
#include <dwrite_2.h>
#include <unordered_map>
#include <cmath>

static ComPtr<IDWriteFactory2> textFactory(){
    ComPtr<IDWriteFactory2> factory;
    check(DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED,__uuidof(IDWriteFactory2),
        reinterpret_cast<IUnknown**>(factory.GetAddressOf())));
    return factory;
}
enum class TextMask : U { gray, rgb, bgr };
static ComPtr<IDWriteGlyphRunAnalysis> coverage(IDWriteFactory2* writer,const DWRITE_GLYPH_RUN& run,
                                               const DWRITE_MATRIX& matrix,DWRITE_MEASURING_MODE mode,TextMask mask){
    ComPtr<IDWriteGlyphRunAnalysis> result;
    // The atlas has integral texel bounds. Subpixel translation on both
    // axes belongs to coverage, as does any visual-only caption scaling.
    check(writer->CreateGlyphRunAnalysis(&run,&matrix,
        DWRITE_RENDERING_MODE_NATURAL_SYMMETRIC,
        mode,DWRITE_GRID_FIT_MODE_DISABLED,mask==TextMask::gray?
            DWRITE_TEXT_ANTIALIAS_MODE_GRAYSCALE:DWRITE_TEXT_ANTIALIAS_MODE_CLEARTYPE,0,0,&result));
    return result;
}

// Layouts retain their drawing effects. Colours never own a GPU resource.
struct TextInk final : IUnknown {
    ULONG refs=1;
    U rgb;
    explicit TextInk(U value):rgb(value){}
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid,void** out)override{
        if(!out)return E_POINTER;
        *out=nullptr;
        if(iid!=IID_IUnknown)return E_NOINTERFACE;
        *out=this;AddRef();return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef()override{return ++refs;}
    ULONG STDMETHODCALLTYPE Release()override{
        auto n=--refs;
        if(!n)delete this;
        return n;
    }
};

struct GlyphAtlas {
    // Each upload replaces only texels changed since the preceding batch.
    // If a frame fills the atlas, finish drawing those instances *before*
    // replacing their masks on the same queue. No CPU/GPU wait is needed.
    static constexpr U side=2048;
    struct Batch {U end,x,y,width,height,pitch,offset;};
    std::vector<Batch> batches;
    std::vector<ui::Quad> quads;
    std::vector<ui::Byte> uploads;
    std::vector<ui::Byte> pixels=std::vector<ui::Byte>(side*side);
    std::vector<ui::Byte> scratch;
    UINT64 generation=1;
    U x=0,y=0,row=0,l=side,t=side,r=0,b=0;
    struct Glyph {LONG left,top;U w,h,slot;};
    struct Key {
        IDWriteFontFace* face;
        float em;
        U code;
        float x,y,sx,sy;
        bool operator==(const Key& other)const{
            return face==other.face&&em==other.em&&code==other.code&&
                   x==other.x&&y==other.y&&sx==other.sx&&sy==other.sy;
        }
    };
    struct Hash {
        size_t operator()(const Key& k)const{
            auto h=(uintptr_t(k.face)>>4)^(U(k.em*64)*0x9e3779b1u)^(k.code*0x85ebca6bu);
            for(float v:{k.x,k.y,k.sx,k.sy})h=(h^std::hash<float>{}(v))*0x9e3779b1u;
            return h;
        }
    };
    std::unordered_map<Key,Glyph,Hash> glyphs;
    // Keep identity stable even when the last layout for a font is discarded.
    std::unordered_map<IDWriteFontFace*,ComPtr<IDWriteFontFace>> faces;
    void begin(){
        batches.clear();quads.clear();uploads.clear();
    }
    void seal(){
        U first=batches.empty()?0:batches.back().end;
        if(r==0&&first==quads.size())return;
        U pitch=r?(r-l+255)&~255u:0,rows=r?b-t:0;
        U offset=(U(uploads.size())+511)&~511u;
        if(offset+pitch*rows>64*1024*1024)throw E_OUTOFMEMORY;
        batches.push_back({U(quads.size()),l,t,r?r-l:0,rows,pitch,offset});
        if(!r)return;
        uploads.resize(offset+pitch*rows);
        for(U i=0;i<rows;i++)
            memcpy(uploads.data()+offset+i*pitch,pixels.data()+(i+t)*side+l,r-l);
        l=t=side;r=b=0;
    }
    static constexpr U subpixel=0x20000000u;
    Glyph lookup(IDWriteFactory2* writer,const DWRITE_GLYPH_RUN& run,U i,DWRITE_MEASURING_MODE mode,
                 const DWRITE_MATRIX& matrix,TextMask mask){
        Key key{run.fontFace,run.fontEmSize,U(run.glyphIndices[i])|(U(mode)<<19)|
            (U(run.isSideways!=0)<<21)|(U(mask)<<22),matrix.dx,matrix.dy,matrix.m11,matrix.m22};
        auto it=glyphs.find(key);
        if(it!=glyphs.end())return it->second;
        // Shape first. Rasterize one already positioned, left-origin glyph,
        // independent of the run's direction and neighbours.
        float advance=0;
        DWRITE_GLYPH_RUN single{run.fontFace,run.fontEmSize,1,run.glyphIndices+i,&advance,nullptr,run.isSideways,0};
        auto analysis=coverage(writer,single,matrix,mode,mask);
        bool lcd=mask!=TextMask::gray;
        auto texture=lcd?DWRITE_TEXTURE_CLEARTYPE_3x1:DWRITE_TEXTURE_ALIASED_1x1;
        RECT box{};
        check(analysis->GetAlphaTextureBounds(texture,&box));
        U w=box.right-box.left,h=box.bottom-box.top;
        // Keep the R8 atlas and dirty-rectangle uploads. One LCD pixel
        // occupies three adjacent texels, but still one screen pixel.
        if(lcd&&w>(side-2)/3)return lookup(writer,run,i,mode,matrix,TextMask::gray);
        U bytes=lcd?w*3:w;
        if(bytes>side-2||h>side-2)throw E_OUTOFMEMORY;
        if(x+bytes+2>side){x=0;y+=row;row=0;}
        if(y+h+2>side||glyphs.size()>=65536){
            seal();glyphs.clear();faces.clear();++generation;
            x=y=row=0;
        }
        Glyph glyph{box.left,box.top,w,h,0};
        if(w&&h){
            scratch.resize(bytes*h);
            check(analysis->CreateAlphaTexture(texture,&box,scratch.data(),bytes*h));
            // Compensate once for the loss of stroke weight on antialiased
            // edges. Preserve both empty pixels and fully covered interiors.
            for(auto& a:scratch)a=ui::Byte(a+(a*(255-a)+320)/640);
            if(lcd)for(U j=0;j<bytes*h;j+=3){
                auto p=scratch.data()+j;
                if(mask==TextMask::bgr)std::swap(p[0],p[2]);
                // Bound colour fringes on high-contrast stems. Mix toward
                // local luminance without sampling any neighbouring pixel.
                int gray=(p[0]+2*p[1]+p[2]+2)/4;
                for(int k=0;k<3;++k)p[k]=ui::Byte((p[k]+gray+1)/2);
            }
            for(U j=0;j<h+2;j++){
                auto line=pixels.data()+(y+j)*side+x;
                if(j==0||j==h+1)memset(line,0,bytes+2);
                else{
                    line[0]=line[bytes+1]=0;
                    memcpy(line+1,scratch.data()+(j-1)*bytes,bytes);
                }
            }
            l=std::min(l,x);t=std::min(t,y);r=std::max(r,x+bytes+2);b=std::max(b,y+h+2);
            glyph.slot=0x80000000u|(lcd?subpixel:0)|((y+1)<<16)|(x+1);
            x+=bytes+2;row=std::max(row,h+2);
        }
        faces.try_emplace(run.fontFace,run.fontFace);
        glyphs.emplace(key,glyph);
        return glyph;
    }
    // The legacy JUI1 system-font atlas is always single-channel.
    ui::Byte sample(const ui::Quad& q,int px,int py)const{
        if(px<q.box.l||py<q.box.t||px>=q.box.r||py>=q.box.b||q.slot&subpixel)return 0;
        U sx=(q.slot&65535)+U(px-q.box.l),sy=((q.slot>>16)&0x1fff)+U(py-q.box.t);
        return pixels[sy*side+sx];
    }
};

// A synchronous visitor owned by WindowText. Layout::Draw does not retain it.
struct TextRenderer : IDWriteTextRenderer {
    ComPtr<IDWriteFactory2> writer=textFactory();
    GlyphAtlas atlas;
    TextMask mask=TextMask::gray;
    ui::Bounds clip{};
    float stretchX=1,stretchY=1,midX=0,midY=0,moveX=0,moveY=0;
    ui::Color foreground{};
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid,void** out)override{
        if(!out)return E_POINTER;
        *out=nullptr;
        if(iid!=IID_IUnknown&&iid!=__uuidof(IDWriteTextRenderer)&&iid!=__uuidof(IDWritePixelSnapping))return E_NOINTERFACE;
        *out=static_cast<IDWriteTextRenderer*>(this);AddRef();return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef()override{return 2;}
    ULONG STDMETHODCALLTYPE Release()override{return 1;}
    HRESULT STDMETHODCALLTYPE IsPixelSnappingDisabled(void*,BOOL* disabled)override{*disabled=TRUE;return S_OK;}
    HRESULT STDMETHODCALLTYPE GetCurrentTransform(void*,DWRITE_MATRIX* matrix)override{*matrix={1,0,0,1,0,0};return S_OK;}
    HRESULT STDMETHODCALLTYPE GetPixelsPerDip(void*,FLOAT* dpi)override{*dpi=1;return S_OK;}
    // JUI1 exposes neither underline nor strikethrough layout attributes.
    HRESULT STDMETHODCALLTYPE DrawUnderline(void*,float,float,const DWRITE_UNDERLINE*,IUnknown*)override{return S_OK;}
    HRESULT STDMETHODCALLTYPE DrawStrikethrough(void*,float,float,const DWRITE_STRIKETHROUGH*,IUnknown*)override{return S_OK;}
    HRESULT STDMETHODCALLTYPE DrawInlineObject(void* ctx,float x,float y,IDWriteInlineObject* object,
                                                BOOL side,BOOL rtl,IUnknown* effect)override{
        return object->Draw(ctx,this,x,y,side,rtl,effect); // trimming sign
    }
    static ui::Color color(U rgb,float opacity=1){
        return ui::color(rgb|0xff000000u)*opacity;
    }
    void emit(ui::Bounds box,ui::Color ink,float radius,U slot){
        bool shape=(slot&0xc0000000u)==0x40000000u;
        float pad=shape&&(radius>0||(slot&0xffffu)!=0)?1.f:0.f;
        auto visible=ui::intersect({box.l-pad,box.t-pad,box.r+pad,box.b+pad},clip);
        if(visible.l<visible.r&&visible.t<visible.b)atlas.quads.push_back({box,visible,ink,ink,radius,slot});
    }
    void shape(ui::Bounds box,float radius,ui::Color ink,float stroke=0){
        emit(box,ink,radius,0x40000000u|U(stroke*256+.5f));
    }
    HRESULT STDMETHODCALLTYPE DrawGlyphRun(void*,float x,float y,DWRITE_MEASURING_MODE mode,
            const DWRITE_GLYPH_RUN* run,const DWRITE_GLYPH_RUN_DESCRIPTION*,IUnknown* effect)override{
        try{
            auto ink=effect?color(static_cast<TextInk*>(effect)->rgb,foreground.a):foreground;
            bool rtl=(run->bidiLevel&1)!=0;
            for(U i=0;i<run->glyphCount;i++){
                float advance=run->glyphAdvances[i];
                auto offset=run->glyphOffsets?run->glyphOffsets[i]:DWRITE_GLYPH_OFFSET{};
                float pen=rtl?x-advance-offset.advanceOffset:x+offset.advanceOffset;
                x+=rtl?-advance:advance;
                auto baseline=y-offset.ascenderOffset;
                pen+=(pen-midX)*(stretchX-1)+moveX;
                baseline+=(baseline-midY)*(stretchY-1)+moveY;
                if(pen+2*run->fontEmSize*stretchX<clip.l||pen-2*run->fontEmSize*stretchX>clip.r)continue;
                float u=std::floor(pen),v=std::floor(baseline);
                DWRITE_MATRIX matrix{stretchX,0,0,stretchY,pen-u,baseline-v};
                auto g=atlas.lookup(writer.Get(),*run,i,mode,matrix,mask);
                if(!g.slot)continue;
                float l=u+g.left,t=v+g.top;
                emit({l,t,l+g.w,t+g.h},ink,0,g.slot);
            }
            return S_OK;
        }catch(HRESULT hr){return hr;}catch(...){return E_OUTOFMEMORY;}
    }
};
