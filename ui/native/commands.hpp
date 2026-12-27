#pragma once
#include "ui-jal.h"
#include <algorithm>
#include <vector>
#include <cstring>
#include <memory>
#include <cstdlib>
#include <new>
#include <string>

namespace ui {
using U=uint32_t;
using Byte=uint8_t;
constexpr U frameLimit=262144,atlasBytes=2048+512*512;
inline U word(const Byte* p){U v;std::memcpy(&v,p,4);return v;}
struct Color {
    float r,g,b,a;
    Color operator*(float k)const{return {r*k,g*k,b*k,a*k};}
};
inline Color color(U c){
    float a=float(c>>24)/255;
    return {float(c>>16&255)*a/255,float(c>>8&255)*a/255,float(c&255)*a/255,a};
}
struct Bounds {float l,t,r,b;};
inline Bounds intersect(Bounds a,Bounds b){
    return {std::max(a.l,b.l),std::max(a.t,b.t),std::min(a.r,b.r),std::min(a.b,b.b)};
}
struct Quad {Bounds box,visible;Color top,bottom;float radius;U slot;};
struct Vertex {float x,y,u,v,lx,ly,rx,ry;Color ink;float radius,pad[3];};
static_assert(sizeof(Quad)==72 && sizeof(Vertex)==64,"JAL instance and vertex strides");
constexpr U maxVertexBytes=16384*6*sizeof(Vertex);

// Plain upload records. All tile references, passes and group counts
// have already been computed in JAL.
struct ComputePlan {
    std::vector<U> args;
    bool pending=false;
#ifndef _WIN32
    // Each encoder is borrowed synchronously for a single JAL invocation.
    struct Encoder {
        void* context;
        bool (*call)(void*,U,U,U);
    };
    Byte* arena=nullptr;
    template<class F> bool encode(F emit)const{
        Encoder encoder{&emit,[](void* data,U offset,U nx,U ny){
            return (*static_cast<F*>(data))(offset,nx,ny);
        }};
        return arena && jalUiDispatch(arena,reinterpret_cast<uint64_t>(&encoder));
    }
#endif
    U pitch=0,height=0,width=0;
    U planeBytes()const{return pitch*height*4;}
    U resultOffset()const{return planeBytes()*3;}
    U storageBytes()const{return planeBytes()*4;}
};
struct Arena {
    std::unique_ptr<Byte,decltype(&std::free)> storage{nullptr,&std::free};
    Byte* get(){
        if(!storage){
            storage.reset(static_cast<Byte*>(std::calloc(1,JAL_UI_ARENA_BYTES)));
            if(!storage)throw std::bad_alloc();
        }
        return storage.get();
    }
};
struct Control {
    U x,y,w,h,id,parent,role,flags,size,ink;
    std::string name,value;
    // Original DIP coordinates above are the only interactive geometry.
    U captionOffset=0,captionScale=0;
    struct Field {
        U horizontal=0,vertical=0,caret=0,selection=0,hintInk=0,options=0;
        std::string hint;
        U clipX=0,clipY=0; // left/right and top/bottom ancestor insets, in DIP
        bool clipped()const{return (options&1024)!=0;}
        bool custom()const{return options!=0;}
        bool readOnly()const{return (options&256)!=0;}
        bool monospace()const{return (options&512)!=0;}
    } field;
    // The centre and scale are in device pixels. Stops are in DIP, so
    // caption transforms and icon insets never restart the gradient.
    struct InkWave {
        float x=0,y=0,front=0,unit=0;
        U colors[4]{},band=0;
        explicit operator bool()const{return unit>0;}
        float stop(int i)const{
            return (front-64.f+(i==0?0:i==1?band&255:i==2?band>>8:104))*unit;
        }
    } wave;
    bool cropped()const{return (captionScale>>31)!=0;}
    U labelWidth()const{return cropped()?captionScale&65535:w;}
    U labelHeight()const{return cropped()?(captionScale>>16)&32767:h;}
    float captionX()const{return cropped()?-float(captionOffset&65535):captionScale?(float(captionOffset&65535)-8000)*.001f:0.f;}
    float captionY()const{return cropped()?-float(captionOffset>>16):captionScale?(float(captionOffset>>16)-8000)*.001f:0.f;}
    float captionWidth()const{return captionScale&&!cropped()?float(captionScale&65535)*.001f:1.f;}
    float captionHeight()const{return captionScale&&!cropped()?float(captionScale>>16)*.001f:1.f;}
    bool enabled()const{return !(flags&1);}
    bool selected()const{return flags&2;}
    bool hexByte()const{
        return role==10&&(value.size()==7||value.size()==15)&&!value.compare(0,7,"JAL:hex")
            &&value.find_first_not_of("0123456789ABCDEF",7)==std::string::npos;
    }
    bool monoText()const{return (role==2&&(flags&128))||hexByte();}
    bool choiceMark()const{
        return role==3&&(flags&136)==128&&(value=="JAL:radio"||value=="JAL:check"||value=="JAL:mixed");
    }
    struct Range {
        size_t first=0,second=0,third=0,last=0;
        bool scrollbar=false;
        explicit operator bool()const{return first!=0;}
    };
    Range range()const{
        if(role!=3||name!=" "||(flags&40)!=32)return {};
        auto a=value.find('\t');
        if(!a||a==std::string::npos)return {};
        auto b=value.find('\t',a+1);
        if(b==std::string::npos)return {};
        auto c=value.find('\t',b+1);
        if(c==std::string::npos)return {};
        auto d=value.find('\t',c+1);
        if(d==std::string::npos||d+2>value.size())return {};
        auto number=[&](size_t start,size_t end,bool integer=false){
            if(!integer&&start<end&&value[start]=='-')++start;
            bool dot=false;
            for(size_t i=start;i<end;i++){
                auto ch=value[i];
                if(ch>='0'&&ch<='9')continue;
                if(integer||dot||i==start||i+1==end||ch!='.')return false;
                dot=true;
            }
            return start<end;
        };
        if(!number(a+1,b)||!number(b+1,c)||!number(c+1,d))return {};
        char axis=value[d+1];
        bool scroll=axis=='X'||axis=='Y';
        if(!scroll&&axis!='H'&&axis!='V')return {};
        if(d+2!=value.size()&&(!scroll||value[d+2]!='\t'||value.size()-d>8||!number(d+3,value.size(),true)))return {};
        return {a,b,c,d,scroll};
    }
    std::string accessibleName()const{
        if(hexByte()&&value.size()==15)return "0x"+value.substr(7)+" · "+name;
        if(choiceMark())return name==" "?"切换选中状态":name;
        if(role!=3||value.empty()||((flags&1)&&value=="JAL:busy"))return name;
        if(auto r=range())
            return value.substr(0,r.first)+" "+value.substr(r.third+1,r.last-r.third-1)+" ("+
                   value.substr(r.first+1,r.second-r.first-1)+" … "+value.substr(r.second+1,r.third-r.second-1)+")";
        return value;
    }
    bool interactive()const{return (role>=3&&role<=5)||(role>=9&&role<=12)||(role>=14&&role<=23);}
};
struct Frame {
    struct Occluder {U before,x,y,w,h;bool shield;};
    std::vector<Occluder> occluders;
    std::vector<Control> controls;
    Arena arena;
    ComputePlan plan;
    U width=0,height=0;
    bool requested=false,compute=false,invalid=true;
    bool expandVertices=true,bgra=false,forceCompute=false,drawSwitches=false,snapshot=false;
    // GSK can paint plain rectangles and text. Analytic shape shaders
    // need the material pass instead of independently blended spans.
    bool shaderShapes=false;
    bool animated()const{return requested;}
    bool filtered()const{return compute;}
    void invalidate(){invalid=true;}
    bool decode(U w,U h,U pw,U ph,bool metadata=false){
        if(frame.size()>frameLimit)return false;
        width=pw;height=ph;
        U flags=metadata|(U(invalid)<<1)|(U(expandVertices&&!forceCompute)<<2)|
            (U(forceCompute)<<3)|(U(bgra)<<4)|(U(drawSwitches)<<5)|(U(snapshot&&!shaderShapes)<<6)|(U(shaderShapes)<<7);
        invalid=true;
        if(!jalUiFrame(arena.get(),reinterpret_cast<uint64_t>(this),U(frame.size()),w,h,pw,ph,flags))return false;
        invalid=metadata;
        return true;
    }
    void node(const Byte* p){
        U links=word(p+20),style=word(p+24),n=word(p+28);
        const char* name=reinterpret_cast<const char*>(p+40);
        controls.push_back({word(p+4),word(p+8),word(p+12),word(p+16),
          links&65535,links>>16,style&255,(style>>8)&255,style>>16,word(p+32),
          std::string(name,n),std::string(name+n,word(p+36))});
        if(word(p)==18){
            auto tail=p+40+n+word(p+36);
            controls.back().captionOffset=word(tail);
            controls.back().captionScale=word(tail+4);
        }else if(word(p)==21){
            auto tail=p+40+n+word(p+36);
            // The JAL decoder has checked the suffix, UTF-8 and content area.
            auto& f=controls.back().field;
            f.horizontal=word(tail);f.vertical=word(tail+4);
            f.caret=word(tail+8);f.selection=word(tail+12);f.hintInk=word(tail+16);
            f.options=word(tail+20)&65535;
            if(f.clipped()){f.clipX=word(tail+24);f.clipY=word(tail+28);}
            f.hint.assign(reinterpret_cast<const char*>(tail+(f.clipped()?32:24)),word(tail+20)>>16);
        }
    }
    std::vector<Byte> atlas,frame;
    std::vector<Vertex> vertices;
    std::vector<Quad> instances;
    Color background{};
};
}
