// Loaded only for scenes with interactive nodes. GSK renders geometry through
// Vulkan, GTK supplies the Wayland/X11 IM context, Pango, clipboard and AT-SPI.
#include "host.hpp"
#include <gtk/gtk.h>
#include "vulkan.hpp"
#include "gtk-frame.hpp"
#include <map>
#include <set>
using ui::U;
struct Session {
    ui::Scene* scene;
    GtkWidget *window,*layer,*canvas;
    GMainLoop* loop;
    std::map<U,GtkWidget*> items;
    std::map<U,ui::Control> previous;
    GtkCssProvider* style=nullptr;
    std::string rules;
    bool syncing=false;
    U width=900,height=560,resizeJob=0;
    int result=0;
    const char* folder=nullptr;
    std::unique_ptr<Vulkan> gpu;
    GdkTexture* texture=nullptr;
    guint callback=0,ticks=0;
    bool dragging=false,keyboard=false;
    gint64 lastTick=0;
    bool compute();
    void update(U kind,U id=0,U y=0,const std::string& text={});
};
static GdkRGBA rgba(ui::Color c){
    if(!c.a)return {};
    return {c.r/c.a,c.g/c.a,c.b/c.a,c.a};
}
struct Paint {
    GtkSnapshot* snapshot;
    const ui::Byte* font;
    float w,h;
    void node(const ui::Byte*){}
    void animate(){}
    void effect(const ui::Byte*,ui::Bounds,ui::Bounds,float,float){}
    void clear(ui::Color c){
        auto bg=rgba(c);
        graphene_rect_t box=GRAPHENE_RECT_INIT(0,0,w,h);
        gtk_snapshot_append_color(snapshot,&bg,&box);
    }
    void draw(const ui::Quad& q){
        auto b=q.box,v=q.visible;
        auto a=rgba(q.top),z=rgba(q.bottom);
        graphene_rect_t box=GRAPHENE_RECT_INIT(b.l,b.t,b.r-b.l,b.b-b.t);
        graphene_rect_t clip=GRAPHENE_RECT_INIT(v.l,v.t,v.r-v.l,v.b-v.t);
        bool cropped=v.l!=b.l||v.r!=b.r||v.t!=b.t||v.b!=b.b;
        if(cropped)gtk_snapshot_push_clip(snapshot,&clip);
        if(q.radius){
            GskRoundedRect path;
            gtk_snapshot_push_rounded_clip(snapshot,gsk_rounded_rect_init_from_rect(&path,&box,q.radius));
        }
        if(q.slot){
            unsigned char pixels[4096];
            for(U i=0;i<1024;++i){
                auto alpha=font[2048+(q.slot/16*32+i/32)*512+q.slot%16*32+i%32];
                auto p=pixels+4*i;
                p[0]=a.red*255;p[1]=a.green*255;p[2]=a.blue*255;p[3]=a.alpha*alpha;
            }
            auto bytes=g_bytes_new(pixels,sizeof(pixels));
            auto texture=gdk_memory_texture_new(32,32,GDK_MEMORY_R8G8B8A8,bytes,128);
            gtk_snapshot_append_texture(snapshot,texture,&box);
            g_object_unref(texture);g_bytes_unref(bytes);
        }else if(gdk_rgba_equal(&a,&z))gtk_snapshot_append_color(snapshot,&a,&box);
        else{
            graphene_point_t from={b.l,b.t},to={b.l,b.b};
            GskColorStop stops[]={{0,a},{1,z}};
            gtk_snapshot_append_linear_gradient(snapshot,&box,&from,&to,stops,2);
        }
        if(q.radius)gtk_snapshot_pop(snapshot);
        if(cropped)gtk_snapshot_pop(snapshot);
    }
};
// Only the live IM context draws marked text and selection. All other
// controls are painted in scene order, independent of the GTK widget theme.
static void paintControls(Session& s,GtkSnapshot* snap){
    for(auto& c:s.scene->controls){
        auto it=s.items.find(c.id);
        if(it==s.items.end()||c.role==5||(c.flags&64))continue;
        auto w=it->second;
        auto ink=rgba(ui::color(c.ink));
        float x=c.x,y=c.y,width=c.w,height=c.h;
        graphene_rect_t area=GRAPHENE_RECT_INIT(x,y,width,height);
        gtk_snapshot_push_clip(snap,&area);
        if(!c.enabled())gtk_snapshot_push_opacity(snap,.55);
        auto pill=[&](float l,float t,float a,float b,U color){
            auto bg=rgba(ui::color(color));
            graphene_rect_t box=GRAPHENE_RECT_INIT(l,t,a,b);
            GskRoundedRect path;
            gtk_snapshot_push_rounded_clip(snap,gsk_rounded_rect_init_from_rect(&path,&box,b/2));
            gtk_snapshot_append_color(snap,&bg,&box);gtk_snapshot_pop(snap);
        };
        if(c.role==4){
            float l=x+width-46,t=y+height/2-13;
            pill(l,t,44,26,c.selected()?0xff145b60:0xff687780);
            pill(l+(c.selected()?21:3),t+3,20,20,0xffffffff);
            width=std::max(0.f,width-52);
        }
        auto text=gtk_widget_create_pango_layout(s.canvas,c.name.c_str());
        auto font=pango_font_description_new();
        pango_font_description_set_family(font,"Sans");
        pango_font_description_set_absolute_size(font,c.size*PANGO_SCALE);
        if(c.flags&16)pango_font_description_set_weight(font,PANGO_WEIGHT_SEMIBOLD);
        pango_layout_set_font_description(text,font);
        pango_font_description_free(font);
        pango_layout_set_width(text,width*PANGO_SCALE);
        pango_layout_set_ellipsize(text,PANGO_ELLIPSIZE_END);
        if(c.flags&8)pango_layout_set_alignment(text,PANGO_ALIGN_CENTER);
        int h=0;pango_layout_get_pixel_size(text,nullptr,&h);
        bool down=gtk_widget_get_state_flags(w)&GTK_STATE_FLAG_ACTIVE;
        graphene_point_t at={x,y+(height-h)/2+down};
        gtk_snapshot_save(snap);gtk_snapshot_translate(snap,&at);
        gtk_snapshot_append_layout(snap,text,&ink);
        gtk_snapshot_restore(snap);g_object_unref(text);
        if(gtk_widget_has_focus(w)){
            GskRoundedRect path;
            float widths[4]={3,3,3,3};auto ring=rgba(ui::color(0xff116e96));
            GdkRGBA colors[4]={ring,ring,ring,ring};
            gtk_snapshot_append_border(snap,gsk_rounded_rect_init_from_rect(&path,&area,11),widths,colors);
        }
        if(!c.enabled())gtk_snapshot_pop(snap);
        gtk_snapshot_pop(snap);
    }
}
struct JalCanvas {GtkWidget base;Session* session;};
struct JalCanvasClass {GtkWidgetClass base;};
G_DEFINE_TYPE(JalCanvas,jal_canvas,GTK_TYPE_WIDGET)
static void jal_canvas_init(JalCanvas*){}
static void jal_canvas_class_init(JalCanvasClass* klass){
    GTK_WIDGET_CLASS(klass)->size_allocate=[](GtkWidget* widget,int width,int height,int){
        auto s=reinterpret_cast<JalCanvas*>(widget)->session;
        if(width<280||height<(s->scene->controls.empty()?240:480)||(width==int(s->width)&&height==int(s->height)))return;
        s->width=width;s->height=height;
        if(!s->resizeJob)s->resizeJob=g_idle_add([](void* ptr)->gboolean{
            auto session=static_cast<Session*>(ptr);
            session->resizeJob=0;
            session->update(15);
            return G_SOURCE_REMOVE;
        },s);
    };
    GTK_WIDGET_CLASS(klass)->snapshot=[](GtkWidget* widget,GtkSnapshot* snap){
        auto& s=*reinterpret_cast<JalCanvas*>(widget)->session;
        auto& scene=*s.scene;
        if(s.texture){
            graphene_rect_t area=GRAPHENE_RECT_INIT(0,0,float(s.width),float(s.height));
            gtk_snapshot_append_texture(snap,s.texture,&area);
            paintControls(s,snap);
            return;
        }
        Paint paint{snap,scene.atlas.data(),float(s.width),float(s.height)};
        ui::replay(paint,scene.frame.data(),scene.frame.size(),paint.font,s.width,s.height,s.width,s.height);
        paintControls(s,snap);
    };
}
static U idOf(GtkWidget* w){return GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(w),"jal-id"));}
static void activate(GtkWidget* w,Session* s){if(!s->syncing)s->update(6,idOf(w));}
static void changed(GtkEditable* field,Session* s){
    if(s->syncing)return;
    std::string text=gtk_editable_get_text(field);
    if(text.size()>4096){gtk_widget_error_bell(GTK_WIDGET(field));s->update(1);return;}
    s->update(7,idOf(GTK_WIDGET(field)),0,text);
}
bool Session::compute(){
    if(!scene->filtered()){g_clear_object(&texture);return true;}
    if(!gpu){
        gpu=std::make_unique<Vulkan>();
        gpu->open(nullptr);gpu->start(*scene,folder);
        // The first GTK update already has the frame. Re-decode it after
        // initializing the device, without asking the application to advance.
        if(!scene->decode(width,height,scene->width,scene->height))return false;
    }
    auto& plan=scene->plan;
    if(!plan.build(*scene->recording,scene->atlas.data(),false))return false;
    if(!plan.jobs.empty()){
        auto data=g_bytes_new(gpu->render(plan),plan.planeBytes());
        auto next=gdk_memory_texture_new(plan.width,plan.height,GDK_MEMORY_R8G8B8A8_PREMULTIPLIED,data,plan.pitch*4);
        g_bytes_unref(data);
        g_clear_object(&texture);texture=next;
    }
    return texture!=nullptr;
}
static gboolean tick(GtkWidget*,GdkFrameClock* clock,gpointer p){
    auto s=static_cast<Session*>(p);
    auto now=gdk_frame_clock_get_frame_time(clock);
    U delta=U(std::clamp<gint64>((now-s->lastTick)/1000,1,3600000));
    ++s->ticks;s->lastTick=now;s->callback=0;
    s->update(17,delta);
    return G_SOURCE_REMOVE;
}
void Session::update(U kind,U id,U y,const std::string& text){
    if(syncing)return;
    syncing=true;
    U scale=gtk_widget_get_scale_factor(window);
    gboolean motion=TRUE,dark=FALSE;
    gchar* theme=nullptr;
    g_object_get(gtk_widget_get_settings(window),"gtk-enable-animations",&motion,
        "gtk-application-prefer-dark-theme",&dark,"gtk-theme-name",&theme,nullptr);
    U flags=keyboard|(motion?0:8)|(dark||(theme&&strstr(theme,"dark"))?16:0)|(theme&&strstr(theme,"HighContrast")?4:0);
    g_free(theme);
    if(!scene->update(kind,width,height,id,y,flags,width*scale,height*scale,text)){
        result=65;g_main_loop_quit(loop);return;
    }
    for(int attempt=0;;++attempt){
        try{
            if(!compute())throw std::runtime_error("invalid material work plan");
            break;
        }catch(VkResult r){
            if(!attempt&&r==VK_ERROR_DEVICE_LOST){gpu.reset();continue;}
            fprintf(stderr,"Vulkan material error %d\n",r);result=69;g_main_loop_quit(loop);return;
        }catch(const std::exception& e){
            fprintf(stderr,"Vulkan material error %s\n",e.what());result=69;g_main_loop_quit(loop);return;
        }
    }
    if(scene->animated()&&motion){
        if(!callback){
            if(kind!=17)lastTick=g_get_monotonic_time();
            callback=gtk_widget_add_tick_callback(canvas,tick,this,nullptr);
        }
    }else if(callback){gtk_widget_remove_tick_callback(canvas,callback);callback=0;}
    std::set<U> seen;
    std::string css="#jal-caption-action {padding:0; min-width:0; min-height:0; border:0; background:transparent; box-shadow:none;}"
        "#jal-caption-action:hover {background:alpha(currentColor,0.12);}"
        "#jal-controls button {border-radius:12px;} "
        "#jal-controls :focus-visible {outline:2px solid #116e96;}"
        "#jal-controls button:hover {background:rgba(20,91,96,0.1);}";
    for(auto& c:scene->controls){
        if(c.role==1||c.role==13){if(!c.parent)gtk_window_set_title(GTK_WINDOW(window),c.name.c_str());continue;}
        if(c.role==8){gtk_accessible_update_property(GTK_ACCESSIBLE(canvas),GTK_ACCESSIBLE_PROPERTY_LABEL,c.name.c_str(),-1);continue;}
        seen.insert(c.id);
        char rule[240];
        snprintf(rule,sizeof(rule),"#jal-controls #jal%u {background:transparent; border:0; box-shadow:none;"
            "padding:0; color:#%06x; font-size:%upx; font-weight:%s;font-style:%s;}",c.id,c.ink&0xffffff,c.size,c.flags&16?"bold":"normal",c.role==2&&(c.flags&32)?"italic":"normal");
        css+=rule;
        auto& w=items[c.id];
        const auto& old=previous[c.id];
        // A moving lens rarely changes any widget. Avoid resetting focus,
        // accessible properties and text state on each animation tick.
        if(w&&c.role!=4&&c.role!=5&&old.role==c.role&&old.flags==c.flags&&old.ink==c.ink&&old.size==c.size&&
           old.x==c.x&&old.y==c.y&&old.w==c.w&&old.h==c.h&&old.name==c.name&&old.value==c.value)continue;
        previous[c.id]=c;
        if(w&&GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(w),"jal-role"))!=c.role){
            gtk_fixed_remove(GTK_FIXED(layer),w);w=nullptr;
        }
        if(!w){
            if(c.role==5){
                w=gtk_entry_new();
                g_signal_connect(w,"changed",G_CALLBACK(changed),this);
            }else if(c.role==4){
                w=GTK_WIDGET(g_object_new(GTK_TYPE_TOGGLE_BUTTON,"accessible-role",GTK_ACCESSIBLE_ROLE_CHECKBOX,nullptr));
                auto row=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,8);
                gtk_box_append(GTK_BOX(row),gtk_image_new());
                gtk_box_append(GTK_BOX(row),gtk_label_new(""));
                gtk_button_set_child(GTK_BUTTON(w),row);
                g_signal_connect(w,"toggled",G_CALLBACK(activate),this);
            }else if(c.interactive()){
                w=gtk_button_new();
                g_signal_connect(w,"clicked",G_CALLBACK(activate),this);
            }else{
                w=gtk_label_new("");
                // Decorative labels may overlap a text field (e.g. a placeholder).
                gtk_widget_set_can_target(w,FALSE);
                gtk_label_set_ellipsize(GTK_LABEL(w),PANGO_ELLIPSIZE_END);
                gtk_label_set_xalign(GTK_LABEL(w),c.flags&8?.5f:0.f);
            }
            gtk_widget_set_name(w,("jal"+std::to_string(c.id)).c_str());
            g_object_set_data(G_OBJECT(w),"jal-id",GUINT_TO_POINTER(c.id));
            g_object_set_data(G_OBJECT(w),"jal-role",GUINT_TO_POINTER(c.role));
            if(c.role!=5){
                gtk_widget_set_opacity(w,0);
                g_signal_connect_swapped(w,"state-flags-changed",G_CALLBACK(gtk_widget_queue_draw),canvas);
            }
            gtk_fixed_put(GTK_FIXED(layer),w,c.x,c.y);
        }
        if(c.role==5){
            if(c.value!=gtk_editable_get_text(GTK_EDITABLE(w)))gtk_editable_set_text(GTK_EDITABLE(w),c.value.c_str());
        }else if(c.role==4){
            auto row=gtk_button_get_child(GTK_BUTTON(w));
            gtk_image_set_from_icon_name(GTK_IMAGE(gtk_widget_get_first_child(row)),
                c.selected()?"object-select-symbolic":"list-remove-symbolic");
            gtk_label_set_text(GTK_LABEL(gtk_widget_get_last_child(row)),c.name.c_str());
            gtk_toggle_button_set_active(GTK_TOGGLE_BUTTON(w),c.selected());
            gtk_accessible_update_state(GTK_ACCESSIBLE(w),GTK_ACCESSIBLE_STATE_CHECKED,
                c.selected()?GTK_ACCESSIBLE_TRISTATE_TRUE:GTK_ACCESSIBLE_TRISTATE_FALSE,-1);
        }else if(c.interactive()){
            gtk_button_set_label(GTK_BUTTON(w),c.name.c_str());
            if(c.role==3&&!c.value.empty()){
                // The automatic labelled-by link to the glyph takes precedence
                // over the descriptive name in the AT-SPI name computation.
                gtk_accessible_reset_relation(GTK_ACCESSIBLE(w),GTK_ACCESSIBLE_RELATION_LABELLED_BY);
                auto glyph=gtk_button_get_child(GTK_BUTTON(w));
                if(glyph)gtk_accessible_update_property(GTK_ACCESSIBLE(glyph),
                    GTK_ACCESSIBLE_PROPERTY_LABEL,c.value.c_str(),-1);
            }
            if(c.flags&128)gtk_accessible_update_state(GTK_ACCESSIBLE(w),GTK_ACCESSIBLE_STATE_PRESSED,
                c.selected()?GTK_ACCESSIBLE_TRISTATE_TRUE:GTK_ACCESSIBLE_TRISTATE_FALSE,-1);
        }else gtk_label_set_text(GTK_LABEL(w),c.name.c_str());
        gtk_accessible_update_property(GTK_ACCESSIBLE(w),GTK_ACCESSIBLE_PROPERTY_LABEL,c.role==3&&!c.value.empty()?c.value.c_str():c.name.c_str(),-1);
        gtk_widget_set_sensitive(w,c.enabled());
        int inset=c.role==5&&c.w>24?10:0;
        gtk_fixed_move(GTK_FIXED(layer),w,c.x+inset,c.y);
        gtk_widget_set_size_request(w,c.w-inset*2,c.h);
        gtk_widget_set_visible(w,!(c.flags&64));
        if(c.flags&4)gtk_widget_grab_focus(w);
    }
    for(auto it=items.begin();it!=items.end();){
        if(seen.count(it->first)){++it;continue;}
        previous.erase(it->first);
        gtk_fixed_remove(GTK_FIXED(layer),it->second);it=items.erase(it);
    }
    if(rules!=css){
        rules=std::move(css);
#if GTK_CHECK_VERSION(4,12,0)
        gtk_css_provider_load_from_string(style,rules.c_str());
#else
        gtk_css_provider_load_from_data(style,rules.data(),rules.size());
#endif
    }
    gtk_widget_queue_draw(canvas);
    syncing=false;
}
extern "C" int jalControls(ui::Scene* scene,bool verify,const char* folder){
    g_setenv("GSK_RENDERER","vulkan",TRUE);
    if(!gtk_init_check())return 69;
    Session s{scene};s.folder=folder;
    s.loop=g_main_loop_new(nullptr,FALSE);
    s.window=gtk_window_new();
    gtk_window_set_title(GTK_WINDOW(s.window),"Jalium 光景");
    installFrame(GTK_WINDOW(s.window));
    gtk_window_set_default_size(GTK_WINDOW(s.window),900,596);
    gtk_widget_set_size_request(s.window,280,scene->controls.empty()?276:516);
    auto overlay=gtk_overlay_new();
    s.canvas=GTK_WIDGET(g_object_new(jal_canvas_get_type(),nullptr));
    reinterpret_cast<JalCanvas*>(s.canvas)->session=&s;
    gtk_overlay_set_child(GTK_OVERLAY(overlay),s.canvas);
    s.layer=gtk_fixed_new();
    gtk_widget_set_name(s.layer,"jal-controls");
    auto display=gtk_widget_get_display(s.window);
    s.style=gtk_css_provider_new();
    gtk_style_context_add_provider_for_display(display,GTK_STYLE_PROVIDER(s.style),GTK_STYLE_PROVIDER_PRIORITY_APPLICATION);
    gtk_overlay_add_overlay(GTK_OVERLAY(overlay),s.layer);
    gtk_window_set_child(GTK_WINDOW(s.window),overlay);
    g_signal_connect(s.window,"close-request",G_CALLBACK(+[](GtkWindow*,Session* s)->gboolean{
        g_main_loop_quit(s->loop);return TRUE;
    }),&s);
    auto click=gtk_gesture_click_new();
    g_signal_connect(click,"pressed",G_CALLBACK(+[](GtkGestureClick*,int,double x,double y,Session* s){s->keyboard=false;s->dragging=!s->scene->controls.empty();s->update(s->dragging?11:2,std::max(x,0.0),std::max(y,0.0));}),&s);
    g_signal_connect(click,"released",G_CALLBACK(+[](GtkGestureClick*,int,double x,double y,Session* s){if(!s->dragging)return;s->dragging=false;s->update(12,std::max(x,0.0),std::max(y,0.0));}),&s);
    g_signal_connect(click,"cancel",G_CALLBACK(+[](GtkGesture*,GdkEventSequence*,Session* s){if(s->dragging)s->update(13);s->dragging=false;}),&s);
    gtk_widget_add_controller(s.layer,GTK_EVENT_CONTROLLER(click));
    auto movement=gtk_event_controller_motion_new();
    g_signal_connect(movement,"motion",G_CALLBACK(+[](GtkEventControllerMotion*,double x,double y,Session* s){
        if(s->dragging)s->update(16,U(std::max(0.0,x)),U(std::max(0.0,y)));
    }),&s);
    gtk_widget_add_controller(s.layer,movement);
    auto keys=gtk_event_controller_key_new();
    g_signal_connect(keys,"key-pressed",G_CALLBACK(+[](GtkEventControllerKey*,guint key,guint,GdkModifierType modifiers,Session* s)->gboolean{
        if(s->scene->controls.empty()){
            if(key==GDK_KEY_Escape){gtk_window_close(GTK_WINDOW(s->window));return TRUE;}
            if(key==GDK_KEY_Tab||key==GDK_KEY_space||key==GDK_KEY_Return){
                s->keyboard=true;s->update(key==GDK_KEY_Tab?1:3);return TRUE;
            }
            return FALSE;
        }
        if(key>=GDK_KEY_Left&&key<=GDK_KEY_Down&&s->scene->filtered()){
            auto focus=gtk_window_get_focus(GTK_WINDOW(s->window));
            if(!focus||!GTK_IS_EDITABLE(focus)){s->update(10,key);return TRUE;}
        }
        if(key==GDK_KEY_Escape||key==GDK_KEY_Return||(modifiers&GDK_CONTROL_MASK))
            s->update(10,key,(modifiers&GDK_SHIFT_MASK?1:0)|(modifiers&GDK_CONTROL_MASK?2:0)|(modifiers&GDK_ALT_MASK?4:0));
        return FALSE;
    }),&s);
    gtk_widget_add_controller(s.window,keys);
    auto scroll=gtk_event_controller_scroll_new(GTK_EVENT_CONTROLLER_SCROLL_BOTH_AXES);
    g_signal_connect(scroll,"scroll",G_CALLBACK(+[](GtkEventControllerScroll*,double dx,double dy,Session* s)->gboolean{
        s->update(14,U(int(dx*40)),U(int(dy*40)));return TRUE;
    }),&s);
    gtk_widget_add_controller(s.window,scroll);
    gtk_window_present(GTK_WINDOW(s.window));
    auto renderer=gtk_native_get_renderer(GTK_NATIVE(s.window));
    auto name=renderer?G_OBJECT_TYPE_NAME(renderer):"no renderer";
    fprintf(stderr,"Jalium UI GTK: %s\n",name);
    if(!strstr(name,"Vulkan")){
        s.syncing=true;
        gtk_style_context_remove_provider_for_display(display,GTK_STYLE_PROVIDER(s.style));
        g_object_unref(s.style);
        if(s.resizeJob)g_source_remove(s.resizeJob);
        gtk_window_destroy(GTK_WINDOW(s.window));
        g_main_loop_unref(s.loop);
        return 69;
    }
    auto settings=gtk_widget_get_settings(s.window);
    for(auto property:{"notify::gtk-enable-animations","notify::gtk-application-prefer-dark-theme","notify::gtk-theme-name"})
        g_signal_connect(settings,property,G_CALLBACK(+[](GObject*,GParamSpec*,Session* session){session->update(1);}),&s);
    s.update(1);
    if(verify)g_timeout_add(450,[](void* p)->gboolean{
        auto& s=*static_cast<Session*>(p);
        if(s.scene->controls.empty()){
            s.update(2,s.width/2+180,s.height-91);
            if(s.scene->app.state!=1)s.result=1;
            s.update(3);
            if(s.scene->app.state)s.result=1;
        }else if(s.items.count(5)&&s.previous.at(5).name=="搜索控件"){
            auto field=s.items.at(5);
            if(!GTK_IS_EDITABLE(field)||gtk_accessible_get_accessible_role(GTK_ACCESSIBLE(field))!=GTK_ACCESSIBLE_ROLE_TEXT_BOX)
                s.result=1;
            else{
                gtk_widget_grab_focus(field);
                gtk_editable_set_text(GTK_EDITABLE(field),"Calendar");
                if(!s.items.count(30)||s.previous.at(30).name!="Calendar"||!GTK_IS_BUTTON(s.items.at(30)))s.result=1;
                else{
                    gtk_widget_child_focus(s.window,GTK_DIR_TAB_FORWARD);
                    if(!gtk_window_get_focus(GTK_WINDOW(s.window)))s.result=1;
                    g_signal_emit_by_name(s.items.at(30),"clicked");
                    if(!s.items.count(9)||s.previous.at(9).name!="Calendar")s.result=1;
                }
            }
        }else if(s.items.count(32)&&s.items.count(22)){
            g_signal_emit_by_name(s.items.at(21),"clicked");
            if(!s.texture||s.scene->app.state!=65)s.result=1;
            g_signal_emit_by_name(s.items.at(22),"clicked");
            if(gtk_widget_is_sensitive(s.items.at(32))){
                g_signal_emit_by_name(s.items.at(32),"clicked");
                g_timeout_add(600,[](void* p)->gboolean{
                    auto& s=*static_cast<Session*>(p);
                    if(!s.ticks||s.scene->app.state!=82)s.result=1;
                    g_signal_emit_by_name(s.items.at(32),"clicked");
                    if(s.callback||s.scene->app.state!=66)s.result=1;
                    fprintf(stderr,"GTK Prism ticks=%u state=%u status=%d\n",s.ticks,s.scene->app.state,s.result);
                    g_main_loop_quit(s.loop);return G_SOURCE_REMOVE;
                },p);
                return G_SOURCE_REMOVE;
            }
        }else if(!s.items.count(7)||!s.items.count(11))s.result=1;
        else{
            gtk_editable_set_text(GTK_EDITABLE(s.items.at(7)),"海风与月");
            g_signal_emit_by_name(s.items.at(11),"clicked");
            if(s.scene->app.state!=13||strcmp(gtk_editable_get_text(GTK_EDITABLE(s.items.at(7))),"海风与月"))s.result=1;
        }
        fprintf(stderr,"GTK controls=%zu state=%u status=%d\n",s.items.size(),s.scene->app.state,s.result);
        g_main_loop_quit(s.loop);return G_SOURCE_REMOVE;
    },&s);
    if(!s.result)g_main_loop_run(s.loop);
    s.syncing=true;
    g_signal_handlers_disconnect_by_data(settings,&s);
    if(s.callback)gtk_widget_remove_tick_callback(s.canvas,s.callback);
    g_clear_object(&s.texture);
    if(s.resizeJob)g_source_remove(s.resizeJob);
    gtk_style_context_remove_provider_for_display(display,GTK_STYLE_PROVIDER(s.style));
    g_object_unref(s.style);
    gtk_window_destroy(GTK_WINDOW(s.window));
    g_main_loop_unref(s.loop);
    return s.result;
}
