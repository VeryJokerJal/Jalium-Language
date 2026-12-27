// Build and run the CPU-side frame and DirectWrite checks with node tests/ui-render.mjs.
// The real device, HWND and swap chain are exercised by ui-gallery-win32.
#include "../ui/native/host.hpp"
#include <wrl/client.h>
#include <algorithm>
#include <cmath>
#include <cassert>
#ifdef NDEBUG
#error The DirectWrite tests require enabled assertions
#endif
using Microsoft::WRL::ComPtr;
using ui::U;
static bool keyboard=false;
static void check(HRESULT hr){if(FAILED(hr))throw hr;}
static const wchar_t* controlFace(){return L"Segoe UI";}
static std::wstring wide(const std::string& s){
    auto n=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s.data(),int(s.size()),nullptr,0);
    std::wstring out(n,0);
    MultiByteToWideChar(CP_UTF8,0,s.data(),int(s.size()),out.data(),n);
    return out;
}
#include "../ui/native/windows-text.hpp"

static void verifyOcclusion(){
    WindowText renderer;
    ui::Scene scene;
    scene.background=ui::color(0xff191919);
    scene.controls.push_back({10,10,460,50,1,0,2,128,18,0xffff0000,"left --- ABCDEFGHIJKLMNOPQRST --- right"});
    scene.controls.push_back({119,12,75,46,2,0,2,0,14,0xff00ff00,"Popup"});
    auto area=[](ui::Bounds r){return std::max(0.f,r.r-r.l)*std::max(0.f,r.b-r.t);};
    for(U dpi:{96,120,144,192}){
        TextInput input{dpi};
        renderer.prepare(scene,input);
        auto original=renderer.atlas.quads;
        const float u=dpi/96.f;
        ui::Bounds cut{110*u,20*u,205*u,39*u};
        float expected=0,actual=0;
        size_t popup=0;
        for(const auto& q:original){
            if(q.top.g>0){++popup;continue;}
            expected+=area(q.visible)-area(ui::intersect(q.visible,cut));
        }
        scene.occluders.push_back({1,110,20,95,19,true});
        renderer.prepare(scene,input);
        bool left=false,right=false;
        size_t after=0;
        for(const auto& q:renderer.atlas.quads){
            if(q.top.g>0){++after;continue;}
            assert(!area(ui::intersect(q.visible,cut)));
            actual+=area(q.visible);
            left|=q.visible.r<=cut.l;right|=q.visible.l>=cut.r;
        }
        assert(left&&right&&popup&&popup==after&&std::abs(actual-expected)<.1f);
        // A subsequent tooltip can cover the popup itself.
        scene.occluders.push_back({2,110,10,105,56,false});
        renderer.prepare(scene,input);
        for(const auto& q:renderer.atlas.quads)assert(!q.top.g);
        scene.occluders.clear();
        renderer.prepare(scene,input);
        assert(original.size()==renderer.atlas.quads.size());
        assert(!memcmp(original.data(),renderer.atlas.quads.data(),original.size()*sizeof(ui::Quad)));
    }
    puts("ok  partial glyphs, later popup and tooltip, cached restoration at 96/120/144/192 DPI");
}

