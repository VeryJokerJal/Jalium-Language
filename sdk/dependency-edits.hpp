// Recover a pair before parsing either file. Never obtain rollback bytes
// from the checkout. A marker directs the owning SDK profile to its journal.
namespace packages {
using FileImage=std::optional<std::string>;
Path lockPath(Path project) { return project.replace_extension(".jal.lock"); }
FileImage readImage(const Path &p) {
    if (linkPath(p)) problem(73,"linked dependency metadata: "+textPath(p));
    if (!fs::exists(p)) return {};
    if (!fs::is_regular_file(p)) problem(73,"invalid dependency metadata: "+textPath(p));
    return contents(p);
}
void syncParent(const Path &p) {
#ifndef _WIN32
    auto parent=fs::absolute(p).parent_path();
    File dir(open(parent.c_str(),O_RDONLY|O_CLOEXEC));
    if (dir.fd<0 || (fsync(dir.fd) && errno!=EINVAL)) io(73,parent);
#else
    (void)p; // MoveFileExW uses MOVEFILE_WRITE_THROUGH.
#endif
}
struct DependencyEdit {
    Path manifest,lock,marker;
    FileImage before,after,oldLock,newLock;
    std::vector<std::string> notices;
    explicit DependencyEdit(const Path &file):manifest(file),lock(lockPath(file)),marker(pendingPath(file)) {
        marker+=".transaction";
    }
    Path journal() const {
        return stateDir()/"transactions"/hex(digest(pathKey(manifest)));
    }
    void verify(const Path &file,const FileImage &expected) const {
        if (readImage(file)!=expected) problem(73,"file changed during validation: "+textPath(file));
        if (!expected) return;
        writableFile(file);
        constexpr auto writes=fs::perms::owner_write|fs::perms::group_write|fs::perms::others_write;
        if ((fs::status(file).permissions()&writes)==fs::perms::none)
            problem(73,"read-only metadata: "+textPath(file));
    }
    void replace(const Path &file,const FileImage &from,const FileImage &to) const {
        if (from==to) return;
        verify(file,from);
        if (!to) { fs::remove(file); syncParent(file); return; }
        if (to->size()>manifestLimit) invalid("dependency metadata too large");
        auto stage=marker;
        stage+=".stage";
        writeExclusive(stage,*to);
#ifndef _WIN32
        if (from) fs::permissions(stage,fs::status(file).permissions()&fs::perms::mask);
#endif
        verify(file,from);
        publishFile(stage,file);
        syncParent(file);
    }
    void finish() const {
        if (!fs::remove(marker)) problem(73,"transaction marker disappeared");
        syncParent(marker);
        std::error_code ec;
        fs::remove(journal(),ec);
    }
    void rollback() {
        writableFile(marker);
        auto bytes=contents(journal(),4*manifestLimit+256);
        if (bytes.size()<36 || bytes.substr(bytes.size()-32)!=digest(std::string_view(bytes).substr(0,bytes.size()-32)))
            problem(73,"unrecognized dependency journal");
        Reader r{std::string_view(bytes).substr(0,bytes.size()-32)};
        if (r.take(4)!="JDT1") problem(73,"incompatible dependency journal");
        auto get=[&]() -> FileImage {
            if (!r.count(1)) return {};
            return r.bytes(manifestLimit);
        };
        before=get(); after=get(); oldLock=get(); newLock=get();
        r.finish();
        auto current=readImage(manifest),existing=readImage(lock);
        if (!before || !after || (current!=before && current!=after) ||
            (existing!=oldLock && existing!=newLock))
            problem(73,"dependency metadata changed outside interrupted transaction: "+textPath(manifest));
        auto stage=marker;
        stage+=".stage";
        if (fs::exists(stage) || linkPath(stage)) {
            writableFile(stage);
            auto part=contents(stage);
            auto prefix=[&](const FileImage &image){ return image && image->compare(0,part.size(),part)==0; };
            if (!prefix(before) && !prefix(after) && !prefix(oldLock) && !prefix(newLock))
                problem(73,"unrecognized dependency transaction stage");
            fs::remove(stage);
        }
        replace(lock,existing,oldLock);
        replace(manifest,current,before);
        finish();
    }
    void recover() {
        if (!fs::exists(marker) && !linkPath(marker)) return;
        EditGuard guard(manifest);
        if (!fs::exists(marker) && !linkPath(marker)) return;
        rollback();
        std::fprintf(stderr,"recovered interrupted dependency edit: %s\n",textPath(manifest).c_str());
    }
    void commit() const {
        EditGuard guard(manifest);
        if (fs::exists(marker) || linkPath(marker)) problem(73,"dependency transaction pending, reopen project");
        if (readImage(manifest)!=before || readImage(lock)!=oldLock)
            problem(73,"dependency metadata changed: "+textPath(manifest));
        if (before==after && oldLock==newLock) return;
        if (before!=after) verify(manifest,before);
        if (oldLock!=newLock) verify(lock,oldLock);
        auto stage=marker;
        stage+=".stage";
        if (fs::exists(stage) || linkPath(stage)) problem(73,"dependency transaction stage already exists");
        Writer w;
        w.data="JDT1";
        for (auto *image:{&before,&after,&oldLock,&newLock}) {
            w.word(image->has_value());
            if (*image) w.bytes(**image);
        }
        w.data+=digest(w.data);
        storeState(journal(),w.data);
        syncParent(journal());
        writeExclusive(marker,"");
        try {
            syncParent(marker);
            replace(manifest,before,after);
            replace(lock,oldLock,newLock);
        } catch (...) {
            auto recovery=*this;
            recovery.rollback();
            throw;
        }
        finish();
    }
};
} // namespace packages
