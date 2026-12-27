// Native HWNDs are only focus, IME and accessibility providers.
#pragma once
#include "windows-glyphs.hpp"
#include <map>
#include <tuple>
#include "code-runs.hpp"

static std::wstring wide(const std::string&);
static const wchar_t* controlFace();
static bool sizing=false;
static HWND hotControl=nullptr;
static bool overlayDirty=false;

// A launch preference is useful for testing an existing application.
// An explicit Window setting always wins. Never change system smoothing.
static TextMask lcdMask=TextMask::rgb;
static void updateTextOrientation(){
    UINT orientation=0;
    bool bgr=SystemParametersInfoW(SPI_GETFONTSMOOTHINGORIENTATION,0,&orientation,0)&&
        orientation==FE_FONTSMOOTHINGORIENTATIONBGR;
    lcdMask=bgr?TextMask::bgr:TextMask::rgb;
}
static TextMask textMask(U mode){
    static const bool preferLCD=[]{
        wchar_t value[24]{};
        DWORD n=GetEnvironmentVariableW(L"JALIUM_TEXT_RENDERING",value,24);
        return n&&n<24&&!_wcsicmp(value,L"cleartype");
    }();
    return (mode==2||(mode==0&&preferLCD))?lcdMask:TextMask::gray;
}

// No focus, IME or control messages may run on the graphics thread.
struct TextInput {
    U dpi{},focused{},hovered{};
    DWORD first{},last{},scroll{};
    bool pressed{},keyboardFocus{},resizing{};
    TextMask mask=TextMask::gray;
    bool operator==(const TextInput& o)const{
        return dpi==o.dpi&&focused==o.focused&&hovered==o.hovered&&first==o.first&&last==o.last&&
            scroll==o.scroll&&pressed==o.pressed&&keyboardFocus==o.keyboardFocus&&resizing==o.resizing&&mask==o.mask;
    }
};
// A single-line EDIT can report line zero even after scrolling far into
// the text. Ask its hit tester at the actual formatting margin, then map
// that nearby UTF-16 index back to pixels. The small signed residual keeps
// partly visible characters aligned without measuring a long prefix in GDI.
static DWORD editViewport(HWND h){
    const int length=GetWindowTextLengthW(h);
    if(length<=0)return 0;
    const int left=LOWORD(SendMessageW(h,EM_GETMARGINS,0,0));
    const auto hit=SendMessageW(h,EM_CHARFROMPOS,0,MAKELPARAM(left,1));
    if(hit==-1)return 0;
    const int index=std::min<int>(LOWORD(hit),length-1);
    const auto pos=SendMessageW(h,EM_POSFROMCHAR,index,0);
    const int delta=pos==-1?0:std::clamp(int(SHORT(LOWORD(pos)))-left,-32768,32767);
    return MAKELONG(index,delta);
}
static TextInput captureInput(U dpi,TextMask mask){
    TextInput input{};
    input.mask=mask;
    input.dpi=dpi;input.resizing=sizing;input.keyboardFocus=keyboard;
    input.hovered=hotControl&&!sizing?GetDlgCtrlID(hotControl):0;
    if(auto h=GetFocus()){
        input.focused=GetDlgCtrlID(h);
        if(input.focused){
            wchar_t type[16]{};
            GetClassNameW(h,type,16);
            if(!_wcsicmp(type,L"EDIT")){
                SendMessageW(h,EM_GETSEL,(WPARAM)&input.first,(LPARAM)&input.last);
                input.scroll=editViewport(h);
            }else input.pressed=bool(SendMessageW(h,BM_GETSTATE,0,0)&BST_PUSHED);
        }
    }
    return input;
}

