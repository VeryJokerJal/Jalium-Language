// Exercise the linked renderer with no window or graphics device.
#include "../ui/native/commands.hpp"
#include "../ui/native/control-region.hpp"
#include "../ui/native/control-keys.hpp"
#include "../ui/native/document-transfer.hpp"
#include "../ui/native/frame-clock.hpp"
#include <cassert>
#ifdef NDEBUG
#error The frame tests require enabled assertions
#endif
#include <cstdio>

static void makeSwitch(ui::Frame& f,bool selected){
    const ui::U words[]={57,0x3149554a,0,0xff112233,
        6,10,10,100,30,1,(14u<<16)|4u|(selected?512u:0u),1,0xffffffff,0};
    f.atlas.resize(ui::atlasBytes);
    f.frame.resize(57);
    std::memcpy(f.frame.data(),words,sizeof(words));
    f.frame.back()='x';
    f.drawSwitches=true;
}
static void verifyClock(){
    ui::FrameClock clock;
    constexpr ui::FrameClock::Time start=1234567890123;
    for(unsigned hz:{24,30,50,59,60,75,90,100,120,144,165,180,240,360,480,500,1000}){
        clock.start(start,hz);
        unsigned total=0;
        for(unsigned i=1;i<=hz*30;++i){
            const auto expected=start+(i*1'000'000LL+hz-1)/hz;
            assert(clock.due==expected && clock.wait(expected-1)==1);
            assert(clock.advance(expected-1)==0);
            auto dt=clock.advance(expected);
            assert(dt>=1 && dt<=42 && clock.advance(expected)==0);
            total+=dt;
            assert(total==(expected-start)/1000);
        }
        assert(total==30000);
        auto late=start+30'250'375;
        assert(clock.advance(late)==250);
        assert(clock.wait(late)>0 && clock.wait(late)<=42'000);
        assert(clock.advance(late)==0);
    }
    clock.start(start,0);
    assert(clock.hz==60);
    // GTK and CADisplayLink supply timestamps rather than a timer interval.
    for(unsigned hz:{59,60,90,120,144,165,240,360}){
        auto last=start;
        unsigned total=0;
        for(unsigned i=1;i<=10*hz;++i){
            auto us=start+i*1'000'000LL/hz;
            total+=ui::FrameClock::consume(last,us);
            assert(ui::FrameClock::consume(last,us)==0);
            assert(total==unsigned((us-start)/1000));
        }
        assert(total==10000);
    }
    assert(clock.advance(start+5'000'002'234)==3'600'000);
    assert(clock.wait(start+5'000'002'234)>0);
    // Restart on a different display without charging hidden-window time.
    auto resumed=start+7'500'000'000;
    clock.start(resumed,144);
    assert(clock.advance(resumed+6944)==0 && clock.advance(resumed+6945)==6);
    std::puts("ok  17 display rates from 24 to 1000 Hz, stalls, suspend and restart");
}
static void verifyHandles(){
    ui::Control item{};
    item.name=" ";item.role=3;item.flags=32;
    item.value="Gain\t-2.5\t2.5\t0.25\tH";
    assert(item.range()&&!item.range().scrollbar&&item.accessibleName()=="Gain 0.25 (-2.5 … 2.5)");
    item.value="列表\t0\t300\t64\tY\t41";
    assert(item.range().scrollbar&&item.accessibleName()=="列表 64 (0 … 300)");
    for(auto bad:{"A\t-\t1\t0\tH","A\t0\t1.\t0\tV","A\t0\t2\t.0\tV",
        "A\t0\t1\t0\tV\t1","A\t0\t1\t0\tX\t","A\t0\t1\t0\tY\twrong","A\t0\t1\t\tV"}){
        item.value=bad;
        assert(!item.range());
    }
    std::puts("ok  decimal slider, scroll owner, malformed handle descriptions");
    item.role=10;item.name="49";item.value="JAL:hex00000040";
    assert(item.monoText()&&item.accessibleName()=="0x00000040 · 49");
    item.value="JAL:hex0000004G";
    assert(!item.monoText()&&item.accessibleName()=="49");
}
static void verifyTextBox(){
    ui::Frame f;
    f.atlas.resize(ui::atlasBytes);
    // Unaligned variable-length UTF-8 name, value, parameters, hint.
    const ui::U words[]={88,0x3149554a,0,0xff181818,
        21,0,0,98,31,5,(13u<<16)|5u,1,0xfffafafa,2};
    const ui::U suffix[]={29|(15u<<16),2|(3u<<16),0xffaabbcc,0xff224466,0xff888888,0x00050302};
    f.frame.resize(88);
    auto p=f.frame.data();
    std::memcpy(p,words,sizeof words);
    std::memcpy(p+56,"Xab",3);
    std::memcpy(p+59,suffix,sizeof suffix);
    std::memcpy(p+83,"query",5);
    auto decode=[&]{return f.decode(100,50,100,50);};
    assert(decode()&&f.controls.size()==1);
    const auto& c=f.controls[0];
    assert(c.id==5&&c.name=="X"&&c.value=="ab"&&c.field.hint=="query");
    assert(c.field.horizontal==suffix[0]&&c.field.vertical==suffix[1]);
    assert(c.field.readOnly()&&c.field.monospace()&&c.field.caret==suffix[2]&&c.field.selection==suffix[3]);
    auto reject=[&](size_t at,unsigned char bad){
        auto saved=p[at];p[at]=bad;
        assert(!decode());p[at]=saved;
    };
    reject(40,3);reject(59,83);reject(63,28);reject(79,0);reject(79,9);
    reject(80,4);reject(81,6);reject(83,0xff);reject(84,0);
    assert(decode());
    // Partial exposure adds independent ancestor insets before the hint.
    f.frame.resize(96);
    p=f.frame.data();p[0]=96;p[80]|=4;
    const ui::U clip[]={34|(18u<<16),12|(8u<<16)};
    std::memcpy(p+83,clip,sizeof clip);
    std::memcpy(p+91,"query",5);
    assert(decode());
    assert(f.controls[0].field.clipped()&&f.controls[0].field.clipX==clip[0]&&f.controls[0].field.clipY==clip[1]);
    assert(f.controls[0].field.hint=="query");
    reject(83,80);reject(87,23);reject(91,0xff);reject(80,8);reject(59,82);
    assert(decode());
    makeSwitch(f,false);
    assert(decode()&&!f.controls[0].field.custom()&&f.controls[0].field.hint.empty());
    std::puts("ok  text box presenter, separate hint/value, rejected format, UTF-8, dimensions, reset");
}
static void verifyRegions(){
    using ui::U;
    ui::Control field{};
    field.x=4;field.y=5;field.w=42;field.h=24;field.role=5;
    ui::ControlRegion r;
    auto legacy=r.content(field);
    assert(legacy.left==14&&legacy.right==36);
    r.reset(field,0,{});
    assert(!r.masked&&!r.blocked);
    field.field.options=1|1024;
    field.field.horizontal=4|(6u<<16);field.field.vertical=1|(2u<<16);
    field.field.clipX=5|(4u<<16);field.field.clipY=2|(3u<<16);
    auto editor=r.content(field);
    assert(editor.left==8&&editor.top==6&&editor.right==40&&editor.bottom==27);
    auto box=r.visible(field);
    assert(box.contains(9,7)&&box.contains(41.999,25.99)&&!box.contains(42,20)&&!box.contains(32,26));
    assert(!r.overlaps(field,2,{2,12,13,8,4,true}));
    assert(!r.overlaps(field,2,{3,0,0,9,32,true}));
    assert(r.overlaps(field,2,{3,0,0,10,32,true}));
    r.reset(field,1,{{2,0,0,50,30,false}});
    assert(r.masked&&r.pieces.empty()&&r.blocked);
    r.reset(field,0,{{1,10,10,5,5,true}});
    assert(!r.pieces.empty()&&r.blocked);
    // Compare the union of up to 32 unordered cuts to a per-point oracle.
    U state=1832;
    auto next=[&](U n){state=state*1664525u+1013904223u;return (state>>12)%n;};
    for(U j=0;j<256;j++){
        std::vector<ui::Frame::Occluder> covers;
        for(U i=0;i<j%33;i++)
            covers.push_back({next(7),next(48),next(32),next(18)+1,next(14)+1,next(8)==0});
        U order=next(6);
        r.reset(field,order,covers);
        bool any=false,blocked=false;
        for(U x=0;x<48;x++)for(U y=0;y<32;y++){
            bool inside=x>=9&&x<42&&y>=7&&y<26,visible=inside;
            for(const auto& c:covers){
                if(order<c.before&&x>=c.x&&x-c.x<c.w&&y>=c.y&&y-c.y<c.h){
                    visible=false;
                    blocked|=inside&&c.shield;
                }
            }
            unsigned hits=0;
            for(const auto& p:r.pieces)if(p.contains(x+.375,y+.125))++hits;
            assert(hits==unsigned(visible));
            any|=visible;
        }
        assert(r.masked&&r.blocked==(blocked||!any));
    }
    ui::Control text{};
    text.role=2;text.x=12;text.y=8;text.w=15;text.h=17;
    text.captionScale=0x80000000u|77|(22u<<16);text.captionOffset=9|(3u<<16);
    r.reset(text,1,{});
    assert(r.masked&&r.pieces.size()==1&&r.pieces[0].left==12&&r.pieces[0].right==27);
    std::puts("ok  native control regions, insets, half-open edges and 393216 points with ordered occlusion");
}
static void verifyDocuments(){
    using ui::U;
    ui::DocumentTransfer transfer;
    ui::Control button{};
    button.id=550;button.role=14;button.flags=128;button.value="sheet";
    assert(transfer.begin(button)&&!transfer.begin(button));
    for(auto s:{"",".xlsx","txt","xls","xlsx ","exe","xlsx.txt"})assert(!transfer.select(s));
    assert(transfer.select("xLsX")&&!transfer.select("csv"));
    transfer.clear();
    button.value="unknown";
    assert(!transfer.begin(button));
    button.value="cut";
    assert(!transfer.begin(button));
    button.role=15;
    assert(transfer.begin(button)&&transfer.clipboard());
    transfer.clear();
    button.flags|=64;
    assert(!transfer.begin(button));
    button.flags=129;
    assert(!transfer.begin(button));
    button.flags=0;button.value="text";
    assert(transfer.begin(button)&&transfer.data=="text"&&transfer.select("TXT"));
    transfer.clear();
    assert(!transfer.begin(0,1,false)&&!transfer.begin(65536,1,false)&&!transfer.begin(1,7,true));
    // Compare the wire bytes including embedded NULs, offsets, final flags,
    // empty files and a packet containing exactly the last 4 KiB.
    struct Peer {
        const std::string& bytes;
        bool accepted=true,blockEnd=false,failed=false,shortBlock=false;
        std::string block;
        U cursor=0,calls=0;
        bool request(U kind,U w,U h,U token,U off,U scale,U flags,std::vector<ui::Byte>&,const std::string& input){
            assert(w==320&&h==480&&scale==1250&&flags==16&&off==cursor);
            assert((token&~0x40000000u)==0x8004ffffu);
            U n=std::min<U>(4096,U(bytes.size()-off));
            bool final=off+n==bytes.size();
            if(kind==20){
                assert(bool(token&0x40000000)==final);
                assert(input.size()==n&&bytes.compare(off,n,input)==0);
            }else{
                assert(kind==21&&!(token&0x40000000)&&input.empty());
                block=bytes.substr(off,n);blockEnd=final;
                if(shortBlock)block.resize(17);
            }
            cursor+=n;++calls;
            return !failed;
        }
    };
    std::vector<ui::Byte> frame;
    auto run=[&](Peer& peer){return transfer.advance(peer,frame,320,480,1250,16);};
    for(U length:{0u,1u,4095u,4096u,4097u,32768u,32769u,65537u,16u<<20}){
        std::string bytes(length,0);
        for(U i=0;i<length;i++)bytes[i]=char((i+i/32768)%251);
        for(bool send:{false,true}){
            assert(transfer.begin(65535,4,send));
            if(!send)transfer.data=bytes;
            Peer peer{bytes};
            for(;;){
                U before=peer.calls;
                int code=run(peer);
                assert(peer.calls-before<=8&&peer.cursor==transfer.offset);
                if(!code)break;
                assert(code==1&&peer.calls-before==8);
            }
            assert(peer.cursor==length&&peer.calls==std::max(1u,(length+4095)/4096));
            assert(transfer.data==bytes);
            transfer.clear();
        }
    }
    std::string bytes(4097,'x');
    for(U mode=0;mode<4;mode++){
        assert(transfer.begin(65535,4,true));
        Peer peer{bytes};
        if(mode==0)peer.accepted=false;
        if(mode==1)peer.failed=true;
        if(mode==2)peer.shortBlock=true;
        if(mode==3)transfer.data.resize(transfer.maxBytes+1);
        assert(run(peer)==(mode==1?-1:75)&&transfer.offset==0);
        assert(peer.calls==(mode==3?0u:1u));
        transfer.clear();
    }
    std::puts("ok  native document packets 0..16 MiB both directions, yield, refuse, errors and exact boundaries");
}
static void verifyKeys(){
    using namespace ui;
    Control field{},grid{},plot{},swipe{};
    field.role=5;
    plot.role=3;plot.flags=32;plot.name=" ";
    grid=plot;grid.flags|=128;
    swipe=plot;swipe.flags|=16;
    assert(drawnHandle(grid)&&drawnHandle(swipe)&&!drawnHandle(field));
    for(U code=0;code<256;code++){
        assert(keyRoute(&field,false,code,0,true)==KeyRoute::system);
        Control disabled=grid;disabled.flags|=1;
        assert(keyRoute(&disabled,false,code,0)==KeyRoute::system);
        Control hidden=grid;hidden.flags|=64;
        assert(keyRoute(&hidden,false,code,0)==KeyRoute::system);
    }
    for(U c:{'A','X','V','C','Z','Y'}){
        assert(keyRoute(&field,true,c,2)==KeyRoute::system);
        bool clip=c=='X'||c=='V'||c=='C';
        assert(keyRoute(&grid,false,c,2)==(clip?KeyRoute::clipboard:KeyRoute::command));
        assert(keyRoute(&grid,false,c,6)==KeyRoute::system);
        assert(keyRoute(&grid,false,c,0)==KeyRoute::text);
    }
    for(U i:{9,36,37,38,39,40,187,189}){
        assert(keyRoute(&field,false,i,0)==KeyRoute::system);
    }
    assert(keyRoute(&field,true,9,1)==KeyRoute::tab);
    assert(keyRoute(&grid,false,9,0)==KeyRoute::tab);
    assert(keyRoute(&grid,false,9,2)==KeyRoute::system);
    assert(keyRoute(&grid,false,187,0)==KeyRoute::text);
    assert(keyRoute(&plot,false,187,0)==KeyRoute::command);
    assert(keyRoute(&plot,false,187,2)==KeyRoute::system);
    assert(keyRoute(&swipe,false,121,1)==KeyRoute::command);
    assert(keyRoute(&plot,false,32,0)==KeyRoute::activate);
    assert(keyRoute(&grid,false,32,0)==KeyRoute::command);
    field.flags=2;
    for(U i:{33,34,38,40})assert(keyRoute(&field,false,i,0)==KeyRoute::command);
    assert(keyRoute(&field,false,36,0)==KeyRoute::system);
    assert(keyRoute(&field,false,36,2)==KeyRoute::command);
    assert(hidKey(4,'z')=='Z'&&hidKey(29,'A')=='A');
    assert(hidKey(0,'+')==187&&hidKey(0,'-')==189&&hidKey(0,0)==0);
    assert(hidKey(40,0)==13&&hidKey(88,0)==13&&hidKey(43,0)==9&&hidKey(59,0)==113);
    assert(hidKey(74,0)==36&&hidKey(76,0)==46&&hidKey(78,0)==34);
    assert(hidKey(79,0)==39&&hidKey(80,0)==37&&hidKey(81,0)==40&&hidKey(82,0)==38);
    std::puts("ok  native field, IME, grid, swipe and plot key routing");
}
void verifyFrame(){
    verifyKeys();
    verifyDocuments();
    verifyRegions();
    verifyTextBox();
    verifyHandles();
    verifyClock();
    ui::Frame a,b;
    {
        ui::Frame scene;
        makeSwitch(scene,false);
        // A cover can follow a variable-length, unaligned label. It has
        // no semantic ID and consumes none of the 512 control slots.
        ui::U cover[]={20,12,12,20,16,1,0,0};
        auto add=[&]{
            auto n=scene.frame.size();
            scene.frame.resize(n+sizeof cover);
            std::memcpy(scene.frame.data()+n,cover,sizeof cover);
            ui::U size=ui::U(scene.frame.size());
            std::memcpy(scene.frame.data(),&size,4);
        };
        add();
        assert(scene.decode(120,50,120,50,true));
        assert(scene.controls.size()==1&&scene.occluders.size()==1);
        const auto c=scene.occluders.front();
        assert(c.before==1&&c.x==12&&c.y==12&&c.w==20&&c.h==16&&c.shield);
        cover[5]=0;
        for(int i=1;i<32;i++)add();
        assert(scene.decode(120,50,120,50)&&scene.occluders.size()==32&&!scene.occluders.back().shield);
        add();
        assert(!scene.decode(120,50,120,50));
        makeSwitch(scene,false);
        assert(scene.decode(120,50,120,50)&&scene.occluders.empty());
        cover[3]=0;add();
        assert(!scene.decode(120,50,120,50));
        std::puts("ok  semantic text occlusion order, limits, malformed input and frame reset");
    }
    {
        ui::Frame strokes;
        strokes.expandVertices=false;
        ui::U words[]={48,0x3149554a,0,0xff000000,11,2,2,14,14,0xff66aa11,2,0};
        strokes.frame.resize(sizeof words);
        std::memcpy(strokes.frame.data(),words,sizeof words);
        strokes.atlas.resize(ui::atlasBytes);
        assert(strokes.decode(20,20,25,25));
        assert(strokes.instances.size()==1);
        const auto& diagonal=strokes.instances.front();
        assert(diagonal.top.a==1 && diagonal.radius==1.25f && diagonal.slot==0x20000000);
        assert(diagonal.box.l==1.375f && diagonal.box.t==2.f);
        // Two hundred chevrons must use only two instances per icon.
        std::vector<ui::U> glyphs={16+200*64,0x3149554a,0,0xff000000};
        for(ui::U i=0;i<200;i++){
            ui::U x=8+i%20*22,y=8+i/20*22;
            glyphs.insert(glyphs.end(),{11,x,y,x+6,y+6,0xff88cc44,2,2,
                                        11,x+6,y+6,x,y+12,0xff88cc44,2,2});
        }
        strokes.frame.resize(glyphs.size()*4);
        std::memcpy(strokes.frame.data(),glyphs.data(),strokes.frame.size());
        assert(strokes.decode(448,228,448,228));
        assert(strokes.instances.size()==400);
        assert(strokes.decode(448,228,1232,627));
        assert(strokes.instances.size()==400);
        assert(strokes.instances[0].slot==0x20000000&&strokes.instances[1].slot==0x20000001);
        auto compact=strokes.instances.size();
        strokes.snapshot=true;
        assert(strokes.decode(448,228,448,228));
        assert(strokes.instances.size()>compact*10);
        for(const auto& q:strokes.instances)assert(!q.slot);
        std::printf("ok  200 chevrons: %zu fallback quads at 1x, %zu shader instances at 1x and 2.75x\n",strokes.instances.size(),compact);
        strokes.frame[44]=1;
        assert(!strokes.decode(20,20,25,25));
        std::vector<ui::U> bands={16+256*32,0x3149554a,0,0xff000000};
        for(ui::U i=0;i<256;++i)
            bands.insert(bands.end(),{14,0,i,4096,256-i,0x982081ce,1|(255<<16),1});
        strokes.frame.resize(bands.size()*4);
        std::memcpy(strokes.frame.data(),bands.data(),strokes.frame.size());
        strokes.snapshot=false;
        assert(strokes.decode(4096,258,8192,516));
        assert(strokes.instances.size()==256);
        assert((strokes.instances[0].slot&0xf8000000)==0x18000000);
        strokes.snapshot=true;
        assert(strokes.decode(4096,258,8192,516));
        assert(strokes.instances.size()<=12288);
        for(const auto& q:strokes.instances)assert(!q.slot);
        std::printf("ok  256 flow bands: 256 GPU instances, %zu snapshot spans at 2x\n",strokes.instances.size());
        // A one-DIP line crosses zero between pixels at 150%. Preserve
        // both halves in the same GPU instance and keep the eased tag free.
        ui::U crossing[]={48,0x3149554a,0,0,14,5,3,1,29,0x88223344,0x80000000,19};
        strokes.frame.resize(sizeof crossing);
        std::memcpy(strokes.frame.data(),crossing,sizeof crossing);
        strokes.snapshot=false;
        assert(strokes.decode(32,32,48,48)&&strokes.instances.size()==1);
        const auto& area=strokes.instances.front();
        assert((area.slot&0xfc000000)==0x1c000000);
        assert(area.box.l==7.5f&&area.box.r==9.f&&area.box.t==4.5f&&area.box.b==43.5f);
        crossing[10]|=1;
        std::memcpy(strokes.frame.data(),crossing,sizeof crossing);
        assert(!strokes.decode(32,32,48,48));
        std::puts("ok  signed area subpixel crossing, GPU bounds and invalid flow tag");
        std::vector<ui::U> slices={16+17*32,0x3149554a,0,0xff000000};
        for(ui::U i=0;i<16;++i)
            slices.insert(slices.end(),{15,0,0,400,400,0xff3377bb+i,250*i|(250*(i+1)<<12),128|60});
        slices.insert(slices.end(),{15,20,20,317,113,0x80c84922,4000<<12,0});
        strokes.frame.resize(slices.size()*4);
        std::memcpy(strokes.frame.data(),slices.data(),strokes.frame.size());
        strokes.snapshot=false;
        assert(strokes.decode(400,400,800,800));
        assert(strokes.instances.size()==17 && strokes.instances[0].radius==240);
        assert(strokes.instances[0].slot==(0x09000000|(250<<12)));
        assert(strokes.instances.back().slot==(0x08000000|(4000<<12)));
        strokes.snapshot=true;
        assert(strokes.decode(400,400,800,800));
        for(const auto& q:strokes.instances)assert(!q.slot);
        std::printf("ok  16 sectors and an ellipse: 17 GPU instances, %zu snapshot spans at 2x\n",strokes.instances.size());
        strokes.shaderShapes=true;
        assert(strokes.decode(400,400,800,800));
        assert(strokes.filtered()&&strokes.plan.pending&&strokes.instances.empty());
        makeSwitch(strokes,false);
        assert(strokes.decode(120,50,240,100));
        assert(!strokes.filtered()&&strokes.instances.size()==2);
    }
    makeSwitch(a,false);
    makeSwitch(b,true);
    a.expandVertices=false;
    assert(a.decode(120,50,240,100));
    assert(a.controls.size()==1 && a.controls[0].name=="x" && !a.controls[0].selected());
    assert(a.instances.size()==2 && a.instances[0].radius==26);
    assert(a.instances[1].box.l==134 && a.instances[1].box.r==174);
    assert(b.decode(120,50,120,50));
    assert(b.vertices.size()==12 && b.controls[0].selected());
    assert(a.arena.get()!=b.arena.get());
    a.forceCompute=b.forceCompute=true;
    assert(a.decode(120,50,120,50) && a.plan.pending);
    assert(b.decode(120,50,120,50) && b.plan.pending);
#ifndef _WIN32
    // A rejected platform command stops the pass, without poisoning a retry.
    assert(!a.plan.encode([](ui::U,ui::U,ui::U){return false;}));
    unsigned count=0;
    assert(a.plan.encode([&](ui::U offset,ui::U nx,ui::U ny){
        assert(nx==15 && ny==7 && offset+12<=a.plan.args.size());
        assert(a.plan.args[offset+7]==(count?4u:0u));
        ++count;
        return true;
    }));
    assert(count==2);
#endif
    assert(a.decode(120,50,120,50) && !a.plan.pending);
    makeSwitch(a,true);
    assert(a.decode(120,50,120,50) && a.plan.pending);
    assert(b.decode(120,50,120,50) && !b.plan.pending);
    a.frame.back()=0xc0;
    assert(!a.decode(120,50,120,50));
    a.frame.back()='x';
    assert(a.decode(120,50,120,50) && a.plan.pending);
    assert(!a.decode(120,50,8192,8192));
    assert(a.decode(120,50,120,50,true) && !a.plan.pending);
    assert(a.decode(120,50,120,50) && a.plan.pending);
    a.invalidate();
    assert(a.decode(120,50,120,50) && a.plan.pending);
    a.frame.resize(ui::frameLimit+1);
    assert(!a.decode(120,50,120,50));
    std::puts("ok  JAL switches, per-window damage, metadata, invalidation and recovery");
}
#ifndef _WIN32
int main(){verifyFrame();}
#endif
