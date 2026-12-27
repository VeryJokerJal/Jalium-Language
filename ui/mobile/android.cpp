#include <jni.h>
#include <android/native_window_jni.h>
#include <android/log.h>
#include "../native/vulkan.hpp"

struct MobileWindow {
    ui::Scene scene;
    std::string base;
    std::unique_ptr<Vulkan> gpu;
    ANativeWindow* window=nullptr;
    void detach(){
        gpu.reset();
        scene.invalidate();
        if(window)ANativeWindow_release(window);
        window=nullptr;
    }
    ~MobileWindow(){detach();}
    void attach(JNIEnv* env,jobject surface){
        detach();
        if(!surface)return;
        window=ANativeWindow_fromSurface(env,surface);
        if(!window)throw std::runtime_error("Surface unavailable");
        gpu=std::make_unique<Vulkan>();
        gpu->open(VK_KHR_ANDROID_SURFACE_EXTENSION_NAME);
        VkAndroidSurfaceCreateInfoKHR info{VK_STRUCTURE_TYPE_ANDROID_SURFACE_CREATE_INFO_KHR};
        info.window=window;
        check(vkCreateAndroidSurfaceKHR(gpu->instance,&info,nullptr,&gpu->surface));
        gpu->start(scene,base);
        VkPhysicalDeviceProperties prop{};
        vkGetPhysicalDeviceProperties(gpu->adapter,&prop);
        __android_log_print(ANDROID_LOG_INFO,"Jalium","Vulkan %s",prop.deviceName);
    }
};
static void fail(JNIEnv* env,const char* message){
    env->ThrowNew(env->FindClass("java/lang/IllegalStateException"),message);
}
#define JNI(name) extern "C" JNIEXPORT
JNI(create) jlong JNICALL Java_org_jalium_mobile_Main_create(JNIEnv* env,jclass,jstring path,jbyteArray glyphs){
    auto app=std::make_unique<MobileWindow>();
    const char* p=env->GetStringUTFChars(path,nullptr);
    if(!p)return 0;
    app->base=std::string(p)+"/";
    env->ReleaseStringUTFChars(path,p);
    if(!glyphs||env->GetArrayLength(glyphs)!=ui::atlasBytes){fail(env,"Invalid system glyphs");return 0;}
    app->scene.drawSwitches=true;
    app->scene.atlas.resize(ui::atlasBytes);
    env->GetByteArrayRegion(glyphs,0,ui::atlasBytes,reinterpret_cast<jbyte*>(app->scene.atlas.data()));
    if(env->ExceptionCheck())return 0;
    return reinterpret_cast<jlong>(app.release());
}
JNI(destroy) void JNICALL Java_org_jalium_mobile_Main_destroy(JNIEnv*,jclass,jlong ptr){
    delete reinterpret_cast<MobileWindow*>(ptr);
}
JNI(surface) void JNICALL Java_org_jalium_mobile_Main_surface(JNIEnv* env,jclass,jlong ptr,jobject surface){
    auto& app=*reinterpret_cast<MobileWindow*>(ptr);
    try{app.attach(env,surface);}
    catch(const std::exception& error){app.detach();fail(env,error.what());}
    catch(VkResult r){app.detach();fail(env,("Vulkan surface error "+std::to_string(r)).c_str());}
}
// Copy only validated semantic commands to the platform. Pixels stay on Vulkan.
JNI(frame) jint JNICALL Java_org_jalium_mobile_Main_frame(JNIEnv* env,jclass,jlong ptr,jint kind,jint w,jint h,
        jint x,jint y,jint flags,jint pw,jint ph,jbyteArray input,jobject out){
    auto& app=*reinterpret_cast<MobileWindow*>(ptr);
    auto& scene=app.scene;
    try{
        std::string text;
        if(input){
            auto size=env->GetArrayLength(input);
            if(size>4096)return -1;
            text.resize(size);
            env->GetByteArrayRegion(input,0,size,reinterpret_cast<jbyte*>(text.data()));
        }
        // Give legacy narrow windows their original minimum. A compact scene
        // can relayout before its first presentation, never stretching text.
        bool tall=w<520&&h<480&&!scene.app.compact;
        if(!scene.update(kind,w,tall?480:h,x,y,flags,pw,ph,text))return -1;
        if(tall&&scene.app.compact){
            if(!scene.update(15,w,h,0,0,flags,pw,ph))return -1;
            tall=false;
        }
        if(app.gpu&&kind!=18){
            try{app.gpu->present(scene,pw,ph);}
            catch(VkResult error){
                if(error!=VK_ERROR_OUT_OF_DATE_KHR&&error!=VK_ERROR_SURFACE_LOST_KHR&&error!=VK_ERROR_DEVICE_LOST)throw;
                app.detach();
                return -2;
            }
        }else scene.invalidate();
        auto p=static_cast<unsigned char*>(env->GetDirectBufferAddress(out));
        auto cap=env->GetDirectBufferCapacity(out);
        if(!p||cap<ui::frameLimit)return -1;
        // Keep surface order explicit. A popup only clips earlier controls
        // and field padding never changes the original editing rectangle.
        auto append=[&](const void* data,size_t size){
            if(size>size_t(cap))return false;
            if(size)memcpy(p,data,size);
            p+=size;cap-=size;
            return true;
        };
        unsigned covers=unsigned(scene.occluders.size());
        if(!append(&covers,sizeof covers))return -1;
        for(auto& c:scene.occluders){
            unsigned cover[]={c.before,c.x,c.y,c.w,c.h,unsigned(c.shield)};
            if(!append(cover,sizeof cover))return -1;
        }
        for(auto& c:scene.controls){
            const auto& f=c.field;
            unsigned header[]={c.x,c.y,c.w,c.h,c.id,c.parent,c.role,c.flags,c.size,c.ink,
                               unsigned(c.name.size()),unsigned(c.value.size()),c.captionOffset,c.captionScale,
                               f.options|(c.wave?0x10000u:0u),unsigned(f.hint.size())};
            if(!append(header,sizeof header)||!append(c.name.data(),c.name.size())||
               !append(c.value.data(),c.value.size()))return -1;
            if(c.wave&&!append(&c.wave,sizeof c.wave))return -1;
            if(f.custom()){
                unsigned suffix[]={f.horizontal,f.vertical,f.caret,f.selection,f.hintInk,f.clipX,f.clipY};
                if(!append(suffix,sizeof suffix)||!append(f.hint.data(),f.hint.size()))return -1;
            }
        }
        return jint(scene.controls.size())|(scene.animated()?1024:0)|(tall?2048:0)|
            (scene.app.inputClock?4096:0)|(scene.app.exitTab?8192:0);
    }catch(VkResult r){__android_log_print(ANDROID_LOG_ERROR,"Jalium","Vulkan error %d",r);}
     catch(const std::exception& e){__android_log_print(ANDROID_LOG_ERROR,"Jalium","%s",e.what());}
    return -1;
}

