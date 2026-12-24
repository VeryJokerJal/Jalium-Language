// Path and storage side of project.jal. One instance per command or watch pass.
// A workspace contributes scheduling edges only, never ambient source files.
enum class Action { Check=1,Build,Run,Test,Sources,Restore,Reference,Member,Graph,
                    Pack,Inspect,Extract,Assets,Package,Resolve,Upgrade,Remove,Bind,Unbind,Register,Index,Distribute,Desktop };
struct Declaration {
    std::string value,where,file{};
    size_t start=0,end=0,param=0,length=0;
};
struct Project {
    Path file;
    std::string name,raw;
    std::array<std::string,8> metadata;
    unsigned type=0;
    bool legacy=false,workspace=false;
    size_t closing=0,fieldStart=0;
    Declaration *current=nullptr;
    std::vector<size_t> lines{0};
    std::vector<Declaration> sources,tests,refs,packages,resources,natives,bindings;
    std::vector<unsigned> edges;
    std::vector<Path> files,testFiles;
    Entries entry;
    explicit Project(Path p):file(std::move(p)) {}
    std::string at(size_t offset) const {
        offset=std::min(offset,raw.size());
        auto n=std::upper_bound(lines.begin(),lines.end(),offset)-lines.begin();
        auto first=lines[n-1];
        if (!first && raw.compare(0,3,"\xef\xbb\xbf")==0 && offset>=3) first=3;
        return textPath(file)+":"+std::to_string(n)+":"+std::to_string(offset-first+1)+": ";
    }
    [[noreturn]] void invalid(const std::string &s) const { problem(65,at(0)+s); }
    void declare(unsigned kind,std::string value,size_t offset) {
        if (kind==0) { legacy=true; return; }
        if (kind==17) { fieldStart=offset; current=nullptr; return; }
        if (kind==18) { if (current) current->end=offset; current=nullptr; return; }
        if (kind==1 || kind==2) {
            if (!identifier(value)) invalid("invalid name");
            name=value;
            workspace=kind==2;
            return;
        }
        if (kind==9) { closing=offset; return; }
        auto where=at(offset);
        if (kind>=19 && kind<=26) {
            auto &entry=metadata[kind-19];
            if (!entry.empty()) problem(65,where+"duplicate application setting");
            entry=value;
            return;
        }
        if (kind==3) {
            if (type) problem(65,where+"duplicate type");
            if (value=="ui") { type=5; return; }
            for (unsigned i=1;i<=3;++i) if (value==typeName(i)) { type=i; return; }
            problem(65,where+"expected console, ui, library or test");
        }
        if (kind==7) {
            auto dot=value.find('.');
            if (dot==value.npos || dot==0 || dot+1==value.size() || value.find("..")!=value.npos ||
                value.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.-")!=value.npos)
                problem(65,where+"expected publisher.package");
            for (auto &p:packages) if (p.value.substr(0,p.value.find(' '))==value)
                problem(65,where+"duplicate package "+value);
            packages.push_back({value,where,{},fieldStart});
            current=&packages.back();
        } else if (kind==8) {
            if (value.find_first_not_of("0123456789.xX*-+<>=^~ ,abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ")!=value.npos)
                problem(65,where+"invalid version range");
            packages.back().value+=" "+value;
            current->param=offset; current->length=value.size();
        } else if (kind==15) {
            value=::packages::publisher(value);
            for (auto &b:bindings) if (b.value==value) problem(65,where+"duplicate publisher binding "+value);
            bindings.push_back({value,where,{},fieldStart});
            current=&bindings.back();
        } else if (kind==16) {
            current->file=::packages::sourceName(value);
            current->param=offset; current->length=value.size();
        } else if (kind==13) {
            natives.push_back({value,where});
        } else {
            Path path=fs::u8path(value);
            if (path.is_absolute() || path.has_root_name() || value.find(':')!=value.npos)
                problem(65,where+"expected a relative path");
            if (kind==11) { packages.back().file=value; return; }
            if (kind==14) { natives.back().file=value; return; }
            auto &list=kind==4 ? sources : kind==10 ? tests : kind==12 ? resources : refs;
            list.push_back({value,where});
        }
    }
    static void walk(const Path &dir,std::vector<Path> &out,unsigned depth=0) {
        if (depth>256) problem(65,"source directory nesting limit: "+textPath(dir));
        std::vector<Path> folders;
        auto begin=out.size();
        for (const auto &item:fs::directory_iterator(dir)) {
            const auto &p=item.path();
            if (p.filename().native()[0]=='.' || linkPath(p)) continue;
            if (depth && p.extension()==".jalproj" && item.is_regular_file()) {
                out.resize(begin);
                return;
            }
            if (item.is_directory()) folders.push_back(p);
            else if (p.extension()==".jal" && item.is_regular_file()) {
                if (out.size()==16384) problem(65,"too many source files");
                out.push_back(p);
            }
        }
        for (const auto &folder:folders) walk(folder,out,depth+1);
    }
    std::vector<Path> collect(const std::vector<Declaration> &items,bool implicit=false) const {
        std::vector<Path> result;
        std::unordered_set<std::string> seen;
        for (const auto &item:items) {
            auto p=file.parent_path();
            std::vector<Path> group;
            for (const auto &part:fs::u8path(item.value)) {
                p/=part;
                if (!legacy && linkPath(p)) problem(65,item.where+"linked source: "+item.value);
            }
            if (fs::is_directory(p) && !legacy) {
                walk(p,group,implicit?1:0);
                std::sort(group.begin(),group.end(),[](const Path &a,const Path &b){return textPath(a)<textPath(b);});
            } else if (p.extension()==".jal" && fs::is_regular_file(p)) group.push_back(p);
            else problem(66,item.where+"missing source file or directory: "+textPath(p));
            for (auto &src:group) {
                if (!seen.insert(pathKey(src)).second) {
                    std::fprintf(stderr,"%sduplicate source included once: %s\n",item.where.c_str(),textPath(src).c_str());
                    continue;
                }
                if (result.size()>=16384) problem(65,item.where+"too many source files");
                result.push_back(src);
            }
        }
        return result;
    }
};
#include "packages.hpp"
#include "dependency-edits.hpp"
#include "dependencies.hpp"
#include "publish/host.hpp"
#include "interop.hpp"
struct Projects {
    interop::Options abi;
    Driver &d;
    explicit Projects(Driver &driver):d(driver){}
    std::deque<Project> nodes;
    std::unordered_map<std::string,unsigned> ids;
    std::vector<unsigned> stack,order;
    struct Job { unsigned project; bool validate; unsigned consumer=project; };
    std::vector<Job> jobs;
    std::unordered_map<std::string,std::string> snapshots;
    std::unordered_map<std::string,std::string> packageSnapshots;
    packages::Package pkg;
    std::string original,candidate,assetTarget,archive;
    std::vector<std::string> packedUnits;
    std::vector<packages::DependencyEdit> edits;
    std::string versionArg,upgrade,switching;
    bool offline=false;
    bool managing() const {
        return action==Action::Resolve || action==Action::Upgrade || (adding && action!=Action::Member);
    }
    Action action=Action::Check;
    bool plain=false,release=false,replace=false,ui=false,forceUI=false,validating=false;
    unsigned adding=0,asType=0,active=0,consumer=0;
    char goal='?';
    Path dest;
    std::string format,signer;
    publishing::MobileData mobileData;
    std::unique_ptr<publishing::Staging> handoff;
    void checkImported(const Project &p) {
        if (!handoff) return;
        // Validate every referenced path before directory traversal, including
        // package files. .jalios extraction creates only regular files.
        auto check=[&](const std::string &s){
            auto path=(p.file.parent_path()/fs::u8path(s)).lexically_normal();
            auto rel=path.lexically_relative(handoff->path);
            if (rel.empty() || *rel.begin()=="..") p.invalid("path escapes .jalios project: "+s);
        };
        for(auto *items:{&p.refs,&p.sources,&p.tests,&p.resources})
            for(auto &item:*items) check(item.value);
        for(auto &item:p.packages) if (!item.file.empty()) check(item.file);
        if (!p.natives.empty() || p.workspace) p.invalid("native files and workspaces are not allowed in .jalios");
    }
    void mobileInputs(const Project &app,const std::vector<unsigned> &deps,const packages::Graph &graph) {
        for(auto &lib:graph.libraries) for(auto &item:lib.pkg.items) if(item.kind=="resource")
            mobileData.resources.push_back({lib.pkg.id+"/"+item.name,item.bytes});
        if (goal!='I' || handoff || (!format.empty() && format!="jalios") ||
            (format.empty() && dest.extension()!=".jalios")) return;
        std::map<Path,std::string> tree;
        auto root=fs::absolute(app.file).lexically_normal();
        auto folder=root.parent_path();
        auto add=[&](const Path &path,const std::string &bytes){
            auto key=fs::absolute(path).lexically_normal();
            while (true) {
                auto rel=key.lexically_relative(folder);
                if (rel.empty()) problem(65,"iOS inputs require one project volume");
                if (*rel.begin()!="..") break;
                if (folder==folder.root_path()) problem(65,"no common project directory");
                folder=folder.parent_path();
            }
            auto pair=tree.emplace(key,bytes);
            if (!pair.second && pair.first->second!=bytes) problem(65,"conflicting mobile inputs");
        };
        for(auto id:deps) {
            auto &node=nodes[id];
            add(node.file,node.raw);
            for(auto &f:node.files) add(f,snapshot(f));
            for(auto &item:node.resources) {
                auto f=node.file.parent_path()/fs::u8path(item.value);
                add(f,contents(f,64u<<20));
            }
        }
        auto lock=packages::lockPath(root);
        auto original=packages::readImage(lock);
        if (packages::renderLock(packages::parseLock(original))!=packages::renderLock(graph.solution))
            problem(65,"lock changed during iOS export");
        add(lock,original.value_or("JALOCK 1\n"));
        for(auto &[id,pin]:graph.solution) {
            bool local=pin.source.substr(0,5)=="file:";
            auto name=local ? fs::u8path(pin.source.substr(5)) : Path("packages")/pin.source/(id+"-"+pin.version+".jalpkg");
            auto path=local?root.parent_path()/name:stateDir()/"packages"/pin.source/id/pin.version/(pin.hash+".jalpkg");
            auto data=contents(path,64u<<20);
            if (packages::hex(packages::digest(data))!=pin.hash) problem(65,"offline package changed: "+id);
            add(root.parent_path()/name,data);
        }
        mobileData.project=textPath(root.lexically_relative(folder));
        for(auto &[key,data]:tree) mobileData.inputs.push_back({textPath(key.lexically_relative(folder)),std::move(data)});
    }
    bool mobile() const { return goal=='A'||goal=='X'||goal=='U'||goal=='I'||goal=='S'; }
    bool packaging() const {return action==Action::Distribute || action==Action::Desktop;}
    char *base=nullptr;
    static unsigned word(const char *s) {
        uint32_t n; std::memcpy(&n,s,4); return n;
    }
    Path arg(unsigned i) const { return i ? fs::u8path(d.argument(i)) : Path(); }
    unsigned intern(const Path &p) {
        auto key=pathKey(p);
        auto it=ids.find(key);
        if (it!=ids.end()) return it->second;
        if (nodes.size()>=4096) problem(65,"too many projects");
        auto id=unsigned(nodes.size());
        ids.emplace(key,id);
        nodes.emplace_back(p.lexically_normal());
        return id;
    }
    bool open(unsigned input,const char *opt) {
        action=Action(opt[0]); forceUI=ui=opt[1]; release=opt[2]; replace=opt[3];
        dest=arg(word(opt+4)); adding=word(opt+8); asType=opt[12]; goal=opt[14];
        if (d.ffi) {
            if (action==Action::Build && (dest.empty() || replace || opt[13]))
                problem(64,"native linking requires -o NEW_FILE, without --replace or --watch");
            abi.validate(goal,dest);
        }
        if (packaging()) {
            if (word(opt+20)) format=d.argument(word(opt+20));
            if (word(opt+28)) signer=d.argument(word(opt+28));
            if (action==Action::Distribute && dest.empty()) problem(64,"ui package requires -o");
            if (!dest.empty() && (fs::exists(dest) || linkPath(dest))) problem(73,"destination exists: "+textPath(dest));
        }
        offline=opt[15] || packages::isOffline();
        if (word(opt+24)) versionArg=d.argument(word(opt+24));
        if (packaging() && !versionArg.empty() && goal!='I') problem(64,"--profile requires ios-arm64");
        if (action==Action::Index) { packages::indexDirectory(arg(input)); return false; }
        if (action==Action::Register) { packages::registerFeed(d.argument(input),d.argument(adding)); adding=0; return false; }
        if (action==Action::Upgrade) {
            upgrade=word(opt+20)?d.argument(word(opt+20)):"*";
            if (word(opt+20)) packages::packageName(upgrade);
        }
        if (action==Action::Bind || action==Action::Unbind) switching=packages::publisher(d.argument(adding));
        auto p=arg(input);
        if (p.empty()) problem(64,"missing input");
        if (p.extension()==".jalios") {
            if (goal!='S' && goal!='I') problem(64,".jalios requires an iOS package target");
            offline=true;
            mobileData.restore(contents(p,68u<<20));
            handoff=std::make_unique<publishing::Staging>(fs::temp_directory_path());
            publishing::writeFiles(handoff->path,mobileData.inputs);
            p=handoff->path/fs::u8path(mobileData.project);
        }
        if (action==Action::Pack) {
            if (!word(opt+20) || !word(opt+24) || !word(opt+28))
                problem(64,"pack requires --id, --version and --kind");
            pkg.id=d.argument(word(opt+20)); pkg.version=d.argument(word(opt+24)); pkg.kind=d.argument(word(opt+28));
            packages::identity(pkg.id,pkg.version);
            if (dest.empty()) dest=fs::u8path(pkg.id+"-"+pkg.version+".jalpkg");
            if (dest.extension()!=".jalpkg") problem(64,"expected .jalpkg output");
            if (fs::exists(dest) || linkPath(dest)) problem(73,"destination exists: "+textPath(dest));
        } else if (action==Action::Assets || action==Action::Inspect || action==Action::Extract) {
            if (word(opt+20)) {
                assetTarget=d.argument(word(opt+20));
                packages::checkTarget(assetTarget);
            }
            if (action==Action::Assets && (assetTarget.empty() || dest.empty()))
                problem(64,"assets requires --target and -o");
            if (action!=Action::Assets) {
                try {
                    std::vector<packages::Loaded> list;
                    list.push_back(packages::load(p,assetTarget));
                    if (action==Action::Inspect) packages::inspect(list.front(),assetTarget);
                    else packages::extract(list,dest,assetTarget,false);
                } catch (const Failure &e) { problem(e.status,textPath(p)+": "+e.message); }
                return false;
            }
        }
        auto ext=p.extension();
        plain=fs::is_directory(p) || (ext!=".jalproj" && ext!=".jalwork" && ext!=".jalws");
        intern(p);
        if (!plain) { d.watching=opt[13]; return true; }
        if (adding || managing() || action==Action::Pack || action==Action::Assets) problem(64,"specify a manifest file");
        if (action==Action::Build && dest.empty()) problem(64,"specify -o for a file or directory");
        d.watching=opt[13];
        auto &root=nodes.front();
        root.type=1;
        if (d.directory(p)) {
            for (const auto &name:d.entries) root.files.push_back(fs::u8path(name));
        } else root.files.push_back(p);
        if (root.files.empty()) problem(66,"No .jal files in project");
        order.push_back(0);
        return false;
    }
    size_t read(unsigned id,char *data,size_t capacity) {
        active=id;
        base=data;
        auto &p=nodes.at(id);
        if (!fs::is_regular_file(p.file)) problem(66,"missing manifest: "+textPath(p.file));
        if (!id && !candidate.empty()) p.raw=candidate;
        else {
            packages::DependencyEdit(p.file).recover();
            recoverManifest(p.file);
            p.raw=contents(p.file);
        }
        if (p.raw.size()>capacity || p.raw.find('\0')!=p.raw.npos) p.invalid("invalid manifest size or NUL");
        for (size_t i=0;i<p.raw.size();++i) if (p.raw[i]=='\n') p.lines.push_back(i+1);
        std::memcpy(data,p.raw.data(),p.raw.size());
        return p.raw.size();
    }
    const std::string &snapshot(const Path &p) {
        auto key=pathKey(p);
        auto pair=snapshots.try_emplace(key);
        if (pair.second) {
            auto &s=pair.first->second;
            s=contents(p,maxSource);
            if (s.find('\x1e')!=s.npos) problem(65,"invalid project file boundaries in "+textPath(p));
        }
        return pair.first->second;
    }
    void propose(Project &p) {
        if (p.workspace!=(action==Action::Member)) p.invalid("unexpected manifest type for this command");
        if (linkPath(p.file)) p.invalid("cannot edit a linked manifest");
        original=p.raw;
        std::string eol=original.find("\r\n")!=original.npos ? "\r\n" : "\n";
        std::string newLine;
        auto rewrite=[&](const Declaration &decl,const std::string &value) {
            candidate=original;
            if (value.empty()) {
                auto start=decl.start,end=decl.end;
                while (start && (original[start-1]==' ' || original[start-1]=='\t')) --start;
                if (start && original[start-1]!='\n') start=decl.start;
                else if (original.compare(end,eol.size(),eol)==0) end+=eol.size();
                candidate.erase(start,end-start);
            } else candidate.replace(decl.param,decl.length,value);
            p=Project(p.file);
        };
        if (action==Action::Remove || action==Action::Upgrade) {
            auto id=d.argument(adding);
            packages::packageName(id);
            for (auto &item:p.packages) {
                if (item.value.substr(0,item.value.find(' '))!=id) continue;
                if (action==Action::Upgrade) {
                    (void)packages::Range(versionArg);
                    if (!item.file.empty()) p.invalid("change the local file reference explicitly");
                }
                rewrite(item,versionArg);
                return;
            }
            p.invalid("no direct package "+id);
        }
        if (action==Action::Bind || action==Action::Unbind) {
            if (action==Action::Bind) packages::sourceName(versionArg);
            for (auto &item:p.bindings) if (item.value==switching) {
                rewrite(item,versionArg);
                return;
            }
            if (action==Action::Unbind) p.invalid("no binding for "+switching);
            newLine="    bind \""+switching+".*\" = \""+versionArg+"\";"+eol;
        } else if (action==Action::Package && !versionArg.empty()) {
            auto id=d.argument(adding);
            packages::packageName(id);
            (void)packages::Range(versionArg);
            newLine="    package \""+id+"\" = \""+versionArg+"\";"+eol;
        } else {
            auto lib=arg(adding);
            if (!lib.is_absolute() && !fs::exists(lib)) lib=p.file.parent_path()/lib;
            if (action!=Action::Package && (lib.extension()!=".jalproj" || !fs::is_regular_file(lib)))
                problem(66,"missing referenced project: "+textPath(lib));
            if (action==Action::Package && linkPath(lib)) p.invalid("linked package");
            auto relative=textPath(fs::relative(lib,fs::absolute(p.file).parent_path()));
            if (relative.empty() || relative.find_first_of("\"\r\n\\")!=relative.npos)
                p.invalid("unrepresentable project path");
            newLine=std::string("    ")+(p.workspace?"project":"reference")+" \""+relative+"\";"+eol;
            if (action==Action::Package) {
                packages::Loaded local;
                try { local=packages::load(lib); }
                catch (const Failure &e) { problem(e.status,textPath(p.file)+" -> "+relative+": "+e.message); }
                packageSnapshots.emplace(pathKey(lib),local.pkg.checksum);
                newLine="    package \""+local.pkg.id+"\" = \""+local.pkg.version+"\" from \""+relative+"\";"+eol;
            }
        }
        if (p.legacy) {
            unsigned type=asType ? asType : !p.entry.main.empty()?1 : p.entry.exports?2:0;
            if (!type) p.invalid("ambiguous legacy type, specify --type library or --type console");
            auto name=textPath(p.file.stem());
            if (!identifier(name)) name="Project";
            if (original.compare(0,3,"\xef\xbb\xbf")==0) candidate="\xef\xbb\xbf";
            candidate+="project "+name+" {"+eol+"    type = "+typeName(type)+";"+eol;
            for (const auto &s:p.sources) candidate+="    source \""+s.value+"\";"+eol;
            candidate+=newLine+"}"+eol;
        } else {
            if (asType && p.type!=asType) p.invalid("--type does not match declared type");
            auto at=p.closing;
            while (at && (original[at-1]==' ' || original[at-1]=='\t')) --at;
            candidate=original.substr(0,at);
            if (at && original[at-1]!='\n') candidate+=eol;
            candidate+=newLine+original.substr(at);
        }
        p=Project(p.file);
    }
    bool finish(unsigned id) {
        auto &p=nodes.at(id);
        checkImported(p);
        if (p.workspace==(p.file.extension()==".jalproj")) p.invalid("wrong manifest header or extension");
        if (!p.workspace) {
            if (!p.type && !p.legacy) p.invalid("missing type");
            bool implicit=p.sources.empty() && !p.legacy;
            if (p.type!=2 && (!p.natives.empty() || (p.type!=5 && !p.resources.empty())))
                p.invalid("native and resource declarations require a library");
            bool binary=implicit && !p.natives.empty();
            if (implicit && (!binary || fs::exists(p.file.parent_path()/"src"))) p.sources.push_back({"src",p.at(0)});
            p.files=p.collect(p.sources,implicit);
            if (p.files.empty() && !binary) problem(66,p.at(0)+"No .jal files in project");
            for (const auto &s:p.files) p.entry.scan(s,snapshot(s));
            if (p.legacy) p.type=p.entry.exports && p.entry.main.empty()?2:1;
            if (p.type==2 && !p.entry.main.empty()) problem(65,p.entry.main+": main in a library");
            if (p.type!=2 && p.entry.main.empty() && !p.legacy) p.invalid("expected main = ...");
            if (!p.tests.empty()) p.testFiles=p.collect(p.tests);
        }
        if (adding && !id && candidate.empty()) { propose(p); return true; }
        std::unordered_set<unsigned> seen;
        for (const auto &ref:p.refs) {
            auto dep=p.file.parent_path()/fs::u8path(ref.value);
            if (dep.extension()!=".jalproj" || !fs::is_regular_file(dep))
                problem(66,ref.where+"missing referenced project: "+textPath(dep));
            unsigned child=intern(dep);
            if (!seen.insert(child).second) problem(65,ref.where+"duplicate project: "+ref.value);
            p.edges.push_back(child);
        }
        return false;
    }
    void enter(unsigned id) {
        auto start=std::find(stack.begin(),stack.end(),id);
        if (start!=stack.end()) {
            std::string chain;
            for (auto i=start;i!=stack.end();++i) chain+=textPath(nodes[*i].file)+" -> ";
            auto &parent=nodes[stack.back()];
            auto edge=std::find(parent.edges.begin(),parent.edges.end(),id)-parent.edges.begin();
            problem(65,parent.refs[edge].where+"reference cycle: "+chain+textPath(nodes[id].file));
        }
        stack.push_back(id);
    }
    void leave(unsigned id) {
        if (stack.empty() || stack.back()!=id) problem(70,"invalid project ordering");
        stack.pop_back();
        order.push_back(id);
    }
    // A project consumes only its own transitive closure. Preserve root
    // source order, even when an old manifest already lists shared files.
    std::vector<unsigned> closure(unsigned root) const {
        std::vector<unsigned> result,work{root};
        std::vector<bool> seen(nodes.size());
        while (!work.empty()) {
            auto id=work.back(); work.pop_back();
            if (seen[id]) continue;
            seen[id]=true; result.push_back(id);
            auto &refs=nodes[id].edges;
            work.insert(work.end(),refs.rbegin(),refs.rend());
        }
        return result;
    }
    void plan() {
        if (nodes.empty()) return;
        auto &root=nodes.front();
        if (action==Action::Pack) {
            if (root.type!=2 || root.workspace) root.invalid("pack requires a library");
            if (!root.refs.empty()) root.invalid("pack referenced libraries first and use local packages");
            if (pkg.kind!="native" && pkg.kind!="source" && pkg.kind!="portable")
                problem(64,"expected --kind source, portable or native");
            if (pkg.kind=="native" && !root.files.empty()) root.invalid("native packages cannot discard Jalium sources");
        }
        if (action==Action::Assets && root.workspace) root.invalid("select one project for assets");
        for (auto it=d.sessions.begin();it!=d.sessions.end();) {
            if (!ids.count(it->first)) it=d.sessions.erase(it);
            else ++it;
        }
        if (mobile() && root.type!=5) root.invalid("mobile packaging requires a type = ui project");
        if (packaging() && (root.workspace || root.type==2 || root.type==3))
            problem(64,"ui package requires one application");
        if (root.type==5 && action==Action::Run) problem(64,"use jal ui desktop to launch a window");
        if (action==Action::Run && (root.workspace || root.type==2))
            problem(64,"jal run needs one executable project");
        if (d.ffi && (root.workspace || root.type==5)) problem(64,"native linking requires a console or library project");
        if (action==Action::Build && !root.workspace && root.type==2 && !dest.empty() && !d.ffi)
            problem(64,"a source library is checked and linked into consuming applications");
        std::unordered_set<std::string> outputs;
        std::vector<bool> needsPackages(nodes.size());
        for (auto id:order) {
            auto &p=nodes[id];
            if (p.workspace) continue;
            for (size_t i=0;i<p.edges.size();++i)
                if (nodes[p.edges[i]].type!=2)
                    problem(65,p.refs[i].where+"reference requires a library: "+p.refs[i].value);
            needsPackages[id]=!p.packages.empty() ||
                std::any_of(p.edges.begin(),p.edges.end(),[&](auto n){return needsPackages[n];});
            if (action==Action::Graph) {
                std::printf("%s %s\n",typeName(p.type),textPath(p.file).c_str());
                for (auto child:p.edges) std::printf("  -> %s\n",textPath(nodes[child].file).c_str());
                for (auto &dep:p.packages) std::printf("  -> %s %s\n",dep.value.c_str(),dep.file.c_str());
                continue;
            }
            bool direct=!id || (root.workspace &&
                std::find(root.edges.begin(),root.edges.end(),id)!=root.edges.end());
            if (!direct && (d.ffi || packaging() || action==Action::Run || action==Action::Assets || action==Action::Restore ||
                            action==Action::Member || managing())) continue;
            // A referenced project's standalone lock must not constrain
            // either application. Check package-bearing libraries as part
            // of the consuming root, with that root's exact dependencies.
            if (!direct && needsPackages[id] && (action==Action::Check || action==Action::Build)) continue;
            if (action==Action::Pack && pkg.kind=="portable") jobs.push_back({id,true});
            if (action==Action::Sources && !direct) continue;
            if (action==Action::Test && !plain &&
                ((!root.workspace && id) || (p.type!=3 && p.tests.empty()))) continue;
            if (action==Action::Test && !direct && needsPackages[id]) {
                // A shared library's test sources stay local to it, but
                // each workspace application supplies its own package graph.
                for (auto consumer:root.edges) {
                    auto tree=closure(consumer);
                    if (std::find(tree.begin(),tree.end(),id)!=tree.end())
                        jobs.push_back({id,false,consumer});
                }
                continue;
            }
            if (action==Action::Build && p.type!=2 &&
                !outputs.insert(pathKey(output(p))).second)
                problem(73,"duplicate output: "+textPath(output(p)));
            // A suite supplies its own main. Check the production entry too
            // so a broken application cannot report a passing test suite.
            if (action==Action::Test && !p.testFiles.empty() && !p.entry.main.empty())
                jobs.push_back({id,true});
            jobs.push_back({id,false});
        }
        if (action==Action::Test && jobs.empty()) problem(66,"no tests declared, use a test project or test \"...\";");
    }
    Path output(const Project &p) const {
        if (!dest.empty() && !nodes.front().workspace) return dest;
        auto target=packages::targetName(goal);
        Path dir=dest.empty() ? p.file.parent_path()/"bin"/target/(release?"release":"debug") : dest;
        auto name=p.name.empty()?textPath(p.file.stem()):p.name;
        return dir/fs::u8path(name+((goal=='w'||goal=='v')?".exe":goal=='b'?".wasm":""));
    }

