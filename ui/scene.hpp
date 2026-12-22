// Same bounded display list reader for GPU hosts and the software Wasm.
// No window, allocation, JS callback or OS handle crosses this boundary.
#pragma once
namespace ui {
using U = unsigned;
using Byte = unsigned char;
static_assert(sizeof(U)==4 && sizeof(float)==4,"32-bit lanes required");
constexpr U frameLimit=262144, atlasBytes=2048+512*512;
inline U word(const Byte* p) {
    return U(p[0]) | U(p[1])<<8 | U(p[2])<<16 | U(p[3])<<24;
}
inline float lo(float a,float b){return a<b?a:b;}
inline float hi(float a,float b){return a>b?a:b;}
inline float sat(float v){return lo(1,hi(0,v));}
struct Color {
    float r,g,b,a;
    Color operator*(float k) const {return {r*k,g*k,b*k,a*k};}
    Color operator+(Color c) const {return {r+c.r,g+c.g,b+c.b,a+c.a};}
};
inline Color color(U c){
    const float a=float(c>>24)/255;
    return {float(c>>16&255)*a/255,float(c>>8&255)*a/255,float(c&255)*a/255,a};
}
struct Bounds {float l,t,r,b;};
inline Bounds intersect(Bounds a,Bounds b){
    return {hi(a.l,b.l),hi(a.t,b.t),lo(a.r,b.r),lo(a.b,b.b)};
}
struct Quad {
    Bounds box,visible;
    Color top,bottom;
    float radius;
    U slot;
    float u(float x) const {return slot?((slot%16)+(x-box.l)/(box.r-box.l))/16:2.f/512;}
    float v(float y) const {return slot?((slot/16)+(y-box.t)/(box.b-box.t))/16:2.f/512;}
    Color ink(float y) const {
        float k=sat((y-box.t)/(box.b-box.t));
        return top*(1-k)+bottom*k;
    }
};
inline U scalar(const Byte*& text,const Byte* end) {
    U c=*text++;
    if(c<128)return c;
    if(c<194||c>244)return 0;
    U count=c<224?1:c<240?2:3;
    U value=c&(63>>count);
    for(U i=0;i<count;++i){
        if(text==end||(*text&192)!=128)return 0;
        value=(value<<6)|(*text++&63);
    }
    if((count==2&&value<2048)||(count==3&&value<65536)||
       (value>=0xd800&&value<=0xdfff)||value>0x10ffff)return 0;
    return value;
}
// Coordinates are logical units. Resolve clipping before emitting quads,
// keeping the original box as the gradient, rounding and glyph UV domain.
template<class Surface>
bool replay(Surface& surface,const Byte* bytes,U size,const Byte* font,U w,U h,U pw,U ph){
    if(size<16||size>frameLimit||word(bytes)!=size||word(bytes+4)!=0x3149554a||
       !w||!h||!pw||!ph||pw>8192||ph>8192||pw*ph>16777216)return false;
    const float sx=float(pw)/w,sy=float(ph)/h;
    Bounds clips[17]={{0,0,float(pw),float(ph)}};
    U depth=0,count=0,nodes=0,effects=0;
    bool requested=false;
    U ids[512];
    surface.clear(color(word(bytes+12)));
    auto emit=[&](Bounds b,Color a,Color z,float r,U glyph){
        if(++count>16384)return false;
        Bounds v=intersect(b,clips[depth]);
        if(v.l<v.r&&v.t<v.b)
            surface.draw(Quad{b,v,a,z,lo(r,lo(b.r-b.l,b.b-b.t)*.5f),glyph});
        return true;
    };
    const Byte* p=bytes+16;
    const Byte* end=bytes+size;
    while(p<end){
        if(end-p<32)return false;
        U op=word(p),x=word(p+4),y=word(p+8),a=word(p+12),b=word(p+16),r=word(p+28);
        if((x|y|a|b|r)>65535)return false;
        Color top=color(word(p+20)),bottom=color(word(p+24));
        p+=32;
        Bounds box{x*sx,y*sy,(x+a)*sx,(y+b)*sy};
        if(op==1){
            if(!emit(box,top,bottom,r*lo(sx,sy),0))return false;
        }else if(op==2){
            if(depth==16)return false;
            clips[depth+1]=intersect(clips[depth],box);
            ++depth;
        }else if(op==3){
            if(!depth)return false;
            --depth;
        }else if(op==4){
            if(!b||b>512||a>4096||U(end-p)<a)return false;
            const Byte* last=p+a;
            float pen=float(x),unit=b/26.f;
            while(p<last){
                U c=scalar(p,last);
                if(!c)return false;
                U slot=1;
                for(U i=1;i<256;++i)if(word(font+i*8)==c){slot=i;break;}
                float l=pen-3*unit;
                if(!emit({l*sx,y*sy,(l+32*unit)*sx,(y+32*unit)*sy},top,top,0,slot))return false;
                pen+=word(font+slot*8+4)*unit/64;
            }
        }else if(op==7){
            // Fixed part followed by zero to four (x,y,w,h,r) neighbors.
            if(!a||!b||end-p<88||++effects>32)return false;
            auto get=[&](U n){return word(p+4*n);};
            U kind=word(p-8),num=get(19);
            if(kind<1||kind>5||num>4||(num&&kind!=4)||U(end-p)<88+20*num||
               get(0)>1000||get(1)>64||get(2)>1000||get(3)>4000||get(4)>4000||
               get(5)>4000||get(6)>360||get(7)>1000||get(8)>1000||get(9)>1000||
               get(10)>4000||get(11)>128||get(12)>1000||get(13)>65535||get(14)>65535||
               get(15)>1000||get(16)==1||get(16)>8||get(17)>128||get(20)>360||get(21)>64000)return false;
            for(U i=22;i<22+5*num;i+=5){
                if(!get(i+2)||!get(i+3)||(get(i)|get(i+1)|get(i+2)|get(i+3)|get(i+4))>65535)return false;
            }
            if(get(0))surface.effect(p-32,box,clips[depth],sx,sy);
            p+=88+20*num;
        }else if(op==9){
            U columns=word(p-12),rows=word(p-8);
            if(!a||!b||++effects>32||r>1000||columns<2||columns>256||rows<2||rows>32||
               U(end-p)<columns*rows*8)return false;
            for(U i=0;i<columns*rows;++i){
                U t=word(p+8*i);
                if(t>65535||(i%rows&&t<word(p+8*(i-1))))return false;
            }
            surface.effect(p-32,box,clips[depth],sx,sy);
            p+=columns*rows*8;
        }else if(op==8){
            if(requested||x||y||a||b||r||word(p-12)||word(p-8))return false;
            requested=true;
            surface.animate();
        }else if(op==6){
            // Accessible controls are siblings of the drawing layer. Validate
            // all IDs, parent references and both UTF-8 spans before dispatch.
            if(depth||nodes>=512||end-p<8||!r||r>4096)return false;
            U links=word(p-12),id=links&65535,parent=links>>16;
            U style=word(p-8),role=style&255,pt=style>>16,len=word(p+4);
            if(!id||!role||role>15||!pt||pt>512||len>4096||U(end-p)<8+r+len)return false;
            bool found=!parent;
            for(U i=0;i<nodes;++i){
                if(ids[i]==id)return false;
                if(ids[i]==parent)found=true;
            }
            if(!found)return false;
            ids[nodes++]=id;
            auto start=p-32;
            p+=8;
            const Byte* last=p+r;
            while(p<last)if(!scalar(p,last))return false;
            last+=len;
            while(p<last)if(!scalar(p,last))return false;
            surface.node(start);
        }else return false;
    }
    return depth==0;
}
}
