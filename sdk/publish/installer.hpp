#pragma once
#include "windows.hpp"
namespace publishing {
string msix(const App &a,const string &exe) {
    string manifest=R"(<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
 xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
 xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
 IgnorableNamespaces="uap rescap">
 <Identity Name=")"+a.id+"\" Publisher=\"CN="+xml(a.publisher)+"\" Version=\""+a.version+
        ".0\" ProcessorArchitecture=\""+a.arch+"\"/>\n <Properties><DisplayName>"+xml(a.display)+
        "</DisplayName><PublisherDisplayName>"+xml(a.publisher)+R"(</PublisherDisplayName><Logo>icon.png</Logo></Properties>
 <Dependencies><TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.17763.0" MaxVersionTested="10.0.26100.0"/></Dependencies>
 <Resources><Resource Language="zh-CN"/><Resource Language="en-US"/></Resources>
 <Applications><Application Id="App" Executable=")"+a.name+
        ".exe\" EntryPoint=\"Windows.FullTrustApplication\"><uap:VisualElements DisplayName=\""+xml(a.display)+
        "\" Description=\""+xml(a.display)+R"(" BackgroundColor="transparent" Square150x150Logo="tile.png" Square44x44Logo="small.png"/>
 </Application></Applications>
 <Capabilities><rescap:Capability Name="runFullTrust"/></Capabilities>
</Package>)";
    Files files{{a.name+".exe",exe},{"icon.png",a.scaled(50)},{"tile.png",a.scaled(150)},{"small.png",a.scaled(44)},{"AppxManifest.xml",manifest}};
    string map=R"(<?xml version="1.0" encoding="UTF-8"?><BlockMap xmlns="http://schemas.microsoft.com/appx/2010/blockmap" HashMethod="http://www.w3.org/2001/04/xmlenc#sha256">)";
    for (auto &f:files) {
        map+="<File Name=\""+f.name+"\" Size=\""+to_string(f.data.size())+"\" LfhSize=\""+to_string(30+f.name.size())+"\">";
        for (size_t i=0;i<f.data.size();i+=65536)
            map+="<Block Hash=\""+base64(digest(string_view(f.data).substr(i,65536)))+"\"/>";
        map+="</File>";
    }
    files.push_back({"AppxBlockMap.xml",map+"</BlockMap>"});
    files.push_back({"[Content_Types].xml",R"(<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="png" ContentType="image/png"/><Default Extension="exe" ContentType="application/x-msdownload"/>
<Override PartName="/AppxManifest.xml" ContentType="application/vnd.ms-appx.manifest+xml"/>
<Override PartName="/AppxBlockMap.xml" ContentType="application/vnd.ms-appx.blockmap+xml"/></Types>)"});
    return zip(files);
}
string guid(const string &key) {
    auto h=hex(digest(key));
    h[12]='4'; h[16]='8';
    for (char &c:h) if (c>='a' && c<='f') c-=32;
    return "{"+h.substr(0,8)+"-"+h.substr(8,4)+"-"+h.substr(12,4)+"-"+h.substr(16,4)+"-"+h.substr(20,12)+"}";
}
string cabinet(const string &exe) {
    // One stored member named after File.File, not the installation path.
    string blocks;
    for (size_t i=0;i<exe.size();i+=32768) {
        auto b=exe.substr(i,32768);
        uint32_t sum=uint32_t(b.size())*65537u;
        size_t j=0;
        for (;j+4<=b.size();j+=4) sum^=get(b,j);
        uint32_t tail=0;
        for (;j<b.size();j++) tail=(tail<<8)|uint8_t(b[j]);
        blocks+=le(sum^tail)+le(b.size(),2)+le(b.size(),2)+b;
    }
    string h="MSCF"+le(0)+le(68+blocks.size())+le(0)+le(44)+le(0)+le(0x103,2)+le(1,2)+le(1,2)+string(6,0);
    h+=le(68)+le((exe.size()+32767)/32768,2)+le(0,2);
    h+=le(exe.size())+le(0)+le(0,2)+le(0x5021,2)+le(0,2)+le(32,2)+"Program"+le(0,1);
    return h+blocks;
}
// setup.wxs is compiled once by the SDK maintainer. The checked template
// contains only contiguous short streams. Rebuild both FATs for each image,
// retaining the MSI table schema, directory tree and installation sequences.
string msi(const App &a,const string &exe) {
    string t=a.software("setup.msi");
    require(t.size()==10752 && get(t,48)==13 && get(t,76)==19 && get(t,56)==4096,
            "incompatible Windows Installer template");
    string header=t.substr(0,512),dir=t.substr(7168,3072);
    vector<string> streams(22);
    for (unsigned i=1;i<streams.size();i++) {
        size_t offset=get(dir,128*i+116),length=get(dir,128*i+120);
        require(offset<92 && length<=5888-offset*64);
        streams[i]=t.substr(512+offset*64,length);
    }
    string identity=a.id+"-"+a.arch;
    string packageId=guid(identity+":"+a.version+":"+hex(digest(exe)));
    std::map<string,string> strings{
        {"JaliumProduct",a.display},{"JaliumPublisher",a.publisher},{"JaliumShortcut",a.name},
        {"JaliumApplication.exe",a.name+".exe"},{"JaliumFolder",a.id},{"17.18.1920",a.version},
        {"{10000000-1234-4567-8765-123456780001}",guid(identity+":"+a.version)},
        {"{10000000-1234-4567-8765-123456780002}",guid(identity)},
        {"{10000000-1234-4567-8765-123456780003}",guid(identity+":"+a.name)}};
    auto &pool=streams[2];
    put(pool,0,65001,2);
    size_t offset=0;
    string data;
    for (size_t i=4;i<pool.size();i+=4) {
        size_t n=get(pool,i,2);
        require(offset+n<=streams[1].size());
        auto value=streams[1].substr(offset,n); offset+=n;
        auto it=strings.find(value);
        if (it!=strings.end()) value=it->second;
        put(pool,i,value.size(),2); data+=value;
    }
    require(offset==streams[1].size());
    streams[1]=data;
    streams[3]=cabinet(exe);
    // Recreate the property set to accommodate the ARM64 platform string.
    auto &summary=streams[4];
    unsigned fields=get(summary,52);
    require(fields<32);
    string info=summary.substr(0,56+8*fields);
    for (unsigned i=0;i<fields;i++) {
        auto id=get(summary,56+i*8);
        size_t at=get(summary,60+i*8)+48;
        size_t end=i+1<fields?get(summary,68+i*8)+48:summary.size();
        require(at<end && end<=summary.size());
        string value=summary.substr(at,end-at);
        string text;
        if (id==3) text=a.name;
        if (id==4) text="Jalium";
        if (id==6) text="Install "+a.name;
        if (id==7) text=(a.arch=="x64"?"x64;1033":"Arm64;1033");
        if (id==9) text=packageId;
        if (!text.empty()) value=le(30)+le(text.size()+1)+text+le(0,1);
        put(info,60+i*8,info.size()-48); info+=value; pad(info,4);
    }
    put(info,48,info.size()-48); summary=info;
    if (!a.menu) streams[16].clear();
    require(get(streams[21],6)==0x80000002);
    put(streams[21],6,exe.size()|0x80000000);
    constexpr uint32_t stop=0xfffffffe;
    string mini,small,body,fat;
    auto append=[](string &dest,string &index,const string &s,unsigned size) {
        auto start=dest.size()/size;
        if (s.empty()) return size_t(0xfffffffe);
        dest+=s; pad(dest,size);
        for (size_t i=start;i<dest.size()/size;i++)
            index+=le(i+1<dest.size()/size?i+1:0xfffffffe);
        return start;
    };
    auto sector=[&](const string &s){return append(body,fat,s,512);};
    for (size_t i=1;i<streams.size();i++) {
        auto &s=streams[i];
        put(dir,128*i+116,s.size()<4096?append(small,mini,s,64):sector(s));
        put(dir,128*i+120,s.size(),8);
    }
    put(dir,116,sector(small)); put(dir,120,small.size(),8);
    mini.resize(alignTo(mini.size(),512),char(255));
    put(header,60,sector(mini)); put(header,64,mini.size()/512);
    put(header,48,sector(dir));
    size_t first=body.size()/512,n=(first+126)/127;
    require(n<=109,"MSI payload too large");
    put(header,44,n); put(header,68,stop);
    for (size_t i=0;i<n;i++) {put(header,76+4*i,first+i); fat+=le(0xfffffffd);}
    fat.resize(n*512,char(255));
    return header+body+fat;
}
} // namespace publishing
