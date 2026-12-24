#pragma once
#include "compute.hpp"
#include <memory>
#include <vector>
#include <string>
#include <cstdio>
#include <cerrno>
#include <cstring>
#include <cstdint>
#include <chrono>
#include <cstdlib>
#if defined(JALIUM_PACKAGED_SCENE)
#include "../mobile/packaged.hpp"
#elif defined(JALIUM_MOBILE)
#include "../mobile/embedded.hpp"
#elif defined(_WIN32)
#define NOMINMAX
#include <windows.h>
#else
#include <unistd.h>
#include <spawn.h>
#include <signal.h>
#include <poll.h>
#include <fcntl.h>
#include <sys/wait.h>
extern char** environ;
#endif

namespace ui {
// Measure once per material pipeline, including loading its resources. Do
// not include device creation, the first dispatch, or native control setup.
class PipelineTimer {
    using Clock=std::chrono::steady_clock;
    bool tracing=std::getenv("JALIUM_UI_TRACE")!=nullptr;
    Clock::time_point start=tracing?Clock::now():Clock::time_point{};
public:
    void ready(const char* backend) const {
        if(!tracing)return;
        auto us=std::chrono::duration_cast<std::chrono::microseconds>(Clock::now()-start).count();
        fprintf(stderr,"Jalium UI materials=%s pipeline_us=%lld\n",backend,(long long)us);
    }
};

#ifdef JALIUM_MOBILE
using App=MobileScene;
#else
// Keep the application's stdin/stdout private. A window has one owner,
// one app and one in-flight request. Closing also reaps failed children.
class App {
#ifdef _WIN32
    HANDLE input=nullptr,output=nullptr,process=nullptr;
    static void release(HANDLE& h){if(h)CloseHandle(h);h=nullptr;}
#else
    int input=-1,output=-1;
    pid_t pid=-1;
    static void release(int& fd){if(fd!=-1)close(fd);fd=-1;}
#endif
    bool transfer(bool writing,void* base,U n){
        Byte* p=static_cast<Byte*>(base);
        while(n){
#ifdef _WIN32
            DWORD moved=0;
            if(writing){
                if(!WriteFile(input,p,n,&moved,nullptr))return false;
            }else{
                const auto start=GetTickCount64();
                DWORD ready=0;
                while(!ready){
                    if(!PeekNamedPipe(output,nullptr,0,nullptr,&ready,nullptr)||
                       GetTickCount64()-start>5000)return false;
                    if(!ready)SwitchToThread();
                }
                if(!ReadFile(output,p,n,&moved,nullptr))return false;
            }
#else
            pollfd f{writing?input:output,short(writing?POLLOUT:POLLIN),0};
            int ready=poll(&f,1,5000);
            if(ready<0&&errno==EINTR)continue;
            if(ready<=0)return false;
            ssize_t moved=writing?write(input,p,n):read(output,p,n);
            if(moved<0&&errno==EINTR)continue;
#endif
            if(moved<=0)return false;
            p+=moved;n-=U(moved);
        }
        return true;
    }
public:
    U state=0;
    App()=default;
    App(const App&)=delete;
#ifdef _WIN32
    bool start(const wchar_t* path,bool linked=false){
        SECURITY_ATTRIBUTES sa{sizeof(sa),nullptr,TRUE};
        HANDLE childIn=nullptr,childOut=nullptr;
        if(!CreatePipe(&childIn,&input,&sa,0)||!CreatePipe(&output,&childOut,&sa,0)||
           !SetHandleInformation(input,HANDLE_FLAG_INHERIT,0)||
           !SetHandleInformation(output,HANDLE_FLAG_INHERIT,0)){
            release(childIn);release(childOut);return false;
        }
        STARTUPINFOW si{};si.cb=sizeof(si);si.dwFlags=STARTF_USESTDHANDLES;
        si.hStdInput=childIn;si.hStdOutput=childOut;si.hStdError=GetStdHandle(STD_ERROR_HANDLE);
        PROCESS_INFORMATION pi{};
        std::wstring cmd=L"\""+std::wstring(path)+L"\" --jalium-scene";
        BOOL ok=CreateProcessW(path,linked?cmd.data():nullptr,nullptr,nullptr,TRUE,CREATE_NO_WINDOW,nullptr,nullptr,&si,&pi);
        release(childIn);release(childOut);
        if(!ok)return false;
        process=pi.hProcess;CloseHandle(pi.hThread);
        return true;
    }
#else
    bool start(const char* path){
        signal(SIGPIPE,SIG_IGN);
        int a[2],b[2];
        if(pipe(a))return false;
        if(pipe(b)){close(a[0]);close(a[1]);return false;}
        input=a[1];output=b[0];
        posix_spawn_file_actions_t actions;
        if(posix_spawn_file_actions_init(&actions)){close(a[0]);close(b[1]);return false;}
        char* args[]={const_cast<char*>(path),nullptr};
        int error=posix_spawn_file_actions_adddup2(&actions,a[0],0)||
            posix_spawn_file_actions_adddup2(&actions,b[1],1);
        for(int fd:{a[0],a[1],b[0],b[1]})if(fd>2)
            error|=posix_spawn_file_actions_addclose(&actions,fd);
        pid_t child;
        if(!error)error=posix_spawn(&child,path,&actions,nullptr,args,environ);
        posix_spawn_file_actions_destroy(&actions);
        close(a[0]);close(b[1]);
        if(!error)pid=child;
        return !error;
    }
#endif
    bool request(U kind,U w,U h,U x,U y,U scale,U flags,std::vector<Byte>& frame,const std::string& text){
        if(kind==7){if(text.size()>4096)return false;y=U(text.size());}
        U event[]={0x31554a00|kind,w,h,x,y,scale,flags,state};
        if(!transfer(true,event,sizeof(event)))return false;
        if(kind==7&&y&&!transfer(true,const_cast<char*>(text.data()),y))return false;
        U size=0;
        if(!transfer(false,&size,4)||size<16||size>frameLimit)return false;
        frame.resize(size);
        memcpy(frame.data(),&size,4);
        if(!transfer(false,frame.data()+4,size-4))return false;
        state=word(frame.data()+8);
        return true;
    }
    ~App(){
        U end[]={0x31554a04,1,1,0,0,1000,0,state};
#ifdef _WIN32
        if(process)transfer(true,end,sizeof(end));
        release(input);release(output);
        if(process&&WaitForSingleObject(process,500)!=WAIT_OBJECT_0)TerminateProcess(process,70);
        release(process);
#else
        if(pid>0)transfer(true,end,sizeof(end));
        release(input);release(output);
        if(pid>0){
            for(int i=0;i<100;++i){
                auto r=waitpid(pid,nullptr,WNOHANG);
                if(r==pid||(r<0&&errno==ECHILD))return;
                usleep(5000);
            }
            kill(pid,SIGKILL);
            while(waitpid(pid,nullptr,0)<0&&errno==EINTR){}
        }
#endif
    }
};

#endif
// Four float4 attributes. dist.xy interpolate local pixel coordinates;
// dist.zw encode the inner half-size of the rounded rectangle.
struct Vertex {float x,y,u,v,lx,ly,rx,ry;Color ink;float radius,pad[3];};
static_assert(sizeof(Vertex)==64,"GPU layout");
constexpr U maxVertexBytes=16384*6*sizeof(Vertex);
struct Control {
    U x,y,w,h,id,parent,role,flags,size,ink;
    std::string name,value;
    bool enabled()const{return !(flags&1);}
    bool selected()const{return flags&2;}
    bool interactive()const{return (role>=3&&role<=5)||(role>=9&&role<=12);}
};
struct Scene {
    std::vector<Control> controls;
    std::unique_ptr<Recording> recording=std::make_unique<Recording>();
    ComputePlan plan;
    U width=0,height=0;
    void effect(const Byte* p,Bounds b,Bounds clip,float x,float y){
        recording->filter(p,b,clip,x,y);
    }
    void animate(){recording->requested=true;}
    bool animated()const{return recording->requested;}
    bool filtered()const{return recording->num!=0;}
    bool decode(U w,U h,U pw,U ph){
        controls.clear();
        width=pw;height=ph;sx=2.f/pw;sy=2.f/ph;
        if(!replay(*this,frame.data(),U(frame.size()),atlas.data(),w,h,pw,ph))return false;
        recording->finish();
        if(!filtered())recording->valid=false; // legacy pass owns the drawable, not the retained plane
        return true;
    }
    void node(const Byte* p){
        U links=word(p+20),style=word(p+24),n=word(p+28);
        const char* name=reinterpret_cast<const char*>(p+40);
        controls.push_back({word(p+4),word(p+8),word(p+12),word(p+16),
          links&65535,links>>16,style&255,(style>>8)&255,style>>16,word(p+32),
          std::string(name,n),std::string(name+n,word(p+36))});
    }
    App app;
    std::vector<Byte> atlas,frame;
    std::vector<Vertex> vertices;
    Color background{};
    float sx=0,sy=0;
    void clear(Color c){vertices.clear();background=c;recording->begin(width,height,c);}
    void draw(const Quad& q){
        recording->append(q);
        auto b=q.box,v=q.visible;
        float cx=(b.l+b.r)*.5f,cy=(b.t+b.b)*.5f;
        auto vertex=[&](float x,float y){
            vertices.push_back({x*sx-1,1-y*sy,q.u(x),q.v(y),x-cx,y-cy,
                b.r-cx-q.radius,b.b-cy-q.radius,q.ink(y),q.radius,{}});
        };
        vertex(v.l,v.t);vertex(v.r,v.t);vertex(v.l,v.b);
        vertex(v.l,v.b);vertex(v.r,v.t);vertex(v.r,v.b);
    }
    bool update(U kind,U w,U h,U x,U y,U flags,U pw,U ph,const std::string& text={}){
        if(!w||!h||!pw||!ph||pw>8192||ph>8192||pw*ph>16777216)return false;
        return app.request(kind,w,h,x,y,(1000*pw+w/2)/w,flags,frame,text)&&decode(w,h,pw,ph);
    }
};
}
