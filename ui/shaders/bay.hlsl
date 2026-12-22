Texture2D<float> atlas : register(t0);
SamplerState filterAtlas : register(s0);
struct In { float4 pos:POSITION; float4 dist:TEXCOORD0; float4 ink:COLOR; float4 param:TEXCOORD1; };
struct Out { float4 pos:SV_Position; float2 uv:TEXCOORD0; float4 dist:TEXCOORD1; float4 ink:COLOR; float r:TEXCOORD2; };
Out vertexMain(In v) {
    Out o;
    o.pos=float4(v.pos.xy,0,1);o.uv=v.pos.zw;o.dist=v.dist;o.ink=v.ink;o.r=v.param.x;
    return o;
}
float4 pixelMain(Out v) : SV_Target {
    float2 d=max(abs(v.dist.xy)-v.dist.zw,0);
    float alpha=v.r>0?saturate(v.r+.5-length(d)):1;
    return v.ink*(alpha*atlas.Sample(filterAtlas,v.uv));
}
