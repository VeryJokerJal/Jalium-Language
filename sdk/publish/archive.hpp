// In-memory publication primitives shared by native hosts and the sandbox.
// Entries are generated relative names, never arbitrary paths from a project.
#pragma once
#include <map>
#include <cstdio>
namespace publishing {
using std::string;
using std::string_view;
using std::to_string;
using std::vector;
using packages::digest;
using packages::hex;
struct Entry { string name,data; bool executable=false; };
using Files=vector<Entry>;
void require(bool test,const string &message="invalid application component") {
    if (!test) problem(65,message);
}
size_t alignTo(size_t n,unsigned a) {return (n+a-1)/a*a;}
void pad(string &s,unsigned a) {s.resize(alignTo(s.size(),a));}
uint32_t get(string_view s,size_t p,unsigned n=4) {
    require(p<=s.size() && n<=s.size()-p && n<=4,"truncated application component");
    uint32_t r=0;
    while (n) r=(r<<8)|uint8_t(s[p+--n]);
    return r;
}
void put(string &s,size_t p,uint64_t x,unsigned n=4,bool big=false) {
    require(p<=s.size() && n<=s.size()-p);
    for (unsigned i=0;i<n;i++,x>>=8) s[p+(big?n-1-i:i)]=char(x);
}
string le(uint64_t x,unsigned n=4) {string r(n,0); put(r,0,x,n); return r;}
string be(uint64_t x,unsigned n=4) {string r(n,0); put(r,0,x,n,true); return r;}
string number(uint32_t x,int len,int radix) {
    string r(len,'0');
    while (x) {
        require(len>0,"archive field overflow");
        r[--len]="0123456789abcdef"[x%radix]; x/=radix;
    }
    return r;
}
uint32_t crc(string_view data) {
    uint32_t v=~0u;
    for (unsigned char c:data) {
        v^=c;
        for (int i=0;i<8;i++) v=(v>>1)^(v&1?0xedb88320u:0);
    }
    return ~v;
}
string base64(string_view data) {
    const char *chars="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    string out;
    out.reserve((data.size()+2)/3*4);
    unsigned word=0,n=0;
    for (unsigned char c:data) {
        word=word<<8|c; n+=8;
        while (n>=6) { n-=6; out+=chars[(word>>n)&63]; }
    }
    if (n) out+=chars[(word<<(6-n))&63];
    while (out.size()%4) out+='=';
    return out;
}
string xml(string_view s) {
    string out;
    for (char c:s) {
        if (c=='&') out+="&amp;";
        else if (c=='<') out+="&lt;";
        else if (c=='>') out+="&gt;";
        else if (c=='"') out+="&quot;";
        else out+=c;
    }
    return out;
}
string deflateStored(string_view data) {
    string r;
    do {
        auto b=data.substr(0,65535);
        data.remove_prefix(b.size());
        r+=char(data.empty()); r+=le(b.size(),2)+le(~b.size(),2);
        r+=b;
    } while (!data.empty());
    return r;
}
string gzip(string_view data) {
    return string("\x1f\x8b\x08\0\0\0\0\0\0\x03",10)+deflateStored(data)+le(crc(data))+le(data.size());
}
string zip(const Files &files,bool android=false) {
    string out,dir;
    for (auto &f:files) {
        require(f.name.size()<65535);
        string h=le(20,2)+le(0x800,2)+le(0)+le(33,2)+le(crc(f.data))+le(f.data.size())+
            le(f.data.size())+le(f.name.size(),2)+le(0,2);
        dir+="PK\1\2"+le(0x314,2)+h+string(6,0)+le((f.executable?0100755u:0100644u)<<16)+le(out.size())+f.name;
        string extra;
        if (android) {
            size_t offset=out.size()+30+f.name.size();
            unsigned alignment=f.name.compare(0,4,"lib/")==0?16384:4;
            if (offset%alignment) {
                auto count=alignTo(offset+6,alignment)-offset;
                extra=le(0xd935,2)+le(count-4,2)+le(alignment,2)+string(count-6,0);
                put(h,h.size()-2,count,2);
            }
        }
        out+="PK\3\4"+h+f.name+extra+f.data;
    }
    return out+dir+"PK\5\6"+le(0)+le(files.size(),2)+le(files.size(),2)+le(dir.size())+le(out.size())+le(0,2);
}
string tar(const Files &files) {
    string out;
    std::unordered_set<string> directories;
    auto entry=[&](const Entry &f,bool dir) {
        require(f.name.size()<100,"tar path too long: "+f.name);
        string h(512,0);
        h.replace(0,f.name.size(),f.name);
        h.replace(100,7,f.executable?"0000755":"0000644");
        h.replace(108,7,"0000000"); h.replace(116,7,"0000000");
        h.replace(124,11,number(f.data.size(),11,8));
        h.replace(136,11,"00000000000");
        h.replace(148,8,8,' '); h[156]=dir?'5':'0';
        h.replace(257,5,"ustar"); h.replace(263,2,"00");
        unsigned sum=0;
        for (unsigned char c:h) sum+=c;
        h.replace(148,6,number(sum,6,8)); h[154]=0;
        out+=h; out+=f.data; pad(out,512);
    };
    for (auto &f:files) {
        for (auto p=f.name.find('/');p!=string::npos;p=f.name.find('/',p+1)) {
            auto dir=f.name.substr(0,p+1);
            if (directories.insert(dir).second) entry({dir,"",true},true);
        }
        entry(f,false);
    }
    return gzip(out+string(1024,0));
}
Files under(const string &folder,Files files) {
    for (auto &f:files) f.name=folder+"/"+f.name;
    return files;
}
} // namespace publishing