// Document dispatches use the same event buffer as an interactive frame.
// Never interpret binary bytes as a Java string. Presentation is coalesced
// by SheetDocuments and resumes on the next ordinary input/tick.
JNI(exchange) jint JNICALL Java_org_jalium_mobile_SheetDocuments_exchange(
        JNIEnv* env,jclass,jlong ptr,jint w,jint h,jint pw,jint flags,jint code,jint offset,
        jboolean writing,jboolean last,jbyteArray bytes,jint count){
    if(!ptr||w<=0||h<=0||pw<=0||!bytes||env->GetArrayLength(bytes)!=4096||
       count<0||count>4096||offset<0||offset>16777216||offset%4096||
       code<=0||!(code&65535)||!(code>>16)||(code>>16)>6||(!writing&&(code>>16)==6))return -1;
    auto& scene=reinterpret_cast<MobileWindow*>(ptr)->scene;
    try{
        std::string input;
        if(!writing){
            if((!last&&count!=4096)||count>16777216-offset)return -1;
            input.resize(count);
            if(count)env->GetByteArrayRegion(bytes,0,count,reinterpret_cast<jbyte*>(input.data()));
            if(env->ExceptionCheck())return -1;
        }
        auto& app=scene.app;
        uint32_t token=uint32_t(code)|0x80000000u|(!writing&&last?0x40000000u:0);
        if(!app.request(writing?21:20,w,h,token,offset,(1000u*pw+w/2)/w,flags,scene.frame,input))return -2;
        if(!app.accepted)return -1;
        if(!writing)return count;
        if((!app.blockEnd&&app.block.size()!=4096)||app.block.size()>size_t(16777216-offset))return -1;
        if(!app.block.empty())env->SetByteArrayRegion(bytes,0,jsize(app.block.size()),
            reinterpret_cast<const jbyte*>(app.block.data()));
        return jint(app.block.size())|(app.blockEnd?0x10000:0);
    }catch(const std::exception&){return -2;}
}
