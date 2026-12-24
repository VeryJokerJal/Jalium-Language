// JPK1. Integers are little endian. All fields, including the dependency
// table, are covered by one trailing SHA-256. No archive paths are executed.
namespace packages {
constexpr size_t maxPackage=128u<<20;
constexpr unsigned format=1, sdkABI=3;
[[noreturn]] void invalid(const std::string &s) { problem(65,s); }
struct Writer {
    std::string data;
    void word(uint32_t v) {
        for (unsigned i=0;i<4;i++) data.push_back(char(v>>(8*i)));
    }
    void bytes(std::string_view s) {
        if (s.size()>maxPackage || data.size()+4+s.size()>maxPackage) invalid("package size limit exceeded");
        word(uint32_t(s.size()));
        data.append(s);
    }
};
struct Reader {
    std::string_view data;
    std::string_view take(size_t n) {
        if (n>data.size()) invalid("truncated package record");
        auto part=data.substr(0,n);
        data.remove_prefix(n);
        return part;
    }
    uint32_t word() {
        uint32_t v;
        auto bytes=take(4);
        std::memcpy(&v,bytes.data(),4);
        return v;
    }
    unsigned count(unsigned maximum=16384) {
        auto n=word();
        if (n>maximum) invalid("invalid package length or count");
        return n;
    }
    std::string bytes(unsigned limit=1024) { return std::string(take(count(limit))); }
    void finish() const { if (!data.empty()) invalid("unexpected trailing package data"); }
};

// Same SHA-256 as compiler/self/73-macho.jal, here over arbitrary binary
// package bytes before the compiler process is started.
std::string digest(std::string_view input) {
    static constexpr uint32_t constants[]={
        0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
        0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
        0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
        0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
        0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
        0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
        0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
        0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    };
    uint32_t state[]={0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
    auto rotr=[](uint32_t x,int n){ return (x>>n)|(x<<(32-n)); };
    auto block=[&](const unsigned char *p) {
        uint32_t w[64];
        for (int i=0;i<16;i++,p+=4)
            w[i]=uint32_t(p[0])<<24|uint32_t(p[1])<<16|uint32_t(p[2])<<8|p[3];
        for (int i=16;i<64;i++) {
            uint32_t x=w[i-15],y=w[i-2];
            w[i]=w[i-16]+(rotr(x,7)^rotr(x,18)^(x>>3))+w[i-7]+(rotr(y,17)^rotr(y,19)^(y>>10));
        }
        auto [a,b,c,d,e,f,g,h]=state;
        for (int i=0;i<64;i++) {
            uint32_t t=h+(rotr(e,6)^rotr(e,11)^rotr(e,25))+((e&f)^(~e&g))+constants[i]+w[i];
            uint32_t u=(rotr(a,2)^rotr(a,13)^rotr(a,22))+((a&b)^(a&c)^(b&c));
            h=g; g=f; f=e; e=d+t; d=c; c=b; b=a; a=t+u;
        }
        state[0]+=a; state[1]+=b; state[2]+=c; state[3]+=d;
        state[4]+=e; state[5]+=f; state[6]+=g; state[7]+=h;
    };
    uint64_t bits=uint64_t(input.size())*8;
    while (input.size()>=64) {
        block(reinterpret_cast<const unsigned char*>(input.data()));
        input.remove_prefix(64);
    }
    unsigned char tail[128]={};
    if (!input.empty()) std::memcpy(tail,input.data(),input.size());
    tail[input.size()]=128;
    int n=input.size()<56?64:128;
    for (int i=0;i<8;i++) tail[n-1-i]=static_cast<unsigned char>(bits>>(8*i));
    block(tail);
    if (n==128) block(tail+64);
    std::string result;
    for (auto x:state) for (int i=3;i>=0;i--) result.push_back(char(x>>(8*i)));
    return result;
}
std::string hex(std::string_view bytes) {
    std::string out;
    for (unsigned char c:bytes) {
        out+="0123456789abcdef"[c>>4];
        out+="0123456789abcdef"[c&15];
    }
    return out;
}
std::string lower(std::string s) {
    for (char &c:s) if (c>='A' && c<='Z') c+=32;
    return s;
}
void checkUtf8(std::string_view s) {
    for (size_t i=0;i<s.size();) {
        unsigned c=uint8_t(s[i++]);
        if (c<128) continue;
        if (c<194 || c>244 || i==s.size()) invalid("invalid UTF-8 package path");
        unsigned n=c<224?1:c<240?2:3;
        auto b=uint8_t(s[i]);
        if (n>s.size()-i || (c==224 && b<160) || (c==237 && b>=160) ||
            (c==240 && b<144) || (c==244 && b>=144)) invalid("invalid UTF-8 package path");
        for (unsigned j=0;j<n;j++) if ((s[i++]&192)!=128) invalid("invalid UTF-8 package path");
    }
}
void checkPath(const std::string &name,bool leaf=false) {
    checkUtf8(name);
    if (name.empty() || name.size()>1024 || name.find_first_of("\\:*?\"<>|")!=name.npos ||
        (leaf && name.find('/')!=name.npos)) invalid("invalid package path: "+name);
    for (unsigned char c:name) if (c<32 || c==127) invalid("control byte in package path");
    size_t start=0;
    for (;;) {
        auto pos=name.find('/',start);
        auto part=lower(name.substr(start,pos-start));
        if (part.empty() || part.size()>255 || part[0]=='.' || part.back()==' ' || part.back()=='.')
            invalid("unsafe package path: "+name);
        auto base=part.substr(0,part.find('.'));
        while (!base.empty() && base.back()==' ') base.pop_back();
        if (base=="con" || base=="aux" || base=="prn" || base=="nul" ||
            (base.size()==4 && (base.substr(0,3)=="com" || base.substr(0,3)=="lpt") &&
             base[3]>='0' && base[3]<='9')) invalid("reserved filename: "+name);
        if (pos==name.npos) break;
        start=pos+1;
    }
}
} // namespace packages
#include "versions.hpp"
namespace packages {
void identity(const std::string &name,const std::string &version) {
    packageName(name); exact(version);
}
const char *targetName(char tag) {
    switch (tag) {
    case 'm':return "macos-arm64"; case 'd':return "macos-x64";
    case 'a':return "linux-arm64"; case 'l':return "linux-x64";
    case 'w':return "windows-x64"; case 'v':return "windows-arm64";
    case 'b':return "wasm32"; case 'j':return "macos-system";
    case 'A':return "android-arm64"; case 'X':return "android-x64"; case 'U':return "android-universal";
    case 'I':return "ios-arm64"; case 'S':return "ios-simulator-arm64";
    case 's':return "macos-arm64-4k-test";
    default: problem(64,"unknown build target");
    }
}
void checkTarget(const std::string &target) {
    for (const char *t:{"macos-arm64","macos-x64","linux-arm64","linux-x64","windows-arm64","windows-x64",
                        "android-arm64","android-x64","ios-arm64","wasm32"})
        if (target==t) return;
    invalid("unsupported native target: "+target);
}
struct Dependency { std::string id,version,file; };
struct Item { std::string kind,target,name,bytes; };
struct Package {
    std::string id,version,kind,checksum;
    std::vector<Dependency> deps;
    std::vector<Item> items;
    std::string label() const { return id+"@"+version; }
};
void nativeHeader(const Item &item) {
    const auto &t=item.target;
    checkTarget(t);
    std::string_view b=item.bytes;
    auto read=[&](size_t pos,unsigned n=4) {
        if (pos>b.size() || n>b.size()-pos) invalid("truncated native file "+item.name);
        unsigned value=0;
        for (unsigned i=0;i<n;i++) value|=unsigned(uint8_t(b[pos+i]))<<(i*8);
        return value;
    };
    auto ext=lower(fs::u8path(item.name).extension().u8string());
    auto platform=t.substr(0,t.find('-'));
    bool arm=t==platform+"-arm64", x64=t==platform+"-x64", valid=false;
    if (t=="wasm32") valid=ext==".wasm" && b.size()>=8 && read(0)==0x6d736100 && read(4)==1;
    else if (!arm && !x64) invalid("unsupported native target: "+t);
    else if (platform=="windows" && ext==".dll" && b.size()>=64 && b.substr(0,2)=="MZ") {
        size_t pe=read(60);
        valid=pe>=64 && pe<=b.size()-24 && read(pe)==0x4550 && read(pe+4,2)==(arm?0xaa64:0x8664) &&
              read(pe+6,2)>0 && read(pe+20,2)>=112 && (read(pe+22,2)&0x2000) && read(pe+24,2)==0x20b &&
              pe+24+read(pe+20,2)+40*read(pe+6,2)<=b.size();
    } else if ((platform=="linux" || platform=="android") && ext==".so") {
        valid=b.size()>=64 && b.substr(0,4)=="\x7f""ELF" && read(4,2)==0x102 &&
              read(16,2)==3 && read(18,2)==(arm?183:62) && read(54,2)==56 && read(56,2)>0 &&
              read(32)>=64 && uint64_t(read(32))+56*read(56,2)<=b.size() && read(36)==0;
        bool loadable=false;
        for (unsigned i=0;valid && i<read(56,2);i++) {
            size_t at=read(32)+56*i;
            if (read(at)==3) valid=false; // PT_INTERP on a PIE executable
            if (read(at)==1) loadable=true;
            if (read(at+12) || read(at+36) || uint64_t(read(at+8))+read(at+32)>b.size()) valid=false;
        }
        valid=valid && loadable;
    } else if ((platform=="macos" || platform=="ios") && ext==".dylib") {
        valid=b.size()>=32 && read(0)==0xfeedfacf && read(4)==(arm?0x0100000c:0x01000007) &&
              read(12)==6 && read(16)>0 && read(20)<=b.size()-32;
        size_t pos=32;
        bool library=false;
        for (unsigned i=0;valid && i<read(16);i++) {
            auto size=read(pos+4);
            if (size<8 || size>b.size()-pos) invalid("invalid Mach-O command");
            if (read(pos)==0x0d && size>=24) library=true;
            if (read(pos)==0x32 && (size<24 || read(pos+8)!=(platform=="ios"?2u:1u))) valid=false;
            if (read(pos)==0x24 && platform!="macos") valid=false;
            if (read(pos)==0x25 && platform!="ios") valid=false;
            pos+=size;
        }
        valid=valid && library && pos==32+read(20);
    }
    if (!valid) invalid("native format or architecture mismatch for "+t+": "+item.name);
}
void validate(const Package &p) {
    identity(p.id,p.version);
    if (p.kind!="source" && p.kind!="portable" && p.kind!="native") invalid("unknown package kind");
    std::unordered_set<std::string> deps,paths,folders;
    for (auto &d:p.deps) {
        packageName(d.id);
        if (d.file.empty()) (void)Range(d.version);
        else {
            checkPath(d.file,true);
            exact(d.version);
            if (fs::u8path(d.file).extension()!=".jalpkg") invalid("invalid dependency file: "+d.id);
        }
        if (d.id==p.id || !deps.insert(d.id).second)
            invalid("invalid dependency: "+d.id);
    }
    unsigned code=0,native=0;
    for (auto &item:p.items) {
        bool binary=item.kind=="native";
        checkPath(item.name,binary);
        if (!binary && !item.target.empty()) invalid("unexpected target for "+item.name);
        auto path=lower(item.kind+"/"+item.target+"/"+item.name);
        if (folders.count(path) || !paths.insert(path).second) invalid("duplicate package file "+item.name);
        for (auto slash=path.find('/');slash!=path.npos;slash=path.find('/',slash+1)) {
            auto dir=path.substr(0,slash);
            if (paths.count(dir)) invalid("package file is also a directory: "+item.name);
            folders.insert(std::move(dir));
        }
        auto ext=lower(fs::u8path(item.name).extension().u8string());
        if (binary) { nativeHeader(item); native++; }
        else if (item.kind=="resource") {
            if (ext==".jal" || ext==".jalproj" || ext==".jalpkg") invalid("source or package declared as a resource");
        } else if (item.kind=="source" && p.kind=="source" && ext==".jal") {
            if (item.bytes.find('\0')!=item.bytes.npos || item.bytes.find('\x1e')!=item.bytes.npos)
                invalid("invalid source bytes in "+item.name);
            code++;
        } else if (item.kind=="ir" && p.kind=="portable" && item.name=="library.jir") code++;
        else invalid("unexpected content: "+item.name);
    }
    if (p.kind=="native" ? !native : !code) invalid("empty "+p.kind+" package");
}
std::string encode(Package &p) {
    validate(p);
    Writer w;
    w.data="JPK1"; w.word(format); w.word(sdkABI);
    w.bytes(p.id); w.bytes(p.version); w.bytes(p.kind);
    w.word(unsigned(p.deps.size()));
    for (auto &d:p.deps) { w.bytes(d.id); w.bytes(d.version); w.bytes(d.file); }
    w.word(unsigned(p.items.size()));
    for (auto &a:p.items) { w.bytes(a.kind); w.bytes(a.target); w.bytes(a.name); w.bytes(a.bytes); }
    if (w.data.size()+32>maxPackage || p.items.size()>16384 || p.deps.size()>4096) invalid("package size limit exceeded");
    p.checksum=digest(w.data);
    w.data+=p.checksum;
    return std::move(w.data);
}
Package decode(std::string_view bytes) {
    if (bytes.size()<44 || bytes.size()>maxPackage || bytes.substr(0,4)!="JPK1")
        invalid("incompatible package format, expected JPK1");
    Reader r{bytes.substr(0,bytes.size()-32)};
    r.take(4);
    if (r.word()!=format) invalid("incompatible package format version");
    if (r.word()!=sdkABI) invalid("incompatible SDK package ABI");
    Package p;
    p.checksum=digest(bytes.substr(0,bytes.size()-32));
    if (p.checksum!=bytes.substr(bytes.size()-32)) invalid("corrupt package: SHA-256 mismatch");
    p.id=r.bytes(127); p.version=r.bytes(32); p.kind=r.bytes(16);
    unsigned edges=r.count(4096);
    for (unsigned i=0;i<edges;i++) p.deps.push_back({r.bytes(127),r.bytes(128),r.bytes(255)});
    unsigned files=r.count();
    for (unsigned i=0;i<files;i++) p.items.push_back({r.bytes(16),r.bytes(48),r.bytes(),r.bytes(maxPackage)});
    r.finish();
    validate(p);
    return p;
}
} // namespace packages
