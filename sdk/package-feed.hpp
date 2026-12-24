// Isolated feeds use predictable names. Addresses are host configuration,
// never supplied by a downloaded archive or written to a project.
namespace packages {
std::string publisher(std::string name) {
    if (name.size()>2 && name.substr(name.size()-2)==".*") name.resize(name.size()-2);
    if (!identifier(name)) invalid("expected a publisher prefix such as Acme.*");
    return name;
}
std::string sourceName(const std::string &name) {
    if (name.empty() || name.size()>80 || name.find_first_not_of(
            "abcdefghijklmnopqrstuvwxyz0123456789_-")!=name.npos)
        invalid("expected a lowercase source identifier");
    checkPath(name,true);
    return name;
}
bool validHash(const std::string &hash) {
    return hash.size()==64 && hash.find_first_not_of("0123456789abcdef")==hash.npos;
}
std::vector<std::string> rows(const std::string &data,const std::string &header) {
    std::vector<std::string> lines;
    if (data.substr(0,header.size()+1)!=header+"\n") invalid("expected "+header+" header");
    for (size_t i=header.size()+1;i<data.size();) {
        size_t end=data.find('\n',i);
        if (end==data.npos || i==end || end-i>4096 || lines.size()>=4096)
            invalid("invalid or truncated "+header+" records");
        auto row=data.substr(i,end-i);
        for (unsigned char c:row) if (c<32 || c==127) invalid("invalid byte in "+header);
        lines.push_back(std::move(row));
        i=end+1;
    }
    return lines;
}
std::string field(std::string_view &s) {
    auto i=s.find(' ');
    if (!i || i==s.npos) invalid("missing package metadata field");
    std::string value(s.substr(0,i));
    s.remove_prefix(i+1);
    return value;
}
struct Release {
    std::string version,hash;
    bool listed;
    std::string author={},successor={};
};
using Index=std::map<Version,Release,std::greater<Version>>;
Index parseIndex(const std::string &id,const std::string &data,bool registry=false) {
    Index index;
    for (auto &line:rows(data,(registry?"JALINDEX 2 ":"JALINDEX 1 ")+id)) {
        std::string_view row(line);
        auto v=field(row),hash=field(row);
        std::string author,successor;
        if (registry) {
            author=field(row); successor=field(row);
            if (!identifier(author)) invalid("invalid publisher");
            if (successor=="-") successor.clear();
            else packageName(successor);
        }
        if (!validHash(hash) || (row!="listed" && row!="yanked") ||
            !index.emplace(exact(v),Release{v,hash,row=="listed",author,successor}).second)
            invalid("invalid index for "+id);
    }
    return index;
}
void indexDirectory(const Path &dir) {
    if (!fs::is_directory(dir) || linkPath(dir)) problem(66,"expected a package directory");
    std::map<std::string,Index> items;
    for (auto &entry:fs::directory_iterator(dir)) {
        auto file=entry.path();
        if (file.extension()!=".jalpkg") continue;
        auto raw=contents(file,maxPackage);
        if (linkPath(file)) invalid("linked package in repository");
        auto p=decode(raw);
        for (auto &a:p.items) if (a.kind=="ir") ir::lower(a.bytes);
        if (textPath(file.filename())!=p.id+"-"+p.version+".jalpkg")
            invalid("expected "+p.id+"-"+p.version+".jalpkg");
        items[p.id].emplace(exact(p.version),Release{p.version,hex(digest(raw)),true});
    }
    if (items.empty()) problem(66,"no .jalpkg files to index");
    EditGuard guard(dir/"index");
    for (auto &item:items) {
        Path path=dir/fs::u8path(item.first+".jalindex");
        if (fs::exists(path) || linkPath(path)) {
            writableFile(path);
            for (auto &old:parseIndex(item.first,contents(path))) {
                auto it=item.second.find(old.first);
                if (it==item.second.end()) continue;
                if (old.second.hash!=it->second.hash) invalid("changed release "+item.first+"@"+old.second.version);
                it->second.listed=old.second.listed;
            }
        }
        std::string data="JALINDEX 1 "+item.first+"\n";
        for (auto &v:item.second)
            data+=v.second.version+" "+v.second.hash+(v.second.listed?" listed\n":" yanked\n");
        parseIndex(item.first,data);
        storeState(path,data);
        std::printf("indexed %s (%zu)\n",item.first.c_str(),item.second.size());
    }
}

struct Response {
    std::string data;
    size_t limit;
    bool overflow=false;
    explicit Response(size_t n):limit(n) {}
    bool append(const char *s,size_t n) {
        if (n>limit-data.size()) { overflow=true; return false; }
        data.append(s,n);
        return true;
    }
};
struct HttpOptions {
    const std::string *post=nullptr;
    std::string bearer,match;
    std::string headers() const {
        std::string result;
        if (!bearer.empty()) result+="Authorization: Bearer "+bearer+"\r\n";
        if (!match.empty()) result+="If-Match: \""+match+"\"\r\n";
        if (post) result+="Content-Type: application/octet-stream\r\n";
        return result;
    }
};
#ifdef _WIN32
struct InternetHandle {
    HINTERNET h;
    explicit InternetHandle(HINTERNET handle):h(handle) {}
    ~InternetHandle(){ if (h) WinHttpCloseHandle(h); }
};
unsigned request(const std::string &url,Response &body,const HttpOptions &options={}) {
    const std::wstring wide(url.begin(),url.end());
    URL_COMPONENTS parts{};
    parts.dwStructSize=sizeof(parts);
    parts.dwHostNameLength=parts.dwUrlPathLength=DWORD(-1);
    if (!WinHttpCrackUrl(wide.c_str(),0,0,&parts) || parts.nScheme!=INTERNET_SCHEME_HTTPS)
        invalid("invalid HTTPS source");
    std::wstring host(parts.lpszHostName,parts.dwHostNameLength);
    InternetHandle session(WinHttpOpen(L"Jalium/0.5",WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                                      WINHTTP_NO_PROXY_NAME,WINHTTP_NO_PROXY_BYPASS,0));
    if (!session.h || !WinHttpSetTimeouts(session.h,5000,5000,10000,20000)) return 0;
    InternetHandle server(WinHttpConnect(session.h,host.c_str(),parts.nPort,0));
    if (!server.h) return 0;
    InternetHandle get(WinHttpOpenRequest(server.h,options.post?L"POST":L"GET",parts.lpszUrlPath,nullptr,
                       WINHTTP_NO_REFERER,WINHTTP_DEFAULT_ACCEPT_TYPES,WINHTTP_FLAG_SECURE));
    DWORD policy=WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    auto fields=options.headers();
    std::wstring headers(fields.begin(),fields.end());
    DWORD sizePost=options.post?DWORD(options.post->size()):0;
    if (!get.h || !WinHttpSetOption(get.h,WINHTTP_OPTION_REDIRECT_POLICY,&policy,sizeof(policy)) ||
        !WinHttpSendRequest(get.h,headers.empty()?nullptr:headers.c_str(),DWORD(headers.size()),
                            sizePost?const_cast<char*>(options.post->data()):nullptr,sizePost,sizePost,0) ||
        !WinHttpReceiveResponse(get.h,nullptr)) return 0;
    DWORD status=0,size=sizeof(status);
    if (!WinHttpQueryHeaders(get.h,WINHTTP_QUERY_STATUS_CODE|WINHTTP_QUERY_FLAG_NUMBER,
        WINHTTP_HEADER_NAME_BY_INDEX,&status,&size,WINHTTP_NO_HEADER_INDEX)) return 0;
    char data[32768];
    for (;;) {
        DWORD n=0;
        if (!WinHttpReadData(get.h,data,sizeof(data),&n)) return 0;
        if (!n || !body.append(data,n)) return status;
    }
}
#else
size_t receive(char *p,size_t size,size_t n,void *target) noexcept {
    try {
        return static_cast<Response*>(target)->append(p,size*n)?size*n:0;
    } catch (...) { return 0; }
}
unsigned request(const std::string &url,Response &body,const HttpOptions &options={}) {
    static const auto init=curl_global_init(CURL_GLOBAL_DEFAULT);
    if (init!=CURLE_OK) problem(69,"HTTPS transport unavailable");
    std::unique_ptr<CURL,decltype(&curl_easy_cleanup)> curl(curl_easy_init(),curl_easy_cleanup);
    auto h=curl.get();
    if (!h || curl_easy_setopt(h,CURLOPT_URL,url.c_str()) ||
        curl_easy_setopt(h,CURLOPT_WRITEFUNCTION,&receive) ||
        curl_easy_setopt(h,CURLOPT_WRITEDATA,&body) ||
        curl_easy_setopt(h,CURLOPT_FOLLOWLOCATION,0L) ||
        curl_easy_setopt(h,CURLOPT_SSL_VERIFYPEER,1L) ||
        curl_easy_setopt(h,CURLOPT_SSL_VERIFYHOST,2L) ||
        curl_easy_setopt(h,CURLOPT_CONNECTTIMEOUT,5L) ||
        curl_easy_setopt(h,CURLOPT_TIMEOUT,60L) ||
        curl_easy_setopt(h,CURLOPT_NOSIGNAL,1L)) problem(69,"cannot configure HTTPS transport");
    if (auto file=std::getenv("JALIUM_CA_BUNDLE"); file && *file)
        if (curl_easy_setopt(h,CURLOPT_CAINFO,file)) problem(69,"cannot configure certificate bundle");
    std::unique_ptr<curl_slist,decltype(&curl_slist_free_all)> headers(nullptr,curl_slist_free_all);
    auto fields=options.headers();
    for (size_t start=0;start<fields.size();) {
        auto end=fields.find("\r\n",start);
        auto list=curl_slist_append(headers.get(),fields.substr(start,end-start).c_str());
        if (!list) problem(69,"cannot set HTTPS headers");
        headers.release();
        headers.reset(list);
        start=end+2;
    }
    if ((headers && curl_easy_setopt(h,CURLOPT_HTTPHEADER,headers.get())) ||
        (options.post && (curl_easy_setopt(h,CURLOPT_POSTFIELDSIZE,long(options.post->size())) ||
                          curl_easy_setopt(h,CURLOPT_POSTFIELDS,options.post->data()))))
        problem(69,"cannot set HTTPS request");
    auto result=curl_easy_perform(h);
    if (result==CURLE_PEER_FAILED_VERIFICATION || result==CURLE_SSL_CACERT_BADFILE)
        problem(69,"HTTPS certificate verification failed");
    if (result!=CURLE_OK) return 0;
    long status=0;
    if (curl_easy_getinfo(h,CURLINFO_RESPONSE_CODE,&status)!=CURLE_OK) return 0;
    return unsigned(status);
}
#endif
bool https(const std::string &address) {
    if (address.find("://")==address.npos) return false;
    if (address.substr(0,8)!="https://" || address.size()<=8 || address[8]=='/' ||
        address.size()>2048 || address.find_first_not_of(
            "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.:-_/[]~")!=address.npos)
        invalid("expected an HTTPS base URL without credentials, query or fragment");
    return true;
}
Path profile(const std::string &name) {
    return stateDir()/"sources"/(sourceName(name)+".source");
}
void registerFeed(const std::string &name,std::string address) {
    auto dest=profile(name);
    if (!https(address)) {
        auto dir=fs::u8path(address);
        if (!fs::is_directory(dir)) problem(66,"missing source directory");
        address=textPath(fs::canonical(dir));
    } else while (address.back()=='/') address.pop_back();
    makeDirs(dest.parent_path());
    EditGuard guard(dest);
    if (fs::exists(dest) || linkPath(dest)) {
        if (linkPath(dest) || contents(dest)!=address) problem(73,"source already registered, choose a new source name");
    } else writeExclusive(dest,address);
    std::printf("registered source %s\n",name.c_str());
}
std::string sourceAddress(const std::string &name) {
    auto path=profile(name);
    if (linkPath(path) || !fs::is_regular_file(path))
        problem(69,"unconfigured source "+name+", use jal source add "+name+" DIR_OR_HTTPS");
    return contents(path,8192);
}
std::string fetch(const std::string &name,const std::string &leaf,size_t limit,bool offline,
                  const std::string &lockedHash={}) {
    auto base=sourceAddress(name);
    if (!https(base)) {
        auto dir=fs::u8path(base);
        if (!dir.is_absolute() || base.find('\0')!=base.npos) invalid("invalid local source profile: "+name);
        auto file=dir/fs::u8path(leaf);
        if (linkPath(file) || !fs::is_regular_file(file)) problem(69,"source "+name+" missing "+leaf);
        return contents(file,limit);
    }
    if (offline) problem(69,"offline, missing "+leaf+" at source "+name);
    for (int i=0;i<3;i++) {
        Response body(limit);
        auto status=request(base+"/"+leaf,body,{nullptr,{},lockedHash});
        if (body.overflow) invalid("download exceeds size limit");
        if (status==200) return std::move(body.data);
        if (i==2 || (status && status!=408 && status!=429 && status<500))
            problem(69,"HTTPS fetch failed for "+leaf+(status?" (HTTP "+std::to_string(status)+")":" (network or TLS)"));
        std::this_thread::sleep_for(std::chrono::milliseconds(100<<i));
    }
    problem(69,"HTTPS source unavailable");
}
} // namespace packages
