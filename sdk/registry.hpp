// Registry profiles opt in to a separate, revisioned quarantine feed.
// Directory repositories and plain phase-04 HTTPS feeds keep their protocol.
namespace packages {
bool isOffline() {
    auto value=std::getenv("JALIUM_OFFLINE");
    return value && std::string_view(value)=="1";
}
struct Policy {
    uint64_t revision=0,updated=0;
    std::map<std::string,std::string> entries;
    static uint64_t number(std::string_view s) {
        uint64_t n=0;
        auto r=std::from_chars(s.data(),s.data()+s.size(),n);
        if (r.ec!=std::errc{} || r.ptr!=s.data()+s.size()) invalid("invalid registry policy revision");
        return n;
    }
    explicit Policy(const std::string &data) {
        auto lines=rows(data,"JALBLOCK 1");
        if (lines.empty()) invalid("missing registry policy revision");
        std::string_view header(lines.front());
        revision=number(field(header));
        updated=number(header);
        for (size_t i=1;i<lines.size();++i) {
            std::string_view row(lines[i]);
            auto id=field(row),v=field(row);
            identity(id,v);
            if (!validHash(std::string(row)) || !entries.emplace(id+"@"+v,std::string(row)).second)
                invalid("invalid registry quarantine record");
        }
    }
};
std::string registryAddress(const std::string &name) {
    auto address=sourceAddress(name);
    if (!https(address)) problem(69,"registry requires an HTTPS source: "+name);
    return address;
}
Path policyPath(const std::string &name) { return stateDir()/"policies"/(sourceName(name)+".blocks"); }
Path registryMarker(const std::string &name) { return stateDir()/"sources"/(sourceName(name)+".registry"); }
std::string downloadPolicy(const std::string &address) {
    Response response(manifestLimit);
    auto code=request(address+"/v1/blocks",response);
    if (response.overflow) invalid("registry policy too large");
    if (!code) return {};
    if (code!=200 || response.data.empty()) problem(69,"cannot obtain registry policy, HTTP "+std::to_string(code));
    return response.data;
}
Policy synchronize(const std::string &name,const std::string &data) {
    Policy next(data);
    const auto path=policyPath(name);
    makeDirs(path.parent_path());
    EditGuard guard(path);
    if (linkPath(path)) invalid("linked registry policy");
    if (fs::exists(path)) {
        Policy old(contents(path));
        if (next.revision<old.revision || (next.revision==old.revision && next.entries!=old.entries))
            problem(69,"stale or inconsistent registry policy: "+name);
        if (next.revision==old.revision && next.updated<=old.updated) return old;
    }
    storeState(path,data);
    return next;
}
struct Policies {
    std::map<std::string,Policy> snapshots;
    void check(const std::string &source,const std::string &id,const std::string &v,bool offline) {
        auto marker=registryMarker(source);
        if (!fs::exists(marker) && !linkPath(marker)) return;
        auto found=snapshots.find(source);
        if (found==snapshots.end()) {
            auto address=registryAddress(source);
            if (linkPath(marker) || contents(marker)!=hex(digest(address))) problem(69,"registry source changed: "+source);
            auto data=offline?std::string():downloadPolicy(address);
            auto path=policyPath(source);
            if (data.empty() && (linkPath(path) || !fs::is_regular_file(path)))
                problem(69,"missing registry policy, run jal registry sync --source "+source);
            Policy policy=data.empty()?Policy(contents(path)):synchronize(source,data);
            if (data.empty()) std::fprintf(stderr,"offline registry %s, policy %llu synced at %llu UTC (Unix seconds)\n",
                source.c_str(),(unsigned long long)policy.revision,(unsigned long long)policy.updated);
            found=snapshots.emplace(source,std::move(policy)).first;
        }
        if (found->second.entries.count(id+"@"+v))
            problem(69,"quarantined by "+source+", upgrade to a reviewed version or run jal registry sync --source "+source);
    }
};

bool terminal(FILE *f) {
#ifdef _WIN32
    return _isatty(_fileno(f))!=0;
#else
    return isatty(fileno(f))!=0;
#endif
}
std::string readSecret(const std::string &prompt) {
    bool interactive=terminal(stdin);
    if (interactive) {
        std::fprintf(stderr,"%s: ",prompt.c_str());
        std::fflush(stderr);
    }
#ifdef _WIN32
    DWORD flags=0;
    auto console=GetStdHandle(STD_INPUT_HANDLE);
    if (interactive && (!GetConsoleMode(console,&flags) || !SetConsoleMode(console,flags&~ENABLE_ECHO_INPUT)))
        problem(69,"unable to disable terminal echo");
#else
    termios flags{},hidden{};
    if (interactive) {
        if (tcgetattr(STDIN_FILENO,&flags)) problem(69,"cannot read terminal settings");
        hidden=flags;
        hidden.c_lflag&=~ECHO;
        if (tcsetattr(STDIN_FILENO,TCSANOW,&hidden)) problem(69,"unable to disable terminal echo");
    }
#endif
    char line[256]{};
    auto ok=std::fgets(line,sizeof line,stdin);
    if (interactive) {
#ifdef _WIN32
        SetConsoleMode(console,flags);
#else
        tcsetattr(STDIN_FILENO,TCSANOW,&flags);
#endif
        std::fputc('\n',stderr);
    }
    if (!ok) problem(64,"missing "+prompt+" on standard input");
    return std::string(line,std::strcspn(line,"\r\n"));
}
std::string post(const std::string &base,const std::string &action,const std::string &body,
                 const std::string &session={}) {
    Response response(manifestLimit);
    unsigned code=request(base+"/v1/"+action,response,{&body,session,{}});
    if (response.overflow) invalid("registry response too large");
    if (!code) problem(69,"registry network or TLS failure");
    if (code!=200) {
        std::string message=response.data.substr(0,512);
        if (action=="verify" || message.find_first_of("\033\r")!=message.npos ||
            (!session.empty() && message.find(session)!=message.npos)) message="registry request denied";
        problem(code>=500?69:65,"HTTP "+std::to_string(code)+": "+message);
    }
    if (!response.data.empty() && response.data.back()=='\n') response.data.pop_back();
    return std::move(response.data);
}

// A bounded machine report for the isolated service. Inspect the decoded
// payload rather than parsing filenames out of human-readable CLI output.
void auditPackage(const Path &file) {
    if (linkPath(file) || file.extension()!=".jalpkg" || !fs::is_regular_file(file))
        problem(66,"expected a package file");
    auto bytes=contents(file,maxPackage);
    auto package=decode(bytes);
    bool review=false;
    for (const auto &item:package.items) {
        if (item.kind=="ir") ir::lower(item.bytes);
        if (item.kind!="resource") continue;
        static const std::unordered_set<std::string> flagged={
            ".exe",".dll",".so",".dylib",".bat",".cmd",".ps1",".sh",".zip",".wasm",".jar",".msi",".com"
        };
        auto ext=lower(fs::u8path(item.name).extension().u8string());
        if (flagged.count(ext)) review=true;
        for (auto magic:{"MZ"sv,"\x7f""ELF"sv,"#!"sv,"PK\x03\x04"sv,"\0asm"sv,"\xcf\xfa\xed\xfe"sv})
            if (std::string_view(item.bytes).substr(0,magic.size())==magic) review=true;
    }
    std::printf("JAUDIT1 %s %s %s %s %s\n",package.id.c_str(),package.version.c_str(),
        package.kind.c_str(),hex(digest(bytes)).c_str(),review?"resource":"ok");
}

void registryCommand(int argc,char **argv) {
    std::string op=argv[1],source="official";
    int i=2;
    if (op=="registry") op=i<argc?argv[i++]:"help";
    if (op=="inspect" && argc==4) { auditPackage(fs::u8path(argv[3])); return; }
    if (op=="help" || op=="--help") {
        std::puts("jal registry connect NAME HTTPS\n"
            "jal register EMAIL PREFIX | jal login EMAIL | jal verify EMAIL | jal logout\n"
            "jal publish FILE.jalpkg | jal search [TERM]\n"
            "jal registry whoami | org PREFIX | sync | queue\n"
            "jal registry grant|revoke|transfer ID PREFIX\n"
            "jal registry status ID VERSION\n"
            "jal registry yank|appeal|approve|reject|quarantine|restore ID VERSION REASON\n"
            "options: --source NAME, --session-stdin or verify --session-stdout");
        return;
    }
    std::vector<std::string> args;
    bool pipeIn=false,pipeOut=false;
    for (;i<argc;++i) {
        std::string a=argv[i];
        if (a=="--source" && i+1<argc) source=sourceName(argv[++i]);
        else if (a=="--session-stdin") pipeIn=true;
        else if (a=="--session-stdout") pipeOut=true;
        else if (a=="--offline") problem(69,"offline registry operation");
        else if (a.empty() || a.rfind("--",0)==0 || a.find_first_of("\r\n")!=a.npos)
            problem(64,"invalid registry argument, see jal registry help");
        else args.push_back(a);
    }
    if (isOffline()) problem(69,"offline registry operation");
    if (op=="search" && args.empty()) args.emplace_back();
    const std::map<std::string,size_t> counts={
        {"register",2},{"login",1},{"verify",1},{"whoami",0},{"logout",0},{"org",1},
        {"connect",2},{"sync",0},{"publish",1},{"search",1},{"grant",2},{"revoke",2},{"transfer",2},
        {"status",2},{"queue",0},{"yank",3},{"appeal",3},{"approve",3},{"reject",3},{"quarantine",3},{"restore",3}
    };
    bool auth=op!="register" && op!="login" && op!="verify" && op!="search" && op!="connect" && op!="sync";
    if (!counts.count(op) || counts.at(op)!=args.size() || (pipeIn && !auth) || (pipeOut && op!="verify"))
        problem(64,"invalid registry command, see jal registry help");
    if (op=="connect" || op=="sync") {
        if (op=="connect") source=sourceName(args[0]);
        std::string base=op=="connect"?args[1]:registryAddress(source);
        if (!https(base)) invalid("expected an HTTPS registry");
        while (base.back()=='/') base.pop_back();
        auto data=downloadPolicy(base);
        if (data.empty()) problem(69,"cannot connect to registry");
        (void)Policy(data);
        if (op=="connect") registerFeed(source,base);
        auto policy=synchronize(source,data);
        storeState(registryMarker(source),hex(digest(base)));
        std::printf("%s policy %llu, %zu quarantined, synced at %llu UTC (Unix seconds)\n",source.c_str(),
            (unsigned long long)policy.revision,policy.entries.size(),(unsigned long long)policy.updated);
        return;
    }
    auto base=registryAddress(source);
    auto origin=hex(digest(source+"\n"+base));
    auto key=hex(digest(origin+"\n"+pathKey(profile(source))));
    std::string token;
    if (auth) {
        if (pipeIn) {
            auto session=readSecret("registry session");
            if (session.substr(0,65)!=origin+".") problem(69,"session belongs to a different source");
            token=session.substr(65);
        } else token=credential(Credential::Read,key);
        if (!validHash(token)) invalid("invalid session");
    }
    std::string body;
    if (op=="publish") {
        auto file=fs::u8path(args[0]);
        if (linkPath(file) || file.extension()!=".jalpkg" || !fs::is_regular_file(file)) problem(66,"expected a package file");
        body=contents(file,maxPackage);
        auto pkg=decode(body);
        op+="/"+pkg.id+"/"+pkg.version;
    } else {
        for (auto &a:args) {
            if (!body.empty()) body+='\n';
            body+=a;
        }
    }
    if (op=="verify") {
        if (pipeOut && terminal(stdout)) problem(64,"redirect session output to a private pipe");
        auto code=readSecret("verification code");
        if (!validHash(code)) invalid("invalid verification code");
        token=post(base,op,body+"\n"+code);
        if (!validHash(token)) invalid("invalid registry response");
        if (pipeOut) std::printf("%s.%s\n",origin.c_str(),token.c_str());
        else {
            try { credential(Credential::Store,key,token); }
            catch (...) { try { post(base,"logout","",token); } catch (...) {} throw; }
            std::printf("logged in to %s\n",source.c_str());
        }
        return;
    }
    auto result=post(base,op,body,token);
    if (op=="logout" && !pipeIn) credential(Credential::Erase,key);
    for (unsigned char c:result) if ((c<32 && c!='\n') || c==127) invalid("invalid registry output");
    std::printf("[%s] %s\n",source.c_str(),result.c_str());
}
} // namespace packages
