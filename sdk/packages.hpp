// Archive I/O, local asset collection and target selection.
namespace packages {
struct Loaded {
    Package pkg;
    ir::Compiled code;
    std::string chain;
    void select(const std::string &target) const {
        if (target.empty()) return;
        bool hasNative=false;
        for (const auto &a:pkg.items) if (a.kind=="native") {
            if (a.target==target) return;
            hasNative=true;
        }
        if (hasNative) invalid("missing native implementation for "+target);
    }
};
Loaded load(const Path &path,const std::string &target={}) {
    if (path.extension()!=".jalpkg") invalid("expected .jalpkg: "+textPath(path));
    if (linkPath(path) || !fs::is_regular_file(path)) problem(66,"missing or linked package: "+textPath(path));
    Loaded l;
    l.pkg=decode(contents(path,maxPackage));
    l.select(target);
    for (auto &a:l.pkg.items) if (a.kind=="ir") l.code=ir::lower(a.bytes);
    return l;
}
std::string relativeName(const Project &p,const Path &path) {
    auto name=textPath(fs::absolute(path).lexically_normal().lexically_relative(
        fs::absolute(p.file).lexically_normal().parent_path()));
    checkPath(name);
    return name;
}
Dependency dependency(const Declaration &p) {
    auto space=p.value.find(' ');
    Dependency d{p.value.substr(0,space),p.value.substr(space+1),textPath(fs::u8path(p.file).filename())};
    packageName(d.id);
    if (p.file.empty()) (void)Range(d.version);
    else {
        exact(d.version);
        if (fs::u8path(p.file).extension()!=".jalpkg") invalid("expected a .jalpkg file");
    }
    return d;
}
std::string itemName(const Item &a) {
    return a.kind+"/"+(a.target.empty()?"":a.target+"/")+a.name;
}
void inspect(const Loaded &l,const std::string &target) {
    auto &p=l.pkg;
    std::printf("%s %s JPK1 format %u ABI %u\nSHA256 %s\n",
        p.label().c_str(),p.kind.c_str(),format,sdkABI,hex(p.checksum).c_str());
    for (auto &d:p.deps) std::printf("requires %s@%s from %s\n",d.id.c_str(),d.version.c_str(),
        d.file.empty()?"publisher binding":d.file.c_str());
    for (auto &a:p.items)
        if (a.target.empty() || target.empty() || a.target==target)
            std::printf("%s %zu bytes\n",itemName(a).c_str(),a.bytes.size());
    if (!l.code.api.empty()) std::printf("JIR1\n%s",l.code.api.c_str());
}
void extract(const std::vector<Loaded> &list,const Path &dest,const std::string &target,bool assets) {
    if (dest.empty() || dest.filename().empty()) problem(64,"specify a new directory with -o");
    if (fs::exists(dest) || linkPath(dest)) problem(73,"destination exists: "+textPath(dest));
    makeDirs(fs::absolute(dest).parent_path());
    EditGuard guard(dest);
    auto stage=dest;
    stage+=".jal-extracting";
    if (linkPath(stage) || !fs::create_directory(stage)) problem(73,"extraction directory busy: "+textPath(stage));
    try {
        for (auto &l:list) for (auto &a:l.pkg.items) {
            if (!target.empty() && !a.target.empty() && a.target!=target) continue;
            if (assets && a.kind!="native" && a.kind!="resource") continue;
            auto path=stage/fs::u8path((assets?l.pkg.label()+"/":"")+itemName(a));
            makeDirs(path.parent_path());
            writeExclusive(path,a.bytes);
        }
        if (fs::exists(dest) || linkPath(dest)) problem(73,"destination exists: "+textPath(dest));
        fs::rename(stage,dest);
    } catch (...) {
        std::error_code ec;
        fs::remove_all(stage,ec);
        throw;
    }
}
void includeFiles(Package &pkg,const Project &p) {
    size_t total=0;
    auto include=[&](const std::string &file,const std::string &target) {
        checkPath(file);
        auto path=p.file.parent_path();
        for (const auto &part:fs::u8path(file)) {
            path/=part;
            if (linkPath(path)) invalid("linked package asset: "+file);
        }
        bool native=!target.empty();
        auto bytes=contents(path,maxPackage-total);
        total+=bytes.size();
        pkg.items.push_back({native?"native":"resource",target,native?textPath(path.filename()):file,std::move(bytes)});
    };
    for (auto &r:p.resources) include(r.value,"");
    for (auto &n:p.natives) include(n.file,n.value);
}
} // namespace packages
