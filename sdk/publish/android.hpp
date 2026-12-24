#pragma once
#include "sign.hpp"
namespace publishing::android {
constexpr uint32_t buildMarker=1122334455;
const string idMarker="org.jalium.template";
string varint(uint64_t n) {
    string bytes;
    do {
        bytes+=char((n&127)|(n>=128?128:0));
        n>>=7;
    } while (n);
    return bytes;
}
uint64_t readVarint(string_view &bytes) {
    uint64_t n=0;
    for (unsigned shift=0;shift<64;shift+=7) {
        require(!bytes.empty(),"truncated Android resource field");
        auto byte=uint8_t(bytes.front()); bytes.remove_prefix(1);
        n|=uint64_t(byte&127)<<shift;
        if (!(byte&128)) return n;
    }
    problem(65,"invalid Android resource field");
}
// aapt2 emits both a raw value and a compiled value for versionCode.
// Recalculate enclosing message lengths, never rewrite opaque string data.
string protobuf(const App &a,string_view msg,unsigned depth=0) {
    require(depth<16);
    string out;
    while (!msg.empty()) {
        auto tag=readVarint(msg);
        out+=varint(tag);
        if ((tag&7)==0) {
            auto n=readVarint(msg);
            out+=varint(n==buildMarker?a.build:n);
        } else {
            require((tag&7)==2,"unknown aapt2 field");
            auto n=readVarint(msg);
            require(n<=msg.size());
            auto data=msg.substr(0,n); msg.remove_prefix(n);
            string value;
            if (data==idMarker) value=a.id;
            else if (data=="JaliumLabel") value=a.display;
            else if (data=="98.76.54") value=a.version;
            else if (data==to_string(buildMarker)) value=to_string(a.build);
            else if (data.find(idMarker)!=data.npos || data.find("JaliumLabel")!=data.npos ||
                     data.find("98.76.54")!=data.npos || data.find(varint(buildMarker))!=data.npos)
                value=protobuf(a,data,depth+1);
            else value=string(data);
            out+=varint(value.size())+value;
        }
    }
    return out;
}
// Rewrite only the UTF-16 string pool. XML nodes address strings by index.
string manifest(const App &a,const string &xml) {
    unsigned count=get(xml,16),offset=8+get(xml,28),end=8+get(xml,12);
    require(get(xml,8)==0x1c0001 && get(xml,24)==0 && count<256 &&
            offset==36+4*count && offset<=end && end<xml.size(),"unsupported Android XML");
    string out=xml.substr(0,offset);
    for(unsigned i=0;i<count;i++) {
        auto pos=offset+get(xml,36+i*4);
        auto n=get(xml,pos,2);
        require(pos+4+2*n<=end);
        string value=xml.substr(pos+2,n*2+2);
        if (value==utf16(idMarker)) value=utf16(a.id);
        else if (value==utf16("JaliumLabel")) value=utf16(a.display);
        else if (value==utf16("98.76.54")) value=utf16(a.version);
        else if (value==utf16(to_string(buildMarker))) value=utf16(to_string(a.build));
        put(out,36+i*4,out.size()-offset);
        out+=le(value.size()/2-1,2)+value;
    }
    pad(out,4);
    put(out,12,out.size()-8);
    auto nodes=xml.substr(end);
    replaceOne(nodes,le(buildMarker),le(a.build));
    out+=nodes;
    put(out,4,out.size());
    return out;
}
string package(const App &a,const string &scene,const string &format,string_view pem,uint64_t now,const Files &resources) {
    require(format=="apk" || format=="aab","Android formats: apk, aab");
    Identity key(pem,now);
    bool bundle=format=="aab";
    string bits=to_string(a.permissions)+".xml";
    Files files;
    if (bundle) {
        files={{"manifest/AndroidManifest.xml",protobuf(a,a.software("proto-"+bits))},
               {"resources.pb",protobuf(a,a.software("resources.pb"))},{"native.pb",a.software("native-"+a.arch+".pb")},
               {"assets.pb",a.software("assets.pb")},{"dex/classes.dex",a.software("classes.dex")}};
    } else {
        auto table=a.software("resources.arsc");
        auto name=utf16(a.id);
        name.resize(256);
        auto at=table.find(utf16(idMarker));
        require(at!=table.npos && at+256<=table.size(),"missing resource package");
        table.replace(at,256,name);
        files={{"AndroidManifest.xml",manifest(a,a.software("binary-"+bits))},
               {"resources.arsc",table},{"classes.dex",a.software("classes.dex")}};
    }
    files.push_back({"res/drawable-nodpi-v4/icon.png",a.icon});
    files.push_back({"assets/scene.wasm",scene});
    files.push_back({"assets/LICENSES.txt",a.license+"\n"+a.software("Wasm3-LICENSE.txt")});
    for (string shader:{"bay.vert.spv","bay.frag.spv","materials.spv"})
        files.push_back({"assets/"+shader,a.software(shader)});
    for (auto &r:resources) files.push_back({"assets/resources/"+r.name,r.data});
    if (a.arch!="x64") files.push_back({"lib/arm64-v8a/libjalium.so",a.software("arm64-v8a.so")});
    if (a.arch!="arm64") files.push_back({"lib/x86_64/libjalium.so",a.software("x86_64.so")});
    if (!bundle) return apk(files,key);
    files=under("base",std::move(files));
    files.push_back({"BundleConfig.pb",a.software("BundleConfig.pb")});
    return jar(files,key);
}
} // namespace publishing::android