static void verifyTextBox(){
    WindowText text;
    ui::Scene scene;
    scene.background=ui::color(0xff111111);
    scene.controls.push_back({10,10,154,38,1,0,5,0,15,0xffffffff,"Filter",""});
    auto& c=scene.controls.front();
    c.field={27|(14u<<16),5|(3u<<16),0xff00ff00,0xffff0000,0xff0000ff,2,"Search 搜索"};
    for(U dpi:{96,120,144,192}){
        float u=dpi/96.f;
        TextInput input{dpi};
        auto draw=[&]{
            text.prepare(scene,input);
            for(const auto& q:text.atlas.quads){
                assert(q.visible.l>=37*u&&q.visible.r<=150*u);
                assert(q.visible.t>=15*u&&q.visible.b<=45*u);
            }
        };
        input.hovered=1;
        c.flags=1;
        draw();
        assert(!text.atlas.quads.empty());
        for(auto& q:text.atlas.quads)assert(q.top.b==1&&q.top.r==0&&q.top.a==1);
        c.flags=0;
        input.focused=1;
        draw();
        assert(text.atlas.quads.size()==1); // no hint or second host focus ring
        auto caret=text.atlas.quads.front();
        assert(caret.top.g==1&&caret.top.r==0&&caret.box.l==37*u&&caret.box.r==39*u);
        c.value="ABC 中文 + a long horizontal scroll region";
        input.last=8;
        draw();
        assert(text.atlas.quads.size()>1);
        auto selection=text.atlas.quads.front();
        assert(selection.top.r==1&&selection.top.g==0&&selection.top.a==1);
        // A scrolling parent clips selection and glyph masks without
        // recentering the text or restarting layout at its visible edge.
        auto uncut=text.atlas.quads;
        c.field.options|=1024;c.field.clipX=40|(72u<<16);c.field.clipY=17|(15u<<16);
        draw();
        ui::Bounds area{50*u,27*u,92*u,33*u};
        size_t visible=0;
        for(auto& q:uncut){
            auto expected=ui::intersect(q.visible,area);
            if(expected.l>=expected.r||expected.t>=expected.b)continue;
            const auto& actual=text.atlas.quads.at(visible++);
            assert(actual.visible.l==expected.l&&actual.visible.r==expected.r);
            assert(actual.visible.t==expected.t&&actual.visible.b==expected.b);
            assert(actual.box.l==q.box.l&&actual.box.t==q.box.t);
        }
        assert(visible>1&&visible==text.atlas.quads.size());
        c.field.options=2;c.field.clipX=c.field.clipY=0;
        input.scroll=5;input.first=8;
        draw();
        assert(text.atlas.quads.front().top.g==1);
        auto origin=text.atlas.quads.front().box.l;
        input.scroll=MAKELONG(5,-3);
        draw();
        assert(std::abs(text.atlas.quads.front().box.l-origin+3)<.01f);
        input.scroll=MAKELONG(5,4);
        draw();
        assert(std::abs(text.atlas.quads.front().box.l-origin-4)<.01f);
        // A different metric can put the native caret past the content
        // edge. The tail glyphs must move with the constrained visual caret.
        c.value=std::string(170,' ')+std::string("END");
        input.first=input.last=173;input.scroll=146;
        draw();
        assert(text.atlas.quads.size()>1);
        assert(std::abs(text.atlas.quads.front().box.r-150*u)<.01f);
        c.value="ABC 中文 + a long horizontal scroll region";
        c.field.options|=512;
        c.field.horizontal=31|(14u<<16);
        input.first=input.last=input.scroll=0;
        draw();
        assert(text.atlas.quads.front().box.l==41*u);
        c.field.options=2;c.field.horizontal=27|(14u<<16);c.value.clear();
    }
    puts("ok  template clip, hint, caret, signed scroll, selection, monospace and live padding at 96/120/144/192 DPI");
}

