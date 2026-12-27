#pragma once
#include "commands.hpp"
#ifdef JALIUM_MOBILE
extern "C" const unsigned char jalSceneStart[],jalSceneEnd[];
#elif defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <unistd.h>
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#endif

#include "heap.hpp"

// Emitted with the renderer by the same ABI adapter as the scene compiler.
// The code image is immutable. The arena and recovery record belong to one
// window, and only its event owner can enter the application at a time.
extern "C" uint32_t jalEnterScene(uint8_t* base,const void* entry,uint32_t limit);

namespace ui {
class App {
    static constexpr U port=1048576, textStart=port+64, frameStart=textStart+4096;
    static constexpr U maxImage=32*1024*1024;
    struct ArenaFree {
        void operator()(Byte* p) const noexcept {
#if defined(_WIN32)
            VirtualFree(p,0,MEM_RELEASE);
#else
            std::free(p);
#endif
        }
    };
    std::unique_ptr<Byte,ArenaFree> memory;
    const Byte* entry=nullptr;
    U arenaBytes=0;
    // Optional extension after the fixed event, frame and motion buffers.
    // A record contains an ID, a scene-owned cache key, the command offset
    // on a miss, and a packed width/height in DIP. No pointers cross the ABI.
    void fitLines(Byte* base,U length){
        constexpr U offset=345168*4;
        if(!measure||arenaBytes<offset+(1+512*4)*4)return;
        auto lines=reinterpret_cast<U*>(base+offset);
        for(U i=0;i<std::min(lines[0],512u);++i){
            U* row=lines+1+i*4;
            U at=row[2];
            if(at<16||at>length||length-at<40)continue;
            auto p=base+frameStart+at;
            U style=word(p+24),role=style&255,flags=(style>>8)&255,pt=style>>16,n=word(p+28);
            if(word(p)!=6||(word(p+20)&65535)!=row[0]||(role!=2&&role!=6)||
               !pt||pt>512||!n||n>4096||n>length-at-40)continue;
            U size=measure(role,flags,pt,std::string(reinterpret_cast<const char*>(p+40),n));
            if(!size)continue;
            row[3]=size;
            U w=word(p+12),h=word(p+16),width=std::min(w,size&65535),height=std::min(h,size>>16);
            U box[]={word(p+4)+((flags&8)?(w-width)/2:0),word(p+8)+(h-height)/2,width,height};
            memcpy(p+4,box,sizeof box);
        }
    }
    U limit=0;
    bool failed=false;
    dynamic::Heap heap;
    inline static thread_local App* serviceOwner=nullptr;
    static U service(U command,U begin,U end,U op) noexcept {
        auto app=serviceOwner;
        if(!app||begin>end||end>app->arenaBytes)return U(-8);
        auto bytes=app->memory.get()+32+begin;
        if(op>=32&&op<=35)return app->heap.call(op,command,bytes,end-begin);
#if defined(_WIN32)
        if(app->streamService&&op>=36&&op<=38){
            // A kernel ReadFile/WriteFile probe does not run the scene's
            // user-mode page fault handler. Commit only the borrowed IO
            // range the stream service will actually transfer this call.
            U n=std::min(end-begin,localBlock);
            if(op!=36&&n&&app->pageHandler&&
               !VirtualAlloc(bytes,n,MEM_COMMIT,PAGE_READWRITE))return U(-9);
            return app->streamService(command,op,bytes,end-begin);
        }
#endif
        return U(-1);
    }
#if defined(_WIN32)
    const void* mapping=nullptr;
    // A large AOT document arena is an address space, not a promise to
    // use its full size on startup. Keep the fixed host mailbox resident.
    // Commit 64 KiB ranges on first use by the active scene thread only.
    inline static thread_local App* volatile executing=nullptr;
    PVOID pageHandler=nullptr;
    static LONG CALLBACK commitPage(EXCEPTION_POINTERS* error){
        auto app=executing;
        auto record=error->ExceptionRecord;
        if(!app||record->ExceptionCode!=EXCEPTION_ACCESS_VIOLATION||record->NumberParameters<2||
            record->ExceptionInformation[0]>1)return EXCEPTION_CONTINUE_SEARCH;
        constexpr size_t chunk=65536;
        auto at=uintptr_t(record->ExceptionInformation[1]);
        auto start=reinterpret_cast<uintptr_t>(app->memory.get());
        size_t size=size_t(app->arenaBytes)+32;
        if(at<start||at-start>=size)return EXCEPTION_CONTINUE_SEARCH;
        MEMORY_BASIC_INFORMATION region{};
        if(!VirtualQuery(reinterpret_cast<void*>(at),&region,sizeof region)||
            region.State!=MEM_RESERVE||region.AllocationBase!=app->memory.get())return EXCEPTION_CONTINUE_SEARCH;
        size_t offset=(at-start)&~(chunk-1);
        return VirtualAlloc(app->memory.get()+offset,std::min(chunk,size-offset),MEM_COMMIT,PAGE_READWRITE)
            ?EXCEPTION_CONTINUE_EXECUTION:EXCEPTION_CONTINUE_SEARCH;
    }
    bool allocateArena(U size,U offset,U literals){
        constexpr size_t fixed=2*1024*1024;
        size_t total=size_t(size)+32;
        if(total>64*1024*1024)pageHandler=AddVectoredExceptionHandler(0,commitPage);
        memory.reset(static_cast<Byte*>(VirtualAlloc(nullptr,total,
            MEM_RESERVE|(pageHandler?0:MEM_COMMIT),PAGE_READWRITE)));
        if(!memory)return false;
        if(!pageHandler)return true;
        if(!VirtualAlloc(memory.get(),fixed,MEM_COMMIT,PAGE_READWRITE))return false;
        return !literals||VirtualAlloc(memory.get()+32+offset,literals,MEM_COMMIT,PAGE_READWRITE);
    }
#elif !defined(JALIUM_MOBILE)
    void* mapping=MAP_FAILED;
    size_t mapped=0;
#endif
    static constexpr char cpu(){return JAL_SCENE_CPU;}
public:
    U state=0,cursor=0;
    U textRendering=0;
    U (*measure)(U,U,U,const std::string&)=nullptr;
    std::string block;
    bool accepted=false,blockEnd=false,exitTab=false;
    bool compact=false,developerTools=false,inputClock=false;
#if defined(_WIN32)
    U (*streamService)(U,U,Byte*,U) noexcept=nullptr;
    bool guardClose=false,finishClose=false,forwardShortcuts=false;
    // LocalFiles has its own typed mailbox. An IME event arriving between
    // blocks cannot overwrite a pending save. Existing scenes never set
    // the request bit. All offsets here are words relative to the arena.
    static constexpr U localStart=347245,localData=localStart+1040,localBlock=262144;
    struct LocalRequest {
        U op{},scope{},version{},tag{},offset{},total{};
        std::string path,data;
    } local;
    bool localAvailable() const {return arenaBytes>=localData*4+localBlock;}
    bool localReply(U op,U status,U scope,U version,U tag,U offset,U total,const char* data,U n){
        if(!localAvailable()||n>localBlock)return false;
        auto p=reinterpret_cast<U*>(memory.get()+32)+localStart;
        const U header[]={op,scope,version,tag,offset,total,0,n,status};
        memcpy(p,header,sizeof header);
        if(n)memcpy(p+1040,data,n);
        return true;
    }
#endif
    U debugMode=0,debugLayout=0,debugRender=0,debugClock=0;
    App()=default;
    App(const App&)=delete;
    bool start(const Byte* image,size_t length){
        if(memory||!image||length<40||length>=maxImage||
           (memcmp(image,"JSC2",4)&&memcmp(image,"JSC3",4))||
           word(image+28)!=length*128+cpu())return false;
        U size=word(image+4),offset=word(image+8),literals=word(image+12);
        U code=word(image+16),main=word(image+20);
        U slots=(cpu()=='w'||cpu()=='v')?40:8;
        if(size<frameStart+frameLimit||size>1536u*1024*1024+maxImage||offset>size||literals>size-offset||
           (literals&&offset<frameStart+frameLimit)||code<32||code>length||literals>code-32||
           main<code+slots||main>=length||((cpu()=='v'||cpu()=='a'||cpu()=='m')&&(main&3)))return false;
#if defined(_WIN32)
        if(!allocateArena(size,offset,literals))return false;
#else
        memory.reset(static_cast<Byte*>(std::calloc(1,size+32)));
        if(!memory)return false;
#endif
        arenaBytes=size;
        // The first 24 bytes of the private prefix hold the call recovery
        // record. Only JSC3 invokes the service at base-32.
        auto callback=&service;
        static_assert(sizeof(callback)==8);
        std::memcpy(memory.get(),&callback,sizeof callback);
        if(literals)memcpy(memory.get()+32+offset,image+32,literals);
        limit=word(image+24);
        entry=image+main;
        return true;
    }
#ifdef JALIUM_MOBILE
    bool start(){
        return start(jalSceneStart,reinterpret_cast<uintptr_t>(jalSceneEnd)-reinterpret_cast<uintptr_t>(jalSceneStart));
    }
#elif defined(_WIN32)
    // Standalone build output, used by the development host. Packaged
    // Windows applications already have an executable .jaltext section.
    bool start(const wchar_t* path){
        if(mapping||!path)return false;
        HANDLE file=CreateFileW(path,GENERIC_READ|GENERIC_EXECUTE,FILE_SHARE_READ,nullptr,
            OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
        if(file==INVALID_HANDLE_VALUE)return false;
        LARGE_INTEGER size{};
        HANDLE section=nullptr;
        if(GetFileSizeEx(file,&size)&&size.QuadPart>0&&size.QuadPart<maxImage)
            section=CreateFileMappingW(file,nullptr,PAGE_EXECUTE_READ,0,0,nullptr);
        CloseHandle(file);
        if(!section)return false;
        mapping=MapViewOfFile(section,FILE_MAP_READ|FILE_MAP_EXECUTE,0,0,0);
        CloseHandle(section);
        return mapping&&start(static_cast<const Byte*>(mapping),size_t(size.QuadPart));
    }
#else
    // Map the packaged local AOT scene read-only, just like native text.
    // No compiler, writable executable pages or child process at runtime.
    bool start(const char* path){
        if(mapping!=MAP_FAILED||!path)return false;
        int fd=open(path,O_RDONLY|O_CLOEXEC);
        if(fd<0)return false;
        struct stat st{};
        if(!fstat(fd,&st)&&S_ISREG(st.st_mode)&&st.st_size>0&&st.st_size<=maxImage){
            mapped=size_t(st.st_size);
            mapping=mmap(nullptr,mapped,PROT_READ|PROT_EXEC,MAP_PRIVATE,fd,0);
        }
        close(fd);
        return mapping!=MAP_FAILED&&start(static_cast<const Byte*>(mapping),mapped);
    }
#endif
    bool request(U kind,U w,U h,U x,U y,U scale,U flags,std::vector<Byte>& frame,const std::string& text,U debugView=0,bool* redrawTarget=nullptr){
#ifdef JALIUM_MOBILE
        if(!entry&&!start())return false;
        flags|=32;
#endif
        if(!entry||failed||!kind||text.size()>4096)return false;
        auto base=memory.get()+32;
        auto fields=reinterpret_cast<U*>(base+port);
        const U input[]={kind,w,h,x,y,scale,flags,U(text.size())};
        memcpy(fields,input,sizeof(input));
        fields[9]=0;
#if defined(_WIN32) || defined(__linux__) || defined(__ANDROID__) || defined(__APPLE__)
        // Read-only host capabilities above the app's mode and request bits.
        // This channel is independent of wheel and pointer modifier flags.
        fields[11]|=0x01000000u; // native text box presenter (JUI1 op 21)
#endif
#if defined(_WIN32)
        fields[11]|=0x0e000000u; // local folder and ZIP pickers, deferred close
        if(localAvailable())fields[11]|=0x30000000u; // LocalFiles and directory notifications
#endif
        if(debugView){
            if(!developerTools||(debugView!=16&&debugView!=32)||!(debugMode&(debugView>>3)))return false;
            fields[12]=debugMode|debugView;
        }
        if(developerTools){
            fields[13]=debugLayout;
            fields[14]=debugRender;
            fields[15]=debugClock;
        }
        if(!text.empty())memcpy(base+textStart,text.data(),text.size());
        failed=true;
#if defined(_WIN32)
        auto saved=executing;
        executing=pageHandler?this:nullptr;
#endif
        auto previousOwner=serviceOwner;
        serviceOwner=this;
        auto status=jalEnterScene(base,entry,limit);
        serviceOwner=previousOwner;
#if defined(_WIN32)
        executing=saved;
#endif
        if(status||word(base-16)||fields[0])return false;
        if(kind==4){entry=nullptr;return true;}
        U n=fields[9];
        if(n<16||n>frameLimit||word(base+frameStart)!=n)return false;
        if(!debugView&&(fields[11]&0x40000))fitLines(base,n);
        // Latch on the opening event. A render-thread resize replay never
        // changes the window's size policy.
        if(kind==1&&(fields[11]&1))compact=true;
        if(!debugView&&kind!=15)textRendering=(fields[11]>>16)&3;
        if(!debugView)inputClock=(fields[11]&2)!=0;
#if defined(_WIN32)
        if(!debugView){
            guardClose=(fields[11]&0x80000)!=0;
            finishClose=(fields[11]&0x100000)!=0;
            forwardShortcuts=(fields[11]&0x200000)!=0;
            local.op=0;
            if(localAvailable()&&(fields[11]&0x400000)){
                auto p=reinterpret_cast<const U*>(base)+localStart;
                if(p[6]>4096||p[7]>localBlock)return false;
                local={p[0],p[1],p[2],p[3],p[4],p[5],
                    std::string(reinterpret_cast<const char*>(p+16),p[6]),
                    std::string(reinterpret_cast<const char*>(p+1040),p[7])};
            }
        }
#endif
        if(redrawTarget)*redrawTarget=(fields[11]&4)!=0;
        if(kind==1&&!developerTools&&(fields[12]&1))developerTools=true;
        if(developerTools&&(kind!=15||debugView))debugMode=fields[12]&15;
        if(!debugView)cursor=fields[11]>>6&15;
        exitTab=(fields[11]&32)!=0;
        accepted=false;
        block.clear();
        if(!debugView&&(kind==20||kind==21)&&(x&0x80000000u)){
            accepted=(fields[11]&8)!=0&&fields[7]<=4096;
            blockEnd=(fields[11]&16)!=0;
            if(accepted&&kind==21)
                block.assign(reinterpret_cast<const char*>(base+textStart),fields[7]);
            memset(base+textStart,0,4096);
            fields[7]=0;
        }
        state=fields[8];
        frame.assign(base+frameStart,base+frameStart+n);
        failed=false;
        return true;
    }
    ~App(){
        if(entry&&!failed){
            std::vector<Byte> unused;
            request(4,1,1,0,0,1000,0,unused,{});
        }
#if defined(_WIN32)
        if(pageHandler)RemoveVectoredExceptionHandler(pageHandler);
        if(mapping)UnmapViewOfFile(mapping);
#elif !defined(JALIUM_MOBILE)
        if(mapping!=MAP_FAILED)munmap(mapping,mapped);
#endif
    }
};
}
