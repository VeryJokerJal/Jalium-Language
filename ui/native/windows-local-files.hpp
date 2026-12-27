// Window-local grants for Std.UI.LocalFiles. This is separate from the
// legacy one-shot document transfers. The scene sees only opaque numbers,
// relative UTF-8 names and bytes, never an absolute path or native handle.
#include <aclapi.h>
namespace localUi {
using Request=ui::App::LocalRequest;
using Info=BY_HANDLE_FILE_INFORMATION;
using Folder=documentUi::FolderSnapshot;
using File=Folder::File;
constexpr UINT dispatch=WM_APP+28;
constexpr U openDirectory=1,openSingle=2,pickSave=3,refresh=4,readFile=5,writeFile=6,
    createFile=7,createDirectory=8,renameItem=9,removeItem=10,copyFile=11,
    more=12,release=13,retain=14,readBatch=15,keepVersions=16,
    watchStart=17,watchChanges=18,watchStop=19;
constexpr U denied=2,conflict=3,missing=4,exists=5,invalid=65,exhausted=75,writing=100;
constexpr U block=ui::App::localBlock;
// A live range may retain a shared-read reference for deletion recovery.
// Normal reads and publication revalidate the selected name and identity.
using Wide=uint64_t;
static Wide fileSize(const Info& info){return (Wide(info.nFileSizeHigh)<<32)|info.nFileSizeLow;}
static Wide changeTime(HANDLE h){
    FILE_BASIC_INFO t{};
    return GetFileInformationByHandleEx(h,FileBasicInfo,&t,sizeof t)?Wide(t.ChangeTime.QuadPart):0;
}
static bool atOffset(HANDLE f,Wide n){
    LARGE_INTEGER pos{};pos.QuadPart=LONGLONG(n);
    return n<=0x7fffffffffffffffull&&SetFilePointerEx(f,pos,nullptr,FILE_BEGIN);
}
struct PageSource {
    File snapshot{INVALID_HANDLE_VALUE},reader{INVALID_HANDLE_VALUE};
    Wide stamp=0;
};
static U pageThreshold=0;
struct Version {
    std::wstring relative;
    Info info{};
    std::shared_ptr<PageSource> source;
    std::string original;
    bool present=false,bom=false,external=false;
};
struct Grant {
    std::wstring root,single;
    Info identity{};
    std::map<U,Version> versions;
    std::map<std::wstring,U> latest;
};
struct Transfer {
    U op{},scope{},version{},tag{},offset{},total{};
    std::string path,bytes;
};
static std::map<U,Grant> grants;
static U serial=0;
static U fresh(){if(!++serial)++serial;return serial;}
static Transfer io;
static std::deque<Request> queue;
static bool selecting=false;
struct Selection {
    U op{},status{},scope{},version{},tag{};
    std::string data;
};
static Selection selected;
static bool sameFile(const Info& a,const Info& b){
    return a.dwVolumeSerialNumber==b.dwVolumeSerialNumber&&a.nFileIndexHigh==b.nFileIndexHigh&&
        a.nFileIndexLow==b.nFileIndexLow&&CompareFileTime(&a.ftCreationTime,&b.ftCreationTime)==0;
}
static bool validUtf8(const std::string& s){
    return s.empty()||(s.size()<=INT_MAX&&s.find('\0')==s.npos&&
        MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s.data(),int(s.size()),nullptr,0)>0);
}
static bool relative(const std::string& name,std::wstring& out){
    if(name.empty()||name.size()>4096||!validUtf8(name)||name.find('\\')!=name.npos)return false;
    out=wide(name);
    size_t at=0;
    for(;;){
        auto slash=out.find(L'/',at);
        if(!documentUi::sourcePart(out.substr(at,slash-at)))return false;
        if(slash==out.npos)return true;
        out[slash]=L'\\';
        at=slash+1;
    }
}
static std::wstring child(const std::wstring& dir,const std::wstring& name){
    return dir+(dir.back()==L'\\'?L"":L"\\")+name;
}
static U lastFailure(){
    DWORD err=GetLastError();
    if(err==ERROR_PATH_NOT_FOUND||err==ERROR_FILE_NOT_FOUND)return missing;
    if(err==ERROR_ALREADY_EXISTS||err==ERROR_FILE_EXISTS)return exists;
    return denied;
}
// Keep all parents pinned until the operation completes. Reopen and verify
// the selected root on every operation so replacing a directory or adding
// a junction cannot redirect an existing grant.
static bool disposeHandle(HANDLE h);
struct Parents {
    struct Pin {HANDLE h;bool created;};
    std::vector<Pin> dirs;
    bool keep=false;
    std::wstring parent,path;
    Parents()=default;
    Parents(const Parents&)=delete;
    ~Parents(){
        for(auto i=dirs.rbegin();i!=dirs.rend();++i){
            // Delete only an empty component made for this request. Use
            // the pinned handle, never a path that could now name a peer.
            if(i->created&&!keep)disposeHandle(i->h);
            CloseHandle(i->h);
        }
    }
    U pin(const std::wstring& dir,Info* first,bool created=false){
        File file{CreateFileW(dir.c_str(),FILE_READ_ATTRIBUTES|(created?DELETE:0),FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,
            OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT,nullptr)};
        if(file.h==INVALID_HANDLE_VALUE)return lastFailure();
        Info info{};
        if(!Folder::valid(file.h,dir,true,info))return denied;
        dirs.push_back({file.h,created});
        file.h=INVALID_HANDLE_VALUE;
        if(first)*first=info;
        return 0;
    }
    U resolve(const Grant& g,const std::wstring& name,bool directory=false,bool createParents=false){
        Info info{};
        parent=g.root;
        if(auto err=pin(parent,&info))return err;
        if(!sameFile(info,g.identity))return conflict;
        size_t p=0;
        while(p<name.size()){
            auto next=name.find(L'\\',p);
            if(next==name.npos&&!directory)break;
            parent=child(parent,name.substr(p,next-p));
            if(auto err=pin(parent,nullptr)){
                if(err!=missing||!createParents)return err;
                if(!CreateDirectoryW(parent.c_str(),nullptr))return lastFailure();
                if(auto check=pin(parent,nullptr,true))return check;
            }
            if(next==name.npos)break;
            p=next+1;
        }
        path=directory?parent:child(parent,name.substr(p));
        return 0;
    }
};
static U grant(Grant& g,const std::wstring& selected,bool directory){
    if(selected.size()<3||selected[1]!=L':'||selected[2]!=L'\\'||selected.find(L':',2)!=selected.npos)return denied;
    auto drive=GetDriveTypeW(selected.substr(0,3).c_str());
    if(drive!=DRIVE_FIXED&&drive!=DRIVE_REMOVABLE&&drive!=DRIVE_RAMDISK&&drive!=DRIVE_CDROM)return denied;
    auto end=selected.rfind(L'\\');
    if(!directory){
        g.single=selected.substr(end+1);
        if(!documentUi::sourcePart(g.single))return invalid;
    }
    g.root=L"\\\\?\\"+(directory?selected:selected.substr(0,std::max<size_t>(3,end)));
    while(g.root.size()>7&&g.root.back()==L'\\')g.root.pop_back();
    Parents guard;
    return guard.pin(g.root,&g.identity);
}
static bool sameStamp(const Version& v,const Info& info,HANDLE h){
    return v.source&&fileSize(v.info)==fileSize(info)&&
        CompareFileTime(&info.ftLastWriteTime,&v.info.ftLastWriteTime)==0&&
        (!v.source->stamp||v.source->stamp==changeTime(h));
}
static U readBytes(const std::wstring& path,Version& v,bool checkText=true,U budget=INT_MAX,bool allowPages=false){
    File f{CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT|FILE_FLAG_SEQUENTIAL_SCAN,nullptr)};
    if(f.h==INVALID_HANDLE_VALUE)return lastFailure();
    auto& info=v.info;
    if(!Folder::valid(f.h,path,false,info)||info.nNumberOfLinks!=1)return denied;
    if(allowPages&&pageThreshold&&fileSize(info)>pageThreshold){
        // Never populate original or the transfer mailbox with the whole
        // file. The consumer validates complete UTF-8 runs as pages arrive.
        char header[4096];DWORD got=0;
        auto n=DWORD(std::min<Wide>(fileSize(info),sizeof header));
        if(!ReadFile(f.h,header,n,&got,nullptr)||got!=n)return denied;
        if(checkText&&std::memchr(header,0,n))return invalid;
        v.bom=n>=3&&!std::memcmp(header,"\xef\xbb\xbf",3);
        v.source=std::make_shared<PageSource>();
        v.source->stamp=changeTime(f.h);
        v.present=true;
        return 0;
    }
    if(info.nFileSizeHigh||info.nFileSizeLow>budget||info.nFileSizeLow>INT_MAX)return exhausted;
    // Read progressively. A large sparse binary is rejected at its first
    // NUL, without allocating a buffer equal to its apparent length.
    v.original.clear();
    while(v.original.size()<info.nFileSizeLow){
        size_t at=v.original.size();
        DWORD n=std::min<DWORD>(block,info.nFileSizeLow-DWORD(at)),got=0;
        v.original.resize(at+n);
        if(!ReadFile(f.h,v.original.data()+at,n,&got,nullptr)||got!=n)return denied;
        if(checkText&&std::memchr(v.original.data()+at,0,n))return invalid;
    }
    if(checkText&&!validUtf8(v.original))return invalid;
    v.present=true;
    v.bom=v.original.compare(0,3,"\xef\xbb\xbf")==0;
    return 0;
}
static U read(const Grant& g,Version& v,U budget=INT_MAX,bool allowPages=false){
    Parents guard;
    if(auto err=guard.resolve(g,v.relative))return err;
    return readBytes(guard.path,v,true,budget,allowPages);
}
// Keep a single baseline per file. Repeated refreshes of a large folder
// must not retain a copy of every historical version.
static U remember(Grant& g,Version v){
    auto& key=g.latest[v.relative];
    auto old=g.versions.find(key);
    if(old!=g.versions.end()){
        if(old->second.present==v.present&&old->second.bom==v.bom&&sameFile(old->second.info,v.info)&&
            old->second.original==v.original&&bool(old->second.source)==bool(v.source)&&
            (!v.source||(v.source->stamp&&old->second.source->stamp==v.source->stamp&&
              fileSize(old->second.info)==fileSize(v.info)&&
              !CompareFileTime(&old->second.info.ftLastWriteTime,&v.info.ftLastWriteTime))))return key;
        g.versions.erase(old);
    }
    key=fresh();
    g.versions.emplace(key,std::move(v));
    return key;
}
static U batch(Grant& g,const Request& r,std::string& data){
    if(!g.single.empty()||r.data.empty()||!r.path.empty()||r.total<20||r.total>INT_MAX)return invalid;
    // Validate all records first and leave enough room for every status.
    struct Ticket {U tag;std::wstring name;};
    std::vector<Ticket> requests;
    std::map<std::wstring,bool> seen;
    for(size_t p=0;p<r.data.size();){
        if(r.data.size()-p<8)return invalid;
        U tag,len;
        std::memcpy(&tag,r.data.data()+p,4);
        std::memcpy(&len,r.data.data()+p+4,4);p+=8;
        std::wstring path;
        if(len>r.data.size()-p||!relative(r.data.substr(p,len),path)||!seen.emplace(path,true).second)return invalid;
        requests.push_back({tag,std::move(path)});
        p+=len;
    }
    if(4+16*requests.size()>r.total)return exhausted;
    U room=r.total-4-U(requests.size()*16);
    data="JLB1";
    for(const auto& item:requests){
        Version v;v.relative=item.name;
        U status=read(g,v,room);
        Folder::number(data,item.tag);Folder::number(data,status);
        if(status){
            Folder::number(data,0);Folder::number(data,0);
            continue;
        }
        U key=remember(g,std::move(v));
        const auto& stored=g.versions.at(key);
        U skip=stored.bom?3:0,n=U(stored.original.size())-skip;
        Folder::number(data,key);Folder::number(data,n);
        data.append(stored.original,skip,n);
        room-=n;
    }
    return 0;
}
// Verify the file identity AND exact original bytes, including a possible
// UTF-8 signature. No timestamp granularity or content-hash assumptions.
static U unchanged(const std::wstring& path,const Version& v,File& file,bool writing=true,bool* busy=nullptr){
    file.h=CreateFileW(path.c_str(),GENERIC_READ|(writing?FILE_WRITE_DATA:0),FILE_SHARE_READ|FILE_SHARE_DELETE,nullptr,
        OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT|FILE_FLAG_SEQUENTIAL_SCAN,nullptr);
    if(file.h==INVALID_HANDLE_VALUE){
        DWORD reason=GetLastError();
        if(busy)*busy=reason==ERROR_SHARING_VIOLATION||reason==ERROR_LOCK_VIOLATION;
        auto err=lastFailure();
        return !v.present&&err==missing?0:err;
    }
    Info info{};
    if(!v.present||!Folder::valid(file.h,path,false,info)||!sameFile(info,v.info)||info.nNumberOfLinks!=1||
        fileSize(info)!=(v.source?fileSize(v.info):v.original.size()))return conflict;
    if(writing&&(info.dwFileAttributes&FILE_ATTRIBUTE_READONLY))return denied;
    if(v.source){
        HANDLE before=v.source->snapshot.h;
        if(before==INVALID_HANDLE_VALUE)return sameStamp(v,info,file.h)?0:conflict;
        // A private snapshot survives renames and unlinks. Compare every
        // byte for a dirty document even when timestamps are preserved.
        if(!atOffset(before,0))return denied;
        std::vector<char> pair(2*block);
        for(Wide at=0;at<fileSize(info);){
            DWORD n=DWORD(std::min<Wide>(block,fileSize(info)-at)),a=0,b=0;
            if(!ReadFile(before,pair.data(),n,&a,nullptr)||a!=n||
               !ReadFile(file.h,pair.data()+block,n,&b,nullptr)||b!=n)return denied;
            if(std::memcmp(pair.data(),pair.data()+block,n))return conflict;
            at+=n;
        }
        return 0;
    }
    std::vector<char> buf(65536);
    for(size_t at=0;at<v.original.size();){
        DWORD n=DWORD(std::min(buf.size(),v.original.size()-at)),got=0;
        if(!ReadFile(file.h,buf.data(),n,&got,nullptr)||got!=n){
            if(busy)*busy=GetLastError()==ERROR_LOCK_VIOLATION;
            return denied;
        }
        if(std::memcmp(buf.data(),v.original.data()+at,n))return conflict;
        at+=n;
    }
    return 0;
}

