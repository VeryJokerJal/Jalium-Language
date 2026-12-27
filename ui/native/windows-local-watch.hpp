// Included inside localUi. The wait callback only posts a completion.
// All grants, buffers, file versions and UI state belong to the window thread.
constexpr UINT watchReady=WM_APP+30;
constexpr UINT_PTR watchTimer=30;
struct Watcher {
    HWND hwnd;
    U scope;
    HANDLE dir=INVALID_HANDLE_VALUE,signal=nullptr,wait=nullptr;
    OVERLAPPED request{};
    alignas(DWORD) unsigned char buffer[65536]{};
    bool active=false,posted=false,structure=false,overflow=false,failed=false;
    ULONGLONG first=0;
    unsigned retry=0;
    std::wstring previous,pendingRemoval;
    DWORD expected=0;
    struct Less {
        bool operator()(const std::wstring& a,const std::wstring& b) const {
            return CompareStringOrdinal(a.c_str(),-1,b.c_str(),-1,TRUE)==CSTR_LESS_THAN;
        }
    };
    std::map<std::wstring,bool,Less> names;
    std::vector<std::pair<std::wstring,std::wstring>> moves;
    Watcher(HWND window,U id):hwnd(window),scope(id){}
    Watcher(const Watcher&)=delete;
    ~Watcher(){
        if(wait)UnregisterWaitEx(wait,INVALID_HANDLE_VALUE);
        if(active){
            CancelIoEx(dir,&request);
            DWORD ignored=0;
            GetOverlappedResult(dir,&request,&ignored,TRUE);
        }
        if(dir!=INVALID_HANDLE_VALUE)CloseHandle(dir);
        if(signal)CloseHandle(signal);
    }
    static void CALLBACK done(void* context,BOOLEAN){
        auto& watch=*static_cast<Watcher*>(context);
        PostMessageW(watch.hwnd,watchReady,watch.scope,0);
    }
    bool arm(){
        ResetEvent(signal);
        request={};
        request.hEvent=signal;
        constexpr DWORD mask=FILE_NOTIFY_CHANGE_FILE_NAME|FILE_NOTIFY_CHANGE_DIR_NAME|
            FILE_NOTIFY_CHANGE_SIZE|FILE_NOTIFY_CHANGE_LAST_WRITE|FILE_NOTIFY_CHANGE_CREATION;
        if(!ReadDirectoryChangesW(dir,buffer,sizeof(buffer),TRUE,mask,nullptr,&request,nullptr)
           &&GetLastError()!=ERROR_IO_PENDING)return false;
        active=true;
        return RegisterWaitForSingleObject(&wait,signal,done,this,INFINITE,WT_EXECUTEONLYONCE)!=FALSE;
    }
    bool start(const Grant& g){
        if(!g.single.empty())return false;
        Parents guard;
        if(guard.resolve(g,L"",true))return false;
        dir=CreateFileW(g.root.c_str(),FILE_LIST_DIRECTORY|FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OVERLAPPED|FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
        Info root{};
        if(dir==INVALID_HANDLE_VALUE||!GetFileInformationByHandle(dir,&root)||
            !sameFile(root,g.identity)||(root.dwFileAttributes&Folder::blocked))return false;
        signal=CreateEventW(nullptr,TRUE,FALSE,nullptr);
        return signal&&arm();
    }
    void schedule(UINT ms=100){
        if(posted)return;
        auto now=GetTickCount64();
        if(!first)first=now;
        // A busy build directory must not postpone delivery indefinitely.
        if(now-first>=400&&ms==100)return;
        SetTimer(hwnd,watchTimer,ms,nullptr);
    }
    void rescan(){
        overflow=structure=true;
        names.clear();
        previous.clear();
        pendingRemoval.clear();
    }
    static bool visible(const std::wstring& path){
        if(path.empty()||path.size()>4096||path.find(L'\0')!=path.npos)return false;
        for(size_t pos=0;;){
            auto end=path.find(L'\\',pos);
            auto part=path.substr(pos,end-pos);
            if(!documentUi::sourcePart(part)||!_wcsicmp(part.c_str(),L".git")||
                !_wcsicmp(part.c_str(),L".hg")||!_wcsicmp(part.c_str(),L".svn"))return false;
            if(end==path.npos)return true;
            pos=end+1;
        }
    }
    static bool temporary(const std::wstring& path){
        auto start=path.rfind(L'\\')+1;
        auto prefix=L".jal-write-"+std::to_wstring(GetCurrentProcessId())+L"-";
        return path.compare(start,prefix.size(),prefix)==0;
    }
    void track(DWORD action,std::wstring path){
        if(overflow)return;
        // NTFS reports a move between two watched subdirectories as
        // REMOVED + ADDED, even for a single atomic move. Keep adjacent
        // pairs across completions as hints only. follow() checks that
        // the old path is gone and the new handle has the same identity.
        std::wstring from;
        if(action==expected)from.swap(previous);
        previous.clear();
        expected=0;
        if(action==FILE_ACTION_RENAMED_OLD_NAME||action==FILE_ACTION_REMOVED){
            previous=path;
            expected=action==FILE_ACTION_REMOVED?FILE_ACTION_ADDED:FILE_ACTION_RENAMED_NEW_NAME;
        }
        if(!visible(path))return;
        // Our temporary sibling is private to an in-progress save. The
        // final rename still causes an ordinary content comparison.
        if(temporary(path))return;
        if(names.size()>=4096||moves.size()>=1024){rescan();return;}
        if(action!=FILE_ACTION_MODIFIED){
            // NTFS can report REMOVED(target) before renaming our private
            // sibling over it. Coalesce only that exact replacement in the
            // same notification batch. The version still needs checking.
            if(action==FILE_ACTION_REMOVED&&pendingRemoval.empty())pendingRemoval=path;
            else if(action==FILE_ACTION_RENAMED_NEW_NAME&&temporary(from)){
                if(path==pendingRemoval)pendingRemoval.clear();
            }else structure=true;
            if(!from.empty()&&visible(from)&&!temporary(from))
                moves.emplace_back(std::move(from),path);
        }
        // A directory's last-write event alone does not invalidate the
        // contents of every file below it. Name changes do.
        auto& subtree=names[std::move(path)];
        subtree=subtree||action!=FILE_ACTION_MODIFIED;
    }
    void completed(){
        if(!active||WaitForSingleObject(signal,0)!=WAIT_OBJECT_0)return;
        UnregisterWaitEx(wait,INVALID_HANDLE_VALUE);
        wait=nullptr;
        DWORD bytes=0;
        bool ok=GetOverlappedResult(dir,&request,&bytes,FALSE)!=FALSE;
        active=false;
        if(!ok||!bytes||bytes>sizeof(buffer))rescan();
        else{
            constexpr DWORD header=offsetof(FILE_NOTIFY_INFORMATION,FileName);
            for(DWORD pos=0;;){
                DWORD left=bytes-pos;
                if(left<header){rescan();break;}
                auto item=reinterpret_cast<const FILE_NOTIFY_INFORMATION*>(buffer+pos);
                DWORD n=item->FileNameLength,step=item->NextEntryOffset;
                if(!n||n%2||n>left-header||(step&&(step%4||step<header+n||step>left))){
                    rescan();break;
                }
                track(item->Action,std::wstring(item->FileName,n/2));
                if(!step)break;
                pos+=step;
            }
        }
        if(!arm()){failed=true;rescan();}
        if(failed||structure||!names.empty())schedule();
    }
    bool touched(const std::wstring& name) const {
        if(overflow||names.count(name))return true;
        for(auto pos=name.find(L'\\');pos!=name.npos;pos=name.find(L'\\',pos+1)){
            auto found=names.find(name.substr(0,pos));
            if(found!=names.end()&&found->second)return true;
        }
        return false;
    }
    // A paired notification is a hint, never authority to retarget a
    // write. Recheck every ancestor and the actual file identity.
    std::string follow(Grant& g,U key,Version& v) const {
        if(!v.present||moves.empty())return {};
        auto dest=v.relative;
        for(auto& move:moves){
            const auto& from=move.first;
            if(dest.size()>=from.size()&&(dest.size()==from.size()||dest[from.size()]==L'\\')
                &&!_wcsnicmp(dest.c_str(),from.c_str(),from.size()))
                dest=move.second+dest.substr(from.size());
        }
        if(dest==v.relative||g.latest.count(dest)||!visible(dest))return {};
        // Some editors rename the original to a backup and then put
        // a new file at the old path in the same burst. Preserve the
        // logical document in that case. Case-only moves still follow.
        if(CompareStringOrdinal(dest.c_str(),-1,v.relative.c_str(),-1,TRUE)!=CSTR_EQUAL){
            Parents source;
            U status=source.resolve(g,v.relative);
            if(!status){
                if(GetFileAttributesW(source.path.c_str())!=INVALID_FILE_ATTRIBUTES)return {};
                status=lastFailure();
            }
            if(status!=missing)return {};
        }
        std::string path=nameOf(dest);
        std::replace(path.begin(),path.end(),'\\','/');
        std::wstring checked;
        if(!relative(path,checked)||checked!=dest)return {};
        Parents guard;
        if(guard.resolve(g,dest))return {};
        File f{CreateFileW(guard.path.c_str(),FILE_READ_ATTRIBUTES,FILE_SHARE_READ|FILE_SHARE_WRITE|
            FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr)};
        Info info{};
        if(f.h==INVALID_HANDLE_VALUE||!Folder::valid(f.h,guard.path,false,info)||
            info.nNumberOfLinks!=1||!sameFile(info,v.info))return {};
        g.latest.erase(v.relative);
        v.relative=dest;
        g.latest[dest]=key;
        return path;
    }
    void changes(Grant& g,std::string& data){
        KillTimer(hwnd,watchTimer);
        first=0;posted=false;
        if(!pendingRemoval.empty()){structure=true;pendingRemoval.clear();}
        data="JLC1";Folder::number(data,0);Folder::number(data,0);
        U count=0;
        decltype(names) again;
        for(auto& pair:g.versions){
            auto& v=pair.second;
            if(!v.present||!touched(v.relative))continue;
            auto dest=follow(g,pair.first,v);
            Parents guard;
            bool busy=false;
            U status=guard.resolve(g,v.relative);
            if(!status){
                File f{INVALID_HANDLE_VALUE};
                status=unchanged(guard.path,v,f,false,&busy);
            }
            // A writer may still hold the file. Retry without accepting
            // incomplete bytes as a new version or blocking the UI thread.
            if(status==denied&&!failed&&(retry<6||busy)){
                again.emplace(v.relative,false);
                // A close need not trigger another notification. Continue
                // checking sharing violations with a bounded backoff.
                if(dest.empty()&&(retry<6||v.external))continue;
            }
            if(status==missing)structure=true;
            if(!status&&dest.empty()&&!v.external)continue;
            v.external=status!=0;
            Folder::number(data,pair.first);Folder::number(data,status);
            Folder::number(data,U(dest.size()));data+=dest;
            ++count;
        }
        U flags=(structure?1u:0u)|(overflow?2u:0u)|(failed?4u:0u);
        std::memcpy(data.data()+4,&flags,4);
        std::memcpy(data.data()+8,&count,4);
        structure=false;overflow=false;
        moves.clear();names.swap(again);
        if(names.empty())retry=0;
        else{schedule(120u<<std::min(4u,retry));if(retry<6)++retry;}
    }
};
static std::unique_ptr<Watcher> watcher;
static void stopWatch(HWND hwnd){
    KillTimer(hwnd,watchTimer);
    watcher.reset();
}
static void watchCompleted(U scope){
    if(watcher&&watcher->scope==scope)watcher->completed();
}
static void watchNotify(HWND hwnd){
    KillTimer(hwnd,watchTimer);
    if(!watcher||watcher->posted)return;
    if(IsIconic(hwnd))return;
    if(selecting||indexing||selected.op||!queue.empty()){
        SetTimer(hwnd,watchTimer,80,nullptr);
        return;
    }
    watcher->posted=true;
    render(hwnd,25,int(watcher->scope),0);
}
static void resumeWatch(HWND hwnd){
    if(watcher&&watcher->first&&!watcher->posted)SetTimer(hwnd,watchTimer,100,nullptr);
}
