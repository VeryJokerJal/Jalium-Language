// Native platform services for cli.jal. The CLI and compiler exchange
// bytes directly. No command strings, shell lookup or source intermediates.
#include <algorithm>
#include "publish/png.hpp"
#include "publish/vendor/bearssl/inc/bearssl.h"
#include <array>
#include <functional>
#include <map>
#include <optional>
#include <cerrno>
#include <charconv>
#include <csignal>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <chrono>
#include <deque>
#include <filesystem>
#include <memory>
#include <string>
#include <string_view>
#include <system_error>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <vector>
#ifdef _WIN32
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <objbase.h>
#include <winhttp.h>
#include <wincred.h>
#include <io.h>
#else
#include <curl/curl.h>
#include <fcntl.h>
#include <spawn.h>
#include <sys/file.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>
#include <termios.h>
#ifdef __APPLE__
#include <mach-o/dyld.h>
#include <Security/Security.h>
#else
#include <sys/mman.h>
#include <dlfcn.h>
#endif

extern char **environ;
#endif
extern "C" uint32_t jal_enter(uint8_t *);
extern "C" const uint32_t jal_layout[]; // size, literal offset, length, bytes
#ifdef __APPLE__
int runWasm(const std::string &, int, char **);
#endif

namespace {
namespace fs = std::filesystem;
using namespace std::string_view_literals;
constexpr size_t maxSource = (32u << 20) - 8, maxImage = 24u << 20;
constexpr uint32_t failed = 0x80000000;
struct Failure { int status; std::string message; };
[[noreturn]] void problem(int status, const std::string &message) {
    throw Failure{status, message};
}
#ifdef _WIN32
#include "windows.hpp"
#else
constexpr auto compilerName = "jalc";
[[noreturn]] void io(int status, const std::string &path) {
    const int code = errno;
    problem(status, path + ": " + std::strerror(code));
}
struct File {
    int fd;
    explicit File(int n) : fd(n) {}
    File(const File&) = delete;
    File& operator=(const File&) = delete;
    ~File() { if (fd >= 0) ::close(fd); }
    int close() { int n = fd; fd = -1; return ::close(n); }
};

fs::path executable() {
#ifdef __APPLE__
    uint32_t n = 0;
    _NSGetExecutablePath(nullptr, &n);
    std::vector<char> bytes(n);
    if (_NSGetExecutablePath(bytes.data(), &n)) problem(69, "cannot locate SDK");
    return fs::canonical(bytes.data());
#else
    return fs::canonical("/proc/self/exe");
#endif
}
constexpr char nativeTarget() {
#ifdef __APPLE__
#ifdef __aarch64__
    return 'm';
#else
    return 'd';
#endif
#else
#ifdef __aarch64__
    return 'a';
#else
    return 'l';
#endif
#endif
}

void readAll(int fd, std::string &data, size_t limit, const std::string &name) {
    char block[65536];
    for (;;) {
        ssize_t n = read(fd, block, sizeof block);
        if (n < 0 && errno == EINTR) continue;
        if (n < 0) io(66, name);
        if (!n) break;
        if (data.size() + n > limit) problem(65, "size limit exceeded: " + name);
        data.append(block, size_t(n));
    }
}
void appendFile(std::string &data, const fs::path &name, size_t limit) {
    File file(open(name.c_str(), O_RDONLY | O_NONBLOCK | O_CLOEXEC));
    if (file.fd < 0) io(66, name);
    struct stat st{};
    if (fstat(file.fd, &st)) io(66, name);
    if (!S_ISREG(st.st_mode)) problem(66, "not a regular file: " + name.string());
    if (st.st_size < 0 || data.size() + uint64_t(st.st_size) > limit)
        problem(65, "size limit exceeded: " + name.string());
    readAll(file.fd, data, limit, name);
}
bool writeAll(int fd, std::string_view bytes) {
    while (!bytes.empty()) {
        ssize_t n = write(fd, bytes.data(), bytes.size());
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return false;
        bytes.remove_prefix(size_t(n));
    }
    return true;
}

struct Pipe {
    int ends[2];
    Pipe() { if (pipe(ends)) io(71,"pipe"); }
    ~Pipe() { closeEnd(0); closeEnd(1); }
    void closeEnd(int i) {
        if (ends[i] >= 0) { close(ends[i]); ends[i] = -1; }
    }
};
struct Child {
    pid_t pid = -1;
    int wait() {
        int status = 0;
        while (waitpid(pid, &status, 0) == -1) {
            if (errno != EINTR) { pid = -1; return 70; }
        }
        pid = -1;
        return WIFEXITED(status) ? WEXITSTATUS(status) : 70;
    }
    ~Child() { if (pid > 0) { kill(pid, SIGKILL); wait(); } }
};
struct Transport {
    Pipe input, output;
    Child child;
    explicit Transport(const fs::path &compiler,const std::vector<std::string> &flags={});
    bool send(std::string_view a,std::string_view b) {
        auto previous=signal(SIGPIPE,SIG_IGN);
        bool sent=writeAll(input.ends[1],a) && writeAll(input.ends[1],b);
        signal(SIGPIPE,previous);
        return sent;
    }
    void finish() { input.closeEnd(1); }
    void drain(std::string &s) { readAll(output.ends[0],s,maxImage,"compiler output"); }
    size_t receive(char *p,size_t n) {
        for (;;) {
            auto received=read(output.ends[0],p,n);
            if (received<0 && errno==EINTR) continue;
            if (received<0) io(74,"compiler response");
            return size_t(received);
        }
    }
};
Transport::Transport(const fs::path &compiler,const std::vector<std::string> &flags) {
    if (fcntl(input.ends[1],F_SETFD,FD_CLOEXEC)<0 || fcntl(output.ends[0],F_SETFD,FD_CLOEXEC)<0)
        io(71,"setting compiler pipe flags");
    posix_spawn_file_actions_t actions;
    int error = posix_spawn_file_actions_init(&actions);
    if (error) problem(71, std::strerror(error));
    std::vector<char*> args{const_cast<char *>(compiler.c_str())};
    for (auto &arg:flags) args.push_back(const_cast<char*>(arg.c_str()));
    args.push_back(nullptr);
    if (!(error = posix_spawn_file_actions_adddup2(&actions, input.ends[0], 0)) &&
        !(error = posix_spawn_file_actions_adddup2(&actions, output.ends[1], 1))) {
        for (auto *p : {&input, &output}) {
            for (int fd : p->ends)
                if (!error) error = posix_spawn_file_actions_addclose(&actions, fd);
        }
        pid_t pid;
        if (!error) error = posix_spawnp(&pid, compiler.c_str(), &actions, nullptr, args.data(), environ);
        if (!error) child.pid = pid;
    }
    posix_spawn_file_actions_destroy(&actions);
    if (error) problem(69, compiler.string() + ": " + std::strerror(error));
    input.closeEnd(0);
    output.closeEnd(1);
}
#endif
bool validImage(char tag, std::string_view image) {
    switch (tag) {
        case '?': case 'L': return image.empty();
        case 'm': case 'd': case 's': return image.substr(0,4) == "\xcf\xfa\xed\xfe"sv;
        case 'a': case 'l': return image.substr(0,4) == "\x7f""ELF"sv;
        case 'w': case 'v': return image.substr(0,2) == "MZ"sv;
        case 'b': return image.substr(0,8) == "\0asm\1\0\0\0"sv;
        case 'j': return image.substr(0,2) == "#!"sv;
        default: return false;
    }
}

#include "identifier.hpp"
#include "project-files.hpp"
#include "package-format.hpp"
#include "portable.hpp"
#include "package-feed.hpp"
#include "credentials.hpp"
#include "registry.hpp"
#include "session.hpp"
struct Driver {
    int argc;
    char **argv;
    fs::path self = executable(), bin = self.parent_path();
    fs::path stdlib = bin.parent_path() / "stdlib";
    std::vector<std::string> files, entries;
    size_t diskFiles=0;
    std::string source, image;
    bool watching=false,ffi=false;
    std::string sessionKey;
    std::unordered_map<std::string,std::unique_ptr<Session>> sessions;
    Driver(int count, char **arguments) : argc(count), argv(arguments) {}
    std::string argument(unsigned i) const {
        if (i >= unsigned(argc)) problem(64, "missing argument");
        std::string value(argv[i]);
#ifdef _WIN32
        // Project paths use a portable separator. Leave application
        // arguments in argv untouched for CreateProcessW.
        std::replace(value.begin(),value.end(),'\\','/');
#endif
        return value;
    }
    uint32_t directory(const fs::path &dir) {
        std::error_code ec;
        if (!fs::is_directory(dir, ec)) return 0;
        for (const auto &entry : fs::directory_iterator(dir)) {
            auto name = entry.path().filename().u8string();
            if (name[0]=='.' || name.size()<4 || name.compare(name.size()-4,4,".jal")) continue;
            if (entries.size() == 16384) problem(65, "too many source files");
            entries.push_back(entry.path().u8string());
        }
        std::sort(entries.begin(), entries.end());
        return uint32_t(entries.size()) + 1;
    }
    std::string diagnostic() const {
        constexpr auto prefix = "Jalium line "sv;
        if (image.compare(0, prefix.size(), prefix)) return image;
        if (files.size()==1) {
            auto colon = image.find(':',prefix.size());
            if (colon!=std::string::npos)
                return files[0] + ":" + image.substr(prefix.size(),colon-prefix.size()) + ": " + image;
        }
        auto p = image.find(": unit ");
        if (p == std::string::npos) return image;
        const char *end = image.data()+image.size();
        unsigned unit = 0, line = 0;
        auto a = std::from_chars(image.data()+p+7, end, unit);
        if (!unit || unit>files.size() || a.ec!=std::errc{} || a.ptr==end || *a.ptr!=':') return image;
        auto b = std::from_chars(a.ptr+1, end, line);
        if (b.ec!=std::errc{} || b.ptr==end || *b.ptr!=':') return image;
        return files[unit-1] + ":" + std::to_string(line) + ": " + image.substr(0,p) + b.ptr;
    }
    void compile(bool ui, std::string_view selector) {
        const auto name = stdlib / (ui ? "Std.UI.jalpkg" : "Std.jalpkg");
        std::string pkg;
        if (fs::exists(name) || ui) appendFile(pkg, name, 262144);
        std::string prefix = "S" + std::to_string(pkg.size()) + "\n";
        prefix += pkg;
        int status;
        bool foreign=ffi && selector.back()!='?' && selector.back()!='L';
        if (watching && selector.back()!='?' && selector.back()!='L') {
            auto &session=sessions[sessionKey];
            try {
                if (!session) session=std::make_unique<Session>(bin/compilerName);
                status=session->request(prefix,selector,files,source,image);
            } catch (...) { session.reset(); throw; }
            if (status || !validImage(selector.back(),image)) session.reset();
        } else {
            prefix+=selector;
            if (foreign) prefix.insert(prefix.size()-1,1,'F');
            Transport process(bin/compilerName);
            bool sent=process.send(prefix,source);
            process.finish();
            process.drain(image);
            status=process.child.wait();
            if (!status && !sent) problem(74,"incomplete compiler request");
        }
        if (status || (foreign ? image.compare(0,4,"JFF1")!=0 : !validImage(selector.back(), image))) {
            std::string message = status == 65 ? diagnostic() : "";
            if (!message.empty() && message.back()=='\n') message.pop_back();
            if (message.empty()) message = "jalc failed or returned an invalid image";
            problem(status ? status : 65, message);
        }
    }
    void save(const fs::path &out, bool wasm, bool replace) const {
#ifdef _WIN32
        (void)wasm;
        saveImage(out, image, replace, files, diskFiles, self);
#else
        struct stat old{};
        bool exists = !lstat(out.c_str(), &old);
        if (!exists && errno != ENOENT) io(73, out);
        if (exists) {
            if (!S_ISREG(old.st_mode) || old.st_nlink!=1)
                problem(73, "refusing non-regular or linked output: " + out.string());
            if (old.st_size == off_t(image.size())) {
                std::string bytes;
                appendFile(bytes, out, maxImage);
                if (bytes==image && (wasm || (old.st_mode & S_IXUSR))) return;
            }
            if (!replace) problem(73, "Destination already exists: " + out.string() + " (use --replace)");
            for (size_t i=0;i<diskFiles;i++)
                if (fs::equivalent(out,files[i])) problem(73,"output would overwrite a source file");
            if (fs::equivalent(out,self) || fs::equivalent(out,bin/"jalc") ||
                out.extension()==".jalproj" || out.extension()==".jalpkg" ||
                out.extension()==".jalwork" || out.extension()==".jalws" || out.extension()==".lock")
                problem(73, "refusing to overwrite SDK or project metadata");
        }
        mode_t mask = umask(0);
        umask(mask);
        mode_t mode = (wasm ? 0666 : 0777) & ~mask;
        if (exists) mode &= old.st_mode | 0111;
        std::string path = out.string();
        if (exists) path += ".jal-XXXXXX";
        File fd(exists ? mkstemp(path.data()) : open(path.c_str(),O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC,0600));
        if (fd.fd<0) io(73,out);
        try {
            if (!writeAll(fd.fd,image) || fchmod(fd.fd,mode) || fsync(fd.fd) || fd.close())
                io(73,out);
            if (exists && rename(path.c_str(),out.c_str())) io(73,out);
        } catch (...) {
            unlink(path.c_str());
            throw;
        }
#endif
    }
    int runTest() const {
#ifdef __linux__
        Child child;
        child.pid=fork();
        if (child.pid<0) io(71,"test");
        if (!child.pid) {
            try { _exit(run(argc)); } catch (...) { _exit(70); }
        }
        return child.wait();
#else
        return run(argc);
#endif
    }
    int run(unsigned first) const {
#ifdef _WIN32
        return runImage(image, argc-int(first), argv+first);
#elif defined(__APPLE__)
        return runWasm(image,argc-int(first),argv+first);
#else
        // Linux can execute a native image directly from an anonymous file.
        File program(memfd_create("jal-run",MFD_CLOEXEC|MFD_ALLOW_SEALING));
        if (program.fd<0 || !writeAll(program.fd,image) ||
            fcntl(program.fd,F_ADD_SEALS,F_SEAL_WRITE|F_SEAL_GROW|F_SEAL_SHRINK|F_SEAL_SEAL)<0)
            io(69,"jal run");
        std::vector<char*> args{argv[0]};
        args.insert(args.end(),argv+first,argv+argc);
        args.push_back(nullptr);
        fexecve(program.fd,args.data(),environ);
        // On a translated host binfmt may need the descriptor through
        // exec to open the image. Only retry that specific failure.
        if (errno==ENOENT && fcntl(program.fd,F_SETFD,0)==0)
            fexecve(program.fd,args.data(),environ);
        io(69,"jal run");
#endif
    }
};
#include "projects.hpp"
Driver *driver;
uint8_t *arena;
}

