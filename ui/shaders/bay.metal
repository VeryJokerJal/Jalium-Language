#include <metal_stdlib>
using namespace metal;
struct Vertex { float4 position, distance, ink, params; };
struct Varying { float4 position [[position]]; float2 uv; float4 distance, ink; float2 edge, domain; };
vertex Varying vertexMain(uint index [[vertex_id]], device const Vertex* list [[buffer(0)]]) {
    Vertex v=list[index];
    return {float4(v.position.xy,0,1),v.position.zw,v.distance,v.ink,v.params.xy,v.params.zw};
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
fragment float4 pixelMain(Varying p [[stage_in]],texture2d<float> atlas [[texture(0)]]) {
    float2 size=max(fwidth(p.domain),float2(1.e-8f));
    float2 covers=saturate((min(p.domain+.5f*size,float2(1.f))-max(p.domain-.5f*size,float2(0.f)))/size);
    p.ink=saturate(p.ink)*(covers.x*covers.y);
    constexpr sampler linearFilter(coord::normalized,address::clamp_to_edge,filter::linear);
    if(p.edge.y< -7.5f)return p.ink*sectorMask(p.distance.x,p.distance.y,p.distance.z+p.edge.x,p.distance.w+p.edge.x,
                                                p.edge.x,p.uv.x,p.uv.y,p.edge.y< -8.5f);
    if(p.edge.y< -4.5f){
        float t=saturate(.5f+.5f*p.distance.x/p.distance.z);
        float f=t*t*(3-2*t),slope=6*t*(1-t)*p.distance.w/p.distance.z;
        float a=p.edge.x,b=p.edge.y+6;
        if(a>2.0){
            float2 begin=max(-p.domain/size,float2(-.5f));
            return p.ink*signedAreaMask(p.distance.x,p.distance.y,p.distance.z,p.distance.w,
                                        a-4.f,b,begin.x,begin.y,covers.x,covers.y);
        }
        float u=p.distance.y+p.distance.w-abs(a)*(2*p.distance.w)*(a<0?f:1-f);
        float z=p.distance.w-p.distance.y-abs(b)*(2*p.distance.w)*(b<0?f:1-f);
        float top=saturate(.5f+u/sqrt(1+a*a*slope*slope));
        float bottom=saturate(.5f+z/sqrt(1+b*b*slope*slope));
        return p.ink*max(0.0f,top+bottom-1.f);
    }
    if(p.edge.y< -3.5f){
        float t=saturate(.5f+.5f*p.distance.x/p.distance.z);
        float h=p.distance.w*2.f;
        float start=abs(p.edge.x)*h*(p.edge.x<0.f?1.f-t:t);
        return p.ink*(saturate(p.distance.y+p.distance.w-start+.5f)*saturate((p.distance.w-p.distance.y)/max(.0001f,h-start)));
    }
    if(p.edge.y< -1.5f){
        float2 axis=(p.distance.zw-.5f)*float2(1.f,p.edge.y< -2.5f?-1.f:1.f);
        float t=clamp(dot(p.distance.xy,axis)/max(dot(axis,axis),1.e-8f),-1.f,1.f);
        return p.ink*saturate(p.edge.x+.5f-length(p.distance.xy-t*axis));
    }
    // Reconstruct the centre contour from the outer box. Both sides of a
    // stroke use its screen-space gradient, including at a tight corner.
    float halfStroke=p.edge.y*0.5f;
    float2 centreHalf=max(p.distance.zw+p.edge.x-halfStroke,float2(0.0001f,0.0001f));
    float radius=clamp(p.edge.x-halfStroke,0.f,min(centreHalf.x,centreHalf.y));
    float2 q=abs(p.distance.xy)-centreHalf+radius;
    float d=length(max(q,float2(0.f,0.f)))+min(max(q.x,q.y),0.f)-radius;
    float aa=max(length(float2(dfdx(d),dfdy(d))),0.0001f);
    float sd=halfStroke>0.f?abs(d)-halfStroke:d;
    float alpha=(p.edge.x>0.f||halfStroke>0.f)?1.f-smoothstep(-aa*0.5f,aa*0.5f,sd):1.f;
    return p.ink*(alpha*atlas.sample(linearFilter,p.uv).r);
}
