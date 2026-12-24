// Each executable (or independently opened library) owns one solution.
// A workspace only schedules roots. A feed is never selected by package
// metadata, and a frozen restore never consults a version index.
namespace packages {
struct Pin {
    std::string version,hash,source;
};
using Lock=std::map<std::string,Pin>;
Lock parseLock(const FileImage &bytes) {
    Lock result;
    if (!bytes) return result;
    if (bytes->compare(0,9,"JALOCK 1\n")) problem(69,"unrecognized dependency lock, preserve it before resolving");
    for (auto &line:rows(*bytes,"JALOCK 1")) {
        std::string_view row(line);
        auto id=field(row),version=field(row),hash=field(row);
        identity(id,version);
        std::string source(row);
        if (source.substr(0,5)!="file:") sourceName(source);
        else {
            auto path=fs::u8path(source.substr(5));
            if (path.is_absolute() || path.has_root_name() || path.extension()!=".jalpkg")
                invalid("invalid relative lock source");
        }
        if (!validHash(hash) || !result.emplace(id,Pin{version,hash,source}).second)
            invalid("invalid or duplicate lock entry for "+id);
    }
    return result;
}
FileImage renderLock(const Lock &pins) {
    if (pins.empty()) return {};
    std::string out="JALOCK 1\n";
    for (auto &[id,p]:pins) out+=id+" "+p.version+" "+p.hash+" "+p.source+"\n";
    if (out.size()>manifestLimit) invalid("dependency lock too large");
    parseLock(out);
    return out;
}
struct Requirement {
    std::string id,version,source,parent;
    Path file;
    Range range;
    std::string describe() const { return parent+" -> "+id+" "+version+" ["+source+"]"; }
};
struct Selection {
    Pin pin;
    Loaded loaded;
    size_t size;
};
struct Graph {
    const Project &root;
    std::string target;
    std::unordered_map<std::string,std::string> &snapshots;
    bool manage,offline,explicitResolve,imported=false;
    std::string upgrade,switching;
    std::map<std::string,std::string> bindings;
    std::vector<Loaded> libraries;
    Lock previous,solution;
    Policies policies;
    std::map<std::string,Selection> selected;
    std::map<std::string,std::vector<Requirement>> requirements;
    std::map<std::string,Index> indices;
    std::string conflict;
    size_t bytes=0,attempts=0,edges=0;
    Graph(const Project &app,std::string t,std::unordered_map<std::string,std::string> &seen,
          bool writable,bool localOnly,bool resolving,std::string updating,std::string changing)
        :root(app),target(std::move(t)),snapshots(seen),manage(writable),offline(localOnly),explicitResolve(resolving),
         upgrade(std::move(updating)),switching(std::move(changing)) {
        for (auto &b:root.bindings) bindings.emplace(b.value,b.file);
    }
    void constrain(const Dependency &dep,const Path &file,const std::string &parent) {
        if (++edges>16384 || parent.size()>32768) invalid("dependency graph limit");
        auto prefix=dep.id.substr(0,dep.id.find('.'));
        auto b=bindings.find(prefix);
        std::string source=b==bindings.end()?"official":b->second;
        if (!file.empty()) {
            if (b!=bindings.end()) invalid(parent+" -> "+dep.id+": local file conflicts with publisher binding "+source);
            auto base=fs::absolute(root.file).lexically_normal().parent_path();
            auto rel=fs::absolute(file).lexically_normal().lexically_relative(base);
            if (rel.empty()) invalid("package must be on the project volume");
            source="file:"+textPath(rel);
        }
        requirements[dep.id].push_back({dep.id,dep.version,source,parent,file,Range(dep.version)});
    }
    void add(const Project &project,const std::string &chain) {
        for (auto &p:project.packages) {
            Path file;
            if (!p.file.empty()) file=project.file.parent_path()/fs::u8path(p.file);
            constrain(dependency(p),file,chain);
        }
    }
    std::string paths(const std::string &id) const {
        std::string out;
        for (auto &r:requirements.at(id)) out+="\n  "+r.describe();
        return out;
    }
    static bool matches(const std::vector<Requirement> &needs,const Version &v) {
        return std::all_of(needs.begin(),needs.end(),[&](const auto &r){return r.range.contains(v);});
    }
    Index &versions(const Requirement &need) {
        auto it=indices.find(need.id);
        if (it==indices.end()) {
            bool registry=fs::exists(registryMarker(need.source));
            auto data=fetch(need.source,registry?"v1/index/"+need.id:need.id+".jalindex",manifestLimit,offline);
            it=indices.emplace(need.id,parseIndex(need.id,data,registry)).first;
        }
        return it->second;
    }
    Selection acquire(const Requirement &r,Pin pin) {
        std::string data;
        Path cache;
        bool fetched=false;
        if (!r.file.empty()) {
            if (linkPath(r.file) || !fs::is_regular_file(r.file))
                problem(66,"missing or linked package: "+textPath(r.file));
            data=contents(r.file,maxPackage);
        } else {
            if (!validHash(pin.hash)) invalid("missing package digest");
            policies.check(pin.source,r.id,pin.version,offline);
            cache=imported ? root.file.parent_path()/"packages"/pin.source/(r.id+"-"+pin.version+".jalpkg") :
                  stateDir()/"packages"/pin.source/r.id/pin.version/(pin.hash+".jalpkg");
            if (imported && !fs::is_regular_file(cache)) invalid("missing offline package "+r.id);
            if (linkPath(cache)) invalid("linked package cache entry");
            if (fs::exists(cache)) {
                data=contents(cache,maxPackage);
                if (hex(digest(data))!=pin.hash) {
                    if (offline) invalid("cached SHA-256 mismatch (offline)");
                    data.clear();
                }
            }
            if (data.empty()) {
                auto old=previous.find(r.id);
                bool locked=old!=previous.end() && old->second.source==pin.source &&
                    old->second.version==pin.version && old->second.hash==pin.hash;
                data=fetch(pin.source,r.id+"-"+pin.version+".jalpkg",maxPackage,offline,locked?pin.hash:"");
                fetched=true;
            }
        }
        if (bytes+data.size()>maxPackage*2) invalid("package graph size limit exceeded");
        Loaded l;
        l.pkg=decode(data);
        if (l.pkg.id!=r.id || l.pkg.version!=pin.version)
            invalid("package identity mismatch, found "+l.pkg.label());
        auto hash=hex(digest(data));
        if (!pin.hash.empty() && pin.hash!=hash) invalid("locked or indexed SHA-256 mismatch");
        pin.hash=hash;
        for (auto &a:l.pkg.items) if (a.kind=="ir") l.code=ir::lower(a.bytes);
        l.select(target);
        if (fetched) storeState(cache,data);
        if (!r.file.empty()) {
            auto pair=snapshots.emplace(pathKey(r.file),l.pkg.checksum);
            if (pair.first->second!=l.pkg.checksum) problem(73,"package changed during validation");
        }
        l.chain=r.parent+" -> "+l.pkg.label();
        return {std::move(pin),std::move(l),data.size()};
    }
    // Only version incompatibility is a reason to try an older candidate.
    // A missing archive, failed transport, or mismatched digest is fatal.
    bool attempt(const Requirement &r,Pin pin) {
        if (++attempts>32768) invalid("dependency solver search limit");
        Selection item;
        try { item=acquire(r,pin); }
        catch (const Failure &e) {
            problem(e.status,r.parent+" -> "+r.id+"@"+pin.version+": "+e.message+" ["+pin.source+"]");
        }
        bytes+=item.size;
        auto it=selected.emplace(r.id,std::move(item)).first;
        auto &l=it->second.loaded;
        for (auto &child:l.pkg.deps) {
            Path p;
            if (!child.file.empty() && !r.file.empty()) p=r.file.parent_path()/fs::u8path(child.file);
            constrain(child,p,l.chain);
        }
        if (solve()) return true;
        for (auto &child:l.pkg.deps) {
            auto &reqs=requirements.at(child.id);
            reqs.pop_back(); --edges;
            if (reqs.empty()) requirements.erase(child.id);
        }
        bytes-=it->second.size;
        selected.erase(it);
        return false;
    }
    bool solve() {
        if (requirements.size()>512) invalid("too many packages in one application");
        const Requirement *next=nullptr;
        std::map<std::string,const Requirement*> origins;
        for (auto &[id,needs]:requirements) {
            auto found=selected.find(id);
            const auto &first=needs.front();
            auto prefix=id.substr(0,id.find('.'));
            auto prior=origins.emplace(prefix,&first).first->second;
            if (prior->file.empty()!=first.file.empty()) {
                conflict="conflicting package sources for publisher "+prefix+paths(prior->id)+paths(id);
                return false;
            }
            for (const auto &need:needs) if (need.source!=first.source) {
                conflict="conflicting package sources for "+id+paths(id);
                return false;
            }
            if (found!=selected.end()) {
                if (!matches(needs,exact(found->second.pin.version))) {
                    conflict="version conflict for "+id+paths(id);
                    return false;
                }
            } else if (!next || id==upgrade || (next->id!=upgrade && needs.size()>requirements.at(next->id).size()))
                next=&first;
        }
        if (!next) return true;
        origins.clear();
        // Copy before descending, since new constraints can grow a vector.
        auto r=*next;
        auto &needs=requirements.at(r.id);
        auto prior=previous.find(r.id);
        const Pin *old=prior==previous.end()?nullptr:&prior->second;
        if (old && old->source!=r.source) {
            bool explicitFile=explicitResolve && !r.file.empty() && old->source.substr(0,5)=="file:";
            auto prefix=r.id.substr(0,r.id.find('.'));
            if (!explicitFile && switching!=prefix) {
                auto detail=paths(r.id);
                if (r.file.empty()) for (const auto &[name,pin]:previous) {
                    if (name!=r.id && name.substr(0,name.find('.'))==prefix && pin.source!=r.source)
                        detail+="\n  "+name+"@"+pin.version+" ["+pin.source+" -> "+r.source+"]";
                }
                problem(69,"source changed for "+r.id+" from "+old->source+" to "+r.source+
                    ", use jal source bind or unbind"+detail);
            }
            old=nullptr;
        }
        bool compatible=old && matches(needs,exact(old->version));
        if (!manage) {
            if (!old) problem(69,"missing lock record for "+r.id+", use jal resolve "+textPath(root.file)+paths(r.id));
            if (!compatible) problem(69,"locked "+r.id+"@"+old->version+
                " does not satisfy requirements, use jal resolve "+textPath(root.file)+paths(r.id));
            return attempt(r,*old);
        }
        bool prefer=compatible && upgrade!="*" && upgrade!=r.id;
        if (prefer && attempt(r,*old)) return true;
        if (!r.file.empty()) {
            if (prefer) return false;
            if (matches(needs,exact(r.version))) return attempt(r,{r.version,compatible?old->hash:"",r.source});
            conflict="version conflict for "+r.id+paths(r.id);
            return false;
        }
        Index *index;
        try { index=&versions(r); }
        catch (const Failure &e) { problem(e.status,e.message+paths(r.id)); }
        bool tried=prefer;
        std::string yanked;
        for (const auto &[v,release]:*index) {
            if (!matches(needs,v)) continue;
            if (!release.listed) {
                if (yanked.empty()) yanked=" ("+release.version+" is yanked, existing locks only)";
                continue;
            }
            if (old && old->version==release.version) {
                if (old->hash!=release.hash) invalid("index changed locked SHA-256 for "+r.id+paths(r.id));
                if (prefer) continue;
            }
            tried=true;
            if (attempt(r,{release.version,release.hash,r.source})) return true;
        }
        if (!tried) conflict="no compatible listed version for "+r.id+yanked+paths(r.id);
        return false;
    }
    void visit(const std::string &id,std::vector<std::string> &stack) {
        if (solution.count(id)) return;
        if (std::find(stack.begin(),stack.end(),id)!=stack.end()) {
            std::string chain=textPath(root.file);
            for (auto &part:stack) chain+=" -> "+part;
            invalid("package cycle: "+chain+" -> "+id);
        }
        auto &entry=selected.at(id);
        stack.push_back(id);
        for (auto &child:entry.loaded.pkg.deps) visit(child.id,stack);
        stack.pop_back();
        solution.emplace(id,entry.pin);
        libraries.push_back(std::move(entry.loaded));
    }
    void resolve(DependencyEdit &edit) {
        edit.oldLock=readImage(edit.lock);
        if (requirements.empty() && (!edit.oldLock || edit.oldLock->compare(0,9,"JALOCK 1\n"))) {
            if (!upgrade.empty() && upgrade!="*") invalid("unknown dependency: "+upgrade);
            edit.newLock=edit.oldLock;
            return;
        }
        try { previous=parseLock(edit.oldLock); }
        catch (const Failure &e) { problem(e.status,textPath(edit.lock)+": "+e.message); }
        if (!solve()) invalid(conflict);
        if (!upgrade.empty() && upgrade!="*" && !selected.count(upgrade)) invalid("unknown dependency: "+upgrade);
        std::vector<std::string> stack;
        for (auto &kv:selected) visit(kv.first,stack);
        if (!manage && previous.size()!=solution.size())
            problem(69,"stale lock entries, use jal resolve "+textPath(root.file));
        for (const auto &[id,index]:indices) {
            auto pin=solution.find(id);
            if (pin==solution.end()) continue;
            auto v=index.find(exact(pin->second.version));
            if (v==index.end() || v->second.author.empty()) continue;
            const auto &release=v->second;
            edit.notices.push_back("["+pin->second.source+"] "+id+"@"+release.version+" publisher="+release.author+
                (release.successor.empty()?"":" migrate="+release.successor));
        }
        edit.newLock=renderLock(solution);
    }
};
} // namespace packages
