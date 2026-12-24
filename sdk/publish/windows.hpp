#pragma once
#include "application.hpp"
namespace publishing {
string utf16(string_view text) {
    packages::checkUtf8(text);
    string out;
    for (size_t i=0;i<text.size();) {
        unsigned x=uint8_t(text[i++]);
        if (x>=128) {
            unsigned n=x<224?1:x<240?2:3;
            x&=(1u<<(6-n))-1;
            while (n--) x=(x<<6)|(text[i++]&63);
        }
        if (x>=65536) {
            x-=65536;
            out+=le(0xd800+(x>>10),2);
            x=0xdc00+(x&1023);
        }
        out+=le(x,2);
    }
    return out+le(0,2);
}
string versionNode(const string &key,string value,bool text,string children={}) {
    string data=le(0,2)+le(text?value.size()/2:value.size(),2)+le(text,2)+utf16(key);
    pad(data,4); data+=value;
    if (!children.empty()) {pad(data,4); data+=children;}
    put(data,0,data.size(),2); pad(data,4);
    return data;
}
string versionInfo(const App &a) {
    string v=le(a.major*65536+a.minor)+le(a.patch*65536);
    string fixed=le(0xfeef04bd)+le(65536)+v+v+le(63)+le(0)+le(0x40004)+le(1)+string(12,0);
    string fields;
    for (auto &item:std::map<string,string>{{"FileDescription",a.display},{"ProductName",a.display},
          {"CompanyName",a.publisher},{"FileVersion",a.version+".0"},{"ProductVersion",a.version+".0"},
          {"OriginalFilename",a.name+".exe"}})
        fields+=versionNode(item.first,utf16(item.second),true);
    return versionNode("VS_VERSION_INFO",fixed,false,
        versionNode("StringFileInfo",{},true,versionNode("040904B0",{},true,fields))+
        versionNode("VarFileInfo",{},true,versionNode("Translation",le(0x04b00409),false)));
}
// Three levels: type, resource id and language. Use RVA-relative data
// entries so the same image works at any load address.
string winResources(const App &a,unsigned rva) {
    auto icon=a.scaled(256);
    string group=le(0,2)+le(1,2)+le(1,2)+le(0)+le(1,2)+le(32,2)+le(icon.size())+le(1,2);
    std::map<unsigned,string> entries{{3,icon},{10,a.license},{14,group},{16,versionInfo(a)}};
    size_t at=16+entries.size()*8;
    string out(at+entries.size()*64,0);
    put(out,14,entries.size(),2);
    size_t id=16;
    for (auto &entry:entries) {
        put(out,id,entry.first); put(out,id+4,0x80000000|at);
        put(out,at+14,1,2); put(out,at+16,1); put(out,at+20,0x80000000|(at+24));
        put(out,at+38,1,2); put(out,at+40,1033); put(out,at+44,at+48);
        put(out,at+48,rva+out.size()); put(out,at+52,entry.second.size());
        out+=entry.second; pad(out,4); at+=64; id+=8;
    }
    return out;
}
struct Image {
    size_t pe,opt,table;
    unsigned count;
    struct Part {string name,bytes; unsigned rva,length,flags;};
    vector<Part> parts;
    vector<string> imports;
    size_t iat=0;
    Image(const string &s,uint32_t cpu) {
        pe=get(s,60); opt=pe+24; table=opt+240; count=get(s,pe+6,2);
        require(s.substr(0,2)=="MZ" && get(s,pe)==0x4550 && get(s,pe+4,2)==cpu &&
            get(s,pe+20,2)==240 && get(s,opt,2)==523 && get(s,opt+32)==4096 && get(s,opt+36)==512 &&
            get(s,opt+108)==16 && !get(s,opt+144) && table+40*count<=get(s,opt+60) && get(s,opt+60)<=s.size(),
            "invalid PE target or host layout");
        auto start=get(s,opt+120);
        for (size_t i=0;i<count;i++) {
            size_t p=table+40*i,offset=get(s,p+20),size=get(s,p+16);
            require(offset<=s.size() && size<=s.size()-offset);
            auto label=s.substr(p,8);
            label.resize(std::strlen(label.c_str()));
            auto addr=get(s,p+12);
            parts.push_back({label,s.substr(offset,size),addr,get(s,p+8),get(s,p+36)});
            if (start>=addr && start-addr<size) {
                iat=i;
                for (size_t j=start-addr;;j+=20) {
                    require(j+20<=size);
                    auto rec=s.substr(offset+j,20);
                    if (rec==string(20,0)) break;
                    imports.push_back(rec);
                }
            }
        }
        require(!imports.empty());
    }
};
// Merge the compiler's position-independent scene and the D3D12 host.
// Keep the host's protected IAT directory and shift the scene thunks once.
string windows(const App &a,const string &program) {
    auto out=a.software("d3d12-"+a.arch+".exe");
    auto cpu=a.arch=="arm64"?0xaa64:0x8664;
    Image host(out,cpu),scene(program,cpu);
    size_t opt=host.opt;
    require(out.find("Jalium.UI/1")!=out.npos && out.size()%512==0 &&
            host.table+40*(host.count+scene.count+2)<=get(out,opt+60) &&
            (scene.count==2 || scene.count==3) && scene.iat==1 &&
            scene.parts[0].name==".text" && scene.parts[0].flags==0x60000020 &&
            scene.parts[0].rva==get(program,scene.opt+16) &&
            scene.parts[1].name==".idata" && scene.parts[1].flags==0xc0000040 &&
            (scene.count==2 || (scene.parts[2].name==".bss" && scene.parts[2].flags==0xc0000080 &&
                               scene.parts[2].bytes.empty())),"incompatible Windows renderer or scene");
    unsigned next=get(out,opt+56),delta=next-scene.parts[0].rva;
    auto &iat=scene.parts[1];
    std::unordered_set<unsigned> adjusted;
    string imports;
    for (auto &entry:host.imports) {
        auto address=get(entry,16),start=get(out,opt+208);
        require(start && address>=start && address-start+8<=get(out,opt+212));
        imports+=entry;
    }
    for (auto &entry:scene.imports) {
        for (unsigned i:{0,12,16}) {
            auto addr=get(entry,i);
            require(addr>=iat.rva && addr-iat.rva<iat.length);
            put(entry,i,addr+delta);
            if (i==12 || !adjusted.insert(addr).second) continue;
            for (size_t j=addr-iat.rva;;j+=8) {
                auto name=get(iat.bytes,j);
                require(get(iat.bytes,j+4)==0);
                if (!name) break;
                require(name>=iat.rva && name-iat.rva<iat.length);
                put(iat.bytes,j,name+delta);
            }
        }
        imports+=entry;
    }
    imports+=string(20,0);
    auto append=[&](string name,const string &bytes,unsigned size,unsigned flags) {
        size_t p=host.table+40*host.count++,raw=alignTo(bytes.size(),512);
        out.replace(p,40,40,0); out.replace(p,name.size(),name);
        put(out,p+8,size); put(out,p+12,next); put(out,p+16,raw);
        put(out,p+20,raw?out.size():0); put(out,p+36,flags);
        auto field=opt+((flags&32)?4:raw?8:12);
        put(out,field,get(out,field)+(raw?raw:size));
        next+=alignTo(size,4096);
        out+=bytes; pad(out,512);
    };
    for (auto &p:scene.parts) {
        require(next==p.rva+delta && p.length && p.bytes.size()<=alignTo(p.length,512));
        append(p.name==".idata"?".jaliat":".jal"+p.name.substr(1),p.bytes,p.length,p.flags);
    }
    string data="JUI1"+string(12,0);
    size_t offset=4;
    for (auto name:{"bay.vert.dxbc","bay.frag.dxbc","materials.dxbc"}) {
        if (offset==12 && !a.materials) break;
        string shader=a.software(name);
        require(shader.substr(0,4)=="DXBC" && get(shader,24)==shader.size(),"bad DirectX shader");
        put(data,offset,shader.size()); data+=shader; offset+=4;
    }
    pad(data,4);
    put(out,opt+120,next+data.size()); put(out,opt+124,imports.size());
    data+=imports;
    append(".jalui",data,data.size(),0x40000040);
    auto resources=winResources(a,next);
    put(out,opt+128,next); put(out,opt+132,resources.size());
    append(".rsrc",resources,resources.size(),0x40000040);
    put(out,host.pe+6,host.count,2); put(out,opt+56,next); put(out,opt+64,0); put(out,opt+68,2,2);
    return out;
}
} // namespace publishing
