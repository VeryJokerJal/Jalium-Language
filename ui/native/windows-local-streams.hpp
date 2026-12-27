// Included inside localUi. Scene operations 36..38 accept only stream
// keys. Neither a path nor a native pointer crosses this boundary.
struct Channel {
    U scope=0,version=0;
    Wide offset=0,length=0;
    bool writing=false,bom=false,failed=false;
    std::shared_ptr<PageSource> source;
    Parents guard;
    std::wstring staged;
    File output{INVALID_HANDLE_VALUE};
    Cleanup cleanup{INVALID_HANDLE_VALUE};
    // Keep a split UTF-8 sequence between writes.
    U trailing=0,codepoint=0,minimum=0;
    bool utf8(const unsigned char* p,U n){
        for(U i=0;i<n;++i){
            U c=p[i];
            if(trailing){
                if((c&192)!=128)return false;
                codepoint=(codepoint<<6)|(c&63);
                if(!--trailing&&(codepoint<minimum||codepoint>0x10ffff||
                   (codepoint>=0xd800&&codepoint<=0xdfff)))return false;
            }else if(!c)return false;
            else if(c<128)continue;
            else if(c>=194&&c<=223){codepoint=c&31;trailing=1;minimum=128;}
            else if(c>=224&&c<=239){codepoint=c&15;trailing=2;minimum=2048;}
            else if(c>=240&&c<=244){codepoint=c&7;trailing=3;minimum=65536;}
            else return false;
        }
        return true;
    }
};
static std::map<U,std::unique_ptr<Channel>> channels;
static void revokeStreams(U scope){
    for(auto it=channels.begin();it!=channels.end();){
        auto& c=*it->second;
        if(c.scope!=scope){++it;continue;}
        // A Save As can retire its previous single-file grant. An
        // immutable copy is independent of the old path and is still
        // needed by pieces shared between the current and undo roots.
        if(!c.writing&&c.source&&c.source->snapshot.h!=INVALID_HANDLE_VALUE){
            c.scope=c.version=0;
            ++it;
        }else it=channels.erase(it);
    }
}
static Version* locateVersion(U scope,U version){
    auto g=grants.find(scope);
    if(g==grants.end())return nullptr;
    auto item=g->second.versions.find(version);
    return item==g->second.versions.end()?nullptr:&item->second;
}
// Lazily freeze an immutable disk source, only for a writable edit. A clean
// large-file open allocates neither an in-memory copy nor a temporary file.
// The temporary object is exclusive and removed by the kernel on last close.
static U preserveVersion(Grant& grant,Version& v){
    if(!v.source||v.source->snapshot.h!=INVALID_HANDLE_VALUE)return 0;
    Parents guard;
    File before{INVALID_HANDLE_VALUE};
    U status=guard.resolve(grant,v.relative);
    if(!status)status=unchanged(guard.path,v,before,false);
    HANDLE input=before.h;
    if(status){
        // A delete-pending object can still supply the *original*
        // bytes through the previously granted shared reader. Never
        // take bytes from a replacement file or a changed live object.
        input=v.source->reader.h;
        Info info{};FILE_STANDARD_INFO standard{};
        if(input==INVALID_HANDLE_VALUE||!GetFileInformationByHandle(input,&info)||
           !GetFileInformationByHandleEx(input,FileStandardInfo,&standard,sizeof standard)||
           !standard.DeletePending||!sameFile(info,v.info)||fileSize(info)!=fileSize(v.info)||
           CompareFileTime(&info.ftLastWriteTime,&v.info.ftLastWriteTime)!=0)return status;
    }
    wchar_t dir[MAX_PATH+1]{};
    auto length=GetTempPathW(MAX_PATH+1,dir);
    if(!length||length>MAX_PATH)return denied;
    File snapshot{INVALID_HANDLE_VALUE};
    for(U j=0;j<64;++j){
        std::wstring temp=std::wstring(dir)+L"jal-stream-"+std::to_wstring(GetCurrentProcessId())+
            L"-"+std::to_wstring(GetTickCount64()+j)+L".tmp";
        snapshot.h=CreateFileW(temp.c_str(),GENERIC_READ|GENERIC_WRITE|DELETE,0,nullptr,CREATE_NEW,
            FILE_FLAG_DELETE_ON_CLOSE|FILE_FLAG_SEQUENTIAL_SCAN|FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
        if(snapshot.h!=INVALID_HANDLE_VALUE)break;
        if(GetLastError()!=ERROR_FILE_EXISTS)return denied;
    }
    if(snapshot.h==INVALID_HANDLE_VALUE)return denied;
    if(!atOffset(input,0))return denied;
    if(auto failure=streamBytes(input,snapshot.h))return failure;
    if(v.source->reader.h!=INVALID_HANDLE_VALUE){
        CloseHandle(v.source->reader.h);
        v.source->reader.h=INVALID_HANDLE_VALUE;
    }
    v.source->snapshot.h=snapshot.h;
    snapshot.h=INVALID_HANDLE_VALUE;
    return 0;
}
static U handleRequest(unsigned char* packet){
    U in[4];
    std::memcpy(in,packet,16);
    U cmd=in[0],scope=in[1],version=in[2],key=in[3];
    auto result=[&](U value)->U{std::memcpy(packet,&value,4);return 0;};
    if(cmd==16){pageThreshold=key;return result(0);}
    if(cmd==21){
        auto it=channels.find(key);
        if(it==channels.end())return invalid;
        auto& c=*it->second;
        if(!c.writing||c.failed||c.trailing||c.cleanup.committed)return invalid;
        auto v=locateVersion(c.scope,c.version);
        if(!v)return conflict;
        auto& g=grants.at(c.scope);
        Parents verify;
        if(verify.resolve(g,v->relative)||verify.path!=c.guard.path)return conflict;
        // Prepare metadata before publication. A failed commit keeps the
        // caller's old version and discards only its own staging sibling.
        auto source=std::make_shared<PageSource>();
        U next=fresh();
        auto& versions=g.versions;
        auto& latest=g.latest.at(v->relative);
        auto inserted=versions.emplace(next,Version{}).first;
        if(auto err=publish(c.guard,*v,c.output,c.staged,c.cleanup)){
            versions.erase(inserted);
            return err;
        }
        CloseHandle(c.output.h);
        c.output.h=INVALID_HANDLE_VALUE;
        c.cleanup.h=INVALID_HANDLE_VALUE;
        c.writing=false;
        v->source=std::move(source);
        v->original.clear();
        v->external=false;
        File after{CreateFileW(c.guard.path.c_str(),FILE_READ_ATTRIBUTES,FILE_SHARE_READ|FILE_SHARE_WRITE|
            FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr)};
        Info check{};
        if(after.h!=INVALID_HANDLE_VALUE&&Folder::valid(after.h,c.guard.path,false,check)&&sameFile(v->info,check)){
            v->info=check;
            v->source->stamp=changeTime(after.h);
        }
        latest=next;
        inserted->second=std::move(*v);
        versions.erase(c.version);
        return result(next);
    }
    auto v=locateVersion(scope,version);
    if(!v)return conflict;
    if(cmd==17)return result(v->source?1:0);
    auto& g=grants.at(scope);
    if(cmd==19){
        if(auto status=preserveVersion(g,*v))return status;
        return result(0);
    }
    if(cmd!=18&&cmd!=20)return invalid;
    auto c=std::make_unique<Channel>();
    c->scope=scope;c->version=version;c->bom=v->bom;
    if(cmd==18){
        if(!v->source||!v->present)return invalid;
        c->source=v->source;
        if(c->source->reader.h==INVALID_HANDLE_VALUE&&c->source->snapshot.h==INVALID_HANDLE_VALUE){
            Parents guard;
            if(auto err=guard.resolve(g,v->relative))return err;
            File ref{CreateFileW(guard.path.c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE|
                FILE_SHARE_DELETE,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr)};
            Info info{};
            if(ref.h==INVALID_HANDLE_VALUE||!Folder::valid(ref.h,guard.path,false,info)||
               !sameFile(info,v->info)||info.nNumberOfLinks!=1||!sameStamp(*v,info,ref.h))return conflict;
            c->source->reader.h=ref.h;
            ref.h=INVALID_HANDLE_VALUE;
        }
        c->length=fileSize(v->info)-(v->bom?3:0);
    }else{
        c->writing=true;
        if(auto err=c->guard.resolve(g,v->relative,false,!v->present&&g.single.empty()))return err;
        if(auto err=newSibling(c->guard,c->output,c->staged,v->present))return err;
        c->cleanup.h=c->output.h;
        if(v->bom){
            DWORD n=0;
            if(!WriteFile(c->output.h,"\xef\xbb\xbf",3,&n,nullptr)||n!=3)return denied;
        }
    }
    U handle=fresh();
    channels.emplace(handle,std::move(c));
    return result(handle);
}
static U streamService(U key,U op,unsigned char* bytes,U n) noexcept {
    try{
        if(op==36&&key==0&&n==16)return handleRequest(bytes);
        auto entry=channels.find(key);
        if(entry==channels.end())return U(-3);
        Channel& c=*entry->second;
        if(op==36){
            if(n!=16)return U(-8);
            U control=0;
            std::memcpy(&control,bytes,4);
            if(control==3){
                auto v=locateVersion(c.scope,c.version);
                if(v&&c.source&&v->source==c.source&&c.source.use_count()==2){
                    // Closing the final reader releases recovery resources
                    // even when a single-file picker grant remains available.
                    for(auto f:{&c.source->reader,&c.source->snapshot}){
                        if(f->h!=INVALID_HANDLE_VALUE){CloseHandle(f->h);f->h=INVALID_HANDLE_VALUE;}
                    }
                }
                channels.erase(entry);return 0;
            }
            if(control==0){
                std::memcpy(bytes,&c.offset,8);std::memcpy(bytes+8,&c.length,8);return 0;
            }
            if(control==4&&c.writing)return !c.failed&&FlushFileBuffers(c.output.h)?0:U(-7);
            if(control!=2||c.writing)return U(-1);
            Wide offset;
            std::memcpy(&offset,bytes+8,8);
            if(offset>0x7fffffffffffffffull)return U(-8);
            c.offset=offset;
            return 0;
        }
        n=std::min(n,block);
        if(op==38){
            if(!c.writing||c.failed)return U(-2);
            DWORD done=0;
            if(!c.utf8(bytes,n)||!WriteFile(c.output.h,bytes,n,&done,nullptr)||done!=n){
                c.failed=true;return U(-7);
            }
            c.length=c.offset+=done;
            return done;
        }
        if(op!=37||c.writing||!c.source)return U(-2);
        if(!n||c.offset>=c.length)return 0;
        HANDLE handle=c.source->snapshot.h;
        File file{INVALID_HANDLE_VALUE};
        Parents guard;
        if(handle==INVALID_HANDLE_VALUE){
            auto v=locateVersion(c.scope,c.version);
            if(!v||v->source!=c.source)return U(-3);
            auto& grant=grants.at(c.scope);
            if(guard.resolve(grant,v->relative)||unchanged(guard.path,*v,file,false))return U(-7);
            handle=file.h;
        }
        if(!atOffset(handle,c.offset+(c.bom?3:0)))return U(-7);
        DWORD got=0,need=DWORD(std::min<Wide>(n,c.length-c.offset));
        if(!ReadFile(handle,bytes,need,&got,nullptr)||got!=need)return U(-7);
        c.offset+=got;
        return got;
    }catch(const std::bad_alloc&){return U(-9);}
    catch(...){return U(-7);}
}
