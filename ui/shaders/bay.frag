#version 450
layout(set=0,binding=0,std430) readonly buffer Font {uint data[];} atlas;
layout(location=0) in vec2 uv;
layout(location=1) in vec4 dist;
layout(location=2) in vec4 ink;
layout(location=3) in float radius;
layout(location=0) out vec4 pixel;
float coverage(ivec2 p){
    p=clamp(p,ivec2(0),ivec2(511));
    uint word=atlas.data[p.y*128+p.x/4];
    return float((word>>((p.x%4)*8))&255u)/255.0;
}
void main(){
    vec2 d=max(abs(dist.xy)-dist.zw,vec2(0.0));
    float a=radius>0.0?clamp(radius+.5-length(d),0.0,1.0):1.0;
    vec2 p=uv*512.0-.5;
    ivec2 t=ivec2(floor(p));
    vec2 s=fract(p);
    float mask=mix(mix(coverage(t),coverage(t+ivec2(1,0)),s.x),
                   mix(coverage(t+ivec2(0,1)),coverage(t+ivec2(1)),s.x),s.y);
    pixel=ink*(a*mask);
}
