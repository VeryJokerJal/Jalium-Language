// Native platform services for cli.jal. The CLI and compiler exchange
// bytes directly. No command strings, shell lookup or source intermediates.
#include <algorithm>
#include <cerrno>
#include <charconv>
#include <csignal>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <memory>
#include <string>
#include <string_view>
#include <system_error>
#include <vector>
#ifdef _WIN32
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <objbase.h>
#else
#include <fcntl.h>
#include <spawn.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>
#ifdef __APPLE__
#include <mach-o/dyld.h>
#else
#include <sys/mman.h>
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
// jalc consumes the full request before emitting a product. A rejected
// header can close stdin early, in which case preserve its diagnostic.
int invoke(const fs::path &compiler, const std::string &prefix,
           const std::string &source, std::string &image) {
    Pipe input, output;
    Child child;
    posix_spawn_file_actions_t actions;
    int error = posix_spawn_file_actions_init(&actions);
    if (error) problem(71, std::strerror(error));
    char *args[] = {const_cast<char *>(compiler.c_str()), nullptr};
    if (!(error = posix_spawn_file_actions_adddup2(&actions, input.ends[0], 0)) &&
        !(error = posix_spawn_file_actions_adddup2(&actions, output.ends[1], 1))) {
        for (auto *p : {&input, &output}) {
            for (int fd : p->ends)
                if (!error) error = posix_spawn_file_actions_addclose(&actions, fd);
        }
        pid_t pid;
        if (!error) error = posix_spawn(&pid, compiler.c_str(), &actions, nullptr, args, environ);
        if (!error) child.pid = pid;
    }
    posix_spawn_file_actions_destroy(&actions);
    if (error) problem(69, compiler.string() + ": " + std::strerror(error));
    input.closeEnd(0);
    output.closeEnd(1);
    auto previous = signal(SIGPIPE, SIG_IGN);
    bool sent = writeAll(input.ends[1], prefix) && writeAll(input.ends[1], source);
    signal(SIGPIPE, previous);
    input.closeEnd(1);
    readAll(output.ends[0], image, maxImage, "compiler output");
    int status = child.wait();
    if (!status && !sent) problem(74, "incomplete compiler request");
    return status;
}
#endif
bool validImage(char tag, std::string_view image) {
    switch (tag) {
        case '?': return image.empty();
        case 'm': case 'd': case 's': return image.substr(0,4) == "\xcf\xfa\xed\xfe"sv;
        case 'a': case 'l': return image.substr(0,4) == "\x7f""ELF"sv;
        case 'w': case 'v': return image.substr(0,2) == "MZ"sv;
        case 'b': return image.substr(0,8) == "\0asm\1\0\0\0"sv;
        case 'j': return image.substr(0,2) == "#!"sv;
        default: return false;
    }
}

struct Driver {
    int argc;
    char **argv;
    fs::path self = executable(), bin = self.parent_path();
    fs::path stdlib = bin.parent_path() / "stdlib";
    std::vector<std::string> files, entries;
    std::string source, image;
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
        prefix += selector;
        int status = invoke(bin/compilerName, prefix, source, image);
        if (status || !validImage(selector.back(), image)) {
            std::string message = status == 65 ? diagnostic() : "";
            if (!message.empty() && message.back()=='\n') message.pop_back();
            if (message.empty()) message = "jalc failed or returned an invalid image";
            problem(status ? status : 65, message);
        }
    }
    void save(const fs::path &out, bool wasm, bool replace) const {
#ifdef _WIN32
        (void)wasm;
        saveImage(out, image, replace, files, self);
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
            for (const auto &name : files)
                if (fs::equivalent(out,name)) problem(73,"output would overwrite a source file");
            if (fs::equivalent(out,self) || fs::equivalent(out,bin/"jalc") ||
                out.extension()==".jalproj" || out.extension()==".jalpkg")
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
            if (index==2) return 'b';
#endif
            return nativeTarget();
        case 1: return copy(d.argument(index));
        case 2: return d.directory(fs::u8path(d.argument(index)));
        case 3: {
            std::string contents;
            appendFile(contents,fs::u8path(d.argument(index)),length);
            return copy(contents);
        }
        case 4: return copy(d.entries.at(index));
        case 5: {
            if (index!=d.files.size()) problem(70,"source index mismatch");
            d.files.emplace_back(data,length);
            if (index) d.source.push_back(30);
            size_t at=d.source.size();
            appendFile(d.source,fs::u8path(d.files.back()),maxSource);
            if (d.source.find('\x1e',at)!=std::string::npos)
                problem(65,"invalid project file boundaries in "+d.files.back());
            return 0;
        }
        case 6: d.compile(index!=0,{data,length}); return 0;
        case 7: d.save(fs::u8path(d.argument(index)),data[0]=='b',data[1]!=0); return 0;
        case 8: return d.run(index);
        case 9: std::fprintf(stderr,"%.*s\n",int(length),data); return 0;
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
        std::memcpy(arena+jal_layout[1],jal_layout+3,jal_layout[2]);
        return int(jal_enter(arena));
    } catch (const std::exception &e) {
        std::fprintf(stderr,"jal: %s\n",e.what());
    } catch (const Failure &e) {
        std::fprintf(stderr,"jal: %s\n",e.message.c_str());
    }
    return 70;
}
