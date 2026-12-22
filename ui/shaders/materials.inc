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
        if(px<Q(4)||py<Q(5)||px>=Q(6)||py>=Q(7))continue;
        float u=(px-Q(0))/(Q(2)-Q(0)),v=(py-Q(1))/(Q(3)-Q(1));
        float4 a=V4(Q(8),Q(9),Q(10),Q(11)),b=V4(Q(12),Q(13),Q(14),Q(15));
        float4 c=blend4(a,b,v);
        float mask=1.f;
        if(Q(16)>0.f)mask=clip01(.5f-roundedDistance(px-(Q(0)+Q(2))*.5f,py-(Q(1)+Q(3))*.5f,
                                              (Q(2)-Q(0))*.5f,(Q(3)-Q(1))*.5f,Q(16)));
        if(args[q+17]!=0)mask=glyphMask(args[q+17],u,v);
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
    else if(op==3)image[at]=compositeAt(x,y);
    else if(op==5)image[at]=meshAt(x,y);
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
