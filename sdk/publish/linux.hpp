#pragma once
#include "application.hpp"
namespace publishing {
const char *linuxNeeds="GTK 4, PangoCairo, Wayland or X11 and Vulkan 1.1 with a working driver. Install CJK fonts for Chinese text";
Files linuxFiles(const App &a,const string &scene) {
    require(scene.substr(0,4)=="\177ELF" && get(scene,18,2)==(a.arch=="arm64"?183u:62u),"wrong Linux scene");
    Files files{{"scene",scene,true},{"vulkan",a.software("vulkan-"+a.arch),true},
        {"controls.so",a.software("controls-"+a.arch+".so")},
        {"bay.vert.spv",a.software("bay.vert.spv")},{"bay.frag.spv",a.software("bay.frag.spv")},
        {"LICENSES.txt",a.license},{"icon.png",a.icon},
        {"start","#!/bin/sh\nset -eu\nbase=$(CDPATH= cd -- \"$(dirname -- \"$0\")\" && pwd)\n"
            "exec \"$base/vulkan\" \"$base/scene\" \"$@\"\n",true},
        {"README.txt",a.display+" "+a.version+"\nRun ./start\nRequires "+linuxNeeds+".\n"}};
    if (a.materials) files.push_back({"materials.spv",a.software("materials.spv")});
    return files;
}
string desktopEntry(const App &a,const string &command,const string &icon) {
    return "[Desktop Entry]\nType=Application\nName="+a.display+"\nExec="+command+
        "\nIcon="+icon+"\nTerminal=false\nCategories=Utility;\n";
}
// A flat SquashFS 4 filesystem. Uncompressed data blocks, one metadata
// block per table, fixed uid/gid and no fragments or export table.
string appImage(const App &a,Files files) {
    auto runtime=a.software("appimage-"+a.arch);
    require(runtime.substr(8,3)=="AI\2" && get(runtime,18,2)==(a.arch=="arm64"?183u:62u),
            "invalid AppImage runtime");
    files.push_back({"AppRun","#!/bin/sh\nexec \"$(dirname -- \"$0\")/start\" \"$@\"\n",true});
    files.push_back({a.name+".desktop",desktopEntry(a,"AppRun",a.name)});
    files.push_back({"AppImage-LICENSE.txt",a.software("AppImage-LICENSE.txt")});
    for (auto &f:files) if (f.name=="icon.png") f.name=a.name+".png";
    std::sort(files.begin(),files.end(),[](auto &x,auto &y){return x.name<y.name;});
    const size_t block=131072;
    string data(96,0),inodes,dir=le(files.size()-1)+le(0)+le(1);
    unsigned id=0;
    for (auto &f:files) {
        dir+=le(inodes.size(),2)+le(id,2)+le(2,2)+le(f.name.size()-1,2)+f.name;
        inodes+=le(2,2)+le(f.executable?0755:0644,2)+le(0)+le(0)+le(++id)+
            le(data.size())+le(0xffffffff)+le(0)+le(f.data.size());
        for (size_t i=0;i<f.data.size();i+=block)
            inodes+=le(0x1000000|std::min(block,f.data.size()-i));
        data+=f.data;
    }
    size_t root=inodes.size();
    ++id;
    inodes+=le(1,2)+le(0755,2)+le(0)+le(0)+le(id)+le(0)+le(2)+le(dir.size()+3,2)+le(0,2)+le(id+1);
    require(inodes.size()<=8192 && dir.size()<=8192,"AppImage metadata too large");
    size_t inodesAt=data.size(); data+=le(0x8000|inodes.size(),2)+inodes;
    size_t dirAt=data.size(); data+=le(0x8000|dir.size(),2)+dir;
    size_t ids=data.size(); data+=le(0x8004,2)+le(0)+le(ids,8);
    string absent(8,char(255));
    string h="hsqs"+le(id)+le(0)+le(block)+le(0)+le(1,2)+le(17,2)+le(0x25b,2)+le(1,2)+le(4)+
        le(root,8)+le(data.size(),8)+le(ids+6,8)+absent+le(inodesAt,8)+le(dirAt,8)+le(ids,8)+absent;
    data.replace(0,96,h); pad(data,4096);
    return runtime+data;
}
Files linuxInstall(const App &a,Files files) {
    auto root="opt/"+packages::lower(a.id);
    files=under(root,std::move(files));
    if (a.menu) files.push_back({"usr/share/applications/"+a.id+".desktop",
        desktopEntry(a,"/"+root+"/start","/"+root+"/icon.png")});
    return files;
}
string deb(const App &a,const Files &files) {
    auto archive=[](string name,const string &body) {
        name.resize(16,' ');
        string size=to_string(body.size()); size.resize(10,' ');
        return name+"0           0     0     100644  "+size+"\x60\n"+body+(body.size()%2?"\n":"");
    };
    string control="Package: "+packages::lower(a.id)+"\nVersion: "+a.version+"\nArchitecture: "+
        (a.arch=="x64"?"amd64":"arm64")+"\nMaintainer: "+a.publisher+" <noreply@localhost>\n"
        "Depends: libgtk-4-1, libpangocairo-1.0-0, libvulkan1, libwayland-client0, libx11-6\n"
        "Recommends: fonts-noto-cjk\nDescription: "+a.display+"\n Requires "+linuxNeeds+".\n";
    return "!<arch>\n"+archive("debian-binary","2.0\n")+
        archive("control.tar.gz",tar({{"./control",control}}))+archive("data.tar.gz",tar(under(".",files)));
}
// RPM v4 immutable header and SHA-256 payload digests (rpm >= 4.14).
struct Header {
    struct Tag {unsigned type,count;string bytes;};
    std::map<unsigned,Tag> tags;
    void text(unsigned tag,string value,unsigned type=6) {tags[tag]={type,1,value+char(0)};}
    void array(unsigned tag,const vector<string> &values) {
        string b; for (auto &value:values) b+=value+char(0);
        tags[tag]={8,unsigned(values.size()),std::move(b)};
    }
    void ints(unsigned tag,const vector<unsigned> &values,unsigned width=4) {
        string b; for (auto v:values) b+=be(v,width);
        tags[tag]={width==2?3u:4u,unsigned(values.size()),std::move(b)};
    }
    string make(unsigned region) {
        string index,body;
        for (auto &kv:tags) {
            auto &v=kv.second;
            pad(body,v.type==4?4:v.type==3?2:1);
            index+=be(kv.first)+be(v.type)+be(body.size())+be(v.count);
            body+=v.bytes;
        }
        string tag=be(region)+be(7);
        string entry=tag+be(body.size())+be(16);
        body+=tag+be(0u-16*(tags.size()+1))+be(16);
        return "\x8e\xad\xe8\x01"+le(0)+be(tags.size()+1)+be(body.size())+entry+index+body;
    }
};
string rpm(const App &a,const Files &files) {
    string name=packages::lower(a.id),arch=a.arch=="x64"?"x86_64":"aarch64";
    string lead="\xed\xab\xee\xdb\3"+string(3,0)+be(a.arch=="x64"?1:19,2);
    lead+=name+"-"+a.version+"-1"; lead.resize(76); lead+=be(1,2)+be(5,2); lead.resize(96);
    Header h,sig;
    string payload;
    vector<string> names,dirs,sums,owners,empty;
    vector<unsigned> indices,sizes,modes,zeros,ones,inodes,mtimes;
    unsigned total=0;
    auto cpio=[&](string path,unsigned mode,const string &data) {
        payload+="070701";
        for (unsigned field:{unsigned(inodes.size()),mode,0u,0u,1u,1577836800u,unsigned(data.size()),0u,1u,0u,0u,unsigned(path.size()+1),0u})
            payload+=number(field,8,16);
        payload+=path+char(0); pad(payload,4); payload+=data; pad(payload,4);
    };
    for (auto &f:files) {
        size_t p=f.name.rfind('/')+1;
        auto d="/"+f.name.substr(0,p);
        auto i=std::find(dirs.begin(),dirs.end(),d);
        indices.push_back(i-dirs.begin());
        if (i==dirs.end()) dirs.push_back(d);
        names.push_back(f.name.substr(p)); sizes.push_back(f.data.size()); total+=f.data.size();
        sums.push_back(hex(digest(f.data))); modes.push_back(f.executable?0100755:0100644);
        zeros.push_back(0); ones.push_back(1); owners.push_back("root"); empty.push_back("");
        inodes.push_back(inodes.size()+1); mtimes.push_back(1577836800);
        cpio("./"+f.name,modes.back(),f.data);
    }
    cpio("TRAILER!!!",0,"");
    auto compressed=gzip(payload);
    h.array(100,{"C"}); h.text(1000,name); h.text(1001,a.version); h.text(1002,"1");
    h.text(1004,a.display,9); h.text(1005,a.display+" requires "+linuxNeeds,9);
    h.ints(1006,{1577836800}); h.text(1007,"localhost"); h.ints(1009,{total});
    h.text(1011,a.publisher); h.text(1014,"LicenseRef-Application"); h.text(1016,"Applications",9);
    h.text(1021,"linux"); h.text(1022,arch);
    h.ints(1028,sizes); h.ints(1030,modes,2); h.ints(1033,zeros,2); h.ints(1034,mtimes);
    h.array(1035,sums); h.array(1036,empty); h.ints(1037,zeros);
    h.array(1039,owners); h.array(1040,owners); h.text(1044,name+"-"+a.version+"-1.src.rpm");
    h.ints(1045,vector<unsigned>(files.size(),0xffffffff)); h.array(1047,{name});
    h.ints(1048,{0,0,0,0,0}); h.array(1049,{"/bin/sh","gtk4","pango","vulkan-loader","libX11"});
    h.array(1050,{"","","","",""}); h.text(1064,"4.14.0");
    h.ints(1095,ones); h.ints(1096,inodes); h.array(1097,empty);
    h.ints(1112,{8}); h.array(1113,{a.version+"-1"});
    h.ints(1116,indices); h.array(1117,names); h.array(1118,dirs);
    h.text(1124,"cpio"); h.text(1125,"gzip"); h.text(1126,"0"); h.ints(5011,{8});
    h.array(5092,{hex(digest(compressed))}); h.ints(5093,{8}); h.array(5097,{hex(digest(payload))});
    auto header=h.make(63);
    sig.text(273,hex(digest(header))); sig.ints(1000,{unsigned(header.size()+compressed.size())});
    sig.ints(1007,{unsigned(payload.size())});
    auto signatures=sig.make(62); pad(signatures,8);
    return lead+signatures+header+compressed;
}
} // namespace publishing