static void verify(){
    verifyTextBox();
    verifyOcclusion();
    WindowText text;
    BOOL noSnap=FALSE;
    check(text.IsPixelSnappingDisabled(nullptr,&noSnap));
    assert(noSnap);
    auto& atlas=text.atlas;
    ui::Scene scene;
    scene.background=ui::color(0xff18191b);
    scene.controls.push_back({10,20,360,40,1,0,2,128,16,0xffffff,"JAL 中文!"});
    auto& c=scene.controls.front();
    c.value="JAL1FF000000FF00"+std::string(84,'0')+"AAA"+std::string(c.name.size()-3,'B');
    TextInput input{96};
    auto draw=[&]{
        text.prepare(scene,input);
        assert(!atlas.quads.empty()&&!atlas.batches.empty());
        assert(atlas.batches.back().end==atlas.quads.size());
        for(const auto& batch:atlas.batches){
            assert(batch.offset%512==0&&batch.pitch%256==0);
            assert(!batch.width||batch.offset+batch.height*batch.pitch<=atlas.uploads.size());
        }
    };
    draw();
    assert(!atlas.uploads.empty()&&atlas.quads.front().top.r==1&&atlas.quads.back().top.g==1);
    auto first=atlas.quads;
    draw();
    assert(atlas.uploads.empty()&&atlas.quads.size()==first.size());
    assert(!memcmp(first.data(),atlas.quads.data(),first.size()*sizeof(ui::Quad)));
    // The same code may move between labels or change theme at fixed length.
    auto syntax=c;
    auto original=text.codeLines.at(c.name).layout;
    c={10,20,360,40,1,0,2,0,16,0xffffff,"Preview"};
    draw();
    assert(text.codeLines.at(syntax.name).layout.Get()==original.Get());
    c=syntax;
    c.x+=19;c.y+=7;c.id++;
    draw();
    assert(text.codeLines.at(c.name).layout.Get()==original.Get());
    assert(atlas.uploads.empty()&&atlas.quads.front().box.l==first.front().box.l+19);
    c.value.replace(4,6,"0000FF");
    draw();
    assert(text.codeLines.at(c.name).layout.Get()!=original.Get());
    assert(atlas.quads.front().top.b==1&&atlas.quads.front().top.r==0);
    c.w=36;
    draw();
    for(auto& q:atlas.quads)assert(q.visible.r<=c.x+c.w);
    c.w=360;
    for(U dpi:{120,144,192,96}){
        input.dpi=dpi;
        draw();
        assert(atlas.quads.size()==first.size());
        const auto before=atlas.quads;
        c.x++;c.y++;
        draw();
        const bool integer=dpi%96==0;
        if(integer)assert(atlas.uploads.empty());
        else assert(!atlas.uploads.empty());
        assert(atlas.quads.size()==before.size());
        for(size_t i=0;i<before.size();i++){
            const auto& q=atlas.quads[i];
            // These are the storage bounds of coverage already rasterized at the fractional origin.
            assert(std::floor(q.box.l)==q.box.l&&std::floor(q.box.t)==q.box.t);
            assert((q.slot==before[i].slot)==integer);
            assert(std::abs(q.box.l-before[i].box.l-dpi/96.f)<1.f);
            assert(std::abs(q.box.t-before[i].box.t-dpi/96.f)<1.f);
            if(q.slot&0x80000000u){
                auto offset=(q.slot&65535)+((q.slot>>16)&0x1fff)*atlas.side;
                assert(offset>atlas.side && !atlas.pixels[offset-1] && !atlas.pixels[offset-atlas.side]);
            }
        }
        auto moved=atlas.quads;
        draw();
        assert(atlas.uploads.empty()&&atlas.quads.size()==moved.size());
        assert(!memcmp(moved.data(),atlas.quads.data(),moved.size()*sizeof(ui::Quad)));
        c.x--;c.y--;
        draw();
        assert(atlas.uploads.empty());
    }
    // Keep the unanimated layout and hit rectangle. Distinct fractions on
    // either axis, even below 1/8 pixel, must have their own glyph masks.
    const auto phaseLayout=text.codeLines.at(c.name).layout;
    const auto initialX=c.x,initialY=c.y;
    c.captionScale=1000|(1000u<<16);
    c.captionOffset=8031|(8000u<<16);
    draw();
    assert(!atlas.uploads.empty());
    const auto phase=atlas.quads.front().slot;
    c.captionOffset=8031|(8047u<<16);
    draw();
    assert(!atlas.uploads.empty()&&atlas.quads.front().slot!=phase);
    c.captionOffset=8031|(8000u<<16);
    draw();
    assert(atlas.uploads.empty()&&atlas.quads.front().slot==phase);
    c.captionScale=1030|(1030u<<16);
    draw();
    assert(!atlas.uploads.empty()&&text.codeLines.at(c.name).layout==phaseLayout);
    assert(c.x==initialX&&c.y==initialY);
    c.captionScale=c.captionOffset=0;
    draw();
    assert(atlas.uploads.empty());
    puts("ok  exact two-axis glyph origins and caption scale without a new text layout");
    // Move only the brush, keeping both the original glyph slots and
    // the cached, unanimated caption intact.
    const auto idle=atlas.quads;
    c.wave={44.5f,38.25f,27.5f,1.25f,{0xff013577,0xff101012,0xffffffff,0xffddccee},58|(65<<8)};
    draw();
    assert(atlas.uploads.empty()&&atlas.quads.size()==idle.size());
    for(size_t i=0;i<idle.size();++i){
        const auto& q=atlas.quads[i];
        assert(q.slot==idle[i].slot&&q.radius==c.wave.band);
        assert(q.top.r==44.5f&&q.top.g==38.25f&&q.top.b==27.5f&&q.top.a==1.25f);
        assert(q.bottom.r==0x013577&&q.bottom.a==0xddccee);
    }
    c.wave.front+=7;
    draw();
    assert(atlas.uploads.empty()&&atlas.quads.front().top.b==34.5f);
    c.wave={};
    draw();
    assert(!memcmp(idle.data(),atlas.quads.data(),idle.size()*sizeof(ui::Quad)));
    puts("ok  radial caption brush reuses glyph masks and restores cached ink");
    // Force rollover after a cached line and before a new glyph. Old
    // instances must be drawn before the second batch overwrites the atlas.
    auto generation=atlas.generation;
    atlas.x=atlas.side;atlas.y=atlas.side-1;atlas.row=1;
    scene.controls.push_back({10,70,200,48,3,0,3,8,26,0xabcdef,"W"});
    draw();
    assert(atlas.generation>generation&&atlas.batches.size()==2);
    assert(atlas.batches.front().end==first.size()&&atlas.batches.back().width);
    draw();
    assert(!atlas.uploads.empty()&&atlas.quads.front().top.b==1);
    draw();
    assert(atlas.uploads.empty());
    // The edit selection and keyboard rings are procedural D3D12 shapes.
    scene.controls={{5,4,150,42,4,0,5,0,15,0xffffff,"Search","Jalium"}};
    input.focused=4;input.last=3;
    draw();
    assert(atlas.quads.front().slot==0x40000000u);
    assert(atlas.quads.back().slot>0x40000000u&&atlas.quads.back().slot<0x80000000u);
    auto width=atlas.quads.front().box.r-atlas.quads.front().box.l;
    input.first=input.last;
    draw();
    assert(atlas.quads.front().box.r-atlas.quads.front().box.l<width);
    for(int i=0;i<121;i++)draw();
    assert(text.codeLines.empty()&&text.lines.size()==1);
    puts("ok  pixel placement, source reuse and expiry, theme, trimming, DPI, rollover, selection and focus");

    // Only scrollbars supply their own focus capsule. A slider still needs
    // both host strokes around its handle even though its name is also blank.
    scene.controls={{10,10,18,210,8,0,3,32,14,0xffffff," ","List\t0\t100\t25\tY\t7"}};
    input.focused=8;input.keyboardFocus=true;
    text.prepare(scene,input);
    assert(atlas.quads.empty());
    scene.controls.front().value="Level\t0\t100\t25\tV";
    text.prepare(scene,input);
    assert(atlas.quads.size()==2);
    puts("ok  scrollbar focus belongs to the thumb, slider focus remains native");

    const char* title="Jalium UI Mini";
    U size=measureLine(6,16,21,title),w=size&65535,h=size>>16;
    assert(w>100&&w<156&&h>=21&&h<42);
    assert((measureLine(2,0,16,"WWW")&65535)>(measureLine(2,0,16,"iii")&65535));
    assert((measureLine(2,0,16,"中 ")&65535)>(measureLine(2,0,16,"中")&65535));
    scene.controls={{63,19,w,h,7,0,6,16,21,0xffffff,title}};
    input=TextInput{96};
    for(U dpi:{96,120,144,192}){
        input.dpi=dpi;
        draw();
        auto& row=text.lines.at(7);
        assert(row.layout->GetMaxWidth()>=row.naturalWidth);
        assert(atlas.quads.size()==12); // spaces have advance but no ink
        assert(atlas.quads.back().visible.r<=(63+w)*dpi/96.f);
    }
    input.dpi=96;
    draw();
    auto gray=atlas.quads;
    for(auto& q:gray)assert(!(q.slot&GlyphAtlas::subpixel));
    input.mask=TextMask::rgb;
    draw();
    auto rgb=atlas.quads;
    assert(rgb.size()==gray.size()&&!atlas.uploads.empty());
    draw();
    assert(atlas.uploads.empty());
    input.mask=TextMask::bgr;
    draw();
    assert(atlas.quads.size()==rgb.size()&&!atlas.uploads.empty());
    bool subpixel=false;
    for(size_t i=0;i<rgb.size();i++){
        const auto& a=rgb[i];const auto& b=atlas.quads[i];
        assert((a.slot&GlyphAtlas::subpixel)&&(b.slot&GlyphAtlas::subpixel));
        assert(!memcmp(&a.box,&b.box,sizeof(a.box)));
        auto start=[&](U s){return (s&65535)+((s>>16)&0x1fff)*atlas.side;};
        for(U y=0;y<a.box.b-a.box.t;y++)for(U x=0;x<a.box.r-a.box.l;x++){
            U delta=y*atlas.side+3*x;
            auto p=atlas.pixels.data()+start(a.slot)+delta;
            auto t=atlas.pixels.data()+start(b.slot)+delta;
            assert(p[0]==t[2]&&p[1]==t[1]&&p[2]==t[0]);
            if(p[0]!=p[2])subpixel=true;
        }
    }
    assert(subpixel);
    scene.background={};
    draw();
    assert(atlas.uploads.empty()&&atlas.quads.size()==gray.size());
    assert(!memcmp(gray.data(),atlas.quads.data(),gray.size()*sizeof(ui::Quad)));
    puts("ok  DirectWrite measurement, grayscale, ClearType RGB/BGR, live switching and transparent fallback");
}
void verifyFrame();
int wmain(){
    try{verifyFrame();verify();return 0;}
    catch(HRESULT hr){fprintf(stderr,"DirectWrite HRESULT 0x%08lx\n",ULONG(hr));return 1;}
}
