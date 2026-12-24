// Execute jalc's Wasm in the OS engine. Only the fixed adapter below
// is JavaScript. Paths, program bytes and argv never become JS source.
// The CLI process owns one instance. Ctrl-C terminates it even if a
// program loops without making any host calls.
#include <JavaScriptCore/JavaScript.h>
#include <algorithm>
#include <array>
#include <cerrno>
#include <chrono>
#include <climits>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <dirent.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>
#include <string>

extern char **environ;
namespace {
using Word = uint32_t;
constexpr Word invalid = -8, exhausted = -9, closed = -3, error = -7;
Word checked(int n) { return n < 0 ? 0x80000000u | errno : Word(n); }
struct Slot {
    int fd = -1;
    Word tag = 0, mode = 0;
    DIR *dir = nullptr;
    dirent *pending = nullptr;
    int release() {
        int n = dir ? closedir(dir) : close(fd);
        dir = nullptr;
        pending = nullptr;
        fd = -1;
        return n;
    }
    ~Slot() { if (fd >= 0) release(); }
    Word entries(char *dst, Word n) {
        Word used = 0;
        while (used<n) {
            errno = 0;
            if (!pending) pending = readdir(dir);
            if (!pending) return errno ? checked(-1) : used;
            // IO.Directory.entry expects native macOS dirent64 records.
            Word bytes = pending->d_reclen;
            if (!bytes || bytes>n-used) return used ? used : exhausted;
            std::memcpy(dst+used, pending, bytes);
            pending = nullptr;
            used += bytes;
        }
        return used;
    }
};

struct Services {
    int argc;
    char **args;
    std::array<Slot,64> files;
    std::array<Slot,128> sockets;
    Services(int count, char **argv) : argc(count), args(argv) {}

    Word system(Word op, Word a, Word b, Word c, char *mem, size_t len) {
        if (op==19) return a==0 ? 4095 : a==1 ? 1 : 3; // macOS, Wasm32
        if (op==20) {
            auto t=std::chrono::steady_clock::now().time_since_epoch();
            return std::chrono::duration_cast<std::chrono::milliseconds>(t).count() & INT_MAX;
        }
        if (op==21) return Word(std::time(nullptr));
        if (op==22 || op==25) {
            if (a>INT_MAX) return invalid;
            pollfd fd{STDIN_FILENO,POLLIN,0};
            return checked(poll(&fd,op==25 ? 1 : 0,int(a)));
        }
        if (op!=18 && op!=27 && op!=28 && (b>c || c>len)) return invalid;
        if (op==23 || op==24) {
            char **v = op==23 ? args : environ;
            if (op==23 && a>=Word(argc)) return Word(-4);
            for (Word i=0; i<a; ++i) if (!v[i]) return Word(-4);
            if (!v[a]) return Word(-4);
            size_t n=std::strlen(v[a]);
            if (n>c-b) return exhausted;
            std::memcpy(mem+b,v[a],n);
            return Word(n);
        }
        if (op==30) {
            if (c-b>2048 || a<2 || c-b<a || c-b-a<2 || mem[b+a-1] || mem[c-1]) return invalid;
            if (std::memchr(mem+b,0,a-1) || std::memchr(mem+b+a,0,c-b-a-1)) return invalid;
            return checked(rename(mem+b,mem+b+a));
        }
        if (op==16) {
            if (a>4 || b==c || c-b>1023 || std::memchr(mem+b,0,c-b)) return invalid;
            char path[1024];
            std::memcpy(path,mem+b,c-b);
            path[c-b]=0;
            constexpr int modes[]={O_RDONLY,O_RDWR|O_CREAT|O_EXCL,O_RDWR|O_CREAT|O_TRUNC,O_DIRECTORY,O_RDWR};
            for (Word i=0;i<files.size();++i) {
                Slot &s=files[i];
                if (s.fd>=0 || s.tag>=0x7fffff00) continue;
                if (a==3) {
                    s.dir=opendir(path);
                    if (!s.dir) return checked(-1);
                    s.fd=dirfd(s.dir);
                } else {
                    s.fd=open(path,modes[a],0600);
                    if (s.fd<0) return checked(-1);
                }
                s.mode=a;
                s.tag=(s.tag+256)|(192+i);
                return s.tag;
            }
            return exhausted;
        }
        if ((a&255)<192) return closed;
        Slot &s=files[(a&255)-192];
        if (s.fd<0 || s.tag!=a) return closed;
        if (op==18) return checked(s.release());
        if ((op==29)!=(s.mode==3)) return invalid;
        if (op==27) return checked(lseek(s.fd,c,SEEK_SET)<0 ? -1 : 0);
        if (op==28) return s.mode ? checked(fsync(s.fd)) : Word(-2);
        Word n=std::min(c-b,65536u);
        if (op==29) return s.entries(mem+b,n);
        if (op==17) return checked(int(read(s.fd,mem+b,n)));
        if (op==26) return s.mode ? checked(int(write(s.fd,mem+b,n))) : Word(-2);
        return Word(-1);
    }

