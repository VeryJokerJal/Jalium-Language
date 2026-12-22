#pragma once
#include "scene.h"
#include "wasm-rt-exceptions.h"
#include "wasm-rt-impl.h"
// Each window owns a statically linked instance. No executable memory, child
// processes or downloadable code. Only the event and frame cross this boundary.
struct w2c_env {
    unsigned char input[32+4096]{};
    unsigned cursor=0,size=0;
    std::vector<unsigned char>* output=nullptr;
};
extern "C" u32 w2c_env_read(w2c_env* env){
    return env->cursor<env->size?env->input[env->cursor++]:256;
}
extern "C" void w2c_env_write(w2c_env* env,u32 v){
    if(env->output->size()>=ui::frameLimit)wasm_rt_trap(WASM_RT_TRAP_UNREACHABLE);
    env->output->push_back((unsigned char)v);
}
class MobileScene {
    w2c_scene instance{};
    w2c_env env{};
    bool ready=false,failed=false;
public:
    unsigned state=0;
    MobileScene(){wasm_rt_init();}
    MobileScene(const MobileScene&)=delete;
    ~MobileScene(){if(ready)wasm2c_scene_free(&instance);}
    bool request(unsigned kind,unsigned w,unsigned h,unsigned x,unsigned y,unsigned scale,
                 unsigned flags,std::vector<unsigned char>& frame,const std::string& text){
        if(failed||text.size()>4096)return false;
        if(kind==7||kind==20)y=unsigned(text.size());
        unsigned header[]={0x31554a00|kind,w,h,x,y,scale,flags|32,state};
        memcpy(env.input,header,sizeof header);
        memcpy(env.input+32,text.data(),text.size());
        env.size=32+unsigned(text.size());env.cursor=0;
        frame.clear();env.output=&frame;
        if(wasm_rt_impl_try()){failed=true;return false;}
        if(!ready){wasm2c_scene_instantiate(&instance,&env);ready=true;}
        if(w2c_scene_main(&instance)||frame.size()<16||env.cursor!=env.size)return false;
        state=ui::word(frame.data()+8);
        return true;
    }
};
