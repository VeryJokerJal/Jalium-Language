#pragma once
#include "commands.hpp"
#include <string_view>

namespace ui {
// A channel belongs to one window and exactly one user-initiated transfer.
// Paths, file descriptors and clipboard handles never cross into the scene.
struct DocumentTransfer {
    static constexpr U maxBytes=16u<<20;
    static constexpr const char* extensions[]={"txt","csv","tsv","json","xlsx"};
    U id=0,type=0,offset=0;
    bool writing=false;
    std::string data;

    static U format(const Control& c){
        if(c.role!=14&&c.role!=15)return 0;
        if(!(c.flags&128))return 0;
        static constexpr const char* names[]={"","csv","tsv","json","xlsx","clipboard","cut","sheet"};
        for(U i=1;i<=7;++i)if(c.value==names[i])return i;
        return 0;
    }
    bool begin(U target,U kind,bool save,const std::string& value={}){
        if(id||!target||target>65535||kind>7||(kind==7&&save)||(kind==6&&!save))return false;
        if(!kind&&save&&value.size()>4096)return false;
        id=target;type=kind;writing=save;offset=0;
        if(!kind&&save)data=value;
        return true;
    }
    bool begin(const Control& c){
        auto kind=format(c);
        if(!c.enabled()||(c.flags&64)||(c.role!=14&&c.role!=15)||((c.flags&128)&&!kind))return false;
        return begin(c.id,kind,c.role==15,c.value);
    }
    void clear(){
        id=type=offset=0;
        writing=false;
        std::string().swap(data);
    }
    bool clipboard()const{return type==5||type==6;}
    bool select(std::string_view suffix){
        if(!id||suffix.empty())return false;
        for(U i=0;i<=4;i++){
            if(type==7?i==0:type!=i)continue;
            std::string_view ext(extensions[i]);
            if(ext.size()!=suffix.size())continue;
            size_t j=0;
            for(;j<ext.size();++j){
                char ch=suffix[j];
                if((ch>='A'&&ch<='Z'?ch+32:ch)!=ext[j])break;
            }
            if(j==ext.size()){type=i;return true;}
        }
        return false;
    }

    // 0 completed, 1 yield to the event loop, 75 refused or oversized,
    // -1 failed scene. A final write acknowledgement belongs to the OS
    // operation, so copying never commits a cut before the clipboard succeeds.
    template<class AppType>
    int advance(AppType& app,std::vector<Byte>& frame,U width,U height,U scale,U flags){
        if(!id||!type||type>6||offset>data.size()||data.size()>maxBytes)return 75;
        const U token=0x80000000u|(type<<16)|id;
        for(int packet=0;packet<8;packet++){
            U n=writing?0:std::min<U>(4096,U(data.size())-offset);
            bool last=!writing&&offset+n==data.size();
            if(!app.request(writing?21:20,width,height,token|(last?0x40000000u:0u),
                    offset,scale,flags,frame,writing?std::string():data.substr(offset,n)))return -1;
            if(!app.accepted)return 75;
            if(writing){
                if(app.block.size()>4096||(!app.blockEnd&&app.block.size()!=4096)||
                   app.block.size()>maxBytes-offset)return 75;
                data+=app.block;
                offset=U(data.size());
                if(app.blockEnd)return 0;
            }else{
                offset+=n;
                if(last)return 0;
            }
        }
        return 1;
    }
};
}