    static Word socketResult(int n) {
        if (n>=0) return Word(n);
        return errno==EINTR || errno==EAGAIN ? Word(-2) : Word(-1);
    }
    Word keep(int fd) {
        if (fd<0) return socketResult(fd);
        int yes=1;
        if (!fcntl(fd,F_SETFL,O_NONBLOCK) && !setsockopt(fd,SOL_SOCKET,SO_NOSIGPIPE,&yes,sizeof yes)) {
            for (Word i=0;i<sockets.size();++i) {
                Slot &s=sockets[i];
                if (s.fd>=0 || s.tag>=0x7fffff00) continue;
                s.fd=fd;
                s.tag=(s.tag+256)|(i+1);
                return s.tag;
            }
        }
        close(fd);
        return Word(-1);
    }
    Word tcp(Word op, Word a, Word b, Word c, char *mem, size_t len) {
        sockaddr_in addr{};
        if (op==1 || op==8) {
            if (b>65535) return Word(-1);
            addr.sin_len=sizeof addr;
            addr.sin_family=AF_INET;
            addr.sin_port=htons(b);
            addr.sin_addr.s_addr=htonl(a);
            Word tag=keep(socket(AF_INET,SOCK_STREAM,0));
            if (tag>=0x80000000u) return tag;
            Slot &s=sockets[(tag&255)-1];
            auto *p=reinterpret_cast<sockaddr *>(&addr);
            if (op==8) {
                if (!connect(s.fd,p,sizeof addr) || errno==EINPROGRESS) return tag;
            } else if (!bind(s.fd,p,sizeof addr) && !listen(s.fd,128)) return tag;
            s.release();
            return Word(-1);
        }
        if (!(a&255) || (a&255)>sockets.size()) return Word(-1);
        Slot &s=sockets[(a&255)-1];
        if (s.fd<0 || s.tag!=a) return Word(-1);
        int fd=s.fd;
        switch(op) {
        case 2: {
            socklen_t size=sizeof addr;
            return getsockname(fd,reinterpret_cast<sockaddr *>(&addr),&size) ? Word(-1) : ntohs(addr.sin_port);
        }
        case 3: return keep(accept(fd,nullptr,nullptr));
        case 4: return socketResult(s.release());
        case 5: {
            if ((b!=1 && b!=2) || c>INT_MAX) return Word(-1);
            pollfd handle{fd,short(b==1 ? POLLIN : POLLOUT),0};
            return socketResult(poll(&handle,1,int(c)));
        }
        case 6: case 7:
            if (b>c || c>len) return Word(-1);
            return socketResult(int(op==6 ? recv(fd,mem+b,c-b,0) : send(fd,mem+b,c-b,0)));
        case 9: {
            int value=0;
            socklen_t size=sizeof value;
            return getsockopt(fd,SOL_SOCKET,SO_ERROR,&value,&size) || value ? Word(-1) : 0;
        }
        case 10: return socketResult(shutdown(fd,SHUT_WR));
        default: return Word(-1);
        }
    }
};
Services *services;
JSValueRef input(JSContextRef ctx, JSObjectRef, JSObjectRef, size_t, const JSValueRef *, JSValueRef *) {
    if (fflush(stdout)) std::exit(73);
    int n=getchar();
    if (ferror(stdin)) std::exit(73);
    return JSValueMakeNumber(ctx,n==EOF ? 256 : n);
}
JSValueRef output(JSContextRef ctx, JSObjectRef, JSObjectRef, size_t n, const JSValueRef *a, JSValueRef *) {
    if (!n) std::exit(70);
    int c=int(JSValueToNumber(ctx,a[0],nullptr)) & 255;
    if (putchar(c)==EOF || (c==10 && fflush(stdout))) std::exit(73);
    return JSValueMakeUndefined(ctx);
}
JSValueRef service(JSContextRef ctx, JSObjectRef, JSObjectRef, size_t n, const JSValueRef *v, JSValueRef *exception) {
    if (n!=5 || fflush(stdout)) std::exit(73);
    Word args[4];
    for (int i=0;i<4;i++) args[i]=Word(int32_t(JSValueToNumber(ctx,v[i],exception)));
    auto buffer=JSValueToObject(ctx,v[4],exception);
    if (*exception || !buffer) return JSValueMakeNumber(ctx,error);
    size_t length=JSObjectGetArrayBufferByteLength(ctx,buffer,exception);
    auto *bytes=static_cast<char *>(JSObjectGetArrayBufferBytesPtr(ctx,buffer,exception));
    if (*exception || (!bytes && length)) return JSValueMakeNumber(ctx,error);
    // Only the host transfer buffer is borrowed during this call.
    Word result=args[3]<16 ? services->tcp(args[3],args[0],args[1],args[2],bytes,length)
                          : services->system(args[3],args[0],args[1],args[2],bytes,length);
    return JSValueMakeNumber(ctx,result);
}
}