// Measurement runs on the scene owner and rendering on the device worker.
// Use identical font fallback, stretch, locale and weight on both threads.
static U textFamily(U role,U flags,const std::wstring& text){
    if(role==2&&(flags&128))return 1;
    if(text.size()==1&&text[0]>=0x2000&&text[0]<0x2e80)return 2;
    if(std::any_of(text.begin(),text.end(),[](wchar_t ch){return ch>=0x3000&&ch<=0x9fff;}))return 3;
    return 0;
}
static ComPtr<IDWriteTextFormat> makeFont(IDWriteFactory2* writer,U family,U role,U flags,float size){
    const wchar_t* face=family==1?L"Consolas":family==2?L"Segoe UI Symbol":family==3?controlFace():L"Segoe UI";
    ComPtr<IDWriteTextFormat> font;
    check(writer->CreateTextFormat(face,nullptr,(flags&16)?DWRITE_FONT_WEIGHT_SEMI_BOLD:DWRITE_FONT_WEIGHT_NORMAL,
        role==2&&(flags&32)?DWRITE_FONT_STYLE_ITALIC:DWRITE_FONT_STYLE_NORMAL,
        DWRITE_FONT_STRETCH_NORMAL,size,L"zh-CN",&font));
    check(font->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP));
    return font;
}
static U measureLine(U role,U flags,U size,const std::string& name){
    auto text=wide(name);
    auto writer=textFactory();
    auto font=makeFont(writer.Get(),textFamily(role,flags,text),role,flags,float(size));
    ComPtr<IDWriteTextLayout> line;
    check(writer->CreateTextLayout(text.data(),UINT(text.size()),font.Get(),1048576.f,1048576.f,&line));
    DWRITE_TEXT_METRICS m{};
    check(line->GetMetrics(&m));
    // Overhangs are relative to the layout rectangle, not the advances.
    check(line->SetMaxWidth(m.widthIncludingTrailingWhitespace));
    check(line->SetMaxHeight(m.height));
    DWRITE_OVERHANG_METRICS ink{};
    check(line->GetOverhangMetrics(&ink));
    float w=m.widthIncludingTrailingWhitespace+std::max(0.f,ink.left)+std::max(0.f,ink.right);
    float h=m.height+std::max(0.f,ink.top)+std::max(0.f,ink.bottom);
    auto extent=[](float n){return U(std::clamp(std::ceil(n),1.f,65535.f));};
    return extent(w)|(extent(h)<<16);
}

struct WindowText : TextRenderer {
    struct Line {
        ComPtr<IDWriteTextLayout> layout;
        std::string text,colors;
        U style=0;
        float size=0,naturalWidth=0,leading=0;
        bool live=false;
        UINT64 used=0;
        // Cache relative, unclipped glyphs. Reuse them when a row moves or
        // grows without crossing its trimming boundary.
        struct Mark {ui::Bounds box;ui::Color ink;U slot;};
        std::vector<Mark> marks;
        UINT64 generation=0;
        float fractionX=0,fractionY=0;
        TextMask mask=TextMask::gray;
        U ink=0;
        bool enabled=false;
    };
    std::map<U,Line> lines;
    // Row IDs move as code wraps. Retain recently visible runs by source
    // text, while editable values stay scoped to their own live control.
    std::map<std::string,Line> codeLines;
    UINT64 frame=0;
    using FontKey=std::tuple<U,float,U>;
    std::map<FontKey,ComPtr<IDWriteTextFormat>> formats;
    std::map<U,ComPtr<TextInk>> colors;

