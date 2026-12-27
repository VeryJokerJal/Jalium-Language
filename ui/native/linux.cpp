#include "vulkan.hpp"
#include "system-font.hpp"
#include <pango/pangocairo.h>
static void systemGlyphs(ui::Scene& scene){
    auto surface=cairo_image_surface_create(CAIRO_FORMAT_A8,32,32);
    auto ctx=cairo_create(surface);
    auto layout=pango_cairo_create_layout(ctx);
    auto font=pango_font_description_from_string("Sans Medium 26px");
    pango_layout_set_font_description(layout,font);
    ui::systemFont(scene,[&](char16_t c,ui::Byte* out){
        char text[6];
        pango_layout_set_text(layout,text,g_unichar_to_utf8(c,text));
        cairo_set_operator(ctx,CAIRO_OPERATOR_CLEAR);cairo_paint(ctx);
        cairo_set_operator(ctx,CAIRO_OPERATOR_OVER);
        cairo_move_to(ctx,3,25-pango_layout_get_baseline(layout)/double(PANGO_SCALE));
        pango_cairo_show_layout(ctx,layout);
        cairo_surface_flush(surface);
        auto pixels=cairo_image_surface_get_data(surface);
        for(int i=0;i<32;++i)memcpy(out+i*512,pixels+i*32,32);
        int width=0;pango_layout_get_pixel_size(layout,&width,nullptr);
        return width;
    });
    pango_font_description_free(font);g_object_unref(layout);
    cairo_destroy(ctx);cairo_surface_destroy(surface);
}
#include "replay.hpp"
#include "frame-clock.hpp"
#include <chrono>
#include <X11/Xutil.h>
#include <wayland-client.h>
#include "xdg-shell.h"
#include <linux/input-event-codes.h>
#include <memory>
#include <cstdlib>
#include <climits>
#include <dlfcn.h>

struct WindowApp {
    ui::Scene scene;
    std::string folder;
    U w=900,h=560,scale=1;
    bool keyboard=false,done=false,trace=false;
    std::unique_ptr<Vulkan> gpu;
    using Clock=std::chrono::steady_clock;
    ui::FrameClock clock;
    static ui::FrameClock::Time now(){
        return std::chrono::duration_cast<std::chrono::microseconds>(Clock::now().time_since_epoch()).count();
    }
    void draw(U kind=1,U x=0,U y=0){
        if(!w||!h||done)return;
        bool started=scene.animated();
        if(!scene.update(kind,w,h,x,y,keyboard,w*scale,h*scale))throw std::runtime_error("invalid scene frame");
        if(!started&&scene.animated())clock.start(now(),60);
        gpu->present(scene,w*scale,h*scale);
        if(trace)fprintf(stderr,"frame %ux%u scale=%u state=%u\n",w,h,scale,scene.app.state);
    }
    bool frameDue(int fd){
        if(!scene.animated())return false;
        pollfd p{fd,POLLIN,0};
        if(poll(&p,1,int((clock.wait(now())+999)/1000))!=0)return false;
        if(auto ms=clock.advance(now()))draw(17,ms);
        return true;
    }
    void key(U k){
        if(k==KEY_ESC){done=true;return;}
        if(k==KEY_SPACE||k==KEY_ENTER||k==KEY_TAB){
            keyboard=true;draw(k==KEY_TAB?1:3);
        }
    }
    void test(){
        draw();draw(2,w/2+180,h-91);
        if(scene.app.state!=1)throw std::runtime_error("click failed");
        key(KEY_SPACE);
        if(scene.app.state)throw std::runtime_error("keyboard failed");
    }
};