// These operation numbers match module Host in cli.jal. Never pass an
// exception or a pointer into the compiler across the Jalium ABI.
extern "C" uint32_t sdk_call(uint32_t op, uint32_t index, uint32_t start, uint32_t end) {
    if (start>end || end>jal_layout[0]) return failed|70;
    auto *data = reinterpret_cast<char *>(arena+start);
    auto length = end-start;
    auto copy = [&](const std::string &s) {
        if (s.size()>length) problem(65,"path or argument is too long");
        std::memcpy(data,s.data(),s.size());
        return uint32_t(s.size());
    };
    auto &d=*driver;
    try {
        switch (op) {
        case 0:
            if (index==0) return d.argc;
#ifdef __APPLE__
            if (index==2 && !d.ffi) return 'b';
#endif
            return nativeTarget();
        case 1: return copy(d.argument(index));
        case 6: d.compile(index!=0,{data,length}); return 0;
        case 8: return d.ffi ? projects->abi.link(d,nativeTarget(),{},projects->release,index) : d.run(index);
        case 26: d.ffi=true; return projects->abi.option(d,index);
        case 24: packages::registryCommand(d.argc,d.argv); return 0;
        case 25: publishing::componentCommand(d); return 0;
        case 9: std::fprintf(stderr,"%.*s\n",int(length),data); return 0;
        default: return projects->service(op,index,data,length);
        }
    } catch (const Failure &e) {
        std::fprintf(stderr,"%s\n",e.message.c_str());
        return failed|e.status;
    } catch (const std::exception &e) {
        std::fprintf(stderr,"jal: %s\n",e.what());
        return failed|70;
    }
    return failed|70;
}
#ifdef _WIN32
int wmain(int argc, wchar_t **wide) {
    try {
        std::vector<std::string> utf8(argc);
        std::vector<char*> argv(argc+1);
        for (int i=0;i<argc;i++) {
            utf8[i]=fs::path(wide[i]).u8string();
            argv[i]=utf8[i].data();
        }
        Driver state{argc,argv.data()};
#else
int main(int argc, char **argv) {
    try {
        // Ensure internal pipes never alias a closed standard descriptor.
        for (int i=0;i<3;i++) if (fcntl(i,F_GETFD)<0 && open("/dev/null",O_RDWR)!=i) return 71;
        Driver state{argc,argv};
#endif
        driver=&state;
        // Keep large, usually untouched manifest and Std buffers lazy.
        std::unique_ptr<uint8_t, decltype(&std::free)> memory(
            static_cast<uint8_t *>(std::calloc(16+jal_layout[0],1)),std::free);
        if (!memory) return 71;
        arena=memory.get()+16;
        for (;;) {
            Projects pass(state);
            projects=&pass;
            state.entries.clear();
            std::memcpy(arena+jal_layout[1],jal_layout+3,jal_layout[2]);
            int status=int(jal_enter(arena));
            if (!state.watching) return status;
            std::fflush(stdout);
            std::this_thread::sleep_for(std::chrono::milliseconds(300));
            std::memset(arena,0,jal_layout[0]);
        }
    } catch (const std::exception &e) {
        std::fprintf(stderr,"jal: %s\n",e.what());
    } catch (const Failure &e) {
        std::fprintf(stderr,"jal: %s\n",e.message.c_str());
    }
    return 70;
}
