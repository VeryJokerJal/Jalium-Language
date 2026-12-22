#include <metal_stdlib>
using namespace metal;
struct Vertex { float4 position, distance, ink, params; };
struct Varying { float4 position [[position]]; float2 uv; float4 distance, ink; float radius; };
vertex Varying vertexMain(uint index [[vertex_id]], device const Vertex* list [[buffer(0)]]) {
    Vertex v=list[index];
    return {float4(v.position.xy,0,1),v.position.zw,v.distance,v.ink,v.params.x};
}
fragment float4 pixelMain(Varying p [[stage_in]],texture2d<float> atlas [[texture(0)]]) {
    constexpr sampler linearFilter(coord::normalized,address::clamp_to_edge,filter::linear);
    float2 d=max(abs(p.distance.xy)-p.distance.zw,0.0f);
    float alpha=p.radius>0?saturate(p.radius+0.5f-length(d)):1.0f;
    return p.ink*(alpha*atlas.sample(linearFilter,p.uv).r);
}
