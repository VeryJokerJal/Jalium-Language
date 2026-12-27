// Loaded only for scenes with interactive nodes. GSK renders geometry through
// Vulkan, GTK supplies the Wayland/X11 IM context, Pango, clipboard and AT-SPI.
#include "host.hpp"
#include "code-runs.hpp"
#include "control-region.hpp"
#include "control-keys.hpp"
#include <gtk/gtk.h>
#include "vulkan.hpp"
#include "gtk-frame.hpp"
#include "frame-clock.hpp"
#include <algorithm>
#include <map>
#include <set>
using ui::U;
// A live caption owns one shaped layout. Pointer movement, recoloring,
// scrolling and fractional paint transforms leave glyph metrics unchanged.
struct Caption {
    PangoLayout* layout=nullptr;
    guint serial=0;
    Caption()=default;
    Caption(const Caption&)=delete;
    ~Caption(){g_clear_object(&layout);}
};
struct GtkDocuments;
struct Session {
    ui::Scene* scene;
    GtkWidget *window,*layer,*canvas;
    GtkDocuments* documents=nullptr;
    U windowFlags=0,cursor=0;
    GMainLoop* loop;
    std::map<U,GtkWidget*> items;
    std::map<U,ui::Control> previous;
    std::map<U,Caption> captions;
    GtkCssProvider* style=nullptr;
    std::string rules;
    bool syncing=false;
    U width=900,height=560,resizeJob=0;
    guint focusJob=0,focusNotice=0;
    U focusRequest=0,reportedFocus=0;
    int result=0;
    const char* folder=nullptr;
    std::unique_ptr<Vulkan> gpu;
    GdkTexture* texture=nullptr;
    guint callback=0,ticks=0;
    bool dragging=false,keyboard=false,nativePress=false;
    GdkEventSequence* finger=nullptr;
    U pressCount=0,pressTime=0;
    float pressX=0,pressY=0,pressDistance=0;
    bool pressTouch=false;
    double wheelX=0,wheelY=0;
    ui::FrameClock::Time lastTick=0;
    bool compute();
    void update(U kind,U id=0,U y=0,const std::string& text={},U column=0,U input=0);
};
#include "gtk-documents.hpp"
static GdkRGBA rgba(ui::Color c){
    if(!c.a)return {};
    return {c.r/c.a,c.g/c.a,c.b/c.a,c.a};
}
struct Paint {
    GtkSnapshot* snapshot;
    const ui::Byte* font;
    float w,h;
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
        if(q.slot&0x40000000u){
            GskRoundedRect path;
            float w=(q.slot&65535u)/256.f,widths[4]={w,w,w,w};
            GdkRGBA colors[4]={a,a,a,a};
            gtk_snapshot_append_border(snapshot,gsk_rounded_rect_init_from_rect(&path,&box,q.radius),widths,colors);
            if(cropped)gtk_snapshot_pop(snapshot);
            return;
        }
        if(q.radius){
            GskRoundedRect path;
            gtk_snapshot_push_rounded_clip(snapshot,gsk_rounded_rect_init_from_rect(&path,&box,q.radius));
        }
        if(q.slot&&q.slot<256){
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
// Keep layout and the glyph origin intact when a later popup covers
// only part of an existing label. Both clipping and input blocking use
// the original scene order, even for controls with recycled IDs.
static bool overlaps(const ui::Scene& scene,const ui::Control& c,const ui::Frame::Occluder& r){
    return ui::ControlRegion::overlaps(c,size_t(&c-scene.controls.data()),r);
}
static void caption(Session& s,const ui::Control& c,GtkSnapshot* snap,PangoLayout* text,
                    const GdkRGBA& ink,graphene_point_t at){
    auto draw=[&](){
        if(c.wave){
            // Lock the source to the scene before applying Pango's local
            // origin and caption motion. Clip coverage still comes from
            // the original shaped layout, including fallback fonts.
            auto& w=c.wave;
            graphene_rect_t bounds=GRAPHENE_RECT_INIT(float(c.x),float(c.y),float(c.w),float(c.h));
            auto cr=gtk_snapshot_append_cairo(snap,&bounds);
            cairo_matrix_t local;
            cairo_get_matrix(cr,&local);
            cairo_scale(cr,double(s.width)/s.scene->width,double(s.height)/s.scene->height);
            double outer=w.stop(3);
            auto brush=cairo_pattern_create_radial(w.x,w.y,0,w.x,w.y,outer);
            for(int i=0;i<4;++i){
                auto rgb=ui::color(w.colors[i]);
                double d=w.stop(i);
                if(d<0){
                    if(w.stop(i+1)<=0)continue;
                    auto end=ui::color(w.colors[i+1]);
                    float k=float(-d/(w.stop(i+1)-d));
                    rgb.r+=(end.r-rgb.r)*k;rgb.g+=(end.g-rgb.g)*k;rgb.b+=(end.b-rgb.b)*k;
                    d=0;
                }
                cairo_pattern_add_color_stop_rgb(brush,d/outer,rgb.r,rgb.g,rgb.b);
            }
            cairo_pattern_set_extend(brush,CAIRO_EXTEND_PAD);
            cairo_set_source(cr,brush);
            cairo_pattern_destroy(brush);
            cairo_set_matrix(cr,&local);
            double x=c.x+c.w*.5,y=c.y+c.h*.5;
            cairo_translate(cr,x+c.captionX(),y+c.captionY());
            cairo_scale(cr,c.captionWidth(),c.captionHeight());
            cairo_move_to(cr,at.x-x,at.y-y);
            pango_cairo_show_layout(cr,text);
            cairo_destroy(cr);
            return;
        }
        auto position=at;
        gtk_snapshot_save(snap);
        if(c.captionScale){
            graphene_point_t mid={c.x+c.w*.5f,c.y+c.h*.5f},move={mid.x+c.captionX(),mid.y+c.captionY()};
            gtk_snapshot_translate(snap,&move);
            gtk_snapshot_scale(snap,c.captionWidth(),c.captionHeight());
            position.x-=mid.x;position.y-=mid.y;
        }
        gtk_snapshot_translate(snap,&position);
        gtk_snapshot_append_layout(snap,text,&ink);
        gtk_snapshot_restore(snap);
    };
    cairo_region_t* visible=nullptr;
    for(const auto& r:s.scene->occluders){
        if(!overlaps(*s.scene,c,r))continue;
        if(!visible){
            cairo_rectangle_int_t box={int(c.x),int(c.y),int(c.w),int(c.h)};
            visible=cairo_region_create_rectangle(&box);
        }
        cairo_rectangle_int_t cover={int(r.x),int(r.y),int(r.w),int(r.h)};
        cairo_region_subtract_rectangle(visible,&cover);
    }
    if(!visible){draw();return;}
    int count=cairo_region_num_rectangles(visible);
    for(int i=0;i<count;i++){
        cairo_rectangle_int_t box;
        cairo_region_get_rectangle(visible,i,&box);
        graphene_rect_t clip=GRAPHENE_RECT_INIT(float(box.x),float(box.y),float(box.width),float(box.height));
        gtk_snapshot_push_clip(snap,&clip);
        draw();
        gtk_snapshot_pop(snap);
    }
    cairo_region_destroy(visible);
}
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
        const bool cell=c.role==2&&c.value.size()==12&&!c.value.compare(0,8,"JAL:cell");
        if(cell&&c.value[8]>='I'){if(!c.enabled())gtk_snapshot_pop(snap);gtk_snapshot_pop(snap);continue;}
        if(c.cropped()){width=c.labelWidth();height=c.labelHeight();}
        if(c.choiceMark()&&!(c.flags&32))width=std::max(0.f,width-32);
        if(c.role==4)width=std::max(0.f,width-52);
        if(((c.role==3||c.role==10)&&(c.flags&32))||(c.role==11&&(c.flags&128))){
            float inset=c.choiceMark()?32.f:c.role==11?22.f:c.role==10?12.f:c.flags&8?26.f:42.f;
            x+=inset;width=std::max(0.f,width-inset);
        }
        const auto align=cell?int(c.value[9]-'A'):4;
        auto& slot=s.captions[c.id];
        auto& text=slot.layout;
        auto context=gtk_widget_get_pango_context(s.canvas);
        if(pango_context_get_round_glyph_positions(context))pango_context_set_round_glyph_positions(context,FALSE);
        if(text&&pango_layout_get_context(text)!=context)g_clear_object(&text);
        if(!text){
            // A single space carries a semantic target with no visible
            // caption. A zero-width Pango layout would ellipsize the space.
            text=gtk_widget_create_pango_layout(s.canvas,c.name==" "?"":c.name.c_str());
            auto font=pango_font_description_new();
            pango_font_description_set_family(font,c.role==2&&(c.flags&128)?"Monospace":"Sans");
            pango_font_description_set_absolute_size(font,c.size*PANGO_SCALE);
            if(c.role==2&&(c.flags&32))pango_font_description_set_style(font,PANGO_STYLE_ITALIC);
            if(c.flags&16)pango_font_description_set_weight(font,PANGO_WEIGHT_SEMIBOLD);
            pango_layout_set_font_description(text,font);
            pango_font_description_free(font);
            auto runs=ui::codeRuns(c);
            if(!runs.empty()){
                auto attrs=pango_attr_list_new();
                for(const auto& run:runs){
                    auto attr=pango_attr_foreground_new((run.rgb>>16)*257,((run.rgb>>8)&255)*257,(run.rgb&255)*257);
                    attr->start_index=run.first;attr->end_index=run.last;
                    pango_attr_list_insert(attrs,attr);
                }
                pango_layout_set_attributes(text,attrs);
                pango_attr_list_unref(attrs);
            }
            pango_layout_set_width(text,width*PANGO_SCALE);
            pango_layout_set_ellipsize(text,PANGO_ELLIPSIZE_END);
            if(cell&&((c.value[8]-'A')&4)){
                pango_layout_set_wrap(text,PANGO_WRAP_WORD_CHAR);
                pango_layout_set_height(text,int(height*PANGO_SCALE));
            }else pango_layout_set_height(text,-1);
            if(c.flags&8)pango_layout_set_alignment(text,PANGO_ALIGN_CENTER);
            else if((align&3)==2)pango_layout_set_alignment(text,PANGO_ALIGN_RIGHT);
            slot.serial=pango_context_get_serial(context);
        }else if(slot.serial!=pango_context_get_serial(context)){
            pango_layout_context_changed(text);
            slot.serial=pango_context_get_serial(context);
        }
        int logicalHeight=0;pango_layout_get_size(text,nullptr,&logicalHeight);
        float h=float(logicalHeight)/PANGO_SCALE;
        bool down=gtk_widget_get_state_flags(w)&GTK_STATE_FLAG_ACTIVE;
        float top=(align>>2)==0?y:(align>>2)==2?y+height-h:y+(height-h)/2;
        graphene_point_t at={x,top+(down&&c.role!=3)};
        if(c.name!=" ")caption(s,c,snap,text,ink,at);
        if(gtk_widget_has_visible_focus(w)&&!(c.role==3&&c.name==" "&&(c.flags&184)==160)){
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
        if(width<280||height<(s->scene->controls.empty()?240:(s->scene->app.compact?306:480))||(width==int(s->width)&&height==int(s->height)))return;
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
        gtk_snapshot_save(snap);
        gtk_snapshot_scale(snap,float(s.width)/scene.width,float(s.height)/scene.height);
        Paint paint{snap,scene.atlas.data(),float(scene.width),float(scene.height)};
        paint.clear(scene.background);
        for(const auto& quad:scene.instances)paint.draw(quad);
        gtk_snapshot_restore(snap);
        paintControls(s,snap);
    };
}
// An entry keeps its own selection, IM context and scroll offset even when
// a scroll viewer exposes only a few pixels of it. Allocate the original
// editor inside a smaller viewport, without inheriting its natural minimum.
struct JalEntryPort {
    GtkWidget base;
    GtkAllocation content;
    cairo_region_t* mask;
};
struct JalEntryPortClass {GtkWidgetClass base;};
G_DEFINE_TYPE(JalEntryPort,jal_entry_port,GTK_TYPE_WIDGET)
static void jal_entry_port_init(JalEntryPort* port){
    gtk_widget_set_overflow(GTK_WIDGET(port),GTK_OVERFLOW_HIDDEN);
}
static void jal_entry_port_class_init(JalEntryPortClass* klass){
    auto widget=GTK_WIDGET_CLASS(klass);
    // A presentation role would hide the text child from GTK's AT-SPI bridge.
    gtk_widget_class_set_accessible_role(widget,GTK_ACCESSIBLE_ROLE_GENERIC);
    G_OBJECT_CLASS(klass)->dispose=[](GObject* self){
        auto port=reinterpret_cast<JalEntryPort*>(self);
        if(auto child=gtk_widget_get_first_child(GTK_WIDGET(port)))gtk_widget_unparent(child);
        g_clear_pointer(&port->mask,cairo_region_destroy);
        G_OBJECT_CLASS(jal_entry_port_parent_class)->dispose(self);
    };
    widget->size_allocate=[](GtkWidget* w,int,int,int){
        auto port=reinterpret_cast<JalEntryPort*>(w);
        gtk_widget_size_allocate(gtk_widget_get_first_child(w),&port->content,-1);
    };
    widget->snapshot=[](GtkWidget* w,GtkSnapshot* snap){
        auto child=gtk_widget_get_first_child(w);
        auto mask=reinterpret_cast<JalEntryPort*>(w)->mask;
        if(!mask){gtk_widget_snapshot_child(w,child,snap);return;}
        for(int i=0;i<cairo_region_num_rectangles(mask);i++){
            cairo_rectangle_int_t r;
            cairo_region_get_rectangle(mask,i,&r);
            graphene_rect_t clip=GRAPHENE_RECT_INIT(float(r.x),float(r.y),float(r.width),float(r.height));
            gtk_snapshot_push_clip(snap,&clip);
            gtk_widget_snapshot_child(w,child,snap);
            gtk_snapshot_pop(snap);
        }
    };
    widget->contains=[](GtkWidget* w,double x,double y)->gboolean{
        auto mask=reinterpret_cast<JalEntryPort*>(w)->mask;
        return x>=0&&y>=0&&x<gtk_widget_get_width(w)&&y<gtk_widget_get_height(w)&&
            (!mask||cairo_region_contains_point(mask,int(x),int(y)));
    };
}
static GtkWidget* layerItem(GtkWidget* child){
    return GTK_IS_ENTRY(child)?gtk_widget_get_parent(child):child;
}
static void placeEntry(Session& s,const ui::Control& c,GtkWidget* editor){
    auto w=layerItem(editor);
    auto port=reinterpret_cast<JalEntryPort*>(w);
    auto& f=c.field;
    int left=f.custom()?int(f.horizontal&65535):c.w>24?10:0;
    int right=f.custom()?int(f.horizontal>>16):left;
    int top=f.vertical&65535,bottom=f.vertical>>16;
    int a=f.clipX&65535,b=f.clipY&65535;
    int x=int(c.x)+a,y=int(c.y)+b;
    int width=int(c.w)-a-int(f.clipX>>16),height=int(c.h)-b-int(f.clipY>>16);
    GtkAllocation content={left-a,top-b,int(c.w)-left-right,int(c.h)-top-bottom};
    if(!gdk_rectangle_equal(&port->content,&content)){
        port->content=content;
        gtk_widget_queue_allocate(w);
    }
    cairo_region_t* mask=nullptr;
    for(const auto& r:s.scene->occluders){
        if(!overlaps(*s.scene,c,r))continue;
        if(!mask){
            cairo_rectangle_int_t box={0,0,width,height};
            mask=cairo_region_create_rectangle(&box);
        }
        cairo_rectangle_int_t cover={int(r.x)-x,int(r.y)-y,int(r.w),int(r.h)};
        cairo_region_subtract_rectangle(mask,&cover);
    }
    if(mask||port->mask){
        if(!mask||!port->mask||!cairo_region_equal(mask,port->mask))gtk_widget_queue_draw(w);
        g_clear_pointer(&port->mask,cairo_region_destroy);
        port->mask=mask;
    }
    gtk_fixed_move(GTK_FIXED(s.layer),w,x,y);
    gtk_widget_set_size_request(w,width,height);
}
static GtkAccessibleRole semanticRole(const ui::Control& c){
    if(c.choiceMark())return c.value=="JAL:radio"?GTK_ACCESSIBLE_ROLE_RADIO:GTK_ACCESSIBLE_ROLE_CHECKBOX;
    if(auto r=c.range())return r.scrollbar?GTK_ACCESSIBLE_ROLE_SCROLLBAR:GTK_ACCESSIBLE_ROLE_SLIDER;
    if(c.role==3&&c.name==" "&&(c.flags&184)==160)return GTK_ACCESSIBLE_ROLE_GRID;
    if(c.role==2&&c.value.size()==12&&!c.value.compare(0,8,"JAL:cell")){
        static constexpr GtkAccessibleRole roles[]={GTK_ACCESSIBLE_ROLE_GRID_CELL,GTK_ACCESSIBLE_ROLE_COLUMN_HEADER,
            GTK_ACCESSIBLE_ROLE_ROW_HEADER,GTK_ACCESSIBLE_ROLE_LABEL};
        return roles[(c.value[8]-'A')&3];
    }
    return c.interactive()?GTK_ACCESSIBLE_ROLE_BUTTON:GTK_ACCESSIBLE_ROLE_LABEL;
}
static U idOf(GtkWidget* w){return GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(w),"jal-id"));}
static U modifierBits(GdkModifierType state){
    return (state&GDK_SHIFT_MASK?1u:0u)|(state&GDK_CONTROL_MASK?2u:0u)|
        (state&GDK_ALT_MASK?4u:0u)|(state&(GDK_SUPER_MASK|GDK_META_MASK)?8u:0u);
}
// GdkEvent reports surface coordinates. Remove the title bar and GTK's
// surface translation before using these points in the JAL scene.
static bool localPoint(Session& s,GdkEvent* e,graphene_point_t& local){
    double x,y,dx,dy;
    auto root=gtk_widget_get_native(s.layer);
    if(!e||!root)return false;
    // Discrete wheel events on X11 may have no position. Obtain the
    // pointer from the same seat, in the same surface coordinate system.
    if(!gdk_event_get_position(e,&x,&y)){
        if(gdk_event_get_event_type(e)!=GDK_SCROLL)return false;
        auto seat=gdk_event_get_seat(e);
        auto pointer=seat?gdk_seat_get_pointer(seat):nullptr;
        if(!pointer||!gdk_surface_get_device_position(gtk_native_get_surface(root),pointer,&x,&y,nullptr))return false;
    }
    gtk_native_get_surface_transform(root,&dx,&dy);
    graphene_point_t from={float(x-dx),float(y-dy)};
    return gtk_widget_compute_point(GTK_WIDGET(root),s.layer,&from,&local);
}
static void cancelPointer(Session& s){
    if(!s.dragging&&!s.nativePress)return;
    s.dragging=s.nativePress=false;
    s.pressCount=0;
    s.finger=nullptr;
    s.update(13);
}
static gboolean pointerEvent(GtkEventControllerLegacy*,GdkEvent* e,gpointer raw){
    auto& s=*static_cast<Session*>(raw);
    auto type=gdk_event_get_event_type(e);
    if(type==GDK_TOUCH_CANCEL||type==GDK_GRAB_BROKEN){
        if(type!=GDK_TOUCH_CANCEL||gdk_event_get_event_sequence(e)==s.finger)cancelPointer(s);
        return FALSE;
    }
    bool touch=type==GDK_TOUCH_BEGIN||type==GDK_TOUCH_UPDATE||type==GDK_TOUCH_END;
    bool down=type==GDK_BUTTON_PRESS||type==GDK_TOUCH_BEGIN,up=type==GDK_BUTTON_RELEASE||type==GDK_TOUCH_END;
    if(!down&&!up&&!touch&&type!=GDK_MOTION_NOTIFY)return FALSE;
    auto finger=touch?gdk_event_get_event_sequence(e):nullptr;
    if(s.finger&&finger!=s.finger)return FALSE;
    graphene_point_t local;
    if(!localPoint(s,e,local))return FALSE;
    U x=U(std::max(0.f,local.x)),y=U(std::max(0.f,local.y));
    U mods=modifierBits(gdk_event_get_modifier_state(e));
    auto hit=gtk_widget_pick(s.layer,local.x,local.y,GTK_PICK_DEFAULT);
    while(hit&&hit!=s.layer&&!idOf(hit))hit=gtk_widget_get_parent(hit);
    auto owner=hit?s.previous.find(idOf(hit)):s.previous.end();
    bool native=owner!=s.previous.end()&&owner->second.interactive();
    if(!touch&&(down||up)&&gdk_button_event_get_button(e)!=GDK_BUTTON_PRIMARY){
        s.pressCount=0;
        if(up&&gdk_button_event_get_button(e)==GDK_BUTTON_SECONDARY&&!native&&!s.scene->controls.empty())
            s.update(12,x,y,{},mods|16u);
        return FALSE;
    }
    if(s.scene->controls.empty()){
        if(down){s.keyboard=false;s.update(2,x,y);}
        return FALSE;
    }
    U flags=touch?64u:0u;
    if(s.dragging&&(std::abs(local.x-s.pressX)>s.pressDistance||std::abs(local.y-s.pressY)>s.pressDistance))
        s.pressCount=0;
    if(down){
        s.keyboard=false;s.finger=finger;
        s.nativePress=native;s.dragging=!native;
        if(native)s.pressCount=0;
        else{
            gint ms=0,dist=0;
            g_object_get(gtk_widget_get_settings(s.window),"gtk-double-click-time",&ms,
                "gtk-double-click-distance",&dist,nullptr);
            U now=gdk_event_get_time(e);
            bool near=s.pressTouch==touch&&now-s.pressTime<=U(std::max(ms,0))&&
                std::abs(local.x-s.pressX)<=dist&&std::abs(local.y-s.pressY)<=dist;
            s.pressCount=near?s.pressCount%3+1:1;
            s.pressTime=now;s.pressTouch=touch;
            s.pressX=local.x;s.pressY=local.y;s.pressDistance=dist;
            mods|=(s.pressCount-1)<<5;
        }
        s.update(native?1:11,x,y,{},native?2:mods,flags);
    }else if(up){
        if(!s.nativePress&&!s.dragging)return FALSE;
        native=s.nativePress;
        s.nativePress=s.dragging=false;
        s.finger=nullptr;
        s.update(native?1:12,x,y,{},native?3:mods,flags);
    }else if(!touch||s.dragging||s.nativePress){
        native=s.nativePress;
        bool outside=local.x<0||local.y<0||x>=s.width||y>=s.height;
        s.update(s.dragging?16:1,x,y,{},s.dragging?mods:outside?4:1,flags);
    }
    // Native buttons and editors retain their activation, IME and selection.
    return touch&&!native;
}
static U windowKey(guint key){
    switch(key){
        case GDK_KEY_Left: case GDK_KEY_KP_Left:return 37;
        case GDK_KEY_Up: case GDK_KEY_KP_Up:return 38;
        case GDK_KEY_Right: case GDK_KEY_KP_Right:return 39;
        case GDK_KEY_Down: case GDK_KEY_KP_Down:return 40;
        case GDK_KEY_Page_Up: case GDK_KEY_KP_Page_Up:return 33;
        case GDK_KEY_Page_Down: case GDK_KEY_KP_Page_Down:return 34;
        case GDK_KEY_End: case GDK_KEY_KP_End:return 35;
        case GDK_KEY_Home: case GDK_KEY_KP_Home:return 36;
        case GDK_KEY_F2:return 113;
        case GDK_KEY_F5:return 116;
        case GDK_KEY_F10:return 121;
        case GDK_KEY_Menu:return 93;
        case GDK_KEY_Tab:case GDK_KEY_ISO_Left_Tab:return 9;
        case GDK_KEY_space:return 32;
        case GDK_KEY_plus:case GDK_KEY_equal:case GDK_KEY_KP_Add:return 187;
        case GDK_KEY_minus:case GDK_KEY_KP_Subtract:return 189;
        case GDK_KEY_0:case GDK_KEY_KP_0:return 48;
        case GDK_KEY_Delete:case GDK_KEY_KP_Delete:return 46;
        case GDK_KEY_Escape:return 27;
        case GDK_KEY_Return: case GDK_KEY_KP_Enter:return 13;
        default:{
            guint upper=gdk_keyval_to_upper(key);
            return upper>='A'&&upper<='Z'?upper:0;
        }
    }
}
static void activate(GtkWidget* w,Session* s){
    if(s->syncing)return;
    auto control=s->previous.find(idOf(w));
    if(control!=s->previous.end()&&(control->second.role==14||control->second.role==15)){
        if(control->second.enabled())s->documents->activate(control->second);
        return;
    }
    auto seat=gdk_display_get_default_seat(gtk_widget_get_display(w));
    auto device=seat?gdk_seat_get_keyboard(seat):nullptr;
    s->update(6,idOf(w),device?modifierBits(gdk_device_get_modifier_state(device)):0);
}
static GtkWidget* focusOwner(Session& s){
    auto w=gtk_window_get_focus(GTK_WINDOW(s.window));
    while(w&&!idOf(w))w=gtk_widget_get_parent(w);
    return w;
}
// GTK emits 'leave' before clearing contains-focus. Rendering from either
// signal can remove the destination while GTK is walking its ancestors.
// Deliver one ordered transition once the native focus change has settled.
static void notifyFocus(GtkEventControllerFocus*,Session* s){
    if(s->syncing||s->focusNotice)return;
    s->focusNotice=g_idle_add_full(G_PRIORITY_HIGH,[](gpointer p)->gboolean{
        auto s=static_cast<Session*>(p);
        s->focusNotice=0;
        auto w=focusOwner(*s);
        U id=w?idOf(w):0;
        if(s->reportedFocus==id)return G_SOURCE_REMOVE;
        U old=s->reportedFocus;
        s->reportedFocus=0;
        if(old&&s->items.count(old))s->update(9,old);
        w=focusOwner(*s);
        if(!w||!id||idOf(w)!=id)return G_SOURCE_REMOVE;
        s->reportedFocus=id;
        s->update(8,id);
        auto entry=s->previous.find(id);
        if(entry!=s->previous.end()&&entry->second.role==5&&(entry->second.flags&34)==34&&s->items.count(id))
            gtk_editable_select_region(GTK_EDITABLE(s->items.at(id)),0,-1);
        return G_SOURCE_REMOVE;
    },s,nullptr);
}
static bool composing(GtkWidget* entry){
    auto text=gtk_editable_get_delegate(GTK_EDITABLE(entry));
    return text&&g_object_get_data(G_OBJECT(text),"jal-preedit");
}
static void changed(GtkEditable* field,Session* s){
    if(s->syncing)return;
    std::string text=gtk_editable_get_text(field);
    if(text.size()>4096){gtk_widget_error_bell(GTK_WIDGET(field));s->update(1);return;}
    int tail=0;
    if(!gtk_entry_get_visibility(GTK_ENTRY(field)))
        tail=1+std::max(0,int(g_utf8_strlen(text.c_str(),-1))-gtk_editable_get_position(field));
    s->update(7,idOf(GTK_WIDGET(field)),tail,text);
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
    if(plan.pending){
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
    U delta=ui::FrameClock::consume(s->lastTick,now);
    if(!delta)return G_SOURCE_CONTINUE;
    ++s->ticks;s->callback=0;
    s->update(17,delta);
    return G_SOURCE_REMOVE;
}
void Session::update(U kind,U id,U y,const std::string& text,U column,U input){
    if(syncing)return;
    syncing=true;
    U scale=gtk_widget_get_scale_factor(window);
    gboolean motion=TRUE,dark=FALSE;
    gchar* theme=nullptr;
    g_object_get(gtk_widget_get_settings(window),"gtk-enable-animations",&motion,
        "gtk-application-prefer-dark-theme",&dark,"gtk-theme-name",&theme,nullptr);
    U flags=keyboard|(motion?0:8)|(dark||(theme&&strstr(theme,"dark"))?16:0)|(theme&&strstr(theme,"HighContrast")?4:0);
    g_free(theme);
    windowFlags=flags|32u|8192u|32768u;
    flags=kind==14?flags|32u:windowFlags;
    if(!scene->update(kind,width,height,id,y,flags|(column<<16)|input,width*scale,height*scale,text)){
        fprintf(stderr,"GTK invalid frame kind=%u size=%ux%u scale=%u x=%u y=%u state=%u bytes=%zu\n",
            kind,width,height,scale,id,y,scene->app.state,scene->frame.size());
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
    if(scene->app.cursor!=cursor){
        cursor=scene->app.cursor;
        const char* shapes[]={"default","col-resize","row-resize","move","crosshair","pointer","text"};
        gtk_widget_set_cursor_from_name(layer,cursor<=6?shapes[cursor]:nullptr);
    }
    if(scene->animated()&&(motion||scene->app.inputClock)){
        if(!callback){
            if(kind!=17)lastTick=g_get_monotonic_time();
            callback=gtk_widget_add_tick_callback(canvas,tick,this,nullptr);
        }
    }else if(callback){gtk_widget_remove_tick_callback(canvas,callback);callback=0;}
    std::set<U> seen;
    std::string css="#jal-caption-action {padding:0; min-width:0; min-height:0; border:0; background:transparent; box-shadow:none;}"
        "#jal-caption-action:hover {background:alpha(currentColor,0.12);}"
        "#jal-controls button {border-radius:12px;} "
        "#jal-controls entry, #jal-controls entry text {outline:none; border:0; box-shadow:none; min-height:0; min-width:0; padding:0;}"
        "#jal-controls button:hover {background:rgba(20,91,96,0.1);}";
    for(const auto& node:scene->controls){
        auto blocked=[&](const auto& r){return r.shield&&overlaps(*scene,node,r);};
        bool hidden=node.interactive()&&!(node.flags&64)&&std::any_of(scene->occluders.begin(),scene->occluders.end(),blocked);
        ui::Control shielded;
        if(hidden){shielded=node;shielded.flags=(node.flags&~4u)|(node.role==5?1:64);}
        const auto& c=hidden?shielded:node;
        if(c.role==1||c.role==13){if(!c.parent)gtk_window_set_title(GTK_WINDOW(window),c.name.c_str());continue;}
        if(c.role==8){gtk_accessible_update_property(GTK_ACCESSIBLE(canvas),GTK_ACCESSIBLE_PROPERTY_LABEL,c.name.c_str(),-1);continue;}
        seen.insert(c.id);
        char rule[320];
        snprintf(rule,sizeof(rule),"#jal-controls #jal%u {background:transparent; border:0; box-shadow:none;"
            "padding:0; color:#%06x; font-size:%upx; font-weight:%s;font-style:%s;%s}",c.id,c.ink&0xffffff,c.size,c.flags&16?"bold":"normal",c.role==2&&(c.flags&32)?"italic":"normal",c.role==2&&(c.flags&128)?"font-family:monospace;":"");
        css+=rule;
        if(c.role==5&&c.field.custom()){
            const auto& f=c.field;
            snprintf(rule,sizeof(rule),"#jal-controls #jal%u text {caret-color:#%06x;%s}"
                "#jal-controls #jal%u placeholder {color:#%06x;opacity:1;}"
                "#jal-controls #jal%u selection {color:#%06x; background-color:#%06x;}",
                c.id,f.caret&0xffffff,f.monospace()?"font-family:monospace;":"",
                c.id,f.hintInk&0xffffff,c.id,c.ink&0xffffff,f.selection&0xffffff);
            css+=rule;
        }
        if((c.flags&69)==4)focusRequest=c.id;
        auto& w=items[c.id];
        const auto& old=previous[c.id];
        // A moving lens rarely changes any widget. Avoid resetting focus,
        // accessible properties and text state on each animation tick.
        if(w&&c.role!=4&&c.role!=5&&old.role==c.role&&old.flags==c.flags&&old.ink==c.ink&&old.size==c.size&&
           old.x==c.x&&old.y==c.y&&old.w==c.w&&old.h==c.h&&
           old.labelWidth()==c.labelWidth()&&old.labelHeight()==c.labelHeight()&&old.name==c.name&&old.value==c.value)continue;
        if(old.role!=c.role||old.name!=c.name||old.size!=c.size||((old.flags^c.flags)&184)||
           old.labelWidth()!=c.labelWidth()||old.labelHeight()!=c.labelHeight()||
           (c.role==2&&c.value!=old.value)||c.choiceMark()!=old.choiceMark())
            captions.erase(c.id);
        previous[c.id]=c;
        auto role=semanticRole(c);
        if(w&&(GPOINTER_TO_UINT(g_object_get_data(G_OBJECT(w),"jal-role"))!=c.role||
               (c.role!=4&&c.role!=5&&gtk_accessible_get_accessible_role(GTK_ACCESSIBLE(w))!=role))){
            gtk_fixed_remove(GTK_FIXED(layer),layerItem(w));w=nullptr;
        }
        if(!w){
            if(c.role==5){
                auto port=GTK_WIDGET(g_object_new(jal_entry_port_get_type(),nullptr));
                w=gtk_entry_new();
                gtk_editable_set_width_chars(GTK_EDITABLE(w),1);
                gtk_widget_set_parent(w,port);
                g_object_set_data(G_OBJECT(port),"jal-id",GUINT_TO_POINTER(c.id));
                auto click=gtk_gesture_click_new();
                g_signal_connect(click,"pressed",G_CALLBACK(+[](GtkGestureClick* g,int,double x,double y,GtkWidget* entry){
                    auto port=gtk_event_controller_get_widget(GTK_EVENT_CONTROLLER(g));
                    if(gtk_widget_pick(port,x,y,GTK_PICK_DEFAULT)==port)
                        gtk_entry_grab_focus_without_selecting(GTK_ENTRY(entry));
                }),w);
                gtk_widget_add_controller(port,GTK_EVENT_CONTROLLER(click));
                auto text=gtk_editable_get_delegate(GTK_EDITABLE(w));
                if(GTK_IS_TEXT(text))g_signal_connect(text,"preedit-changed",G_CALLBACK(+[](GtkText* field,
                        const char* preedit,gpointer){
                    g_object_set_data(G_OBJECT(field),"jal-preedit",GINT_TO_POINTER(preedit&&*preedit));
                }),nullptr);
                g_signal_connect(w,"changed",G_CALLBACK(changed),this);
            }else if(c.role==4){
                w=GTK_WIDGET(g_object_new(GTK_TYPE_TOGGLE_BUTTON,"accessible-role",GTK_ACCESSIBLE_ROLE_CHECKBOX,nullptr));
                auto row=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,8);
                gtk_box_append(GTK_BOX(row),gtk_image_new());
                gtk_box_append(GTK_BOX(row),gtk_label_new(""));
                gtk_button_set_child(GTK_BUTTON(w),row);
                g_signal_connect(w,"toggled",G_CALLBACK(activate),this);
            }else if(c.interactive()){
                w=GTK_WIDGET(g_object_new(GTK_TYPE_BUTTON,"accessible-role",role,nullptr));
                g_signal_connect(w,"clicked",G_CALLBACK(activate),this);
            }else{
                w=GTK_WIDGET(g_object_new(GTK_TYPE_LABEL,"accessible-role",role,nullptr));
                gtk_label_set_ellipsize(GTK_LABEL(w),PANGO_ELLIPSIZE_END);
                gtk_label_set_xalign(GTK_LABEL(w),c.flags&8?.5f:0.f);
            }
            gtk_widget_set_name(w,("jal"+std::to_string(c.id)).c_str());
            g_object_set_data(G_OBJECT(w),"jal-id",GUINT_TO_POINTER(c.id));
            g_object_set_data(G_OBJECT(w),"jal-role",GUINT_TO_POINTER(c.role));
            if(c.interactive()||c.role==5){
                auto focus=gtk_event_controller_focus_new();
                g_signal_connect(focus,"enter",G_CALLBACK(notifyFocus),this);
                g_signal_connect(focus,"leave",G_CALLBACK(notifyFocus),this);
                gtk_widget_add_controller(w,focus);
            }
            if(c.role!=5){
                gtk_widget_set_opacity(w,0);
                g_signal_connect_swapped(w,"state-flags-changed",G_CALLBACK(gtk_widget_queue_draw),canvas);
            }
            gtk_fixed_put(GTK_FIXED(layer),layerItem(w),c.x,c.y);
        }
        if(c.role==5){
            // The GtkText delegate shapes selection, preedit and caret
            // positions. Use the same advance metrics as painted captions.
            auto delegate=gtk_editable_get_delegate(GTK_EDITABLE(w));
            auto context=gtk_widget_get_pango_context(delegate?GTK_WIDGET(delegate):w);
            if(pango_context_get_round_glyph_positions(context))pango_context_set_round_glyph_positions(context,FALSE);
            gtk_editable_set_editable(GTK_EDITABLE(w),!c.field.readOnly()&&(c.flags&18)!=18);
            auto hint=gtk_entry_get_placeholder_text(GTK_ENTRY(w));
            if(c.field.hint!=(hint?hint:""))gtk_entry_set_placeholder_text(GTK_ENTRY(w),c.field.hint.c_str());
            gtk_entry_set_visibility(GTK_ENTRY(w),(c.flags&128)==0);
            gtk_entry_set_input_purpose(GTK_ENTRY(w),(c.flags&128)?GTK_INPUT_PURPOSE_PASSWORD:
                (c.flags&2)?GTK_INPUT_PURPOSE_NUMBER:GTK_INPUT_PURPOSE_FREE_FORM);
            if(!composing(w)&&c.value!=gtk_editable_get_text(GTK_EDITABLE(w))){
                int tail=gtk_entry_buffer_get_length(gtk_entry_get_buffer(GTK_ENTRY(w)))-gtk_editable_get_position(GTK_EDITABLE(w));
                gtk_editable_set_text(GTK_EDITABLE(w),c.value.c_str());
                if(c.flags&128)gtk_editable_set_position(GTK_EDITABLE(w),
                    std::max(0,int(g_utf8_strlen(c.value.c_str(),-1))-tail));
            }
        }else if(c.role==4){
            auto row=gtk_button_get_child(GTK_BUTTON(w));
            gtk_image_set_from_icon_name(GTK_IMAGE(gtk_widget_get_first_child(row)),
                c.selected()?"object-select-symbolic":"list-remove-symbolic");
            gtk_label_set_text(GTK_LABEL(gtk_widget_get_last_child(row)),c.name.c_str());
            gtk_toggle_button_set_active(GTK_TOGGLE_BUTTON(w),c.selected());
            gtk_accessible_update_state(GTK_ACCESSIBLE(w),GTK_ACCESSIBLE_STATE_CHECKED,
                c.selected()?GTK_ACCESSIBLE_TRISTATE_TRUE:GTK_ACCESSIBLE_TRISTATE_FALSE,-1);
        }else if(c.interactive()){
            // Keep GTK's invisible child within the painted hit rectangle,
            // even for a single glyph with a long accessible description.
            gtk_button_set_label(GTK_BUTTON(w),c.name.c_str());
            auto glyph=gtk_button_get_child(GTK_BUTTON(w));
            if(GTK_IS_LABEL(glyph))gtk_label_set_ellipsize(GTK_LABEL(glyph),PANGO_ELLIPSIZE_END);
            if(c.role==3&&(!c.choiceMark()||c.name==" ")&&!c.value.empty()){
                // The automatic labelled-by link to the glyph takes precedence
                // over the descriptive name in the AT-SPI name computation.
                gtk_accessible_reset_relation(GTK_ACCESSIBLE(w),GTK_ACCESSIBLE_RELATION_LABELLED_BY);
                if(glyph)gtk_accessible_update_property(GTK_ACCESSIBLE(glyph),
                    GTK_ACCESSIBLE_PROPERTY_LABEL,c.accessibleName().c_str(),-1);
            }
            if(c.choiceMark())gtk_accessible_update_state(GTK_ACCESSIBLE(w),GTK_ACCESSIBLE_STATE_CHECKED,
                c.value=="JAL:mixed"?GTK_ACCESSIBLE_TRISTATE_MIXED:
                c.selected()?GTK_ACCESSIBLE_TRISTATE_TRUE:GTK_ACCESSIBLE_TRISTATE_FALSE,-1);
            else if(c.role==10||c.role==11||c.role==9||((c.flags&128)&&role==GTK_ACCESSIBLE_ROLE_BUTTON))
                gtk_accessible_update_state(GTK_ACCESSIBLE(w),GTK_ACCESSIBLE_STATE_PRESSED,
                    c.selected()?GTK_ACCESSIBLE_TRISTATE_TRUE:GTK_ACCESSIBLE_TRISTATE_FALSE,-1);
            else gtk_accessible_reset_state(GTK_ACCESSIBLE(w),GTK_ACCESSIBLE_STATE_PRESSED);
        }else gtk_label_set_text(GTK_LABEL(w),c.name.c_str());
        if(auto r=c.range()){
            auto data=c.value.c_str();
            bool vertical=data[r.last+1]=='V'||data[r.last+1]=='Y';
            gtk_accessible_update_property(GTK_ACCESSIBLE(w),
                GTK_ACCESSIBLE_PROPERTY_LABEL,c.value.substr(0,r.first).c_str(),
                GTK_ACCESSIBLE_PROPERTY_VALUE_MIN,g_ascii_strtod(data+r.first+1,nullptr),
                GTK_ACCESSIBLE_PROPERTY_VALUE_MAX,g_ascii_strtod(data+r.second+1,nullptr),
                GTK_ACCESSIBLE_PROPERTY_VALUE_NOW,g_ascii_strtod(data+r.third+1,nullptr),
                GTK_ACCESSIBLE_PROPERTY_VALUE_TEXT,c.value.substr(r.third+1,r.last-r.third-1).c_str(),
                GTK_ACCESSIBLE_PROPERTY_ORIENTATION,vertical?GTK_ORIENTATION_VERTICAL:GTK_ORIENTATION_HORIZONTAL,-1);
        }else gtk_accessible_update_property(GTK_ACCESSIBLE(w),GTK_ACCESSIBLE_PROPERTY_LABEL,c.accessibleName().c_str(),-1);
        gtk_widget_set_sensitive(w,c.enabled());
        auto item=layerItem(w);
        if(c.role==5)placeEntry(*this,node,w);
        else{
            gtk_fixed_move(GTK_FIXED(layer),item,c.x,c.y);
            gtk_widget_set_size_request(item,c.w,c.h);
        }
        // Captions and placeholders are painted by the canvas. A hidden
        // peer must never intercept an editor click or a canvas gesture.
        gtk_widget_set_can_target(item,c.interactive()&&!(c.role==3&&(c.flags&40)==32&&c.name==" "));
        gtk_widget_set_visible(item,!(c.flags&64));
    }
    for(auto it=items.begin();it!=items.end();){
        if(seen.count(it->first)){++it;continue;}
        if(reportedFocus==it->first)reportedFocus=0;
        previous.erase(it->first);
        captions.erase(it->first);
        gtk_fixed_remove(GTK_FIXED(layer),layerItem(it->second));it=items.erase(it);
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
    // GtkEntry delegates to GtkText. A focus grab during layout suppresses
    // the owner's enter/leave signals, breaking repeated keyboard navigation.
    // Use the current live widget, never retain a removed GtkWidget pointer.
    if(focusRequest&&!focusJob)focusJob=g_idle_add_full(G_PRIORITY_HIGH,[](gpointer p)->gboolean{
        auto s=static_cast<Session*>(p);
        s->focusJob=0;
        auto it=s->items.find(s->focusRequest);
        s->focusRequest=0;
        if(!s->syncing&&it!=s->items.end()&&focusOwner(*s)!=it->second&&
           gtk_widget_is_visible(it->second)&&gtk_widget_is_sensitive(it->second)){
            if(GTK_IS_ENTRY(it->second))gtk_entry_grab_focus_without_selecting(GTK_ENTRY(it->second));
            else gtk_widget_grab_focus(it->second);
        }
        return G_SOURCE_REMOVE;
    },this,nullptr);
}
extern "C" int jalControlsV2(std::uint64_t layout,ui::Scene* scene,bool verify,const char* folder){
    if(layout!=ui::controlsLayout){
        fputs("Jalium UI GTK: incompatible scene layout. Rebuild vulkan and controls.so together.\n",stderr);
        return 69;
    }
    g_setenv("GSK_RENDERER","vulkan",TRUE);
    if(!gtk_init_check())return 69;
    Session s{scene};s.folder=folder;
    // The first layout may have consumed a one-shot focus request already.
    for(const auto& c:scene->controls)if((c.flags&69)==4)s.focusRequest=c.id;
    GtkDocuments documents{s};s.documents=&documents;
    s.loop=g_main_loop_new(nullptr,FALSE);
    s.window=gtk_window_new();
    gtk_window_set_title(GTK_WINDOW(s.window),"Jalium 光景");
    installFrame(GTK_WINDOW(s.window));
    gtk_window_set_default_size(GTK_WINDOW(s.window),900,596);
    gtk_widget_set_size_request(s.window,280,scene->controls.empty()?276:(scene->app.compact?342:516));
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
    auto pointer=gtk_event_controller_legacy_new();
    gtk_event_controller_set_propagation_phase(pointer,GTK_PHASE_CAPTURE);
    g_signal_connect(pointer,"event",G_CALLBACK(pointerEvent),&s);
    gtk_widget_add_controller(s.layer,pointer);
    auto movement=gtk_event_controller_motion_new();
    g_signal_connect(movement,"leave",G_CALLBACK(+[](GtkEventControllerMotion*,Session* s){
        if(!s->dragging&&!s->scene->controls.empty())s->update(1,0,0,{},4);
    }),&s);
    gtk_widget_add_controller(s.layer,movement);
    g_signal_connect(s.window,"notify::is-active",G_CALLBACK(+[](GtkWindow* w,GParamSpec*,Session* s){
        if(!gtk_window_is_active(w)){s->pressCount=0;cancelPointer(*s);}
    }),&s);
    auto keys=gtk_event_controller_key_new();
    gtk_event_controller_set_propagation_phase(keys,GTK_PHASE_CAPTURE);
    g_signal_connect(keys,"key-pressed",G_CALLBACK(+[](GtkEventControllerKey*,guint key,guint,GdkModifierType modifiers,Session* s)->gboolean{
        if(s->scene->controls.empty()){
            if(key==GDK_KEY_Escape){gtk_window_close(GTK_WINDOW(s->window));return TRUE;}
            if(key==GDK_KEY_Tab||key==GDK_KEY_space||key==GDK_KEY_Return){
                s->keyboard=true;s->update(key==GDK_KEY_Tab?1:3);return TRUE;
            }
            return FALSE;
        }
        auto focus=focusOwner(*s);
        auto owner=focus?s->previous.find(idOf(focus)):s->previous.end();
        bool editing=owner!=s->previous.end()&&owner->second.role==5;
        U code=windowKey(key);
        U mods=modifierBits(modifiers);
        bool gridEdit=editing&&std::any_of(s->scene->controls.begin(),s->scene->controls.end(),[&](const auto& parent){
            return parent.id==owner->second.parent&&parent.role==1&&(parent.flags&56)==16;
        });
        auto route=ui::keyRoute(owner==s->previous.end()?nullptr:&owner->second,gridEdit,code,mods,
            editing&&composing(focus));
        if(route==ui::KeyRoute::clipboard){
            s->documents->start(owner->first,code=='X'?6u:5u,code!='V');
            return TRUE;
        }
        if(route==ui::KeyRoute::tab){
            s->keyboard=true;s->update(10,code,mods);
            return !s->scene->app.exitTab;
        }
        if(route==ui::KeyRoute::text){
            auto ch=gdk_keyval_to_unicode(key);
            if(ch>32&&g_unichar_isprint(ch)){
                char encoded[8];
                auto size=g_unichar_to_utf8(ch,encoded);
                s->keyboard=true;s->update(7,owner->first,0,std::string(encoded,size));
                return TRUE;
            }
        }
        if(route==ui::KeyRoute::command){
            s->keyboard=true;
            s->update(10,code,mods);
            return TRUE;
        }
        return FALSE;
    }),&s);
    gtk_widget_add_controller(s.window,keys);
    auto scroll=gtk_event_controller_scroll_new(GTK_EVENT_CONTROLLER_SCROLL_BOTH_AXES);
    g_signal_connect(scroll,"scroll",G_CALLBACK(+[](GtkEventControllerScroll* controller,double dx,double dy,Session* s)->gboolean{
        auto event=gtk_event_controller_get_current_event(GTK_EVENT_CONTROLLER(controller));
        graphene_point_t pt;
        U column=0;
        if(localPoint(*s,event,pt)&&pt.x>=0&&pt.y>=0&&pt.x<s->width&&pt.y<s->height){
            column=U(pt.x)+1;
            s->update(1,U(pt.x),U(pt.y),{},1);
        }
        double unit=40;
#if GTK_CHECK_VERSION(4,8,0)
        if(gtk_event_controller_scroll_get_unit(controller)==GDK_SCROLL_UNIT_SURFACE)unit=1;
#endif
        s->wheelX+=dx*unit;s->wheelY+=dy*unit;
        int ix=int(s->wheelX);
        int iy=int(s->wheelY);
        s->wheelX-=ix;s->wheelY-=iy;
        U mods=modifierBits(gtk_event_controller_get_current_event_state(GTK_EVENT_CONTROLLER(controller)));
        if(ix||iy)s->update(14,U(ix),U(iy),{},column,(mods&7u)<<13);
        return TRUE;
    }),&s);
    gtk_widget_add_controller(s.layer,scroll);
    gtk_window_present(GTK_WINDOW(s.window));
    auto renderer=gtk_native_get_renderer(GTK_NATIVE(s.window));
    auto name=renderer?G_OBJECT_TYPE_NAME(renderer):"no renderer";
    fprintf(stderr,"Jalium UI GTK: %s\n",name);
    if(!strstr(name,"Vulkan")){
        s.syncing=true;
        documents.stop();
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
        }else if(s.items.count(20)&&GTK_IS_BUTTON(s.items.at(20))&&
                 s.items.count(10)&&GTK_IS_EDITABLE(s.items.at(10))){
            // Std.UI.Widgets renders this switch as a selectable button.
            auto& quads=s.scene->instances;
            if(quads.empty())s.result=1;
            else{
                // Selection changes synchronously. The thumb keeps its
                // current position until elapsed time reaches the scene.
                float start=quads.back().box.l;
                bool selected=s.previous.at(20).selected();
                g_signal_emit_by_name(s.items.at(20),"clicked");
                if(s.previous.at(20).selected()==selected)s.result=1;
                gboolean motion=TRUE;
                g_object_get(gtk_widget_get_settings(s.window),"gtk-enable-animations",&motion,nullptr);
                s.update(17,40);
                float middle=quads.empty()?start:quads.back().box.l;
                s.update(17,400);
                float end=quads.empty()?start:quads.back().box.l;
                if(start==end||(motion&&(middle-start)*(middle-end)>=0)||(!motion&&middle!=end))s.result=1;
                g_signal_emit_by_name(s.items.at(20),"clicked");
                s.update(17,400);
                if(quads.empty()||quads.back().box.l!=start||s.previous.at(20).selected()!=selected)s.result=1;
                fprintf(stderr,"GTK switch motion=%d start=%g middle=%g end=%g restored=%g\n",
                    motion,start,middle,end,quads.empty()?0:quads.back().box.l);
            }
        }else if(s.items.count(32)&&s.items.count(22)&&s.items.count(21)&&
                 GTK_IS_BUTTON(s.items.at(32))&&GTK_IS_BUTTON(s.items.at(22))&&GTK_IS_BUTTON(s.items.at(21))){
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
        }else if(!s.items.count(7)||!s.items.count(11)||
                 !GTK_IS_EDITABLE(s.items.at(7))||!GTK_IS_BUTTON(s.items.at(11)))s.result=1;
        else{
            // Postcard uses a semantic toggle with a native accessible state
            // and a JAL indicator painted after the last scene layer.
            auto snapshot=[&s](){
                std::vector<unsigned char> pixels;
                if(s.texture){
                    size_t stride=4u*gdk_texture_get_width(s.texture);
                    pixels.resize(stride*gdk_texture_get_height(s.texture));
                    gdk_texture_download(s.texture,pixels.data(),stride);
                }else if(!s.scene->instances.empty()){
                    pixels.resize(sizeof(float));
                    memcpy(pixels.data(),&s.scene->instances.back().box.l,sizeof(float));
                }
                return pixels;
            };
            if(!s.items.count(13)||!GTK_IS_TOGGLE_BUTTON(s.items.at(13)))s.result=1;
            else{
                auto toggle=GTK_TOGGLE_BUTTON(s.items.at(13));
                bool active=gtk_toggle_button_get_active(toggle);
                auto start=snapshot();
                gtk_toggle_button_set_active(toggle,!active);
                if(start.empty()||snapshot()==start||
                   bool(gtk_toggle_button_get_active(toggle))==active)s.result=1;
                gtk_toggle_button_set_active(toggle,active);
                if(snapshot()!=start||bool(gtk_toggle_button_get_active(toggle))!=active)s.result=1;
            }
            gtk_editable_set_text(GTK_EDITABLE(s.items.at(7)),"海风与月");
            g_signal_emit_by_name(s.items.at(11),"clicked");
            if(s.scene->app.state!=13||strcmp(gtk_editable_get_text(GTK_EDITABLE(s.items.at(7))),"海风与月"))s.result=1;
        }
        fprintf(stderr,"GTK controls=%zu state=%u status=%d\n",s.items.size(),s.scene->app.state,s.result);
        g_main_loop_quit(s.loop);return G_SOURCE_REMOVE;
    },&s);
    if(!s.result)g_main_loop_run(s.loop);
    s.syncing=true;
    documents.stop();
    if(s.focusJob)g_source_remove(s.focusJob);
    if(s.focusNotice)g_source_remove(s.focusNotice);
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
