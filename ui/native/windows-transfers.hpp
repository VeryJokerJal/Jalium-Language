// A document job owns one user-selected filename or one clipboard snapshot.
// Frame input cannot select a path, change the format or start another job.
namespace documentUi {
constexpr UINT nextBlock=WM_APP+26;
constexpr U maxBytes=16u<<20;
constexpr U transferred=100;
constexpr U sourceFile=8,folderTree=9,zipArchive=10;
constexpr const wchar_t* extensions[]={L".txt",L".csv",L".tsv",L".json",L".xlsx"};
struct Job {
    U id{},type{},offset{};
    bool writing=false;
    std::wstring path;
    std::string data;
    std::wstring suggestedName;
    bool local=false;
    std::wstring initialDirectory;
};
static Job job;
static bool busy=false,closeAfterTransfer=false;
// Only local text and source formats. The caller cannot supply a directory,
// a file handle, or an extension filter. Do not pass a path back to a scene.
static bool sourcePart(const std::wstring& name){
    if(name.empty()||name.size()>255||name.back()==L' '||name.back()==L'.'||
       name.find_first_of(L"\\/:*?\"<>|")!=name.npos)return false;
    for(auto c:name)if(c<32)return false;
    auto stem=name.substr(0,name.find(L'.'));
    while(!stem.empty()&&stem.back()==L' ')stem.pop_back();
    for(auto& c:stem)if(c>=L'a'&&c<=L'z')c-=32;
    if(stem==L"CON"||stem==L"NUL"||stem==L"PRN"||stem==L"AUX"||
       stem==L"CONIN$"||stem==L"CONOUT$")return false;
    if(stem.size()==4&&(stem.substr(0,3)==L"COM"||stem.substr(0,3)==L"LPT")&&
       std::wstring(L"0123456789\u00b9\u00b2\u00b3").find(stem[3])!=stem.npos)return false;
    return true;
}
static bool sourceName(const std::wstring& name){
    if(!sourcePart(name))return false;
    auto dot=name.rfind(L'.');
    if(dot==name.npos)return false;
    static const wchar_t* const types[]={L".jal",L".jalproj",L".jalxaml",L".txt",L".md",L".json",
        L".jsonc",L".code-snippets",L".js",L".jsx",L".mjs",L".ts",L".tsx",L".py",L".css",L".html",
        L".cs",L".h",L".c",L".hpp",L".cpp",L".go",L".rs",L".java",L".xml",L".toml",L".ini",L".sql",
        L".yaml",L".yml",L".log",L".csv",L".tsv",L".gitignore",L".gitattributes",L".editorconfig"};
    for(auto ext:types)if(!_wcsicmp(name.c_str()+dot,ext))return true;
    return false;
}
static bool sourceText(const std::string& data){
    return data.empty()||(data.size()<=maxBytes&&data.find('\0')==data.npos&&
        MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,data.data(),int(data.size()),nullptr,0)>0);
}
#include "windows-folders.hpp"
static U selectPath(HWND owner,Job& j){
    static auto open=videoUi::load<decltype(&GetOpenFileNameW)>(L"comdlg32.dll","GetOpenFileNameW");
    static auto save=videoUi::load<decltype(&GetSaveFileNameW)>(L"comdlg32.dll","GetSaveFileNameW");
    static auto error=videoUi::load<decltype(&CommDlgExtendedError)>(L"comdlg32.dll","CommDlgExtendedError");
    std::vector<wchar_t> name(32768);
    OPENFILENAMEW dlg{};
    dlg.lStructSize=sizeof(dlg);dlg.hwndOwner=owner;
    dlg.lpstrFile=name.data();dlg.nMaxFile=DWORD(name.size());
    if(j.local&&!j.initialDirectory.empty())dlg.lpstrInitialDir=j.initialDirectory.c_str();
    dlg.lpstrTitle=j.writing?localized(L"保存文件",L"Save file"):localized(L"打开文件",L"Open file");
    const wchar_t* filters[]={L"UTF-8 (*.txt)\0*.txt\0",L"CSV (*.csv)\0*.csv\0",L"TSV (*.tsv)\0*.tsv\0",
        L"JSON (*.json)\0*.json\0",L"Excel (*.xlsx)\0*.xlsx\0",L"CSV, TSV, JSON, Excel\0*.csv;*.tsv;*.json;*.xlsx\0"};
    bool any=j.type==7;
    if(j.type==zipArchive){
        dlg.lpstrFilter=L"ZIP (*.zip)\0*.zip\0";
        dlg.lpstrDefExt=L"zip";
        if(j.writing)swprintf(name.data(),name.size(),L"Jalium.zip");
    }else if(j.type==sourceFile){
        dlg.lpstrFilter=L"UTF-8 source / text\0*.jal;*.jalproj;*.jalxaml;*.txt;*.md;*.json;*.jsonc;*.code-snippets;*.js;*.jsx;*.mjs;*.ts;*.tsx;*.py;*.css;*.html;*.cs;*.h;*.c;*.hpp;*.cpp;*.go;*.rs;*.java;*.xml;*.toml;*.ini;*.sql;*.yaml;*.yml;*.log;*.csv;*.tsv;.gitignore;.gitattributes;.editorconfig\0"
            L"Jalium\0*.jal;*.jalproj;*.jalxaml\0";
        if(j.local)dlg.lpstrFilter=L"UTF-8 / All files\0*.*\0";
        if(j.writing){
            auto& suggestion=j.suggestedName;
            if(!(j.local?sourcePart(suggestion):sourceName(suggestion)))suggestion=L"Untitled.txt";
            std::copy(suggestion.begin(),suggestion.end(),name.begin());
            if(!j.local)dlg.lpstrDefExt=suggestion.c_str()+suggestion.rfind(L'.')+1;
        }
    }else{
        dlg.lpstrFilter=filters[any?5:j.type];
        if(!any)dlg.lpstrDefExt=extensions[j.type]+1;
        if(j.writing)swprintf(name.data(),name.size(),L"Jalium%ls",extensions[j.type]);
    }
    dlg.Flags=OFN_EXPLORER|OFN_NOCHANGEDIR|OFN_DONTADDTORECENT|OFN_PATHMUSTEXIST|
        OFN_HIDEREADONLY|OFN_NONETWORKBUTTON|OFN_NODEREFERENCELINKS|
        (j.writing?OFN_OVERWRITEPROMPT:OFN_FILEMUSTEXIST);
    if(!(j.writing?save(&dlg):open(&dlg)))return error()?2:1;
    const auto& path=j.path=name.data();
    if(path.size()<5||path[1]!=L':'||path[2]!=L'\\'||path.find(L':',2)!=path.npos)return 2;
    auto drive=GetDriveTypeW(path.substr(0,3).c_str());
    if(drive!=DRIVE_FIXED&&drive!=DRIVE_REMOVABLE&&drive!=DRIVE_RAMDISK&&drive!=DRIVE_CDROM)return 2;
    if(j.type==sourceFile){
        auto part=path.substr(path.rfind(L'\\')+1);
        return (j.local?sourcePart(part):sourceName(part))?0:65;
    }
    auto dot=path.find_last_of(L'.');
    if(j.type==zipArchive)return dot!=path.npos&&!_wcsicmp(path.c_str()+dot,L".zip")?0:65;
    if(dot!=path.npos)for(U i=0;i<=4;i++){
        if((any?i>0:i==j.type)&&!_wcsicmp(path.c_str()+dot,extensions[i])){j.type=i;return 0;}
    }
    return 65;
}
static U load(Job& j){
    HANDLE h=CreateFileW(j.path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT|FILE_FLAG_SEQUENTIAL_SCAN,nullptr);
    if(h==INVALID_HANDLE_VALUE)return 2;
    BY_HANDLE_FILE_INFORMATION info{};
    U status=2;
    if(GetFileType(h)==FILE_TYPE_DISK&&GetFileInformationByHandle(h,&info)&&
       !(info.dwFileAttributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT))){
        const U size=info.nFileSizeLow;
        if(info.nFileSizeHigh||size>(j.type?maxBytes:4099))status=75;
        else{
            j.data.resize(size);
            DWORD count=0;
            if(ReadFile(h,j.data.data(),size,&count,nullptr)&&count==size)status=0;
        }
    }
    CloseHandle(h);
    if(!status&&j.type==sourceFile){
        if(!sourceText(j.data))return 65;
        auto name=j.path.substr(j.path.rfind(L'\\')+1);
        char bytes[256];
        int n=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,name.c_str(),-1,bytes,sizeof bytes,nullptr,nullptr);
        if(n<=1||j.data.size()+n>maxBytes)return 75;
        j.data.insert(0,bytes,size_t(n));
    }
    if(!status&&!j.type){
        if(j.data.compare(0,3,"\xef\xbb\xbf")==0)j.data.erase(0,3);
        if(j.data.size()>4096)return 75;
        if(j.data.find('\0')!=j.data.npos||(!j.data.empty()&&
           !MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,j.data.data(),int(j.data.size()),nullptr,0)))return 65;
    }
    return status;
}
static U store(const Job& j){
    if(j.type==sourceFile&&!sourceText(j.data))return 65;
    // Never truncate a previous document when encoding or writing fails.
    std::wstring temp;
    HANDLE file=INVALID_HANDLE_VALUE;
    for(int i=0;i<10&&file==INVALID_HANDLE_VALUE;++i){
        temp=j.path+L".jal-"+std::to_wstring(GetCurrentProcessId())+L"-"+std::to_wstring(GetTickCount64()+i);
        file=CreateFileW(temp.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
        if(file==INVALID_HANDLE_VALUE&&GetLastError()!=ERROR_FILE_EXISTS)return 2;
    }
    if(file==INVALID_HANDLE_VALUE)return 2;
    DWORD count=0;
    bool ok=WriteFile(file,j.data.data(),DWORD(j.data.size()),&count,nullptr)&&count==j.data.size()&&FlushFileBuffers(file);
    CloseHandle(file);
    if(ok&&MoveFileExW(temp.c_str(),j.path.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))return 0;
    DeleteFileW(temp.c_str());
    return 2;
}
static U readClipboard(HWND hwnd,std::string& data){
    if(!OpenClipboard(hwnd))return 2;
    U status=2;
    HANDLE h=GetClipboardData(CF_UNICODETEXT);
    if(h){
        SIZE_T limit=GlobalSize(h)/sizeof(wchar_t);
        auto s=static_cast<const wchar_t*>(GlobalLock(h));
        if(s){
            size_t length=0;
            while(length<limit&&length<=maxBytes&&s[length])++length;
            if(length>maxBytes)status=75;
            else if(length<limit){
                int bytes=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,s,int(length),nullptr,0,nullptr,nullptr);
                if(bytes>int(maxBytes))status=75;
                else if(bytes>0){
                    data.resize(bytes);
                    if(WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,s,int(length),data.data(),bytes,nullptr,nullptr))status=0;
                }else status=65;
            }
            GlobalUnlock(h);
        }
    }
    CloseClipboard();
    return status;
}
static U writeClipboard(HWND hwnd,const std::string& data){
    if(data.find('\0')!=data.npos||data.empty())return 65;
    int n=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,data.c_str(),-1,nullptr,0);
    if(!n)return 65;
    HGLOBAL h=GlobalAlloc(GMEM_MOVEABLE,n*sizeof(wchar_t));
    if(!h)return 2;
    auto p=static_cast<wchar_t*>(GlobalLock(h));
    if(p){
        int length=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,data.c_str(),-1,p,n);
        GlobalUnlock(h);
        if(length&&OpenClipboard(hwnd)){
            bool ok=EmptyClipboard()&&SetClipboardData(CF_UNICODETEXT,h);
            CloseClipboard();
            if(ok)return 0;
        }
    }
    GlobalFree(h);
    return 2;
}
static void finish(HWND hwnd,U status){
    U id=job.id;
    job=Job{};busy=false;
    if(status!=transferred&&IsWindow(hwnd))render(hwnd,21,id,status);
    if(closeAfterTransfer){
        closeAfterTransfer=false;
        if(IsWindow(hwnd))PostMessageW(hwnd,WM_CLOSE,0,0);
    }
}
static void advance(HWND hwnd){
    if(!busy||!job.id)return;
    const U x=0x80000000u|(job.type<<16)|job.id;
    if(IsIconic(hwnd)){finish(hwnd,1);return;}
    if(job.writing){
        scene.app.accepted=false;
        render(hwnd,21,int(x),job.offset);
        auto& data=scene.app.block;
        if(!scene.app.accepted||(!scene.app.blockEnd&&data.size()!=4096)||data.size()>maxBytes-job.offset){
            finish(hwnd,75);return;
        }
        job.data.append(data);
        job.offset=U(job.data.size());
        if(scene.app.blockEnd){
            finish(hwnd,(job.type==5||job.type==6)?writeClipboard(hwnd,job.data):store(job));
            return;
        }
    }else{
        U n=std::min(4096u,U(job.data.size())-job.offset);
        bool last=job.offset+n==job.data.size();
        scene.app.accepted=false;
        render(hwnd,20,int(x|(last?0x40000000u:0)),job.offset,job.data.substr(job.offset,n));
        if(!scene.app.accepted||last){finish(hwnd,scene.app.accepted?transferred:75);return;}
        job.offset+=n;
    }
    if(!PostMessageW(hwnd,nextBlock,0,0))finish(hwnd,2);
}
static void start(HWND hwnd,Job j){
    if(busy||!j.id||IsIconic(hwnd))return;
    busy=true;
    U status=0;
    try{
        if(j.type==5||j.type==6){
            if(!j.writing)status=readClipboard(hwnd,j.data);
        }else if(j.type==folderTree){
            status=pickFolder(hwnd,j.data);
        }else{
            status=selectPath(hwnd,j);
            if(!status&&!j.writing)status=load(j);
        }
    }catch(HRESULT){status=2;}
    if(!IsWindow(hwnd)){busy=false;return;}
    job=std::move(j);
    if(status){finish(hwnd,status);return;}
    if(job.type){advance(hwnd);return;}
    if(job.writing){finish(hwnd,store(job));return;}
    render(hwnd,20,job.id,0,job.data);
    finish(hwnd,transferred);
}
static void activate(HWND hwnd,const ui::Control& c){
    Job j{c.id};
    j.writing=c.role==15;
    if(c.flags&128){
        const char* kinds[]={"","csv","tsv","json","xlsx","clipboard","cut","sheet"};
        for(U i=1;i<=7;i++)if(c.value==kinds[i])j.type=i;
        if(!j.writing&&c.value=="folder")j.type=folderTree;
        if(c.value=="zip")j.type=zipArchive;
        if(c.value.size()<=262&&c.value.compare(0,7,"source:")==0){
            j.type=sourceFile;
            if(j.writing)j.suggestedName=wide(c.value.substr(7));
        }
        if(!j.type||(!j.writing&&j.type==6)||(j.writing&&j.type==7))return;
    }else if(j.writing)j.data=c.value;
    start(hwnd,std::move(j));
}
}