    IDWriteTextFormat* textFormat(const ui::Control& c,U style,float size,const std::wstring& text){
        U family=c.field.custom()?(c.field.monospace()?1:3):c.hexByte()?1:textFamily(c.role,c.flags,text);
        FontKey key{family,size,style};
        if(formats.size()>=64&&!formats.count(key))formats.clear();
        auto& font=formats[key];
        if(!font){
            font=makeFont(writer.Get(),family,c.role,c.flags,size);
            U cell=style>>16,vertical=(cell>>2)&3;
            check(font->SetParagraphAlignment(!(cell&32)||vertical==1?DWRITE_PARAGRAPH_ALIGNMENT_CENTER:
                vertical==2?DWRITE_PARAGRAPH_ALIGNMENT_FAR:DWRITE_PARAGRAPH_ALIGNMENT_NEAR));
            if(cell&16)check(font->SetWordWrapping(DWRITE_WORD_WRAPPING_WRAP));
            if((cell&3)==2)check(font->SetTextAlignment(DWRITE_TEXT_ALIGNMENT_TRAILING));
            if(c.flags&8)check(font->SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER));
            if(c.role!=5){
                DWRITE_TRIMMING trim{DWRITE_TRIMMING_GRANULARITY_CHARACTER};
                ComPtr<IDWriteInlineObject> dots;
                check(writer->CreateEllipsisTrimmingSign(font.Get(),&dots));
                check(font->SetTrimming(&trim,dots.Get()));
            }
        }
        return font.Get();
    }
    Line& layout(const ui::Control& c,float size,float width,float height,bool hint=false){
        const auto& utf8=hint?c.field.hint:c.role==5?c.value:c.name;
        U style=(c.flags&(8|16|32|128))|(c.role<<8)|(c.field.custom()?1u:0u)|(c.field.monospace()?2u:0u);
        if(c.role==2&&c.value.size()==12&&!c.value.compare(0,8,"JAL:cell")){
            U align=U(c.value[9]-'A')&15;
            U wrap=(U(c.value[8]-'A')&4)?16:0;
            style|=(32|wrap|align)<<16;
        }
        if(c.hexByte())style|=4;
        const bool mono=c.role==2&&(c.flags&128);
        const bool code=mono&&!c.value.compare(0,4,"JAL1");
        auto& row=code?codeLines[utf8]:lines[c.id];
        row.live=true;
        row.used=frame;
        const bool measure=c.role!=5&&!(c.flags&8)&&!(style>>16);
        if(!row.layout||(!code&&row.text!=utf8)||row.size!=size||row.style!=style||(mono&&row.colors!=c.value)){
            const auto text=wide(utf8);
            auto font=textFormat(c,style,size,text);
            row.generation=0;
            row.layout.Reset();
            check(writer->CreateTextLayout(text.data(),UINT(text.size()),font,measure?1048576.f:width,height,&row.layout));
            if(mono){
                for(const auto& run:ui::codeRuns(c)){
                    if(colors.size()>=64&&!colors.count(run.rgb))colors.clear();
                    auto& ink=colors[run.rgb];
                    if(!ink)ink.Attach(new TextInk(run.rgb));
                    check(row.layout->SetDrawingEffect(ink.Get(),{run.offset,run.length}));
                }
                row.colors=c.value;
            }else row.colors.clear();
            if(!code)row.text=utf8;
            row.size=size;row.style=style;
            row.leading=0;
            if(measure){
                DWRITE_TEXT_METRICS metrics{};
                check(row.layout->GetMetrics(&metrics));
                row.naturalWidth=metrics.widthIncludingTrailingWhitespace;
                if(c.role==2||c.role==6){
                    DWRITE_OVERHANG_METRICS ink{};
                    check(row.layout->GetOverhangMetrics(&ink));
                    row.leading=std::max(0.f,ink.left);
                }
            }
        }
        // Unwrapped leading text keeps exactly the same glyph positions until
        // it reaches the ellipsis boundary. The control clip still applies.
        if(measure)width=width>=row.naturalWidth+row.leading?1048576.f:std::max(1.f,width-row.leading);
        if(row.layout->GetMaxWidth()!=width){check(row.layout->SetMaxWidth(width));row.generation=0;}
        if(row.layout->GetMaxHeight()!=height){check(row.layout->SetMaxHeight(height));row.generation=0;}
        return row;
    }
    void glyphs(Line& row,const ui::Control& c,float x,float y,bool cache,float dip,bool hint=false){
        if(c.role==2&&c.value.size()==12&&!c.value.compare(0,8,"JAL:cell")&&c.value[8]>='I')return;
        // Keep the shaped line stable. Animate around the face centre at
        // rasterization time. Cached idle marks stay in their original space.
        stretchX=c.captionWidth();stretchY=c.captionHeight();
        midX=(c.x+.5f*c.w)*dip;midY=(c.y+.5f*c.h)*dip;
        moveX=c.captionX()*dip;moveY=c.captionY()*dip;
        x+=row.leading;
        // A template supplies an explicit disabled brush. Never dim it again.
        foreground=color(hint?c.field.hintInk:c.ink,c.field.custom()||c.enabled()?1.f:.52f);
        if(!cache||c.name.size()>512||c.captionScale||c.wave){
            const auto first=atlas.quads.size();
            check(row.layout->Draw(nullptr,this,x,y));
            // DirectWrite owns the original coverage, including ClearType.
            // Glyphs normally have radius zero. A nonzero stop pair selects
            // a radial brush in the same instance without touching the atlas.
            if(c.wave)for(auto n=first;n<atlas.quads.size();++n){
                auto& q=atlas.quads[n];
                if(!(q.slot&0x80000000u))continue;
                const auto& w=c.wave;
                q.top={w.x,w.y,w.front,w.unit};
                auto rgb=[&](unsigned i){return float(w.colors[i]&0xffffff);};
                q.bottom={rgb(0),rgb(1),rgb(2),rgb(3)};
                q.radius=float(w.band);
            }
            return;
        }
        // Marks live in device pixels. Reuse only integer translations of
        // the same rasterization, including after a fractional-DPI move.
        const float left=std::floor(x),top=std::floor(y);
        if(row.generation==atlas.generation&&row.ink==c.ink&&row.enabled==c.enabled()&&
           row.mask==mask&&row.fractionX==x-left&&row.fractionY==y-top){
            for(const auto& m:row.marks){
                auto q=m.box;
                emit({left+q.l,top+q.t,left+q.r,top+q.b},m.ink,0,m.slot);
            }
            return;
        }
        row.generation=atlas.generation;row.ink=c.ink;row.enabled=c.enabled();
        row.mask=mask;row.fractionX=x-left;row.fractionY=y-top;
        row.marks.clear();
        const auto first=atlas.quads.size();
        auto area=clip;
        clip.r=std::max(clip.r,x+row.layout->GetMaxWidth());
        check(row.layout->Draw(nullptr,this,x,y));
        clip=area;
        for(auto i=first;i<atlas.quads.size();i++){
            auto& q=atlas.quads[i];
            auto b=q.box;
            row.marks.push_back({{b.l-left,b.t-top,b.r-left,b.b-top},q.top,q.slot});
            q.visible.r=std::max(q.visible.l,std::min(q.visible.r,area.r));
        }
    }
    // Apply each surface at its original position in painter order. Use
    // the final visible quads, after shaping/cache capture. Retain the
    // original glyph box and atlas coordinates for every visible fragment.
    std::vector<ui::Quad> fragments;
    void occlude(const ui::Frame::Occluder& c,float dip){
        ui::Bounds cut{c.x*dip,c.y*dip,(c.x+c.w)*dip,(c.y+c.h)*dip};
        fragments.clear();
        fragments.reserve(atlas.quads.size());
        size_t batch=0,index=0;
        auto rebase=[&]{
            while(batch<atlas.batches.size()&&atlas.batches[batch].end==index)
                atlas.batches[batch++].end=U(fragments.size());
        };
        for(const auto& q:atlas.quads){
            rebase();++index;
            auto v=q.visible;
            auto overlap=ui::intersect(v,cut);
            if(overlap.l>=overlap.r||overlap.t>=overlap.b){
                fragments.push_back(q);continue;
            }
            auto keep=[&](ui::Bounds area){
                if(area.l>=area.r||area.t>=area.b)return;
                fragments.push_back(q);
                fragments.back().visible=area;
            };
            keep({v.l,v.t,v.r,overlap.t});
            keep({v.l,overlap.b,v.r,v.b});
            keep({v.l,overlap.t,overlap.l,overlap.b});
            keep({overlap.r,overlap.t,v.r,overlap.b});
        }
        rebase();
        atlas.quads.swap(fragments);
    }
    struct LayoutCall {
        WindowText& text;
        const ui::Scene& source;
        float dip;
        U focused=0;
        bool hint=false;
        const ui::Control* item=nullptr;
        Line* row=nullptr;
        size_t nextCover=0;
        void coverBefore(size_t index){
            while(nextCover<source.occluders.size()&&source.occluders[nextCover].before<=index)
                text.occlude(source.occluders[nextCover++],dip);
        }
    };
    void prepare(ui::Scene& source,const TextInput& input){
        atlas.begin();
        auto bg=source.background;
        // Subpixel coverage cannot be represented by one alpha channel
        // on a transparent composition surface (for example the F3 HUD).
        mask=bg.a==1.f?input.mask:TextMask::gray;
        bool dark=bg.r*.30f+bg.g*.59f+bg.b*.11f<.50f;
        ++frame;
        for(auto& pair:lines)pair.second.live=false;
        LayoutCall call{*this,source,input.dpi/96.f,input.focused};
        if(!jalUiText(source.arena.get(),reinterpret_cast<uint64_t>(&call),U(source.controls.size()),
                      input.dpi,input.focused,input.hovered,input.first,input.last,input.scroll,
                      input.pressed,input.keyboardFocus,dark))throw E_FAIL;
        call.coverBefore(source.controls.size());
        for(auto it=lines.begin();it!=lines.end();){
            if(!it->second.live)it=lines.erase(it);
            else ++it;
        }
        // A preview between visits to the same snippet should not evict
        // every shaped line. Keep the same age and size limits across views.
        for(auto it=codeLines.begin();it!=codeLines.end();){
            auto age=frame-it->second.used;
            if(age>120||(age&&codeLines.size()>512))it=codeLines.erase(it);
            else ++it;
        }
        atlas.seal();
    }
};

