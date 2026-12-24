// NSIS has a fixed-size string buffer. Read the actual registry value so an
// existing long user PATH cannot be truncated on install or uninstall.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <string>
#include <vector>

namespace {
constexpr auto registration=L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\JaliumSDK";
struct Key {
    HKEY h=nullptr;
    ~Key() { if (h) RegCloseKey(h); }
};
std::wstring canonical(std::wstring s, bool expand) {
    auto i=s.find_first_not_of(L" \t\"");
    if (i==s.npos) return {};
    s=s.substr(i,s.find_last_not_of(L" \t\"")-i+1);
    if (expand && s.find(L'%')!=s.npos) {
        DWORD n=ExpandEnvironmentStringsW(s.c_str(),nullptr,0);
        if (n && n<=32767) {
            std::vector<wchar_t> buf(n);
            if (ExpandEnvironmentStringsW(s.c_str(),buf.data(),n)==n) s=buf.data();
        }
    }
    for (auto &c:s) if (c==L'/') c=L'\\';
    while (!s.empty() && s.back()==L'\\') s.pop_back();
    return s;
}
int change(bool add, const std::wstring &bin) {
    if (bin.empty() || bin.find(L';')!=bin.npos) return 1;
    Key apps,env;
    if (RegOpenKeyExW(HKEY_CURRENT_USER,registration,0,KEY_QUERY_VALUE|KEY_SET_VALUE|KEY_WOW64_64KEY,&apps.h))
        return 2;
    DWORD owned=0, count=sizeof owned;
    auto rc=RegGetValueW(apps.h,nullptr,L"PathMode",RRF_RT_REG_DWORD,nullptr,&owned,&count);
    if (rc && rc!=ERROR_FILE_NOT_FOUND) return 3;
    if (!add && !owned) return 0;
    if (RegCreateKeyExW(HKEY_CURRENT_USER,L"Environment",0,nullptr,0,KEY_QUERY_VALUE|KEY_SET_VALUE,
                        nullptr,&env.h,nullptr)) return 4;
    DWORD type,bytes;
    std::wstring path;
    rc=RegQueryValueExW(env.h,L"Path",nullptr,&type,nullptr,&bytes);
    bool absent=rc==ERROR_FILE_NOT_FOUND;
    if (absent) type=REG_EXPAND_SZ;
    else {
        if (rc || (type!=REG_SZ && type!=REG_EXPAND_SZ) || bytes%sizeof(wchar_t) || bytes>65534) return 5;
        std::vector<wchar_t> buf(bytes/sizeof(wchar_t)+1);
        if (RegQueryValueExW(env.h,L"Path",nullptr,&type,reinterpret_cast<BYTE*>(buf.data()),&bytes))
            return 6;
        path=buf.data();
        if (bytes>(path.size()+1)*sizeof(wchar_t)) return 7;
    }
    size_t at=0, end=0;
    bool found=false;
    for (;;) {
        end=path.find(L';',at);
        auto item=path.substr(at,end-at);
        if (!_wcsicmp(item.c_str(),bin.c_str()) ||
            (add && !_wcsicmp(canonical(item,type==REG_EXPAND_SZ).c_str(),bin.c_str()))) {
            found=true;
            break;
        }
        if (end==path.npos) break;
        at=end+1;
    }
    if (add==found) return 0;
    auto mode=[&](DWORD value) {
        return RegSetValueExW(apps.h,L"PathMode",0,REG_DWORD,
                              reinterpret_cast<const BYTE*>(&value),sizeof value);
    };
    if (add) {
        // Keep the SDK in reach of terminals with short search buffers.
        // Preserve existing text and remember whether PATH existed at all.
        path=path.empty() ? bin : bin+L";"+path;
        if (path.size()>=32767 || mode(absent?1:2)) return 8;
    } else if (end!=path.npos) path.erase(at,end-at+1);
    else path.erase(at ? at-1 : at);
    if (!add && owned==1 && path.empty()) rc=RegDeleteValueW(env.h,L"Path");
    else rc=RegSetValueExW(env.h,L"Path",0,type,reinterpret_cast<const BYTE*>(path.c_str()),
                           DWORD((path.size()+1)*sizeof(wchar_t)));
    if (rc) {
        if (add) mode(owned);
        return 9;
    }
    SendMessageTimeoutW(HWND_BROADCAST,WM_SETTINGCHANGE,0,reinterpret_cast<LPARAM>(L"Environment"),
                        SMTO_ABORTIFHUNG,2000,nullptr);
    return 0;
}
}
int WINAPI wWinMain(HINSTANCE,HINSTANCE,PWSTR,int) {
    int n=0;
    auto args=CommandLineToArgvW(GetCommandLineW(),&n);
    int result=10;
    if (args && n==3 && (!wcscmp(args[1],L"add") || !wcscmp(args[1],L"remove")))
        result=change(!wcscmp(args[1],L"add"),args[2]);
    LocalFree(args);
    return result;
}
