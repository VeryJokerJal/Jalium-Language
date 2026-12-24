#pragma once
#include "application.hpp"
namespace publishing {
// Cross-host macOS media contain an unsigned app. A Mac uses the system
// packaging tools instead, so the app can be signed before it is sealed.
string zlibStored(string_view data) {
    uint32_t a=1,b=0;
    for (uint8_t c:data) { a=(a+c)%65521; b=(b+a)%65521; }
    return "\x78\x01"+deflateStored(data)+be((b<<16)|a);
}
string xar(const Files &files) {
    string heap,toc="<?xml version=\"1.0\" encoding=\"UTF-8\"?><xar><toc>"
        "<checksum style=\"sha256\"><size>32</size><offset>0</offset></checksum>";
    unsigned id=0;
    for (auto &f:files) {
        auto hash=hex(digest(f.data));
        auto n=to_string(f.data.size());
        toc+="<file id=\""+to_string(++id)+"\"><name>"+f.name+"</name><type>file</type><mode>0644</mode>"
            "<uid>0</uid><gid>0</gid><data><archived-checksum style=\"sha256\">"+hash+
            "</archived-checksum><extracted-checksum style=\"sha256\">"+hash+
            "</extracted-checksum><encoding style=\"application/octet-stream\"/><size>"+n+
            "</size><length>"+n+"</length><offset>"+to_string(32+heap.size())+"</offset></data></file>";
        heap+=f.data;
    }
    toc+="</toc></xar>";
    string packed=zlibStored(toc);
    return "xar!"+be(28,2)+be(1,2)+be(packed.size(),8)+be(toc.size(),8)+be(3)+packed+digest(packed)+heap;
}
uint32_t posixChecksum(string_view data) {
    unsigned value=0;
    auto feed=[&](uint8_t c) {
        value^=uint32_t(c)<<24;
        for (int i=0;i<8;i++) value=(value<<1)^((value>>31)?0x04c11db7u:0);
    };
    for (uint8_t c:data) feed(c);
    for (auto n=data.size();n;n>>=8) feed(n);
    return ~value;
}
string pkg(const App &a,Files files) {
    if (!a.materials) files.push_back({"Contents/Resources/materials.inc",a.software("materials.inc")});
    std::sort(files.begin(),files.end(),[](auto &x,auto &y){return x.name<y.name;});
    // application.files describes the fixed seven-file bundle. The BOM
    // record has space for the longest name and a NUL-terminated suffix.
    string root=a.name+".app",bom=a.software("application.bom");
    require(files.size()==7 && root.size()<=44);
    string label=root; label.resize(44);
    replaceOne(bom,string(40,'J')+".app",label);
    string payload;
    unsigned count=0;
    auto record=[&](string name,unsigned mode,string_view bytes) {
        payload+="070707000000"+number(++count,6,8)+number(mode,6,8)+"000000000000000001000000"+
            number(1577836800,11,8)+number(name.size()+1,6,8)+number(bytes.size(),11,8)+name+char(0);
        payload+=bytes;
    };
    record(".",0040755,"");
    for (auto suffix:{"","/Contents","/Contents/MacOS","/Contents/Resources"})
        record("./"+root+suffix,0040755,"");
    unsigned index=0;
    for (auto &f:files) {
        ++index;
        replaceOne(bom,be(123450000+index),be(f.data.size()));
        replaceOne(bom,be(567800000+index),be(posixChecksum(f.data)));
        record("./"+root+"/"+f.name,f.executable?0100755:0100644,f.data);
    }
    record("TRAILER!!!",0,"");
    pad(payload,512);
    string info="<?xml version=\"1.0\" encoding=\"utf-8\"?><pkg-info format-version=\"2\""
        " identifier=\""+a.id+"\" version=\""+a.version+"\" install-location=\"/Applications\""
        " auth=\"root\" relocatable=\"false\" overwrite-permissions=\"true\">"
        "<payload numberOfFiles=\"12\" installKBytes=\""+to_string(payload.size()/1024+1)+"\"/>"
        "<bundle path=\"./"+root+"\" id=\""+a.id+"\" CFBundleShortVersionString=\""+a.version+
        "\" CFBundleVersion=\""+a.version+"\"/></pkg-info>";
    return xar({{"Bom",bom},{"Payload",gzip(payload)},{"PackageInfo",info}});
}
// ISO 9660 with Rock Ridge names, types and executable permission bits.
// Exactly one .app with Contents/MacOS and Contents/Resources.
string iso(const App &a,const Files &files) {
    constexpr unsigned block=2048;
    vector<string> names{"",a.name+".app","Contents","MacOS","Resources"};
    const unsigned parents[]={0,0,1,2,2};
    string out(block*25,0);
    auto both=[](unsigned n,unsigned width=4){return le(n,width)+be(n,width);};
    string date="\x78\x01\x01"+string(4,0);
    auto record=[&](string key,size_t start,size_t length,bool folder,string extra) {
        string r=le(0,2)+both(start)+both(length)+date+le(folder?2:0,1)+le(0,2)+both(1,2)+le(key.size(),1)+key;
        pad(r,2); r+=extra; pad(r,2); require(r.size()<256); r[0]=char(r.size()); return r;
    };
    auto rr=[&](string name,unsigned mode) {
        string x="RR"+le(5,1)+le(1,1)+le(name.empty()?1:9,1);
        x+="PX"+le(36,1)+le(1,1)+both(mode)+both((mode&0040000)?2:1)+both(0)+both(0);
        if (!name.empty()) x+="NM"+le(5+name.size(),1)+le(1,2)+name;
        return x+"ST\4\1";
    };
    string paths[2];
    for (unsigned d=0;d<names.size();d++) {
        auto path=d?names[d]:string(1,0);
        for (int j=0;j<2;j++) {
            paths[j]+=le(path.size(),2)+(j?be(20+d):le(20+d))+
                (j?be(1+parents[d],2):le(1+parents[d],2))+path;
            pad(paths[j],2);
        }
        string signature;
        if (!d) {
            signature="SP\7\1\xbe\xef"+le(0,1);
            signature+="ER"+le(18,1)+le(1,1)+le(10,1)+le(0,2)+le(1,1)+"RRIP_1991A";
        }
        string entries=record(le(0,1),20+d,block,true,signature+rr("",0040755))+
            record(le(1,1),20+parents[d],block,true,rr("",0040755));
        for (unsigned child=1;child<names.size();child++)
            if (parents[child]==d) entries+=record(names[child],20+child,block,true,rr(names[child],0040755));
        for (auto &file:files) {
            auto folder=file.name.substr(0,file.name.rfind('/'));
            unsigned parent=folder=="Contents"?2:folder=="Contents/MacOS"?3:4;
            if (parent!=d) continue;
            auto base=file.name.substr(folder.size()+1);
            entries+=record(base+";1",out.size()/block,file.data.size(),false,rr(base,file.executable?0100755:0100644));
            out+=file.data; pad(out,block);
        }
        require(entries.size()<=block);
        out.replace((20+d)*block,entries.size(),entries);
    }
    for (unsigned i=0;i<2;i++) out.replace((18+i)*block,paths[i].size(),paths[i]);
    string volume(2048,' ');
    volume.replace(0,8,string("\1CD001\1\0",8));
    volume.replace(40,std::min<size_t>(32,a.name.size()),a.name.substr(0,32));
    volume.resize(72); volume.resize(80,0);
    volume+=both(out.size()/block)+string(32,0)+both(1,2)+both(1,2)+both(block,2)+
        both(paths[0].size())+le(18)+le(0)+be(19)+be(0)+record(le(0,1),20,block,true,{});
    require(volume.size()==190);
    volume.resize(813,' ');
    for (int i=0;i<4;i++) volume+=string(i<2?"2020010100000000":"0000000000000000")+char(0);
    volume+=char(1); volume.resize(block);
    out.replace(block*16,block,volume);
    out.replace(block*17,7,"\xff""CD001\1");
    return out;
}
// UDIF read-only image with one raw extent. Both the data fork CRC and
// the master CRC over the big-endian partition checksum are verified by macOS.
string dmg(const App &a,const Files &files) {
    auto data=iso(a,files);
    auto sectors=data.size()/512;
    string sum=be(crc(data)),check=be(2)+be(32)+sum+string(124,0);
    string map="mish"+be(1)+be(0,8)+be(sectors,8)+be(0,8)+be(0)+be(0xfffffffe)+string(24,0)+check+be(2)+
        be(1)+be(0)+be(0,8)+be(sectors,8)+be(0,8)+be(data.size(),8)+
        be(0xffffffff)+be(0)+be(sectors,8)+be(0,8)+be(data.size(),8)+be(0,8);
    string plist="<?xml version=\"1.0\" encoding=\"UTF-8\"?><plist version=\"1.0\"><dict><key>resource-fork</key>"
        "<dict><key>blkx</key><array><dict><key>Attributes</key><string>0x0050</string>"
        "<key>CFName</key><string>whole disk</string><key>Data</key><data>"+base64(map)+
        "</data><key>ID</key><string>0</string><key>Name</key><string>whole disk</string>"
        "</dict></array></dict></dict></plist>";
    string footer="koly"+be(4)+be(512)+be(1)+string(16,0)+be(data.size(),8)+string(16,0)+be(1)+be(1)+
        digest(data).substr(0,16)+check+be(data.size(),8)+be(plist.size(),8)+string(120,0)+
        be(2)+be(32)+be(crc(sum))+string(124,0)+be(2)+be(sectors,8)+string(12,0);
    require(footer.size()==512);
    return data+plist+footer;
}
} // namespace publishing
