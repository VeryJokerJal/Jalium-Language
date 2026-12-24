// Common filesystem operations for the SDK. All strings at this boundary
// are UTF-8. File identity is resolved before scheduling or editing a project.
using Path = fs::path;
constexpr size_t manifestLimit = 4u<<20;
std::string textPath(const Path &p) { return p.generic_u8string(); }
std::string pathKey(const Path &p) {
    auto s=textPath(fs::weakly_canonical(fs::absolute(p)));
#ifdef _WIN32
    for (char &c:s) if (c>='A' && c<='Z') c+=32;
#endif
    return s;
}
std::string contents(const Path &p,size_t limit=manifestLimit) {
    std::string s;
    appendFile(s,p,limit);
    return s;
}
bool linkPath(const Path &p) {
#ifdef _WIN32
    auto attr=GetFileAttributesW(p.c_str());
    return attr!=INVALID_FILE_ATTRIBUTES && (attr&FILE_ATTRIBUTE_REPARSE_POINT);
#else
    return fs::is_symlink(p);
#endif
}
void writableFile(const Path &p) {
    if (linkPath(p) || !fs::is_regular_file(p) || fs::hard_link_count(p)!=1)
        problem(73,"refusing linked or non-regular file: "+textPath(p));
}
// This fingerprint is a local change detector. It is never a package digest.
std::string stamp(std::string_view bytes) {
    uint64_t a=0xcbf29ce484222325ull, b=0x9e3779b97f4a7c15ull;
    for (unsigned char c:bytes) {
        a=(a^c)*0x100000001b3ull;
        b=(b+c)*0x9e3779b185ebca87ull;
        b=(b<<23)|(b>>41);
    }
    return std::to_string(bytes.size())+"-"+std::to_string(a)+"-"+std::to_string(b);
}
Path stateDir() {
#ifdef _WIN32
    if (auto value=_wgetenv(L"JALIUM_SDK_STATE"); value && *value) return Path(value);
    if (auto value=_wgetenv(L"LOCALAPPDATA"); value && *value)
        return Path(value)/"Jalium"/"State";
#else
    if (auto value=getenv("JALIUM_SDK_STATE"); value && *value) return Path(value);
    if (auto value=getenv("XDG_STATE_HOME"); value && *value) return Path(value)/"jalium";
    if (auto value=getenv("HOME"); value && *value) return Path(value)/".local/state/jalium";
#endif
    problem(73,"set JALIUM_SDK_STATE to a writable private directory");
}
void makeDirs(const Path &dir) {
    if (dir.empty()) return;
    std::error_code ec;
    fs::create_directories(dir,ec);
    if (ec) problem(73,textPath(dir)+": "+ec.message());
}
void writeExclusive(const Path &path,const std::string &text) {
#ifdef _WIN32
    writeNew(path,text);
#else
    File file(open(path.c_str(),O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC,0600));
    if (file.fd<0) io(73,path);
    if (!writeAll(file.fd,text) || fsync(file.fd) || file.close()) {
        int error=errno;
        unlink(path.c_str());
        errno=error;
        io(73,path);
    }
#endif
}
struct EditGuard {
#ifdef _WIN32
    Handle lock;
    explicit EditGuard(const Path &p) {
        auto name=L"Local\\JaliumSDK-"+fs::u8path(stamp(pathKey(p))).wstring();
        lock.value=CreateMutexW(nullptr,FALSE,name.c_str());
        if (!lock.value) winError(73,"project lock");
        auto code=WaitForSingleObject(lock.value,0);
        if (code!=WAIT_OBJECT_0 && code!=WAIT_ABANDONED) problem(73,"project busy: "+textPath(p));
    }
    ~EditGuard(){ ReleaseMutex(lock.value); }
#else
    File lock;
    explicit EditGuard(const Path &p) : lock(open(fs::absolute(p).parent_path().c_str(),O_RDONLY|O_CLOEXEC)) {
        if (lock.fd<0 || flock(lock.fd,LOCK_EX|LOCK_NB)) io(73,p);
    }
#endif
};
void publishFile(const Path &stage,const Path &dest) {
#ifdef _WIN32
    if (!MoveFileExW(stage.c_str(),dest.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))
        winError(73,textPath(dest));
#else
    if (rename(stage.c_str(),dest.c_str())) io(73,dest);
#endif
}
void storeState(const Path &file,const std::string &value) {
    makeDirs(file.parent_path());
    auto temp=file;
#ifdef _WIN32
    temp+=uniqueName();
#else
    temp+="."+std::to_string(getpid())+".tmp";
#endif
    writeExclusive(temp,value);
    try { publishFile(temp,file); }
    catch (...) { std::error_code ec; fs::remove(temp,ec); throw; }
}
// An upgrade touches only one manifest. A receipt outside the tree allows
// cleanup after interruption. Never replace a user's later external edit.
Path pendingPath(const Path &file) {
    return file.parent_path()/(".jalium-"+stamp(pathKey(file))+".pending");
}
void recoverManifest(const Path &file) {
    auto stage=pendingPath(file);
    if (!fs::exists(stage)) return;
    EditGuard lock(file);
    if (!fs::exists(stage)) return;
    auto receipt=stateDir()/"migrations"/stamp(pathKey(file));
    writableFile(stage);
    // The process may have died midway through writing the candidate.
    // Discard only a verified prefix. The original was never moved away.
    auto pending=contents(stage);
    if (!fs::is_regular_file(receipt) || linkPath(receipt) ||
        contents(receipt).compare(0,pending.size(),pending)!=0)
        problem(73,"unrecognized pending file, inspect before retrying: "+textPath(stage));
    fs::remove(stage);
    fs::remove(receipt);
}
void replaceManifest(const Path &file,const std::string &before,const std::string &after) {
    EditGuard lock(file);
    writableFile(file);
    constexpr auto writes=fs::perms::owner_write|fs::perms::group_write|fs::perms::others_write;
    if ((fs::status(file).permissions()&writes)==fs::perms::none)
        problem(73,"read-only manifest: "+textPath(file));
    if (after.size()>manifestLimit) problem(65,"manifest is too large");
    auto stage=pendingPath(file);
    auto receipt=stateDir()/"migrations"/stamp(pathKey(file));
    if (fs::exists(stage)) problem(73,"pending edit at "+textPath(stage));
    storeState(receipt,after);
    bool created=false;
    std::error_code ec;
    try {
        writeExclusive(stage,after);
        created=true;
#ifndef _WIN32
        fs::permissions(stage,fs::status(file).permissions()&fs::perms::mask);
#endif
        writableFile(file);
        if (contents(file)!=before) problem(73,"manifest changed during validation: "+textPath(file));
        publishFile(stage,file);
    } catch (...) {
        if (created) fs::remove(stage,ec);
        fs::remove(receipt,ec);
        throw;
    }
    fs::remove(receipt,ec);
}
const char *typeName(unsigned type) {
    switch (type) {
    case 1: return "console";
    case 2: return "library";
    case 3: return "test";
    case 5: return "ui";
    default: return "workspace";
    }
}
void createProject(unsigned type,Path input,Path dir,const std::string &starter={}) {
    const bool workspace=type==4;
    auto suffix=workspace?".jalwork":".jalproj";
    const bool filename=input.extension()==suffix;
    auto name=textPath(filename ? input.stem() : input.filename());
    if (!identifier(name)) problem(64,"project name must be an identifier: "+name);
    if (dir.empty()) dir=filename ? input.parent_path() : workspace ? input.parent_path() : input;
    auto file=dir/(name+suffix);
    auto main=dir/"src"/(type==2 ? name+".jal" : "main.jal");
    std::string manifest=workspace ? "workspace "+name+" {\n}\n" :
        "project "+name+" {\n    type = "+typeName(type)+";\n}\n";
    std::string source=type==5 ? starter : type==2 ? "module "+name+" {\n    answer() = 42;\n}\n" :
        type==3 ? "main = {\n    6 * 7 != 42 => 1;\n    0;\n}\n" :
                  "main = {\n    print 6 * 7;\n    0;\n}\n";
    if (fs::exists(file) || linkPath(file) ||
        (!workspace && (fs::exists(dir/"src") || linkPath(dir/"src"))))
        problem(73,"destination already contains a manifest or src: "+textPath(file));
    makeDirs(dir);
    bool made=false;
    try {
        if (!workspace) {
            if (!fs::create_directory(dir/"src")) problem(73,"src already exists");
            writeExclusive(main,source);
            made=true;
        }
        writeExclusive(file,manifest);
    } catch (...) {
        std::error_code ec;
        if (made) fs::remove(main,ec);
        if (!workspace) fs::remove(dir/"src",ec);
        throw;
    }
    std::printf("%s\n",textPath(file).c_str());
}
// Inspect only top-level tokens. Do not mistake a module member, a literal
// or a comment for the program entry when inferring a legacy project type.
struct Entries {
    std::string main;
    bool exports=false;
    void scan(const Path &file,std::string_view text) {
        size_t depth=0,line=1;
        auto word=[](char c){ return (c>='a' && c<='z') || (c>='A' && c<='Z') ||
                                     (c>='0' && c<='9') || c=='_'; };
        for (size_t i=0;i<text.size();) {
            char c=text[i++];
            if (c=='\n') { ++line; continue; }
            if (c=='/' && i<text.size() && text[i]=='/') {
                i=text.find('\n',i);
                continue;
            }
            if (c=='\'' || c=='"') {
                while (i<text.size()) {
                    char b=text[i++];
                    if (b=='\n') ++line;
                    if (b==c) break;
                    if (b=='\\' && i<text.size()) ++i;
                }
                continue;
            }
            if (c=='{') { ++depth; continue; }
            if (c=='}' && depth) { --depth; continue; }
            if (depth || !word(c)) continue;
            auto start=i-1;
            while (i<text.size() && word(text[i])) ++i;
            auto token=text.substr(start,i-start);
            if (token=="export") exports=true;
            if (token!="main") continue;
            auto location=textPath(file)+":"+std::to_string(line);
            if (!main.empty()) problem(65,location+": duplicate main, first at "+main);
            main=location;
        }
    }
};
