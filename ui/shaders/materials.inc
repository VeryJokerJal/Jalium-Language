// This file is the shader source for Metal, D3D12 and Vulkan. The Wasm
// renderer compiles the same filter functions with Clang's float4 extension.
// Bytes in the working surfaces are premultiplied sRGB, R in the low byte.
#if defined(__METAL_VERSION__)
#include <metal_stdlib>
using namespace metal;
#define V4(a,b,c,d) float4(a,b,c,d)
#define FP(x) as_type<float>(x)
#define F(i) FP(args[param+(i)])
#define SEED args[param+30]
struct MaterialKernel {
    device const uint* args;
    device uint* image;
    uint job;
#elif defined(__cplusplus)
namespace ui {
using uint=unsigned;
using float4=float __attribute__((ext_vector_type(4)));
#define V4(a,b,c,d) float4{a,b,c,d}
#define F(i) params[i]
#define SEED __builtin_bit_cast(uint,params[30])
#define SOFTWARE_FX 1
struct MaterialKernel {
    const float* params;
    const uint* mesh;
#define STOP(i) mesh[i]
    uint* image;
    uint width,height,pitch;
    float sqrt(float n){return __builtin_sqrtf(n);}
    float abs(float n){return __builtin_fabsf(n);}
    float floor(float n){return __builtin_floorf(n);}
    float min(float a,float b){return lo(a,b);}
    float max(float a,float b){return hi(a,b);}
#else
#ifdef VULKAN
[[vk::binding(0,0)]] StructuredBuffer<uint> args;
[[vk::binding(1,0)]] RWStructuredBuffer<uint> image;
[[vk::push_constant]] cbuffer Dispatch {uint job;};
#else
StructuredBuffer<uint> args:register(t0);
RWStructuredBuffer<uint> image:register(u0);
cbuffer Dispatch:register(b0){uint job;};
#endif
#define V4(a,b,c,d) float4(a,b,c,d)
#define FP(x) asfloat(x)
#define F(i) FP(args[param+(i)])
#define SEED args[param+30]
#endif
#ifndef SOFTWARE_FX
#define STOP(i) args[param+121+(i)]
#define width args[job+5]
#define height args[job+6]
#define pitch args[job+4]
#define param args[job+8]
#endif
float clip01(float a){return max(0.f,min(1.f,a));}
// Exact overlap of a half-open interval with a destination pixel.
// The min/max form also covers a subpixel interval inside one pixel.
float intervalMask(float center,float first,float last){
    return max(0.f,min(center+.5f,last)-max(center-.5f,first));
}
float ramp(float a){a=clip01(a);return a*a*(3.f-2.f*a);}
float4 channels(uint v){
#ifdef SOFTWARE_FX
    using Bytes4=unsigned char __attribute__((ext_vector_type(4)));
    return __builtin_convertvector(__builtin_bit_cast(Bytes4,v),float4);
#else
    return V4(float(v&255),float((v>>8)&255),float((v>>16)&255),float(v>>24));
#endif
}
float4 decode(uint v){return channels(v)*(1.f/255.f);}
uint encode(float4 c){
    return uint(clip01(c.x)*255.f+.5f)|(uint(clip01(c.y)*255.f+.5f)<<8)|
        (uint(clip01(c.z)*255.f+.5f)<<16)|(uint(clip01(c.w)*255.f+.5f)<<24);
}
float4 blend4(float4 a,float4 b,float k){return a+(b-a)*k;}
float grain(uint x,uint y,uint seed){
    uint v=(x*1597334677u)^(y*3812015801u)^(seed*1013904223u);
    v^=v>>16;v*=2246822519u;v^=v>>13;
    return float(v&65535u)/65535.f-.5f;
}
float4 asColor(uint argb){
    float alpha=float(argb>>24)*(1.f/255.f);
    return V4(float((argb>>16)&255),float((argb>>8)&255),float(argb&255),255.f)*(alpha/255.f);
}
// Interpolate stop locations before colors. A repeated stop is a hard edge
// with one physical pixel of coverage, even on fractional DPI boundaries.
uint meshAt(uint x,uint y){
    uint stride=2*uint(F(5)),columns=uint(F(4));
    float tx=clip01((float(x)+.5f-F(0))/F(2))*float(columns-1);
    uint col=uint(tx)<columns-1?uint(tx):columns-2;
    float u=tx-float(col),py=float(y)+.5f-F(1);
    uint first=col*stride;
    float prev=0.f;
    float4 c=V4(0.f,0.f,0.f,0.f);
    for(uint i=0;i<stride;i+=2){
        uint j=first+i;
        float pos=(float(STOP(j))*(1.f-u)+float(STOP(j+stride))*u)*(F(3)*.0001f);
        float4 b=blend4(asColor(STOP(j+1)),asColor(STOP(j+stride+1)),u);
        if(i==0)c=b;
        else{
            float span=max(1.f,pos-prev);
            float k=clip01(.5f+(py-.5f*(pos+prev))/span);
            c=blend4(c,b,k);
        }
        if(pos>py+.5f)break;
        prev=pos;
    }
    float noise=grain(x,y,9u)*F(6)*c.w;
    c.x=min(c.w,c.x+noise);c.y=min(c.w,c.y+noise);c.z=min(c.w,c.z+noise);
    return encode(c+decode(image[y*pitch+x])*(1.f-c.w));
}
float4 tap(uint base,float x,float y){
    x=max(0.f,min(float(width-1),x));y=max(0.f,min(float(height-1),y));
    uint ix=uint(x),iy=uint(y),i=base+iy*pitch+ix;
    uint j=i+(ix+1<width?1u:0u),d=iy+1<height?pitch:0u;
    return blend4(blend4(decode(image[i]),decode(image[j]),x-float(ix)),
                  blend4(decode(image[i+d]),decode(image[j+d]),x-float(ix)),y-float(iy));
}
// Each blur pass reads only the fully completed previous plane. The capture
// is clipped to the frame boundary, never to a panel's rounded silhouette.
uint blurAt(uint x,uint y,bool vertical){
    uint pos=vertical?y:x,limit=vertical?height:width;
    uint stride=vertical?pitch:1u,src=(vertical?pitch*height:0u)+y*pitch+x;
    uint n=uint(F(34)),stepSize=uint(F(33));
    uint plus=0,minus=0;
    if(F(8)==3.f&&n!=0){
        // Perpendicular jitter alternates per tap. Never wrap into another row.
        uint orth=vertical?x:y,span=vertical?width:height,delta=vertical?1u:pitch;
        plus=orth+1<span?delta:0u;
        minus=orth>0?delta:0u;
    }
    bool odd=((x+y+n)&1u)!=0;
    // The sum never exceeds 255 * 65536. All intermediate integer values
    // fit in the 24 significant bits of each lane, including half-up rounding.
    float4 c=channels(image[odd?src+plus:src-minus])*F(56);
    for(uint k=1;k<=n;k++){
        uint d=k*stepSize;
        uint l=src-(pos<d?pos:d)*stride;
        uint r=src+(limit-pos-1<d?limit-pos-1:d)*stride;
        odd=!odd;
        l=odd?l+plus:l-minus;r=odd?r+plus:r-minus;
        c+=(channels(image[l])+channels(image[r]))*F(56+k);
    }
    c=c*(1.f/65536.f)+.5f;
    return uint(c.x)|(uint(c.y)<<8)|(uint(c.z)<<16)|(uint(c.w)<<24);
}
float roundedDistance(float x,float y,float a,float b,float r){
    float dx=abs(x)-a+r,dy=abs(y)-b+r;
    float u=max(dx,0.f),v=max(dy,0.f);
    return sqrt(u*u+v*v)+min(max(dx,dy),0.f)-r;
}
// Shared by the native compute pipeline and the software fragment kernel.
// Static atlas indices occupy the low byte. The shape tag is generated in
// JAL, never read from an unchecked packet as an atlas address.
// Integrate the absolute difference between the trace and its baseline
// over the visible part of a pixel. If the trace crosses the baseline,
// the two triangular pieces contribute independently. The caller applies
// the pixel's rectangular coverage to the normalized result.
float signedAreaMask(float x,float y,float a,float b,float delta,float zero,
                     float dx,float dy,float spanX,float spanY){
    float t=min(1.0f,max(0.0f,0.5f+0.5f*(x+dx+spanX*0.5f)/a));
    float level=(zero==0.0f?1.0f-abs(delta):0.0f)+abs(delta)*(delta<0.0f?1.0f-t:t);
    float scale=1.0f/max(spanY,0.000001f);
    float rise=abs(delta)*b*spanX*scale/a;
    float sampleY=b+y+dy;
    float traceY=(level*2.0f*b-sampleY)*scale;
    float baseY=min(1.0f,max(0.0f,(zero*2.0f*b-sampleY)*scale));
    float leftY=traceY-rise*0.5f,rightY=traceY+rise*0.5f;
    float u0=min(1.0f,max(0.0f,leftY))-baseY,u1=min(1.0f,max(0.0f,rightY))-baseY;
    float inner=0.5f*(u1*abs(u1)-u0*abs(u0));
    float outer=min(rise,max(0.0f,-leftY))*baseY+min(rise,max(0.0f,rightY-1.0f))*(1.0f-baseY);
    return rise<0.001f?abs(min(1.0f,max(0.0f,traceY))-baseY):(inner+outer)/max(0.001f,rise);
}
// Elliptical signed distance in screen pixels. Keep the turn polynomial
// synchronized with UI.Plots.hitRing and the JAL snapshot renderer.
float sectorMask(float x,float y,float a,float b,float inner,float first,float after,bool joined){
    float u=x/a,v=y/b,k=sqrt(u*u+v*v);
    float radius=min(a,b),gx=u/a,gy=v/b;
    float grad=sqrt(gx*gx+gy*gy);
    float px=grad>0.0f?k/grad:radius;
    float radial=min(1.0f,max(0.0f,(1.0f-k)*px+0.5f));
    if(inner>0.0f)radial-=min(1.0f,max(0.0f,(inner/radius-k)*px+0.5f));
    if(radial<=0.0f||(first<0.5f&&after>3999.5f))return max(0.0f,radial);
    float dx=abs(u),dy=abs(v),t=min(dx,dy)/max(0.00000001f,max(dx,dy)),q=t*t;
    float phi=t*(636.535874f+q*(q*(114.762712f+q*(q*13.277836f-54.277507f))-210.298916f));
    float angle=dx>dy?1000.0f-phi:phi;
    if(v>0.0f)angle=2000.0f-angle;
    if(u<0.0f)angle=4000.0f-angle;
    float unit=max(0.0001f,k*radius*0.0015707963f);
    if(joined){
        // Extend the earlier slice below the next slice's one-pixel ramp.
        if(after<3999.5f&&(angle-after)*unit>0.5f)return 0.0f;
        return first<0.5f?radial:radial*min(1.0f,max(0.0f,0.5f+(angle-first)*unit));
    }
    float offset=abs(angle-(first+after)*0.5f);
    float span=(after-first)*0.5f-min(offset,4000.0f-offset);
    return radial*min(1.0f,max(0.0f,0.5f+span*unit));
}
// Match screen derivatives in a 2x2 fragment quad. Compute and Wasm have
// no ddx/ddy. Take the neighbour on the same pixel pair, including for
// helper lanes outside the visible scissor. Do this only in the AA band.
float pairStep(uint p){return (p&1u)!=0u?-1.f:1.f;}
float sdfCoverage(float d,float dx,float dy,bool clipEdge){
    float aa=clipEdge?abs(dx)+abs(dy):sqrt(dx*dx+dy*dy);
    return ramp(.5f-d/max(aa,.0001f));
}
#ifdef SOFTWARE_FX
#define MASK_WORD(i) ((const uint*)UI_clipData)[i]
#define MASK_FLOAT(i) __builtin_bit_cast(float,MASK_WORD(i))
#else
#define MASK_WORD(i) args[args[job+12]+(i)]
#define MASK_FLOAT(i) FP(MASK_WORD(i))
#endif
float clipDistance(uint p,float x,float y,float a,float b){
    // TL, TR, BR, BL, in device pixels. Radii were clamped before upload.
    uint corner=x>0.f?(y>0.f?2u:1u):(y>0.f?3u:0u);
    return roundedDistance(x,y,a,b,MASK_FLOAT(p+6+corner));
}
// Signed distance and the vector from the fragment to the closest edge.
// Even-odd membership is independent of winding and repeated points.
float4 polygonEdge(uint p,float x,float y,bool coverageOnly){
    uint count=MASK_WORD(p+2u);
    float best=1.e30f,hx=0.f,hy=0.f;
    bool inside=false;
    float ax=MASK_FLOAT(p+1u+2u*count),ay=MASK_FLOAT(p+2u+2u*count);
    for(uint i=0u;i<count&&i<128u;++i){
        float bx=MASK_FLOAT(p+3u+i*2u),by=MASK_FLOAT(p+4u+i*2u);
        // Outside the AA band only ray crossings matter. Bloom still
        // needs the full edge vector, even deep inside the contour.
        if(coverageOnly){
            if(min(ay,by)>y+.5f||max(ay,by)<y-.5f||max(ax,bx)<x-.5f){
                ax=bx;ay=by;continue;
            }
            if(min(ax,bx)>x+.5f){
                if((ay>y)!=(by>y))inside=!inside;
                ax=bx;ay=by;continue;
            }
        }
        // Use the same arithmetic in either winding direction.
        bool swapEnds=ay>by||(ay==by&&ax>bx);
        float ox=swapEnds?bx:ax,oy=swapEnds?by:ay;
        float vx=(swapEnds?ax:bx)-ox,vy=(swapEnds?ay:by)-oy;
        if((ay>y)!=(by>y)){
            float cx=ox+(y-oy)*vx/vy;
            if(x<cx)inside=!inside;
        }
        float along=clip01(((x-ox)*vx+(y-oy)*vy)/max(vx*vx+vy*vy,1.e-20f));
        float u=(ox-x)+along*vx,v=(oy-y)+along*vy;
        float dist=u*u+v*v;
        if(dist<best){best=dist;hx=u;hy=v;}
        ax=bx;ay=by;
    }
    float d=sqrt(best);
    return V4(inside?-d:d,hx,hy,0.f);
}
float clipCoverage(uint p,uint px,uint py){
    float coverage=1.f;
    for(uint depth=0;p!=0u&&depth<17u;++depth){
        if(MASK_WORD(p+1)>=3u){
            float d=polygonEdge(p,float(px)+.5f,float(py)+.5f,true).x;
            float k=clip01(.5f-d);
            coverage=min(coverage,MASK_WORD(p+1)==4u?1.f-k:k);
            if(coverage<=0.f)break;
            p=MASK_WORD(p);
            continue;
        }
        if(MASK_WORD(p+1)==2u){
            coverage=min(coverage,intervalMask(float(px)+.5f,MASK_FLOAT(p+2),MASK_FLOAT(p+4))*
                                 intervalMask(float(py)+.5f,MASK_FLOAT(p+3),MASK_FLOAT(p+5)));
            p=MASK_WORD(p);
            continue;
        }
        float x=float(px)+.5f-MASK_FLOAT(p+2),y=float(py)+.5f-MASK_FLOAT(p+3);
        float a=MASK_FLOAT(p+4),b=MASK_FLOAT(p+5);
        float d=clipDistance(p,x,y,a,b);
        float k=d<0.f?1.f:0.f;
        if(abs(d)<1.f){
            float dx=clipDistance(p,x+pairStep(px),y,a,b)-d;
            float dy=clipDistance(p,x,y+pairStep(py),a,b)-d;
            k=sdfCoverage(d,dx,dy,true);
        }
        if(MASK_WORD(p+1)!=0u)k=1.f-k;
        coverage=min(coverage,k);
        if(coverage<=0.f)break;
        p=MASK_WORD(p);
    }
    return coverage;
}
uint maskedLayer(uint before,uint after,uint p,uint px,uint py){
    if(p==0u)return after;
    return encode(blend4(decode(before),decode(after),clipCoverage(p,px,py)));
}
// BloomTaper in logical units, including the projection of the inner
// glow onto the rounded rim. Both the CPU and GPU run this implementation.
float bloomHalo(float d,float size){
    float u=d/size,k=1.f/(1.f+u*u);
    return k*k;
}
float bloomArrival(float q){
    return 1080.f*q/(1.33f+sqrt(max(0.f,1.7689f-1.32f*q)));
}
float bloomTaper(float gap,float progress){
    float tip=.045f+.955f*ramp((gap+1.f)/48.f);
    return tip+(1.f-tip)*ramp((progress-.84f)/.16f);
}
float4 bloomPaint(float4 paint,float4 data,float px,float py,
                  float l,float t,float right,float bottom,float corner,uint slot,uint contour){
    float inv=1.f/max(.00001f,data.z);
    float x=(px-(l+right)*.5f)*inv,y=(py-(t+bottom)*.5f)*inv;
    float a=(right-l)*.5f*inv,b=(bottom-t)*.5f*inv,r=corner*inv;
    bool polygon=contour!=0u&&MASK_WORD(contour+1u)==3u;
    float4 nearest=V4(0.f,0.f,0.f,0.f);
    if(polygon)nearest=polygonEdge(contour,px,py,false);
    float sd=polygon?nearest.x*inv:roundedDistance(x,y,a,b,r);
    // At a half-covered edge, fused arithmetic can put sd on either
    // side of zero. Let the continuous mask own the entire AA fringe.
    if(sd*data.z>=.5f)return V4(0.f,0.f,0.f,0.f);
    float age=float(slot&2047u),clockMs=float((slot>>11)&2047u);
    float fade=data.w,progress=clip01(age/540.f);
    float strength=fade*ramp(age/55.f);
    float dx=(px-data.x)*inv,dy=(py-data.y)*inv;
    // The reference reserves 80 DIP vertically on its 82 DIP face.
    // Keep that travel and still cover a press on the extreme edge.
    float farX=a+abs(x-dx),farY=max(b+abs(y-dy),2.f*b-2.f);
    float reach=sqrt(farX*farX+farY*farY)+26.f;
    float front=reach*progress*(1.33f-.33f*progress);
    float dist=sqrt(dx*dx+dy*dy),edge=dist-front;
    float lit=ramp((40.f-edge)/70.f),endFade=ramp((progress-.64f)/.36f);
    float ahead=ramp((edge+6.f)/55.f),tail=ramp((-edge-6.f)/93.f);
    float flash=bloomHalo(dist,62.f)*(1.f-ramp(progress/.42f));
    float peak=(.38f*(1.f-ahead)*(1.f-tail)+.16f*flash)*(1.f-endFade);
    lit+=(1.f-lit)*endFade;
    // Source-over a 56% black veil to leave 44% of the unlit face.
    // Replacing it with the pressed highlight (not tinting the old face)
    // makes the settled colour independent of the previous button state.
    // Keep everything premultiplied, including the moving white shoulder.
    float4 white=V4(paint.w,paint.w,paint.w,paint.w);
    float4 dark=V4(0.f,0.f,0.f,.56f*paint.w);
    float4 face=blend4(blend4(dark,paint,lit),white,peak)*fade;
    if(sd>-23.f){
        float nx=x-min(a-r,max(r-a,x)),ny=y-min(b-r,max(r-b,y));
        float normal=1.f/max(.001f,sqrt(nx*nx+ny*ny));
        float ex=dx-sd*nx*normal,ey=dy-sd*ny*normal;
        if(polygon){ex=dx+nearest.y*inv;ey=dy+nearest.z*inv;}
        float border=sqrt(ex*ex+ey*ey),gap=front-border;
        float elapsed=clockMs-bloomArrival(border/reach);
        float localLight=strength*ramp((gap+5.f)/14.f);
        float hit=localLight*ramp((elapsed+5.f)/32.f)*(1.f-ramp((elapsed-30.f)/390.f));
        float z=-sd/(23.f*bloomTaper(gap,progress));
        float spread=(.48f*bloomHalo(z,.26f)+.35f*bloomHalo(z,.70f))*ramp((1.f-z)*2.f);
        float light=spread*(.56f*localLight+.88f*hit)+.28f*hit*bloomHalo(z,.65f)*ramp((1.f-z)*2.f);
        face.x=min(face.w,face.x+paint.x*light);
        face.y=min(face.w,face.y+paint.y*light);
        face.z=min(face.w,face.z+paint.z*light);
    }
    if(sd>-2.2f){
        float pulseAge=clockMs-bloomArrival(dist/reach);
        float pulse=ramp((pulseAge+6.f)/24.f)*(1.f-ramp((pulseAge-24.f)/390.f));
        float reached=strength*ramp((front-dist+4.f)/11.f);
        float gain=reached*(.24f+.49f*pulse);
        // The button already has its resting outline. Only the reached
        // part of that outline gets the transient, tapered stroke.
        float tip=clip01(.75f+1.45f*bloomTaper(front-dist,progress)+sd);
        float band=.45f*clip01(2.2f+sd)*reached+.55f*tip*clip01(reached*(1.f+pulse));
        face=blend4(face,blend4(paint,white,gain)*fade,band);
    }
    return face*(polygon?1.f:clip01(.5f-sd*data.z));
}
// Foreground stops are measured from 64 DIP behind the wave front.
// The original mask and brush opacity still own coverage at the edges.
float4 waveInk(uint at,float x,float y,float opacity){
    float dx=x-MASK_FLOAT(at+1u),dy=y-MASK_FLOAT(at+2u);
    float d=sqrt(dx*dx+dy*dy)/MASK_FLOAT(at+4u)-MASK_FLOAT(at+3u)+64.f;
    uint band=MASK_WORD(at+9u);
    float a=float(band&255u),b=float(band>>8);
    uint i=d<a?0u:(d<b?1u:2u);
    float left=d<a?0.f:(d<b?a:b),right=d<a?a:(d<b?b:104.f);
    return blend4(asColor(MASK_WORD(at+5u+i)),asColor(MASK_WORD(at+6u+i)),
                  clip01((d-left)/(right-left)))*opacity;
}
float shapeMask(float x,float y,float a,float b,float r,uint slot,uint px,uint py,float4 bounds){
    if((slot&0x20000000u)!=0u){
        float u=a-r-.5f,v=(b-r-.5f)*((slot&1u)!=0u?-1.f:1.f);
        float t=max(-1.f,min(1.f,(x*u+y*v)/max(u*u+v*v,1.e-8f)));
        x-=t*u;y-=t*v;
        return clip01(r+.5f-sqrt(x*x+y*y));
    }
    if((slot&0x10000000u)!=0u){
        float t=clip01(.5f+.5f*x/a);
        if((slot&0x08000000u)!=0u){
            uint high=slot>>13;
            float upper=float(slot&4095u)/4095.f*((slot&4096u)!=0u?-1.f:1.f);
            float lower=float(high&4095u)/4095.f*((high&4096u)!=0u?-1.f:1.f);
            if((slot&0x04000000u)!=0u){
                float part=float(slot&0x007fffffu)/8388607.f;
                float spread=(slot&0x01800000u)!=0u?part:1.f;
                float delta=(slot&0x02000000u)!=0u?-spread:spread;
                float zero=(slot&0x01000000u)!=0u?0.f:(slot&0x00800000u)!=0u?1.f:part;
                float l=max(float(px),bounds.x),top=max(float(py),bounds.y);
                float sx=min(float(px+1u),bounds.z)-l,sy=min(float(py+1u),bounds.w)-top;
                return signedAreaMask(x,y,a,b,delta,zero,l-float(px)-.5f,top-float(py)-.5f,sx,sy);
            }
            float f=t*t*(3.f-2.f*t),slope=6.f*t*(1.f-t)*b/a;
            float u=y+b-abs(upper)*(2.f*b)*(upper<0.f?f:1.f-f);
            float z=b-y-abs(lower)*(2.f*b)*(lower<0.f?f:1.f-f);
            float top=clip01(.5f+u/sqrt(1.f+upper*upper*slope*slope));
            float bottom=clip01(.5f+z/sqrt(1.f+lower*lower*slope*slope));
            return max(0.f,top+bottom-1.f);
        }
        float dy=(float(slot&65535u)/65535.f)*(2.f*b);
        float start=dy*((slot&65536u)!=0u?1.f-t:t);
        return clip01(y+b-start+.5f)*clip01((b-y)/max(.0001f,2.f*b-start));
    }
    if((slot&0xfe000000u)==0x08000000u)
        return sectorMask(x,y,a,b,r,float(slot&4095u),float((slot>>12)&4095u),(slot&0x01000000u)!=0u);
    float halfStroke=(slot&0x40000000u)!=0u?float(slot&65535u)/512.f:0.f;
    a=max(.0001f,a-halfStroke);b=max(.0001f,b-halfStroke);
    r=min(max(0.f,r-halfStroke),min(a,b));
    float d=roundedDistance(x,y,a,b,r);
    float sd=halfStroke>0.f?abs(d)-halfStroke:d;
    if(abs(sd)>=1.f)return sd<0.f?1.f:0.f;
    float dx=roundedDistance(x+pairStep(px),y,a,b,r)-d;
    float dy=roundedDistance(x,y+pairStep(py),a,b,r)-d;
    return sdfCoverage(sd,dx,dy,false);
}
float ipow(float a,uint n){
    float p=1.f;
    for(uint i=0;i<n;++i)p*=a;
    return p;
}
float shapeAt(float x,float y){
    float dx=x-F(0),dy=y-F(1);
    float a=dx*F(5)+dy*F(6),b=dy*F(5)-dx*F(6);
    uint n=uint(F(7));
    if(n<2)return roundedDistance(a,b,F(2),F(3),F(4));
    // Only round the corner patches, keeping straight sides straight.
    float radius=F(4),u=abs(a)-F(2)+radius,v=abs(b)-F(3)+radius;
    if(u<=0.f||v<=0.f||radius<=0.f)return max(u,v)-radius;
    float norm=max(u,v);
    float small=min(u,v)/norm;
    float sum=1.f+ipow(small,n);
    float root=1.f;
    for(uint m=0;m<4;++m)root+=(sum/ipow(root,n-1)-root)/float(n);
    float g=ipow(small,n-1);
    return (norm*root-radius)*(sum/root)/sqrt(1.f+g*g);
}
float fused(float x,float y,float d){
    for(uint i=0;i<uint(F(31));++i){
        uint j=36+5*i;
        float e=roundedDistance(x-F(j),y-F(j+1),F(j+2),F(j+3),F(j+4));
        float k=max(.001f,F(29)),s=max(0.f,k-abs(d-e));
        d=min(d,e)-s*s/(4.f*k);
    }
    return d;
}
float normalDistance(float x,float y){
    float d=0.f;
    if(F(31)>0.f||F(7)>0.f)d=fused(x,y,shapeAt(x,y));
    else {
        float dx=x-F(0),dy=y-F(1);
        d=roundedDistance(dx*F(5)+dy*F(6),dy*F(5)-dx*F(6),F(2),F(3),min(F(4)*1.5f,min(F(2),F(3))));
    }
    return d;
}
float4 filtered(float4 c,uint x,uint y){
    if(c.w==1.f&&F(8)==4.f&&F(11)==1.f&&F(12)==1.f&&F(13)==1.f&&F(14)==1.f&&
       F(15)==0.f&&F(16)==0.f&&F(17)==0.f&&F(18)==0.f&&F(19)==1.f&&F(10)==0.f){
        float l=c.x*.213f+c.y*.715f+c.z*.072f;
        float4 v=blend4((c-l)*1.5f+l,V4(F(20),F(21),F(22),1.f),F(23));
        return V4(clip01(v.x),clip01(v.y),clip01(v.z),1.f);
    }
    float a=c.w,scale=F(11)/max(a,.00001f);
    float4 v=(c*scale-.5f)*F(12)+.5f;
    float l=F(8)==4.f?v.x*.213f+v.y*.715f+v.z*.072f:v.x*.299f+v.y*.587f+v.z*.114f;
    v=(v-l)*(F(13)*(F(8)==4.f?1.5f:1.f))+l;
    float r=v.x,g=v.y,b=v.z;
    if(F(15)!=0.f||F(14)!=1.f){
        float t=r*.299f+g*.587f+b*.114f;
        float i=.596f*r-.274f*g-.322f*b,q=.211f*r-.523f*g+.312f*b;
        float u=i*F(14)-q*F(15),z=q*F(14)+i*F(15);
        v=V4(t+.956f*u+.621f*z,t-.272f*u-.647f*z,t-1.106f*u+1.703f*z,0.f);
    }
    l=v.x*.299f+v.y*.587f+v.z*.114f;
    v+=(l-v)*F(16);
    float4 tea=V4(.393f*v.x+.769f*v.y+.189f*v.z,.349f*v.x+.686f*v.y+.168f*v.z,
                  .272f*v.x+.534f*v.y+.131f*v.z,0.f);
    v=blend4(v,tea,F(17));
    v+=(1.f-2.f*v)*F(18);
    float alpha=a+(1.f-a)*F(23);
    v=blend4(v,V4(F(20),F(21),F(22),1.f),F(23)/max(.00001f,alpha));
    v=v*F(19)+grain(x,y,SEED)*F(10);
    return V4(clip01(v.x)*alpha,clip01(v.y)*alpha,clip01(v.z)*alpha,alpha);
}
// A fixed approximation keeps the freestanding and GPU kernels in step.
float attenuation(float d){
    float v=1.f/(1.f+min(32.f,d)/256.f);
    v*=v;v*=v;v*=v;v*=v;v*=v;v*=v;v*=v;return v*v;
}
// Only covered pixels inside the curved rim need the expensive optical path.
float4 insideAt(uint x,uint y,float d,float self,bool circle,bool isolated,bool shadowIsolated){
    uint at=y*pitch+x,base=2*pitch*height;
    float px=float(x)+.5f,py=float(y)+.5f;
    float vx=px-F(0),vy=py-F(1);
    float unit=max(.01f,F(35)),zone=min(40.f*unit,F(24)*.667f);
    float4 c=V4(0.f,0.f,0.f,0.f);
    if(F(8)==4.f&&-d<max(zone,13.f*unit)){
        float k=clip01(1.f+d/max(1.f,zone));
        float nx,ny,dx,dy;
        if(circle&&isolated){
            float inv=1.f/max(.0001f,self+F(4));
            dx=vx*inv;dy=vy*inv;nx=dx;ny=dy;
        }else{
            dx=normalDistance(px+.5f,py)-normalDistance(px-.5f,py);
            dy=normalDistance(px,py+.5f)-normalDistance(px,py-.5f);
            float inv=1.f/max(.0001f,sqrt(dx*dx+dy*dy));
            dx*=inv;dy*=inv;
            float radial=(F(31)>0.f?clip01(-self/(8.f*unit)):1.f)/max(.01f,sqrt(vx*vx+vy*vy));
            float gx=dx+vx*radial,gy=dy+vy*radial;
            float norm=1.f/max(.0001f,sqrt(gx*gx+gy*gy));
            nx=gx*norm;ny=gy*norm;
        }
        float shift=-(1.f-sqrt(max(0.f,1.f-k*k)))*F(24);
        float rx=float(x)+shift*nx,ry=float(y)+shift*ny;
        float dispersion=shift*F(25)*max(-1.f,min(1.f,vx*vy/max(1.f,F(2)*F(3))));
        if(dispersion==0.f)c=tap(base,rx,ry);
        else{
            float du=dispersion*nx/3.f,dv=dispersion*ny/3.f;
            float ix=floor(rx),iy=floor(ry),u=rx-ix,v=ry-iy;
            if(ix>=0.f&&iy>=0.f&&ix+1.f<float(width)&&iy+1.f<float(height)&&
               abs(3.f*du)<=min(u,1.f-u)&&abs(3.f*dv)<=min(v,1.f-v)){
                // Within one texel cell, bilinear sampling along a ray is
                // quadratic. The first and second moments of the seven
                // spectral weights replace 28 reads by these four.
                uint origin=base+uint(iy)*pitch+uint(ix);
                float4 tl=decode(image[origin]),tr=decode(image[origin+1u]);
                float4 bl=decode(image[origin+pitch]),br=decode(image[origin+pitch+1u]);
                float4 dx0=tr-tl,dy0=bl-tl,crossTerm=br-bl-dx0;
                float4 middle=blend4(blend4(tl,tr,u),blend4(bl,br,u),v);
                float4 slope=du*(dx0+v*crossTerm)+dv*(dy0+u*crossTerm);
                float4 bend=du*dv*crossTerm;
                c=middle+slope*V4(9.f/7.f,2.f/7.f,-2.f,0.f)+bend*V4(37.f/7.f,8.f/7.f,14.f/3.f,0.f);
                c=V4(min(c.w,c.x),min(c.w,c.y),min(c.w,c.z),c.w);
            }else{
                c=tap(base,rx,ry);
                float4 a=tap(base,rx+du,ry+dv),b=tap(base,rx-du,ry-dv);
                float4 e=tap(base,rx+2.f*du,ry+2.f*dv),f=tap(base,rx-2.f*du,ry-2.f*dv);
                float4 red=tap(base,rx+3.f*du,ry+3.f*dv),blue=tap(base,rx-3.f*du,ry-3.f*dv);
                c.x=min(c.w,(2.f*(red.x+e.x+a.x)+blue.x)/7.f);
                c.y=min(c.w,(e.y+2.f*(a.y+c.y+b.y))/7.f);
                c.z=min(c.w,(b.z+f.z+blue.z)/3.f);
            }
        }
        c=filtered(c,x,y);
        float depth=-d/unit;
        if(depth<13.f){
            // Light coordinates stay in the window's space as the shape
            // rotates. The two specular bands are local to the curved rim.
            float rim=depth-.75f;
            float edge=attenuation(2.f*rim*rim)+.15f*attenuation(depth*depth/18.f);
            float reflection;
            if(F(26)>=0.f&&F(27)>=0.f){
                float lx=F(26)-px,ly=F(27)-py;
                float dist=max(.001f,sqrt(lx*lx+ly*ly));
                float ratio=dist/max(1.f,1.5f*max(F(2),F(3)));
                float facing=ramp(((lx*dx+ly*dy)/dist+.3f)/1.3f);
                float strength=clip01(1.f-ratio);
                reflection=facing*(.2f+.8f*strength*strength)+.6f*attenuation(ratio*ratio/.15f);
            }else{
                float direction=.70710678f*(dx+dy);
                reflection=.15f+.16f*max(ramp((.2f-direction)/1.2f),.5f*ramp((.2f+direction)/1.2f));
            }
            float shine=edge*reflection*(.55f+.3f*F(28));
            float pyRaised=py+3.f*unit;
            float high=vy+3.f*unit;
            float dropped=circle?sqrt(vx*vx+high*high)-F(4):shapeAt(px,pyRaised);
            if(!shadowIsolated)dropped=fused(px,pyRaised,dropped);
            float inner=max(ramp(1.f+dropped/(8.f*unit)),.2f*ramp(1.f-depth/8.f));
            float shade=1.f-.12f*inner*ramp(depth*.25f);
            float alpha=c.w;
            c=c*shade+shine*shade*alpha;
            c=V4(min(alpha,c.x),min(alpha,c.y),min(alpha,c.z),alpha);
        }
    }else{
        c=filtered(decode(image[base+at]),x,y);
    }
    return c;
}
uint compositeAt(uint x,uint y){
    uint pixel=image[y*pitch+x];
    float4 back=decode(pixel);
    float px=float(x)+.5f,py=float(y)+.5f;
    // The derivative of an unfused circular distance is radial. Avoid
    // tracing the entire sibling list four more times outside a blend.
    float vx=px-F(0),vy=py-F(1);
    bool circle=F(7)==0.f&&F(2)==F(4)&&F(3)==F(4);
    float self=circle?sqrt(vx*vx+vy*vy)-F(4):shapeAt(px,py);
    float d=self;
    bool owns=true,isolated=true,shadowIsolated=true;
    if(F(8)!=5.f&&F(31)>0.f){
        // Cover the bridge on this side only. Siblings own their interiors.
        for(uint i=0;i<uint(F(31));++i){
            uint j=36+i*5;
            float vx2=px-F(j),vy2=py-F(j+1);
            // SDF changes by at most the translation length. If this
            // bound holds it holds for the shifted shadow samples too.
            float influence=self+F(29)+max(2.f,8.f*F(35));
            if(max(abs(vx2)-F(j+2),abs(vy2)-F(j+3))>influence)continue;
            float e=roundedDistance(vx2,vy2,F(j+2),F(j+3),F(j+4));
            if(e<influence)shadowIsolated=false;
            if(e<self+F(29)+2.f)isolated=false;
            if(e<self||(e==self&&(F(j)<F(0)||(F(j)==F(0)&&F(j+1)<F(1))))){
                owns=false;
                break;
            }
        }
        if(owns&&!isolated)d=fused(px,py,d);
    }
    if(F(8)==5.f){
        float mask=F(32)>0.f?ramp(.5f-d/(2.f*F(32))):clip01(.5f-d);
        float a=mask*F(9)*F(23);
        pixel=encode(back*(1.f-a)+V4(F(20),F(21),F(22),1.f)*a);
    }else if(owns&&F(8)==4.f&&d>1.f){
        if(!shadowIsolated||d<=28.f*F(35)+1.f){
            float low=vy-4.f*F(35);
            float sd=circle?sqrt(vx*vx+low*low)-F(4):shapeAt(px,py-4.f*F(35));
            if(!shadowIsolated)sd=fused(px,py-4.f*F(35),sd);
            if(sd>0.f){
                float a=.10f*ramp(1.f-sd/(24.f*F(35)))*F(9);
                pixel=encode(back*(1.f-a)+V4(0.f,0.f,0.f,a));
            }
        }
    }else if(owns){
        float cover=(F(8)==4.f?ramp(.5f-.5f*d):clip01(.5f-d))*F(9);
        if(cover>0.f){
            float4 c=insideAt(x,y,d,self,circle,isolated,shadowIsolated);
            pixel=encode(cover==1.f?c:blend4(back,c,cover));
        }
    }
    return pixel;
}
#ifdef SOFTWARE_FX
};
}
#undef SOFTWARE_FX
#else
// Tile headers refer only to quads touched by this 16x16 bin, in painter order.
float atlasValue(uint x,uint y){
    uint i=y*512+x;
    return float((args[i/4]>>(8*(i%4)))&255)/255.f;
}
float glyphMask(uint slot,float u,float v){
    float x=min(511.f,max(0.f,(float(slot%16)+u)*32.f-.5f));
    float y=min(511.f,max(0.f,(float(slot/16)+v)*32.f-.5f));
    uint i=uint(x),j=uint(y),k=i<511?i+1:i,l=j<511?j+1:j;
    float a=atlasValue(i,j),b=atlasValue(i,l);
    return a+(atlasValue(k,j)-a)*(x-i)+(b+(atlasValue(k,l)-b)*(x-i)-a-(atlasValue(k,j)-a)*(x-i))*(y-j);
}
#define Q(i) FP(args[q+(i)])
uint quadsAt(uint x,uint y,uint tile){
    uint head=param+tile*2,offset=args[head],n=args[head+1];
    uint dst=args[job+11]!=0?args[job+10]:image[y*pitch+x];
    float px=float(x)+.5f,py=float(y)+.5f;
    for(uint i=0;i<n;++i){
        uint q=args[offset+i];
        float area=intervalMask(px,Q(4),Q(6))*intervalMask(py,Q(5),Q(7));
        if(area<=0.f)continue;
        float u=(px-Q(0))/(Q(2)-Q(0)),v=(py-Q(1))/(Q(3)-Q(1));
        float4 a=V4(Q(8),Q(9),Q(10),Q(11)),b=V4(Q(12),Q(13),Q(14),Q(15));
        float4 c=blend4(a,b,clip01(v));
        float mask=1.f;
        uint slot=args[q+17];
        uint contour=0u;
        if(args[job+12]!=0u)contour=MASK_WORD((q-65536u)/18u);
        uint brush=contour>>16;contour&=65535u;
        if(brush!=0u)c=waveInk(brush,px,py,c.w);
        if((slot&0xff000000u)==0x04000000u)c=bloomPaint(a,b,px,py,Q(0),Q(1),Q(2),Q(3),Q(16),slot,contour);
        else if(slot>0u&&slot<256u)mask=glyphMask(slot,u,v);
        else if(slot!=0u||Q(16)>0.f)mask=shapeMask(px-(Q(0)+Q(2))*.5f,py-(Q(1)+Q(3))*.5f,
                                                   (Q(2)-Q(0))*.5f,(Q(3)-Q(1))*.5f,Q(16),slot,x,y,V4(Q(4),Q(5),Q(6),Q(7)));
        mask*=area;
        if(contour!=0u)mask*=clipCoverage(contour,x,y);
        dst=encode(c*mask+decode(dst)*(1.f-mask*c.w));
    }
    return dst;
}
void run(uint tx,uint ty){
    if(tx>=args[job+2]||ty>=args[job+3])return;
    uint x=tx+args[job],y=ty+args[job+1],op=args[job+7];
    uint at=y*pitch+x,plane=pitch*height;
    if(op==0)image[at]=quadsAt(x,y,ty/16*args[job+9]+tx/16);
    else if(op==1)image[at+plane]=blurAt(x,y,false);
    else if(op==2)image[at+2*plane]=blurAt(x,y,true);
    else if(op==3||op==5){
        uint result=op==3?compositeAt(x,y):meshAt(x,y);
        image[at]=maskedLayer(image[at],result,args[job+11],x,y);
    }
    else{
        uint pixel=image[at];
        if(param!=0)pixel=(pixel&0xff00ff00u)|((pixel&255u)<<16)|((pixel>>16)&255u);
        image[at+3*plane]=pixel;
    }
}
#undef width
#undef height
#undef pitch
#undef param
#undef Q
#if defined(__METAL_VERSION__)
};
kernel void materials(device const uint* args [[buffer(0)]],device uint* image [[buffer(1)]],
                      constant uint& job [[buffer(2)]],uint2 pos [[thread_position_in_grid]]){
    MaterialKernel fx={args,image,job};
    fx.run(pos.x,pos.y);
}
#else
[numthreads(8,8,1)]
void materials(uint3 pos:SV_DispatchThreadID){run(pos.x,pos.y);}
#endif
#undef FP
#endif
#undef STOP
#undef SEED
#undef F
#undef V4
