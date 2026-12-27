#version 450
layout(set=0,binding=0,std430) readonly buffer Font {uint data[];} atlas;
layout(location=0) in vec2 uv;
layout(location=1) in vec4 dist;
layout(location=2) in vec4 ink;
layout(location=3) in vec2 edge;
layout(location=4) in vec2 domain;
layout(location=0) out vec4 pixel;
float coverage(ivec2 p){
    p=clamp(p,ivec2(0),ivec2(511));
    uint word=atlas.data[p.y*128+p.x/4];
    return float((word>>((p.x%4)*8))&255u)/255.0;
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
void main(){
    vec2 stepSize=max(fwidth(domain),vec2(1.e-8));
    vec2 covers=clamp((min(domain+.5*stepSize,vec2(1))-max(domain-.5*stepSize,vec2(0)))/stepSize,0.,1.);
    vec4 source=clamp(ink,0.,1.)*(covers.x*covers.y);
    if(edge.y< -7.5){
        pixel=source*sectorMask(dist.x,dist.y,dist.z+edge.x,dist.w+edge.x,edge.x,uv.x,uv.y,edge.y< -8.5);
        return;
    }
    if(edge.y< -4.5){
        float t=clamp(.5+.5*dist.x/dist.z,0.0,1.0);
        float f=t*t*(3-2*t),slope=6*t*(1-t)*dist.w/dist.z;
        float a=edge.x,b=edge.y+6;
        if(a>2.0){
            vec2 begin=max(-domain/stepSize,vec2(-.5));
            pixel=source*signedAreaMask(dist.x,dist.y,dist.z,dist.w,a-4.0,b,begin.x,begin.y,covers.x,covers.y);
            return;
        }
        float u=dist.y+dist.w-abs(a)*(2*dist.w)*(a<0?f:1-f);
        float z=dist.w-dist.y-abs(b)*(2*dist.w)*(b<0?f:1-f);
        float top=clamp(.5+u/sqrt(1+a*a*slope*slope),0.0,1.0);
        float bottom=clamp(.5+z/sqrt(1+b*b*slope*slope),0.0,1.0);
        pixel=source*max(0.0,top+bottom-1);
        return;
    }
    if(edge.y< -3.5){
        float t=clamp(0.5+0.5*dist.x/dist.z,0.0,1.0);
        float h=dist.w*2.0;
        float start=abs(edge.x)*h*(edge.x<0.0?1.0-t:t);
        pixel=source*(clamp(dist.y+dist.w-start+0.5,0.0,1.0)*clamp((dist.w-dist.y)/max(0.0001,h-start),0.0,1.0));
        return;
    }
    if(edge.y< -1.5){
        vec2 axis=(dist.zw-0.5)*vec2(1.0,edge.y< -2.5?-1.0:1.0);
        float t=clamp(dot(dist.xy,axis)/max(dot(axis,axis),1.e-8),-1.0,1.0);
        pixel=source*clamp(edge.x+0.5-length(dist.xy-t*axis),0.0,1.0);
        return;
    }
    // Reconstruct the centre contour from the outer box. Both sides of a
    // stroke use its screen-space gradient, including at a tight corner.
    float halfStroke=edge.y*0.5;
    vec2 centreHalf=max(dist.zw+edge.x-halfStroke,vec2(0.0001,0.0001));
    float radius=clamp(edge.x-halfStroke,0.0,min(centreHalf.x,centreHalf.y));
    vec2 q=abs(dist.xy)-centreHalf+radius;
    float d=length(max(q,vec2(0.0,0.0)))+min(max(q.x,q.y),0.0)-radius;
    float aa=max(length(vec2(dFdx(d),dFdy(d))),0.0001);
    float sd=halfStroke>0.0?abs(d)-halfStroke:d;
    float a=(edge.x>0.0||halfStroke>0.0)?1.0-smoothstep(-aa*0.5,aa*0.5,sd):1.0;
    vec2 p=uv*512.0-.5;
    ivec2 t=ivec2(floor(p));
    vec2 s=fract(p);
    float mask=mix(mix(coverage(t),coverage(t+ivec2(1,0)),s.x),
                   mix(coverage(t+ivec2(0,1)),coverage(t+ivec2(1)),s.x),s.y);
    pixel=source*(a*mask);
}