static WindowText::LayoutCall& layoutCall(uint64_t token){
    return *reinterpret_cast<WindowText::LayoutCall*>(token);
}
void textItem(uint64_t token,U index,U* dst,U n){
    auto& call=layoutCall(token);
    call.coverBefore(index);
    auto& c=call.source.controls.at(index);
    call.item=&c;
    const auto& f=c.field;
    call.hint=!f.hint.empty()&&c.value.empty()&&call.focused!=c.id;
    U data[]={c.x,c.y,c.w,c.h,c.id,c.role,c.flags,c.size,c.ink,f.horizontal,f.vertical,f.caret,f.selection,f.options,
              U(c.id==call.focused&&c.range().scrollbar)};
    if(n!=std::size(data))throw E_INVALIDARG;
    memcpy(dst,data,sizeof(data));
}
void textClip(uint64_t token,float l,float t,float r,float b){
    auto& call=layoutCall(token);
    const auto& c=*call.item;
    auto& clip=call.text.clip;
    clip={l,t,r,b};
    // Intersect after layout so clipped text keeps its original baseline,
    // glyph advances, selection endpoints and horizontal scroll offset.
    if(c.field.clipped()){
        const auto& f=c.field;
        clip=ui::intersect(clip,{(c.x+LOWORD(f.clipX))*call.dip,(c.y+LOWORD(f.clipY))*call.dip,
            (c.x+c.w-HIWORD(f.clipX))*call.dip,(c.y+c.h-HIWORD(f.clipY))*call.dip});
    }
}
void textShape(uint64_t token,float l,float t,float r,float b,float radius,U rgb,float opacity,float stroke){
    layoutCall(token).text.shape({l,t,r,b},radius,TextRenderer::color(rgb,opacity),stroke);
}
void textLayout(uint64_t token,float pt,float w,float h){
    auto& call=layoutCall(token);
    if(call.item->cropped()){
        // Preserve the horizontal inset reserved for icons and list items.
        w+=(call.item->labelWidth()-call.item->w)*call.dip;
        h=call.item->labelHeight()*call.dip;
    }
    call.row=&call.text.layout(*call.item,pt,w,h,call.hint);
}
float textCaret(uint64_t token,U index){
    DWRITE_HIT_TEST_METRICS m{};
    float dx=0,dy=0;
    layoutCall(token).row->layout->HitTestTextPosition(index,FALSE,&dx,&dy,&m);
    return dx;
}
void textGlyphs(uint64_t token,float x,float y,bool cache){
    auto& call=layoutCall(token);
    call.text.glyphs(*call.row,*call.item,x,y,cache,call.dip,call.hint);
}