static void x11(WindowApp& a,bool verify){
    Display* display=XOpenDisplay(nullptr);
    if(!display)throw std::runtime_error("cannot open X11 DISPLAY");
    Window win=XCreateSimpleWindow(display,DefaultRootWindow(display),0,0,a.w,a.h,0,0,0);
    XStoreName(display,win,"Jalium UI - Vulkan");
    XSizeHints hints{};
    hints.flags=PMinSize|PMaxSize;hints.min_width=280;hints.min_height=240;
    hints.max_width=hints.max_height=4096;
    XSetWMNormalHints(display,win,&hints);
    XSelectInput(display,win,ExposureMask|StructureNotifyMask|ButtonPressMask|KeyPressMask);
    Atom close=XInternAtom(display,"WM_DELETE_WINDOW",False);
    XSetWMProtocols(display,win,&close,1);
    XMapWindow(display,win);XSync(display,False);
    auto init=[&]{
        a.gpu=std::make_unique<Vulkan>();auto& gpu=*a.gpu;
        gpu.open(VK_KHR_XLIB_SURFACE_EXTENSION_NAME);
        VkXlibSurfaceCreateInfoKHR ci{VK_STRUCTURE_TYPE_XLIB_SURFACE_CREATE_INFO_KHR};
        ci.dpy=display;ci.window=win;
        check(vkCreateXlibSurfaceKHR(gpu.instance,&ci,nullptr,&gpu.surface));
        gpu.start(a.scene,a.folder);
    };
    init();
    bool mapped=true;
    if(verify){a.test();XResizeWindow(display,win,360,640);XFlush(display);}
    while(!a.done){
        try{
            if(mapped&&!XPending(display)&&a.frameDue(ConnectionNumber(display)))continue;
            XEvent e;XNextEvent(display,&e);
            switch(e.type){
            case ClientMessage:if(Atom(e.xclient.data.l[0])==close)a.done=true;break;
            case DestroyNotify:a.done=true;win=0;break;
            case MapNotify:mapped=true;a.clock.start(a.now(),60);break;
            case UnmapNotify:mapped=false;break;
            case ConfigureNotify:
                a.w=e.xconfigure.width;a.h=e.xconfigure.height;
                if(mapped)a.draw();
                if(verify&&a.w==360)a.done=true;
                break;
            case Expose:if(mapped&&!e.xexpose.count)a.draw();break;
            case ButtonPress:if(e.xbutton.button==1){a.keyboard=false;a.draw(2,e.xbutton.x,e.xbutton.y);}break;
            case KeyPress:{
                auto sym=XLookupKeysym(&e.xkey,0);
                a.key(sym==XK_Escape?KEY_ESC:sym==XK_space?KEY_SPACE:sym==XK_Return?KEY_ENTER:sym==XK_Tab?KEY_TAB:0);
                break;
            }
            }
        }catch(VkResult result){
            if(result!=VK_ERROR_DEVICE_LOST&&result!=VK_ERROR_SURFACE_LOST_KHR)throw;
            a.gpu.reset();init();a.draw();
        }
    }
    a.gpu.reset();
    if(win)XDestroyWindow(display,win);
    XCloseDisplay(display);
}

