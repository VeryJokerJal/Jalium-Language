// Included inside documentUi. Only the shell picker supplies a root. Names,
// local handles and COM objects do not survive this one-shot snapshot.
struct FolderSnapshot {
    std::string& bytes;
    U count=0,skipped=0,visited=0;
    struct File {
        HANDLE h;
        ~File(){if(h!=INVALID_HANDLE_VALUE)CloseHandle(h);}
    };
    struct Search {
        HANDLE h;
        ~Search(){if(h!=INVALID_HANDLE_VALUE)FindClose(h);}
    };
    static constexpr DWORD blocked=FILE_ATTRIBUTE_SYSTEM|FILE_ATTRIBUTE_REPARSE_POINT|FILE_ATTRIBUTE_OFFLINE;
    static bool ignored(const std::wstring& name){
        static const wchar_t* const excluded[]={L"node_modules",L"build",L"dist",L"target",L"__pycache__",L"out",L"obj",L"bin"};
        if(name.front()==L'.'&&_wcsicmp(name.c_str(),L".vscode")&&_wcsicmp(name.c_str(),L".github"))return true;
        for(auto part:excluded)if(!_wcsicmp(name.c_str(),part))return true;
        return false;
    }
    static std::string utf8Name(const std::wstring& name){
        char b[1024];
        int n=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,name.data(),int(name.size()),b,sizeof b,nullptr,nullptr);
        return std::string(b,n);
    }
    static void number(std::string& dst,U v){
        for(U i=0;i<4;i++)dst+=char(v>>(8*i));
    }
    // Keep every ancestor open without FILE_SHARE_DELETE during traversal.
    // Verify the final path of the very handle used for reads, including
    // the selected root, before accessing the contents of any entry.
    static bool valid(HANDLE h,const std::wstring& path,bool folder,BY_HANDLE_FILE_INFORMATION& info){
        if(h==INVALID_HANDLE_VALUE||GetFileType(h)!=FILE_TYPE_DISK||!GetFileInformationByHandle(h,&info)||
           (info.dwFileAttributes&blocked)||bool(info.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)!=folder)return false;
        std::vector<wchar_t> canonical(path.size()+1);
        auto n=GetFinalPathNameByHandleW(h,canonical.data(),DWORD(canonical.size()),FILE_NAME_NORMALIZED|VOLUME_NAME_DOS);
        return n==path.size()&&!_wcsicmp(path.c_str(),canonical.data());
    }
    U entry(const std::string& name,const std::string* data){
        if(count>=512||bytes.size()+8+name.size()+(data?data->size():0)>maxBytes)return 75;
        number(bytes,U(name.size()));number(bytes,data?U(data->size()):0xffffffffu);
        bytes+=name;
        if(data)bytes+=*data;
        count++;
        return 0;
    }
    U read(const std::wstring& path,const std::string& name){
        File file{CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,
            FILE_FLAG_OPEN_REPARSE_POINT|FILE_FLAG_SEQUENTIAL_SCAN,nullptr)};
        BY_HANDLE_FILE_INFORMATION info{};
        if(!valid(file.h,path,false,info)||info.nNumberOfLinks!=1||
            info.nFileSizeHigh||info.nFileSizeLow>(1u<<20)){skipped++;return 0;}
        std::string data(info.nFileSizeLow,0);
        DWORD got=0;
        if(!ReadFile(file.h,data.data(),DWORD(data.size()),&got,nullptr)||got!=data.size()||!sourceText(data)){
            skipped++;return 0;
        }
        return entry(name,&data);
    }
    U walk(const std::wstring& path,const std::string& relative,U depth){
        if(depth>32)return 75;
        File directory{CreateFileW(path.c_str(),FILE_LIST_DIRECTORY|FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT,nullptr)};
        BY_HANDLE_FILE_INFORMATION info{};
        if(!valid(directory.h,path,true,info)){
            if(!depth)return 2;
            skipped++;return 0;
        }
        WIN32_FIND_DATAW item{};
        Search search{FindFirstFileExW((path+L"\\*").c_str(),FindExInfoBasic,&item,FindExSearchNameMatch,nullptr,0)};
        if(search.h==INVALID_HANDLE_VALUE&&GetLastError()!=ERROR_FILE_NOT_FOUND){
            if(!depth)return 2;
            skipped++;return 0;
        }
        if(depth&&entry(relative,nullptr))return 75;
        if(search.h==INVALID_HANDLE_VALUE)return 0;
        struct Child {std::wstring name;bool directory;};
        std::vector<Child> children;
        do{
            const std::wstring name=item.cFileName;
            if(name==L"."||name==L"..")continue;
            if(++visited>8192)return 75;
            bool folder=(item.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)!=0;
            if((item.dwFileAttributes&blocked)||!sourcePart(name)||(folder?ignored(name):!sourceName(name))){
                skipped++;continue;
            }
            children.push_back({name,folder});
        }while(FindNextFileW(search.h,&item));
        if(GetLastError()!=ERROR_NO_MORE_FILES)return 2;
        std::sort(children.begin(),children.end(),[](const Child& a,const Child& b){
            if(a.directory!=b.directory)return a.directory;
            int order=_wcsicmp(a.name.c_str(),b.name.c_str());
            return order?order<0:a.name<b.name;
        });
        for(auto& child:children){
            auto part=utf8Name(child.name);
            auto name=relative.empty()?part:relative+"/"+part;
            if(part.empty()||name.size()>1024){skipped++;continue;}
            auto full=path+L"\\"+child.name;
            U status=child.directory?walk(full,name,depth+1):read(full,name);
            if(status)return status;
        }
        return 0;
    }
    U capture(const std::wstring& path){
        if(path.size()<4||path[1]!=L':'||path[2]!=L'\\'||path.find(L':',2)!=path.npos)return 2;
        auto drive=GetDriveTypeW(path.substr(0,3).c_str());
        if(drive!=DRIVE_FIXED&&drive!=DRIVE_REMOVABLE&&drive!=DRIVE_RAMDISK&&drive!=DRIVE_CDROM)return 2;
        auto root=path.substr(path.rfind(L'\\')+1);
        auto title=utf8Name(root);
        if(!sourcePart(root)||title.empty())return 65;
        bytes="JFD1";number(bytes,0);number(bytes,0);number(bytes,U(title.size()));bytes+=title;
        U status=walk(L"\\\\?\\"+path,"",0);
        if(status)return status;
        std::memcpy(bytes.data()+4,&count,4);
        std::memcpy(bytes.data()+8,&skipped,4);
        return 0;
    }
};
static U selectFolder(HWND owner,std::wstring& path,bool live){
    if(FAILED(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED)))return 2;
    struct Apartment {~Apartment(){CoUninitialize();}} apartment;
    ComPtr<IFileOpenDialog> picker;
    if(FAILED(CoCreateInstance(CLSID_FileOpenDialog,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&picker))))return 2;
    FILEOPENDIALOGOPTIONS flags{};
    if(FAILED(picker->GetOptions(&flags))||FAILED(picker->SetOptions(flags|FOS_PICKFOLDERS|
        FOS_FORCEFILESYSTEM|FOS_PATHMUSTEXIST|FOS_NOCHANGEDIR|FOS_DONTADDTORECENT|FOS_NODEREFERENCELINKS)))return 2;
    picker->SetTitle(live?localized(L"打开本地文件夹（允许读取和保存更改）",L"Open local folder (allow reading and saving changes)"):
        localized(L"打开文件夹中的源代码与文本副本",L"Open a copy of the source and text files in a folder"));
    auto hr=picker->Show(owner);
    if(hr==HRESULT_FROM_WIN32(ERROR_CANCELLED))return 1;
    ComPtr<IShellItem> selected;
    if(FAILED(hr)||FAILED(picker->GetResult(&selected)))return 2;
    PWSTR selectedName=nullptr;
    if(FAILED(selected->GetDisplayName(SIGDN_FILESYSPATH,&selectedName)))return 2;
    path=selectedName;
    CoTaskMemFree(selectedName);
    return 0;
}
static U pickFolder(HWND owner,std::string& bytes){
    std::wstring path;
    auto status=selectFolder(owner,path,false);
    return status?status:FolderSnapshot{bytes}.capture(path);
}
