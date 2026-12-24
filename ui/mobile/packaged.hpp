#pragma once
#include <fstream>
#include "wasm3.h"

// A bundled, immutable scene per window. Only read/write are linked, no WASI,
// JIT, network or filesystem imports. Wasm3 borrows the image until teardown.
class MobileScene {
    IM3Environment env=nullptr;
    IM3Runtime vm=nullptr;
    IM3Function main=nullptr;
    std::vector<unsigned char> program;
    unsigned char input[32+4096]{};
    unsigned cursor=0,size=0;
    std::vector<unsigned char>* output=nullptr;
    static m3ApiRawFunction(readByte){
        m3ApiReturnType(uint32_t)
        auto& s=*static_cast<MobileScene*>(m3_GetUserData(runtime));
        m3ApiReturn(s.cursor<s.size?s.input[s.cursor++]:256)
    }
    static m3ApiRawFunction(writeByte){
        m3ApiGetArg(uint32_t,v)
        auto& s=*static_cast<MobileScene*>(m3_GetUserData(runtime));
        if(!s.output||s.output->size()>=ui::frameLimit)return "frame too large";
        s.output->push_back(static_cast<unsigned char>(v));
        m3ApiSuccess()
    }
    static bool ok(M3Result error){
        if(error)fprintf(stderr,"Jalium mobile scene: %s\n",error);
        return !error;
    }
public:
    unsigned state=0;
    MobileScene()=default;
    MobileScene(const MobileScene&)=delete;
    ~MobileScene(){
        if(vm)m3_FreeRuntime(vm);
        if(env)m3_FreeEnvironment(env);
    }
    bool open(const std::string& path){
        std::ifstream file(path,std::ios::binary|std::ios::ate);
        auto length=file.tellg();
        if(env||length<8||length>(32<<20))return false;
        program.resize(size_t(length));
        if(!file.seekg(0).read(reinterpret_cast<char*>(program.data()),length))return false;
        env=m3_NewEnvironment();
        if(!env||!(vm=m3_NewRuntime(env,512*1024,this)))return false;
        IM3Module m=nullptr;
        if(!ok(m3_ParseModule(env,&m,program.data(),uint32_t(program.size()))))return false;
        if(!ok(m3_LoadModule(vm,m))){m3_FreeModule(m);return false;}
        return ok(m3_LinkRawFunction(m,"env","read","i()",readByte))&&
               ok(m3_LinkRawFunction(m,"env","write","v(i)",writeByte))&&
               ok(m3_FindFunction(&main,vm,"main"));
    }
    bool request(unsigned kind,unsigned w,unsigned h,unsigned x,unsigned y,unsigned scale,
                 unsigned flags,std::vector<unsigned char>& frame,const std::string& text){
        if(!main||text.size()>4096)return false;
        if(kind==7||kind==20)y=unsigned(text.size());
        unsigned header[]={0x31554a00|kind,w,h,x,y,scale,flags|32,state};
        memcpy(input,header,sizeof header);
        memcpy(input+32,text.data(),text.size());
        size=32+unsigned(text.size());cursor=0;
        frame.clear();output=&frame;
        uint32_t status=1;
        bool success=ok(m3_CallV(main))&&ok(m3_GetResultsV(main,&status));
        output=nullptr;
        if(!success||status||frame.size()<16||cursor!=size)return false;
        state=ui::word(frame.data()+8);
        return true;
    }
};