struct Wayland {
    WindowApp& app;
    wl_display* display{};
    wl_registry* registry{};
    wl_compositor* compositor{};
    wl_surface* surface{};
    wl_seat* seat{};
    wl_pointer* pointer{};
    wl_keyboard* keyboard{};
    xdg_wm_base* wm{};
    xdg_surface* shell{};
    xdg_toplevel* top{};
    U x=0,y=0,nextW=900,nextH=560;
    bool ready=false,dirty=false;
    struct Action {U key,x,y;};
    std::vector<Action> actions;
    static Wayland& self(void* p){return *static_cast<Wayland*>(p);}
    static void global(void* p,wl_registry* r,U id,const char* name,U version){
        auto& s=self(p);
        if(!strcmp(name,"wl_compositor"))s.compositor=(wl_compositor*)wl_registry_bind(r,id,&wl_compositor_interface,std::min(version,4u));
        if(!strcmp(name,"xdg_wm_base"))s.wm=(xdg_wm_base*)wl_registry_bind(r,id,&xdg_wm_base_interface,1);
        if(!strcmp(name,"wl_seat")&&!s.seat){
            s.seat=(wl_seat*)wl_registry_bind(r,id,&wl_seat_interface,1);
            static const wl_seat_listener listener{capabilities};
            wl_seat_add_listener(s.seat,&listener,p);
        }
    }
    static void capabilities(void* p,wl_seat* seat,U caps){
        auto& s=self(p);
        if((caps&WL_SEAT_CAPABILITY_POINTER)&&!s.pointer){
            static const wl_pointer_listener listener{
                [](void* p,wl_pointer*,U,wl_surface*,wl_fixed_t x,wl_fixed_t y){move(p,x,y);},
                [](void*,wl_pointer*,U,wl_surface*){},
                [](void* p,wl_pointer*,U,wl_fixed_t x,wl_fixed_t y){move(p,x,y);},
                [](void* p,wl_pointer*,U,U,U button,U state){
                    auto& s=self(p);
                    if(button==BTN_LEFT&&state==WL_POINTER_BUTTON_STATE_PRESSED)s.actions.push_back({0,s.x,s.y});
                },
                [](void*,wl_pointer*,U,U,wl_fixed_t){}
            };
            s.pointer=wl_seat_get_pointer(seat);wl_pointer_add_listener(s.pointer,&listener,p);
        }
        if((caps&WL_SEAT_CAPABILITY_KEYBOARD)&&!s.keyboard){
            static const wl_keyboard_listener listener{
                [](void*,wl_keyboard*,U,int fd,U){close(fd);},
                [](void*,wl_keyboard*,U,wl_surface*,wl_array*){},
                [](void*,wl_keyboard*,U,wl_surface*){},
                [](void* p,wl_keyboard*,U,U,U key,U state){
                    if(state==WL_KEYBOARD_KEY_STATE_PRESSED)self(p).actions.push_back({key,0,0});
                },
                [](void*,wl_keyboard*,U,U,U,U,U){}
            };
            s.keyboard=wl_seat_get_keyboard(seat);wl_keyboard_add_listener(s.keyboard,&listener,p);
        }
    }
    static void move(void* p,wl_fixed_t x,wl_fixed_t y){
        self(p).x=wl_fixed_to_int(x);self(p).y=wl_fixed_to_int(y);
    }
    void init(){
        display=wl_display_connect(nullptr);
        if(!display)throw std::runtime_error("cannot connect to WAYLAND_DISPLAY");
        registry=wl_display_get_registry(display);
        static const wl_registry_listener gl{global,[](void*,wl_registry*,U){}};
        wl_registry_add_listener(registry,&gl,this);
        wl_display_roundtrip(display);
        if(!compositor||!wm)throw std::runtime_error("Wayland xdg-shell unavailable");
        static const xdg_wm_base_listener ping{[](void*,xdg_wm_base* w,U serial){xdg_wm_base_pong(w,serial);}};
        xdg_wm_base_add_listener(wm,&ping,this);
        surface=wl_compositor_create_surface(compositor);
        shell=xdg_wm_base_get_xdg_surface(wm,surface);
        static const xdg_surface_listener configure{[](void* p,xdg_surface* shell,U serial){
            auto& s=self(p);
            xdg_surface_ack_configure(shell,serial);
            s.app.w=s.nextW;s.app.h=s.nextH;s.ready=s.dirty=true;
        }};
        xdg_surface_add_listener(shell,&configure,this);
        top=xdg_surface_get_toplevel(shell);
        static const xdg_toplevel_listener sizing{
            [](void* p,xdg_toplevel*,int32_t w,int32_t h,wl_array*){
                if(w>0)self(p).nextW=std::clamp(w,280,4096);
                if(h>0)self(p).nextH=std::clamp(h,240,4096);
            },
            [](void* p,xdg_toplevel*){self(p).app.done=true;}
        };
        xdg_toplevel_add_listener(top,&sizing,this);
        xdg_toplevel_set_title(top,"Jalium 光景");
        xdg_toplevel_set_min_size(top,280,240);xdg_toplevel_set_max_size(top,4096,4096);
        wl_surface_commit(surface);
        while(!ready&&!app.done)dispatch();
    }
    void dispatch(){
        if(wl_display_dispatch(display)<0)throw std::runtime_error("Wayland connection lost");
    }
    void device(){
        app.gpu=std::make_unique<Vulkan>();auto& gpu=*app.gpu;
        gpu.open(VK_KHR_WAYLAND_SURFACE_EXTENSION_NAME);
        VkWaylandSurfaceCreateInfoKHR ci{VK_STRUCTURE_TYPE_WAYLAND_SURFACE_CREATE_INFO_KHR};
        ci.display=display;ci.surface=surface;
        check(vkCreateWaylandSurfaceKHR(gpu.instance,&ci,nullptr,&gpu.surface));
        gpu.start(app.scene,app.folder);
    }
    void run(bool verify){
        init();device();
        if(verify){app.test();app.w=360;app.h=640;app.draw();return;}
        while(!app.done){
            try{
                if(dirty){app.draw();dirty=false;}
                if(actions.empty()&&app.scene.animated()){
                    wl_display_flush(display);
                    if(app.frameDue(wl_display_get_fd(display)))continue;
                }
                for(auto event:actions){
                    if(event.key)app.key(event.key);
                    else {app.keyboard=false;app.draw(2,event.x,event.y);}
                }
            }catch(VkResult result){
                if(result!=VK_ERROR_DEVICE_LOST&&result!=VK_ERROR_SURFACE_LOST_KHR)throw;
                app.gpu.reset();device();app.draw();
            }
            actions.clear();
            if(!app.done)dispatch();
        }
    }
    ~Wayland(){
        app.gpu.reset();
        if(top)xdg_toplevel_destroy(top);
        if(shell)xdg_surface_destroy(shell);
        if(surface)wl_surface_destroy(surface);
        if(pointer)wl_pointer_destroy(pointer);
        if(keyboard)wl_keyboard_destroy(keyboard);
        if(seat)wl_seat_destroy(seat);
        if(wm)xdg_wm_base_destroy(wm);
        if(compositor)wl_compositor_destroy(compositor);
        if(registry)wl_registry_destroy(registry);
        if(display)wl_display_disconnect(display);
    }
};

