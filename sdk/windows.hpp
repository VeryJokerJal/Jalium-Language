// Win32 platform services, included inside the host's private namespace.
// All file names and command lines passed to Windows are UTF-16.
constexpr auto compilerName = "jalc.exe";
constexpr char nativeTarget() {
#ifdef __aarch64__
    return 'v';
#else
    return 'w';
#endif
}

[[noreturn]] void winError(int status, const std::string &name, DWORD code=GetLastError()) {
    problem(status, name + ": Windows error " + std::to_string(code));
}
struct Handle {
    HANDLE value = INVALID_HANDLE_VALUE;
    Handle() = default;
    explicit Handle(HANDLE h) : value(h) {}
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
    ~Handle() { close(); }
    void close() {
        if (value!=INVALID_HANDLE_VALUE) CloseHandle(value);
        value=INVALID_HANDLE_VALUE;
    }
};
fs::path executable() {
    wchar_t path[32768];
    DWORD n=GetModuleFileNameW(nullptr,path,32768);
    if (!n || n==32768) problem(69,"cannot locate SDK");
    return fs::path(path);
}
void readAll(HANDLE file, std::string &data, size_t limit, const std::string &name) {
    char block[65536];
    DWORD n;
    for (;;) {
        if (!ReadFile(file,block,sizeof block,&n,nullptr)) {
            if (GetLastError()==ERROR_BROKEN_PIPE) break;
            winError(66,name);
        }
        if (!n) break;
        if (data.size()+n>limit) problem(65,"size limit exceeded: "+name);
        data.append(block,n);
    }
}
void appendFile(std::string &data, const fs::path &name, size_t limit) {
    auto label=name.u8string();
    Handle in(CreateFileW(name.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,
                          FILE_ATTRIBUTE_NORMAL,nullptr));
    if (in.value==INVALID_HANDLE_VALUE) winError(66,label);
    if (GetFileType(in.value)!=FILE_TYPE_DISK) problem(66,"not a regular file: "+label);
    readAll(in.value,data,limit,label);
}
bool writeAll(HANDLE file, std::string_view data) {
    while (!data.empty()) {
        DWORD n;
        if (!WriteFile(file,data.data(),DWORD(std::min<size_t>(65536,data.size())),&n,nullptr) || !n)
            return false;
        data.remove_prefix(n);
    }
    return true;
}
// Quote each argument once according to the Windows argv rules. Shell
// metacharacters stay literal. Double backslashes before a closing quote.
std::wstring quote(std::wstring_view arg) {
    std::wstring result=L"\"";
    size_t slashes=0;
    for (wchar_t c : arg) {
        if (c==L'\\') { slashes++; continue; }
        result.append(c==L'"' ? slashes*2+1 : slashes,L'\\');
        slashes=0;
        result+=c;
    }
    result.append(slashes*2,L'\\');
    return result+L'"';
}
struct Child {
    Handle process;
    Child(const fs::path &path, std::wstring args, HANDLE in=nullptr, HANDLE out=nullptr) {
        STARTUPINFOW startup{};
        startup.cb=sizeof startup;
        if (in) {
            startup.dwFlags=STARTF_USESTDHANDLES;
            startup.hStdInput=in;
            startup.hStdOutput=out;
            startup.hStdError=GetStdHandle(STD_ERROR_HANDLE);
        }
        auto cmd=quote(path.native())+args;
        PROCESS_INFORMATION info{};
        if (!CreateProcessW(path.c_str(),cmd.data(),nullptr,nullptr,TRUE,0,nullptr,
                            nullptr,&startup,&info)) {
            auto code=GetLastError();
            winError(69,path.u8string(),code);
        }
        CloseHandle(info.hThread);
        process.value=info.hProcess;
    }
    int wait() {
        DWORD code;
        if (WaitForSingleObject(process.value,INFINITE)!=WAIT_OBJECT_0 ||
            !GetExitCodeProcess(process.value,&code)) winError(70,"waiting for child");
        process.close();
        return int(code);
    }
    ~Child() {
        if (process.value!=INVALID_HANDLE_VALUE) {
            TerminateProcess(process.value,70);
            WaitForSingleObject(process.value,INFINITE);
        }
    }
};
struct CompilerPipes {
    Handle input,writer,output,reader;
    CompilerPipes() {
        SECURITY_ATTRIBUTES sa{sizeof(SECURITY_ATTRIBUTES),nullptr,TRUE};
        if (!CreatePipe(&input.value,&writer.value,&sa,0) ||
            !CreatePipe(&reader.value,&output.value,&sa,0) ||
            !SetHandleInformation(writer.value,HANDLE_FLAG_INHERIT,0) ||
            !SetHandleInformation(reader.value,HANDLE_FLAG_INHERIT,0)) winError(71,"compiler pipe");
    }
};
struct Transport : CompilerPipes {
    Child child;
    static std::wstring arguments(const std::vector<std::string> &flags) {
        std::wstring args;
        for (const auto &arg:flags) args+=L" "+quote(fs::u8path(arg).native());
        return args;
    }
    explicit Transport(const fs::path &compiler,const std::vector<std::string> &flags={})
        : child(compiler,arguments(flags),input.value,output.value) {
        input.close();
        output.close();
    }
    bool send(std::string_view a,std::string_view b) {
        return writeAll(writer.value,a) && writeAll(writer.value,b);
    }
    void finish() { writer.close(); }
    void drain(std::string &s) { readAll(reader.value,s,maxImage,"compiler output"); }
    size_t receive(char *p,size_t n) {
        DWORD received;
        if (ReadFile(reader.value,p,DWORD(n),&received,nullptr)) return received;
        if (GetLastError()==ERROR_BROKEN_PIPE) return 0;
        winError(74,"compiler response");
    }
};
std::wstring uniqueName() {
    GUID id;
    wchar_t text[40];
    if (FAILED(CoCreateGuid(&id)) || !StringFromGUID2(id,text,40)) problem(71,"cannot create unique name");
    return std::wstring(L"jal-")+text;
}
void writeNew(const fs::path &path, const std::string &image) {
    auto label=path.u8string();
    Handle out(CreateFileW(path.c_str(),GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr));
    if (out.value==INVALID_HANDLE_VALUE) winError(73,label);
    if (!writeAll(out.value,image) || !FlushFileBuffers(out.value)) {
        DWORD code=GetLastError();
        out.close();
        DeleteFileW(path.c_str());
        winError(73,label,code);
    }
}
void saveImage(const fs::path &out, const std::string &image, bool replace,
               const std::vector<std::string> &sources, size_t diskFiles, const fs::path &self) {
    auto label=out.u8string();
    if (out.relative_path().native().find(L':')!=std::wstring::npos)
        problem(73,"refusing an alternate data stream");
    DWORD attr=GetFileAttributesW(out.c_str());
    if (attr==INVALID_FILE_ATTRIBUTES) {
        if (GetLastError()!=ERROR_FILE_NOT_FOUND) winError(73,label);
        return writeNew(out,image);
    }
    if (attr&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT))
        problem(73,"refusing linked or non-regular output: "+label);
    Handle old(CreateFileW(out.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,
                           FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
    BY_HANDLE_FILE_INFORMATION info{};
    if (old.value==INVALID_HANDLE_VALUE || !GetFileInformationByHandle(old.value,&info))
        winError(73,label);
    if (GetFileType(old.value)!=FILE_TYPE_DISK || info.nNumberOfLinks!=1 ||
        (info.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT)) problem(73,"refusing linked output: "+label);
    if (!info.nFileSizeHigh && info.nFileSizeLow==image.size()) {
        std::string previous;
        readAll(old.value,previous,maxImage,label);
        if (previous==image) return;
    }
    if (!replace) problem(73,"Destination already exists: "+label+" (use --replace)");
    for (size_t i=0;i<diskFiles;i++)
        if (fs::equivalent(out,fs::u8path(sources[i]))) problem(73,"output would overwrite a source file");
    auto ext=out.extension().wstring();
    if (fs::equivalent(out,self) || fs::equivalent(out,self.parent_path()/compilerName) ||
        !_wcsicmp(ext.c_str(),L".jalproj") || !_wcsicmp(ext.c_str(),L".jalpkg") ||
        !_wcsicmp(ext.c_str(),L".jalwork") || !_wcsicmp(ext.c_str(),L".jalws") ||
        !_wcsicmp(ext.c_str(),L".lock"))
        problem(73,"refusing to overwrite SDK or project metadata");
    old.close();
    auto temp=out.parent_path()/uniqueName();
    writeNew(temp,image);
    if (!MoveFileExW(temp.c_str(),out.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH)) {
        DWORD code=GetLastError();
        DeleteFileW(temp.c_str());
        winError(73,label,code);
    }
}
BOOL WINAPI interrupt(DWORD event) {
    // The child receives the same console event. Wait for it and clean up.
    return event==CTRL_C_EVENT || event==CTRL_BREAK_EVENT;
}
int runImage(const std::string &image, int argc, char **argv) {
    std::wstring args;
    for (int i=0;i<argc;i++) args+=L" "+quote(fs::u8path(argv[i]).native());
    auto dir=fs::temp_directory_path()/uniqueName(), file=dir/L"run.exe";
    if (!CreateDirectoryW(dir.c_str(),nullptr)) winError(73,"temporary directory");
    struct Cleanup {
        const fs::path &dir, &file;
        ~Cleanup() {
            DeleteFileW(file.c_str());
            RemoveDirectoryW(dir.c_str());
            SetConsoleCtrlHandler(interrupt,FALSE);
        }
    } cleanup{dir,file};
    SetConsoleCtrlHandler(interrupt,TRUE);
    writeNew(file,image);
    return Child(file,args).wait();
}
