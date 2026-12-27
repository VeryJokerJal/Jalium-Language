#pragma once
#include "document-transfer.hpp"
// One user activation grants one transfer. Paths stay in GTK. Byte packets
// use the same acknowledged 4 KiB UI.GridTransfer protocol as the other
// hosts. Only the GTK thread can enter the scene.
struct GtkDocuments : ui::DocumentTransfer {
    Session& view;
    explicit GtkDocuments(Session& session):view(session){}
    bool waiting=false,closing=false;
    guint idle=0;
    GFile* file=nullptr;
    GCancellable* cancel=g_cancellable_new();
#if !GTK_CHECK_VERSION(4,10,0)
    GtkFileChooserNative* chooser=nullptr;
#endif

    void stop(){
        closing=true;
        if(idle){g_source_remove(idle);idle=0;}
#if !GTK_CHECK_VERSION(4,10,0)
        if(chooser){
            gtk_native_dialog_destroy(GTK_NATIVE_DIALOG(chooser));
            g_clear_object(&chooser);
        }
#endif
        g_cancellable_cancel(cancel);
        // A callback may still own the file or the byte buffer. During
        // teardown no more UI frames will be dispatched.
        while(waiting)g_main_context_iteration(nullptr,TRUE);
        g_clear_object(&file);
        g_clear_object(&cancel);
    }
    void finish(U status){
        U target=id;
        g_clear_object(&file);
        bool read=!writing&&!status;
        bool simple=type==0;
        std::string bytes;
        if(read&&simple)bytes.swap(data);
        clear();
        if(closing)return;
        if(read&&simple)view.update(20,target,0,bytes);
        else if(read)view.update(1); // last packet was already accepted
        else view.update(21,target,status);
    }
    static bool valid(const std::string& text){
        return g_utf8_validate(text.data(),text.size(),nullptr);
    }
    static U load(const char* path,std::string& bytes,U format,GCancellable* cancelled){
        int fd=open(path,O_RDONLY|O_CLOEXEC|O_NOFOLLOW|O_NONBLOCK);
        if(fd<0)return 2;
        struct Close {int fd;~Close(){close(fd);}} guard{fd};
        struct stat st{};
        if(fstat(fd,&st)||!S_ISREG(st.st_mode)||st.st_size<0)return 2;
        if(st.st_size>(format?maxBytes:4099))return 75;
        bytes.resize(st.st_size);
        size_t n=0;
        while(n<bytes.size()){
            if(g_cancellable_is_cancelled(cancelled))return 1;
            auto got=read(fd,bytes.data()+n,std::min<size_t>(65536,bytes.size()-n));
            if(got<0&&errno==EINTR)continue;
            if(got<=0)return 2;
            n+=got;
        }
        if(!format){
            if(!bytes.compare(0,3,"\xef\xbb\xbf"))bytes.erase(0,3);
            if(bytes.size()>4096)return 75;
            if(!valid(bytes))return 65;
        }
        return 0;
    }
    U store(const char* path){
        struct stat st{};
        if(lstat(path,&st)==0){if(!S_ISREG(st.st_mode))return 2;}
        else if(errno!=ENOENT)return 2;
        if(!type&&(data.size()>4096||!valid(data)))return 65;
        // GIO atomically replaces a local file after a successful write.
        return g_file_replace_contents(file,data.data(),data.size(),nullptr,FALSE,
            G_FILE_CREATE_REPLACE_DESTINATION,nullptr,cancel,nullptr)?0:2;
    }
    void fileTask(){
        waiting=true;
        auto task=g_task_new(file,cancel,[](GObject*,GAsyncResult* result,gpointer p){
            auto& j=*static_cast<GtkDocuments*>(p);
            auto status=g_task_propagate_int(G_TASK(result),nullptr);
            j.waiting=false;
            if(j.closing)return;
            if(status||j.writing||!j.type)j.finish(status<0?1:U(status));
            else j.schedule();
        },this);
        g_task_set_task_data(task,this,nullptr);
        g_task_run_in_thread(task,[](GTask* task,gpointer,gpointer p,GCancellable* cancel){
            auto& j=*static_cast<GtkDocuments*>(p);
            auto path=g_file_get_path(j.file);
            U status=2;
            if(path){
                try{status=j.writing?j.store(path):load(path,j.data,j.type,cancel);}
                catch(const std::exception&){status=75;}
                g_free(path);
            }
            g_task_return_int(task,status);
        });
        g_object_unref(task);
    }
    void selected(GFile* selected){
        if(closing){g_clear_object(&selected);return;}
        if(!selected){finish(1);return;}
        file=selected;
        if(!g_file_is_native(file)){finish(2);return;}
        auto base=g_file_get_basename(file);
        auto ext=base?strrchr(base,'.'):nullptr;
        bool match=ext&&ext!=base&&select(ext+1);
        g_free(base);
        if(!match){finish(65);return;}
        if(writing&&type)schedule();
        else fileTask();
    }
    void choose(){
        auto action=writing?GTK_FILE_CHOOSER_ACTION_SAVE:GTK_FILE_CHOOSER_ACTION_OPEN;
        auto parent=GTK_WINDOW(view.window);
        auto title=writing?"保存文件":"打开文件";
        std::string suggested=writing?std::string("Jalium.")+extensions[type]:"";
        auto filter=gtk_file_filter_new();
        gtk_file_filter_set_name(filter,type==7?"CSV, TSV, JSON, Excel":extensions[type]);
        for(U i=0;i<=4;i++)if(type==7?i!=0:type==i){
#if GTK_CHECK_VERSION(4,4,0)
            gtk_file_filter_add_suffix(filter,extensions[i]);
#else
            auto pattern=std::string("*.")+extensions[i];
            gtk_file_filter_add_pattern(filter,pattern.c_str());
#endif
        }
#if GTK_CHECK_VERSION(4,10,0)
        auto dlg=gtk_file_dialog_new();
        gtk_file_dialog_set_title(dlg,title);
        auto filters=g_list_store_new(GTK_TYPE_FILE_FILTER);
        g_list_store_append(filters,filter);
        gtk_file_dialog_set_filters(dlg,G_LIST_MODEL(filters));
        gtk_file_dialog_set_default_filter(dlg,filter);
        g_object_unref(filters);
        waiting=true;
        GAsyncReadyCallback done=[](GObject* source,GAsyncResult* result,gpointer p){
            auto& j=*static_cast<GtkDocuments*>(p);
            auto dlg=GTK_FILE_DIALOG(source);
            GError* error=nullptr;
            auto chosen=j.writing?gtk_file_dialog_save_finish(dlg,result,&error):
                gtk_file_dialog_open_finish(dlg,result,&error);
            j.waiting=false;
            bool failed=error&&!g_error_matches(error,GTK_DIALOG_ERROR,GTK_DIALOG_ERROR_DISMISSED)
                &&!g_error_matches(error,GTK_DIALOG_ERROR,GTK_DIALOG_ERROR_CANCELLED);
            g_clear_error(&error);
            if(!j.closing&&failed)j.finish(2);
            else j.selected(chosen);
        };
        if(action==GTK_FILE_CHOOSER_ACTION_SAVE){
            gtk_file_dialog_set_initial_name(dlg,suggested.c_str());
            gtk_file_dialog_save(dlg,parent,cancel,done,this);
        }else gtk_file_dialog_open(dlg,parent,cancel,done,this);
        g_object_unref(dlg);
#else
        chooser=gtk_file_chooser_native_new(title,parent,action,nullptr,nullptr);
        gtk_native_dialog_set_modal(GTK_NATIVE_DIALOG(chooser),TRUE);
        gtk_file_chooser_add_filter(GTK_FILE_CHOOSER(chooser),filter);
        if(writing)gtk_file_chooser_set_current_name(GTK_FILE_CHOOSER(chooser),suggested.c_str());
        g_signal_connect(chooser,"response",G_CALLBACK(+[](GtkNativeDialog* dlg,int response,GtkDocuments* j){
            auto chosen=response==GTK_RESPONSE_ACCEPT?gtk_file_chooser_get_file(GTK_FILE_CHOOSER(dlg)):nullptr;
            g_clear_object(&j->chooser);
            j->selected(chosen);
        }),this);
        gtk_native_dialog_show(GTK_NATIVE_DIALOG(chooser));
#endif
        g_object_unref(filter);
    }
    void paste(){
        waiting=true;
        gdk_clipboard_read_text_async(gtk_widget_get_clipboard(view.window),cancel,
            [](GObject* source,GAsyncResult* result,gpointer p){
                auto& j=*static_cast<GtkDocuments*>(p);
                auto text=gdk_clipboard_read_text_finish(GDK_CLIPBOARD(source),result,nullptr);
                j.waiting=false;
                if(!j.closing){
                    if(!text)j.finish(2);
                    else if(strlen(text)>maxBytes)j.finish(75);
                    else{
                        j.data=text;
                        j.schedule();
                    }
                }
                g_free(text);
            },this);
    }
    void output(){
        if(type!=5&&type!=6){fileTask();return;}
        if(!valid(data)){finish(65);return;}
        auto provider=gdk_content_provider_new_typed(G_TYPE_STRING,data.c_str());
        bool ok=gdk_clipboard_set_content(gtk_widget_get_clipboard(view.window),provider);
        g_object_unref(provider);
        // A failed clipboard write must not commit a cut.
        finish(ok?0:2);
    }
    void advance(){
        auto& scene=*view.scene;
        const U scale=gtk_widget_get_scale_factor(view.window)*1000;
        int result=DocumentTransfer::advance(scene.app,scene.frame,view.width,view.height,scale,view.windowFlags);
        if(result<0){view.result=65;g_main_loop_quit(view.loop);}
        else if(result==1)schedule();
        else if(!result&&writing)output();
        else finish(result);
    }
    void schedule(){
        idle=g_idle_add([](gpointer p)->gboolean{
            auto& j=*static_cast<GtkDocuments*>(p);
            j.idle=0;
            if(!j.closing)j.advance();
            return G_SOURCE_REMOVE;
        },this);
    }
    void dispatch(){
        if(!clipboard())choose();
        else if(writing)schedule();
        else paste();
    }
    void start(U target,U format,bool save){
        if(!closing&&begin(target,format,save))dispatch();
    }
    void activate(const ui::Control& c){
        if(!closing&&begin(c))dispatch();
    }
};