int runWasm(const std::string &image, int argc, char **argv) {
    Services state(argc,argv);
    services=&state;
    auto ctx=JSGlobalContextCreate(nullptr);
    JSValueRef exception=nullptr;
    auto property=[&](const char *name,JSValueRef value) {
        auto key=JSStringCreateWithUTF8CString(name);
        JSObjectSetProperty(ctx,JSContextGetGlobalObject(ctx),key,value,kJSPropertyAttributeNone,&exception);
        JSStringRelease(key);
    };
    auto bytes=JSObjectMakeArrayBufferWithBytesNoCopy(ctx,const_cast<char *>(image.data()),
        image.size(),[](void *,void *){},nullptr,&exception);
    if (!exception) property("code",bytes);
    property("read",JSObjectMakeFunctionWithCallback(ctx,nullptr,input));
    property("write",JSObjectMakeFunctionWithCallback(ctx,nullptr,output));
    property("service",JSObjectMakeFunctionWithCallback(ctx,nullptr,service));
    auto script=JSStringCreateWithUTF8CString(R"JS(
        (() => {
            // JSC forbids borrowing WebAssembly.Memory directly through
            // the C API. Copy one bounded span, refreshing after growth.
            const transfer = new Uint8Array(65536);
            const call = (a,b,c,op) => {
                const send = op===7 || op===16 || op===26 || op===30;
                const receive = op===6 || op===17 || op===23 || op===24 || op===29;
                if (!send && !receive) return service(a,b,c,op,transfer.buffer);
                b >>>= 0; c >>>= 0;
                const mem = new Uint8Array(app.exports.memory.buffer);
                if (c<b || c>mem.length) return op<16 ? -1 : -8;
                const n = Math.min(c-b,transfer.length);
                if (send) transfer.set(mem.subarray(b,b+n));
                const result = service(a,0,n,op,transfer.buffer);
                if (receive && result>0 && result<=n) mem.set(transfer.subarray(0,result),b);
                return result;
            };
            const env = {read,write,sys:call,tcp:call,mix:call};
            const app = new WebAssembly.Instance(new WebAssembly.Module(code), {env});
            return app.exports.main() & 255;
        })()
    )JS");
    int status=70;
    auto result=exception ? nullptr : JSEvaluateScript(ctx,script,nullptr,nullptr,1,&exception);
    if (result && !exception) status=int(JSValueToNumber(ctx,result,nullptr));
    if (exception) {
        auto why=JSValueToStringCopy(ctx,exception,nullptr);
        char message[2048]={};
        JSStringGetUTF8CString(why,message,sizeof message);
        JSStringRelease(why);
        std::fprintf(stderr,"Jalium trap: %s\n",message);
    }
    JSStringRelease(script);
    JSGlobalContextRelease(ctx);
    return fflush(stdout) ? 73 : status;
}
