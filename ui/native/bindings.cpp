// Only the trusted, statically linked JAL program receives the context
// token. No pointers from the scene protocol are accepted or retained.
#include "commands.hpp"
#include <stdexcept>

static ui::Frame& context(uint64_t token){return *reinterpret_cast<ui::Frame*>(token);}
bool uiRead(uint64_t token,uint8_t* data,uint32_t n,uint8_t* font,uint32_t size){
    auto& scene=context(token);
    if(n!=scene.frame.size()||n<16||size!=2048||scene.atlas.size()!=ui::atlasBytes)return false;
    memcpy(data,scene.frame.data(),n);
    memcpy(font,scene.atlas.data(),size);
    return true;
}
void uiMetadata(uint64_t token,const uint32_t* offsets,uint32_t count,
                const uint32_t* covers,uint32_t coverCount,const uint32_t* waves,uint32_t words,
                uint32_t bg,bool animate,bool compute){
    auto& scene=context(token);
    scene.background=ui::color(bg);
    scene.requested=animate;
    scene.compute=compute;
    scene.controls.clear();
    scene.occluders.clear();
    uint32_t before=0;
    for(uint32_t i=0;i<coverCount;i++){
        while(before<count&&offsets[before]<covers[i])++before;
        auto p=scene.frame.data()+covers[i];
        scene.occluders.push_back({before,ui::word(p+4),ui::word(p+8),ui::word(p+12),ui::word(p+16),ui::word(p+20)!=0});
    }
    for(uint32_t i=0;i<count;i++)scene.node(scene.frame.data()+offsets[i]);
    for(uint32_t i=0;i<words;i+=10){
        for(auto& c:scene.controls)if(c.id==waves[i]&&(c.role==2||c.role==3)&&c.enabled()){
            static_assert(sizeof(c.wave)==9*sizeof(uint32_t),"JAL ink profile");
            std::memcpy(&c.wave,waves+i+1,sizeof(c.wave));
            break;
        }
    }
    scene.plan.pending=false;
    scene.vertices.clear();
    scene.instances.clear();
}
template<class T> static void upload(std::vector<T>& dst,const uint32_t* words,uint32_t n){
    if((n*4)%sizeof(T))throw std::invalid_argument("JAL vertex stride");
    dst.resize(n*4/sizeof(T));
    if(n)memcpy(dst.data(),words,n*4);
}
void uiInstances(uint64_t token,const uint32_t* words,uint32_t n){upload(context(token).instances,words,n);}
void uiVertices(uint64_t token,const uint32_t* words,uint32_t n){upload(context(token).vertices,words,n);}
#ifndef _WIN32
bool uiDispatch(uint64_t token,uint32_t offset,uint32_t x,uint32_t y){
    auto& encoder=*reinterpret_cast<ui::ComputePlan::Encoder*>(token);
    return encoder.call(encoder.context,offset,x,y);
}
#endif
void uiUpload(uint64_t token,const uint32_t* data,uint32_t n,uint32_t pitch){
    auto& scene=context(token);
    auto& plan=scene.plan;
    plan.width=scene.width;plan.height=scene.height;plan.pitch=pitch;
    if(!n)return;
    plan.pending=true;
#ifndef _WIN32
    plan.arena=scene.arena.get();
#endif
    if(n<65536)throw std::invalid_argument("JAL atlas prefix");
    plan.args.resize(n);
    memcpy(plan.args.data(),scene.atlas.data()+2048,512*512);
    memcpy(plan.args.data()+65536,data+65536,(n-65536)*4);
}
