#pragma once
#include "archive.hpp"
namespace publishing {
struct Assets {
    struct Row { string hash; string_view data; };
    std::map<string,Row> rows;
    explicit Assets(string_view bytes) {
        while (!bytes.empty()) {
            auto end=bytes.find('\n');
            require(end!=bytes.npos && end>66 && end<200,"invalid Publish.jalpack header");
            auto line=bytes.substr(0,end);
            bytes.remove_prefix(end+1);
            size_t pos=line.find(' ',65);
            require(pos!=line.npos && pos+1<line.size() && line[64]==' ',"bad component index");
            size_t size=0;
            for (char c:line.substr(pos+1)) {
                require(c>='0' && c<='9' && size<(32u<<20),"bad component length");
                size=size*10+c-'0';
            }
            string name(line.substr(65,pos-65));
            require(size && size<=bytes.size() && rows.emplace(name,Row{string(line.substr(0,64)),bytes.substr(0,size)}).second,
                    "missing, truncated or duplicate component: "+name);
            bytes.remove_prefix(size);
        }
    }
    string read(const string &name) const {
        auto it=rows.find(name);
        require(it!=rows.end(),"missing Publish.jalpack component: "+name);
        require(hex(digest(it->second.data))==it->second.hash,"damaged Publish.jalpack component: "+name);
        return string(it->second.data);
    }
};
struct App {
    const Assets &assets;
    string target,arch,name,id,display,version,publisher,icon,license;
    bool menu=true,materials=true;
    unsigned build=0,permissions=0;
    bool android() const {return target.compare(0,8,"android-")==0;}
    bool ios() const {return target.compare(0,4,"ios-")==0;}
    unsigned major=0,minor=0,patch=0;
    vector<unsigned char> pixels;
    // Use area averaging in premultiplied alpha to preserve transparent edges.
    string scaled(unsigned size) const {
        require(size>0 && size<=512);
        vector<unsigned char> dst(size*size*4);
        for (unsigned y=0;y<size;y++) for (unsigned x=0;x<size;x++) {
            unsigned sum[4]={},n=0;
            for (unsigned j=y*512/size;j<(y+1)*512/size;j++)
                for (unsigned i=x*512/size;i<(x+1)*512/size;i++) {
                    auto *src=&pixels[(j*512+i)*4];
                    for (int c=0;c<3;c++) sum[c]+=src[c]*src[3];
                    sum[3]+=src[3]; ++n;
                }
            auto *pixel=&dst[(y*size+x)*4];
            if (sum[3]) for (int c=0;c<3;c++) pixel[c]=(sum[c]+sum[3]/2)/sum[3];
            pixel[3]=(sum[3]+n/2)/n;
        }
        unsigned char *raw=nullptr;
        size_t count=0;
        auto failed=lodepng_encode32(&raw,&count,dst.data(),size,size);
        string result;
        if (!failed) result.assign(reinterpret_cast<char*>(raw),count);
        free(raw);
        require(!failed,"cannot encode application icon");
        return result;
    }
    string software(const string &file) const {return assets.read(file);}
    App(const Assets &src,string platform,string title,const std::array<string,8> &settings,
        const string &png,bool effects) : assets(src),target(platform),name(title),materials(effects) {
        arch=target.find("-arm64")!=target.npos?"arm64":"x64";
        if (name.empty() || name.size()>40 || name.find_first_not_of(
            "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-")!=name.npos)
            name="Jalium"+hex(digest(title)).substr(0,10);
        packages::checkPath(name,true);
        display=settings[0].empty()?title:settings[0];
        if (display.empty()) display=name;
        id=settings[1].empty()?"org.jalium."+packages::lower(name):settings[1];
        for (auto &c:id) if (c=='_' && settings[1].empty()) c='-';
        require(id.size()>=3 && id.size()<=50 && id.find('.')!=id.npos && id.front()!='.' && id.back()!='.' &&
                id.find("..")==id.npos && id.find_first_not_of(android()?"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._":"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-")==id.npos,
                "identity must be a reverse DNS identifier (3-50 ASCII characters)");
        publisher=settings[4].empty()?"Jalium":settings[4];
        for (auto *v:{&display,&publisher}) {
            require(v->size()<=120 && v->find_first_of("\"\\\n\r\t") == v->npos,"invalid display or publisher");
            for (unsigned char c:*v) require(c>=32,"invalid display or publisher");
        }
        version=settings[2].empty()?"1.0.0":settings[2];
        auto s=string_view(version);
        for (auto *part:{&major,&minor,&patch}) {
            auto end=s.find('.');
            auto token=s.substr(0,end);
            require(!token.empty() && token.size()<=5 && (token.size()==1 || token.front()!='0') &&
                    (end==s.npos)==(part==&patch),"expected version X.Y.Z");
            for (char c:token) {
                require(c>='0' && c<='9',"expected version X.Y.Z");
                *part=*part*10+c-'0';
            }
            if (end!=s.npos) s.remove_prefix(end+1);
        }
        require(major<=255 && minor<=255 && patch<=65535,"version exceeds 255.255.65535");
        if (android() || ios()) {
            require(!settings[1].empty() && !settings[2].empty() && !settings[6].empty(),
                    "mobile publishing requires explicit identity, version and build in .jalproj");
            auto &code=settings[6];
            require(code.size()<=10 && code[0]!='0' && code.find_first_not_of("0123456789")==code.npos &&
                    (code.size()<10 || code<="2100000000"),"build must be 1..2100000000");
            for(char c:code) build=build*10+c-'0';
            if (android()) {
                bool start=true;
                for(char c:id) {
                    bool letter=(c>='a'&&c<='z')||(c>='A'&&c<='Z');
                    require(letter || (!start && ((c>='0'&&c<='9')||c=='.'||c=='_')),"invalid Android package identity");
                    start=c=='.';
                }
                if (target=="android-universal") arch="universal";
            }
            auto list=string_view(settings[7]);
            while (!list.empty()) {
                auto pos=list.find(',');
                auto item=list.substr(0,pos);
                auto flag=item=="internet"?1u:item=="vibrate"?2u:0u;
                require(flag && !(permissions&flag),"unknown or duplicate mobile permission: "+string(item));
                permissions|=flag;
                if (pos==list.npos) break;
                list.remove_prefix(pos+1);
                require(!list.empty(),"missing permission name");
            }
        }
        menu=settings[5]!="minimal";
        require(!menu || settings[5].empty() || settings[5]=="menu","install must be menu or minimal");
        icon=png.empty()?software("icon.png"):png;
        require(icon.size()<=2*1024*1024 && icon.size()>=45 && icon.substr(0,8)=="\x89PNG\r\n\x1a\n" &&
                icon.substr(12,12)=="IHDR"+be(512)+be(512),"icon must be a 512x512 PNG up to 2 MiB");
        bool foundPixels=false,done=false;
        for (size_t at=8;at<icon.size();) {
            require(!done && at+12<=icon.size(),"invalid PNG chunk");
            size_t len=0;
            for (int i=0;i<4;i++) len=len*256+uint8_t(icon[at+i]);
            require(len<=icon.size()-at-12 && be(crc(string_view(icon).substr(at+4,len+4)))==icon.substr(at+8+len,4),
                    "invalid icon PNG checksum");
            foundPixels|=icon.compare(at+4,4,"IDAT")==0;
            done=icon.compare(at+4,4,"IEND")==0;
            at+=12+len;
        }
        require(foundPixels && done,"incomplete PNG icon");
        unsigned w=0,h=0;
        unsigned char *rgba=nullptr;
        auto failed=lodepng_decode32(&rgba,&w,&h,reinterpret_cast<const unsigned char*>(icon.data()),icon.size());
        if (!failed && w==512 && h==512) pixels.assign(rgba,rgba+512*512*4);
        free(rgba);
        require(!pixels.empty(),"invalid application icon data");
        license=software("UNICODE-LICENSE.txt")+"\n"+software("FontLicense.txt");
    }
};
bool usesMaterials(string_view source) {
    bool frame=false;
    const auto word=[](char c){return (c>='a' && c<='z') || (c>='A' && c<='Z') || (c>='0' && c<='9') || c=='_';};
    for (size_t i=0;i<source.size();) {
        if (!word(source[i])) {i++; continue;}
        auto start=i++;
        while (i<source.size() && word(source[i])) i++;
        auto token=source.substr(start,i-start);
        if (token=="beginFrame") frame=true;
        if (token=="draw" || token=="mesh" || token=="surface" || token=="command" ||
            token=="write" || token=="le32" || token=="JUI1") return true;
    }
    return !frame;
}
void replaceOne(string &s,string_view key,const string &value) {
    size_t pos=s.find(key);
    require(pos!=s.npos,"incompatible application template: "+string(key));
    s.replace(pos,key.size(),value);
}
} // namespace publishing
