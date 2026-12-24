#pragma once
#include "android.hpp"
namespace publishing {
const string mobileVersion="0.9.0-rc.1";
bool ends(const string &s,const string &suffix) {
    return s.size()>=suffix.size() && s.compare(s.size()-suffix.size(),suffix.size(),suffix)==0;
}
void safeInput(const string &name,string_view bytes) {
    packages::checkPath(name);
    auto lower=packages::lower(name);
    for (auto ext:{".p12",".pfx",".jks",".keystore",".pem",".key",".mobileprovision",".cer",".der"})
        require(!ends(lower,ext),"do not include signing material: "+name);
    require(bytes.find("PRIVATE KEY-----")==bytes.npos,"private key in project input: "+name);
}
void checkScene(string_view bytes) {
    packages::Reader r{bytes};
    require(r.take(8)==string_view("\0asm\1\0\0\0",8),"missing mobile Wasm program");
    auto count=[&]() {
        unsigned n=0;
        for(unsigned shift=0;shift<=28;shift+=7) {
            unsigned c=uint8_t(r.take(1)[0]);
            n|=(c&127)<<shift;
            if (c<128) return n;
        }
        problem(65,"invalid mobile Wasm section");
    };
    while (!r.data.empty()) {
        auto tag=r.take(1)[0];
        auto size=count();
        if (tag!=2) {r.take(size);continue;}
        auto n=count();
        bool input=false,output=false;
        for (unsigned i=0;i<n;i++) {
            auto module=r.take(count()),name=r.take(count());
            require(module=="env" && (name=="read" || name=="write") && r.take(1)[0]==0,
                    "mobile applications support only UI event I/O");
            input|=name=="read"; output|=name=="write";
            count();
        }
        require(input && output,"expected a UI scene with frame I/O");
        return;
    }
    problem(65,"expected mobile UI event I/O");
}
// JIOS 1. Selection and resource names are canonical and independent of
// the absolute checkout. No host paths, build scripts, profiles or credentials.
struct MobileData {
    string project,expectedScene;
    Files inputs,resources;
    void normalize() {
        for(auto *list:{&inputs,&resources}) {
            std::sort(list->begin(),list->end(),[](const Entry &a,const Entry &b){return a.name<b.name;});
            std::unordered_set<string> names;
            size_t total=0;
            for(auto &file:*list) {
                safeInput(file.name,file.data);
                require(names.insert(packages::lower(file.name)).second,"duplicate mobile input: "+file.name);
                total+=file.data.size();
                require(total<=64u<<20 && names.size()<=16384,"mobile project exceeds 64 MiB or 16384 files");
            }
        }
    }
    string handoff(const string &scene) const {
        packages::checkPath(project);
        require(ends(project,".jalproj"),"expected a UI project");
        packages::Writer w;
        w.data="JIOS1\n";
        w.bytes(mobileVersion); w.bytes(project); w.bytes(digest(scene));
        w.word(unsigned(inputs.size()));
        for (auto &item:inputs) {
            w.bytes(item.name); w.bytes(item.data);
        }
        return w.data+digest(w.data);
    }
    void restore(string_view archive) {
        require(archive.size()>38 && archive.size()<=68u<<20,"invalid .jalios length");
        auto data=archive.substr(0,archive.size()-32);
        require(digest(data)==archive.substr(data.size()),"damaged .jalios SHA-256");
        packages::Reader r{data};
        require(r.take(6)=="JIOS1\n" && r.bytes()==mobileVersion,"incompatible .jalios SDK version");
        project=r.bytes(); packages::checkPath(project);
        require(ends(project,".jalproj"),"invalid iOS root project");
        expectedScene=r.bytes(32);
        require(expectedScene.size()==32,"missing .jalios scene digest");
        auto n=r.count();
        for(unsigned i=0;i<n;i++) inputs.push_back({r.bytes(),r.bytes(64u<<20)});
        r.finish(); normalize();
    }
    string output(const App &a,const string &scene,const string &format,string_view pem,uint64_t now) {
        checkScene(scene);
        normalize();
        if (a.android()) return android::package(a,scene,format,pem,now,resources);
        require(a.target=="ios-arm64" && format=="jalios" && pem.empty(),"export an unsigned .jalios project for Mac");
        return handoff(scene);
    }
};
} // namespace publishing