    Path product,receipt;
    std::string inputs,previous,identities[2];
    bool managed=false,library=false;
    std::string toolIdentity() {
        auto &tools=identities[ui];
        if (tools.empty()) {
            auto pkg=d.stdlib/(ui?"Std.UI.jalpkg":"Std.jalpkg");
            tools=stamp(contents(d.self,maxImage))+":"+stamp(contents(d.bin/compilerName,maxImage));
            if (fs::exists(pkg)) tools+=":"+stamp(contents(pkg,262144));
        }
        return tools;
    }
    static std::string outputID(const Path &file) {
        if (!fs::exists(file) && !linkPath(file)) return {};
        writableFile(file);
        if (fs::file_size(file)>maxImage) problem(73,"unrecognized output: "+textPath(file));
        return stamp(contents(file,maxImage))+":"+std::to_string(int64_t(fs::last_write_time(file).time_since_epoch().count()));
    }
    bool cached(const Project &p,const std::vector<unsigned> &deps,const std::string &units) {
        std::string key=toolIdentity()+":"+goal+char('0'+release)+char('0'+ui);
        for (auto id:deps) key+=":"+stamp(nodes[id].raw);
        inputs=stamp(key)+":"+stamp(units)+":"+stamp(d.source);
        auto slot=stamp(pathKey(p.file)+"\n"+(library?"library":pathKey(product)));
        receipt=stateDir()/"builds"/slot;
        makeDirs(receipt.parent_path());
        std::string record;
        if (fs::is_regular_file(receipt) && !linkPath(receipt)) record=contents(receipt,1024);
        previous=library ? "checked" : outputID(product);
        if (previous.empty()) return false;
        if (!library && !replace && record.substr(0,record.find('\n'))!=previous)
            problem(73,"unmanaged or modified output: "+textPath(product));
        if (record!=previous+"\n"+inputs) return false;
#ifndef _WIN32
        if (!library && goal!='b' && access(product.c_str(),X_OK)) return false;
#endif
        if (d.watching && !library && !d.sessions[d.sessionKey]) return false;
        if (!d.watching) std::fprintf(stderr,"unchanged %s\n",textPath(p.file).c_str());
        return true;
    }
    void pack(const Project &p) {
        for (auto &dep:p.packages) pkg.deps.push_back(packages::dependency(dep));
        std::vector<std::pair<std::string,std::string_view>> files;
        for (auto &file:p.files) {
            auto name=packages::relativeName(p,file);
            if (pkg.kind=="source") pkg.items.push_back({"source","",name,snapshot(file)});
            else files.emplace_back(name,snapshot(file));
        }
        if (pkg.kind=="portable") {
            auto ir=packages::ir::compile(files);
            packedUnits=packages::ir::lower(ir).units;
            pkg.items.push_back({"ir","","library.jir",std::move(ir)});
        }
        packages::includeFiles(pkg,p);
        archive=packages::encode(pkg);
        // The resulting archive must be readable under the same limits.
        packages::decode(archive);
    }
    unsigned prepare(unsigned job,char *tag) {
        if (job>=jobs.size()) return 0;
        active=jobs[job].project;
        validating=jobs[job].validate;
        auto &p=nodes[active];
        d.source.clear(); d.files.clear(); d.image.clear();
        d.sessionKey=pathKey(p.file);
        auto deps=closure(active);
        *tag=0;
        std::string target=assetTarget;
        if (goal && goal!='?') target=packages::targetName(goal);
        if (target=="macos-system" || target=="macos-arm64-4k-test") target="macos-arm64";
        bool writeLock=managing() && (active==0 || nodes.front().workspace);
        consumer=jobs[job].consumer;
        auto &app=nodes[consumer];
        packages::Graph graph(app,target,packageSnapshots,writeLock,offline,action==Action::Resolve,upgrade,switching);
        graph.imported=bool(handoff);
        std::unordered_map<unsigned,unsigned> parent;
        std::vector<unsigned> appDeps;
        if (consumer!=active) appDeps=closure(consumer);
        const auto &resolutionOrder=consumer==active?deps:appDeps;
        for (auto id:resolutionOrder) {
            auto &node=nodes[id];
            for (auto child:node.edges) parent.emplace(child,id);
            if (node.packages.empty() && node.natives.empty() && node.resources.empty()) continue;
            std::string chain=textPath(app.file);
            std::vector<unsigned> route;
            for (unsigned n=id;n!=consumer;n=parent.at(n)) route.push_back(n);
            for (auto it=route.rbegin();it!=route.rend();++it) chain+=" -> "+textPath(nodes[*it].file);
            if (action!=Action::Sources) graph.add(node,chain);
            if (action!=Action::Pack && (!node.natives.empty() || !node.resources.empty())) {
                packages::Loaded local;
                local.pkg.id="local."+node.name;
                local.pkg.version="0.0.0";
                local.pkg.kind="native";
                packages::includeFiles(local.pkg,node);
                if (!node.natives.empty()) packages::validate(local.pkg);
                try { local.select(target); }
                catch (const Failure &e) { problem(e.status,chain+": "+e.message); }
                graph.libraries.push_back(std::move(local));
            }
        }
        if (!plain && action!=Action::Sources) {
            packages::DependencyEdit edit(app.file);
            edit.before=(!consumer && !candidate.empty())?original:app.raw;
            edit.after=app.raw;
            graph.resolve(edit);
            if (writeLock) edits.push_back(std::move(edit));
        }
        if (mobile() && !validating) mobileInputs(p,deps,graph);
        if (action==Action::Assets) { packages::extract(graph.libraries,dest,target,true); return 1; }
        if (action==Action::Restore) return 1;
        if (action==Action::Pack && !validating) {
            try { pack(p); }
            catch (const Failure &e) { problem(e.status,textPath(p.file)+" -> "+pkg.label()+": "+e.message); }
        }
        std::unordered_set<std::string> used;
        std::string units;
        auto unit=[&](const std::string &name,const std::string &key,const std::string &bytes) {
            units+=key;
            units.push_back('\0');
            if (d.files.size()>=16384) problem(65,"too many source files");
            if (d.source.size()+bytes.size()+!d.files.empty()>maxSource) problem(65,"source size limit exceeded");
            if (!d.files.empty()) d.source.push_back(30);
            d.source+=bytes;
            d.files.push_back(name);
        };
        auto append=[&](const Path &f) {
            auto key=pathKey(f);
            if (used.insert(key).second) unit(textPath(f),key,snapshot(f));
        };
        bool suite=action==Action::Test && !validating && !p.testFiles.empty();
        for (auto id:deps) {
            if (!packedUnits.empty()) {
                for (size_t i=0;i<packedUnits.size();i++)
                    unit(textPath(p.files[i]),pathKey(p.files[i]),packedUnits[i]);
                continue;
            }
            for (const auto &f:nodes[id].files) {
                if (suite && id==active && !p.entry.main.empty()) {
                    Entries entries;
                    entries.scan(f,snapshot(f));
                    if (!entries.main.empty()) continue;
                }
                append(f);
            }
        }
        if (suite) for (const auto &f:p.testFiles) append(f);
        d.diskFiles=d.files.size();
        auto local=uint32_t(d.diskFiles);
        std::memcpy(tag+16,&local,4);
        if (action!=Action::Sources) for (auto &l:graph.libraries) {
            auto key=l.pkg.label()+"#"+packages::hex(l.pkg.checksum);
            if (auto it=graph.solution.find(l.pkg.id);it!=graph.solution.end()) key+="#"+it->second.source;
            units+=key;
            units.push_back('\0');
            auto add=[&](const std::string &name,const std::string &data) {
                unit(l.chain+"/"+name,key+"/"+name,data);
            };
            for (auto &a:l.pkg.items) {
                if (a.kind=="source") add(a.name,a.bytes);
                if (packaging() && a.kind=="native")
                    problem(69,l.chain+" -> "+l.pkg.label()+": native linking is unavailable for UI packages");
            }
            for (size_t i=0;i<l.code.units.size();i++) add("library.jir#"+std::to_string(i+1),l.code.units[i]);
        }
        if (d.files.empty() && p.natives.empty()) p.invalid("no selected sources");
        if (action==Action::Sources) {
            if (nodes.front().workspace) std::printf("[%s]\n",textPath(p.file).c_str());
            for (const auto &f:d.files) std::printf("%s\n",f.c_str());
            return 1;
        }
        library=p.type==2 && action!=Action::Test && !d.ffi;
        if (d.files.empty()) return 1;
        ui=forceUI || nodes[consumer].type==5;
        managed=action==Action::Build && (dest.empty() || nodes.front().workspace || d.watching);
        if (action==Action::Build) {
            if (!library) product=output(p);
            if (managed && cached(p,deps,units)) return 1;
        }
        tag[20]=ui;
        *tag=library ? 'L' : managing() || adding || validating ? '?' : mobile() ? 'b' : goal;
        return unsigned(d.files.size());
    }
    void complete() {
        if (validating) return;
        auto &p=nodes[active];
        if (packaging()) {
            publishing::deliver(d,p,packages::targetName(goal),dest,format,signer,action==Action::Desktop,mobileData,versionArg);
            return;
        }
        if (action==Action::Test) {
            int result=d.runTest();
            auto scope=textPath(p.file);
            if (consumer!=active) scope+=" ["+textPath(nodes[consumer].file)+"]";
            if (result) problem(result,"failed "+scope+" (exit "+std::to_string(result)+")");
            std::fprintf(stderr,"passed %s\n",scope.c_str());
        }
        if (action!=Action::Build) return;
        if (d.ffi) { abi.link(d,goal,product,release,0); return; }
        if (library) {
            if (managed) storeState(receipt,"checked\n"+inputs);
            std::fprintf(stderr,"checked library %s\n",textPath(p.file).c_str());
            return;
        }
        if (managed) {
            if (dest.empty()) {
                auto part=product.parent_path();
                for (int i=0;i<3;i++,part=part.parent_path())
                    if (linkPath(part)) problem(73,"linked build directory: "+textPath(part));
            }
            makeDirs(product.parent_path());
            EditGuard guard(product);
            if (outputID(product)!=previous) problem(73,"output changed during build: "+textPath(product));
            d.save(product,goal=='b',!previous.empty());
            storeState(receipt,outputID(product)+"\n"+inputs);
            std::fprintf(stderr,"built %s -> %s\n",textPath(p.file).c_str(),textPath(product).c_str());
        } else d.save(product,goal=='b',replace);
    }
    void commit() {
        if (!adding && !managing() && action!=Action::Pack) return;
        for (auto &kv:packageSnapshots)
            if (packages::load(fs::u8path(kv.first)).pkg.checksum!=kv.second)
                problem(73,"package changed during validation: "+kv.first);
        if (action==Action::Pack) {
            if (archive.empty()) problem(70,"empty package output");
            makeDirs(dest.parent_path());
            writeExclusive(dest,archive);
            std::printf("packed %s %s -> %s\n",pkg.label().c_str(),pkg.kind.c_str(),textPath(dest).c_str());
            return;
        }
        if (adding && candidate.empty()) problem(70,"no proposed manifest");
        auto &file=nodes.front().file;
        for (size_t i=1;i<nodes.size();++i)
            if (contents(nodes[i].file)!=nodes[i].raw)
                problem(73,"dependency changed during validation: "+textPath(nodes[i].file));
        for (auto &kv:snapshots)
            if (contents(fs::u8path(kv.first),maxSource)!=kv.second)
                problem(73,"source changed during validation: "+kv.first);
        if (action==Action::Member || (action==Action::Reference && edits.size()==1 && edits[0].oldLock==edits[0].newLock)) {
            replaceManifest(file,original,candidate);
            std::printf("updated %s\n",textPath(file).c_str());
            return;
        }
        for (const auto &edit:edits) {
            edit.commit();
            for (auto &notice:edit.notices) std::printf("%s\n",notice.c_str());
            std::printf("resolved %s%s\n",textPath(edit.manifest).c_str(),edit.newLock?" (locked)":"");
        }
    }
    uint32_t service(uint32_t op,uint32_t index,char *data,size_t length) {
        switch (op) {
        case 10: {
            std::string starter;
            if (data[0]==5) {
                auto pack=publishing::publishingPack(d,"","");
                starter=publishing::Assets(pack).read("starter.jal");
            }
            createProject(data[0],arg(index),arg(word(data+4)),starter);
            return 0;
        }
        case 11: return open(index,data);
        case 12: return uint32_t(nodes.size());
        case 13: return uint32_t(read(index,data,length));
        case 14: nodes.at(active).declare(index,{data,length},size_t(data-base)); return 0;
        case 15: problem(65,nodes.at(active).at(index)+std::string(data,length));
        case 16: return finish(index);
        case 17: {
            auto &edges=nodes.at(index>>16).edges;
            auto i=index&65535;
            return i<edges.size()?edges[i]+1:0;
        }
        case 18: enter(index); return 0;
        case 19: leave(index); return 0;
        case 20: plan(); return 0;
        case 21: return prepare(index,data);
        case 22: complete(); return 0;
        case 23: commit(); return 0;
        default: problem(70,"bad project operation");
        }
    }
};
Projects *projects;