// Write to an exclusively created sibling. Keep its handle until the rename
// succeeds so failure cleanup can only remove the file we created.
static bool renameHandle(HANDLE h,const std::wstring& target,bool replace){
    DWORD len=DWORD(target.size()*sizeof(wchar_t));
    std::vector<unsigned char> buf(sizeof(FILE_RENAME_INFO)+len);
    auto info=reinterpret_cast<FILE_RENAME_INFO*>(buf.data());
    info->ReplaceIfExists=replace;
    info->FileNameLength=len;
    std::memcpy(info->FileName,target.data(),len);
    return SetFileInformationByHandle(h,FileRenameInfo,info,DWORD(buf.size()))!=0;
}
static bool disposeHandle(HANDLE h){
    FILE_DISPOSITION_INFO info{TRUE};
    return SetFileInformationByHandle(h,FileDispositionInfo,&info,sizeof info)!=0;
}
struct Cleanup {
    HANDLE h;
    bool committed=false;
    ~Cleanup(){if(!committed&&h!=INVALID_HANDLE_VALUE)disposeHandle(h);}
};
static U newSibling(const Parents& guard,File& temp,std::wstring& name,bool replace){
    for(U i=0;i<32;++i){
        name=child(guard.parent,L".jal-write-"+std::to_wstring(GetCurrentProcessId())+L"-"+
            std::to_wstring(GetTickCount64()+i));
        if(name==guard.path)continue;
        temp.h=CreateFileW(name.c_str(),GENERIC_WRITE|DELETE|FILE_READ_ATTRIBUTES|(replace?WRITE_DAC:0),0,nullptr,CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL|FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
        if(temp.h!=INVALID_HANDLE_VALUE)break;
        if(GetLastError()!=ERROR_FILE_EXISTS)return denied;
    }
    return temp.h==INVALID_HANDLE_VALUE?denied:0;
}
static U streamBytes(HANDLE input,HANDLE output){
    std::vector<char> buf(block);
    for(;;){
        DWORD n=0,written=0;
        if(!ReadFile(input,buf.data(),block,&n,nullptr))return denied;
        if(!n)break;
        if(!WriteFile(output,buf.data(),n,&written,nullptr)||written!=n)return denied;
    }
    return FlushFileBuffers(output)?0:denied;
}
// A rename replaces the file object, including its streams. Keep named
// data such as download provenance on disk, never in the scene buffer.
// Validate both stream handles against the already checked file objects.
static U carryStreams(const std::wstring& path,HANDLE input,const Info& source,
                      const std::wstring& staged,HANDLE output){
    std::vector<unsigned char> buffer(4096);
    for(;;){
        if(GetFileInformationByHandleEx(input,FileStreamInfo,buffer.data(),DWORD(buffer.size())))break;
        DWORD code=GetLastError();
        if(code==ERROR_HANDLE_EOF)return 0;
        if(code!=ERROR_MORE_DATA&&code!=ERROR_INSUFFICIENT_BUFFER&&code!=ERROR_BAD_LENGTH)return denied;
        if(buffer.size()>=16*1024*1024)return exhausted;
        buffer.resize(buffer.size()*2);
    }
    for(size_t offset=0;;){
        if(buffer.size()-offset<sizeof(FILE_STREAM_INFO))return denied;
        auto entry=reinterpret_cast<const FILE_STREAM_INFO*>(buffer.data()+offset);
        if(entry->StreamNameLength%sizeof(wchar_t)||
            entry->StreamNameLength>buffer.size()-offset-offsetof(FILE_STREAM_INFO,StreamName))return denied;
        std::wstring name(entry->StreamName,entry->StreamNameLength/sizeof(wchar_t));
        if(name!=L"::$DATA"){
            if(name.size()<=7||name.front()!=L':'||name.find_first_of(L"/\\")!=name.npos||
                name.find(L'\0')!=name.npos||name.find(L':',1)!=name.size()-6||
                name.compare(name.size()-6,6,L":$DATA")!=0)return denied;
            File from{CreateFileW((path+name).c_str(),GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_DELETE,nullptr,
                OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT|FILE_FLAG_SEQUENTIAL_SCAN,nullptr)};
            Info a{},b{},c{};
            if(from.h==INVALID_HANDLE_VALUE||!GetFileInformationByHandle(from.h,&a)||!sameFile(source,a)||
                a.nNumberOfLinks!=1||!GetFileInformationByHandle(output,&b))return denied;
            File to{CreateFileW((staged+name).c_str(),GENERIC_WRITE|FILE_READ_ATTRIBUTES,
                FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,CREATE_NEW,FILE_FLAG_OPEN_REPARSE_POINT,nullptr)};
            if(to.h==INVALID_HANDLE_VALUE||!GetFileInformationByHandle(to.h,&c)||!sameFile(b,c))return denied;
            if(auto err=streamBytes(from.h,to.h))return err;
        }
        if(!entry->NextEntryOffset)return 0;
        if(entry->NextEntryOffset%8||entry->NextEntryOffset>buffer.size()-offset)return denied;
        offset+=entry->NextEntryOffset;
    }
}
static U carryPermissions(HANDLE input,HANDLE output){
    PACL acl=nullptr;
    PSECURITY_DESCRIPTOR descriptor=nullptr;
    if(GetSecurityInfo(input,SE_FILE_OBJECT,DACL_SECURITY_INFORMATION,nullptr,nullptr,&acl,nullptr,
                       &descriptor)!=ERROR_SUCCESS)return denied;
    struct FreeDescriptor {PSECURITY_DESCRIPTOR p;~FreeDescriptor(){LocalFree(p);}} memory{descriptor};
    SECURITY_DESCRIPTOR_CONTROL control{};
    DWORD revision=0;
    if(!acl||!GetSecurityDescriptorControl(descriptor,&control,&revision)||!(control&SE_DACL_PRESENT))return denied;
    SECURITY_INFORMATION flags=DACL_SECURITY_INFORMATION;
    if(control&SE_DACL_PROTECTED)flags|=PROTECTED_DACL_SECURITY_INFORMATION;
    return SetSecurityInfo(output,SE_FILE_OBJECT,flags,nullptr,nullptr,acl,nullptr)==ERROR_SUCCESS?0:denied;
}
static U carryMetadata(const std::wstring& path,HANDLE input,const Info& info,
                       const std::wstring& staged,HANDLE output,bool replacing){
    DWORD features=0;
    if(!GetVolumeInformationByHandleW(input,nullptr,0,nullptr,nullptr,&features,nullptr,0))return denied;
    Info tmp{};
    if(!GetFileInformationByHandle(output,&tmp))return denied;
    if((info.dwFileAttributes&FILE_ATTRIBUTE_ENCRYPTED)&&!(tmp.dwFileAttributes&FILE_ATTRIBUTE_ENCRYPTED))return denied;
    if(features&FILE_NAMED_STREAMS)
        if(auto err=carryStreams(path,input,info,staged,output))return err;
    if(replacing){
        if(features&FILE_PERSISTENT_ACLS)
            if(auto err=carryPermissions(input,output))return err;
        FILE_BASIC_INFO basic{};
        std::memcpy(&basic.CreationTime,&info.ftCreationTime,sizeof(FILETIME));
        basic.FileAttributes=info.dwFileAttributes&(FILE_ATTRIBUTE_HIDDEN|FILE_ATTRIBUTE_ARCHIVE|FILE_ATTRIBUTE_NOT_CONTENT_INDEXED);
        if(!basic.FileAttributes)basic.FileAttributes=FILE_ATTRIBUTE_NORMAL;
        if(!SetFileInformationByHandle(output,FileBasicInfo,&basic,sizeof basic))return denied;
    }
    return FlushFileBuffers(output)?0:denied;
}
// Explorer copies do not pass through the UTF-8 editor. Stream the
// original bytes, including binary data, into a new exclusive sibling.
static U copyBytes(const Parents& source,const Parents& dest,const Version* expected){
    File input{CreateFileW(source.path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT|FILE_FLAG_SEQUENTIAL_SCAN,nullptr)};
    if(input.h==INVALID_HANDLE_VALUE)return lastFailure();
    Info info{};
    if(!Folder::valid(input.h,source.path,false,info)||info.nNumberOfLinks!=1)return denied;
    if(expected&&!sameFile(info,expected->info))return conflict;
    File tmp{INVALID_HANDLE_VALUE};
    std::wstring staged;
    if(auto err=newSibling(dest,tmp,staged,false))return err;
    Cleanup cleanup{tmp.h};
    if(auto err=streamBytes(input.h,tmp.h))return err;
    if(auto err=carryMetadata(source.path,input.h,info,staged,tmp.h,false))return err;
    if(!renameHandle(tmp.h,dest.path,false))return lastFailure();
    cleanup.committed=true;
    return 0;
}
static U publish(Parents& guard,Version& v,File& temp,const std::wstring& staged,Cleanup& cleanup){
    if(!FlushFileBuffers(temp.h))return denied;
    File old{INVALID_HANDLE_VALUE};
    if(auto err=unchanged(guard.path,v,old))return err;
    // Windows' ordinary replace requires closing the old object. Resolve
    // and verify it again just before committing, after all slow writes.
    if(v.present){
        Info check{};
        if(!GetFileInformationByHandle(old.h,&check))return denied;
        if(auto err=carryMetadata(guard.path,old.h,check,staged,temp.h,true))return err;
        File now{CreateFileW(guard.path.c_str(),FILE_READ_ATTRIBUTES,FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE,nullptr,
            OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr)};
        if(!Folder::valid(now.h,guard.path,false,check)||!sameFile(check,v.info)||check.nNumberOfLinks!=1)return conflict;
        CloseHandle(old.h);
        old.h=INVALID_HANDLE_VALUE;
    }
    if(!renameHandle(temp.h,guard.path,v.present))return lastFailure();
    cleanup.committed=true;guard.keep=true;
    v.present=true;
    if(!GetFileInformationByHandle(temp.h,&v.info))return denied;
    return 0;
}
static U store(const Grant& g,Version& v,std::string& data){
    if(!validUtf8(data))return invalid;
    if(v.bom)data.insert(0,"\xef\xbb\xbf");
    Parents guard;
    if(auto err=guard.resolve(g,v.relative,false,!v.present&&g.single.empty()))return err;
    File temp{INVALID_HANDLE_VALUE};
    std::wstring staged;
    if(auto err=newSibling(guard,temp,staged,v.present))return err;
    Cleanup cleanup{temp.h};
    for(size_t at=0;at<data.size();){
        DWORD n=DWORD(std::min<size_t>(block,data.size()-at)),written=0;
        if(!WriteFile(temp.h,data.data()+at,n,&written,nullptr)||written!=n)return denied;
        at+=n;
    }
    if(auto err=publish(guard,v,temp,staged,cleanup))return err;
    v.original=std::move(data);
    v.source.reset();
    return 0;
}
#include "windows-local-streams.hpp"

static std::string nameOf(const std::wstring& part){
    return Folder::utf8Name(part);
}


// A traversal keeps only the live ancestor chain. Moving between siblings
// releases the old suffix but never unpins or reopens their common parents.
struct IndexCursor {
    Parents guard;
    std::vector<size_t> ends;
    U enter(const Grant& g,const std::wstring& relative){
        if(ends.empty()){
            if(auto err=guard.resolve(g,L"",true))return err;
            ends.push_back(0);
        }
        const size_t base=g.root.size()+(g.root.back()!=L'\\');
        while(ends.size()>1){
            size_t n=ends.back();
            if(relative.size()>=n&&(relative.size()==n||relative[n]==L'\\')&&
                !relative.compare(0,n,guard.parent,base,n))break;
            CloseHandle(guard.dirs.back().h);
            guard.dirs.pop_back();
            ends.pop_back();
        }
        size_t n=ends.back();
        guard.parent.resize(n?base+n:g.root.size());
        while(n<relative.size()){
            auto next=relative.find(L'\\',n+1);
            n=next==relative.npos?relative.size():next;
            auto dir=child(g.root,relative.substr(0,n));
            if(auto err=guard.pin(dir,nullptr))return err;
            guard.parent=std::move(dir);
            ends.push_back(n);
        }
        return 0;
    }
};
// Workers read disjoint groups of consecutive directories. Only the calling
// thread advances the breadth-first queue and assigns JLD2 parent ordinals.
struct IndexScan {
    struct Directory {std::wstring relative;std::string prefix;U ordinal;};
    struct Child {std::wstring name;bool dir;U bytes;};
    struct Listing {std::vector<Child> children;U skipped=0;};
    const Grant& g;
    const std::atomic<bool>& cancelled;
    std::deque<Directory> todo;
    std::vector<Listing> batch;
    std::atomic<size_t> next{0};
    std::atomic<U> error{0};
    PTP_WORK work=nullptr;
    IndexScan(const Grant& root,const std::atomic<bool>& stop):g(root),cancelled(stop){}
    ~IndexScan(){if(work)CloseThreadpoolWork(work);}
    U list(IndexCursor& cursor,const Directory& current,Listing& out) const {
        if(auto err=cursor.enter(g,current.relative)){
            if(!current.ordinal)return err;
            ++out.skipped;return 0;
        }
        WIN32_FIND_DATAW item{};
        Folder::Search search{FindFirstFileExW(child(cursor.guard.parent,L"*").c_str(),FindExInfoBasic,&item,
            FindExSearchNameMatch,nullptr,0)};
        if(search.h==INVALID_HANDLE_VALUE){
            if(GetLastError()==ERROR_FILE_NOT_FOUND)return 0;
            if(!current.ordinal)return denied;
            ++out.skipped;return 0;
        }
        auto& children=out.children;
        do{
            if(cancelled.load(std::memory_order_relaxed))return denied;
            std::wstring name=item.cFileName;
            if(name==L"."||name==L"..")continue;
            bool directory=(item.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)!=0;
            if((item.dwFileAttributes&Folder::blocked)||!documentUi::sourcePart(name)||
                (directory&&(!_wcsicmp(name.c_str(),L".git")||!_wcsicmp(name.c_str(),L".hg")||
                !_wcsicmp(name.c_str(),L".svn")))){
                ++out.skipped;continue;
            }
            children.push_back({std::move(name),directory,item.nFileSizeHigh?0xffffffffu:U(item.nFileSizeLow)});
        }while(FindNextFileW(search.h,&item));
        if(GetLastError()!=ERROR_NO_MORE_FILES)return denied;
        std::sort(children.begin(),children.end(),[](const Child& a,const Child& b){
            if(a.dir!=b.dir)return a.dir;
            int order=_wcsicmp(a.name.c_str(),b.name.c_str());
            return order?order<0:a.name<b.name;
        });
        return 0;
    }
    static constexpr size_t group=8;
    void drain(IndexCursor& cursor){
        try{
            while(!error.load(std::memory_order_relaxed)){
                size_t start=next.fetch_add(group,std::memory_order_relaxed);
                if(start>=batch.size())return;
                size_t end=std::min(start+group,batch.size());
                for(size_t i=start;i<end;++i){
                    if(cancelled.load(std::memory_order_relaxed)){error=denied;return;}
                    if(auto err=list(cursor,todo[i],batch[i])){error=err;return;}
                }
            }
        }catch(const std::bad_alloc&){error=exhausted;}
        catch(...){error=denied;}
    }
    static void CALLBACK run(PTP_CALLBACK_INSTANCE,void* state,PTP_WORK){
        IndexCursor cursor;
        static_cast<IndexScan*>(state)->drain(cursor);
    }
    U read(IndexCursor& cursor){
        // Bound both outstanding I/O and speculative metadata. Narrow or
        // small trees run on the original background worker alone.
        batch.clear();
        batch.resize(std::min<size_t>(todo.size(),96));
        next=0;
        size_t helpers=std::min<size_t>(4,(batch.size()-1)/group);
        if(helpers&&!work)work=CreateThreadpoolWork(run,this,nullptr);
        if(work)for(size_t i=0;i<helpers;++i)SubmitThreadpoolWork(work);
        drain(cursor);
        // drain has claimed all remaining groups. Cancel any queued callbacks
        // and join the running ones before mutating either container.
        if(work&&helpers)WaitForThreadpoolWorkCallbacks(work,TRUE);
        return error.load();
    }
};
static U index(const Grant& g,std::string& data,const std::atomic<bool>& cancelled){
    if(!g.single.empty())return denied;
    std::string title=g.root.size()==7?std::string(1,char(g.root[4])):nameOf(g.root.substr(g.root.rfind(L'\\')+1));
    if(title.empty())return invalid;
    data="JLD2";Folder::number(data,0);Folder::number(data,0);
    Folder::number(data,U(title.size()));data+=title;
    IndexScan scan(g,cancelled);
    auto& todo=scan.todo;
    todo.push_back({L"","",0});
    U count=0,skipped=0;
    IndexCursor cursor;
    while(!todo.empty()){
        if(auto err=scan.read(cursor))return err;
        for(auto& list:scan.batch){
            auto current=std::move(todo.front());todo.pop_front();
            skipped+=list.skipped;
            for(auto& c:list.children){
                if(cancelled.load(std::memory_order_relaxed))return denied;
                auto part=nameOf(c.name);
                std::string path=current.prefix+part;
                if(part.empty()||path.size()>4096){++skipped;continue;}
                if(data.size()+path.size()+16>INT_MAX)return exhausted;
                Folder::number(data,current.ordinal);Folder::number(data,c.dir?1:0);
                Folder::number(data,c.dir?0:c.bytes);Folder::number(data,U(path.size()));data+=path;
                ++count;
                if(c.dir)todo.push_back({current.relative.empty()?c.name:current.relative+L"\\"+c.name,path+"/",count});
            }
        }
    }
    std::memcpy(data.data()+4,&count,4);
    std::memcpy(data.data()+8,&skipped,4);
    return 0;
}
// Enumerate a private root/identity snapshot. All grants, editor versions,
// transfers and calls into the JAL application stay on the window thread.
struct IndexJob {
    HWND hwnd;
    Grant root;
    U op,scope,tag,result=0;
    std::string bytes;
    PTP_WORK work=nullptr;
    std::atomic<bool> cancelled{false},ready{false};
    static void CALLBACK run(PTP_CALLBACK_INSTANCE,void* state,PTP_WORK){
        auto& job=*static_cast<IndexJob*>(state);
        try{job.result=index(job.root,job.bytes,job.cancelled);}
        catch(const std::bad_alloc&){job.result=exhausted;}
        catch(...){job.result=denied;}
        job.ready.store(true,std::memory_order_release);
        PostMessageW(job.hwnd,dispatch,0,0);
    }
    ~IndexJob(){
        if(work){
            cancelled.store(true,std::memory_order_relaxed);
            WaitForThreadpoolWorkCallbacks(work,TRUE);
            CloseThreadpoolWork(work);
        }
    }
};
static std::unique_ptr<IndexJob> indexing;
#include "windows-local-watch.hpp"

// A provisional watch spans the initial scan and any unsaved-work prompt.
// The previous workspace retains its active watch until the switch commits.
static std::unique_ptr<Watcher> pendingWatch;
static U startIndex(HWND hwnd,const Grant& g,U op,U scope,U tag){
    if(indexing||!g.single.empty())return denied;
    auto job=std::make_unique<IndexJob>();
    job->hwnd=hwnd;job->op=op;job->scope=scope;job->tag=tag;
    job->root.root=g.root;job->root.identity=g.identity;
    job->work=CreateThreadpoolWork(IndexJob::run,job.get(),nullptr);
    if(!job->work)return exhausted;
    if(op==openDirectory){
        auto next=std::make_unique<Watcher>(hwnd,scope);
        if(!next->start(g))next.reset();
        pendingWatch=std::move(next);
    }
    indexing=std::move(job);
    SubmitThreadpoolWork(indexing->work);
    return 0;
}
static U change(Grant& g,const Request& r,const std::wstring& src,U& version){
    if(!g.single.empty())return denied;
    if(r.op==createFile){
        Version v;v.relative=src;
        std::string empty;
        if(auto err=store(g,v,empty))return err;
        version=remember(g,std::move(v));
        return 0;
    }
    Parents source;
    if(auto err=source.resolve(g,src,false,r.op==createDirectory))return err;
    if(r.op==createDirectory){
        if(!CreateDirectoryW(source.path.c_str(),nullptr))return lastFailure();
        source.keep=true;
        return 0;
    }
    if(r.op!=renameItem&&r.op!=removeItem&&r.op!=copyFile)return invalid;
    std::wstring dest;
    Parents destination;
    if(r.op!=removeItem){
        if(!relative(r.data,dest))return invalid;
        if(auto err=destination.resolve(g,dest))return err;
    }
    if(r.version){
        auto it=g.versions.find(r.version);
        if(it==g.versions.end()||it->second.relative!=src)return conflict;
        File check{INVALID_HANDLE_VALUE};
        if(auto err=unchanged(source.path,it->second,check,r.op!=copyFile))return err;
    }
    if(r.op==copyFile)return copyBytes(source,destination,r.version?&g.versions.at(r.version):nullptr);
    File f{CreateFileW(source.path.c_str(),DELETE|FILE_READ_ATTRIBUTES,FILE_SHARE_READ,nullptr,
        OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT,nullptr)};
    if(f.h==INVALID_HANDLE_VALUE)return lastFailure();
    Info info{};
    if(!GetFileInformationByHandle(f.h,&info))return denied;
    bool dir=(info.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)!=0;
    if(!Folder::valid(f.h,source.path,dir,info)||(!dir&&info.nNumberOfLinks!=1))return denied;
    if(r.version&&!sameFile(g.versions.at(r.version).info,info))return conflict;
    if(r.op==removeItem){
        if(!disposeHandle(f.h))return lastFailure(); // non-empty folders fail
        g.latest.erase(src);
        for(auto i=g.versions.begin();i!=g.versions.end();)
            if(i->second.relative==src)i=g.versions.erase(i);else ++i;
        return 0;
    }
    if(!renameHandle(f.h,destination.path,false))return lastFailure();
    if(r.version&&!dir&&g.versions.at(r.version).source)
        g.versions.at(r.version).source->stamp=changeTime(f.h);
    g.latest.clear();
    for(auto& pair:g.versions){
        auto& name=pair.second.relative;
        if(name==src||(dir&&name.compare(0,src.size()+1,src+L"\\")==0))name=dest+name.substr(src.size());
        g.latest[name]=pair.first;
    }
    return 0;
}

static void reply(HWND hwnd,U op,U status,U scope,U version,U tag,U offset=0,U total=0,
                  const char* bytes=nullptr,U n=0){
    if(!IsWindow(hwnd)||!scene.app.localReply(op,status,scope,version,tag,offset,total,bytes,n))return;
    render(hwnd,24,int(op),int(status));
}
static void piece(HWND hwnd){
    U n=std::min(block,io.total-io.offset);
    reply(hwnd,io.op,0,io.scope,io.version,io.tag,io.offset,io.total,io.bytes.data()+io.offset,n);
    io.offset+=n;
    if(io.offset==io.total)io=Transfer{};
}
static void deliver(HWND hwnd,U op,U scope,U version,U tag,std::string data){
    io={op,scope,version,tag,0,U(data.size()),{},std::move(data)};
    piece(hwnd);
}
static U execute(HWND hwnd,const Request& r){
    if(r.op==release||r.op==retain){
        for(auto i=grants.begin();i!=grants.end();){
            if((i->first==r.scope)==(r.op==release)){revokeStreams(i->first);i=grants.erase(i);}
            else ++i;
        }
        if(!grants.count(io.scope))io=Transfer{};
        if(watcher&&!grants.count(watcher->scope))stopWatch(hwnd);
        if(pendingWatch&&!grants.count(pendingWatch->scope))pendingWatch.reset();
        return 0;
    }
    auto found=grants.find(r.scope);
    if(found==grants.end())return denied;
    auto& g=found->second;
    if(r.op>=watchStart&&r.op<=watchStop){
        if(!g.single.empty()||!r.path.empty()||!r.data.empty()||r.version||r.offset||r.total)return invalid;
        if(r.op==watchStop){
            if(watcher&&watcher->scope==r.scope)stopWatch(hwnd);
            if(pendingWatch&&pendingWatch->scope==r.scope)pendingWatch.reset();
            reply(hwnd,r.op,0,r.scope,0,r.tag);
            return 0;
        }
        if(r.op==watchStart){
            if(pendingWatch&&pendingWatch->scope==r.scope){
                Parents guard;
                if(auto err=guard.resolve(g,L"",true)){pendingWatch.reset();return err;}
                stopWatch(hwnd);
                watcher=std::move(pendingWatch);
                // The wait callback may have run before adoption. Consume
                // that completion now. Only a change or overflow needs a list.
                watcher->completed();
                watcher->overflow=true; // initial version check
            }else{
                auto next=std::make_unique<Watcher>(hwnd,r.scope);
                if(!next->start(g))return denied;
                stopWatch(hwnd);
                watcher=std::move(next);
                watcher->rescan();
            }
        }
        if(!watcher||watcher->scope!=r.scope)return denied;
        std::string data;
        watcher->changes(g,data);
        if(watcher->failed)stopWatch(hwnd);
        deliver(hwnd,r.op,r.scope,0,r.tag,std::move(data));
        return 0;
    }
    if(r.op==keepVersions){
        if(!g.single.empty()||!r.path.empty()||r.data.size()%sizeof(U)||r.total!=r.data.size())return invalid;
        std::vector<U> keep(r.data.size()/sizeof(U));
        if(!keep.empty())std::memcpy(keep.data(),r.data.data(),r.data.size());
        std::sort(keep.begin(),keep.end());
        for(auto it=g.versions.begin();it!=g.versions.end();){
            // A synchronous stream commit can overtake this posted
            // request. Its new key did not exist when the list was made.
            if(U(r.version-it->first)>=0x80000000u||
               std::binary_search(keep.begin(),keep.end(),it->first)){++it;continue;}
            auto p=g.latest.find(it->second.relative);
            if(p!=g.latest.end()&&p->second==it->first)g.latest.erase(p);
            it=g.versions.erase(it);
        }
        return 0;
    }
    if(r.op==more){
        if(!io.op||io.op==writeFile||io.scope!=r.scope||io.version!=r.version||
            io.offset!=r.offset||io.tag!=r.tag||io.total!=r.total)return invalid;
        piece(hwnd);return 0;
    }
    if(r.op==refresh)return startIndex(hwnd,g,r.op,r.scope,r.tag);
    if(r.op==readBatch){
        std::string docs;
        if(auto err=batch(g,r,docs))return err;
        deliver(hwnd,r.op,r.scope,0,r.tag,std::move(docs));
        return 0;
    }
    std::wstring name=g.single;
    if(name.empty()?!relative(r.path,name):!r.path.empty())return denied;
    if(r.op==readFile){
        Version v;v.relative=name;
        if(auto err=read(g,v,r.total?r.total:INT_MAX,true))return err;
        auto data=v.source?std::string{}:v.original.substr(v.bom?3:0);
        U key=remember(g,std::move(v));
        deliver(hwnd,r.op,r.scope,key,r.tag,std::move(data));
        return 0;
    }
    if(r.op==writeFile){
        auto base=g.versions.find(r.version);
        if(base==g.versions.end()||base->second.relative!=name)return conflict;
        if(!r.offset)io={r.op,r.scope,r.version,r.tag,0,r.total,r.path,{}};
        if(io.op!=r.op||io.scope!=r.scope||io.version!=r.version||io.tag!=r.tag||io.path!=r.path||
            io.offset!=r.offset||io.total!=r.total||r.offset>r.total||r.total>INT_MAX||
            r.data.size()!=std::min(block,r.total-r.offset))return invalid;
        io.bytes+=r.data;io.offset+=U(r.data.size());
        if(io.offset<io.total){
            reply(hwnd,r.op,writing,r.scope,r.version,r.tag,io.offset,io.total);
            return 0;
        }
        std::string bytes=std::move(io.bytes);
        io=Transfer{};
        if(auto err=store(g,base->second,bytes))return err;
        // Never acknowledge a second write carrying an earlier version.
        U key=fresh();
        g.latest[name]=key;
        base->second.external=false;
        g.versions.emplace(key,std::move(base->second));
        g.versions.erase(base);
        reply(hwnd,r.op,0,r.scope,key,r.tag);return 0;
    }
    U version=0;
    if(auto err=change(g,r,name,version))return err;
    reply(hwnd,r.op,0,r.scope,version,r.tag);return 0;
}
static U pick(HWND hwnd,U op,U id,const std::wstring& suggestion,U preferred=0,U budget=INT_MAX,bool reuse=false,U origin=0);
static void enqueue(HWND hwnd,U kind){
    auto& local=scene.app.local;
    if(local.op>=openDirectory&&local.op<=pickSave&&kind!=6&&kind!=10&&kind!=2&&kind!=12)
        local.offset=1; // reject picker requests from non-interactive frames
    // keepVersions has no user-supplied version. Capture the latest
    // issued key so a delayed collection cannot invalidate a newer save.
    if(local.op==keepVersions)local.version=serial;
    queue.push_back(std::move(local));
    local={};
    if(queue.size()==1&&!PostMessageW(hwnd,dispatch,0,0))throw E_FAIL;
}
static void process(HWND hwnd){
    if(selecting||IsIconic(hwnd))return;
    if(indexing){
        if(!indexing->ready.load(std::memory_order_acquire))return;
        auto job=std::move(indexing);
        if(job->op==openDirectory){
            if(!job->result){
                try{grants.emplace(job->scope,std::move(job->root));}
                catch(const std::bad_alloc&){job->result=exhausted;}
            }
            if(job->result)pendingWatch.reset();
        }
        selected={job->op,job->result,job->scope,0,job->tag,std::move(job->bytes)};
    }
    // An owner dialog can restore focus after a button's BN_CLICKED.
    // Complete picker jobs on a fresh dispatch, like subsequent blocks.
    if(selected.op){
        auto s=std::move(selected);selected={};
        if(s.status)reply(hwnd,s.op,s.status,s.op==refresh?s.scope:0,0,s.tag);
        else deliver(hwnd,s.op,s.scope,s.version,s.tag,std::move(s.data));
        if(!queue.empty())PostMessageW(hwnd,dispatch,0,0);
        return;
    }
    if(queue.empty())return;
    auto r=std::move(queue.front());queue.pop_front();
    U err=0;
    try{
        if(r.op>=openDirectory&&r.op<=pickSave){
            if(r.offset||documentUi::busy||!r.total||!validUtf8(r.path)||r.path.size()>1024)err=denied;
            else{
                struct PickerGuard {PickerGuard(){selecting=true;} ~PickerGuard(){selecting=false;}} busy;
                err=pick(hwnd,r.op,r.tag,wide(r.path),r.scope,r.total,true,r.version);
                if(!err&&IsWindow(hwnd))PostMessageW(hwnd,dispatch,0,0);
            }
        }else err=execute(hwnd,r);
    }
    catch(const std::bad_alloc&){err=exhausted;}
    catch(HRESULT){err=denied;}
    if(err){
        io=Transfer{};
        reply(hwnd,r.op,err,r.scope,r.version,r.tag);
    }
    // A dispatch can be consumed while an index job is pending. Continue
    // draining the queue after each completed request, including failures.
    if(!indexing&&!queue.empty())PostMessageW(hwnd,dispatch,0,0);
}
// Synchronous commands (including accessibility and keyboard dispatch)
// can precede an already posted read completion. Finish only queued
// read-only requests here. A picker, write, search batch or close must
// still go through its own dispatch and user-activation checks.
static void beforeInput(HWND hwnd){
    static bool servicing=false;
    if(servicing||selecting||selected.op||IsIconic(hwnd))return;
    if(indexing&&(indexing->op!=refresh||!indexing->ready.load(std::memory_order_acquire)))return;
    if(!indexing&&queue.empty())return;
    struct Guard {Guard(){servicing=true;} ~Guard(){servicing=false;}} guard;
    if(indexing)process(hwnd); // consume a ready refresh without waiting for I/O
    // Bound nested work even if a client requests another read forever.
    for(unsigned step=0;step<512&&!queue.empty()&&IsWindow(hwnd)&&!IsIconic(hwnd);++step){
        const auto& r=queue.front();
        U op=r.op==more?io.op:r.op;
        if(op!=watchStart&&op!=watchChanges&&op!=watchStop&&
           !(watcher&&r.scope==watcher->scope&&(op==readFile||op==refresh)))break;
        process(hwnd);
        if(selecting||indexing||selected.op)break;
    }
}
static U pick(HWND hwnd,U op,U id,const std::wstring& suggestion,U preferred,U budget,bool reuse,U origin){
    bool folder=op==openDirectory;
    documentUi::Job j{id,documentUi::sourceFile};
    j.local=true;j.writing=op==pickSave;j.suggestedName=suggestion;
    auto directory=grants.find(preferred);
    if(directory!=grants.end()&&directory->second.single.empty())
        j.initialDirectory=directory->second.root.substr(4);
    U status=folder?documentUi::selectFolder(hwnd,j.path,true):documentUi::selectPath(hwnd,j);
    if(status||!IsWindow(hwnd))return status;
    Grant g;
    if(auto err=grant(g,j.path,folder))return err;
    if(folder)return startIndex(hwnd,g,op,fresh(),id);
    std::string bytes;
    U key=0,scope=0;
    {
        Grant* target=&g;
        Version v;v.relative=g.single;
        bytes=nameOf(g.single);
        if(bytes.empty())return invalid;
        // An explicit selection inside the active directory should refer
        // to its existing editor identity, including nested files.
        if(directory!=grants.end()&&directory->second.single.empty()){
            const auto& root=directory->second.root;
            auto prefix=root+(root.back()==L'\\'?L"":L"\\");
            auto absolute=child(g.root,g.single);
            if(absolute.size()>prefix.size()&&!_wcsnicmp(absolute.c_str(),prefix.c_str(),prefix.size())){
                auto relativeName=absolute.substr(prefix.size());
                auto path=nameOf(relativeName);
                std::replace(path.begin(),path.end(),'\\','/');
                std::wstring checked;
                if(!path.empty()&&path.size()<=1023&&relative(path,checked)){
                    scope=preferred;target=&directory->second;
                    v.relative=std::move(checked);bytes=std::move(path);
                }
            }
        }
        if(!scope&&reuse){
            // A folder need not be open to reuse a single-file grant.
            for(auto& pair:grants){
                auto& single=pair.second;
                if(single.single.empty()||!sameFile(single.identity,g.identity)||
                    _wcsicmp(single.single.c_str(),g.single.c_str()))continue;
                scope=pair.first;target=&single;v.relative=single.single;break;
            }
        }
        auto err=read(*target,v,budget,true);
        if(err&&!(j.writing&&err==missing))return err;
        if(err==missing&&origin){
            // The caller cannot grant, redirect or replace a file using
            // origin. Only its UTF-8 signature is copied to a new file.
            for(const auto& pair:grants){
                auto source=pair.second.versions.find(origin);
                if(source!=pair.second.versions.end()){v.bom=source->second.bom;break;}
            }
        }
        bytes+='\0';
        if(!j.writing&&!v.source)bytes+=v.original.substr(v.bom?3:0);
        key=remember(*target,std::move(v));
    }
    if(!scope){scope=fresh();grants.emplace(scope,std::move(g));}
    selected={op,0,scope,key,id,std::move(bytes)};
    return 0;
}
static bool activate(HWND hwnd,const ui::Control& c){
    if(!(c.flags&128))return false;
    U op=0;
    if(c.role==14&&c.value=="local-folder")op=openDirectory;
    if(c.role==14&&c.value=="local-file")op=openSingle;
    if(c.role==15&&c.value.size()<=1035&&!c.value.compare(0,11,"local-save:"))op=pickSave;
    if(!op)return false;
    if(documentUi::busy||selecting||indexing||selected.op||!scene.app.localAvailable())return true;
    U id=c.id,status=0; // copying is essential: picker focus can rebuild controls
    selecting=true;
    try{status=pick(hwnd,op,id,op==pickSave?wide(c.value.substr(11)):std::wstring{});}
    catch(const std::bad_alloc&){status=exhausted;}
    catch(HRESULT){status=denied;}
    selecting=false;
    if(status)selected={op,status,0,0,id,{}};
    if(IsWindow(hwnd)&&!PostMessageW(hwnd,dispatch,0,0))throw E_FAIL;
    return true;
}
}
