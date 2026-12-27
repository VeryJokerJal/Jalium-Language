#version 450
layout(location=0) in vec4 position;
layout(location=1) in vec4 local;
layout(location=2) in vec4 color;
layout(location=3) in vec4 param;
layout(location=0) out vec2 uv;
layout(location=1) out vec4 dist;
layout(location=2) out vec4 ink;
layout(location=3) out vec2 edge;
layout(location=4) out vec2 domain;
void main(){
    gl_Position=vec4(position.x,-position.y,0,1);
    uv=position.zw;dist=local;ink=color;edge=param.xy;domain=param.zw;
}
