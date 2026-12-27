Texture2D<float> atlas : register(t0);
SamplerState filterAtlas : register(s0);
// One ui::Quad per instance. Corners of a four-vertex triangle strip use
// the visible rectangle, while the gradient, UVs and radius use the full box.
cbuffer Screen : register(b0) { float2 scale; }
struct In {
    float4 box:POSITION;
    float4 clip:TEXCOORD0;
    float4 top:COLOR0;
    float4 bottom:COLOR1;
    float radius:TEXCOORD1;
    uint slot:TEXCOORD2;
};
struct Out { float4 pos:SV_Position; float2 uv:TEXCOORD0; float4 dist:TEXCOORD1; float4 ink:COLOR; float2 edge:TEXCOORD2; nointerpolation float4 bounds:TEXCOORD3; nointerpolation float4 stops:TEXCOORD4; };
Out vertexMain(In v, uint corner:SV_VertexID) {
    Out o;
    o.bounds=v.clip;
    // A rasterizer visits pixel centres. Expand only its work rectangle,
    // then integrate the original continuous clip in the fragment stage.
    float2 p=float2(corner&1?ceil(v.clip.z):floor(v.clip.x),corner&2?ceil(v.clip.w):floor(v.clip.y));
    float2 center=(v.box.xy+v.box.zw)*.5;
    float2 t=(p-v.box.xy)/(v.box.zw-v.box.xy);
    precise float2 pos=p*scale+float2(-1,1);
    o.pos=float4(pos,0,1);
    // JUI1 cells use normalized UVs. DirectWrite masks are already
    // rasterized for this pixel phase and use integer texture loads.
    bool glyph=(v.slot&0x80000000u)!=0;
    bool lcd=glyph&&(v.slot&0x20000000u)!=0;
    bool shape=(v.slot&0x40000000u)!=0;
    bool segment=!glyph&&(v.slot&0x20000000u)!=0;
    bool ramp=(v.slot&0xf0000000u)==0x10000000u;
    o.uv=glyph?float2(v.slot&0xffff,(v.slot>>16)&0x1fff)+(p-v.box.xy)*float2(lcd?3:1,1):
        (v.slot&&!shape&&!segment&&!ramp?(float2(v.slot%16,v.slot/16)+t)/16:float2(-1,-1));
    o.dist=float4(p-center,v.box.zw-center-v.radius);
    o.ink=lerp(v.top,v.bottom,t.y);
    o.stops=0;
    if(glyph&&v.radius>0){
        o.dist=v.top;
        o.stops=v.bottom;
    }
    o.edge=float2(v.radius,shape?(v.slot&0xffff)/256.0:(lcd?-10:glyph?-1:segment?-2.0-float(v.slot&1u):0));
    if((v.slot&0xfe000000u)==0x08000000u){
        o.uv=float2(v.slot&4095u,(v.slot>>12)&4095u);
        o.edge.y=-8.0-float((v.slot>>24)&1u);
    }else if((v.slot&0xfc000000u)==0x1c000000u){
        float part=float(v.slot&0x007fffffu)/8388607.0;
        float spread=(v.slot&0x01800000u)?part:1.0;
        float zero=(v.slot&0x01000000u)?0.0:(v.slot&0x00800000u)?1.0:part;
        o.edge=float2(4.0+((v.slot&0x02000000u)?-spread:spread),zero-6.0);
    }else if(ramp&&(v.slot&0x08000000u)){
        uint b=v.slot>>13;
        o.edge=float2(float(v.slot&4095u)/4095.0*((v.slot&4096u)?-1.0:1.0),
                      float(b&4095u)/4095.0*((b&4096u)?-1.0:1.0)-6.0);
    }else if(ramp)o.edge=float2(float(v.slot&65535u)/65535.0*((v.slot&65536u)?-1.0:1.0),-4);
    return o;
}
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
float4 pixelCoverage(Out v) {
    float4 coverage=0;
    if(v.edge.y< -9.5){
        int3 g=int3(v.uv,0);
        float3 mask=float3(atlas.Load(g-int3(1,0,0)),atlas.Load(g),atlas.Load(g+int3(1,0,0)));
        coverage=float4(mask,max(max(mask.r,mask.g),mask.b));
    }else if(v.edge.y< -7.5){
        coverage=sectorMask(v.dist.x,v.dist.y,v.dist.z+v.edge.x,v.dist.w+v.edge.x,
                            v.edge.x,v.uv.x,v.uv.y,v.edge.y< -8.5);
    }else if(v.edge.y< -4.5){
        float t=saturate(.5+.5*v.dist.x/v.dist.z);
        float f=t*t*(3-2*t),slope=6*t*(1-t)*v.dist.w/v.dist.z;
        float a=v.edge.x,b=v.edge.y+6;
        if(a>2.0){
            float2 first=max(v.pos.xy-.5,v.bounds.xy);
            float2 begin=first-v.pos.xy,span=min(v.pos.xy+.5,v.bounds.zw)-first;
            coverage=signedAreaMask(v.dist.x,v.dist.y,v.dist.z,v.dist.w,a-4.0,b,begin.x,begin.y,span.x,span.y);
        }else{
            float u=v.dist.y+v.dist.w-abs(a)*(2*v.dist.w)*(a<0?f:1-f);
            float z=v.dist.w-v.dist.y-abs(b)*(2*v.dist.w)*(b<0?f:1-f);
            float top=saturate(.5+u/sqrt(1+a*a*slope*slope));
            float bottom=saturate(.5+z/sqrt(1+b*b*slope*slope));
            coverage=max(0.0,top+bottom-1);
        }
    }else if(v.edge.y< -3.5){
        float t=saturate(.5+.5*v.dist.x/v.dist.z);
        float h=v.dist.w*2;
        float start=abs(v.edge.x)*h*(v.edge.x<0?1-t:t);
        coverage=saturate(v.dist.y+v.dist.w-start+.5)*saturate((v.dist.w-v.dist.y)/max(.0001,h-start));
    }else if(v.edge.y< -1.5){
        float2 axis=(v.dist.zw-.5)*float2(1,v.edge.y< -2.5?-1:1);
        float t=clamp(dot(v.dist.xy,axis)/max(dot(axis,axis),1.e-8),-1,1);
        coverage=saturate(v.edge.x+.5-length(v.dist.xy-t*axis));
    }else if(v.edge.y<0){
        coverage=atlas.Load(int3(v.uv,0));
    }else{
        // Reconstruct the centre contour from the outer box. Both sides of a
        // stroke use its screen-space gradient, including at a tight corner.
        float halfStroke=v.edge.y*0.5;
        float2 centreHalf=max(v.dist.zw+v.edge.x-halfStroke,float2(0.0001,0.0001));
        float radius=clamp(v.edge.x-halfStroke,0.0,min(centreHalf.x,centreHalf.y));
        float2 q=abs(v.dist.xy)-centreHalf+radius;
        float d=length(max(q,float2(0.0,0.0)))+min(max(q.x,q.y),0.0)-radius;
        float aa=max(length(float2(ddx(d),ddy(d))),0.0001);
        float sd=halfStroke>0.0?abs(d)-halfStroke:d;
        float alpha=(v.edge.x>0.0||halfStroke>0.0)?1.0-smoothstep(-aa*0.5,aa*0.5,sd):1.0;
        if(v.uv.x>=0)alpha*=atlas.SampleLevel(filterAtlas,v.uv,0);
        coverage=alpha;
    }
    return coverage;
}
// Dual-source blending on one render target. Ordinary premultiplied
// draws use the same destination attenuation in all three channels.
struct Blend {float4 color:SV_Target0; float4 coverage:SV_Target1;};
float3 glyphRGB(float packed){
    uint c=uint(packed);
    return float3((c>>16)&255,(c>>8)&255,c&255)/255.0;
}
Blend pixelMain(Out v) {
    float2 extent=max(0,min(v.pos.xy+.5,v.bounds.zw)-max(v.pos.xy-.5,v.bounds.xy));
    if((v.edge.y==-1||v.edge.y==-10)&&v.edge.x>0){
        float d=length(v.pos.xy-v.dist.xy)/v.dist.w-v.dist.z+64;
        uint band=uint(v.edge.x+.5);
        float a=band&255,b=band>>8;
        uint i=d<a?0:(d<b?1:2);
        float l=d<a?0:(d<b?a:b),r=d<a?a:(d<b?b:104);
        v.ink=float4(lerp(glyphRGB(v.stops[i]),glyphRGB(v.stops[i+1]),saturate((d-l)/(r-l))),1);
    }
    v.ink=saturate(v.ink)*(extent.x*extent.y);
    float4 mask=pixelCoverage(v);
    Blend o;
    o.color=v.ink*mask;
    o.coverage=v.ink.a*mask;
    return o;
}