int main(int argc,char** argv){
    if(argc<2){fputs("Usage: vulkan SCENE [--verify]\n",stderr);return 64;}
    WindowApp app;
    char path[PATH_MAX];
    auto n=readlink("/proc/self/exe",path,sizeof(path));
    if(n<0||size_t(n)==sizeof(path))return 66;
    app.folder.assign(path,n);app.folder.resize(app.folder.rfind('/')+1);
    systemGlyphs(app.scene);
    if(argc==4&&!strcmp(argv[1],"--replay")){
        try{
            Vulkan device;
            device.open(nullptr);device.start(app.scene,app.folder);
            return ui::replayFile(app.scene,fopen(argv[2],"rb"),fopen(argv[3],"w+b"),
                [&](const ui::ComputePlan& plan){return device.render(plan);});
        }catch(VkResult r){fprintf(stderr,"Vulkan replay: %d\n",r);}
        catch(const std::exception& e){fprintf(stderr,"Vulkan replay: %s\n",e.what());}
        return 69;
    }
    if(!app.scene.app.start(argv[1])){
        fputs("Jalium UI Linux: cannot start scene\n",stderr);return 66;
    }
    bool verify=argc==3&&!strcmp(argv[2],"--verify");
    app.trace=verify||getenv("JALIUM_UI_TRACE");
    try{
        bool gtk=access((app.folder+"controls.so").c_str(),R_OK)==0;
        app.scene.expandVertices=!gtk;
        app.scene.drawSwitches=gtk;
        app.scene.shaderShapes=gtk;
        if(!app.scene.update(1,app.w,app.h,0,0,0,app.w,app.h))return 65;
        // Shipped windows share client-side decorations. Standalone WSI
        // remains available to minimal installations without the GTK bridge.
        if(!app.scene.controls.empty()||gtk){
            app.scene.invalidate();
            void* lib=dlopen((app.folder+"controls.so").c_str(),RTLD_NOW);
            if(!lib)throw std::runtime_error(dlerror());
            auto run=reinterpret_cast<ui::RunControls>(dlsym(lib,"jalControlsV2"));
            if(!run)throw std::runtime_error("Incompatible controls.so. Rebuild both Linux UI components");
            return run(ui::controlsLayout,&app.scene,verify,app.folder.c_str());
        }
        if(getenv("WAYLAND_DISPLAY"))Wayland{app}.run(verify);
        else x11(app,verify);
        return 0;
    }catch(VkResult error){
        fprintf(stderr,"Jalium UI Linux / Vulkan: VkResult %d. Check Vulkan ICD, WSI and graphics queue.\n",error);
    }catch(const std::exception& error){
        fprintf(stderr,"Jalium UI Linux / Vulkan: %s. Check session, scene and driver.\n",error.what());
    }
    return 69;
}
